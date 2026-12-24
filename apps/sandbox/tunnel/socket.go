package tunnel

import (
	"context"
	"net/http"
	"sync"
	"sync/atomic"

	"github.com/coder/websocket"
)

type socketMessage struct {
	kind byte
	data []byte
}

// socketStream is one peer WebSocket the relay bridged to this machine: a
// protocol session, or a connection to one of its ports.
type socketStream struct {
	id      string
	c       *connection
	ctx     context.Context
	cancel  context.CancelFunc
	credit  *credit
	mu      sync.Mutex
	inbox   []socketMessage
	backlog int
	closed  bool
	code    websocket.StatusCode
	reason  string
	changed chan struct{}
	// accepted is only set for a machine socket; a session opens at once.
	accepted atomic.Bool
}

func (c *connection) openSocket(frame Frame) {
	if frame.Space == "" {
		c.openMachineSocket(frame)
		return
	}
	serve, refusal := c.router.Session(frame.Space, frame.Scope, frame.Path)
	if serve == nil {
		_ = c.sendJSON(Frame{T: "werr", ID: frame.ID, Message: refusal})
		return
	}
	socket := c.newSocket(frame.ID)
	if err := c.sendJSON(Frame{T: "wopened", ID: frame.ID}); err != nil {
		socket.peerClosed(websocket.StatusServiceRestart, "relay tunnel lost")
		return
	}
	go func() {
		serve(socket.ctx, socket, "relay:"+frame.ID)
		_ = socket.Close(websocket.StatusNormalClosure, "closing")
	}()
}

func (c *connection) newSocket(id string) *socketStream {
	ctx, cancel := context.WithCancel(c.ctx)
	socket := &socketStream{id: id, c: c, ctx: ctx, cancel: cancel, credit: newCredit(c.window), changed: make(chan struct{})}
	c.mu.Lock()
	c.sockets[id] = socket
	c.mu.Unlock()
	return socket
}

func (c *connection) openMachineSocket(frame Frame) {
	header := http.Header{}
	for key, value := range frame.Headers {
		header.Set(key, value)
	}
	serve, refusal := c.router.Socket(frame.Scope, frame.Path, header)
	if serve == nil {
		_ = c.sendJSON(Frame{T: "werr", ID: frame.ID, Message: refusal})
		return
	}
	socket := c.newSocket(frame.ID)
	go func() {
		// Its own close reaches the local server before this ends, so it outlives the peer's context.
		if err := serve(c.ctx, socket); err != nil && !socket.accepted.Load() {
			if socket.markClosed(websocket.StatusInternalError, "") {
				_ = c.sendJSON(Frame{T: "werr", ID: frame.ID, Message: err.Error()})
			}
			return
		}
		_ = socket.Close(websocket.StatusGoingAway, "closing")
	}()
}

func (s *socketStream) Context() context.Context { return s.ctx }

func (s *socketStream) Accept(subprotocol string) error {
	s.accepted.Store(true)
	return s.c.sendJSON(Frame{T: "wopened", ID: s.id, Protocol: subprotocol})
}

func (s *socketStream) push(kind byte, data []byte) {
	s.mu.Lock()
	if s.closed {
		s.mu.Unlock()
		return
	}
	if s.backlog+len(data) > maxSocketBacklog {
		s.mu.Unlock()
		_ = s.Close(websocket.StatusMessageTooBig, "peer sent faster than the session reads")
		return
	}
	s.inbox = append(s.inbox, socketMessage{kind: kind, data: data})
	s.backlog += len(data)
	close(s.changed)
	s.changed = make(chan struct{})
	s.mu.Unlock()
}

func (s *socketStream) Read(ctx context.Context) ([]byte, error) {
	message, err := s.next(ctx)
	return message.data, err
}

func (s *socketStream) ReadMessage(ctx context.Context) (websocket.MessageType, []byte, error) {
	message, err := s.next(ctx)
	if message.kind == KindSocketBinary {
		return websocket.MessageBinary, message.data, err
	}
	return websocket.MessageText, message.data, err
}

func (s *socketStream) next(ctx context.Context) (socketMessage, error) {
	for {
		s.mu.Lock()
		if len(s.inbox) > 0 {
			message := s.inbox[0]
			s.inbox = s.inbox[1:]
			s.backlog -= len(message.data)
			s.mu.Unlock()
			return message, nil
		}
		if s.closed {
			err := websocket.CloseError{Code: s.code, Reason: s.reason}
			s.mu.Unlock()
			return socketMessage{}, err
		}
		wait := s.changed
		s.mu.Unlock()
		select {
		case <-ctx.Done():
			return socketMessage{}, ctx.Err()
		case <-wait:
		}
	}
}

func (s *socketStream) Write(ctx context.Context, data []byte) error {
	return s.write(ctx, KindSocketText, data)
}

func (s *socketStream) WriteMessage(ctx context.Context, kind websocket.MessageType, data []byte) error {
	if kind == websocket.MessageBinary {
		return s.write(ctx, KindSocketBinary, data)
	}
	return s.write(ctx, KindSocketText, data)
}

func (s *socketStream) write(ctx context.Context, kind byte, data []byte) error {
	s.mu.Lock()
	if s.closed {
		err := websocket.CloseError{Code: s.code, Reason: s.reason}
		s.mu.Unlock()
		return err
	}
	s.mu.Unlock()
	if err := s.credit.acquire(ctx, int64(len(data))); err != nil {
		return err
	}
	return s.c.sendBinary(kind, s.id, data)
}

// Close ends the session from this side and tells the peer.
func (s *socketStream) Close(code websocket.StatusCode, reason string) error {
	if !s.markClosed(code, reason) {
		return nil
	}
	if len(reason) > 123 {
		reason = reason[:123]
	}
	return s.c.sendJSON(Frame{T: "wclose", ID: s.id, Code: int(code), Reason: reason})
}

// peerClosed ends the session because the peer or the tunnel went away.
func (s *socketStream) peerClosed(code websocket.StatusCode, reason string) {
	s.markClosed(code, reason)
}

func (s *socketStream) markClosed(code websocket.StatusCode, reason string) bool {
	s.mu.Lock()
	if s.closed {
		s.mu.Unlock()
		return false
	}
	s.closed = true
	s.code, s.reason = code, reason
	close(s.changed)
	s.changed = make(chan struct{})
	s.mu.Unlock()
	s.c.mu.Lock()
	if s.c.sockets[s.id] == s {
		delete(s.c.sockets, s.id)
	}
	s.c.mu.Unlock()
	s.credit.close()
	s.cancel()
	return true
}
