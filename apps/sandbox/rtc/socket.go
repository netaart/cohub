package rtc

import (
	"context"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"hash/maphash"
	"sync"
	"time"

	"github.com/coder/websocket"

	"github.com/cohub/apps/sandbox/display"
)

const (
	stillInterval = 100 * time.Millisecond
	// An unchanged screen is looked at ever less often, up to this.
	idleStillInterval  = time.Second
	stillRetryInterval = time.Second
	socketOpenTimeout  = 10 * time.Second
)

// Socket is a connection to a viewer that needs no path of its own to it.
type Socket interface {
	ReadMessage(ctx context.Context) (websocket.MessageType, []byte, error)
	WriteMessage(ctx context.Context, kind websocket.MessageType, data []byte) error
}

type SocketParams struct {
	Display string
	UserID  string
	Control bool
	// Opened runs once a WebRTC session the viewer asked for is open; the
	// session outlives the socket.
	Opened func()
}

type socketMessage struct {
	Type       string      `json:"type"`
	ID         *int64      `json:"id"`
	Size       int         `json:"size"`
	Session    string      `json:"session"`
	SDP        string      `json:"sdp"`
	ICEServers []ICEServer `json:"iceServers"`
}

// socketViewer watches over a Socket: stills until WebRTC carries the picture,
// and again whenever it does not. The WebRTC session is agreed over it too.
type socketViewer struct {
	manager *Manager
	socket  Socket
	params  SocketParams
	ctx     context.Context
	input   *inputLane
	writeMu sync.Mutex
	events  chan controlMessage // from the desktop, whose read loop must not wait for the socket
	wake    chan struct{}       // the still loop has something to look at again

	mu      sync.Mutex
	flow    *stillFlow
	paused  bool
	touched bool // input came since the last still
	fresh   bool // the next still goes even when nothing changed
	edge    int  // no still is larger than the viewer shows it
	session string
}

// ServeSocket shows a display to one viewer until ctx or the socket ends.
func (m *Manager) ServeSocket(ctx context.Context, socket Socket, params SocketParams) error {
	m.mu.Lock()
	if m.sockets >= MaxSessions {
		m.mu.Unlock()
		return ErrBusy
	}
	m.sockets++
	m.mu.Unlock()
	defer func() {
		m.mu.Lock()
		m.sockets--
		m.mu.Unlock()
	}()
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	v := &socketViewer{manager: m, socket: socket, params: params, ctx: ctx, wake: make(chan struct{}, 1), events: make(chan controlMessage, 64), flow: newStillFlow()}
	info, _ := m.hub.Display(params.Display)
	ready := controlMessage{Type: "ready", Display: &info, Control: &params.Control}
	var ended sync.WaitGroup
	defer ended.Wait()
	defer cancel()
	if params.Control {
		ready.Focus = m.hub.Focus(params.Display)
		v.input = newInputLane(m.hub, params.Display, v.send)
		ended.Go(func() { v.input.run(ctx) })
		defer m.hub.OnFocus(func(id string, focus *display.Focus) {
			if id == params.Display {
				v.tell(controlMessage{Type: "focus", Focus: focus})
			}
		})()
	}
	v.send(ready)
	defer m.hub.OnChange(func(displays []display.Info) {
		for _, info := range displays {
			if info.ID == params.Display {
				v.tell(controlMessage{Type: "display", Display: &info})
			}
		}
	})()
	ended.Go(func() {
		for {
			select {
			case <-ctx.Done():
				return
			case event := <-v.events:
				v.send(event)
			}
		}
	})
	ended.Go(v.stills)
	return v.read()
}

func (v *socketViewer) read() error {
	for {
		v.mu.Lock()
		paused := v.paused
		v.mu.Unlock()
		ctx, cancel := v.ctx, context.CancelFunc(func() {})
		if !paused {
			ctx, cancel = context.WithTimeout(v.ctx, idleTimeout)
		}
		kind, data, err := v.socket.ReadMessage(ctx)
		cancel()
		if err != nil {
			return err
		}
		if kind != websocket.MessageText || len(data) > maxOfferBytes*2 {
			continue
		}
		var message socketMessage
		if json.Unmarshal(data, &message) != nil {
			continue
		}
		switch message.Type {
		case "ping":
			v.send(controlMessage{Type: "pong", ID: message.ID})
		case "drawn":
			if message.ID != nil {
				v.mu.Lock()
				v.flow.acknowledged(uint32(*message.ID), time.Now())
				v.mu.Unlock()
				v.poke()
			}
		case "input":
			if v.input != nil {
				v.input.take(data)
				v.mu.Lock()
				v.touched = true
				v.mu.Unlock()
				v.poke()
			}
		case "size":
			v.mu.Lock()
			v.edge = message.Size
			v.mu.Unlock()
		case "pause", "resume":
			v.mu.Lock()
			v.paused = message.Type == "pause"
			v.touched, v.fresh = true, true
			v.mu.Unlock()
			v.poke()
		case "offer":
			go v.open(message)
		}
	}
}

func (v *socketViewer) poke() {
	select {
	case v.wake <- struct{}{}:
	default:
	}
}

func (v *socketViewer) tell(event controlMessage) {
	select {
	case v.events <- event:
	default:
	}
}

func (v *socketViewer) send(message controlMessage) {
	if raw, err := json.Marshal(message); err == nil {
		_ = v.write(websocket.MessageText, raw)
	}
}

func (v *socketViewer) write(kind websocket.MessageType, data []byte) error {
	v.writeMu.Lock()
	defer v.writeMu.Unlock()
	return v.socket.WriteMessage(v.ctx, kind, data)
}

func (v *socketViewer) open(offer socketMessage) {
	v.mu.Lock()
	previous := v.session
	v.session = offer.Session
	v.mu.Unlock()
	if previous != "" {
		v.manager.Close(previous, "")
	}
	ctx, cancel := context.WithTimeout(v.ctx, socketOpenTimeout)
	defer cancel()
	result, err := v.manager.Open(ctx, OpenParams{
		SessionID: offer.Session, Display: v.params.Display, Offer: offer.SDP, ICEServers: offer.ICEServers,
		Control: v.params.Control, UserID: v.params.UserID,
	})
	if err != nil {
		v.send(controlMessage{Type: "answer", Session: offer.Session, Code: display.ErrorCode(err), Message: err.Error()})
		return
	}
	if v.params.Opened != nil {
		v.params.Opened()
	}
	v.send(controlMessage{Type: "answer", Session: offer.Session, SDP: result.Answer})
}

// next waits for a moment to take a still, and says how large it may be.
func (v *socketViewer) next() (stillSize, bool) {
	for {
		v.mu.Lock()
		ready, wait := v.flow.ready(time.Now())
		size, paused := stillSizes[v.flow.size], v.paused
		if v.edge > 0 {
			size.edge = min(size.edge, max(v.edge, stillSizes[len(stillSizes)-1].edge))
		}
		v.mu.Unlock()
		if ready && !paused {
			return size, true
		}
		var lost <-chan time.Time
		if !paused {
			lost = time.After(wait)
		}
		select {
		case <-v.ctx.Done():
			return size, false
		case <-v.wake:
		case <-lost:
		}
	}
}

func (v *socketViewer) stills() {
	seed := maphash.MakeSeed()
	var id uint32
	var shown uint64
	interval := stillInterval
	for {
		size, ok := v.next()
		if !ok {
			return
		}
		started := time.Now()
		v.mu.Lock()
		if v.touched {
			v.touched = false
			interval = stillInterval
		}
		if v.fresh {
			v.fresh, shown = false, 0
		}
		v.mu.Unlock()
		shot, err := v.manager.hub.Capture(v.ctx, display.CaptureParams{Display: v.params.Display, MaxSize: size.edge, Quality: size.quality})
		captured := time.Since(started)
		if v.ctx.Err() != nil {
			return
		}
		if err != nil {
			v.send(controlMessage{Type: "error", Code: "capture", Message: err.Error()})
			interval = stillRetryInterval
		} else if sum := maphash.String(seed, shot.Data); sum == shown {
			interval = min(interval*2, idleStillInterval)
		} else if image, err := base64.StdEncoding.DecodeString(shot.Data); err == nil {
			shown, interval = sum, stillInterval
			id++
			frame := append(binary.BigEndian.AppendUint32(make([]byte, 0, 4+len(image)), id), image...)
			v.mu.Lock()
			v.flow.sent(id, len(frame), time.Now())
			v.mu.Unlock()
			if v.write(websocket.MessageBinary, frame) != nil {
				return
			}
		}
		// A capture that takes long rests as long, so stills never use more than half of a core.
		v.rest(max(interval-time.Since(started), captured))
	}
}

// rest waits for a while, or for input whose effect should show soon.
func (v *socketViewer) rest(wait time.Duration) {
	until := time.After(wait)
	soon := time.After(min(wait, stillInterval))
	for {
		select {
		case <-v.ctx.Done():
			return
		case <-until:
			return
		case <-v.wake:
			v.mu.Lock()
			touched := v.touched
			v.mu.Unlock()
			if touched {
				select {
				case <-soon:
				case <-v.ctx.Done():
				}
				return
			}
		}
	}
}
