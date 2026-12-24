//go:build linux && !android

package display

import (
	"context"
	"encoding/binary"
	"fmt"
	"io"
	"net"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"

	"golang.org/x/sys/unix"
)

const (
	wlDisplay      = 1 // the object every connection starts with
	wlWriteTimeout = 5 * time.Second
)

type (
	wlHandler func(event uint16, args *wlArgs) // runs on the read loop, so it must not block
	wlNew     wlHandler                        // an argument naming the object a request creates
	wlFD      int
)

// wlConn is the client side of the Wayland wire protocol, as far as a screen
// needs it: no event it subscribes to carries a file descriptor.
type wlConn struct {
	conn *net.UnixConn

	writeMu sync.Mutex // held over allocating an id and sending it, since ids must arrive in order

	mu       sync.Mutex
	handlers map[uint32]wlHandler
	free     []uint32
	last     uint32
	err      error
	done     chan struct{}
}

func dialWayland(display string) (*wlConn, error) {
	if !filepath.IsAbs(display) {
		runtime := os.Getenv("XDG_RUNTIME_DIR")
		if runtime == "" {
			return nil, fmt.Errorf("connect to Wayland display %q: XDG_RUNTIME_DIR is not set", display)
		}
		display = filepath.Join(runtime, display)
	}
	conn, err := net.DialUnix("unix", nil, &net.UnixAddr{Name: display, Net: "unix"})
	if err != nil {
		return nil, fmt.Errorf("connect to the Wayland compositor: %w", err)
	}
	c := &wlConn{conn: conn, handlers: map[uint32]wlHandler{}, last: wlDisplay, done: make(chan struct{})}
	c.handlers[wlDisplay] = c.displayEvent
	go c.read()
	return c, nil
}

func (c *wlConn) Close() { c.fail(net.ErrClosed) }

func (c *wlConn) fail(err error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.err == nil {
		c.err = err
		close(c.done)
		_ = c.conn.Close()
	}
}

func (c *wlConn) failure() error {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.err
}

func (c *wlConn) read() {
	header := make([]byte, 8)
	for {
		if _, err := io.ReadFull(c.conn, header); err != nil {
			c.fail(fmt.Errorf("the Wayland compositor closed the connection: %w", err))
			return
		}
		object, word := binary.NativeEndian.Uint32(header), binary.NativeEndian.Uint32(header[4:])
		size := int(word >> 16)
		if size < len(header) {
			c.fail(fmt.Errorf("the Wayland compositor sent a malformed event"))
			return
		}
		body := make([]byte, size-len(header))
		if _, err := io.ReadFull(c.conn, body); err != nil {
			c.fail(fmt.Errorf("the Wayland compositor closed the connection: %w", err))
			return
		}
		c.mu.Lock()
		handler := c.handlers[object]
		c.mu.Unlock()
		if handler != nil {
			handler(uint16(word), &wlArgs{body})
		}
	}
}

func (c *wlConn) displayEvent(event uint16, args *wlArgs) {
	switch event {
	case 0: // error
		args.uint()
		code := args.uint()
		c.fail(fmt.Errorf("the Wayland compositor refused a request: %s (%d)", args.string(), code))
	case 1: // delete_id
		id := args.uint()
		c.mu.Lock()
		if _, known := c.handlers[id]; known && id != wlDisplay {
			delete(c.handlers, id)
			c.free = append(c.free, id)
		}
		c.mu.Unlock()
	}
}

// request sends one request and returns the id of the object it creates, if any.
func (c *wlConn) request(object uint32, opcode uint16, args ...any) (created uint32, err error) {
	c.writeMu.Lock()
	defer c.writeMu.Unlock()
	message := make([]byte, 8, 64)
	var rights []byte
	for _, arg := range args {
		switch value := arg.(type) {
		case uint32:
			message = binary.NativeEndian.AppendUint32(message, value)
		case int32:
			message = binary.NativeEndian.AppendUint32(message, uint32(value))
		case string:
			message = binary.NativeEndian.AppendUint32(message, uint32(len(value)+1))
			message = append(message, value...)
			message = append(message, make([]byte, 4-len(value)%4)...)
		case wlNew:
			created = c.register(wlHandler(value))
			message = binary.NativeEndian.AppendUint32(message, created)
		case wlFD:
			rights = unix.UnixRights(int(value))
		default:
			return 0, fmt.Errorf("unsupported Wayland argument %T", arg)
		}
	}
	binary.NativeEndian.PutUint32(message, object)
	binary.NativeEndian.PutUint32(message[4:], uint32(len(message))<<16|uint32(opcode))
	if err := c.failure(); err != nil {
		return 0, err
	}
	_ = c.conn.SetWriteDeadline(time.Now().Add(wlWriteTimeout))
	n, _, err := c.conn.WriteMsgUnix(message, rights, nil)
	if err == nil && n < len(message) {
		_, err = c.conn.Write(message[n:])
	}
	if err != nil {
		c.fail(fmt.Errorf("send to the Wayland compositor: %w", err))
		return 0, c.failure()
	}
	return created, nil
}

func (c *wlConn) register(handler wlHandler) uint32 {
	c.mu.Lock()
	defer c.mu.Unlock()
	var id uint32
	if len(c.free) > 0 {
		id, c.free = c.free[0], c.free[1:]
	} else {
		c.last++
		id = c.last
	}
	c.handlers[id] = handler
	return id
}

// sync returns once the compositor has handled every request before it.
func (c *wlConn) sync(ctx context.Context) error {
	done := make(chan struct{})
	if _, err := c.request(wlDisplay, 0, wlNew(func(uint16, *wlArgs) { close(done) })); err != nil {
		return err
	}
	select {
	case <-done:
		return nil
	case <-c.done:
		return c.failure()
	case <-ctx.Done():
		return fmt.Errorf("the Wayland compositor does not answer: %w", ctx.Err())
	}
}

type wlArgs struct{ data []byte }

func (a *wlArgs) uint() uint32 {
	if len(a.data) < 4 {
		a.data = nil
		return 0
	}
	value := binary.NativeEndian.Uint32(a.data)
	a.data = a.data[4:]
	return value
}

func (a *wlArgs) int() int { return int(int32(a.uint())) }

func (a *wlArgs) string() string {
	size := int(a.uint())
	padded := (size + 3) &^ 3
	if size == 0 || padded > len(a.data) {
		a.data = nil
		return ""
	}
	value := string(a.data[:size-1])
	a.data = a.data[padded:]
	return strings.ToValidUTF8(value, "")
}

type wlGlobal struct {
	name    uint32
	kind    string
	version uint32
}

type wlRegistry struct {
	conn    *wlConn
	id      uint32
	mu      sync.Mutex
	globals []wlGlobal
	added   func(wlGlobal)
	removed func(name uint32)
}

func (r *wlRegistry) start() (err error) {
	r.mu.Lock() // events wait until the id is known
	defer r.mu.Unlock()
	r.id, err = r.conn.request(wlDisplay, 1, wlNew(r.event))
	return err
}

func (r *wlRegistry) event(event uint16, args *wlArgs) {
	switch event {
	case 0: // global
		global := wlGlobal{name: args.uint(), kind: args.string(), version: args.uint()}
		r.mu.Lock()
		r.globals = append(r.globals, global)
		r.mu.Unlock()
		r.added(global)
	case 1: // global_remove
		r.removed(args.uint())
	}
}

func (r *wlRegistry) find(kind string) (wlGlobal, bool) {
	r.mu.Lock()
	defer r.mu.Unlock()
	index := slices.IndexFunc(r.globals, func(g wlGlobal) bool { return g.kind == kind })
	if index < 0 {
		return wlGlobal{}, false
	}
	return r.globals[index], true
}

func (r *wlRegistry) bind(global wlGlobal, version uint32, handler wlHandler) (uint32, error) {
	return r.conn.request(r.id, 0, global.name, global.kind, version, wlNew(handler))
}
