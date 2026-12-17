package tunnel

import (
	"context"
	"sync"

	"github.com/coder/websocket"
)

// socketStream is one peer WebSocket the relay bridged to this machine, served
// as a protocol session.
type socketStream struct {
	id      string
	c       *connection
	ctx     context.Context
	cancel  context.CancelFunc
	credit  *credit
	mu      sync.Mutex
	inbox   [][]byte
	backlog int
	closed  bool
	code    websocket.StatusCode
	reason  string
	changed chan struct{}
}

func (c *connection) openSocket(frame Frame) {
	serve, refusal := c.router.Session(frame.Space, frame.Scope, frame.Path)
	if serve == nil {
		_ = c.sendJSON(Frame{T: "werr", ID: frame.ID, Message: refusal})
		return
	}
	ctx, cancel := context.WithCancel(c.ctx)
	socket := &socketStream{id: frame.ID, c: c, ctx: ctx, cancel: cancel, credit: newCredit(c.window), changed: make(chan struct{})}
	c.mu.Lock()
	c.sockets[frame.ID] = socket
	c.mu.Unlock()
	if err := c.sendJSON(Frame{T: "wopened", ID: frame.ID}); err != nil {
		socket.peerClosed(websocket.StatusServiceRestart, "relay tunnel lost")
		return
	}
	go func() {
		serve(ctx, socket, "relay:"+frame.ID)
		_ = socket.Close(websocket.StatusNormalClosure, "closing")
	}()
}

func (s *socketStream) push(data []byte) {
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
	s.inbox = append(s.inbox, data)
	s.backlog += len(data)
	close(s.changed)
	s.changed = make(chan struct{})
	s.mu.Unlock()
}

func (s *socketStream) Read(ctx context.Context) ([]byte, error) {
	for {
		s.mu.Lock()
		if len(s.inbox) > 0 {
			data := s.inbox[0]
			s.inbox = s.inbox[1:]
			s.backlog -= len(data)
			s.mu.Unlock()
			return data, nil
		}
		if s.closed {
			err := websocket.CloseError{Code: s.code, Reason: s.reason}
			s.mu.Unlock()
			return nil, err
		}
		wait := s.changed
		s.mu.Unlock()
		select {
		case <-ctx.Done():
			return nil, ctx.Err()
		case <-wait:
		}
	}
}

func (s *socketStream) Write(ctx context.Context, data []byte) error {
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
	return s.c.sendBinary(KindSocketText, s.id, data)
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
