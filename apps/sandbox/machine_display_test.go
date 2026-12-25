package main

import (
	"context"
	"encoding/json"
	"image/jpeg"
	"log/slog"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/coder/websocket"
)

func TestMachineDisplay(t *testing.T) {
	config := filepath.Join(t.TempDir(), "machine.json")
	write := func(path, data string) {
		t.Helper()
		if err := os.WriteFile(path, []byte(data), 0600); err != nil {
			t.Fatal(err)
		}
	}
	write(config, `{"apiUrl":"https://example.test","credential":"chm_test","machineId":"mine"}`)
	grant := config + ".display.json"
	allow := func(id string, duration time.Duration) {
		data, _ := json.Marshal(map[string]any{"machineId": id, "until": time.Now().Add(duration).UnixMilli()})
		write(grant, string(data))
	}
	r := machineRouter{display: &machineDisplay{configPath: config, machineID: "mine", logger: slog.Default(), spec: "test"}}
	const snapshot, input = "/display/snapshot", "/display/input"
	for _, tc := range []struct {
		space, scope, verb, path string
		status                   int
	}{
		{"space", "display:read", "GET", snapshot, 404},
		{"", "folders:read", "GET", snapshot, 403},
		{"", "display:read", "POST", input, 403},
		{"", "display:input", "GET", snapshot, 403},
		{"", "display:input", "GET", input, 405},
		{"", "display:input", "POST", "/display/enable", 404},
	} {
		if h, status, _ := r.HTTP(tc.space, []string{tc.scope}, nil, tc.verb, tc.path); h != nil || status != tc.status {
			t.Fatalf("%+v: got %d", tc, status)
		}
	}
	read, _, _ := r.HTTP("", []string{"display:read"}, nil, "GET", snapshot)
	send, _, _ := r.HTTP("", []string{"display:input"}, nil, "POST", input)
	request := func(body string, want int) *httptest.ResponseRecorder {
		t.Helper()
		w := httptest.NewRecorder()
		if body == "" {
			read.ServeHTTP(w, httptest.NewRequest("GET", snapshot, nil))
		} else {
			send.ServeHTTP(w, httptest.NewRequest("POST", input, strings.NewReader(body)))
		}
		if w.Code != want {
			t.Fatalf("got %d, want %d", w.Code, want)
		}
		return w
	}
	const click = `{"type":"click","x":0.1,"y":0.25}`
	request("", 403)
	allow("other", time.Minute)
	request(click, 403)
	allow("mine", -time.Second)
	request("", 403)
	allow("mine", time.Minute)
	request(`{"type":"click","x":1.1,"y":0}`, 400)
	request(`{"type":"text","text":"`+strings.Repeat("a", 4097)+`"}`, 400)
	request(`{"type":"key","key":"Enter"}`, 400)
	shot := request("", 200)
	if _, err := jpeg.DecodeConfig(shot.Body); err != nil {
		t.Fatal(err)
	}
	request(click, 204)
	request(`{"type":"text","text":"Hello 世界"}`, 204)
	if err := os.Remove(grant); err != nil {
		t.Fatal(err)
	}
	request(click, 403)
	request("", 403)
	allow("mine", time.Minute)
	write(config, "{")
	request(click, 403)
}

type liveSocket struct {
	ctx      context.Context
	accepted string
	in       chan string
	out      chan map[string]any
}

func (s *liveSocket) Context() context.Context                 { return s.ctx }
func (s *liveSocket) Accept(protocol string) error             { s.accepted = protocol; return nil }
func (s *liveSocket) Close(websocket.StatusCode, string) error { return nil }
func (s *liveSocket) ReadMessage(ctx context.Context) (websocket.MessageType, []byte, error) {
	select {
	case text := <-s.in:
		return websocket.MessageText, []byte(text), nil
	case <-ctx.Done():
		return 0, nil, ctx.Err()
	}
}
func (s *liveSocket) WriteMessage(_ context.Context, kind websocket.MessageType, data []byte) error {
	message := map[string]any{"type": "still"}
	if kind == websocket.MessageText {
		message = nil
		if err := json.Unmarshal(data, &message); err != nil {
			return err
		}
	}
	s.out <- message
	return nil
}

func TestMachineLiveDisplay(t *testing.T) {
	config := filepath.Join(t.TempDir(), "machine.json")
	grant := config + ".display.json"
	allow := func() {
		data, _ := json.Marshal(map[string]any{"machineId": "mine", "until": time.Now().Add(time.Minute).UnixMilli()})
		if err := os.WriteFile(grant, data, 0600); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.WriteFile(config, []byte(`{"apiUrl":"https://example.test","credential":"chm_test","machineId":"mine"}`), 0600); err != nil {
		t.Fatal(err)
	}
	r := machineRouter{display: &machineDisplay{configPath: config, machineID: "mine", logger: slog.Default(), spec: "test"}}
	if serve, _ := r.Socket([]string{"display:input"}, "/display/live", nil); serve != nil {
		t.Fatal("served a viewer who may not see the screen")
	}
	watch := func(scope ...string) (*liveSocket, chan error) {
		serve, message := r.Socket(scope, "/display/live?user=u1", nil)
		if serve == nil {
			t.Fatal(message)
		}
		socket := &liveSocket{ctx: t.Context(), in: make(chan string, 4), out: make(chan map[string]any, 256)}
		ended := make(chan error, 1)
		go func() { ended <- serve(t.Context(), socket) }()
		return socket, ended
	}
	expect := func(socket *liveSocket, kind string) map[string]any {
		t.Helper()
		deadline := time.After(5 * time.Second)
		for {
			select {
			case message := <-socket.out:
				if message["type"] == kind {
					return message
				}
			case <-deadline:
				t.Fatalf("no %s came", kind)
			}
		}
	}

	refused, _ := watch("display:read")
	if closed := expect(refused, "closed"); closed["reason"] != "off" || refused.accepted != liveProtocol {
		t.Fatalf("without consent: %v", closed)
	}

	allow()
	viewer, viewerEnded := watch("display:read")
	if ready := expect(viewer, "ready"); ready["control"] != false {
		t.Fatalf("a viewer got control: %v", ready)
	}
	expect(viewer, "still")
	owner, ownerEnded := watch("display:read", "display:input")
	if ready := expect(owner, "ready"); ready["control"] != true {
		t.Fatalf("the owner got no control: %v", ready)
	}

	if err := os.Remove(grant); err != nil {
		t.Fatal(err)
	}
	for socket, ended := range map[*liveSocket]chan error{viewer: viewerEnded, owner: ownerEnded} {
		if closed := expect(socket, "closed"); closed["reason"] != "off" {
			t.Fatalf("after consent was withdrawn: %v", closed)
		}
		<-ended
	}
	r.display.mu.Lock()
	defer r.display.mu.Unlock()
	if r.display.screen != nil {
		t.Fatal("the desktop was not let go")
	}
}
