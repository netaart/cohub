//go:build linux && !android

package display

import (
	"context"
	"io"
	"os"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/godbus/dbus/v5"
)

const (
	portalClipboardName = "org.freedesktop.portal.Clipboard"
	clipboardLimit      = 1 << 20
	clipboardTimeout    = time.Second
	// clipboardRestoreAfter lets an app that asks for a paste twice get the same both times.
	clipboardRestoreAfter = 250 * time.Millisecond
	// clipboardSettle is for the app to insert what it was handed before the next key reaches it.
	clipboardSettle = 80 * time.Millisecond
)

var clipboardTypes = []string{"text/plain;charset=utf-8", "text/plain", "UTF8_STRING"}

// portalClipboard pastes what the desktop's keyboard cannot type: the portal
// presses keys of the current layout alone.
type portalClipboard struct {
	session *portalSession

	mu      sync.Mutex
	offered []string // the types of what another app copied
	text    string   // what an app that pastes gets from here
	served  chan struct{}
	restore *clipboardRestore
}

// signal takes the clipboard's signals; it runs on the session's signal loop.
func (c *portalClipboard) signal(signal *dbus.Signal) {
	switch signal.Name {
	case portalClipboardName + ".SelectionOwnerChanged":
		var session dbus.ObjectPath
		var options map[string]dbus.Variant
		if dbus.Store(signal.Body, &session, &options) != nil {
			return
		}
		ours, _ := options["session_is_owner"].Value().(bool)
		// Documented as an array, sent by GNOME as a structure around one.
		types, _ := options["mime_types"].Value().([]string)
		if wrapped, ok := options["mime_types"].Value().([]any); ok && len(wrapped) == 1 {
			types, _ = wrapped[0].([]string)
		}
		if ours {
			types = nil
		}
		c.mu.Lock()
		c.offered = types
		c.mu.Unlock()
	case portalClipboardName + ".SelectionTransfer":
		var session dbus.ObjectPath
		var kind string
		var serial uint32
		if dbus.Store(signal.Body, &session, &kind, &serial) == nil {
			go c.serve(serial)
		}
	}
}

func (c *portalClipboard) serve(serial uint32) {
	c.mu.Lock()
	text, served := c.text, c.served
	c.mu.Unlock()
	file, err := c.session.openFile(portalReplyTimeout, portalClipboardName+".SelectionWrite", serial)
	if err == nil {
		_ = file.SetWriteDeadline(time.Now().Add(clipboardTimeout))
		_, err = file.WriteString(text)
		_ = file.Close()
	}
	_ = c.session.call(portalClipboardName+".SelectionWriteDone", c.session.path, serial, err == nil)
	if served != nil {
		select {
		case served <- struct{}{}:
		default:
		}
	}
}

func (c *portalClipboard) copied() (string, bool) {
	c.mu.Lock()
	offered := c.offered
	c.mu.Unlock()
	for _, kind := range clipboardTypes {
		if !slices.Contains(offered, kind) {
			continue
		}
		file, err := c.session.openFile(portalReplyTimeout, portalClipboardName+".SelectionRead", kind)
		if err != nil {
			return "", false
		}
		defer file.Close()
		_ = file.SetReadDeadline(time.Now().Add(clipboardTimeout))
		data, err := io.ReadAll(io.LimitReader(file, clipboardLimit+1))
		return string(data), err == nil && len(data) <= clipboardLimit
	}
	return "", false
}

func (c *portalClipboard) offer(text string, served chan struct{}) error {
	c.mu.Lock()
	c.text, c.served = text, served
	c.mu.Unlock()
	return c.session.call(portalClipboardName+".SetSelection", c.session.path, map[string]dbus.Variant{"mime_types": dbus.MakeVariant(clipboardTypes)})
}

// paste has the focused app take text, and puts back the text that was
// copied once no more follows.
func (c *portalClipboard) paste(text string, press func() error) error {
	c.mu.Lock()
	restore := c.restore
	c.restore = nil
	c.mu.Unlock()
	if restore == nil || !restore.timer.Stop() {
		restore = nil
		if before, ok := c.copied(); ok {
			restore = &clipboardRestore{text: before}
		}
	}
	served := make(chan struct{}, 1)
	err := c.offer(text, served)
	if err == nil {
		if err = press(); err == nil {
			select {
			case <-served:
				time.Sleep(clipboardSettle)
			case <-time.After(clipboardTimeout):
			}
		}
	}
	if restore != nil {
		c.mu.Lock()
		restore.timer = time.AfterFunc(clipboardRestoreAfter, func() { _ = c.offer(restore.text, nil) })
		c.restore = restore
		c.mu.Unlock()
	}
	return err
}

// close puts back at once what a paste just before still owes.
func (c *portalClipboard) close() {
	c.mu.Lock()
	restore := c.restore
	c.restore = nil
	c.mu.Unlock()
	if restore == nil || !restore.timer.Stop() {
		return
	}
	served := make(chan struct{}, 1)
	if c.offer(restore.text, served) == nil {
		// The desktop keeps a copy, which it takes while the session is open.
		select {
		case <-served:
		case <-time.After(clipboardRestoreAfter):
		}
	}
}

type clipboardRestore struct {
	text  string
	timer *time.Timer
}

func (s *portalSession) call(method string, args ...any) error {
	ctx, cancel := context.WithTimeout(context.Background(), portalReplyTimeout)
	defer cancel()
	return s.bus.Object(portalName, portalPath).CallWithContext(ctx, method, 0, args...).Err
}

// openFile calls a method of this session that answers with an open file.
func (s *portalSession) openFile(timeout time.Duration, method string, args ...any) (*os.File, error) {
	ctx, cancel := context.WithTimeout(context.Background(), timeout)
	defer cancel()
	var fd dbus.UnixFD
	if err := s.bus.Object(portalName, portalPath).CallWithContext(ctx, method, 0, append([]any{s.path}, args...)...).Store(&fd); err != nil {
		return nil, err
	}
	return os.NewFile(uintptr(fd), strings.TrimPrefix(method, "org.freedesktop.portal.")), nil
}
