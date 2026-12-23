package main

import (
	"context"
	"crypto/subtle"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"net/http/httputil"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/coder/websocket"
	"github.com/cohub/apps/sandbox/tunnel"
)

// portTransport never uses a system proxy, and leaves bodies encoded as the
// local server sent them. The relay ends a request that gets no answer.
var portTransport = &http.Transport{
	DialContext:         dialLoopback,
	DisableCompression:  true,
	MaxIdleConnsPerHost: 16,
	IdleConnTimeout:     30 * time.Second,
}

const (
	portDialTimeout = 20 * time.Second
	// The relay takes messages up to 32 MiB with their frame header.
	portMessageLimit = 32<<20 - 1024
)

// dialLoopback reaches a server on either loopback address, whatever the
// hosts file says: dev servers often listen on ::1 alone.
func dialLoopback(ctx context.Context, network, addr string) (net.Conn, error) {
	_, port, err := net.SplitHostPort(addr)
	if err != nil {
		return nil, err
	}
	dialer := net.Dialer{Timeout: 5 * time.Second}
	conn, err := dialer.DialContext(ctx, network, net.JoinHostPort("127.0.0.1", port))
	if err != nil && ctx.Err() == nil {
		if v6, v6Err := dialer.DialContext(ctx, network, net.JoinHostPort("::1", port)); v6Err == nil {
			return v6, nil
		}
	}
	return conn, err
}

// portAddress is an allowed port and the key a request to it must bring.
type portAddress struct {
	Port int    `json:"port"`
	Key  string `json:"key"`
}

func (c machineConfig) opens(address portAddress) bool {
	key := c.PortKeys[address.Port]
	return key != "" && slices.Contains(c.Ports, address.Port) && subtle.ConstantTimeCompare([]byte(key), []byte(address.Key)) == 1
}

// openPorts holds every open stream to a local port, to end those of a port
// this computer stops allowing.
type openPorts struct {
	mu      sync.Mutex
	streams map[*portStream]struct{}
}

type portStream struct {
	portAddress
	cancel context.CancelFunc
}

func (o *openPorts) add(ctx context.Context, address portAddress) (context.Context, func()) {
	ctx, cancel := context.WithCancel(ctx)
	stream := &portStream{portAddress: address, cancel: cancel}
	o.mu.Lock()
	if o.streams == nil {
		o.streams = map[*portStream]struct{}{}
	}
	o.streams[stream] = struct{}{}
	o.mu.Unlock()
	return ctx, func() {
		o.mu.Lock()
		delete(o.streams, stream)
		o.mu.Unlock()
		cancel()
	}
}

func (o *openPorts) keep(config machineConfig) {
	o.mu.Lock()
	defer o.mu.Unlock()
	for stream := range o.streams {
		if !config.opens(stream.portAddress) {
			stream.cancel()
		}
	}
}

func (r *machineRouter) listPorts(scope []string, method string) (http.Handler, int, string) {
	if method != http.MethodGet {
		return nil, http.StatusMethodNotAllowed, "Method not allowed"
	}
	if r.addresses == nil || !slices.Contains(scope, "ports:read") {
		return nil, http.StatusForbidden, "The relay token does not allow ports:read"
	}
	return http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		addresses, err := r.addresses()
		if err != nil {
			http.Error(w, "This computer cannot keep its port keys: "+err.Error(), http.StatusInternalServerError)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(addresses)
	}), 0, ""
}

// portTarget is the local URL that `/ports/<port>/<key>/<path>` names.
func (r *machineRouter) portTarget(scope []string, path string) (*url.URL, portAddress, int, string) {
	if r.config == nil || !slices.Contains(scope, "preview:port") {
		return nil, portAddress{}, http.StatusForbidden, "The relay token does not allow preview:port"
	}
	value, rest, _ := strings.Cut(strings.TrimPrefix(path, "/ports/"), "/")
	port, err := strconv.Atoi(value)
	if err != nil || !validPort(port) || strconv.Itoa(port) != value {
		return nil, portAddress{}, http.StatusBadRequest, "Invalid port"
	}
	key, tail, _ := strings.Cut(rest, "/")
	target, err := url.ParseRequestURI("/" + tail)
	if err != nil {
		return nil, portAddress{}, http.StatusBadRequest, "Invalid path"
	}
	target.Scheme, target.Host = "http", "localhost:"+value
	return target, portAddress{Port: port, Key: key}, 0, ""
}

const portNotAllowed = "This address was closed. Open the port again in Cohub"

// proxyPort forwards a request to an allowed port on this computer.
func (r *machineRouter) proxyPort(scope []string, path string) (http.Handler, int, string) {
	target, address, status, message := r.portTarget(scope, path)
	if target == nil {
		return nil, status, message
	}
	proxy := &httputil.ReverseProxy{
		Transport: portTransport,
		ErrorLog:  log.New(io.Discard, "", 0),
		Rewrite: func(request *httputil.ProxyRequest) {
			request.Out.URL, request.Out.Host = target, target.Host
			for _, name := range []string{"X-Forwarded-For", "X-Forwarded-Host", "X-Forwarded-Proto"} {
				if value := request.In.Header.Get(name); value != "" {
					request.Out.Header.Set(name, value)
				}
			}
			localOrigin(request.Out.Header, target.Host)
		},
		ModifyResponse: func(response *http.Response) error {
			localRedirect(response.Header, target)
			return nil
		},
		ErrorHandler: func(w http.ResponseWriter, _ *http.Request, _ error) {
			http.Error(w, fmt.Sprintf("Nothing answers on port %d of this computer", address.Port), http.StatusBadGateway)
		},
	}
	return http.HandlerFunc(func(w http.ResponseWriter, request *http.Request) {
		ctx, done := r.ports.add(request.Context(), address)
		defer done()
		if !r.config().opens(address) {
			http.Error(w, portNotAllowed, http.StatusForbidden)
			return
		}
		// Only inside a server does ReverseProxy report a response cut short, by panicking.
		ctx = context.WithValue(ctx, http.ServerContextKey, &http.Server{})
		proxy.ServeHTTP(w, request.WithContext(ctx))
	}), 0, ""
}

// localOrigin makes the page's own origin the local one, to match Host: many
// servers refuse a request whose two differ.
func localOrigin(header http.Header, host string) {
	public := header.Get("X-Forwarded-Proto") + "://" + header.Get("X-Forwarded-Host")
	if header.Get("Origin") == public {
		header.Set("Origin", "http://"+host)
	}
	if rest, ok := strings.CutPrefix(header.Get("Referer"), public+"/"); ok {
		header.Set("Referer", "http://"+host+"/"+rest)
	}
}

// localRedirect keeps a redirect to the local server's own address on the page's origin.
func localRedirect(header http.Header, target *url.URL) {
	next, err := url.Parse(header.Get("Location"))
	if err != nil || next.Scheme != "http" || next.Port() != target.Port() || !slices.Contains([]string{"localhost", "127.0.0.1", "::1"}, next.Hostname()) {
		return
	}
	next.Scheme, next.Host, next.User = "", "", nil
	if !strings.HasPrefix(next.Path, "/") {
		next.Path = "/" + next.Path
	}
	// A path starting with two slashes would name another host.
	if location := next.String(); !strings.HasPrefix(location, "//") {
		header.Set("Location", location)
	}
}

// Socket bridges a WebSocket to an allowed port on this computer.
func (r *machineRouter) Socket(scope []string, path string, header http.Header) (tunnel.SocketFunc, string) {
	target, address, _, message := r.portTarget(scope, path)
	if target == nil {
		return nil, message
	}
	target.Scheme = "ws"
	return func(ctx context.Context, peer tunnel.Socket) error {
		ctx, done := r.ports.add(ctx, address)
		defer done()
		if !r.config().opens(address) {
			return errors.New(portNotAllowed)
		}
		var protocols []string
		for _, value := range strings.Split(header.Get("Sec-WebSocket-Protocol"), ",") {
			if value = strings.TrimSpace(value); value != "" {
				protocols = append(protocols, value)
			}
		}
		for name := range header {
			if strings.HasPrefix(name, "Sec-Websocket-") || name == "Connection" || name == "Upgrade" {
				header.Del(name)
			}
		}
		localOrigin(header, target.Host)
		dialCtx, cancel := context.WithTimeout(ctx, portDialTimeout)
		defer cancel()
		defer context.AfterFunc(peer.Context(), cancel)()
		local, _, err := websocket.Dial(dialCtx, target.String(), &websocket.DialOptions{
			HTTPClient:   &http.Client{Transport: portTransport, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }},
			HTTPHeader:   header,
			Subprotocols: protocols,
		})
		if err != nil {
			return fmt.Errorf("port %d of this computer refused the WebSocket: %w", address.Port, err)
		}
		defer local.CloseNow()
		local.SetReadLimit(portMessageLimit)
		if err := peer.Accept(local.Subprotocol()); err != nil {
			return err
		}
		bridgeSocket(ctx, peer, local)
		return nil
	}, ""
}

func bridgeSocket(ctx context.Context, peer tunnel.Socket, local *websocket.Conn) {
	go func() {
		for {
			kind, data, err := local.Read(ctx)
			if err != nil {
				var closed websocket.CloseError
				if !errors.As(err, &closed) {
					closed = websocket.CloseError{Code: websocket.StatusInternalError, Reason: "The local server went away"}
				}
				_ = peer.Close(closed.Code, closed.Reason)
				return
			}
			if peer.WriteMessage(ctx, kind, data) != nil {
				return
			}
		}
	}()
	for {
		kind, data, err := peer.ReadMessage(ctx)
		if err != nil {
			var closed websocket.CloseError
			if errors.As(err, &closed) {
				_ = local.Close(closed.Code, closed.Reason)
			}
			return
		}
		if local.Write(ctx, kind, data) != nil {
			return
		}
	}
}
