package tunnel

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/coder/websocket"
)

type fakeRelay struct {
	t      *testing.T
	server *httptest.Server
	conns  chan *websocket.Conn
	window int64
}

func newFakeRelay(t *testing.T, window int64) *fakeRelay {
	relay := &fakeRelay{t: t, conns: make(chan *websocket.Conn, 4), window: window}
	relay.server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer machine-token" {
			http.Error(w, "unauthorized", http.StatusUnauthorized)
			return
		}
		conn, err := websocket.Accept(w, r, nil)
		if err != nil {
			return
		}
		conn.SetReadLimit(readLimit)
		data, _ := json.Marshal(Frame{T: "registered", Proto: Protocol, Window: relay.window})
		_ = conn.Write(r.Context(), websocket.MessageText, data)
		relay.conns <- conn
		<-r.Context().Done()
	}))
	t.Cleanup(relay.server.Close)
	return relay
}

func (r *fakeRelay) url() string { return "ws" + strings.TrimPrefix(r.server.URL, "http") }

func (r *fakeRelay) accept() *websocket.Conn {
	select {
	case conn := <-r.conns:
		return conn
	case <-time.After(5 * time.Second):
		r.t.Fatal("machine never connected")
		return nil
	}
}

func send(t *testing.T, conn *websocket.Conn, value interface{}) {
	t.Helper()
	data, _ := json.Marshal(value)
	if err := conn.Write(context.Background(), websocket.MessageText, data); err != nil {
		t.Fatal(err)
	}
}

type received struct {
	frame   map[string]interface{}
	kind    byte
	id      string
	payload []byte
}

func next(t *testing.T, conn *websocket.Conn) received {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	kind, data, err := conn.Read(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if kind == websocket.MessageBinary {
		k, id, payload, err := decodeBinary(data)
		if err != nil {
			t.Fatal(err)
		}
		return received{kind: k, id: id, payload: payload}
	}
	var frame map[string]interface{}
	_ = json.Unmarshal(data, &frame)
	return received{frame: frame}
}

type testRouter struct {
	handler http.Handler
	session SessionFunc
}

func (r testRouter) HTTP(space string, scope []string, pin *Pin, method, path string) (http.Handler, int, string) {
	if space != "space-1" {
		return nil, http.StatusNotFound, "unknown space"
	}
	return r.handler, 0, ""
}

func (r testRouter) Session(space string, scope []string, path string) (SessionFunc, string) {
	if space != "space-1" {
		return nil, "unknown space"
	}
	return r.session, ""
}

func (r testRouter) Socket([]string, string, http.Header) (SocketFunc, string) {
	return nil, "no sockets"
}

func startClient(t *testing.T, relay *fakeRelay, router Router) (context.CancelFunc, chan error) {
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan error, 1)
	go func() {
		done <- Run(ctx, Options{
			Dial:   func(context.Context) (string, string, error) { return relay.url(), "machine-token", nil },
			Router: router,
			Logger: slog.New(slog.NewTextHandler(io.Discard, nil)),
		})
	}()
	t.Cleanup(cancel)
	return cancel, done
}

func TestRangeReadWaitsForCredit(t *testing.T) {
	content := bytes.Repeat([]byte("0123456789"), 60_000)
	relay := newFakeRelay(t, Slice)
	startClient(t, relay, testRouter{handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.ServeContent(w, r, "a.bin", time.Unix(0, 0), bytes.NewReader(content))
	})})
	conn := relay.accept()

	send(t, conn, Frame{T: "hreq", ID: "h1", Space: "space-1", Scope: []string{"files:read"}, Method: "GET", Path: "/files?path=a.bin", Headers: map[string]string{"range": "bytes=10-"}})
	head := next(t, conn)
	if head.frame["t"] != "hres" || head.frame["status"] != float64(http.StatusPartialContent) {
		t.Fatalf("head = %v", head.frame)
	}
	var body []byte
	for {
		got := next(t, conn)
		if got.frame["t"] == "hend" {
			break
		}
		if got.kind != KindResponseChunk || got.id != "h1" || len(got.payload) > Slice {
			t.Fatalf("unexpected frame %+v", got)
		}
		body = append(body, got.payload...)
		send(t, conn, Frame{T: "ack", ID: "h1", N: int64(len(got.payload))})
	}
	if !bytes.Equal(body, content[10:]) {
		t.Fatalf("body has %d bytes, want %d", len(body), len(content)-10)
	}
}

func TestUnknownSpaceIsRefused(t *testing.T) {
	relay := newFakeRelay(t, DefaultWindow)
	startClient(t, relay, testRouter{})
	conn := relay.accept()
	send(t, conn, Frame{T: "hreq", ID: "h1", Space: "other", Method: "GET", Path: "/files?path=a"})
	if head := next(t, conn); head.frame["status"] != float64(http.StatusNotFound) {
		t.Fatalf("head = %v", head.frame)
	}
	send(t, conn, Frame{T: "wopen", ID: "w1", Space: "other", Path: "/session"})
	for {
		got := next(t, conn)
		if got.frame["t"] == "werr" {
			return
		}
	}
}

func TestStreamedBodyIsAcknowledged(t *testing.T) {
	relay := newFakeRelay(t, DefaultWindow)
	uploaded := make(chan []byte, 1)
	startClient(t, relay, testRouter{handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		data, _ := io.ReadAll(r.Body)
		uploaded <- data
		w.WriteHeader(http.StatusCreated)
	})})
	conn := relay.accept()
	send(t, conn, Frame{T: "hreq", ID: "h2", Space: "space-1", Method: "PUT", Path: "/files?path=a", Headers: map[string]string{}, Stream: true})
	part := bytes.Repeat([]byte("x"), 100_000)
	for range 2 {
		frame, _ := encodeBinary(KindRequestBody, "h2", part)
		_ = conn.Write(context.Background(), websocket.MessageBinary, frame)
	}
	send(t, conn, Frame{T: "hreqend", ID: "h2"})

	acked := int64(0)
	for {
		got := next(t, conn)
		switch got.frame["t"] {
		case "hack":
			acked += int64(got.frame["n"].(float64))
		case "hres":
			if got.frame["status"] != float64(http.StatusCreated) {
				t.Fatalf("head = %v", got.frame)
			}
		case "hend":
			if acked != 200_000 {
				t.Fatalf("acknowledged %d bytes, want 200000", acked)
			}
			if data := <-uploaded; len(data) != 200_000 {
				t.Fatalf("handler read %d bytes", len(data))
			}
			return
		}
	}
}

func TestSessionIsBridged(t *testing.T) {
	relay := newFakeRelay(t, DefaultWindow)
	startClient(t, relay, testRouter{session: func(ctx context.Context, conn Conn, remote string) {
		for {
			data, err := conn.Read(ctx)
			if err != nil {
				return
			}
			_ = conn.Write(ctx, append([]byte("echo:"), data...))
		}
	}})
	conn := relay.accept()
	send(t, conn, Frame{T: "wopen", ID: "w1", Space: "space-1", Scope: []string{"session"}, Path: "/session"})
	if got := next(t, conn); got.frame["t"] != "wopened" {
		t.Fatalf("got %v", got.frame)
	}
	frame, _ := encodeBinary(KindSocketText, "w1", []byte("hi"))
	_ = conn.Write(context.Background(), websocket.MessageBinary, frame)
	if got := next(t, conn); got.kind != KindSocketText || string(got.payload) != "echo:hi" {
		t.Fatalf("got %+v", got)
	}
	send(t, conn, Frame{T: "wclose", ID: "w1", Code: 1000})
	send(t, conn, Frame{T: "wopen", ID: "w2", Space: "space-1", Scope: []string{"session"}, Path: "/session"})
	if got := next(t, conn); got.frame["t"] != "wopened" || got.frame["id"] != "w2" {
		t.Fatalf("got %v", got.frame)
	}
}

func TestRevocationStopsRedialing(t *testing.T) {
	relay := newFakeRelay(t, DefaultWindow)
	_, done := startClient(t, relay, testRouter{})
	conn := relay.accept()
	_ = conn.Close(CloseRevoked, "machine removed")
	select {
	case err := <-done:
		var fatal *FatalError
		if !errors.As(err, &fatal) || fatal.Code != CloseRevoked {
			t.Fatalf("Run returned %v", err)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("Run kept going after revocation")
	}
}
