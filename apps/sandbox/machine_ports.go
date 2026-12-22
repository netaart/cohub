package main

import (
	"context"
	"encoding/json"
	"io"
	"net"
	"net/http"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"time"
)

// Never use a system proxy or follow redirects on behalf of a preview.
var previewTransport = &http.Transport{
	DialContext:           dialLoopback,
	ResponseHeaderTimeout: 30 * time.Second,
	IdleConnTimeout:       30 * time.Second,
}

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

func (r *machineRouter) previewPort(scope []string, method, path string) (http.Handler, int, string) {
	if method != http.MethodGet && method != http.MethodHead {
		return nil, http.StatusMethodNotAllowed, "HTTP previews are read-only"
	}
	if path == "/ports" && r.config != nil && slices.Contains(scope, "ports:read") {
		return http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			w.Header().Set("Content-Type", "application/json")
			_ = json.NewEncoder(w).Encode(append([]int{}, r.config().Ports...))
		}), 0, ""
	}
	if !slices.Contains(scope, "preview:port") || r.config == nil {
		return nil, http.StatusForbidden, "A port preview is required"
	}
	value, tail, ok := strings.Cut(strings.TrimPrefix(path, "/ports/"), "/")
	port, err := strconv.Atoi(value)
	if !ok || err != nil || port < 1 || port > 65535 || strconv.Itoa(port) != value {
		return nil, http.StatusBadRequest, "Invalid HTTP preview port"
	}
	target, err := url.ParseRequestURI("/" + tail)
	if err != nil {
		return nil, http.StatusBadRequest, "Invalid HTTP preview path"
	}
	target.Scheme, target.Host = "http", "localhost:"+value
	return http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
		if !slices.Contains(r.config().Ports, port) {
			http.Error(w, "This computer does not allow this port", http.StatusForbidden)
			return
		}
		upstream := &http.Request{Method: method, URL: target, Header: http.Header{}}
		for _, key := range []string{"Range", "If-Range", "If-None-Match", "If-Modified-Since", "Accept"} {
			if value := req.Header.Get(key); value != "" {
				upstream.Header.Set(key, value)
			}
		}
		res, err := previewTransport.RoundTrip(upstream.WithContext(req.Context()))
		if err != nil {
			http.Error(w, "Cannot reach the local HTTP server", http.StatusBadGateway)
			return
		}
		defer res.Body.Close()
		if res.StatusCode < 200 || res.Header.Get("Content-Encoding") != "" {
			http.Error(w, "Unsupported HTTP preview response", http.StatusBadGateway)
			return
		}
		if res.StatusCode >= 300 && res.StatusCode < 400 && res.Header.Get("Location") != "" {
			next, err := target.Parse(res.Header.Get("Location"))
			if err != nil || next.Scheme != target.Scheme || !slices.Contains([]string{target.Host, "127.0.0.1:" + value, "[::1]:" + value}, next.Host) || strings.HasPrefix(next.Path, "//") {
				http.Error(w, "External redirect blocked", http.StatusBadGateway)
				return
			}
			w.Header().Set("Location", next.RequestURI())
		}
		for _, key := range []string{"Content-Type", "Content-Length", "Content-Range", "Accept-Ranges", "Etag", "Last-Modified"} {
			if value := res.Header.Get(key); value != "" {
				w.Header().Set(key, value)
			}
		}
		w.WriteHeader(res.StatusCode)
		if _, err := io.Copy(w, res.Body); err != nil {
			panic(http.ErrAbortHandler)
		}
	}), 0, ""
}
