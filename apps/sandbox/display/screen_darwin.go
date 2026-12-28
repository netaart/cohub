//go:build darwin

package display

import (
	"context"
	"fmt"
	"image"
	"image/jpeg"
	"log/slog"
	"os"
	"os/exec"
	"strings"
	"sync"
	"time"
	"unicode/utf16"
	"unsafe"

	"github.com/ebitengine/purego"
	"github.com/ebitengine/purego/objc"
)

func platformDialer(spec string, _ Consent, logger *slog.Logger) (Dialer, error) {
	if spec != "auto" && spec != "macos" {
		return nil, fmt.Errorf("unknown display spec %q", spec)
	}
	if err := loadQuartz(); err != nil {
		return nil, err
	}
	requestCaptureOnce.Do(func() {
		// Each request shows the system prompt once; grants apply after a restart.
		if !cg.preflightCapture() {
			cg.requestCapture()
			logger.Warn("allow Screen Recording for Cohub or this terminal in System Settings → Privacy & Security")
		}
		if !promptAccessibility() {
			logger.Warn("allow Accessibility for Cohub or this terminal in System Settings → Privacy & Security so the Space can control this Mac")
		}
	})
	return screenDialer("macos", func() (Screen, error) { return newMacScreen(), nil }, logger), nil
}

var requestCaptureOnce sync.Once

type cgPoint struct{ X, Y float64 }

type cgRect struct {
	Origin cgPoint
	Size   cgPoint
}

var cg struct {
	mainDisplay      func() uint32
	pixelsWide       func(uint32) uintptr
	pixelsHigh       func(uint32) uintptr
	mouseEvent       func(source uintptr, kind uint32, at cgPoint, button uint32) uintptr
	keyboardEvent    func(source uintptr, code uint16, down bool) uintptr
	setUnicodeString func(event uintptr, length uintptr, chars *uint16)
	scrollEvent      func(source uintptr, units uint32, count uint32, wheel1, wheel2, wheel3 int32) uintptr
	setFlags         func(event uintptr, flags uint64)
	getFlags         func(event uintptr) uint64
	createSource     func(state int32) uintptr
	setIntegerField  func(event uintptr, field uint32, value int64)
	post             func(tap uint32, event uintptr)
	eventCreate      func(source uintptr) uintptr
	eventLocation    func(event uintptr) cgPoint
	displayBounds    func(display uint32) cgRect
	preflightCapture func() bool
	requestCapture   func() bool
	trusted          func() bool
	trustedPrompt    func(options uintptr) bool
	createImage      func(display uint32) uintptr
	imageWidth       func(uintptr) uintptr
	imageHeight      func(uintptr) uintptr
	imageBytesPerRow func(uintptr) uintptr
	imageBitsPerPx   func(uintptr) uintptr
	imageProvider    func(uintptr) uintptr
	providerCopyData func(uintptr) uintptr
	dataBytes        func(uintptr) unsafe.Pointer
	dataLength       func(uintptr) int
	release          func(uintptr)
	declareActivity  func(name uintptr, kind uint32, id *uint32) int32
	releaseActivity  func(id uint32) int32
}

var quartzLibs struct{ graphics, services uintptr }

var (
	quartzOnce sync.Once
	quartzErr  error
)

func loadQuartz() error {
	quartzOnce.Do(func() {
		if quartzErr = loadCF(); quartzErr != nil {
			return
		}
		graphics, err := openFramework("/System/Library/Frameworks/CoreGraphics.framework/CoreGraphics")
		if err != nil {
			quartzErr = err
			return
		}
		services, err := openFramework("/System/Library/Frameworks/ApplicationServices.framework/ApplicationServices")
		if err != nil {
			quartzErr = err
			return
		}
		iokit, err := openFramework("/System/Library/Frameworks/IOKit.framework/IOKit")
		if err != nil {
			quartzErr = err
			return
		}
		purego.RegisterLibFunc(&cg.declareActivity, iokit, "IOPMAssertionDeclareUserActivity")
		purego.RegisterLibFunc(&cg.releaseActivity, iokit, "IOPMAssertionRelease")
		activityName = cfString("Cohub remote input")
		for name, fn := range map[string]any{
			"CGMainDisplayID": &cg.mainDisplay, "CGDisplayPixelsWide": &cg.pixelsWide, "CGDisplayPixelsHigh": &cg.pixelsHigh,
			"CGEventCreateMouseEvent": &cg.mouseEvent, "CGEventCreateKeyboardEvent": &cg.keyboardEvent,
			"CGEventKeyboardSetUnicodeString": &cg.setUnicodeString, "CGEventCreateScrollWheelEvent2": &cg.scrollEvent,
			"CGEventSetFlags": &cg.setFlags, "CGEventGetFlags": &cg.getFlags, "CGEventSourceCreate": &cg.createSource, "CGEventSetIntegerValueField": &cg.setIntegerField, "CGEventPost": &cg.post,
			"CGEventCreate": &cg.eventCreate, "CGEventGetLocation": &cg.eventLocation, "CGDisplayBounds": &cg.displayBounds,
			"CGPreflightScreenCaptureAccess": &cg.preflightCapture, "CGRequestScreenCaptureAccess": &cg.requestCapture,
			"CGImageGetWidth": &cg.imageWidth, "CGImageGetHeight": &cg.imageHeight, "CGImageGetBytesPerRow": &cg.imageBytesPerRow, "CGImageGetBitsPerPixel": &cg.imageBitsPerPx,
			"CGImageGetDataProvider": &cg.imageProvider, "CGDataProviderCopyData": &cg.providerCopyData,
		} {
			purego.RegisterLibFunc(fn, graphics, name)
		}
		// Gone from newer SDKs; where the system still has it, stills skip a process.
		if symbolAddress(graphics, "CGDisplayCreateImage") != 0 {
			purego.RegisterLibFunc(&cg.createImage, graphics, "CGDisplayCreateImage")
		}
		purego.RegisterLibFunc(&cg.trusted, services, "AXIsProcessTrusted")
		purego.RegisterLibFunc(&cg.trustedPrompt, services, "AXIsProcessTrustedWithOptions")
		purego.RegisterLibFunc(&cg.dataBytes, cf.lib, "CFDataGetBytePtr")
		purego.RegisterLibFunc(&cg.dataLength, cf.lib, "CFDataGetLength")
		cg.release = cf.release
		quartzLibs.graphics, quartzLibs.services = graphics, services
		macKeyClasses = keyClasses()
	})
	return quartzErr
}

var (
	macKeyClasses map[uint16]uint64
	activityName  uintptr
)

func keyClasses() map[uint16]uint64 {
	const private, class = -1, 0x00200000 | 0x00400000 | 0x00800000
	source := cg.createSource(private)
	if source == 0 {
		return nil
	}
	defer cg.release(source)
	classes := map[uint16]uint64{}
	for name, key := range namedKeys {
		if _, modifier := macModifiers[name]; modifier || name == "CapsLock" {
			continue
		}
		if event := cg.keyboardEvent(source, key.mac, true); event != 0 {
			if flags := cg.getFlags(event) & class; flags != 0 {
				classes[key.mac] = flags
			}
			cg.release(event)
		}
	}
	return classes
}

func promptAccessibility() bool {
	options := cfDictionary(global(quartzLibs.services, "kAXTrustedCheckOptionPrompt"), cf.yes)
	if options == 0 {
		return cg.trusted()
	}
	defer cf.release(options)
	return cg.trustedPrompt(options)
}

const (
	cgHIDEventTap     = 0
	cgScrollUnitPixel = 0
	cgMouseClickState = 1

	doubleClickInterval = 400 * time.Millisecond
	doubleClickDistance = 4.0
	unicodeChunk        = 20
	userActiveRemote    = 1
	activityRefresh     = time.Second
)

var cgMouseTypes = map[string][3]uint32{
	"primary":   {1, 2, 6},
	"secondary": {3, 4, 7},
	"middle":    {25, 26, 27},
}

type macScreen struct {
	display uint32
	name    string
	tree    *axTree

	mu       sync.Mutex
	flags    uint64
	shifted  bool
	button   string
	at       cgPoint
	lastDown time.Time
	lastAt   cgPoint
	clicks   int64
	activity uint32
	activeAt time.Time
}

func newMacScreen() *macScreen {
	s := &macScreen{display: cg.mainDisplay(), name: hostName()}
	s.tree = &axTree{screen: s}
	return s
}

func (s *macScreen) Tree(ctx context.Context, maxElements int) (Tree, error) {
	return s.tree.Tree(ctx, maxElements)
}

func (s *macScreen) Focus(context.Context) (*Focus, error) {
	return s.tree.Focus()
}

func (s *macScreen) Element(ref, action string, text *string) error {
	return s.tree.Element(ref, action, text)
}

func (s *macScreen) click(x, y float64) error {
	if err := s.Pointer("down", x, y, "primary"); err != nil {
		return err
	}
	return s.Pointer("up", x, y, "primary")
}

func (s *macScreen) replaceText(text string) error {
	err := s.Key(true, "Meta")
	if err == nil {
		err = s.Key(true, "a")
		_ = s.Key(false, "a")
	}
	_ = s.Key(false, "Meta")
	if err != nil {
		return err
	}
	if text == "" {
		if err := s.Key(true, "Delete"); err != nil {
			return err
		}
		return s.Key(false, "Delete")
	}
	return s.Text(text)
}

func (s *macScreen) size() (float64, float64) {
	return float64(cg.pixelsWide(s.display)), float64(cg.pixelsHigh(s.display))
}

func (s *macScreen) Info() (Info, error) {
	width, height := s.size()
	info := Info{
		ID: "screen", Name: s.name, Width: int(width), Height: int(height),
		Capture: cg.preflightCapture(), Input: cg.trusted(), Desktop: true, Platform: "macos", Tree: cg.trusted(), Focus: cg.trusted(), Windows: true,
		Pointer: true, Clipboard: true,
	}
	if !info.Capture {
		info.Needs = append(info.Needs, "screenRecording")
	}
	if !info.Input {
		info.Needs = append(info.Needs, "accessibility")
	}
	return info, nil
}

func (s *macScreen) Source(fps int) []string {
	if !cg.preflightCapture() {
		return nil
	}
	return []string{"-f", "avfoundation", "-capture_cursor", "0", "-pixel_format", "nv12", "-framerate", fmt.Sprint(fps), "-i", "Capture screen 0:none"}
}

func (s *macScreen) Capture(ctx context.Context) (image.Image, error) {
	if img := s.captureInProcess(); img != nil {
		return img, nil
	}
	file, err := os.CreateTemp("", "cohub-screen-*.jpg")
	if err != nil {
		return nil, err
	}
	path := file.Name()
	_ = file.Close()
	defer os.Remove(path)
	if out, err := exec.CommandContext(ctx, "/usr/sbin/screencapture", "-x", "-m", "-t", "jpg", path).CombinedOutput(); err != nil {
		return nil, errorf(CodeFailed, "screencapture: %v %s", err, strings.TrimSpace(string(out)))
	}
	file, err = os.Open(path)
	if err != nil {
		return nil, err
	}
	defer file.Close()
	img, err := jpeg.Decode(file)
	if err != nil {
		return nil, errorf(CodeFailed, "read screenshot: %v", err)
	}
	return img, nil
}

func (s *macScreen) captureInProcess() image.Image {
	if cg.createImage == nil {
		return nil
	}
	ref := cg.createImage(s.display)
	if ref == 0 {
		return nil
	}
	defer cf.release(ref)
	width, height, stride := int(cg.imageWidth(ref)), int(cg.imageHeight(ref)), int(cg.imageBytesPerRow(ref))
	data := cg.providerCopyData(cg.imageProvider(ref))
	if data == 0 {
		return nil
	}
	defer cf.release(data)
	if width <= 0 || height <= 0 || cg.imageBitsPerPx(ref) != 32 || stride < width*4 || cg.dataLength(data) < stride*height {
		return nil
	}
	pixels := unsafe.Slice((*byte)(cg.dataBytes(data)), stride*height)
	img := image.NewRGBA(image.Rect(0, 0, width, height))
	for y := range height {
		row := pixels[y*stride : y*stride+width*4]
		out := img.Pix[y*img.Stride : y*img.Stride+width*4]
		for x := 0; x < width*4; x += 4 {
			out[x], out[x+1], out[x+2], out[x+3] = row[x+2], row[x+1], row[x], 0xff
		}
	}
	return img
}

// The lock screen won't check a password until the user is active, and posted events
// don't count, so remote input declares it the way Screen Sharing does.
func (s *macScreen) active() {
	if time.Since(s.activeAt) < activityRefresh {
		return
	}
	if cg.declareActivity(activityName, userActiveRemote, &s.activity) == 0 {
		s.activeAt = time.Now()
	}
}

func (s *macScreen) post(event uintptr) error {
	return s.postFlags(event, s.flags)
}

// postFlags always sets the flags: a posted event's flags become the session's modifier
// state, so one left to inherit it keeps whatever an earlier event left held.
func (s *macScreen) postFlags(event uintptr, flags uint64) error {
	if event == 0 {
		return errorf(CodeFailed, "Quartz refused the event")
	}
	defer cg.release(event)
	cg.setFlags(event, flags)
	cg.post(cgHIDEventTap, event)
	return nil
}

func (s *macScreen) point(x, y float64) cgPoint {
	width, height := s.size()
	return cgPoint{X: x * max(0, width-1), Y: y * max(0, height-1)}
}

func (s *macScreen) Pointer(action string, x, y float64, button string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.active()
	at := s.at
	if action != "cancel" {
		at = s.point(x, y)
		s.at = at
	}
	switch action {
	case "down":
		if button == "" {
			button = "primary"
		}
		s.button = button
		near := at.X-s.lastAt.X < doubleClickDistance && s.lastAt.X-at.X < doubleClickDistance && at.Y-s.lastAt.Y < doubleClickDistance && s.lastAt.Y-at.Y < doubleClickDistance
		if near && time.Since(s.lastDown) < doubleClickInterval {
			s.clicks++
		} else {
			s.clicks = 1
		}
		s.lastDown, s.lastAt = time.Now(), at
		return s.mouse(cgMouseTypes[button][0], at, button)
	case "move":
		if s.button != "" {
			return s.mouse(cgMouseTypes[s.button][2], at, s.button)
		}
		return s.mouse(5, at, "primary")
	case "up", "cancel":
		if s.button == "" {
			return nil
		}
		button := s.button
		s.button = ""
		return s.mouse(cgMouseTypes[button][1], at, button)
	}
	return nil
}

func (s *macScreen) mouse(kind uint32, at cgPoint, button string) error {
	event := cg.mouseEvent(0, kind, at, uint32(map[string]int{"primary": 0, "secondary": 1, "middle": 2}[button]))
	if event != 0 && kind != 5 {
		cg.setIntegerField(event, cgMouseClickState, s.clicks)
	}
	return s.post(event)
}

func (s *macScreen) Scroll(x, y, dx, dy float64) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.active()
	at := s.point(x, y)
	if err := s.mouse(5, at, "primary"); err != nil {
		return err
	}
	width, height := s.size()
	// Positive wheel values scroll content down; dy > 0 reveals what is below.
	return s.post(cg.scrollEvent(0, cgScrollUnitPixel, 2, int32(-dy*height), int32(-dx*width), 0))
}

func (s *macScreen) Key(down bool, key string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.active()
	if flag, ok := macModifiers[key]; ok {
		if down {
			s.flags |= flag
		} else {
			s.flags &^= flag
		}
		return s.post(cg.keyboardEvent(0, namedKeys[key].mac, down))
	}
	if named, ok := namedKeys[key]; ok {
		flags := s.flags
		if down {
			flags |= macKeyClasses[named.mac]
		}
		return s.postFlags(cg.keyboardEvent(0, named.mac, down), flags)
	}
	runes := []rune(key)
	if len(runes) != 1 {
		return errorf(CodeUnsupported, "key %q is not supported", key)
	}
	return s.char(runes[0], down)
}

func (s *macScreen) char(r rune, down bool) error {
	strokes, ok := macStrokes(r, s.flags, down)
	if !ok {
		return errorf(CodeUnsupported, "key %q has no key to hold modifiers with", string(r))
	}
	shift := namedKeys["Shift"].mac
	for _, stroke := range strokes {
		if err := s.stroke(stroke); err != nil {
			s.unshift()
			return err
		}
		if stroke.code == shift && stroke.text == "" {
			s.shifted = stroke.down
		}
	}
	return nil
}

func (s *macScreen) unshift() {
	if s.shifted {
		s.shifted = false
		_ = s.postFlags(cg.keyboardEvent(0, namedKeys["Shift"].mac, false), s.flags)
	}
}

func (s *macScreen) stroke(stroke macStroke) error {
	event := cg.keyboardEvent(0, stroke.code, stroke.down)
	if event != 0 && stroke.text != "" {
		chars := utf16.Encode([]rune(stroke.text))
		cg.setUnicodeString(event, uintptr(len(chars)), &chars[0])
	}
	return s.postFlags(event, stroke.flags)
}

func (s *macScreen) Text(text string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.active()
	if s.flags&macShortcut != 0 {
		return errorf(CodeUnsupported, "text cannot be typed while ⌘, ⌃ or ⌥ is held")
	}
	if r := []rune(text); len(r) == 1 && r[0] != '\n' {
		if err := s.char(r[0], true); err != nil {
			return err
		}
		return s.char(r[0], false)
	}
	for _, line := range strings.SplitAfter(text, "\n") {
		body := strings.TrimSuffix(line, "\n")
		runes := []rune(body)
		for start := 0; start < len(runes); start += unicodeChunk {
			chunk := string(runes[start:min(len(runes), start+unicodeChunk)])
			for _, down := range []bool{true, false} {
				if err := s.stroke(macStroke{down: down, flags: s.flags, text: chunk}); err != nil {
					return err
				}
			}
		}
		if body != line {
			enter := namedKeys["Enter"].mac
			if err := s.post(cg.keyboardEvent(0, enter, true)); err != nil {
				return err
			}
			if err := s.post(cg.keyboardEvent(0, enter, false)); err != nil {
				return err
			}
		}
	}
	return nil
}

func (s *macScreen) Close() error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.button != "" {
		_ = s.mouse(cgMouseTypes[s.button][1], s.at, s.button)
		s.button = ""
	}
	for name, flag := range macModifiers {
		if s.flags&flag != 0 {
			s.flags &^= flag
			_ = s.post(cg.keyboardEvent(0, namedKeys[name].mac, false))
		}
	}
	s.unshift()
	if s.activity != 0 {
		cg.releaseActivity(s.activity)
		s.activity, s.activeAt = 0, time.Time{}
	}
	return nil
}

var appkitOnce sync.Once

func (s *macScreen) Cursor() (ScreenCursor, error) {
	event := cg.eventCreate(0)
	if event == 0 {
		return ScreenCursor{}, errorf(CodeFailed, "read the pointer")
	}
	at := cg.eventLocation(event)
	cg.release(event)
	bounds := cg.displayBounds(s.display)
	if bounds.Size.X <= 0 || bounds.Size.Y <= 0 {
		return ScreenCursor{}, errorf(CodeUnavailable, "no screen to point at")
	}
	return ScreenCursor{
		X:       (at.X - bounds.Origin.X) / bounds.Size.X,
		Y:       (at.Y - bounds.Origin.Y) / bounds.Size.Y,
		Shape:   macCursorShape(),
		Visible: true,
	}, nil
}

var macCursors = []struct {
	selector string
	shape    string
}{
	{"arrowCursor", "default"},
	{"IBeamCursor", "text"},
	{"pointingHandCursor", "pointer"},
	{"openHandCursor", "grab"},
	{"closedHandCursor", "grabbing"},
	{"crosshairCursor", "crosshair"},
	{"operationNotAllowedCursor", "notAllowed"},
	{"resizeLeftRightCursor", "ewResize"},
	{"resizeUpDownCursor", "nsResize"},
	{"contextualMenuCursor", "default"},
	{"dragCopyCursor", "pointer"},
	{"dragLinkCursor", "pointer"},
}

func macCursorShape() string {
	appkitOnce.Do(func() {
		_, _ = openFramework("/System/Library/Frameworks/AppKit.framework/AppKit")
	})
	class := objc.GetClass("NSCursor")
	if class == 0 {
		return "default"
	}
	current := objc.ID(class).Send(sel("currentSystemCursor"))
	if current == 0 {
		return "default"
	}
	for _, known := range macCursors {
		if objc.ID(class).Send(sel(known.selector)) == current {
			return known.shape
		}
	}
	return "default"
}

func (s *macScreen) Clipboard(ctx context.Context) (string, error) {
	runCtx, cancel := context.WithTimeout(ctx, 2*time.Second)
	defer cancel()
	out, err := exec.CommandContext(runCtx, "/usr/bin/pbpaste").Output()
	if err != nil {
		return "", fmt.Errorf("read the clipboard: %w", err)
	}
	return string(out), nil
}

func (s *macScreen) SetClipboard(ctx context.Context, text string) error {
	if text == "" {
		return nil
	}
	runCtx, cancel := context.WithTimeout(ctx, 2*time.Second)
	defer cancel()
	cmd := exec.CommandContext(runCtx, "/usr/bin/pbcopy")
	cmd.Stdin = strings.NewReader(text)
	if err := cmd.Run(); err != nil {
		return fmt.Errorf("set the clipboard: %w", err)
	}
	return nil
}
