package main

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/url"
	"os"
	"slices"
	"sync"
	"time"

	"github.com/coder/websocket"

	"github.com/cohub/apps/sandbox/display"
	"github.com/cohub/apps/sandbox/rtc"
	"github.com/cohub/apps/sandbox/tunnel"
)

type machineDisplay struct {
	configPath string
	machineID  string
	logger     *slog.Logger
	spec       string
	busy       sync.Mutex

	mu     sync.Mutex
	screen *sharedScreen // while a request or a viewer uses it
}

// sharedScreen is one connection to the desktop, held only while someone uses it.
type sharedScreen struct {
	hub     *display.Hub
	viewers *rtc.Manager
	stop    context.CancelFunc
	users   int
	guarded bool
}

const (
	screenOff       = "Screen control is off. Run `cohub machine display enable` on this computer"
	screenTimeout   = 12 * time.Second
	consentInterval = time.Second
	liveDisplayPath = "/display/live"
	liveProtocol    = "cohub-display"
)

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

// acquire joins the desktop and answers its primary screen; release lets it go.
func (d *machineDisplay) acquire(ctx context.Context) (screen *sharedScreen, id string, release func(), err error) {
	d.mu.Lock()
	screen = d.screen
	if screen == nil {
		joinDesktop(ctx)
		dial, err := display.DialerFor(d.spec, display.Consent{Path: machineScreenPermission(d.configPath)}, d.logger)
		if err != nil {
			d.mu.Unlock()
			return nil, "", nil, err
		}
		hubCtx, stop := context.WithCancel(context.Background())
		hub := display.NewHub(dial, d.logger)
		screen = &sharedScreen{hub: hub, viewers: rtc.NewManager(hub, d.logger), stop: stop}
		d.screen = screen
		go hub.Run(hubCtx)
	}
	screen.users++
	d.mu.Unlock()
	release = sync.OnceFunc(func() {
		d.mu.Lock()
		defer d.mu.Unlock()
		d.releaseLocked(screen)
	})
	ready := make(chan string, 1)
	offer := func(screens []display.Info) {
		if len(screens) > 0 {
			select {
			case ready <- screens[0].ID:
			default:
			}
		}
	}
	defer screen.hub.OnChange(offer)()
	offer(screen.hub.Displays())
	select {
	case id = <-ready:
		return screen, id, release, nil
	case <-ctx.Done():
		release()
		return nil, "", nil, errors.New("the desktop session shared no screen in time")
	}
}

func (d *machineDisplay) releaseLocked(screen *sharedScreen) {
	screen.users--
	if screen.users == 0 {
		screen.stop()
		d.screen = nil
	}
}

// guard keeps the screen while someone watches it, and ends every viewer as
// soon as this computer takes its consent back; one that dials again is told why.
func (d *machineDisplay) guard(screen *sharedScreen) {
	d.mu.Lock()
	defer d.mu.Unlock()
	if screen.guarded {
		return
	}
	screen.guarded = true
	screen.users++
	go func() {
		ticker := time.NewTicker(consentInterval)
		defer ticker.Stop()
		for range ticker.C {
			if !d.enabled() {
				screen.viewers.CloseAll(rtc.ReasonShutdown)
			}
			d.mu.Lock()
			if screen.viewers.Count() == 0 {
				screen.guarded = false
				d.releaseLocked(screen)
				d.mu.Unlock()
				return
			}
			d.mu.Unlock()
		}
	}()
}

func (d *machineDisplay) shutdown() {
	d.mu.Lock()
	screen := d.screen
	d.mu.Unlock()
	if screen != nil {
		screen.viewers.CloseAll(rtc.ReasonShutdown)
	}
}

// live shows the screen to a viewer over its socket until either side ends it
// or this computer takes its consent back.
func (d *machineDisplay) live(scope []string, target *url.URL) (tunnel.SocketFunc, string) {
	if !slices.Contains(scope, "display:read") {
		return nil, "The relay token does not allow display:read"
	}
	return func(_ context.Context, peer tunnel.Socket) error {
		if err := peer.Accept(liveProtocol); err != nil {
			return err
		}
		ended := func(reason string) error {
			data, _ := json.Marshal(map[string]string{"type": "closed", "reason": reason})
			return peer.WriteMessage(peer.Context(), websocket.MessageText, data)
		}
		if !d.enabled() {
			return ended("off")
		}
		ready, cancel := context.WithTimeout(peer.Context(), screenTimeout)
		screen, id, release, err := d.acquire(ready)
		cancel()
		if err != nil {
			d.logger.Warn("live screen unavailable", slog.String("error", err.Error()))
			if errors.Is(err, display.ErrConsent) {
				return ended("off")
			}
			return ended("unavailable")
		}
		defer release()
		ctx, stop := context.WithCancel(peer.Context())
		defer stop()
		go func() {
			ticker := time.NewTicker(consentInterval)
			defer ticker.Stop()
			for {
				select {
				case <-ctx.Done():
					return
				case <-ticker.C:
					if !d.enabled() {
						stop()
						return
					}
				}
			}
		}()
		err = screen.viewers.ServeSocket(ctx, peer, rtc.SocketParams{
			Display: id, UserID: target.Query().Get("user"), Control: slices.Contains(scope, "display:input"),
			Opened: func() { d.guard(screen) },
		})
		if !d.enabled() {
			return ended("off")
		}
		if errors.Is(err, rtc.ErrBusy) {
			return ended("busy")
		}
		return err
	}, ""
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
	const unavailable = "Screen unavailable"
	fail := func(status int, message string, err error) {
		d.logger.Warn("screen request failed", slog.String("action", r.URL.Path), slog.String("error", err.Error()))
		http.Error(w, message+": "+err.Error(), status)
	}
	if !d.enabled() {
		http.Error(w, screenOff, http.StatusForbidden)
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
		http.Error(w, screenOff, http.StatusForbidden)
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), screenTimeout)
	defer cancel()
	screen, id, release, err := d.acquire(ctx)
	if err != nil {
		fail(http.StatusServiceUnavailable, unavailable, err)
		return
	}
	defer release()
	batch.Display = id
	if !d.enabled() {
		http.Error(w, screenOff, http.StatusForbidden)
		return
	}
	if r.Method == http.MethodPost {
		if err := screen.hub.Input(ctx, batch, display.InputLive); err != nil {
			fail(http.StatusBadGateway, "Could not send input", err)
			return
		}
		w.WriteHeader(http.StatusNoContent)
		return
	}
	shot, err := screen.hub.Capture(ctx, display.CaptureParams{Display: batch.Display, MaxSize: 1920, Quality: 85})
	if err != nil {
		fail(http.StatusServiceUnavailable, unavailable, err)
		return
	}
	if !d.enabled() {
		http.Error(w, screenOff, http.StatusForbidden)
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
