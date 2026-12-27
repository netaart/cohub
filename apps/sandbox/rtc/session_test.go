package rtc

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net"
	"slices"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/pion/webrtc/v4"

	"github.com/cohub/apps/sandbox/display"
)

var quiet = slog.New(slog.NewTextHandler(io.Discard, nil))

type syntheticProvider struct {
	inputs    atomic.Int32
	conn      atomic.Pointer[display.ProviderConn]
	clipboard chan string
}

func (p *syntheticProvider) serve(ctx context.Context, rw io.ReadWriteCloser) {
	conn, err := display.NewProviderConn(rw, "synthetic")
	if err != nil {
		return
	}
	p.conn.Store(conn)
	_ = conn.SetDisplays([]display.Info{{ID: "main", Name: "Synthetic", Width: 640, Height: 360, Stream: true, Capture: true, Input: true, Pointer: true, Clipboard: true}})
	_ = conn.Serve(ctx, func(_ context.Context, method string, raw json.RawMessage) (any, error) {
		switch method {
		case "stream.start":
			var start display.StreamStart
			_ = json.Unmarshal(raw, &start)
			go func() {
				for frame := 0; ctx.Err() == nil; frame++ {
					data := []byte{0, 0, 0, 1, 0x41, byte(frame)}
					if frame%10 == 0 {
						data = []byte{0, 0, 0, 1, 0x67, 1, 0, 0, 0, 1, 0x68, 2, 0, 0, 0, 1, 0x65, byte(frame)}
					}
					if conn.WriteSample(start.Stream, display.Sample{Data: data, PTS: uint64(frame) * 33_000, Key: frame%10 == 0}) != nil {
						return
					}
					time.Sleep(10 * time.Millisecond)
				}
			}()
		case "capture":
			return display.CaptureResult{MimeType: "image/jpeg", Data: base64.StdEncoding.EncodeToString([]byte{byte(p.inputs.Load())}), Width: 640, Height: 360}, nil
		case "input":
			var batch display.InputBatch
			_ = json.Unmarshal(raw, &batch)
			p.inputs.Add(int32(len(batch.Events)))
		case "clipboard.set":
			var set struct {
				Text string `json:"text"`
			}
			_ = json.Unmarshal(raw, &set)
			p.clipboard <- set.Text
		}
		return nil, nil
	})
}

func newTestManager(t *testing.T) (*Manager, *syntheticProvider) {
	t.Helper()
	provider := &syntheticProvider{clipboard: make(chan string, 4)}
	hub := display.NewHub(func(ctx context.Context) (io.ReadWriteCloser, error) {
		local, remote := net.Pipe()
		go provider.serve(ctx, remote)
		return local, nil
	}, quiet)
	ctx, cancel := context.WithCancel(context.Background())
	t.Cleanup(cancel)
	go hub.Run(ctx)
	deadline := time.Now().Add(3 * time.Second)
	for len(hub.Displays()) == 0 {
		if time.Now().After(deadline) {
			t.Fatal("provider never connected")
		}
		time.Sleep(5 * time.Millisecond)
	}
	return NewManager(hub, quiet), provider
}

type viewer struct {
	pc       *webrtc.PeerConnection
	control  *webrtc.DataChannel
	input    *webrtc.DataChannel
	messages chan controlMessage
	packets  atomic.Int32
}

func newViewer(t *testing.T) *viewer {
	t.Helper()
	pc, err := webrtc.NewPeerConnection(webrtc.Configuration{})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = pc.Close() })
	v := &viewer{pc: pc, messages: make(chan controlMessage, 32)}
	if _, err := pc.AddTransceiverFromKind(webrtc.RTPCodecTypeVideo, webrtc.RTPTransceiverInit{Direction: webrtc.RTPTransceiverDirectionRecvonly}); err != nil {
		t.Fatal(err)
	}
	pc.OnTrack(func(track *webrtc.TrackRemote, _ *webrtc.RTPReceiver) {
		for {
			if _, _, err := track.ReadRTP(); err != nil {
				return
			}
			v.packets.Add(1)
		}
	})
	if v.control, err = pc.CreateDataChannel(ControlChannel, nil); err != nil {
		t.Fatal(err)
	}
	v.control.OnMessage(func(message webrtc.DataChannelMessage) {
		var decoded controlMessage
		if json.Unmarshal(message.Data, &decoded) == nil {
			v.messages <- decoded
		}
	})
	if v.input, err = pc.CreateDataChannel(InputChannel, nil); err != nil {
		t.Fatal(err)
	}
	offer, err := pc.CreateOffer(nil)
	if err != nil {
		t.Fatal(err)
	}
	gathered := webrtc.GatheringCompletePromise(pc)
	if err := pc.SetLocalDescription(offer); err != nil {
		t.Fatal(err)
	}
	<-gathered
	return v
}

func (v *viewer) expect(t *testing.T, kind string) controlMessage {
	t.Helper()
	timeout := time.After(10 * time.Second)
	for {
		select {
		case message := <-v.messages:
			if message.Type == kind {
				return message
			}
		case <-timeout:
			t.Fatalf("no %q control message", kind)
		}
	}
}

func TestSessionStreamsAndAcceptsInput(t *testing.T) {
	manager, provider := newTestManager(t)
	v := newViewer(t)
	const id = "0b5f7c2e-8c1d-4a3e-9f6b-2d7a1c9e4b10"
	result, err := manager.Open(context.Background(), OpenParams{
		SessionID: id, Display: "main", Offer: v.pc.LocalDescription().SDP, Control: true,
	})
	if err != nil {
		t.Fatal(err)
	}
	if err := v.pc.SetRemoteDescription(webrtc.SessionDescription{Type: webrtc.SDPTypeAnswer, SDP: result.Answer}); err != nil {
		t.Fatal(err)
	}

	ready := v.expect(t, "ready")
	if ready.Display == nil || ready.Display.ID != "main" || ready.Control == nil || !*ready.Control {
		t.Fatalf("unexpected ready %+v", ready)
	}
	ping := int64(7)
	raw, _ := json.Marshal(controlMessage{Type: "ping", ID: &ping})
	if err := v.control.SendText(string(raw)); err != nil {
		t.Fatal(err)
	}
	if pong := v.expect(t, "pong"); pong.ID == nil || *pong.ID != 7 {
		t.Fatalf("unexpected pong %+v", pong)
	}

	x, y := 0.5, 0.5
	batch, _ := json.Marshal(display.InputBatch{Events: []display.InputEvent{
		{Type: "pointer", Action: "down", X: &x, Y: &y},
		{Type: "pointer", Action: "up", X: &x, Y: &y},
	}})
	if err := v.input.SendText(string(batch)); err != nil {
		t.Fatal(err)
	}

	deadline := time.Now().Add(10 * time.Second)
	for v.packets.Load() < 5 || provider.inputs.Load() < 2 {
		if time.Now().After(deadline) {
			t.Fatalf("packets=%d inputs=%d", v.packets.Load(), provider.inputs.Load())
		}
		time.Sleep(20 * time.Millisecond)
	}

	if !manager.Close(id, "") {
		t.Fatal("session should have been open")
	}
	if manager.Count() != 0 || manager.Close(id, "") {
		t.Fatal("session must be gone after close")
	}
}

func TestSessionLetsTheViewerSendFirst(t *testing.T) {
	manager, _ := newTestManager(t)
	offer, candidates := splitCandidates(newViewer(t).pc.LocalDescription().SDP)
	var host string
	for _, candidate := range slices.Concat(candidates...) {
		if fields := strings.Fields(candidate); fields[2] == "udp" && net.ParseIP(fields[4]).To4() != nil {
			host = fields[4]
		}
	}
	if host == "" {
		t.Skip("no IPv4 address to be reached at")
	}
	silent, err := net.ListenPacket("udp4", net.JoinHostPort(host, "0"))
	if err != nil {
		t.Fatal(err)
	}
	defer silent.Close()
	offer += fmt.Sprintf("a=candidate:1 1 udp 2130706431 %s %d typ host\r\n", host, silent.LocalAddr().(*net.UDPAddr).Port)

	const id = "0b5f7c2e-8c1d-4a3e-9f6b-2d7a1c9e4b11"
	if _, err := manager.Open(context.Background(), OpenParams{SessionID: id, Display: "main", Offer: offer}); err != nil {
		t.Fatal(err)
	}
	defer manager.Close(id, "")
	answered := time.Now()
	_ = silent.SetReadDeadline(answered.Add(viewerHeadStart + 5*time.Second))
	if _, _, err := silent.ReadFrom(make([]byte, 1500)); err != nil {
		t.Fatalf("the machine never reached out: %v", err)
	}
	if waited := time.Since(answered); waited < viewerHeadStart*9/10 {
		t.Fatalf("the machine sent %v after its answer, before the viewer could", waited)
	}
}

func TestViewerAddressesAreTriedDirectOnesFirst(t *testing.T) {
	const (
		private = "1 1 udp 2122260223 192.168.1.3 5000 typ host"
		hidden  = "2 1 udp 2122260223 3f2a.local 5001 typ host"
		relayed = "3 1 udp 41885439 104.30.150.202 5002 typ relay raddr 203.0.113.7 rport 5003"
		direct  = "4 1 udp 1686052607 203.0.113.7 5003 typ srflx raddr 192.168.1.3 rport 5000"
	)
	offer := "v=0\r\n"
	for _, candidate := range []string{private, hidden, relayed, direct} {
		offer += "a=candidate:" + candidate + "\r\n"
	}
	description, groups := splitCandidates(offer + "a=end-of-candidates\r\na=mid:0\r\n")
	if want := "v=0\r\na=mid:0\r\n"; description != want {
		t.Fatalf("description %q, want %q", description, want)
	}
	if want := [][]string{{direct}, {relayed}, {private, hidden}}; !slices.EqualFunc(groups, want, slices.Equal) {
		t.Fatalf("groups %q, want %q", groups, want)
	}
}

func TestSessionMirrorsCursorAndClipboard(t *testing.T) {
	manager, provider := newTestManager(t)
	v := newViewer(t)
	const id = "0b5f7c2e-8c1d-4a3e-9f6b-2d7a1c9e4b12"
	result, err := manager.Open(context.Background(), OpenParams{
		SessionID: id, Display: "main", Offer: v.pc.LocalDescription().SDP, Control: true,
	})
	if err != nil {
		t.Fatal(err)
	}
	if err := v.pc.SetRemoteDescription(webrtc.SessionDescription{Type: webrtc.SDPTypeAnswer, SDP: result.Answer}); err != nil {
		t.Fatal(err)
	}
	if ready := v.expect(t, "ready"); ready.Display == nil || !ready.Display.Pointer || !ready.Display.Clipboard {
		t.Fatalf("unexpected ready %+v", ready)
	}
	conn := provider.conn.Load()
	want := display.ScreenCursor{X: 0.25, Y: 0.5, Shape: "text", Visible: true}
	if err := conn.SetCursor("main", want); err != nil {
		t.Fatal(err)
	}
	if got := v.expect(t, "screenCursor"); got.Cursor == nil || got.Cursor.Shape != "text" || got.Cursor.X != 0.25 {
		t.Fatalf("unexpected cursor %+v", got.Cursor)
	}
	if err := conn.SetClipboard("main", display.Clipboard{Text: "from the machine"}); err != nil {
		t.Fatal(err)
	}
	if got := v.expect(t, "clipboard"); got.Clipboard == nil || got.Clipboard.Text != "from the machine" {
		t.Fatalf("unexpected clipboard %+v", got.Clipboard)
	}
	raw, _ := json.Marshal(controlMessage{Type: "clipboard", Clipboard: &display.Clipboard{Text: "from the viewer"}})
	if err := v.control.SendText(string(raw)); err != nil {
		t.Fatal(err)
	}
	select {
	case text := <-provider.clipboard:
		if text != "from the viewer" {
			t.Fatalf("the machine got %q", text)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("the machine never got the clipboard")
	}
	manager.Close(id, "")
}
