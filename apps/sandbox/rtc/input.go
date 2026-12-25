package rtc

import (
	"context"
	"encoding/json"
	"time"

	"golang.org/x/time/rate"

	"github.com/cohub/apps/sandbox/display"
)

const (
	inputQueue        = 256
	inputEventsPerSec = 600
	inputBurst        = 1200
)

// inputLane applies one viewer's input in order and lets go of what it still
// holds down when it ends.
type inputLane struct {
	hub     *display.Hub
	display string
	send    func(controlMessage)
	queue   chan display.InputBatch
	limiter *rate.Limiter
	keys    map[string]bool // touched by run only
	pointer bool
}

func newInputLane(hub *display.Hub, id string, send func(controlMessage)) *inputLane {
	return &inputLane{
		hub: hub, display: id, send: send, queue: make(chan display.InputBatch, inputQueue),
		limiter: rate.NewLimiter(inputEventsPerSec, inputBurst), keys: map[string]bool{},
	}
}

func (l *inputLane) take(data []byte) {
	if len(data) > maxChannelMessage {
		return
	}
	var batch display.InputBatch
	if json.Unmarshal(data, &batch) != nil {
		return
	}
	batch.Display = l.display
	if !l.limiter.AllowN(time.Now(), len(batch.Events)) {
		l.send(controlMessage{Type: "error", Code: "rate_limited", Message: "input is arriving too fast"})
		return
	}
	select {
	case l.queue <- batch:
	default:
		l.send(controlMessage{Type: "error", Code: display.CodeBusy, Message: "input queue is full"})
	}
}

func (l *inputLane) run(ctx context.Context) {
	for {
		select {
		case <-ctx.Done():
			l.release()
			return
		case batch := <-l.queue:
			if err := l.hub.Input(ctx, batch, display.InputLive); err != nil && ctx.Err() == nil {
				l.send(controlMessage{Type: "error", Code: display.ErrorCode(err), Message: err.Error()})
				continue
			}
			l.track(batch.Events)
		}
	}
}

func (l *inputLane) track(events []display.InputEvent) {
	for _, event := range events {
		switch {
		case event.Type == "key" && event.Action == "down":
			l.keys[event.Key] = true
		case event.Type == "key" && event.Action == "up":
			delete(l.keys, event.Key)
		case event.Type == "pointer" && event.Action == "down":
			l.pointer = true
		case event.Type == "pointer" && (event.Action == "up" || event.Action == "cancel"):
			l.pointer = false
		}
	}
}

func (l *inputLane) release() {
	var events []display.InputEvent
	if l.pointer {
		events = append(events, display.InputEvent{Type: "pointer", Action: "cancel", X: new(float64), Y: new(float64)})
	}
	for key := range l.keys {
		events = append(events, display.InputEvent{Type: "key", Action: "up", Key: key})
	}
	if len(events) == 0 {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	_ = l.hub.Input(ctx, display.InputBatch{Display: l.display, Events: events}, display.InputCleanup)
}
