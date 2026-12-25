//go:build linux && !android

package display

import (
	"cmp"
	"context"
	"crypto/rand"
	"errors"
	"fmt"
	"log/slog"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/godbus/dbus/v5"
)

const (
	portalName       = "org.freedesktop.portal.Desktop"
	portalPath       = dbus.ObjectPath("/org/freedesktop/portal/desktop")
	portalRemote     = "org.freedesktop.portal.RemoteDesktop"
	portalScreenCast = "org.freedesktop.portal.ScreenCast"
	portalRequest    = "org.freedesktop.portal.Request"
	portalSessions   = "org.freedesktop.portal.Session"

	portalKeyboard, portalPointer = 1, 2
	portalMonitor                 = 1
	portalCursorEmbedded          = 2
	portalUntilRevoked            = 2

	portalReplyTimeout = 5 * time.Second
	// portalStreamTimeout outlasts a portal that waits for itself, 25 s, over the
	// realtime priority PipeWire asks it for.
	portalStreamTimeout = 30 * time.Second
	// portalAskTimeout is how long someone has to answer the desktop's question.
	portalAskTimeout = 3 * time.Minute
	// portalRestoreTimeout passes when a remembered answer no longer holds and
	// the desktop asks again, with nobody there to answer.
	portalRestoreTimeout = 8 * time.Second
)

// portalSession is one share of this desktop's screen and input, which GNOME
// and KDE hand out only through xdg-desktop-portal: someone at the computer
// allows it once, and the token kept from that opens the next ones.
type portalSession struct {
	bus       *dbus.Conn
	path      dbus.ObjectPath
	node      uint32
	size      [2]float64 // of the shared monitor, in the units input takes
	devices   uint32
	clipboard *portalClipboard // nil when the desktop has none to share
	ended     chan struct{}    // closed once the desktop, or its user, stops the share

	mu      sync.Mutex
	waiting map[dbus.ObjectPath]chan *dbus.Signal
}

func portalAvailable(ctx context.Context) error {
	bus, err := dbus.ConnectSessionBus(dbus.WithContext(ctx))
	if err != nil {
		return fmt.Errorf("connect to the desktop session's bus: %w", err)
	}
	defer bus.Close()
	for _, kind := range []string{portalRemote, portalScreenCast} {
		if _, err := bus.Object(portalName, portalPath).GetProperty(kind + ".version"); err != nil {
			return fmt.Errorf("this desktop does not offer %s; it needs xdg-desktop-portal with its GNOME or KDE backend", kind)
		}
	}
	return nil
}

// A question on the computer's screen that got no yes.
var (
	errDeclined   = errorf(CodeUnavailable, "sharing this screen was declined on the computer")
	errUnanswered = errorf(CodeUnavailable, "nobody allowed sharing on this computer")
)

func openPortal(ctx context.Context, consent Consent) (*portalSession, error) {
	bus, err := dbus.ConnectSessionBus()
	if err != nil {
		return nil, fmt.Errorf("connect to the desktop session's bus: %w", err)
	}
	s := &portalSession{bus: bus, ended: make(chan struct{}), waiting: map[dbus.ObjectPath]chan *dbus.Signal{}}
	if err := s.start(ctx, consent); err != nil {
		s.close()
		return nil, err
	}
	return s, nil
}

func (s *portalSession) start(ctx context.Context, consent Consent) error {
	for _, member := range [][2]string{{portalRequest, "Response"}, {portalSessions, "Closed"}} {
		if err := s.bus.AddMatchSignal(dbus.WithMatchInterface(member[0]), dbus.WithMatchMember(member[1])); err != nil {
			return err
		}
	}
	signals := make(chan *dbus.Signal, 16)
	s.bus.Signal(signals)
	go s.follow(signals)

	reply, cancel := context.WithTimeout(ctx, portalReplyTimeout)
	defer cancel()
	created, err := s.request(reply, portalRemote+".CreateSession", nil, map[string]any{"session_handle_token": portalToken()})
	if err != nil {
		return err
	}
	path, _ := created["session_handle"].Value().(string)
	s.mu.Lock()
	s.path = dbus.ObjectPath(path)
	s.mu.Unlock()
	if !s.path.IsValid() {
		return errors.New("the desktop opened no session")
	}
	session := []any{s.path}
	devices := map[string]any{"types": uint32(portalKeyboard | portalPointer)}
	token := readPortalToken(consent.Path)
	if s.version(portalRemote) >= 2 {
		devices["persist_mode"] = uint32(portalUntilRevoked)
		if token != "" {
			devices["restore_token"] = token
		}
	}
	if _, err := s.request(reply, portalRemote+".SelectDevices", session, devices); err != nil {
		return err
	}
	sources := map[string]any{"types": uint32(portalMonitor), "multiple": false}
	if modes, _ := s.property(portalScreenCast + ".AvailableCursorModes").(uint32); modes&portalCursorEmbedded != 0 {
		sources["cursor_mode"] = uint32(portalCursorEmbedded)
	}
	if _, err := s.request(reply, portalScreenCast+".SelectSources", session, sources); err != nil {
		return err
	}
	clipboard := &portalClipboard{session: s}
	if s.version(portalClipboardName) > 0 && s.call(portalClipboardName+".RequestClipboard", s.path, map[string]dbus.Variant{}) == nil {
		if err := s.bus.AddMatchSignal(dbus.WithMatchInterface(portalClipboardName)); err != nil {
			return err
		}
		s.mu.Lock()
		s.clipboard = clipboard
		s.mu.Unlock()
	}
	patience := portalAskTimeout
	if !consent.Ask {
		patience = portalRestoreTimeout
	}
	answer, cancelAnswer := context.WithTimeout(ctx, patience)
	defer cancelAnswer()
	started, err := s.request(answer, portalRemote+".Start", []any{s.path, ""}, map[string]any{})
	if errors.Is(err, context.DeadlineExceeded) {
		if s.version(portalRemote) == 0 {
			return errorf(CodeTimeout, "the desktop's portal does not answer")
		}
		return errUnanswered
	}
	if err != nil {
		return err
	}
	// A token opens one session, which brings the token for the next.
	next, _ := started["restore_token"].Value().(string)
	if err := writePortalToken(consent.Path, next); err != nil {
		return fmt.Errorf("remember the desktop's permission: %w", err)
	}
	s.devices, _ = started["devices"].Value().(uint32)
	if shared, _ := started["clipboard_enabled"].Value().(bool); !shared {
		s.mu.Lock()
		s.clipboard = nil
		s.mu.Unlock()
	}
	if s.devices&portalKeyboard != 0 {
		// The desktop loses the first keys of a keyboard it only just made.
		for _, state := range []uint32{1, 0} {
			_ = s.notify("NotifyKeyboardKeysym", int32(namedKeys["Shift"].x11), state)
		}
	}
	return s.takeStream(started["streams"])
}

func (s *portalSession) takeStream(streams dbus.Variant) error {
	list, _ := streams.Value().([][]any)
	if len(list) == 0 || len(list[0]) < 2 {
		return errors.New("the desktop shared no screen")
	}
	s.node, _ = list[0][0].(uint32)
	properties, _ := list[0][1].(map[string]dbus.Variant)
	if size, _ := properties["size"].Value().([]any); len(size) == 2 {
		width, _ := size[0].(int32)
		height, _ := size[1].(int32)
		s.size = [2]float64{float64(width), float64(height)}
	}
	return nil
}

func (s *portalSession) follow(signals <-chan *dbus.Signal) {
	defer close(s.ended)
	for signal := range signals {
		s.mu.Lock()
		waiting := s.waiting[signal.Path]
		clipboard := s.clipboard
		stopped := signal.Name == portalSessions+".Closed" && signal.Path == s.path
		s.mu.Unlock()
		if stopped {
			return
		}
		if clipboard != nil && strings.HasPrefix(signal.Name, portalClipboardName+".") {
			clipboard.signal(signal)
		}
		if waiting != nil && signal.Name == portalRequest+".Response" {
			select {
			case waiting <- signal:
			default:
			}
		}
	}
}

// request calls a method that answers later, on an object of its own.
func (s *portalSession) request(ctx context.Context, method string, args []any, options map[string]any) (map[string]dbus.Variant, error) {
	token := portalToken()
	sender := strings.ReplaceAll(strings.TrimPrefix(s.bus.Names()[0], ":"), ".", "_")
	handle := dbus.ObjectPath(fmt.Sprintf("%s/request/%s/%s", portalPath, sender, token))
	answer := make(chan *dbus.Signal, 1)
	s.mu.Lock()
	s.waiting[handle] = answer
	s.mu.Unlock()
	defer func() {
		s.mu.Lock()
		delete(s.waiting, handle)
		s.mu.Unlock()
	}()
	values := map[string]dbus.Variant{"handle_token": dbus.MakeVariant(token)}
	for key, value := range options {
		values[key] = dbus.MakeVariant(value)
	}
	if err := s.bus.Object(portalName, portalPath).CallWithContext(ctx, method, 0, append(args, values)...).Err; err != nil {
		return nil, fmt.Errorf("ask the desktop to share its screen: %w", err)
	}
	select {
	case signal := <-answer:
		var code uint32
		var results map[string]dbus.Variant
		if err := dbus.Store(signal.Body, &code, &results); err != nil {
			return nil, err
		}
		switch code {
		case 0:
			return results, nil
		case 1:
			return nil, errDeclined
		default:
			return nil, errorf(CodeUnavailable, "the desktop could not share its screen (%s)", method[strings.LastIndex(method, ".")+1:])
		}
	case <-s.ended:
		return nil, errorf(CodeUnavailable, "the desktop closed the share")
	case <-ctx.Done():
		s.bus.Object(portalName, handle).Go(portalRequest+".Close", dbus.FlagNoReplyExpected, nil)
		return nil, ctx.Err()
	}
}

func (s *portalSession) property(name string) any {
	ctx, cancel := context.WithTimeout(context.Background(), portalReplyTimeout)
	defer cancel()
	dot := strings.LastIndex(name, ".")
	var value dbus.Variant
	if s.bus.Object(portalName, portalPath).CallWithContext(ctx, "org.freedesktop.DBus.Properties.Get", 0, name[:dot], name[dot+1:]).Store(&value) != nil {
		return nil
	}
	return value.Value()
}

func (s *portalSession) version(kind string) uint32 {
	version, _ := s.property(kind + ".version").(uint32)
	return version
}

// remote opens a connection to PipeWire that sees the shared screen alone.
func (s *portalSession) remote() (*os.File, error) {
	file, err := s.openFile(portalStreamTimeout, portalScreenCast+".OpenPipeWireRemote", map[string]dbus.Variant{})
	if err != nil {
		return nil, errorf(CodeUnavailable, "open the shared screen: %v", err)
	}
	return file, nil
}

func (s *portalSession) notify(method string, args ...any) error {
	select {
	case <-s.ended:
		return errorf(CodeUnavailable, "sharing was stopped on this computer")
	default:
	}
	if err := s.call(portalRemote+"."+method, append([]any{s.path, map[string]dbus.Variant{}}, args...)...); err != nil {
		return errorf(CodeFailed, "the desktop refused the input: %v", err)
	}
	return nil
}

func (s *portalSession) close() {
	s.mu.Lock()
	path, clipboard := s.path, s.clipboard
	s.mu.Unlock()
	if clipboard != nil {
		clipboard.close()
	}
	if path != "" {
		ctx, cancel := context.WithTimeout(context.Background(), time.Second)
		defer cancel()
		_ = s.bus.Object(portalName, path).CallWithContext(ctx, portalSessions+".Close", 0).Err
	}
	_ = s.bus.Close()
}

func portalToken() string { return "cohub" + rand.Text() }

func readPortalToken(path string) string {
	data, _ := os.ReadFile(path)
	return strings.TrimSpace(string(data))
}

// writePortalToken replaces the token whole, or removes one that opens nothing anymore.
func writePortalToken(path, token string) error {
	if token == "" {
		if err := os.Remove(path); err != nil && !errors.Is(err, os.ErrNotExist) {
			return err
		}
		return nil
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return err
	}
	file, err := os.CreateTemp(filepath.Dir(path), ".screen-*") // 0600
	if err != nil {
		return err
	}
	_, err = file.WriteString(token)
	if err = cmp.Or(err, file.Close()); err == nil {
		err = os.Rename(file.Name(), path)
	}
	if err != nil {
		_ = os.Remove(file.Name())
	}
	return err
}

// portalDialer shares the screen through the desktop's portal. Without a
// remembered permission it asks, if consent lets it, once: neither a refusal
// nor a share stopped at the computer is asked about again.
func portalDialer(consent Consent, logger *slog.Logger) (Dialer, error) {
	ctx, cancel := context.WithTimeout(context.Background(), portalReplyTimeout)
	defer cancel()
	if err := portalAvailable(ctx); err != nil {
		return nil, err
	}
	if err := gstreamerReady(); err != nil {
		return nil, err
	}
	if !consent.Ask && readPortalToken(consent.Path) == "" {
		return nil, ErrConsent
	}
	var mu sync.Mutex
	var over error
	return screenDialer("portal", func() (Screen, error) {
		mu.Lock()
		defer mu.Unlock()
		if over != nil {
			return nil, over
		}
		screen, err := openPortalScreen(consent, logger)
		if err != nil {
			over = err
			logger.Warn("this desktop does not share its screen", slog.String("error", err.Error()))
			return nil, err
		}
		if info, _ := screen.Info(); consent.Ask && !info.Input {
			_ = writePortalToken(consent.Path, "") // so the next start asks about control again
		}
		go func() {
			select {
			case <-screen.session.ended:
				mu.Lock()
				over = errorf(CodeUnavailable, "sharing was stopped on this computer")
				mu.Unlock()
			case <-screen.closed:
			}
		}()
		return screen, nil
	}, logger), nil
}

func openPortalScreen(consent Consent, logger *slog.Logger) (*portalScreen, error) {
	remembered := readPortalToken(consent.Path) != ""
	if consent.Ask && !remembered {
		logger.Info("waiting for someone to allow sharing in the dialog on this computer's screen")
	}
	// Not the viewer's context: a permission given after they left still counts.
	session, err := openPortal(context.Background(), consent)
	if err != nil {
		if errors.Is(err, errUnanswered) || errors.Is(err, errDeclined) {
			_ = writePortalToken(consent.Path, "") // it opens nothing anymore
		}
		return nil, err
	}
	screen := newPortalScreen(session)
	// The first picture tells the screen's size in pixels, which the portal does not.
	if _, err := screen.Capture(context.Background()); err != nil {
		_ = screen.Close()
		return nil, err
	}
	return screen, nil
}

func allowOnDesktop(ctx context.Context, consent Consent, logger *slog.Logger, asking func()) (Permission, error) {
	granted := Permission{Remembered: true, Input: true, Clipboard: true}
	if os.Getenv("WAYLAND_DISPLAY") == "" {
		return granted, nil
	}
	screen, err := openWayland(waylandDisplay(), "", hostName())
	if err == nil {
		return granted, screen.Close()
	}
	if !errors.Is(err, errNoWlroots) {
		return Permission{}, err
	}
	if _, err := portalDialer(consent, logger); err != nil {
		return Permission{}, err
	}
	// Asked again, the desktop also takes back or widens what it allowed before.
	if err := writePortalToken(consent.Path, ""); err != nil {
		return Permission{}, err
	}
	asking()
	portal, err := openPortalScreen(consent, slog.New(slog.DiscardHandler))
	if err != nil {
		return Permission{}, err
	}
	defer portal.Close()
	info, err := portal.Info()
	return Permission{Remembered: readPortalToken(consent.Path) != "", Input: info.Input, Clipboard: portal.session.clipboard != nil}, err
}
