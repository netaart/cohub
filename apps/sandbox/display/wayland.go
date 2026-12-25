//go:build linux && !android

package display

import (
	"context"
	"encoding/binary"
	"errors"
	"fmt"
	"image"
	"math"
	"slices"
	"strings"
	"sync"
	"time"

	"golang.org/x/sys/unix"
)

const (
	waylandTimeout = 5 * time.Second

	waylandNotchesPerScreen = 20
)

// What a capture frame reports.
const (
	frameBuffer     = 0
	frameFlags      = 1
	frameReady      = 2
	frameFailed     = 3
	frameBufferDone = 6
)

// waylandFormats holds, by wl_shm code, where the top 8 bits of red, green and
// blue sit in a pixel, and what ffmpeg calls it.
var waylandFormats = map[uint32]struct {
	shifts [3]int
	pixels string
}{
	0:          {[3]int{16, 8, 0}, "bgr0"},       // ARGB8888
	1:          {[3]int{16, 8, 0}, "bgr0"},       // XRGB8888
	0x34324241: {[3]int{0, 8, 16}, "rgb0"},       // ABGR8888
	0x34324258: {[3]int{0, 8, 16}, "rgb0"},       // XBGR8888
	0x34324152: {[3]int{24, 16, 8}, "0bgr"},      // RGBA8888
	0x34325852: {[3]int{24, 16, 8}, "0bgr"},      // RGBX8888
	0x34324142: {[3]int{8, 16, 24}, "0rgb"},      // BGRA8888
	0x34325842: {[3]int{8, 16, 24}, "0rgb"},      // BGRX8888
	0x30335241: {[3]int{22, 12, 2}, "x2rgb10le"}, // ARGB2101010
	0x30335258: {[3]int{22, 12, 2}, "x2rgb10le"}, // XRGB2101010
	0x30334241: {[3]int{2, 12, 22}, "x2bgr10le"}, // ABGR2101010
	0x30334258: {[3]int{2, 12, 22}, "x2bgr10le"}, // XBGR2101010
}

// waylandScreen shares one output through the wlroots protocols that niri,
// Sway, Hyprland and others offer.
type waylandScreen struct {
	name    string
	output  string // the output to share by name, or the one at the layout's origin
	conn    *wlConn
	globals *wlRegistry

	shm, seat, screencopy, pointers, keyboards uint32
	screencopyVersion                          uint32

	mu        sync.Mutex
	positions uint32 // the zxdg_output_manager_v1, which tells where outputs are
	outputs   []*waylandOutput

	stills waylandCapture

	inputMu       sync.Mutex
	pointer       uint32
	pointerOutput uint32
	pressed       uint32
	keyboard      *waylandKeyboard
	started       time.Time
}

type waylandOutput struct {
	global        uint32
	id            uint32
	name          string
	width, height int // of its buffer, before transform
	transform     int
	x, y          int // in the layout
}

func (o waylandOutput) fromOrigin() int { return max(o.x, -o.x) + max(o.y, -o.y) }

func (o waylandOutput) size() (int, int) {
	if o.transform%2 == 1 {
		return o.height, o.width
	}
	return o.width, o.height
}

var errNoWlroots = errors.New("this Wayland compositor does not offer wlr-screencopy or virtual input, as niri, Sway and Hyprland do")

func openWayland(display, output, name string) (*waylandScreen, error) {
	conn, err := dialWayland(display)
	if err != nil {
		return nil, err
	}
	s := &waylandScreen{name: name, output: output, conn: conn, started: time.Now()}
	s.stills.screen = s
	if err := s.bind(); err != nil {
		conn.Close()
		return nil, err
	}
	return s, nil
}

func (s *waylandScreen) bind() error {
	ctx, cancel := context.WithTimeout(context.Background(), waylandTimeout)
	defer cancel()
	s.globals = &wlRegistry{conn: s.conn, added: s.outputAdded, removed: s.outputRemoved}
	if err := s.globals.start(); err != nil {
		return err
	}
	if err := s.conn.sync(ctx); err != nil {
		return err
	}
	ignore := func(uint16, *wlArgs) {}
	for _, want := range []struct {
		kind     string
		min, max uint32
		id       *uint32
		version  *uint32
	}{
		{"wl_shm", 1, 1, &s.shm, nil},
		{"wl_seat", 1, 1, &s.seat, nil},
		{"zwlr_screencopy_manager_v1", 1, 3, &s.screencopy, &s.screencopyVersion},
		// Version 2 aims a pointer at one output rather than at all of them.
		{"zwlr_virtual_pointer_manager_v1", 2, 2, &s.pointers, nil},
		{"zwp_virtual_keyboard_manager_v1", 1, 1, &s.keyboards, nil},
	} {
		global, ok := s.globals.find(want.kind)
		if !ok || global.version < want.min {
			continue
		}
		version := min(global.version, want.max)
		id, err := s.globals.bind(global, version, ignore)
		if err != nil {
			return err
		}
		*want.id = id
		if want.version != nil {
			*want.version = version
		}
	}
	if global, ok := s.globals.find("zxdg_output_manager_v1"); ok {
		id, err := s.globals.bind(global, 1, ignore)
		if err != nil {
			return err
		}
		s.mu.Lock()
		s.positions = id
		outputs := slices.Clone(s.outputs)
		s.mu.Unlock()
		for _, output := range outputs {
			s.followPosition(output)
		}
	}
	if err := s.conn.sync(ctx); err != nil {
		return err
	}
	if !s.captures() && !s.controls() {
		return errNoWlroots
	}
	_, err := s.current()
	return err
}

func (s *waylandScreen) captures() bool { return s.screencopy != 0 && s.shm != 0 }

func (s *waylandScreen) controls() bool {
	return s.pointers != 0 && s.keyboards != 0 && s.seat != 0
}

func (s *waylandScreen) outputAdded(global wlGlobal) {
	if global.kind != "wl_output" {
		return
	}
	output := &waylandOutput{global: global.name}
	s.mu.Lock()
	s.outputs = append(s.outputs, output)
	s.mu.Unlock()
	id, err := s.globals.bind(global, min(global.version, 4), func(event uint16, args *wlArgs) {
		s.mu.Lock()
		defer s.mu.Unlock()
		switch event {
		case 0: // geometry
			for range 5 {
				args.uint()
			}
			_, _ = args.string(), args.string()
			output.transform = args.int() & 7
		case 1: // mode
			if current := args.uint()&1 != 0; current {
				output.width, output.height = args.int(), args.int()
			}
		case 4: // name
			output.name = args.string()
		}
	})
	if err == nil {
		s.mu.Lock()
		output.id = id
		s.mu.Unlock()
		s.followPosition(output)
	}
}

func (s *waylandScreen) followPosition(output *waylandOutput) {
	s.mu.Lock()
	positions, id := s.positions, output.id
	s.mu.Unlock()
	if positions == 0 {
		return
	}
	_, _ = s.conn.request(positions, 1, wlNew(func(event uint16, args *wlArgs) {
		if event == 0 { // logical_position
			s.mu.Lock()
			output.x, output.y = args.int(), args.int()
			s.mu.Unlock()
		}
	}), id)
}

func (s *waylandScreen) outputRemoved(name uint32) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.outputs = slices.DeleteFunc(s.outputs, func(o *waylandOutput) bool { return o.global == name })
}

func (s *waylandScreen) current() (waylandOutput, error) {
	if err := s.conn.failure(); err != nil {
		return waylandOutput{}, errorf(CodeUnavailable, "%v", err)
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	var chosen *waylandOutput
	var names []string
	for _, output := range s.outputs {
		if output.width <= 0 || output.height <= 0 {
			continue
		}
		names = append(names, output.name)
		if s.output == "" && (chosen == nil || output.fromOrigin() < chosen.fromOrigin()) || s.output != "" && s.output == output.name {
			chosen = output
		}
	}
	if chosen != nil {
		return *chosen, nil
	}
	if len(names) > 0 {
		return waylandOutput{}, errorf(CodeUnavailable, "no Wayland output %q; there is %s", s.output, strings.Join(names, ", "))
	}
	return waylandOutput{}, errorf(CodeUnavailable, "the Wayland session has no output switched on")
}

func (s *waylandScreen) Info() (Info, error) {
	output, err := s.current()
	if err != nil {
		return Info{}, err
	}
	width, height := output.size()
	return Info{
		ID: "screen", Name: s.name, Width: width, Height: height,
		Capture: s.captures(), Input: s.controls(), Desktop: true, Platform: "linux",
	}, nil
}

func (s *waylandScreen) Source(int) []string { return nil }

type waylandFormat struct{ code, width, height, stride uint32 }

type waylandBuffer struct {
	waylandFormat
	id   uint32
	data []byte
}

func (s *waylandScreen) newBuffer(format waylandFormat) (*waylandBuffer, error) {
	size := uint64(format.stride) * uint64(format.height)
	if format.width == 0 || format.height == 0 || format.width > MaxDimension || format.height > MaxDimension ||
		format.stride < format.width*4 || size > math.MaxInt32 {
		return nil, errorf(CodeFailed, "the compositor offered a %dx%d screen with a stride of %d", format.width, format.height, format.stride)
	}
	fd, err := memoryFile("cohub-screen", int64(size))
	if err != nil {
		return nil, errorf(CodeFailed, "allocate a screen buffer: %v", err)
	}
	defer unix.Close(fd)
	data, err := unix.Mmap(fd, 0, int(size), unix.PROT_READ|unix.PROT_WRITE, unix.MAP_SHARED)
	if err != nil {
		return nil, errorf(CodeFailed, "map a screen buffer: %v", err)
	}
	ignore := wlNew(func(uint16, *wlArgs) {})
	pool, err := s.conn.request(s.shm, 0, ignore, wlFD(fd), uint32(size))
	var id uint32
	if err == nil {
		id, err = s.conn.request(pool, 0, ignore, uint32(0), format.width, format.height, format.stride, format.code)
	}
	if err == nil {
		_, err = s.conn.request(pool, 1)
	}
	if err != nil {
		_ = unix.Munmap(data)
		return nil, errorf(CodeFailed, "%v", err)
	}
	return &waylandBuffer{waylandFormat: format, id: id, data: data}, nil
}

func (s *waylandScreen) dropBuffer(buffer *waylandBuffer) {
	if buffer != nil {
		_, _ = s.conn.request(buffer.id, 0)
		_ = unix.Munmap(buffer.data)
	}
}

func memoryFile(name string, size int64) (int, error) {
	fd, err := unix.MemfdCreate(name, unix.MFD_CLOEXEC)
	if err != nil {
		return -1, err
	}
	if err := unix.Ftruncate(fd, size); err != nil {
		_ = unix.Close(fd)
		return -1, err
	}
	return fd, nil
}

func (s *waylandScreen) Capture(ctx context.Context) (image.Image, error) {
	s.stills.mu.Lock()
	defer s.stills.mu.Unlock()
	picture, err := s.stills.next(ctx, false)
	if err != nil {
		return nil, err
	}
	s.stills.turn = 0 // the picture is copied, so its buffer can take the next
	return picture.image(), nil
}

// waylandCapture takes one picture after another, each into the buffer the
// one before the last left.
type waylandCapture struct {
	screen  *waylandScreen
	pointer bool // is in the pictures
	mu      sync.Mutex
	buffers [2]*waylandBuffer
	turn    int
}

// waylandPicture stays as it is until the capture has taken two more.
type waylandPicture struct {
	*waylandBuffer
	transform int
	inverted  bool
}

func (p waylandPicture) image() *image.RGBA { return p.waylandBuffer.image(p.transform, p.inverted) }

func (c *waylandCapture) close() {
	for i, buffer := range c.buffers {
		c.screen.dropBuffer(buffer)
		c.buffers[i] = nil
	}
}

// next takes a picture now, or once the screen no longer looks like the last.
func (c *waylandCapture) next(ctx context.Context, changed bool) (waylandPicture, error) {
	s, none := c.screen, waylandPicture{}
	if !s.captures() {
		return none, errorf(CodeUnavailable, "this Wayland compositor does not offer wlr-screencopy")
	}
	copyRequest := uint16(0)
	if changed && s.screencopyVersion >= 2 {
		copyRequest = 2 // copy_with_damage
	}
	output, err := s.current()
	if err != nil {
		return none, err
	}
	if copyRequest == 0 {
		var cancel context.CancelFunc
		ctx, cancel = context.WithTimeout(ctx, waylandTimeout)
		defer cancel()
	}

	type step struct {
		event  uint16
		format waylandFormat
		flags  uint32
	}
	overlay := int32(0)
	if c.pointer {
		overlay = 1
	}
	steps := make(chan step, 16)
	frame, err := s.conn.request(s.screencopy, 0, wlNew(func(event uint16, args *wlArgs) {
		next := step{event: event}
		switch event {
		case frameBuffer:
			next.format = waylandFormat{args.uint(), args.uint(), args.uint(), args.uint()}
		case frameFlags:
			next.flags = args.uint()
		}
		select {
		case steps <- next:
		default:
		}
	}), overlay, output.id)
	if err != nil {
		return none, errorf(CodeFailed, "%v", err)
	}
	defer func() { _, _ = s.conn.request(frame, 1) }()

	var format waylandFormat
	var offered []string
	inverted, copying := false, false
	for {
		var next step
		select {
		case next = <-steps:
		case <-s.conn.done:
			return none, errorf(CodeFailed, "%v", s.conn.failure())
		case <-ctx.Done():
			// The compositor may still write to the buffer.
			s.dropBuffer(c.buffers[c.turn])
			c.buffers[c.turn] = nil
			return none, errorf(CodeTimeout, "the compositor did not capture the screen in time; it may be off")
		}
		switch next.event {
		case frameBuffer:
			offered = append(offered, fmt.Sprintf("%#x", next.format.code))
			if _, ok := waylandFormats[next.format.code]; ok && format.width == 0 {
				format = next.format
			}
		case frameFlags:
			inverted = next.flags&1 != 0
		case frameReady:
			if !copying {
				return none, errorf(CodeFailed, "the compositor finished a capture before it began")
			}
			picture := waylandPicture{c.buffers[c.turn], output.transform, inverted}
			c.turn = 1 - c.turn
			return picture, nil
		case frameFailed:
			return none, errorf(CodeFailed, "the compositor could not capture the screen; it may be off")
		}
		if last := next.event == frameBufferDone || next.event == frameBuffer && s.screencopyVersion < 3; !last || copying {
			continue
		}
		if format.width == 0 {
			return none, errorf(CodeUnsupported, "the compositor offers no pixel format Cohub reads: %s", strings.Join(offered, ", "))
		}
		buffer := c.buffers[c.turn]
		if buffer == nil || buffer.waylandFormat != format {
			s.dropBuffer(buffer)
			buffer, err = s.newBuffer(format)
			c.buffers[c.turn] = buffer
			if err != nil {
				return none, err
			}
		}
		if _, err := s.conn.request(frame, copyRequest, buffer.id); err != nil {
			return none, errorf(CodeFailed, "%v", err)
		}
		copying = true
	}
}

// mounted turns a point of the upright screen, in 0..1, into one of the
// output's buffer, which lies the way the output is mounted.
func mounted(transform int, x, y float64) (float64, float64) {
	if transform&3 == 1 || transform&3 == 3 {
		x, y = y, x
	}
	switch transform {
	case 2, 3, 4, 7:
		x = 1 - x
	}
	switch transform {
	case 1, 2, 6, 7:
		y = 1 - y
	}
	return x, y
}

// image copies the buffer upright.
func (b *waylandBuffer) image(transform int, inverted bool) *image.RGBA {
	width, height := int(b.width), int(b.height)
	shift := waylandFormats[b.code].shifts
	stride, first := int(b.stride), 0
	if inverted {
		first, stride = (height-1)*stride, -stride
	}
	x, y := mounted(transform, 0, 0)
	rightX, rightY := mounted(transform, 1, 0)
	downX, downY := mounted(transform, 0, 1)
	origin := first + int(x)*(width-1)*4 + int(y)*(height-1)*stride
	right := int(rightX-x)*4 + int(rightY-y)*stride
	down := int(downX-x)*4 + int(downY-y)*stride
	outWidth, outHeight := waylandOutput{width: width, height: height, transform: transform}.size()
	img := image.NewRGBA(image.Rect(0, 0, outWidth, outHeight))
	out := img.Pix
	for y := range outHeight {
		at := origin + y*down
		for range outWidth {
			pixel := binary.LittleEndian.Uint32(b.data[at:])
			out[0], out[1], out[2], out[3] = byte(pixel>>shift[0]), byte(pixel>>shift[1]), byte(pixel>>shift[2]), 0xff
			out, at = out[4:], at+right
		}
	}
	return img
}

func (s *waylandScreen) stamp() uint32 { return uint32(time.Since(s.started).Milliseconds()) }

// settle waits until the compositor has taken the input, so closing the
// connection right after loses none.
func (s *waylandScreen) settle(err error) error {
	if err == nil {
		ctx, cancel := context.WithTimeout(context.Background(), waylandTimeout)
		defer cancel()
		err = s.conn.sync(ctx)
	}
	if err != nil {
		return errorf(CodeFailed, "Wayland input: %v", err)
	}
	return nil
}

func (s *waylandScreen) requireInput() error {
	if !s.controls() {
		return errorf(CodeUnavailable, "this Wayland compositor does not offer virtual input")
	}
	return nil
}

func (s *waylandScreen) move(x, y float64) error {
	if err := s.requireInput(); err != nil {
		return err
	}
	output, err := s.current()
	if err != nil {
		return err
	}
	if s.pointer == 0 || s.pointerOutput != output.id {
		if s.pointer != 0 {
			_, _ = s.conn.request(s.pointer, 8)
		}
		pointer, err := s.conn.request(s.pointers, 2, s.seat, output.id, wlNew(func(uint16, *wlArgs) {}))
		if err != nil {
			return err
		}
		s.pointer, s.pointerOutput = pointer, output.id
	}
	// Compositors turn absolute positions the way the output is mounted.
	x, y = mounted(output.transform, unit(x), unit(y))
	at := func(value float64, extent int) uint32 { return uint32(value * float64(extent-1)) }
	_, err = s.conn.request(s.pointer, 1, s.stamp(), at(x, output.width), at(y, output.height), uint32(output.width), uint32(output.height))
	return s.frame(err)
}

func (s *waylandScreen) frame(err error) error {
	if err == nil {
		_, err = s.conn.request(s.pointer, 4)
	}
	return err
}

func (s *waylandScreen) button(button, state uint32) error {
	_, err := s.conn.request(s.pointer, 2, s.stamp(), button, state)
	return s.frame(err)
}

func waylandButton(button string) uint32 {
	switch button {
	case "secondary":
		return 0x111
	case "middle":
		return 0x112
	default:
		return 0x110
	}
}

func (s *waylandScreen) Pointer(action string, x, y float64, button string) error {
	s.inputMu.Lock()
	defer s.inputMu.Unlock()
	if action != "cancel" {
		if err := s.move(x, y); err != nil {
			return s.settle(err)
		}
	}
	var err error
	switch action {
	case "down":
		s.pressed = waylandButton(button)
		err = s.button(s.pressed, 1)
	case "up", "cancel":
		if s.pressed == 0 {
			break
		}
		pressed := s.pressed
		s.pressed = 0
		err = s.button(pressed, 0)
	}
	return s.settle(err)
}

func (s *waylandScreen) Scroll(x, y, dx, dy float64) error {
	s.inputMu.Lock()
	defer s.inputMu.Unlock()
	if err := s.move(x, y); err != nil {
		return s.settle(err)
	}
	const wheel, notch = uint32(0), int32(15 << 8) // a notch is 15 in 24.8 fixed point
	for axis, amount := range []float64{dy, dx} {
		step := int32(1)
		if amount < 0 {
			step = -1
		}
		for range notches(amount, waylandNotchesPerScreen) {
			_, err := s.conn.request(s.pointer, 7, s.stamp(), uint32(axis), step*notch, step)
			if err == nil {
				_, err = s.conn.request(s.pointer, 5, wheel)
			}
			if err := s.settle(s.frame(err)); err != nil {
				return err
			}
		}
	}
	return nil
}

func (s *waylandScreen) Key(down bool, key string) error {
	keysym, ok := x11Keysym(key)
	if !ok {
		return errorf(CodeUnsupported, "key %q is not supported", key)
	}
	s.inputMu.Lock()
	defer s.inputMu.Unlock()
	keyboard, err := s.keys()
	if err != nil {
		return err
	}
	return keyboard.press(keysym, down)
}

func (s *waylandScreen) Text(text string) error {
	s.inputMu.Lock()
	defer s.inputMu.Unlock()
	keyboard, err := s.keys()
	if err != nil {
		return err
	}
	return keyboard.text(text)
}

func (s *waylandScreen) keys() (*waylandKeyboard, error) {
	if s.keyboard == nil {
		if err := s.requireInput(); err != nil {
			return nil, err
		}
		id, err := s.conn.request(s.keyboards, 0, s.seat, wlNew(func(uint16, *wlArgs) {}))
		if err != nil {
			return nil, s.settle(err)
		}
		keyboard := &waylandKeyboard{screen: s, id: id}
		if err := keyboard.load(nil); err != nil {
			return nil, err
		}
		s.keyboard = keyboard
	}
	return s.keyboard, nil
}

func (s *waylandScreen) Close() error {
	s.conn.Close() // first, so a capture under way ends
	s.stills.mu.Lock()
	defer s.stills.mu.Unlock()
	s.stills.close()
	return nil
}
