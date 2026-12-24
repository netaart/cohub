package main

import (
	"encoding/json"
	"image/jpeg"
	"log/slog"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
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
