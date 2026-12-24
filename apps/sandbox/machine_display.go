package main

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"os"
	"slices"
	"sync"
	"time"

	"github.com/cohub/apps/sandbox/display"
)

type machineDisplay struct {
	configPath string
	machineID  string
	logger     *slog.Logger
	spec       string
	busy       sync.Mutex
}

// Consent is separate from the cached folder config, given when pairing or
// with `cohub machine display enable`. A missing, expired or
// unreadable grant must take effect even for an already authorized request.
func (d *machineDisplay) enabled() bool {
	var grant struct {
		MachineID string `json:"machineId"`
		Until     int64  `json:"until"`
	}
	data, err := os.ReadFile(d.configPath + ".display.json")
	if err != nil || json.Unmarshal(data, &grant) != nil || grant.Until <= time.Now().UnixMilli() || grant.MachineID != d.machineID || d.machineID == "" {
		return false
	}
	config, err := loadMachineConfig(d.configPath)
	return err == nil && config.MachineID == d.machineID
}

func (d *machineDisplay) route(scope []string, method, path string) (http.Handler, int, string) {
	verb, needed := http.MethodGet, "display:read"
	switch path {
	case "/display/input":
		verb, needed = http.MethodPost, "display:input"
	case "/display/snapshot":
	default:
		return nil, http.StatusNotFound, "Not found"
	}
	if method != verb {
		return nil, http.StatusMethodNotAllowed, "Method not allowed"
	}
	if !slices.Contains(scope, needed) {
		return nil, http.StatusForbidden, "The relay token does not allow " + needed
	}
	return http.HandlerFunc(d.serve), 0, ""
}

func readDisplayInput(body io.Reader) (display.InputBatch, bool) {
	var input struct {
		Type string   `json:"type"`
		X    *float64 `json:"x"`
		Y    *float64 `json:"y"`
		Text *string  `json:"text"`
	}
	const limit = 32 << 10
	data, err := io.ReadAll(io.LimitReader(body, limit+1))
	var batch display.InputBatch
	if err != nil || len(data) > limit || json.Unmarshal(data, &input) != nil {
		return batch, false
	}
	switch input.Type {
	case "click":
		batch.Events = []display.InputEvent{
			{Type: "pointer", Action: "down", X: input.X, Y: input.Y, Button: "primary"},
			{Type: "pointer", Action: "up", X: input.X, Y: input.Y, Button: "primary"},
		}
	case "text":
		batch.Events = []display.InputEvent{{Type: "text", Text: input.Text}}
	}
	return batch, batch.Validate() == nil
}

func (d *machineDisplay) serve(w http.ResponseWriter, r *http.Request) {
	const disabled = "Screen control is off. Run `cohub machine display enable` on this computer"
	const unavailable = "Screen unavailable"
	fail := func(status int, message string, err error) {
		d.logger.Warn("screen request failed", slog.String("action", r.URL.Path), slog.String("error", err.Error()))
		http.Error(w, message+": "+err.Error(), status)
	}
	if !d.enabled() {
		http.Error(w, disabled, http.StatusForbidden)
		return
	}
	var batch display.InputBatch
	if r.Method == http.MethodPost {
		var ok bool
		batch, ok = readDisplayInput(r.Body)
		if !ok {
			http.Error(w, "Expected a click with x and y in 0..1 or text of 1..4096 characters", http.StatusBadRequest)
			return
		}
	}
	if !d.busy.TryLock() {
		http.Error(w, "Screen is busy; try again", http.StatusConflict)
		return
	}
	defer d.busy.Unlock()
	if !d.enabled() || r.Context().Err() != nil {
		http.Error(w, disabled, http.StatusForbidden)
		return
	}
	joinDesktop(r.Context())
	dial, err := display.DialerFor(d.spec, d.logger)
	if err != nil {
		fail(http.StatusServiceUnavailable, unavailable, err)
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 12*time.Second)
	defer cancel()
	hub := display.NewHub(dial, d.logger)
	ready := make(chan string, 1)
	defer hub.OnChange(func(screens []display.Info) {
		if len(screens) > 0 {
			select {
			case ready <- screens[0].ID:
			default:
			}
		}
	})()
	go hub.Run(ctx)
	select {
	case batch.Display = <-ready:
	case <-ctx.Done():
		fail(http.StatusServiceUnavailable, unavailable, errors.New("the desktop session shared no screen in time"))
		return
	}
	if !d.enabled() {
		http.Error(w, disabled, http.StatusForbidden)
		return
	}
	if r.Method == http.MethodPost {
		if err := hub.Input(ctx, batch, display.InputLive); err != nil {
			fail(http.StatusBadGateway, "Could not send input", err)
			return
		}
		w.WriteHeader(http.StatusNoContent)
		return
	}
	shot, err := hub.Capture(ctx, display.CaptureParams{Display: batch.Display, MaxSize: 1920, Quality: 85})
	if err != nil {
		fail(http.StatusServiceUnavailable, unavailable, err)
		return
	}
	if !d.enabled() {
		http.Error(w, disabled, http.StatusForbidden)
		return
	}
	image, err := base64.StdEncoding.DecodeString(shot.Data)
	if err != nil {
		fail(http.StatusBadGateway, unavailable, err)
		return
	}
	w.Header().Set("Content-Type", shot.MimeType)
	_, _ = w.Write(image)
}
