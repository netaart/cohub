package tunnel

import (
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"strconv"
	"strings"
	"sync"
)

type httpStream struct {
	id     string
	ctx    context.Context
	cancel context.CancelFunc
	credit *credit
	body   *bodyBuffer
}

func (c *connection) openHTTP(frame Frame) {
	handler, status, message := c.router.HTTP(frame.Space, frame.Scope, frame.Pin, frame.Method, frame.Path)
	if handler == nil {
		c.respondError(frame.ID, status, message)
		return
	}
	ctx, cancel := context.WithCancel(c.ctx)
	stream := &httpStream{id: frame.ID, ctx: ctx, cancel: cancel, credit: newCredit(c.window)}
	if frame.Stream {
		stream.body = newBodyBuffer(func(n int64) {
			if err := c.sendJSON(Frame{T: "hack", ID: frame.ID, N: n}); err != nil {
				cancel()
			}
		})
	}
	c.mu.Lock()
	c.http[frame.ID] = stream
	c.mu.Unlock()
	go c.serveHTTP(stream, handler, frame)
}

func (c *connection) dropHTTP(stream *httpStream) {
	c.mu.Lock()
	if c.http[stream.id] == stream {
		delete(c.http, stream.id)
	}
	c.mu.Unlock()
	stream.cancel()
	stream.credit.close()
	if stream.body != nil {
		stream.body.fail(context.Canceled)
	}
}

func (c *connection) serveHTTP(stream *httpStream, handler http.Handler, frame Frame) {
	defer c.dropHTTP(stream)
	var body io.Reader = http.NoBody
	if stream.body != nil {
		body = stream.body
	}
	request, err := http.NewRequestWithContext(stream.ctx, frame.Method, "http://sandbox"+frame.Path, body)
	if err != nil {
		c.respondError(stream.id, http.StatusBadRequest, "invalid request")
		return
	}
	for key, value := range frame.Headers {
		request.Header.Set(key, value)
	}
	if length, err := strconv.ParseInt(frame.Headers["content-length"], 10, 64); err == nil && length >= 0 {
		request.ContentLength = length
	} else if stream.body != nil {
		request.ContentLength = -1
	}
	writer := &responseWriter{c: c, stream: stream, header: http.Header{}}
	defer func() {
		if recovered := recover(); recovered != nil {
			if recovered != http.ErrAbortHandler {
				c.logger.Error("relay request handler panicked", slog.Any("panic", recovered), slog.String("path", request.URL.Path))
			}
			if writer.wroteHeader {
				_ = c.sendJSON(Frame{T: "herr", ID: stream.id, Message: "request failed"})
			} else {
				c.respondError(stream.id, http.StatusInternalServerError, "request failed")
			}
		}
	}()
	handler.ServeHTTP(writer, request)
	if stream.ctx.Err() != nil {
		return
	}
	if !writer.wroteHeader {
		writer.WriteHeader(http.StatusOK)
	}
	if writer.err != nil {
		_ = c.sendJSON(Frame{T: "herr", ID: stream.id, Message: "response interrupted"})
		return
	}
	_ = c.sendJSON(Frame{T: "hend", ID: stream.id})
}

func (c *connection) respondError(id string, status int, message string) {
	body, _ := json.Marshal(map[string]interface{}{"error": map[string]string{"code": http.StatusText(status), "message": message}})
	if c.sendJSON(responseHead{T: "hres", ID: id, Status: status, Headers: map[string]interface{}{"content-type": "application/json"}}) != nil {
		return
	}
	if c.sendBinary(KindResponseChunk, id, body) != nil {
		return
	}
	_ = c.sendJSON(Frame{T: "hend", ID: id})
}

type responseWriter struct {
	c           *connection
	stream      *httpStream
	header      http.Header
	wroteHeader bool
	err         error
}

func (w *responseWriter) Header() http.Header { return w.header }

func (w *responseWriter) WriteHeader(status int) {
	// The relay carries only the final response.
	if w.wroteHeader || status < http.StatusOK {
		return
	}
	w.wroteHeader = true
	headers := make(map[string]interface{}, len(w.header))
	for key, values := range w.header {
		name := strings.ToLower(key)
		if len(values) == 1 {
			headers[name] = values[0]
		} else if len(values) > 1 {
			headers[name] = values
		}
	}
	w.err = w.c.sendJSON(responseHead{T: "hres", ID: w.stream.id, Status: status, Headers: headers})
}

func (w *responseWriter) Write(data []byte) (int, error) {
	if !w.wroteHeader {
		w.WriteHeader(http.StatusOK)
	}
	written := 0
	for written < len(data) && w.err == nil {
		chunk := data[written:min(len(data), written+Slice)]
		if w.err = w.stream.credit.acquire(w.stream.ctx, int64(len(chunk))); w.err != nil {
			break
		}
		if w.err = w.c.sendBinary(KindResponseChunk, w.stream.id, chunk); w.err != nil {
			break
		}
		written += len(chunk)
	}
	return written, w.err
}

func (w *responseWriter) Flush() {}

// bodyBuffer holds a streamed request body. The relay never sends more than
// its body window ahead of our `hack`s, so the buffer stays bounded.
type bodyBuffer struct {
	mu      sync.Mutex
	chunks  [][]byte
	ended   bool
	err     error
	pending int64
	changed chan struct{}
	ack     func(n int64)
}

func newBodyBuffer(ack func(n int64)) *bodyBuffer {
	return &bodyBuffer{changed: make(chan struct{}), ack: ack}
}

func (b *bodyBuffer) signal() {
	close(b.changed)
	b.changed = make(chan struct{})
}

func (b *bodyBuffer) push(data []byte) {
	b.mu.Lock()
	if !b.ended && b.err == nil && len(data) > 0 {
		b.chunks = append(b.chunks, data)
		b.signal()
	}
	b.mu.Unlock()
}

func (b *bodyBuffer) end() {
	b.mu.Lock()
	b.ended = true
	b.signal()
	b.mu.Unlock()
}

func (b *bodyBuffer) fail(err error) {
	b.mu.Lock()
	if b.err == nil {
		b.err = err
		b.signal()
	}
	b.mu.Unlock()
}

func (b *bodyBuffer) Read(p []byte) (int, error) {
	for {
		b.mu.Lock()
		if b.err != nil {
			err := b.err
			b.mu.Unlock()
			return 0, err
		}
		if len(b.chunks) > 0 {
			n := copy(p, b.chunks[0])
			if n == len(b.chunks[0]) {
				b.chunks = b.chunks[1:]
			} else {
				b.chunks[0] = b.chunks[0][n:]
			}
			b.pending += int64(n)
			flush := int64(0)
			if b.pending >= ackBatch || len(b.chunks) == 0 {
				flush, b.pending = b.pending, 0
			}
			b.mu.Unlock()
			if flush > 0 {
				b.ack(flush)
			}
			return n, nil
		}
		if b.ended {
			b.mu.Unlock()
			return 0, io.EOF
		}
		wait := b.changed
		b.mu.Unlock()
		<-wait
	}
}

var _ io.Reader = (*bodyBuffer)(nil)
