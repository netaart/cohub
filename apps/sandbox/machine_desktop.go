package main

import (
	"context"
	"os"
	"os/exec"
	"runtime"
	"strings"
	"time"
)

var startedOnDesktop = os.Getenv("DISPLAY") != "" || os.Getenv("WAYLAND_DISPLAY") != ""

// joinDesktop points this process at the desktop signed in now. As a systemd
// user service it starts before the desktop does, and so without its display.
func joinDesktop(ctx context.Context) {
	if runtime.GOOS != "linux" || startedOnDesktop {
		return
	}
	ctx, cancel := context.WithTimeout(ctx, 2*time.Second)
	defer cancel()
	out, err := exec.CommandContext(ctx, "systemctl", "--user", "show-environment").Output()
	if err != nil {
		return
	}
	session := map[string]string{"DISPLAY": "", "WAYLAND_DISPLAY": "", "XAUTHORITY": ""}
	for _, line := range strings.Split(string(out), "\n") {
		if key, value, ok := strings.Cut(line, "="); ok {
			if _, wanted := session[key]; wanted {
				session[key] = value
			}
		}
	}
	for key, value := range session {
		if value == "" {
			_ = os.Unsetenv(key)
		} else {
			_ = os.Setenv(key, value)
		}
	}
}
