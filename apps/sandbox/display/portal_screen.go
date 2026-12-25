//go:build linux && !android

package display

import (
	"bufio"
	"bytes"
	"cmp"
	"context"
	"fmt"
	"image"
	"io"
	"os"
	"os/exec"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"
)

const (
	portalNotchesPerScreen = 20
	portalStillInterval    = 50 * time.Millisecond
	portalStillsLinger     = 10 * time.Second
	portalSettle           = 150 * time.Millisecond
	portalKeepAlive        = 1000 // ms between repeats of a picture that does not change
)

// Both pipelines state pixel-aspect-ratio at the source: KWin's stream has none, and what GStreamer
// makes up for it overflows videoscale.

// portalScreen reads the shared monitor from PipeWire with GStreamer, which
// GNOME and KDE use themselves: the pictures reach the encoder without
// passing through this process.
type portalScreen struct {
	session *portalSession
	name    string
	stills  *portalStills
	closed  chan struct{}
	once    sync.Once

	mu      sync.Mutex
	pressed int32
}

func newPortalScreen(session *portalSession) *portalScreen {
	s := &portalScreen{session: session, name: hostName(), closed: make(chan struct{})}
	s.stills = &portalStills{session: session, changed: make(chan struct{})}
	return s
}

func (s *portalScreen) Info() (Info, error) {
	select {
	case <-s.session.ended:
		return Info{}, errorf(CodeUnavailable, "sharing was stopped on this computer")
	default:
	}
	width, height := s.stills.size()
	const both = portalKeyboard | portalPointer
	return Info{
		ID: "screen", Name: s.name, Width: width, Height: height,
		Capture: true, Input: s.session.devices&both == both, Desktop: true, Platform: "linux",
	}, nil
}

func (s *portalScreen) Source(int) []string { return nil }

func (s *portalScreen) Capture(ctx context.Context) (image.Image, error) { return s.stills.take(ctx) }

func (s *portalScreen) Close() error {
	s.once.Do(func() {
		close(s.closed)
		s.stills.close()
		s.session.close()
	})
	return nil
}

func (s *portalScreen) move(x, y float64) error {
	size := s.session.size
	return s.session.notify("NotifyPointerMotionAbsolute", s.session.node, unit(x)*max(0, size[0]-1), unit(y)*max(0, size[1]-1))
}

func (s *portalScreen) Pointer(action string, x, y float64, button string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if action != "cancel" {
		if err := s.move(x, y); err != nil {
			return err
		}
	}
	switch action {
	case "down":
		s.pressed = int32(waylandButton(button))
		return s.session.notify("NotifyPointerButton", s.pressed, uint32(1))
	case "up", "cancel":
		if s.pressed == 0 {
			return nil
		}
		pressed := s.pressed
		s.pressed = 0
		return s.session.notify("NotifyPointerButton", pressed, uint32(0))
	}
	return nil
}

func (s *portalScreen) Scroll(x, y, dx, dy float64) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := s.move(x, y); err != nil {
		return err
	}
	for axis, amount := range []float64{dy, dx} {
		steps := int32(notches(amount, portalNotchesPerScreen))
		if steps == 0 {
			continue
		}
		if amount < 0 {
			steps = -steps
		}
		if err := s.session.notify("NotifyPointerAxisDiscrete", uint32(axis), steps); err != nil {
			return err
		}
	}
	return nil
}

func (s *portalScreen) Key(down bool, key string) error {
	keysym, ok := x11Keysym(key)
	if !ok {
		return errorf(CodeUnsupported, "key %q is not supported", key)
	}
	return s.press(keysym, down)
}

func (s *portalScreen) press(keysym uint32, down bool) error {
	state := uint32(0)
	if down {
		state = 1
	}
	return s.session.notify("NotifyKeyboardKeysym", int32(keysym), state)
}

func (s *portalScreen) Text(text string) error {
	for i, line := range strings.Split(text, "\n") {
		if i > 0 {
			if err := s.tap(namedKeys["Enter"].x11); err != nil {
				return err
			}
		}
		if err := s.line(line); err != nil {
			return err
		}
	}
	return nil
}

func (s *portalScreen) line(text string) error {
	s.session.mu.Lock()
	clipboard := s.session.clipboard
	s.session.mu.Unlock()
	if strings.ContainsFunc(text, func(r rune) bool { return r > '~' }) {
		if clipboard == nil {
			return errorf(CodeUnsupported, "this text needs the desktop's clipboard, which was not shared")
		}
		return clipboard.paste(text, func() error {
			control := namedKeys["Control"].x11
			err := s.press(control, true)
			if err == nil {
				err = s.tap(runeKeysym('v'))
			}
			return cmp.Or(s.press(control, false), err)
		})
	}
	for _, r := range text {
		if err := s.tap(runeKeysym(r)); err != nil {
			return err
		}
	}
	return nil
}

func (s *portalScreen) tap(keysym uint32) error {
	if err := s.press(keysym, true); err != nil {
		return err
	}
	return s.press(keysym, false)
}

const gstLaunch = "gst-launch-1.0"

var gstElements sync.Map

// gstHas tells whether GStreamer has an element; it asks for each once.
func gstHas(element string) bool {
	if has, ok := gstElements.Load(element); ok {
		return has.(bool)
	}
	has := exec.Command("gst-inspect-1.0", "--exists", element).Run() == nil
	gstElements.Store(element, has)
	return has
}

func gstreamerReady() error {
	if _, err := exec.LookPath(gstLaunch); err != nil {
		return fmt.Errorf("sharing this desktop needs %s; install gstreamer1.0-tools (Debian, Ubuntu) or gstreamer1 (Fedora)", gstLaunch)
	}
	for _, need := range [][2]string{
		{"pipewiresrc", "gstreamer1.0-pipewire (Debian, Ubuntu), pipewire-gstreamer (Fedora) or gst-plugin-pipewire (Arch)"},
		{"videoconvert", "GStreamer's base plugins"},
		{"y4menc", "GStreamer's good plugins"},
	} {
		if !gstHas(need[0]) {
			return fmt.Errorf("sharing this desktop needs GStreamer's %s; install %s", need[0], need[1])
		}
	}
	return nil
}

// pipeline runs a GStreamer pipeline that reads the shared screen from its
// file descriptor 3, and writes its results to 1 and those after 3.
func (s *portalSession) pipeline(ctx context.Context, description string, outputs ...*os.File) (*exec.Cmd, func(), error) {
	remote, err := s.remote()
	if err != nil {
		return nil, nil, err
	}
	cmd := exec.CommandContext(ctx, gstLaunch, append([]string{"-q"}, strings.Fields(fmt.Sprintf(description, s.node))...)...)
	cmd.ExtraFiles = append([]*os.File{remote}, outputs...)
	cmd.SysProcAttr = &syscall.SysProcAttr{Pdeathsig: syscall.SIGTERM}
	return cmd, func() { _ = remote.Close() }, nil
}

// freshest drops what the rest of the pipeline is too slow for.
const freshest = "queue leaky=downstream max-size-buffers=1 max-size-bytes=0 max-size-time=0"

// nativeEncoders has GStreamer encode the screen.
func (s *portalScreen) nativeEncoders() []*videoEncoder {
	if !gstHas("flvmux") {
		return nil
	}
	const avc = "h264parse ! video/x-h264,stream-format=avc,alignment=au"
	var encoders []*videoEncoder
	add := func(name string, elements func(fps, bitrate, width, height int) []string) {
		encoders = append(encoders, &videoEncoder{name: name, again: true, command: func(ctx context.Context, fps, bitrate, maxSize int) (*encoderRun, error) {
			width, height := s.stills.size()
			width, height = fitEven(width, height, maxSize)
			stills, takeBack, err := s.stills.lend()
			if err != nil {
				return nil, err
			}
			cmd, done, err := s.session.pipeline(ctx, fmt.Sprintf(
				"pipewiresrc fd=3 path=%%d always-copy=true do-timestamp=true keepalive-time=%d ! video/x-raw,max-framerate=%d/1,pixel-aspect-ratio=1/1 ! tee name=screen "+
					"screen. ! %s ! %s ! flvmux streamable=true ! fdsink fd=1 sync=false "+
					"screen. ! %s ! %s ! fdsink fd=4 sync=false async=false",
				portalKeepAlive, fps, freshest, strings.Join(elements(fps, bitrate, width, height), " ! "), freshest, stillsBranch), stills)
			if err != nil {
				takeBack()
				return nil, err
			}
			return &encoderRun{Cmd: cmd, close: func() { done(); takeBack() }}, nil
		}})
	}
	software := func(width, height int) []string {
		return []string{"videoconvert", "videoscale", fmt.Sprintf("video/x-raw,format=I420,width=%d,height=%d,pixel-aspect-ratio=1/1", width, height)}
	}
	if gstHas("x264enc") {
		add("x264enc", func(fps, bitrate, width, height int) []string {
			return append(software(width, height),
				fmt.Sprintf("x264enc tune=zerolatency speed-preset=ultrafast bframes=0 bitrate=%d key-int-max=%d", bitrate/1000, fps*keyframeSeconds),
				"video/x-h264,stream-format=avc,alignment=au,profile=baseline")
		})
	}
	if gstHas("openh264enc") && gstHas("h264parse") {
		add("openh264enc", func(fps, bitrate, width, height int) []string {
			return append(software(width, height),
				fmt.Sprintf("openh264enc usage-type=screen complexity=low rate-control=bitrate bitrate=%d gop-size=%d", bitrate, fps*keyframeSeconds), avc)
		})
	}
	return encoders
}

func fitEven(width, height, longest int) (int, int) {
	if edge := max(width, height); edge > longest {
		width, height = width*longest/edge, height*longest/edge
	}
	return max(2, width&^1), max(2, height&^1)
}

// portalStills keeps the newest picture while someone takes stills. PipeWire
// serves one reader of the shared screen, so while video runs they come from a
// branch of its pipeline, which rests as long as nobody reads it.
type portalStills struct {
	session *portalSession

	mu      sync.Mutex
	changed chan struct{} // closed at the next change of what follows
	picture image.YCbCr
	fresh   bool // the picture is what the screen shows now
	wanted  time.Time
	source  *stillsSource
	video   bool // reads the screen
	closed  bool
}

type stillsSource struct {
	frames *y4mReader
	wake   chan struct{}
	ended  chan struct{}
	stop   func() // of a pipeline for stills alone
	parked bool
	count  int
	err    error
}

func (p *portalStills) announceLocked() {
	close(p.changed)
	p.changed = make(chan struct{})
}

func (p *portalStills) size() (int, int) {
	p.mu.Lock()
	defer p.mu.Unlock()
	return p.picture.Rect.Dx(), p.picture.Rect.Dy()
}

func (p *portalStills) close() {
	p.mu.Lock()
	p.closed = true
	source := p.source
	p.mu.Unlock()
	if source != nil && source.stop != nil {
		source.stop()
		<-source.ended
	}
}

func (p *portalStills) take(ctx context.Context) (image.Image, error) {
	ctx, cancel := context.WithTimeout(ctx, portalStreamTimeout)
	defer cancel()
	p.mu.Lock()
	defer p.mu.Unlock()
	for {
		p.wanted = time.Now()
		if p.source == nil && !p.video && !p.closed {
			if err := p.startLocked(); err != nil {
				return nil, err
			}
		}
		source := p.source
		if source != nil && source.parked {
			select {
			case source.wake <- struct{}{}:
			default:
			}
		}
		if p.fresh {
			width, height := p.picture.Rect.Dx(), p.picture.Rect.Dy()
			return ycbcr444(bytes.Clone(p.picture.Y[:cap(p.picture.Y)]), width, height), nil
		}
		changed := p.changed
		p.mu.Unlock()
		var gone bool
		select {
		case <-changed:
		case <-ctx.Done():
			gone = true
		}
		p.mu.Lock()
		if gone || p.closed {
			return nil, errorf(CodeTimeout, "the shared screen gave no picture in time")
		}
		if source != nil && source.err != nil && source.stop != nil && source.count == 0 && !p.video {
			return nil, errorf(CodeFailed, "the shared screen gave no picture: %v", source.err)
		}
	}
}

const stillsBranch = "videoconvert ! video/x-raw,format=Y444,colorimetry=1:4:0:0 ! y4menc"

func (p *portalStills) startLocked() error {
	ctx, cancel := context.WithCancel(context.Background())
	cmd, done, err := p.session.pipeline(ctx, fmt.Sprintf("pipewiresrc fd=3 path=%%d always-copy=true do-timestamp=true keepalive-time=%d ! video/x-raw,max-framerate=30/1,pixel-aspect-ratio=1/1 ! %s ! %s ! fdsink fd=1 sync=false", portalKeepAlive, freshest, stillsBranch))
	if err != nil {
		cancel()
		return err
	}
	stderr := &limitedBuffer{limit: stderrLimit}
	cmd.Stderr = stderr
	stdout, err := cmd.StdoutPipe()
	if err == nil {
		err = cmd.Start()
	}
	if err != nil {
		cancel()
		done()
		return err
	}
	source := &stillsSource{frames: newY4MReader(stdout), ended: make(chan struct{}), stop: cancel}
	p.source = source
	go p.follow(source, func(err error) error {
		cancel()
		_ = cmd.Wait()
		done()
		return fmt.Errorf("%w %s", err, bytes.TrimSpace(stderr.Bytes()))
	})
	return nil
}

// lend hands the screen to a video pipeline, whose stills come out of the
// returned file, until the returned function takes it back.
func (p *portalStills) lend() (*os.File, func(), error) {
	from, to, err := os.Pipe()
	if err != nil {
		return nil, nil, err
	}
	p.mu.Lock()
	p.video = true
	previous := p.source
	p.mu.Unlock()
	if previous != nil && previous.stop != nil {
		previous.stop()
		<-previous.ended
	}
	source := &stillsSource{frames: newY4MReader(from), wake: make(chan struct{}, 1), ended: make(chan struct{}), parked: true}
	p.mu.Lock()
	p.source, p.fresh = source, false
	p.announceLocked()
	p.mu.Unlock()
	go p.follow(source, func(err error) error { return err })
	return to, func() {
		_ = to.Close()
		_ = from.Close()
		p.mu.Lock()
		p.video = false
		p.mu.Unlock()
		select {
		case source.wake <- struct{}{}:
		default:
		}
		<-source.ended
	}, nil
}

func (p *portalStills) follow(source *stillsSource, finish func(error) error) {
	defer close(source.ended)
	var spare []byte
	settling := false
	for {
		if source.parked {
			<-source.wake
			// What waits in the pipeline may be from before; a newer one follows at once, if any does.
			settling = true
			p.mu.Lock()
			source.parked = false
			p.mu.Unlock()
		}
		picture, err := source.frames.next(spare)
		if err != nil {
			err = finish(err)
			p.mu.Lock()
			source.err = err
			if p.source == source {
				p.source, p.fresh = nil, false
			}
			p.announceLocked()
			p.mu.Unlock()
			return
		}
		p.mu.Lock()
		spare = p.picture.Y
		p.picture = *picture
		source.count++
		p.fresh = !settling && p.source == source
		if settling {
			settling = false
			time.AfterFunc(portalSettle, func() {
				p.mu.Lock()
				defer p.mu.Unlock()
				if p.source == source && !source.parked {
					p.fresh = true
					p.announceLocked()
				}
			})
		}
		p.announceLocked()
		if time.Since(p.wanted) > portalStillsLinger {
			if source.stop != nil {
				source.stop()
			} else {
				source.parked, p.fresh = true, false
			}
		}
		p.mu.Unlock()
		// The pipeline holds the newest until this comes back for it.
		time.Sleep(portalStillInterval)
	}
}

// y4mReader reads 4:4:4 pictures, whose header alone tells their size.
type y4mReader struct {
	r             *bufio.Reader
	width, height int
}

func newY4MReader(r io.Reader) *y4mReader { return &y4mReader{r: bufio.NewReaderSize(r, 256<<10)} }

func (y *y4mReader) next(into []byte) (*image.YCbCr, error) {
	for {
		line, err := y.r.ReadString('\n')
		if err != nil {
			return nil, err
		}
		kind, parameters, _ := strings.Cut(strings.TrimSuffix(line, "\n"), " ")
		if kind == "FRAME" {
			break
		}
		if kind != "YUV4MPEG2" {
			return nil, fmt.Errorf("unexpected picture header %q", kind)
		}
		for _, parameter := range strings.Fields(parameters) {
			switch value := parameter[1:]; parameter[0] {
			case 'W':
				y.width, _ = strconv.Atoi(value)
			case 'H':
				y.height, _ = strconv.Atoi(value)
			}
		}
	}
	if y.width < 1 || y.height < 1 || y.width > MaxDimension || y.height > MaxDimension {
		return nil, fmt.Errorf("a %dx%d picture", y.width, y.height)
	}
	size := y.width * y.height * 3
	if cap(into) != size {
		into = make([]byte, size)
	}
	into = into[:size]
	if _, err := io.ReadFull(y.r, into); err != nil {
		return nil, err
	}
	return ycbcr444(into, y.width, y.height), nil
}

// ycbcr444 lays a picture over its bytes; the first plane keeps hold of them all.
func ycbcr444(pixels []byte, width, height int) *image.YCbCr {
	plane := width * height
	return &image.YCbCr{
		Y: pixels[:plane:len(pixels)], Cb: pixels[plane : 2*plane], Cr: pixels[2*plane : 3*plane],
		YStride: width, CStride: width, SubsampleRatio: image.YCbCrSubsampleRatio444, Rect: image.Rect(0, 0, width, height),
	}
}
