package display

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"math/rand"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

type Dialer func(ctx context.Context) (io.ReadWriteCloser, error)

const (
	handshakeTimeout = 5 * time.Second
	callTimeout      = 10 * time.Second
	startTimeout     = 10 * time.Second
	streamLinger     = 2 * time.Second
	keyframeDebounce = 250 * time.Millisecond
	keyframeRetry    = time.Second
	updateInterval   = 500 * time.Millisecond
	subscriberBuffer = 64
	liveGrace        = 2 * time.Second

	DefaultBitrate = 8_000_000
	MinBitrate     = 150_000
	MaxBitrate     = 16_000_000
	DefaultFPS     = 30
	MaxFPS         = 60
)

var reconnectDelays = []time.Duration{250 * time.Millisecond, time.Second, 2 * time.Second, 5 * time.Second}

var ErrStreamEnded = errors.New("display stream ended")

var (
	errPreempted   = errorf(CodePreempted, "a person is controlling the display; look at it again before acting")
	errHeld        = errorf(CodePreempted, "a person at the machine has taken the display over; wait until they hand it back")
	errInterrupted = errorf(CodePreempted, "a person stopped this; ask them before going on")
	errWaiting     = errorf(CodePreempted, "this display is waiting for a person to finish; wait until they hand it back")
	errCancelled   = errorf(CodePreempted, "the caller went away")
)

type InputSource int

const (
	InputScripted InputSource = iota // through the API: agents and the CLI
	InputLive                        // a person on a live session
	InputCleanup                     // releasing what a closed session held
)

type Hub struct {
	logger *slog.Logger

	mu          sync.Mutex
	dial        Dialer
	dialed      chan struct{}
	conn        *providerConn
	displays    []Info // as the provider reports them
	snapshot    []Info // with viewers, as listeners last saw it
	streams     map[string]*stream
	byID        map[uint32]*stream
	nextStream  uint32
	listeners   map[int]func([]Info)
	nextListen  int
	focus       map[string]*Focus // by display, as its provider last reported
	focusTo     map[int]func(string, *Focus)
	cursors     map[string]*ScreenCursor // by display, as its provider last reported
	cursorTo    map[int]func(string, *ScreenCursor)
	clipboards  map[string]*Clipboard // by display, as its provider last reported
	clipboardTo map[int]func(string, *Clipboard)
	liveAt      map[string]time.Time
	scripted    map[*scriptedInput]struct{}
	virtual     string                    // what the provider reports about a virtual screen it can start
	changes     map[string]*changeLog     // by display, while watched
	activity    map[string]*activityState // by display
	held        map[string]bool           // displays a person at the machine took over
	acting      map[string]chan struct{}  // one plan at a time per display
	plans       map[string]context.CancelCauseFunc
	stopped     map[string]string
	observed    map[string]observation
	handovers   map[string]*handover
	handedOver  map[string]finishedHandover
	store       *Store
	recordings  map[string]*recording
	autoRecord  map[string]*Recorder
	pointerTo   map[int]func(string, AgentPointer)
	pointerSeq  uint64
}

type scriptedInput struct {
	display string
	cancel  context.CancelCauseFunc
}

func NewHub(dial Dialer, logger *slog.Logger) *Hub {
	return &Hub{
		dial:        dial,
		dialed:      make(chan struct{}),
		logger:      logger.With(slog.String("component", "display")),
		streams:     map[string]*stream{},
		byID:        map[uint32]*stream{},
		listeners:   map[int]func([]Info){},
		focus:       map[string]*Focus{},
		focusTo:     map[int]func(string, *Focus){},
		cursors:     map[string]*ScreenCursor{},
		cursorTo:    map[int]func(string, *ScreenCursor){},
		clipboards:  map[string]*Clipboard{},
		clipboardTo: map[int]func(string, *Clipboard){},
		liveAt:      map[string]time.Time{},
		scripted:    map[*scriptedInput]struct{}{},
		changes:     map[string]*changeLog{},
		activity:    map[string]*activityState{},
		held:        map[string]bool{},
		acting:      map[string]chan struct{}{},
		plans:       map[string]context.CancelCauseFunc{},
		stopped:     map[string]string{},
		observed:    map[string]observation{},
		handovers:   map[string]*handover{},
		handedOver:  map[string]finishedHandover{},
		recordings:  map[string]*recording{},
		autoRecord:  map[string]*Recorder{},
		pointerTo:   map[int]func(string, AgentPointer){},
	}
}

func (h *Hub) SetStore(store *Store) {
	if store != nil {
		store.recover()
	}
	h.mu.Lock()
	h.store = store
	h.publishUnlock()
}

func (h *Hub) Run(ctx context.Context) {
	for ctx.Err() == nil {
		h.mu.Lock()
		dial, dialed := h.dial, h.dialed
		h.mu.Unlock()
		runCtx, cancel := context.WithCancel(ctx)
		go func() {
			select {
			case <-dialed:
			case <-runCtx.Done():
			}
			cancel()
		}()
		if dial != nil {
			h.keepConnected(runCtx, dial)
		}
		<-runCtx.Done()
		cancel()
	}
}

func (h *Hub) SetDialer(dial Dialer) {
	h.mu.Lock()
	h.dial = dial
	close(h.dialed)
	h.dialed = make(chan struct{})
	h.mu.Unlock()
}

func (h *Hub) keepConnected(ctx context.Context, dial Dialer) {
	attempt := 0
	for ctx.Err() == nil {
		started := time.Now()
		err := h.connect(ctx, dial)
		if ctx.Err() != nil {
			return
		}
		if time.Since(started) > time.Minute {
			attempt = 0
		}
		if err != nil && attempt == 0 {
			h.logger.Debug("display provider unavailable", slog.String("error", err.Error()))
		}
		delay := reconnectDelays[min(attempt, len(reconnectDelays)-1)]
		delay = delay/2 + time.Duration(rand.Int63n(int64(delay/2)+1))
		attempt++
		select {
		case <-ctx.Done():
			return
		case <-time.After(delay):
		}
	}
}

func (h *Hub) Displays() []Info {
	h.mu.Lock()
	defer h.mu.Unlock()
	return append([]Info{}, h.snapshot...)
}

func (h *Hub) Display(id string) (Info, bool) {
	h.mu.Lock()
	defer h.mu.Unlock()
	for _, info := range h.snapshot {
		if info.ID == id {
			return info, true
		}
	}
	return Info{}, false
}

func (h *Hub) displayLocked(id string) (Info, bool) {
	for _, info := range h.displays {
		if info.ID == id {
			return info, true
		}
	}
	return Info{}, false
}

// OnChange registers fn for every display snapshot change. It runs on the
// provider's read loop, so it must not block.
func (h *Hub) OnChange(fn func([]Info)) (cancel func()) {
	h.mu.Lock()
	defer h.mu.Unlock()
	id := h.nextListen
	h.nextListen++
	h.listeners[id] = fn
	return func() {
		h.mu.Lock()
		delete(h.listeners, id)
		h.mu.Unlock()
	}
}

func (h *Hub) Focus(id string) *Focus {
	h.mu.Lock()
	defer h.mu.Unlock()
	return h.focus[id]
}

func (h *Hub) OnFocus(fn func(display string, focus *Focus)) (cancel func()) {
	h.mu.Lock()
	defer h.mu.Unlock()
	id := h.nextListen
	h.nextListen++
	h.focusTo[id] = fn
	return func() {
		h.mu.Lock()
		delete(h.focusTo, id)
		h.mu.Unlock()
	}
}

func (h *Hub) setFocus(display string, focus *Focus) {
	h.mu.Lock()
	_, known := h.displayLocked(display)
	if focus != nil && !known || h.focus[display].equal(focus) {
		h.mu.Unlock()
		return
	}
	if focus == nil {
		delete(h.focus, display)
	} else {
		h.focus[display] = focus
	}
	listeners := make([]func(string, *Focus), 0, len(h.focusTo))
	for _, fn := range h.focusTo {
		listeners = append(listeners, fn)
	}
	h.mu.Unlock()
	for _, fn := range listeners {
		fn(display, focus)
	}
}

func (h *Hub) RemoteCursor(id string) *ScreenCursor {
	h.mu.Lock()
	defer h.mu.Unlock()
	if cursor := h.cursors[id]; cursor != nil {
		copy := *cursor
		return &copy
	}
	return nil
}

func (h *Hub) OnCursor(fn func(display string, cursor *ScreenCursor)) (cancel func()) {
	h.mu.Lock()
	defer h.mu.Unlock()
	id := h.nextListen
	h.nextListen++
	h.cursorTo[id] = fn
	return func() {
		h.mu.Lock()
		delete(h.cursorTo, id)
		h.mu.Unlock()
	}
}

func (h *Hub) setCursor(display string, cursor *ScreenCursor) {
	h.mu.Lock()
	info, known := h.displayLocked(display)
	if cursor != nil && (!known || !info.Pointer) || cursor == nil && h.cursors[display] == nil {
		h.mu.Unlock()
		return
	}
	if cursor == nil {
		delete(h.cursors, display)
	} else {
		clean := cursor.clean()
		if was := h.cursors[display]; was != nil && was.equal(clean) {
			h.mu.Unlock()
			return
		}
		h.cursors[display] = &clean
		cursor = &clean
	}
	listeners := make([]func(string, *ScreenCursor), 0, len(h.cursorTo))
	for _, fn := range h.cursorTo {
		listeners = append(listeners, fn)
	}
	h.mu.Unlock()
	for _, fn := range listeners {
		fn(display, cursor)
	}
}

func (h *Hub) Clipboard(id string) *Clipboard {
	h.mu.Lock()
	defer h.mu.Unlock()
	if board := h.clipboards[id]; board != nil && board.Text != "" {
		copy := *board
		return &copy
	}
	return nil
}

func (h *Hub) OnClipboard(fn func(display string, clipboard *Clipboard)) (cancel func()) {
	h.mu.Lock()
	defer h.mu.Unlock()
	id := h.nextListen
	h.nextListen++
	h.clipboardTo[id] = fn
	return func() {
		h.mu.Lock()
		delete(h.clipboardTo, id)
		h.mu.Unlock()
	}
}

func (h *Hub) setClipboard(display string, clipboard *Clipboard) {
	h.mu.Lock()
	if _, known := h.displayLocked(display); !known {
		h.mu.Unlock()
		return
	}
	if clipboard != nil {
		clean := clipboard.clean()
		if clean.Text == "" {
			clipboard = nil
		} else {
			clipboard = &clean
		}
	}
	was := h.clipboards[display]
	switch {
	case clipboard == nil && was == nil:
		h.mu.Unlock()
		return
	case clipboard == nil:
		delete(h.clipboards, display)
	case was != nil && was.Text == clipboard.Text:
		h.mu.Unlock()
		return
	default:
		h.clipboards[display] = clipboard
	}
	listeners := make([]func(string, *Clipboard), 0, len(h.clipboardTo))
	for _, fn := range h.clipboardTo {
		listeners = append(listeners, fn)
	}
	h.mu.Unlock()
	for _, fn := range listeners {
		fn(display, clipboard)
	}
}

// SetClipboard puts text on the machine's clipboard for a viewer that controls it.
func (h *Hub) SetClipboard(ctx context.Context, display, text string) error {
	info, ok := h.Display(display)
	if !ok {
		return errorf(CodeNotFound, "unknown display")
	}
	if !info.Clipboard {
		return errorf(CodeUnsupported, "this display does not share its clipboard")
	}
	conn, err := h.currentConn()
	if err != nil {
		return err
	}
	board := Clipboard{Text: text}.clean()
	if err := conn.call(ctx, "clipboard.set", map[string]any{"display": display, "text": board.Text}, nil, callTimeout); err != nil {
		return err
	}
	h.setClipboard(display, &board)
	return nil
}

func (h *Hub) setDisplays(displays []Info, virtual string) {
	h.mu.Lock()
	h.displays = displays
	h.virtual = virtual
	for id := range h.held {
		if _, ok := h.displayLocked(id); !ok {
			delete(h.held, id)
		}
	}
	for id, current := range h.handovers {
		if _, ok := h.displayLocked(id); !ok {
			h.finishHandoverLocked(id, current, handoverGone)
		}
	}
	var gone []string
	for id := range h.focus {
		if _, ok := h.displayLocked(id); !ok {
			gone = append(gone, id)
		}
	}
	h.publishUnlock()
	for _, id := range gone {
		h.setFocus(id, nil)
	}
}

// publishUnlock tells listeners about a changed snapshot and unlocks h.mu.
func (h *Hub) publishUnlock() {
	snapshot := make([]Info, 0, len(h.displays))
	for _, info := range h.displays {
		if current := h.streams[info.ID]; current != nil {
			info.Viewers = current.viewersLocked()
		}
		if current := h.activity[info.ID]; current != nil {
			activity := current.activity
			info.Activity = &activity
		}
		info.Held = h.held[info.ID]
		if current := h.handovers[info.ID]; current != nil {
			handover := current.info
			info.Handover = &handover
		}
		info.Record = h.store != nil && info.Stream
		info.Recording = h.recordingLocked(info.ID)
		snapshot = append(snapshot, info)
	}
	if slices.EqualFunc(h.snapshot, snapshot, Info.equal) {
		h.mu.Unlock()
		return
	}
	var told []recordingParams
	for _, info := range snapshot {
		was := slices.IndexFunc(h.snapshot, func(old Info) bool { return old.ID == info.ID })
		if was < 0 && info.Recording != nil || was >= 0 && !h.snapshot[was].Recording.equal(info.Recording) {
			told = append(told, recordingParams{Display: info.ID, Recording: info.Recording})
		}
	}
	if conn := h.conn; conn != nil && len(told) > 0 {
		defer func() {
			for _, params := range told {
				_ = conn.notify("recording", params)
			}
		}()
	}
	h.snapshot = snapshot
	listeners := make([]func([]Info), 0, len(h.listeners))
	for _, fn := range h.listeners {
		listeners = append(listeners, fn)
	}
	h.mu.Unlock()
	for _, fn := range listeners {
		fn(slices.Clone(snapshot))
	}
}

func (h *Hub) connect(ctx context.Context, dial Dialer) error {
	raw, err := dial(ctx)
	if err != nil {
		return err
	}
	conn := &providerConn{wire: newWireConn(raw), closer: raw, pending: map[uint64]chan wireMessage{}, done: make(chan struct{})}
	defer conn.close()
	stop := context.AfterFunc(ctx, conn.close)
	defer stop()

	hello, err := conn.handshake()
	if err != nil {
		return err
	}
	h.logger.Info("display provider connected", slog.String("provider", hello.Name), slog.Int("version", hello.Version))
	h.mu.Lock()
	h.conn = conn
	h.mu.Unlock()
	h.resume(conn)
	defer h.disconnected(conn)

	for {
		message, media, err := conn.wire.read()
		if err != nil {
			if !errors.Is(err, io.EOF) && ctx.Err() == nil {
				h.logger.Warn("display provider connection lost", slog.String("error", err.Error()))
			}
			return err
		}
		switch {
		case media != nil:
			h.deliver(media.stream, media.sample)
		case message != nil:
			h.handleMessage(conn, *message)
		}
	}
}

func (h *Hub) handleMessage(conn *providerConn, message wireMessage) {
	switch message.Type {
	case "displays":
		if message.Displays == nil {
			return
		}
		valid := make([]Info, 0, len(*message.Displays))
		for _, info := range *message.Displays {
			if info.valid() && len(valid) < MaxDisplays {
				valid = append(valid, info.known())
			}
		}
		h.setDisplays(valid, message.Virtual)
	case "focus":
		h.setFocus(message.Display, message.Focus.clean())
	case "cursor":
		h.setCursor(message.Display, message.Cursor)
	case "clipboard":
		h.setClipboard(message.Display, message.Clipboard)
	case "changed":
		h.changed(message.Display)
	case "hold":
		h.hold(message.Display, message.Held)
	case "interrupt":
		h.Stop(message.Display)
	case "record":
		// A person at the machine said no: recording agents' plans stops too.
		if !message.Record {
			h.StopRecording(message.Display, true)
			h.StopRecording(message.Display, false)
		}
	case "reply":
		conn.resolve(message)
	case "ended":
		var reason error = ErrStreamEnded
		if message.Error != nil {
			reason = fmt.Errorf("%w: %s", ErrStreamEnded, message.Error.Message)
		}
		h.endStream(message.Stream, reason)
	}
}

func (h *Hub) disconnected(conn *providerConn) {
	h.mu.Lock()
	if h.conn != conn {
		h.mu.Unlock()
		return
	}
	h.conn = nil
	for _, display := range h.displays {
		delete(h.cursors, display.ID)
		delete(h.clipboards, display.ID)
	}
	ids := make([]uint32, 0, len(h.byID))
	for id := range h.byID {
		ids = append(ids, id)
	}
	h.mu.Unlock()
	for _, id := range ids {
		h.endStream(id, fmt.Errorf("%w: provider disconnected", ErrStreamEnded))
	}
	h.setDisplays(nil, "")
}

func (h *Hub) currentConn() (*providerConn, error) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.conn == nil {
		return nil, errorf(CodeUnavailable, "no display provider is connected")
	}
	return h.conn, nil
}

func (h *Hub) Capture(ctx context.Context, params CaptureParams) (CaptureResult, error) {
	result, err := h.capture(ctx, params)
	if err == nil {
		h.forget(params.Display)
	}
	return result, err
}

func (h *Hub) capture(ctx context.Context, params CaptureParams) (CaptureResult, error) {
	if err := params.normalize(); err != nil {
		return CaptureResult{}, err
	}
	if err := h.requireAbility(params.Display, func(info Info) bool { return info.Capture }, "capture"); err != nil {
		return CaptureResult{}, err
	}
	if params.Window != "" {
		info, _ := h.Display(params.Display)
		window, err := h.window(ctx, info, params.Window)
		if err != nil {
			return CaptureResult{}, err
		}
		params.Window, params.Region = "", window.region()
	}
	conn, err := h.currentConn()
	if err != nil {
		return CaptureResult{}, err
	}
	var result CaptureResult
	if err := conn.call(ctx, "capture", params, &result, callTimeout); err != nil {
		return CaptureResult{}, err
	}
	if result.Data == "" || (result.MimeType != "image/jpeg" && result.MimeType != "image/png") {
		return CaptureResult{}, errorf(CodeFailed, "provider returned no image")
	}
	return result, nil
}

func (h *Hub) Tree(ctx context.Context, params TreeParams) (Tree, error) {
	if err := params.normalize(); err != nil {
		return Tree{}, err
	}
	if err := h.requireAbility(params.Display, func(info Info) bool { return info.Tree }, "tree"); err != nil {
		return Tree{}, err
	}
	var window *Window
	if params.Window != "" {
		info, _ := h.Display(params.Display)
		found, err := h.window(ctx, info, params.Window)
		if err != nil {
			return Tree{}, err
		}
		window = &found
	}
	conn, err := h.currentConn()
	if err != nil {
		return Tree{}, err
	}
	limit, read := params.MaxElements, params.MaxElements
	if params.Compact || window != nil {
		read = MaxTreeElements
	}
	var tree Tree
	if err := conn.call(ctx, "tree", TreeParams{Display: params.Display, MaxElements: read}, &tree, callTimeout); err != nil {
		return Tree{}, err
	}
	tree = tree.sanitize(read)
	if window != nil {
		tree = window.tree(tree)
	}
	if params.Compact {
		return tree.compact(limit), nil
	}
	if len(tree.Elements) > limit {
		tree.Elements, tree.Truncated = tree.Elements[:limit], true
	}
	return tree, nil
}

func (h *Hub) Input(ctx context.Context, batch InputBatch, source InputSource) error {
	if err := batch.Validate(); err != nil {
		return err
	}
	if err := h.requireAbility(batch.Display, func(info Info) bool { return info.Input }, "input"); err != nil {
		return err
	}
	switch source {
	case InputLive:
		h.mu.Lock()
		h.liveAt[batch.Display] = time.Now()
		h.mu.Unlock()
		h.interrupt(batch.Display, errPreempted)
	case InputScripted:
		var release func()
		var err error
		if ctx, release, err = h.script(ctx, batch.Display, nil); err != nil {
			return err
		}
		defer release()
	}
	return h.send(ctx, batch)
}

func (h *Hub) send(ctx context.Context, batch InputBatch) error {
	conn, err := h.currentConn()
	if err != nil {
		return err
	}
	timeout := callTimeout
	for _, event := range batch.Events {
		if event.T != nil {
			timeout = max(timeout, callTimeout+time.Duration(*event.T)*time.Millisecond)
		}
	}
	batch.StartBy = time.Now().Add(callTimeout).UnixMilli()
	return conn.call(ctx, "input", batch, nil, timeout)
}

func (h *Hub) script(ctx context.Context, display string, actor *Actor) (context.Context, func(), error) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.held[display] {
		return ctx, nil, errHeld
	}
	if h.handovers[display] != nil {
		return ctx, nil, errWaiting
	}
	if actor != nil && actor.TurnID != "" && h.stopped[display] == actor.TurnID {
		return ctx, nil, errInterrupted
	}
	if time.Since(h.liveAt[display]) < liveGrace {
		return ctx, nil, errPreempted
	}
	ctx, cancel := context.WithCancelCause(ctx)
	input := &scriptedInput{display: display, cancel: cancel}
	h.scripted[input] = struct{}{}
	return ctx, func() {
		h.mu.Lock()
		delete(h.scripted, input)
		h.mu.Unlock()
		cancel(nil)
	}, nil
}

func (h *Hub) interrupt(display string, cause *Error) {
	h.mu.Lock()
	defer h.mu.Unlock()
	for input := range h.scripted {
		if input.display == display {
			input.cancel(cause)
		}
	}
}

func (h *Hub) Stop(display string) Activity {
	h.mu.Lock()
	var stopped Activity
	if current := h.activity[display]; current != nil {
		stopped = current.activity
		if current.linger != nil {
			current.linger.Stop()
		}
		delete(h.activity, display)
	}
	if current := h.handovers[display]; current != nil {
		if stopped.TurnID == "" {
			stopped.SessionID, stopped.TurnID = current.info.SessionID, current.info.TurnID
		}
		h.finishHandoverLocked(display, current, handoverStopped)
	}
	if stopped.TurnID != "" {
		h.stopped[display] = stopped.TurnID
	}
	h.liveAt[display] = time.Now()
	conn := h.conn
	h.publishUnlock()
	h.interrupt(display, errInterrupted)
	if conn != nil {
		_ = conn.notify("activity", activityParams{Display: display})
		_ = conn.notify("handover", handoverParams{Display: display})
	}
	return stopped
}

func (h *Hub) hold(display string, held bool) {
	h.mu.Lock()
	if _, known := h.displayLocked(display); !known || h.held[display] == held {
		h.mu.Unlock()
		return
	}
	if held {
		h.held[display] = true
	} else {
		delete(h.held, display)
		if current := h.handovers[display]; current != nil {
			h.finishHandoverLocked(display, current, handoverReturned)
		}
	}
	conn := h.conn
	h.publishUnlock()
	if !held && conn != nil {
		_ = conn.notify("handover", handoverParams{Display: display})
	}
	if held {
		h.interrupt(display, errHeld)
	}
}

func (h *Hub) requireAbility(id string, has func(Info) bool, ability string) error {
	info, ok := h.Display(id)
	if !ok {
		return errorf(CodeNotFound, "display %q not found", id)
	}
	if !has(info) {
		return errorf(CodeUnavailable, "%s is not available on display %q", ability, id)
	}
	return nil
}

type stream struct {
	id      uint32
	display string
	conn    *providerConn
	subs    map[*Subscriber]struct{}
	params  parameterSets
	ready   chan struct{}
	err     error

	bitrate      int
	picture      picture
	quality      Quality
	loweredAt    time.Time // when the picture last got worse
	updateSentAt time.Time
	updateTimer  *time.Timer
	keyAskedAt   time.Time
	lingerTimer  *time.Timer
}

type Subscriber struct {
	hub       *Hub
	stream    *stream
	viewer    Viewer
	samples   chan Sample
	done      chan struct{}
	err       error
	needKey   bool
	bitrate   int
	fps       int
	quality   Quality
	chosenAt  time.Time
	closed    atomic.Bool
	passive   bool
	keyWanted time.Time
}

func (s *stream) viewersLocked() []Viewer {
	var viewers []Viewer
	for sub := range s.subs {
		if sub.viewer.UserID == "" {
			continue
		}
		if i := slices.IndexFunc(viewers, func(v Viewer) bool { return v.UserID == sub.viewer.UserID }); i >= 0 {
			viewers[i].Control = viewers[i].Control || sub.viewer.Control
		} else {
			viewers = append(viewers, sub.viewer)
		}
	}
	slices.SortFunc(viewers, func(a, b Viewer) int { return strings.Compare(a.UserID, b.UserID) })
	return viewers
}

func (s *Subscriber) Samples() <-chan Sample { return s.samples }

func (s *Subscriber) Done() <-chan struct{} { return s.done }

func (s *Subscriber) Err() error {
	select {
	case <-s.done:
		return s.err
	default:
		return nil
	}
}

func (s *Subscriber) Display() string { return s.stream.display }

func (h *Hub) Subscribe(ctx context.Context, display string, viewer Viewer) (*Subscriber, error) {
	return h.subscribe(ctx, display, viewer, false)
}

func (h *Hub) subscribe(ctx context.Context, display string, viewer Viewer, passive bool) (*Subscriber, error) {
	h.mu.Lock()
	info, ok := h.displayLocked(display)
	switch {
	case h.conn == nil:
		h.mu.Unlock()
		return nil, errorf(CodeUnavailable, "no display provider is connected")
	case !ok:
		h.mu.Unlock()
		return nil, errorf(CodeNotFound, "display %q not found", display)
	case !info.Stream:
		h.mu.Unlock()
		return nil, errorf(CodeUnavailable, "streaming is not available on display %q", display)
	}
	current := h.streams[display]
	if current == nil {
		h.nextStream++
		current = &stream{id: h.nextStream, display: display, conn: h.conn, subs: map[*Subscriber]struct{}{}, ready: make(chan struct{}), bitrate: DefaultBitrate, picture: picture{DefaultMaxSize, DefaultFPS}, updateSentAt: time.Now()}
		if passive {
			current.bitrate, current.picture = recordBitrate, recordPicture
		}
		h.streams[display] = current
		h.byID[current.id] = current
		go h.start(current, StreamStart{
			Stream: current.id, Display: display, Codec: "h264", Bitrate: current.bitrate, FPS: current.picture.fps, MaxSize: current.picture.edge,
		})
	}
	if current.lingerTimer != nil {
		current.lingerTimer.Stop()
		current.lingerTimer = nil
	}
	buffer := subscriberBuffer
	if passive {
		buffer = recordBuffer
	}
	sub := &Subscriber{hub: h, stream: current, viewer: viewer, samples: make(chan Sample, buffer), done: make(chan struct{}), needKey: true, passive: passive}
	current.subs[sub] = struct{}{}
	h.scheduleUpdateLocked(current)
	h.publishUnlock()

	select {
	case <-current.ready:
	case <-ctx.Done():
		sub.Close()
		return nil, ctx.Err()
	}
	if current.err != nil {
		sub.Close()
		return nil, current.err
	}
	h.requestKeyframe(current, false)
	return sub, nil
}

func (h *Hub) start(current *stream, params StreamStart) {
	ctx, cancel := context.WithTimeout(context.Background(), startTimeout)
	defer cancel()
	err := current.conn.call(ctx, "stream.start", params, nil, startTimeout)
	if err != nil {
		h.logger.Warn("display stream failed to start", slog.String("display", current.display), slog.String("error", err.Error()))
		current.err = err
		close(current.ready)
		h.endStream(current.id, err)
		return
	}
	h.logger.Info("display stream started", slog.String("display", current.display), slog.Uint64("stream", uint64(current.id)))
	close(current.ready)
}

func (s *Subscriber) Close() {
	if s.closed.Swap(true) {
		return
	}
	h := s.hub
	h.mu.Lock()
	current := s.stream
	if _, ok := current.subs[s]; !ok {
		h.mu.Unlock()
		return
	}
	delete(current.subs, s)
	s.finish(nil)
	defer h.publishUnlock()
	if len(current.subs) > 0 {
		h.scheduleUpdateLocked(current)
		return
	}
	current.lingerTimer = time.AfterFunc(streamLinger, func() {
		h.mu.Lock()
		if len(current.subs) > 0 || h.byID[current.id] != current {
			h.mu.Unlock()
			return
		}
		h.removeStreamLocked(current)
		h.mu.Unlock()
		_ = current.conn.notify("stream.stop", StreamControl{Stream: current.id})
		h.logger.Info("display stream stopped", slog.String("display", current.display), slog.Uint64("stream", uint64(current.id)))
	})
}

func (s *Subscriber) finish(err error) {
	select {
	case <-s.done:
	default:
		s.err = err
		close(s.done)
	}
}

func (s *Subscriber) SetBitrate(bps int) {
	s.set(func() bool {
		changed := s.bitrate != bps
		s.bitrate = bps
		return changed
	})
}

func (s *Subscriber) SetFPS(fps int) {
	s.set(func() bool {
		changed := s.fps != fps
		s.fps = fps
		return changed
	})
}

// SetQuality chooses for everyone who watches, until someone chooses anew.
func (s *Subscriber) SetQuality(quality Quality, chosenAt time.Time) {
	s.set(func() bool {
		s.quality, s.chosenAt = quality, chosenAt
		return true
	})
}

func (s *Subscriber) set(apply func() bool) {
	h := s.hub
	h.mu.Lock()
	defer h.mu.Unlock()
	if _, ok := s.stream.subs[s]; ok && apply() {
		h.scheduleUpdateLocked(s.stream)
	}
}

func (s *Subscriber) RequestKeyframe() {
	s.hub.requestKeyframe(s.stream, false)
}

func (s *Subscriber) Resync() {
	h := s.hub
	h.mu.Lock()
	if _, ok := s.stream.subs[s]; !ok {
		h.mu.Unlock()
		return
	}
	s.needKey = true
	for drained := false; !drained; {
		select {
		case <-s.samples:
		default:
			drained = true
		}
	}
	h.mu.Unlock()
	h.requestKeyframe(s.stream, true)
}

type streamTargets struct {
	bitrate int
	picture picture
	quality Quality
}

func (h *Hub) targetsLocked(current *stream) streamTargets {
	watched := false
	for sub := range current.subs {
		watched = watched || !sub.passive
	}
	if !watched {
		return streamTargets{bitrate: recordBitrate, picture: recordPicture}
	}
	var bitrate, fps int
	quality, chosenAt := QualityAuto, time.Time{}
	for sub := range current.subs {
		if sub.passive {
			continue
		}
		if sub.bitrate > 0 && (bitrate == 0 || sub.bitrate < bitrate) {
			bitrate = sub.bitrate
		}
		wanted := sub.fps
		if wanted <= 0 {
			wanted = DefaultFPS
		}
		if fps == 0 || wanted < fps {
			fps = wanted
		}
		if sub.chosenAt.After(chosenAt) {
			quality, chosenAt = sub.quality, sub.chosenAt
		}
	}
	if bitrate == 0 {
		bitrate = current.bitrate
	}
	targets := streamTargets{bitrate: max(MinBitrate, min(MaxBitrate, bitrate)), quality: quality}
	fps = max(1, min(MaxFPS, fps))
	switch info, _ := h.displayLocked(current.display); {
	case !info.Quality:
		targets.picture = picture{DefaultMaxSize, fps}
	case quality != current.quality:
		targets.picture = quality.fit(targets.bitrate, fps, info.Width, info.Height)
	default:
		targets.picture = quality.next(current.picture, targets.bitrate, fps, info.Width, info.Height)
		if targets.picture.better(current.picture) && time.Since(current.loweredAt) < pictureHold {
			targets.picture = current.picture
		}
	}
	return targets
}

func (current *stream) holds(targets streamTargets) bool {
	return targets == streamTargets{current.bitrate, current.picture, current.quality}
}

func (h *Hub) scheduleUpdateLocked(current *stream) {
	if len(current.subs) == 0 || current.updateTimer != nil {
		return
	}
	if current.holds(h.targetsLocked(current)) {
		return
	}
	wait := updateInterval - time.Since(current.updateSentAt)
	current.updateTimer = time.AfterFunc(max(0, wait), func() {
		h.mu.Lock()
		current.updateTimer = nil
		if h.byID[current.id] != current || len(current.subs) == 0 {
			h.mu.Unlock()
			return
		}
		targets := h.targetsLocked(current)
		if current.holds(targets) {
			h.mu.Unlock()
			return
		}
		update := StreamControl{Stream: current.id, Bitrate: targets.bitrate}
		if targets.picture.fps != current.picture.fps {
			update.FPS = targets.picture.fps
		}
		if targets.picture.edge != current.picture.edge {
			update.MaxSize = targets.picture.edge
		}
		if current.picture.better(targets.picture) {
			current.loweredAt = time.Now()
			time.AfterFunc(pictureHold, func() {
				h.mu.Lock()
				defer h.mu.Unlock()
				h.scheduleUpdateLocked(current)
			})
		}
		prevPicture, prevQuality, prevBitrate := current.picture, current.quality, current.bitrate
		current.bitrate, current.picture, current.quality, current.updateSentAt = targets.bitrate, targets.picture, targets.quality, time.Now()
		h.mu.Unlock()
		if targets.picture != prevPicture || targets.quality != prevQuality || targets.bitrate < prevBitrate*2/3 || targets.bitrate > prevBitrate*4/3 {
			h.logger.Info("display stream target",
				slog.String("display", current.display), slog.Uint64("stream", uint64(current.id)),
				slog.String("quality", string(targets.quality)), slog.Int("bitrate", targets.bitrate),
				slog.Int("fps", targets.picture.fps), slog.Int("maxSize", targets.picture.edge),
			)
		}
		_ = current.conn.notify("stream.update", update)
	})
}

func (h *Hub) requestKeyframe(current *stream, force bool) {
	h.mu.Lock()
	if h.byID[current.id] != current || (!force && time.Since(current.keyAskedAt) < keyframeDebounce) {
		h.mu.Unlock()
		return
	}
	current.keyAskedAt = time.Now()
	h.mu.Unlock()
	_ = current.conn.notify("stream.keyframe", StreamControl{Stream: current.id})
}

func (h *Hub) deliver(id uint32, sample Sample) {
	h.mu.Lock()
	current := h.byID[id]
	if current == nil {
		h.mu.Unlock()
		return
	}
	idr := current.params.observe(sample.Data)
	if onlyParameterSets(sample.Data) {
		h.mu.Unlock()
		return
	}
	sample.Key = sample.Key || idr
	if sample.Key {
		sample.Data = current.params.complete(sample.Data)
	}
	starved, waiting := false, false
	for sub := range current.subs {
		if sub.needKey && !sample.Key {
			waiting = waiting || !sub.passive || time.Since(sub.keyWanted) >= passiveKeyPatience
			continue
		}
		select {
		case sub.samples <- sample:
			sub.needKey = false
		default:
			if !sub.needKey {
				sub.keyWanted = time.Now()
			}
			sub.needKey = true
			starved = starved || !sub.passive
		}
	}
	// A requested key frame may have been dropped; keep asking while anyone waits.
	ask := starved || (waiting && time.Since(current.keyAskedAt) >= keyframeRetry)
	h.mu.Unlock()
	if ask {
		// Off the read loop: a provider that stops reading must not stall it.
		go h.requestKeyframe(current, false)
	}
}

func (h *Hub) endStream(id uint32, reason error) {
	h.mu.Lock()
	current := h.byID[id]
	if current == nil {
		h.mu.Unlock()
		return
	}
	h.removeStreamLocked(current)
	for sub := range current.subs {
		sub.finish(reason)
	}
	current.subs = map[*Subscriber]struct{}{}
	h.publishUnlock()
	h.logger.Info("display stream ended", slog.String("display", current.display), slog.String("reason", reason.Error()))
}

func (h *Hub) removeStreamLocked(current *stream) {
	delete(h.byID, current.id)
	if h.streams[current.display] == current {
		delete(h.streams, current.display)
	}
	if current.lingerTimer != nil {
		current.lingerTimer.Stop()
	}
	if current.updateTimer != nil {
		current.updateTimer.Stop()
	}
}

type providerConn struct {
	wire      *wireConn
	closer    io.Closer
	nextID    atomic.Uint64
	mu        sync.Mutex
	pending   map[uint64]chan wireMessage
	done      chan struct{}
	closeOnce sync.Once
}

func (p *providerConn) close() {
	p.closeOnce.Do(func() {
		close(p.done)
		_ = p.closer.Close()
	})
}

func (p *providerConn) handshake() (*wireMessage, error) {
	type result struct {
		message *wireMessage
		err     error
	}
	got := make(chan result, 1)
	go func() {
		message, _, err := p.wire.read()
		got <- result{message, err}
	}()
	select {
	case r := <-got:
		if r.err != nil {
			return nil, r.err
		}
		if r.message == nil || r.message.Type != "hello" {
			return nil, errors.New("display provider did not say hello")
		}
		if r.message.Version != WireVersion {
			return nil, fmt.Errorf("display provider speaks version %d, want %d", r.message.Version, WireVersion)
		}
		return r.message, nil
	case <-time.After(handshakeTimeout):
		return nil, errors.New("display provider handshake timed out")
	}
}

func (p *providerConn) notify(method string, params any) error {
	raw, err := json.Marshal(params)
	if err != nil {
		return err
	}
	return p.wire.writeJSON(wireMessage{Type: "call", Method: method, Params: raw})
}

func (p *providerConn) call(ctx context.Context, method string, params any, result any, timeout time.Duration) error {
	raw, err := json.Marshal(params)
	if err != nil {
		return err
	}
	id := p.nextID.Add(1)
	reply := make(chan wireMessage, 1)
	p.mu.Lock()
	p.pending[id] = reply
	p.mu.Unlock()
	defer func() {
		p.mu.Lock()
		delete(p.pending, id)
		p.mu.Unlock()
	}()
	if err := p.wire.writeJSON(wireMessage{Type: "call", ID: id, Method: method, Params: raw}); err != nil {
		p.close()
		return errorf(CodeUnavailable, "display provider unreachable: %v", err)
	}
	timer := time.NewTimer(timeout)
	defer timer.Stop()
	select {
	case message := <-reply:
		if message.Error != nil {
			return message.Error
		}
		if result != nil && len(message.Result) > 0 {
			if err := json.Unmarshal(message.Result, result); err != nil {
				return errorf(CodeFailed, "invalid %s result: %v", method, err)
			}
		}
		return nil
	case <-p.done:
		return errorf(CodeUnavailable, "display provider disconnected")
	case <-timer.C:
		_ = p.notify("cancel", wireCancel{ID: id})
		return errorf(CodeTimeout, "%s timed out", method)
	case <-ctx.Done():
		_ = p.notify("cancel", wireCancel{ID: id})
		var displayErr *Error
		if errors.As(context.Cause(ctx), &displayErr) {
			return displayErr
		}
		return ctx.Err()
	}
}

func (p *providerConn) resolve(message wireMessage) {
	p.mu.Lock()
	reply := p.pending[message.ID]
	p.mu.Unlock()
	if reply != nil {
		select {
		case reply <- message:
		default:
		}
	}
}
