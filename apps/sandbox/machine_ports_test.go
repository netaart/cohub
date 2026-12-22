package main

import (
	"net"
	"net/http"
	"net/http/httptest"
	"strconv"
	"testing"
)

func TestPortPreviewReachesEitherLoopbackAddress(t *testing.T) {
	for _, address := range []string{"127.0.0.1:0", "[::1]:0"} {
		listener, err := net.Listen("tcp", address)
		if err != nil {
			t.Logf("skipping %s: %v", address, err)
			continue
		}
		server := &http.Server{Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			http.Redirect(w, r, "http://"+listener.Addr().String()+"/next", http.StatusFound)
		})}
		go server.Serve(listener)
		port := listener.Addr().(*net.TCPAddr).Port
		router := &machineRouter{config: func() machineConfig { return machineConfig{Ports: []int{port}} }}
		handler, _, message := router.previewPort([]string{"preview:port"}, http.MethodGet, "/ports/"+strconv.Itoa(port)+"/")
		if handler == nil {
			t.Fatal(message)
		}
		response := httptest.NewRecorder()
		handler.ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/", nil))
		if response.Code != http.StatusFound || response.Header().Get("Location") != "/next" {
			t.Errorf("%s: status = %d, location = %q", address, response.Code, response.Header().Get("Location"))
		}
		server.Close()
	}
}
