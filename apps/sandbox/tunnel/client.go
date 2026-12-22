package tunnel

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"math/rand"
	"net/http"
	"sync"
	"time"

	"github.com/coder/websocket"
)

// Conn is one bridged protocol session; ws.Server serves it like a WebSocket.
type Conn interface {
	Read(ctx context.Context) ([]byte, error)
	Write(ctx context.Context, data []byte) error
	Close(code websocket.StatusCode, reason string) error
}

// SessionFunc serves one bridged session and returns when it ends.
type SessionFunc func(ctx context.Context, conn Conn, remote string)

// Socket is a peer WebSocket whose messages keep their type. It opens for the
// peer once accepted.
type Socket interface {
	// Context ends when the peer goes away.
	Context() context.Context
	Accept(subprotocol string) error
	ReadMessage(ctx context.Context) (websocket.MessageType, []byte, error)
	WriteMessage(ctx context.Context, kind websocket.MessageType, data []byte) error
	Close(code websocket.StatusCode, reason string) error
}

// SocketFunc serves one Socket and returns when it ends; an error before it
// accepted refuses the peer.
type SocketFunc func(ctx context.Context, socket Socket) error

// Router resolves the Space a peer stream addresses. A nil result refuses the
// stream with the given status and message; scopes come from the peer's relay
// token, already checked by the relay and checked again here.
type Router interface {
	HTTP(space string, scope []string, pin *Pin, method, path string) (http.Handler, int, string)
	Session(space string, scope []string, path string) (SessionFunc, string)
	// Socket resolves a WebSocket addressed to the machine rather than a Space.
	Socket(scope []string, path string, header http.Header) (SocketFunc, string)
}

type Options struct {
	// Dial returns the relay's machine endpoint (wss://…/machine) and a current
	// machine token for the next connection.
	Dial   func(ctx context.Context) (url, token string, err error)
	Router Router
	Logger *slog.Logger
	// OnConnected runs once the relay registered the machine; send reaches the
	// relay until the connection ends.
	OnConnected    func(send func(Frame) error)
	OnDisconnected func()
	// OnSync runs when Cohub asks the machine to fetch its Spaces again.
	OnSync func()
	// OnRuns runs when Cohub has commands for the machine to start or stop.
	OnRuns func()
}

// FatalError is a refusal redialing cannot fix: the machine was revoked, or
// another sandboxd took over its tunnel.
type FatalError struct {
	Code   int
	Reason string
}

func (e *FatalError) Error() string {
	return fmt.Sprintf("relay closed the machine tunnel (%d %s)", e.Code, e.Reason)
}

const (
	pingInterval     = 30 * time.Second
	pingTimeout      = 15 * time.Second
	dialTimeout      = 15 * time.Second
	registerTimeout  = 10 * time.Second
	ackBatch         = 64 << 10
	maxSocketBacklog = 64 << 20
)

var reconnectDelays = []time.Duration{
	250 * time.Millisecond,
	time.Second,
	2 * time.Second,
	5 * time.Second,
	10 * time.Second,
	30 * time.Second,
}

// Run keeps the machine tunnel connected until ctx ends or the relay refuses
// the machine for good.
func Run(ctx context.Context, opts Options) error {
	attempt := 0
	for {
		started := time.Now()
		err := runOnce(ctx, opts)
		if ctx.Err() != nil {
			return nil
		}
		var fatal *FatalError
		if errors.As(err, &fatal) {
			return err
		}
		if time.Since(started) > time.Minute {
			attempt = 0
		}
		delay := reconnectDelays[min(attempt, len(reconnectDelays)-1)]
		delay += time.Duration(rand.Int63n(int64(delay)/5 + 1))
		attempt++
		opts.Logger.Warn("relay tunnel disconnected", slog.String("error", err.Error()), slog.Duration("retryIn", delay))
		select {
		case <-ctx.Done():
			return nil
		case <-time.After(delay):
		}
	}
}

func runOnce(parent context.Context, opts Options) error {
	url, token, err := opts.Dial(parent)
	if err != nil {
		return fmt.Errorf("machine token: %w", err)
	}
	dialCtx, cancelDial := context.WithTimeout(parent, dialTimeout)
	conn, response, err := websocket.Dial(dialCtx, url, &websocket.DialOptions{
		HTTPHeader: http.Header{"Authorization": {"Bearer " + token}},
	})
	cancelDial()
	if err != nil {
		if response != nil {
			return fmt.Errorf("dial relay: HTTP %d: %w", response.StatusCode, err)
		}
		return fmt.Errorf("dial relay: %w", err)
	}
	conn.SetReadLimit(readLimit)
	ctx, cancel := context.WithCancel(parent)
	c := &connection{
		conn:    conn,
		ctx:     ctx,
		logger:  opts.Logger,
		router:  opts.Router,
		onSync:  opts.OnSync,
		onRuns:  opts.OnRuns,
		window:  DefaultWindow,
		http:    map[string]*httpStream{},
		sockets: map[string]*socketStream{},
	}
	defer func() {
		cancel()
		c.shutdown()
		_ = conn.Close(websocket.StatusGoingAway, "closing")
	}()

	registerCtx, cancelRegister := context.WithTimeout(ctx, registerTimeout)
	_, data, err := conn.Read(registerCtx)
	cancelRegister()
	if err != nil {
		return closeError(err)
	}
	frame, err := parseFrame(data)
	if err != nil || frame.T != "registered" {
		return fmt.Errorf("relay did not register the machine: %s", data)
	}
	if frame.Window > 0 {
		c.window = frame.Window
	}
	opts.Logger.Info("relay tunnel connected", slog.Int("proto", frame.Proto))
	if opts.OnConnected != nil {
		opts.OnConnected(func(frame Frame) error { return c.sendJSON(frame) })
	}
	if opts.OnDisconnected != nil {
		defer opts.OnDisconnected()
	}
	go c.pingLoop(cancel)

	for {
		kind, data, err := conn.Read(ctx)
		if err != nil {
			return closeError(err)
		}
		if kind == websocket.MessageBinary {
			c.handleBinary(data)
			continue
		}
		frame, err := parseFrame(data)
		if err != nil {
			c.logger.Warn("relay sent an unreadable frame", slog.String("error", err.Error()))
			continue
		}
		c.handleFrame(frame)
	}
}

func closeError(err error) error {
	switch code := websocket.CloseStatus(err); code {
	case CloseReplaced, CloseRevoked:
		var closeErr websocket.CloseError
		errors.As(err, &closeErr)
		return &FatalError{Code: int(code), Reason: closeErr.Reason}
	}
	return err
}

type connection struct {
	conn    *websocket.Conn
	ctx     context.Context
	logger  *slog.Logger
	router  Router
	onSync  func()
	onRuns  func()
	window  int64
	mu      sync.Mutex
	http    map[string]*httpStream
	sockets map[string]*socketStream
}

func (c *connection) pingLoop(cancel context.CancelFunc) {
	ticker := time.NewTicker(pingInterval)
	defer ticker.Stop()
	for {
		select {
		case <-c.ctx.Done():
			return
		case <-ticker.C:
			ctx, done := context.WithTimeout(c.ctx, pingTimeout)
			err := c.conn.Ping(ctx)
			done()
			if err != nil && c.ctx.Err() == nil {
				c.logger.Warn("relay tunnel ping failed", slog.String("error", err.Error()))
				cancel()
				return
			}
		}
	}
}

func (c *connection) sendJSON(value interface{}) error {
	data, err := json.Marshal(value)
	if err != nil {
		return err
	}
	return c.conn.Write(c.ctx, websocket.MessageText, data)
}

func (c *connection) sendBinary(kind byte, id string, payload []byte) error {
	frame, err := encodeBinary(kind, id, payload)
	if err != nil {
		return err
	}
	return c.conn.Write(c.ctx, websocket.MessageBinary, frame)
}

func (c *connection) handleFrame(frame Frame) {
	switch frame.T {
	case "hreq":
		c.openHTTP(frame)
	case "hreqend":
		if stream := c.httpStream(frame.ID); stream != nil && stream.body != nil {
			stream.body.end()
		}
	case "hcancel":
		if stream := c.httpStream(frame.ID); stream != nil {
			c.dropHTTP(stream)
		}
	case "ack":
		if stream := c.httpStream(frame.ID); stream != nil {
			stream.credit.release(frame.N)
		} else if socket := c.socket(frame.ID); socket != nil {
			socket.credit.release(frame.N)
		}
	case "wopen":
		c.openSocket(frame)
	case "wclose":
		if socket := c.socket(frame.ID); socket != nil {
			socket.peerClosed(websocket.StatusCode(frame.Code), frame.Reason)
		}
	case "sync":
		if c.onSync != nil {
			go c.onSync()
		}
	case "runs":
		if c.onRuns != nil {
			go c.onRuns()
		}
	default:
		c.logger.Warn("relay sent an unknown frame", slog.String("type", frame.T))
	}
}

func (c *connection) handleBinary(data []byte) {
	kind, id, payload, err := decodeBinary(data)
	if err != nil {
		c.logger.Warn("relay sent an unreadable binary frame", slog.String("error", err.Error()))
		return
	}
	switch kind {
	case KindRequestBody:
		if stream := c.httpStream(id); stream != nil && stream.body != nil {
			stream.body.push(payload)
		}
	case KindSocketText, KindSocketBinary:
		if socket := c.socket(id); socket != nil {
			socket.push(kind, payload)
		}
	}
}

func (c *connection) httpStream(id string) *httpStream {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.http[id]
}

func (c *connection) socket(id string) *socketStream {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.sockets[id]
}

// shutdown ends every stream when the tunnel drops; their peers have already
// been told by the relay.
func (c *connection) shutdown() {
	c.mu.Lock()
	httpStreams := make([]*httpStream, 0, len(c.http))
	for _, stream := range c.http {
		httpStreams = append(httpStreams, stream)
	}
	sockets := make([]*socketStream, 0, len(c.sockets))
	for _, socket := range c.sockets {
		sockets = append(sockets, socket)
	}
	c.mu.Unlock()
	for _, stream := range httpStreams {
		c.dropHTTP(stream)
	}
	for _, socket := range sockets {
		socket.peerClosed(websocket.StatusServiceRestart, "relay tunnel lost")
	}
}

// credit is one stream's window of unacknowledged bytes. A sender may go out
// while fewer than window bytes are unacknowledged, even if it then overshoots.
type credit struct {
	mu      sync.Mutex
	window  int64
	unacked int64
	closed  bool
	changed chan struct{}
}

var errStreamClosed = errors.New("stream closed")

func newCredit(window int64) *credit {
	return &credit{window: window, changed: make(chan struct{})}
}

func (c *credit) acquire(ctx context.Context, n int64) error {
	for {
		c.mu.Lock()
		if c.closed {
			c.mu.Unlock()
			return errStreamClosed
		}
		if c.unacked < c.window {
			c.unacked += n
			c.mu.Unlock()
			return nil
		}
		wait := c.changed
		c.mu.Unlock()
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-wait:
		}
	}
}

func (c *credit) release(n int64) {
	c.mu.Lock()
	c.unacked = max(0, c.unacked-n)
	close(c.changed)
	c.changed = make(chan struct{})
	c.mu.Unlock()
}

func (c *credit) close() {
	c.mu.Lock()
	if !c.closed {
		c.closed = true
		close(c.changed)
		c.changed = make(chan struct{})
	}
	c.mu.Unlock()
}
