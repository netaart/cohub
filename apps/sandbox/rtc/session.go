package rtc

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"net/netip"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/pion/interceptor/pkg/cc"
	"github.com/pion/rtcp"
	"github.com/pion/webrtc/v4"

	"github.com/cohub/apps/sandbox/display"
)

const (
	ControlChannel = "control"
	InputChannel   = "input"

	relayMaxBitrate   = 6_000_000
	maxChannelMessage = 256 << 10
	// A direct path this close is a LAN: it gets the full frame rate, and
	// keeps it until the round trip is well past, so the rate never flaps.
	lanRoundTrip = 15 * time.Millisecond
	lanLeaveTrip = 40 * time.Millisecond
	// Some NATs block a path for good when the far side sends on it first, so
	// the machine waits for the answer to arrive and the viewer to send.
	viewerHeadStart = time.Second
	// Pion stops checking other paths once one works, and its checks wait for
	// a relay to permit each address, so direct ones go well ahead.
	candidateInterval = time.Second
)

type controlMessage struct {
	Type      string                `json:"type"`
	ID        *int64                `json:"id,omitempty"`
	Display   *display.Info         `json:"display,omitempty"`
	Control   *bool                 `json:"control,omitempty"`
	Focus     *display.Focus        `json:"focus,omitempty"`
	Cursor    *display.ScreenCursor `json:"cursor,omitempty"`
	Clipboard *display.Clipboard    `json:"clipboard,omitempty"`
	Pointer   *display.AgentPointer `json:"pointer,omitempty"`
	Cursors   *[]Cursor             `json:"cursors,omitempty"`
	X         *float64              `json:"x,omitempty"`
	Y         *float64              `json:"y,omitempty"`
	Reason    string                `json:"reason,omitempty"`
	Code      string                `json:"code,omitempty"`
	Message   string                `json:"message,omitempty"`
	Session   string                `json:"session,omitempty"`
	Quality   display.Quality       `json:"quality,omitempty"`
	SDP       string                `json:"sdp,omitempty"`
}

type session struct {
	id                   string
	display              string
	userID               string
	control              bool
	manager              *Manager
	logger               *slog.Logger
	pc                   *webrtc.PeerConnection
	track                *videoTrack
	sender               *webrtc.RTPSender
	ctx                  context.Context
	cancel               context.CancelFunc
	openedAt             time.Time
	candidates           [][]string // the viewer's, in the order to try them
	subscribed, gathered time.Duration

	mediaMu  sync.Mutex
	sub      *display.Subscriber
	paused   bool
	quality  display.Quality
	chosenAt time.Time
	fps      atomic.Int64

	connected atomic.Bool
	relayed   atomic.Bool
	path      atomic.Pointer[string]
	link      link
	paced     atomic.Pointer[pacedEstimator]
	lastPing  atomic.Int64
	channelMu sync.Mutex
	channel   *webrtc.DataChannel
	input     *inputLane
	lan       bool // touched by watch only
	closeOnce sync.Once
}

func openSession(ctx context.Context, manager *Manager, params OpenParams, servers []webrtc.ICEServer) (*session, string, error) {
	logger := manager.logger.With(slog.String("session", params.SessionID), slog.String("display", params.Display))
	api, estimators, err := newAPI(logger)
	if err != nil {
		return nil, "", err
	}
	pc, err := api.NewPeerConnection(webrtc.Configuration{ICEServers: servers})
	if err != nil {
		return nil, "", err
	}
	track, err := newVideoTrack()
	if err != nil {
		_ = pc.Close()
		return nil, "", err
	}
	offer, candidates := splitCandidates(params.Offer)
	if err := pc.SetRemoteDescription(webrtc.SessionDescription{Type: webrtc.SDPTypeOffer, SDP: offer}); err != nil {
		_ = pc.Close()
		return nil, "", invalid("offer rejected: %v", err)
	}
	sender, err := pc.AddTrack(track)
	if err != nil {
		_ = pc.Close()
		return nil, "", invalid("offer has no video to receive: %v", err)
	}

	sessionCtx, cancel := context.WithCancel(context.Background())
	current := &session{
		id: params.SessionID, display: params.Display, userID: params.UserID, control: params.Control,
		manager: manager, logger: logger, pc: pc, track: track, sender: sender,
		ctx: sessionCtx, cancel: cancel, openedAt: time.Now(), candidates: candidates,
	}
	current.input = newInputLane(manager.hub, params.Display, current.send)
	fail := func(err error) (*session, string, error) {
		current.close(ReasonFailed)
		return nil, "", err
	}
	current.lastPing.Store(time.Now().UnixMilli())
	pc.OnConnectionStateChange(current.onConnectionState)
	pc.OnDataChannel(current.onDataChannel)
	if transport := sender.Transport(); transport != nil {
		transport.ICETransport().OnSelectedCandidatePairChange(func(pair *webrtc.ICECandidatePair) {
			current.onPath(pair.Local.Typ, pair.Remote.Typ)
		})
	}

	subscribed := make(chan error, 1)
	go func() { subscribed <- current.attach() }()
	answer, err := pc.CreateAnswer(nil)
	if err != nil {
		return fail(invalid("cannot answer offer: %v", err))
	}
	gathered := gatheredWithin(pc, gatherTimeout)
	if err := pc.SetLocalDescription(answer); err != nil {
		return fail(err)
	}
	for subscribed != nil || gathered != nil {
		select {
		case err := <-subscribed:
			if err != nil {
				return fail(err)
			}
			subscribed, current.subscribed = nil, time.Since(current.openedAt)
		case <-gathered:
			gathered, current.gathered = nil, time.Since(current.openedAt)
		case <-ctx.Done():
			return fail(ctx.Err())
		}
	}

	select {
	case estimator := <-estimators:
		current.followEstimate(estimator)
	default:
	}
	return current, pc.LocalDescription().SDP, nil
}

// splitCandidates takes the viewer's addresses out of its offer: those reached
// directly, then its relays, then private ones, which relays refuse.
func splitCandidates(offer string) (description string, candidates [][]string) {
	var kept strings.Builder
	var direct, relayed, private []string
	for line := range strings.Lines(offer) {
		value, found := strings.CutPrefix(line, "a=candidate:")
		if !found {
			if strings.TrimSpace(line) != "a=end-of-candidates" {
				kept.WriteString(line)
			}
			continue
		}
		value = strings.TrimSpace(value)
		switch fields := strings.Fields(value); {
		case len(fields) > 7 && fields[7] == "relay":
			relayed = append(relayed, value)
		case len(fields) > 7 && public(fields[4]):
			direct = append(direct, value)
		default:
			private = append(private, value)
		}
	}
	for _, group := range [][]string{direct, relayed, private} {
		if len(group) > 0 {
			candidates = append(candidates, group)
		}
	}
	return kept.String(), candidates
}

var carrierNAT = netip.MustParsePrefix("100.64.0.0/10")

func public(address string) bool {
	ip, err := netip.ParseAddr(address)
	return err == nil && ip.IsGlobalUnicast() && !ip.IsPrivate() && !carrierNAT.Contains(ip)
}

func (s *session) reachOut() {
	wait := viewerHeadStart
	for _, group := range s.candidates {
		select {
		case <-time.After(wait):
		case <-s.ctx.Done():
			return
		}
		if s.path.Load() != nil {
			return
		}
		for _, candidate := range group {
			if err := s.pc.AddICECandidate(webrtc.ICECandidateInit{Candidate: candidate}); err != nil {
				s.logger.Debug("rtc candidate rejected", slog.String("error", err.Error()))
			}
		}
		wait = candidateInterval
	}
}

func gatheredWithin(pc *webrtc.PeerConnection, wait time.Duration) <-chan struct{} {
	complete := webrtc.GatheringCompletePromise(pc)
	done := make(chan struct{})
	go func() {
		select {
		case <-complete:
		case <-time.After(wait):
		}
		close(done)
	}()
	return done
}

// followEstimate feeds congestion control to the encoder. A direct path,
// e.g. on a LAN, may use the hub's full range; TURN traffic is billed, so
// a relayed one stays below relayMaxBitrate.
func (s *session) followEstimate(estimator cc.BandwidthEstimator) {
	initial := estimator.GetTargetBitrate()
	if paced, ok := estimator.(*pacedEstimator); ok {
		s.paced.Store(paced)
		initial = paced.rawTargetBitrate()
	}
	follow := func(bitrate int) {
		loss, _ := estimator.GetStats()["averageLoss"].(float64)
		s.link.estimated(bitrate, loss)
		s.applyBitrate()
	}
	follow(initial)
	estimator.OnTargetBitrateChange(follow)
}

func (s *session) applyBitrate() {
	bitrate := s.link.allow(time.Now())
	if bitrate == 0 {
		return
	}
	if s.relayed.Load() {
		bitrate = min(bitrate, relayMaxBitrate)
	}
	if paced := s.paced.Load(); paced != nil {
		paced.setFloor(bitrate)
	}
	if sub := s.subscription(); sub != nil {
		sub.SetBitrate(bitrate)
	}
}

func (s *session) onPath(local, remote webrtc.ICECandidateType) {
	path := local.String() + "/" + remote.String()
	if previous := s.path.Swap(&path); previous == nil || *previous != path {
		s.logger.Info("rtc session path", slog.String("path", path), slog.Duration("after", time.Since(s.openedAt)))
	}
	relayed := local == webrtc.ICECandidateTypeRelay || remote == webrtc.ICECandidateTypeRelay
	if s.relayed.Swap(relayed) != relayed {
		s.applyBitrate()
	}
}

func (s *session) run() {
	s.logger.Info("rtc session opened",
		slog.String("userId", s.userID), slog.Bool("control", s.control),
		slog.Duration("subscribed", s.subscribed), slog.Duration("gathered", s.gathered),
	)
	go s.reachOut()
	go s.readRTCP()
	if s.control {
		go s.input.run(s.ctx)
	}
	go s.resyncOnBind()
	defer s.manager.follow(s.display, s.control, s.send)()
	stopPointer := s.manager.hub.OnPointer(func(id string, pointer display.AgentPointer) {
		if id == s.display {
			s.send(controlMessage{Type: "agent", Pointer: &pointer})
		}
	})
	defer stopPointer()
	s.watch()
}

func (s *session) subscription() *display.Subscriber {
	s.mediaMu.Lock()
	defer s.mediaMu.Unlock()
	return s.sub
}

func (s *session) attach() error {
	sub, err := s.manager.hub.Subscribe(s.ctx, s.display, display.Viewer{UserID: s.userID, Control: s.control})
	if err != nil {
		return err
	}
	s.mediaMu.Lock()
	if s.paused || s.sub != nil || s.ctx.Err() != nil {
		s.mediaMu.Unlock()
		sub.Close()
		return nil
	}
	s.sub = sub
	quality, chosenAt := s.quality, s.chosenAt
	s.mediaMu.Unlock()
	if quality != "" {
		sub.SetQuality(quality, chosenAt)
	}
	s.applyBitrate()
	if fps := s.fps.Load(); fps > 0 {
		sub.SetFPS(int(fps))
	}
	go s.forward(sub)
	return nil
}

func (s *session) forward(sub *display.Subscriber) {
	for {
		select {
		case <-s.ctx.Done():
			return
		case <-sub.Done():
			if sub.Err() != nil {
				s.close(ReasonDisplayEnded)
			}
			return
		case sample := <-sub.Samples():
			if s.link.sent(len(sample.Data), time.Now()) {
				s.applyBitrate()
			}
			if err := s.track.WriteFrame(sample.Data, sample.PTS, sample.Key); err != nil && !errors.Is(err, context.Canceled) {
				s.logger.Debug("rtc write failed", slog.String("error", err.Error()))
			}
		}
	}
}

func (s *session) resyncOnBind() {
	select {
	case <-s.track.Bound():
		if sub := s.subscription(); sub != nil {
			sub.Resync()
		}
	case <-s.ctx.Done():
	}
}

func (s *session) pause() {
	s.mediaMu.Lock()
	s.paused = true
	sub := s.sub
	s.sub = nil
	s.mediaMu.Unlock()
	if sub != nil {
		sub.Close()
	}
}

func (s *session) resume() {
	s.mediaMu.Lock()
	paused := s.paused
	s.paused = false
	s.mediaMu.Unlock()
	if !paused {
		return
	}
	if err := s.attach(); err != nil && s.ctx.Err() == nil {
		s.logger.Info("rtc session could not resume", slog.String("error", err.Error()))
		reason := ReasonFailed
		if code := display.ErrorCode(err); code == display.CodeNotFound || code == display.CodeUnavailable {
			reason = ReasonDisplayEnded
		}
		s.close(reason)
	}
}

func (s *session) setQuality(quality display.Quality) {
	if !quality.Valid() {
		return
	}
	s.mediaMu.Lock()
	s.quality, s.chosenAt = quality, time.Now()
	sub, chosenAt := s.sub, s.chosenAt
	s.mediaMu.Unlock()
	if sub != nil {
		sub.SetQuality(quality, chosenAt)
	}
}

func (s *session) requestKeyframe() {
	if sub := s.subscription(); sub != nil {
		sub.RequestKeyframe()
	}
}

func (s *session) readRTCP() {
	for {
		packets, _, err := s.sender.ReadRTCP()
		if err != nil {
			return
		}
		for _, packet := range packets {
			switch packet.(type) {
			case *rtcp.PictureLossIndication, *rtcp.FullIntraRequest:
				s.requestKeyframe()
			}
		}
	}
}

func (s *session) watch() {
	ticker := time.NewTicker(5 * time.Second)
	defer ticker.Stop()
	for {
		select {
		case <-s.ctx.Done():
			return
		case <-ticker.C:
			if s.connected.Load() {
				s.followRoundTrip()
			}
			age := time.Since(s.openedAt)
			switch {
			case age > maxLifetime:
				s.close(ReasonExpired)
			case !s.connected.Load() && age > connectTimeout:
				s.close(ReasonConnectTimeout)
			case s.connected.Load() && time.Since(time.UnixMilli(s.lastPing.Load())) > idleTimeout:
				s.close(ReasonIdle)
			}
		}
	}
}

func (s *session) followRoundTrip() {
	rtt, ok := s.roundTrip()
	if !ok {
		return
	}
	limit := lanRoundTrip
	if s.lan {
		limit = lanLeaveTrip
	}
	s.lan = !s.relayed.Load() && rtt <= limit
	fps := display.DefaultFPS
	if s.lan {
		fps = display.MaxFPS
	}
	s.fps.Store(int64(fps))
	if sub := s.subscription(); sub != nil {
		sub.SetFPS(fps)
	}
}

func (s *session) roundTrip() (time.Duration, bool) {
	for _, value := range s.pc.GetStats() {
		if pair, ok := value.(webrtc.ICECandidatePairStats); ok && pair.Nominated && pair.State == webrtc.StatsICECandidatePairStateSucceeded && pair.CurrentRoundTripTime > 0 {
			return time.Duration(pair.CurrentRoundTripTime * float64(time.Second)), true
		}
	}
	return 0, false
}

func (s *session) onConnectionState(state webrtc.PeerConnectionState) {
	switch state {
	case webrtc.PeerConnectionStateConnected:
		if !s.connected.Swap(true) {
			s.lastPing.Store(time.Now().UnixMilli())
			s.logger.Info("rtc session connected", slog.String("path", s.currentPath()), slog.Duration("after", time.Since(s.openedAt)))
		}
	case webrtc.PeerConnectionStateFailed:
		// Pion may hold its own locks while calling back; close off this stack.
		go s.close(ReasonFailed)
	case webrtc.PeerConnectionStateClosed:
		go s.close(ReasonClosed)
	}
}

func (s *session) onDataChannel(channel *webrtc.DataChannel) {
	switch channel.Label() {
	case ControlChannel:
		s.channelMu.Lock()
		s.channel = channel
		s.channelMu.Unlock()
		channel.OnOpen(func() { s.send(s.manager.greeting(s.display, s.control)) })
		channel.OnMessage(s.onControl)
	case InputChannel:
		if !s.control {
			_ = channel.Close()
			return
		}
		channel.OnMessage(func(message webrtc.DataChannelMessage) { s.input.take(message.Data) })
	default:
		_ = channel.Close()
	}
}

func (s *session) onControl(message webrtc.DataChannelMessage) {
	if !message.IsString || len(message.Data) > maxChannelMessage {
		return
	}
	var incoming controlMessage
	if json.Unmarshal(message.Data, &incoming) != nil {
		return
	}
	s.lastPing.Store(time.Now().UnixMilli())
	switch incoming.Type {
	case "ping":
		s.send(controlMessage{Type: "pong", ID: incoming.ID})
	case "keyframe":
		s.requestKeyframe()
	case "pause":
		s.pause()
	case "resume":
		go s.resume()
	case "cursor":
		s.manager.cursor(s, incoming.X, incoming.Y)
	case "quality":
		s.setQuality(incoming.Quality)
	case "clipboard":
		if s.control && incoming.Clipboard != nil {
			text := incoming.Clipboard.Text
			go func() {
				ctx, cancel := context.WithTimeout(s.ctx, 5*time.Second)
				defer cancel()
				if err := s.manager.hub.SetClipboard(ctx, s.display, text); err != nil {
					s.send(controlMessage{Type: "error", Code: display.ErrorCode(err), Message: err.Error()})
				}
			}()
		}
	}
}

func (s *session) send(message controlMessage) {
	s.channelMu.Lock()
	channel := s.channel
	s.channelMu.Unlock()
	if channel == nil || channel.ReadyState() != webrtc.DataChannelStateOpen {
		return
	}
	raw, err := json.Marshal(message)
	if err == nil {
		_ = channel.SendText(string(raw))
	}
}

func (s *session) close(reason string) {
	s.closeOnce.Do(func() {
		s.send(controlMessage{Type: "closed", Reason: reason})
		var sent uint64
		// Pion races its own teardown against GetStats once closed.
		if s.pc.ConnectionState() != webrtc.PeerConnectionStateClosed {
			sent = s.bytesSent()
		}
		s.cancel()
		s.pause()
		_ = s.pc.Close()
		s.manager.forgetCursor(s)
		s.manager.forget(s)
		s.logger.Info("rtc session closed",
			slog.String("reason", reason), slog.String("path", s.currentPath()),
			slog.Duration("duration", time.Since(s.openedAt)), slog.Uint64("bytesSent", sent),
		)
	})
}

func (s *session) currentPath() string {
	if path := s.path.Load(); path != nil {
		return *path
	}
	return "none"
}

func (s *session) bytesSent() (sent uint64) {
	for _, value := range s.pc.GetStats() {
		if transport, ok := value.(webrtc.TransportStats); ok {
			sent += transport.BytesSent
		}
	}
	return sent
}
