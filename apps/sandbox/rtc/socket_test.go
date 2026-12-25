package rtc

import (
	"context"
	"encoding/binary"
	"encoding/json"
	"testing"
	"time"

	"github.com/coder/websocket"
	"github.com/pion/webrtc/v4"
)

type pipeSocket struct{ in, texts, stills chan []byte }

func (p *pipeSocket) ReadMessage(ctx context.Context) (websocket.MessageType, []byte, error) {
	select {
	case data := <-p.in:
		return websocket.MessageText, data, nil
	case <-ctx.Done():
		return 0, nil, ctx.Err()
	}
}

func (p *pipeSocket) WriteMessage(_ context.Context, kind websocket.MessageType, data []byte) error {
	if kind == websocket.MessageBinary {
		p.stills <- data
	} else {
		p.texts <- data
	}
	return nil
}

func (p *pipeSocket) tell(message map[string]any) {
	data, _ := json.Marshal(message)
	p.in <- data
}

func (p *pipeSocket) still(t *testing.T) (id uint32, picture byte) {
	t.Helper()
	select {
	case data := <-p.stills:
		return binary.BigEndian.Uint32(data), data[4]
	case <-time.After(5 * time.Second):
		t.Fatal("no still came")
	}
	return 0, 0
}

func (p *pipeSocket) quiet(t *testing.T, why string) {
	t.Helper()
	select {
	case <-p.stills:
		t.Fatal(why)
	case <-time.After(400 * time.Millisecond):
	}
}

func TestSocketShowsStillsUntilWebRTCDoes(t *testing.T) {
	manager, _ := newTestManager(t)
	socket := &pipeSocket{in: make(chan []byte, 16), texts: make(chan []byte, 64), stills: make(chan []byte, 16)}
	ctx, cancel := context.WithCancel(t.Context())
	served := make(chan error, 1)
	go func() {
		served <- manager.ServeSocket(ctx, socket, SocketParams{Display: "main", Control: true})
	}()

	id, picture := socket.still(t)
	socket.quiet(t, "an unchanged screen was sent again")
	click := map[string]any{"type": "input", "events": []any{map[string]any{"type": "pointer", "action": "move", "x": 0.5, "y": 0.5}}}
	socket.tell(click)
	second, changed := socket.still(t)
	if changed == picture {
		t.Fatal("the input never reached the screen")
	}
	socket.tell(click)
	socket.quiet(t, "a third still went before the first two were drawn")
	socket.tell(map[string]any{"type": "drawn", "id": id})
	socket.tell(map[string]any{"type": "drawn", "id": second})
	last, _ := socket.still(t)
	socket.tell(map[string]any{"type": "drawn", "id": last})

	v := newViewer(t)
	const session = "0b5f7c2e-8c1d-4a3e-9f6b-2d7a1c9e4b10"
	socket.tell(map[string]any{"type": "offer", "session": session, "sdp": v.pc.LocalDescription().SDP})
	for answered := false; !answered; {
		var message controlMessage
		select {
		case data := <-socket.texts:
			_ = json.Unmarshal(data, &message)
		case <-time.After(5 * time.Second):
			t.Fatal("the offer was not answered")
		}
		if answered = message.Type == "answer"; answered {
			if err := v.pc.SetRemoteDescription(webrtc.SessionDescription{Type: webrtc.SDPTypeAnswer, SDP: message.SDP}); err != nil {
				t.Fatalf("%v: %s", err, message.Message)
			}
		}
	}
	v.expect(t, "ready")

	socket.tell(map[string]any{"type": "pause"})
	time.Sleep(200 * time.Millisecond)
	for len(socket.stills) > 0 {
		<-socket.stills
	}
	socket.tell(click)
	socket.quiet(t, "stills kept coming beside the video")
	socket.tell(map[string]any{"type": "resume"})
	socket.still(t)

	cancel()
	<-served
	if manager.Count() != 1 {
		t.Fatal("the video must outlive the socket")
	}
	manager.Close(session, "")
}

func TestStillsFitTheLink(t *testing.T) {
	flow, now, id := newStillFlow(), time.Now(), uint32(0)
	deliver := func(took time.Duration, times int) {
		for range times {
			id++
			flow.sent(id, 1000, now)
			now = now.Add(took)
			flow.acknowledged(id, now)
		}
	}
	deliver(350*time.Millisecond, 40)
	if flow.size != 0 {
		t.Fatalf("a far but wide link got size %d", flow.size)
	}
	deliver(2500*time.Millisecond, 12)
	if flow.size < 3 {
		t.Fatalf("a narrow link kept size %d", flow.size)
	}
	flow.sent(id+1, 1000, now)
	if ready, _ := flow.ready(now); ready {
		t.Fatal("a narrow link takes one still at a time")
	}
	if ready, _ := flow.ready(now.Add(lostAfter)); !ready {
		t.Fatal("a lost still must not stop the picture")
	}
	deliver(80*time.Millisecond, 400)
	if flow.size != 0 {
		t.Fatalf("a recovered link stayed at size %d", flow.size)
	}
}
