package main

import (
	"net/http"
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
