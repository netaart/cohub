package main

import (
	"log/slog"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/cohub/apps/sandbox/tunnel"
)

func TestMachineRouterChecksScopes(t *testing.T) {
	router := &machineRouter{spaces: map[string]*machineSpace{"space-1": {}}}
	cases := []struct {
		name   string
		space  string
		scope  []string
		pin    *tunnel.Pin
		method string
		path   string
		status int
	}{
		{"read", "space-1", []string{"files:read"}, nil, http.MethodGet, "/files?path=a", 0},
		{"head", "space-1", []string{"files:read"}, nil, http.MethodHead, "/files?path=a", 0},
		{"write", "space-1", []string{"files:write"}, nil, http.MethodPut, "/files?path=a", 0},
		{"write with read scope", "space-1", []string{"files:read"}, nil, http.MethodPut, "/files?path=a", http.StatusForbidden},
		{"read with session scope", "space-1", []string{"session"}, nil, http.MethodGet, "/files?path=a", http.StatusForbidden},
		{"rpc is not relayed", "space-1", []string{"files:read", "files:write", "session"}, nil, http.MethodPost, "/rpc", http.StatusNotFound},
		{"other method", "space-1", []string{"files:write"}, nil, http.MethodDelete, "/files?path=a", http.StatusMethodNotAllowed},
		{"unknown space", "space-2", []string{"files:read"}, nil, http.MethodGet, "/files?path=a", http.StatusNotFound},
		{"pinned file", "space-1", []string{"files:read"}, &tunnel.Pin{Path: "a b.mp4", Version: "1:2:3"}, http.MethodGet, "/files?path=a+b.mp4", 0},
		{"another file than pinned", "space-1", []string{"files:read"}, &tunnel.Pin{Path: "a.mp4"}, http.MethodGet, "/files?path=b.mp4", http.StatusForbidden},
	}
	for _, item := range cases {
		t.Run(item.name, func(t *testing.T) {
			handler, status, _ := router.HTTP(item.space, item.scope, item.pin, item.method, item.path)
			if item.status == 0 && handler == nil {
				t.Fatalf("refused with %d", status)
			}
			if item.status != 0 && (handler != nil || status != item.status) {
				t.Fatalf("status = %d, want %d", status, item.status)
			}
		})
	}

	if serve, _ := router.Session("space-1", []string{"files:read"}, "/session"); serve != nil {
		t.Fatal("a session needs the session scope")
	}
	if serve, _ := router.Session("space-1", []string{"session"}, "/session"); serve == nil {
		t.Fatal("session refused")
	}
	if serve, _ := router.Session("space-2", []string{"session"}, "/session"); serve != nil {
		t.Fatal("unknown Space accepted")
	}
}

func TestMachineServesOnlyAllowedFolders(t *testing.T) {
	base := t.TempDir()
	allowed := filepath.Join(base, "projects")
	sibling := filepath.Join(base, "projects-private")
	for _, dir := range []string{filepath.Join(allowed, "site"), sibling} {
		if err := os.MkdirAll(dir, 0o755); err != nil {
			t.Fatal(err)
		}
	}
	escape := filepath.Join(allowed, "escape")
	if err := os.Symlink(sibling, escape); err != nil {
		t.Fatal(err)
	}
	config := machineConfig{Roots: []string{allowed}}
	cases := map[string]string{
		allowed:                        "",
		filepath.Join(allowed, "site"): "",
		sibling:                        "not a folder this computer allows",
		escape:                         "not a folder this computer allows",
		base:                           "not a folder this computer allows",
		filepath.Join(allowed, "..", "projects-private"): "not a folder this computer allows",
		filepath.Join(allowed, "gone"):                   "does not exist",
		filepath.Join(sibling, "gone"):                   "not a folder this computer allows",
	}
	for root, want := range cases {
		err := config.checkRoot(root)
		if want == "" && err != nil || want != "" && (err == nil || !strings.Contains(err.Error(), want)) {
			t.Errorf("checkRoot(%s) = %v, want %q", root, err, want)
		}
	}
	if (machineConfig{}).checkRoot(allowed) == nil {
		t.Error("a machine that allowed nothing served a folder")
	}
}

func TestMachineKeepsAllowedFoldersWhenConfigBreaks(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "machine.json")
	if err := os.WriteFile(path, []byte("{half written"), 0o600); err != nil {
		t.Fatal(err)
	}
	m := &machine{
		configPath: path,
		config:     machineConfig{Roots: []string{dir}},
		logger:     slog.New(slog.DiscardHandler),
		router:     &machineRouter{spaces: map[string]*machineSpace{}},
	}
	serving := m.reconcile([]assignment{{SpaceID: "space-1", Root: filepath.Join(dir, "gone")}})
	if len(serving) != 1 || !strings.Contains(serving[0].Error, "does not exist") {
		t.Fatalf("serving = %+v, want the folder still allowed", serving)
	}
}

func TestMachineGivesEachRunsSpaceItsOwnFolder(t *testing.T) {
	cache := t.TempDir()
	t.Setenv("XDG_CACHE_HOME", cache)
	t.Setenv("HOME", cache)
	t.Setenv("LocalAppData", cache)
	first, err := runsFolder("space-a")
	if err != nil {
		t.Fatal(err)
	}
	second, err := runsFolder("space-b")
	if err != nil {
		t.Fatal(err)
	}
	if first == second || filepath.Dir(first) != filepath.Dir(second) {
		t.Fatalf("runs folders %s and %s, want siblings", first, second)
	}
	for _, id := range []string{"", "..", "a/b", `a\b`, "../x"} {
		if folder, err := runsFolder(id); err == nil {
			t.Errorf("runsFolder(%q) = %s, want refused", id, folder)
		}
	}
}

func TestMachineListsOnlyAllowedFolders(t *testing.T) {
	base := t.TempDir()
	allowed := filepath.Join(base, "projects")
	for _, dir := range []string{filepath.Join(allowed, "site"), filepath.Join(allowed, ".git"), filepath.Join(base, "private")} {
		if err := os.MkdirAll(dir, 0o755); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.WriteFile(filepath.Join(allowed, "notes.txt"), nil, 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(filepath.Join(base, "private"), filepath.Join(allowed, "escape")); err != nil {
		t.Fatal(err)
	}
	config := machineConfig{Roots: []string{allowed}}

	top, _, err := config.listFolders("")
	if err != nil || len(top.Folders) != 1 || top.Folders[0].Path != allowed {
		t.Fatalf("top = %+v, %v; want the allowed folder", top, err)
	}
	inside, _, err := config.listFolders(allowed)
	if err != nil || len(inside.Folders) != 1 || inside.Folders[0].Name != "site" || inside.Parent != nil {
		t.Fatalf("inside = %+v, %v; want only site, and no parent above the allowed folder", inside, err)
	}
	if _, status, err := config.listFolders(base); err == nil || status != http.StatusForbidden {
		t.Fatalf("listing above the allowed folder = %d, %v; want 403", status, err)
	}
	if _, status, err := config.listFolders(filepath.Join(allowed, "gone")); err == nil || status != http.StatusNotFound {
		t.Fatalf("listing a missing folder = %d, %v; want 404", status, err)
	}
}
