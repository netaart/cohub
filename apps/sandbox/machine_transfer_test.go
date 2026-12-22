package main

import (
	"net/http/httptest"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"

	"github.com/cohub/apps/sandbox/tunnel"
)

func TestMachineTransfer(t *testing.T) {
	home, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	t.Setenv("HOME", home)
	t.Setenv("USERPROFILE", home)
	root := filepath.Join(home, "allowed")
	if err := os.Mkdir(root, 0o700); err != nil {
		t.Fatal(err)
	}
	r := machineRouter{config: func() machineConfig { return machineConfig{Roots: []string{root}} }}
	call := func(method, path, body string, size, want int) string {
		t.Helper()
		scope := "transfer:read"
		if method == "PUT" {
			scope = "transfer:write"
		}
		handler, _, _ := r.HTTP("", []string{scope}, &tunnel.Pin{Path: path}, method, "/transfer")
		w := httptest.NewRecorder()
		req := httptest.NewRequest(method, "/transfer", strings.NewReader(body))
		req.Header.Set(transferSize, strconv.Itoa(size))
		handler.ServeHTTP(w, req)
		if w.Code != want {
			t.Fatalf("%s %s: got %d %s, want %d", method, path, w.Code, w.Body.String(), want)
		}
		return w.Body.String()
	}
	file := filepath.Join(root, "file")
	for _, scope := range []string{"files:write", "transfer:read"} {
		if _, status, _ := r.HTTP("", []string{scope}, &tunnel.Pin{Path: file}, "PUT", "/transfer"); status != 403 {
			t.Fatalf("allowed %s", scope)
		}
	}
	call("PUT", file, "part", 5, 400)
	call("PUT", file, "extra", 4, 400)
	if entries, err := os.ReadDir(root); err != nil || len(entries) != 0 {
		t.Fatalf("partial upload left files: %v %v", entries, err)
	}
	call("PUT", "~/allowed/file", "data", 4, 204)
	call("PUT", file, "", 0, 409)
	if got := call("GET", file, "", 0, 200); got != "data" {
		t.Fatalf("unexpected download %q", got)
	}
	call("PUT", "~/allowed/empty", "", 0, 204)
	for _, path := range []string{"~/outside", "~/allowed/../outside", "relative", "~/allowed-other/x"} {
		call("GET", path, "", 0, 403)
		call("PUT", path, "", 0, 403)
	}
	if err := os.Link(file, filepath.Join(home, "link")); err != nil {
		t.Fatal(err)
	}
	call("GET", file, "", 0, 403)
	if err := os.Symlink(home, filepath.Join(root, "link")); err != nil {
		t.Skip(err)
	}
	call("GET", "~/allowed/link/link", "", 0, 403)
	call("PUT", "~/allowed/link/new", "", 0, 403)
	call("GET", "~/allowed/link", "", 0, 403)
	call("PUT", "~/allowed/link", "", 0, 409)
	if err := os.Rename(root, root+"-old"); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(home, root); err != nil {
		t.Fatal(err)
	}
	call("PUT", "~/allowed/new", "", 0, 403)
}
