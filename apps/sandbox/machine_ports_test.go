package main

import (
	"bytes"
	"compress/gzip"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"
)

func portRouter(port int) *machineRouter {
	return &machineRouter{config: func() machineConfig { return machineConfig{Ports: []int{port}} }}
}

func TestPortReachesEitherLoopbackAddress(t *testing.T) {
	for _, address := range []string{"127.0.0.1:0", "[::1]:0"} {
		listener, err := net.Listen("tcp", address)
		if err != nil {
			t.Logf("skipping %s: %v", address, err)
			continue
		}
		server := &http.Server{Handler: http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusTeapot) })}
		go server.Serve(listener)
		port := listener.Addr().(*net.TCPAddr).Port
		handler, _, message := portRouter(port).proxyPort([]string{"ports:public"}, "/ports/"+strconv.Itoa(port)+"/")
		if handler == nil {
			t.Fatal(message)
		}
		response := httptest.NewRecorder()
		handler.ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/", nil))
		if response.Code != http.StatusTeapot {
			t.Errorf("%s: status = %d", address, response.Code)
		}
		server.Close()
	}
}

func TestPortForwardsRequestsWhole(t *testing.T) {
	var packed bytes.Buffer
	writer := gzip.NewWriter(&packed)
	_, _ = writer.Write([]byte("packed"))
	_ = writer.Close()
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		w.Header().Add("Set-Cookie", "a=1")
		w.Header().Add("Set-Cookie", "b=2")
		w.Header().Set("Content-Encoding", "gzip")
		w.Header().Set("X-Seen", strings.Join([]string{r.Method, r.URL.RequestURI(), r.Host, r.Header.Get("Origin"), r.Header.Get("X-Forwarded-Host"), r.Header.Get("Authorization"), string(body)}, " "))
		_, _ = w.Write(packed.Bytes())
	}))
	defer server.Close()
	port := server.Listener.Addr().(*net.TCPAddr).Port
	value := strconv.Itoa(port)
	handler, _, message := portRouter(port).proxyPort([]string{"ports:public"}, "/ports/"+value+"/api/a%2Fb?q=1")
	if handler == nil {
		t.Fatal(message)
	}
	request := httptest.NewRequest(http.MethodPost, "/", io.MultiReader(strings.NewReader("body")))
	for key, header := range map[string]string{"Origin": "https://abc123-relay.test", "X-Forwarded-Host": "abc123-relay.test", "X-Forwarded-Proto": "https", "Authorization": "Bearer app", "Accept-Encoding": "gzip"} {
		request.Header.Set(key, header)
	}
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, request)
	if want := "POST /api/a%2Fb?q=1 abc123-relay.test https://abc123-relay.test abc123-relay.test Bearer app body"; response.Header().Get("X-Seen") != want {
		t.Errorf("the server saw %q, want %q", response.Header().Get("X-Seen"), want)
	}
	if !bytes.Equal(response.Body.Bytes(), packed.Bytes()) || len(response.Header().Values("Set-Cookie")) != 2 {
		t.Errorf("the response changed: %v", response.Header())
	}
	if handler, status, _ := portRouter(port).proxyPort([]string{"files:read"}, "/ports/"+value+"/"); handler != nil || status != http.StatusForbidden {
		t.Errorf("another scope reached the port: %d", status)
	}
}
