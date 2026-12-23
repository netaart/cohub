package main

import (
	"encoding/json"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"

	"github.com/cohub/apps/sandbox/tunnel"
)

func TestOwnerChangesSettings(t *testing.T) {
	dir, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	folder := filepath.Join(dir, "project")
	if err := os.MkdirAll(filepath.Join(folder, "nested"), 0o755); err != nil {
		t.Fatal(err)
	}
	link := filepath.Join(dir, "link")
	if err := os.Symlink(folder, link); err != nil {
		t.Skip(err)
	}
	path := filepath.Join(dir, "machine.json")
	if err := os.WriteFile(path, []byte(`{"apiUrl":"https://example.test","credential":"chm_test","roots":[],"later":{"kept":true}}`), 0o600); err != nil {
		t.Fatal(err)
	}
	m := &machine{configPath: path, logger: slog.Default()}
	r := &machineRouter{config: m.currentConfig, change: m.changeSettings}
	post := func(body string, want int) settingsResult {
		t.Helper()
		handler, _, message := r.HTTP("", []string{"settings:write"}, nil, http.MethodPost, "/settings")
		if handler == nil {
			t.Fatal(message)
		}
		w := httptest.NewRecorder()
		handler.ServeHTTP(w, httptest.NewRequest(http.MethodPost, "/settings", strings.NewReader(body)))
		if w.Code != want {
			t.Fatalf("%s: got %d %s, want %d", body, w.Code, w.Body, want)
		}
		var result settingsResult
		_ = json.Unmarshal(w.Body.Bytes(), &result)
		return result
	}
	quoted, _ := json.Marshal(link)
	if result := post(`{"allowFolder":`+string(quoted)+`}`, 200); result.Folder != folder {
		t.Fatalf("folder = %q, want its real path %q", result.Folder, folder)
	}
	nested, _ := json.Marshal(filepath.Join(folder, "nested"))
	post(`{"allowFolder":`+string(nested)+`}`, 200)
	t.Setenv("HOME", dir)
	if result := post(`{"allowFolder":"~/project"}`, 200); runtime.GOOS != "windows" && result.Folder != folder {
		t.Fatalf("home folder = %q", result.Folder)
	}
	post(`{"allowPort":5173}`, 200)
	post(`{"allowPort":3000}`, 200)
	post(`{"disallowPort":5173}`, 200)
	for _, body := range []string{`{}`, `{"allowPort":65536}`, `{"allowFolder":"relative"}`, `{"allowFolder":"/no/such/folder"}`, `not json`} {
		post(body, 422)
	}

	config := m.currentConfig()
	if len(config.Roots) != 1 || config.Roots[0] != folder || len(config.Ports) != 1 || config.Ports[0] != 3000 {
		t.Fatalf("config = %+v", config)
	}
	data, _ := os.ReadFile(path)
	if !strings.Contains(string(data), `"kept": true`) || !strings.Contains(string(data), "chm_test") {
		t.Fatalf("other values were lost: %s", data)
	}
	if info, _ := os.Stat(path); runtime.GOOS != "windows" && info.Mode().Perm() != 0o600 {
		t.Fatalf("mode = %v", info.Mode())
	}

	for _, tc := range []struct {
		space  string
		scope  []string
		pin    *tunnel.Pin
		method string
		status int
	}{
		{"space", []string{"settings:write"}, nil, http.MethodPost, 404},
		{"", []string{"folders:read"}, nil, http.MethodPost, 403},
		{"", []string{"settings:write", "folders:read"}, nil, http.MethodPost, 403},
		{"", []string{"settings:write"}, &tunnel.Pin{Path: "/x"}, http.MethodPost, 403},
		{"", []string{"settings:write"}, nil, http.MethodGet, 405},
	} {
		if handler, status, _ := r.HTTP(tc.space, tc.scope, tc.pin, tc.method, "/settings"); handler != nil || status != tc.status {
			t.Errorf("%+v: got %d", tc, status)
		}
	}
}

func TestPortKeysGoWithTheirPort(t *testing.T) {
	path := filepath.Join(t.TempDir(), "machine.json")
	write := func(ports, keys string) {
		t.Helper()
		if err := os.WriteFile(path, []byte(`{"apiUrl":"https://example.test","credential":"chm_test","ports":`+ports+`,"portKeys":`+keys+`}`), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	m := &machine{configPath: path, logger: slog.Default()}
	key := func(port int) string {
		t.Helper()
		addresses, err := m.portAddresses()
		if err != nil || len(addresses) != len(m.currentConfig().PortKeys) {
			t.Fatalf("addresses = %v, config = %+v, err = %v", addresses, m.currentConfig(), err)
		}
		for _, address := range addresses {
			if address.Port == port {
				return address.Key
			}
		}
		return ""
	}
	change := func(change settingsChange) {
		t.Helper()
		if _, err := m.changeSettings(change); err != nil {
			t.Fatal(err)
		}
	}
	write(`[3000]`, `{"3000":"kept","5173":"orphan"}`)
	change(settingsChange{AllowPort: 5173})
	first := key(5173)
	if len(first) < 20 || key(5173) != first || key(3000) != "kept" {
		t.Fatalf("keys = %v", m.currentConfig().PortKeys)
	}
	change(settingsChange{AllowPort: 5173})
	if key(5173) != first {
		t.Fatal("allowing an open port changed its key")
	}
	change(settingsChange{DisallowPort: 5173})
	change(settingsChange{AllowPort: 5173})
	if again := key(5173); again == "" || again == first {
		t.Fatalf("key = %q after the port was closed", again)
	}
	write(`[]`, `{"3000":"orphan"}`)
	if key(3000) != "" || len(m.currentConfig().PortKeys) != 0 {
		t.Fatal("kept the key of a closed port")
	}
}

func TestOwnerBrowsesFoldersOthersMayNot(t *testing.T) {
	dir, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"project/src", ".hidden"} {
		if err := os.MkdirAll(filepath.Join(dir, name), 0o755); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.WriteFile(filepath.Join(dir, "file"), nil, 0o600); err != nil {
		t.Fatal(err)
	}
	t.Setenv("HOME", dir)
	r := &machineRouter{config: func() machineConfig { return machineConfig{} }}
	list := func(scope []string, path string) (int, folderListing) {
		target := "/folders?path=" + path
		handler, _, message := r.HTTP("", scope, nil, http.MethodGet, target)
		if handler == nil {
			t.Fatal(message)
		}
		w := httptest.NewRecorder()
		handler.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/", nil))
		var listing folderListing
		_ = json.Unmarshal(w.Body.Bytes(), &listing)
		return w.Code, listing
	}
	owner := []string{"folders:browse", "folders:read"}
	if runtime.GOOS != "windows" {
		if _, places := list(owner, ""); len(places.Folders) != 2 || places.Folders[0].Path != dir || places.Folders[1].Path != "/" {
			t.Errorf("places = %+v", places.Folders)
		}
	}
	if status, home := list(owner, dir); status != 200 || len(home.Folders) != 1 || home.Folders[0].Name != "project" || home.Parent == nil {
		t.Errorf("status %d, home = %+v", status, home)
	}
	if status, _ := list(owner, filepath.Join(dir, "gone")); status != 404 {
		t.Errorf("missing folder: status %d", status)
	}
	if status, _ := list([]string{"folders:read"}, dir); status != 403 {
		t.Errorf("without folders:browse: status %d", status)
	}
}

func TestJoinDesktopFollowsTheSignedInSession(t *testing.T) {
	if runtime.GOOS != "linux" {
		t.Skip("systemd only")
	}
	bin := t.TempDir()
	started := startedOnDesktop
	startedOnDesktop = false
	defer func() { startedOnDesktop = started }()
	t.Setenv("PATH", bin)
	for _, key := range []string{"DISPLAY", "WAYLAND_DISPLAY", "XAUTHORITY"} {
		t.Setenv(key, "")
	}
	session := func(env string) {
		t.Helper()
		if err := os.WriteFile(filepath.Join(bin, "systemctl"), []byte("#!/bin/sh\necho '"+env+"'\n"), 0o755); err != nil {
			t.Fatal(err)
		}
		joinDesktop(t.Context())
	}
	session("LANG=C\nDISPLAY=:1\nXAUTHORITY=/run/user/1/auth")
	if os.Getenv("DISPLAY") != ":1" || os.Getenv("XAUTHORITY") != "/run/user/1/auth" {
		t.Fatal("did not take the session's display")
	}
	session("LANG=C")
	if _, set := os.LookupEnv("DISPLAY"); set {
		t.Fatal("kept the display of a session that ended")
	}
}
