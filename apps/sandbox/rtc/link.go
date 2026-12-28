package rtc

import (
	"sync"
	"time"

	"github.com/cohub/apps/sandbox/display"
)

// link turns the congestion estimate into what the encoder may send. A screen
// is mostly still, and an estimate says little while hardly anything is sent.
type link struct {
	mu       sync.Mutex
	estimate int
	loss     float64
	allowed  int
	held     bool
	broke    int // what was allowed when the estimate last fell
	brokeAt  time.Time
	sizes    [linkSlots]int // bytes sent in each slot of the last seconds
	slot     int64
}

const (
	linkSlot  = 500 * time.Millisecond
	linkSlots = 6
	// Part of the estimate is left for what is sent again and for the network.
	linkShare = 0.85
	// What was sent proves room for this many times as much.
	linkProven = 1.5
	// A rate the link broke under is not tried again for a while.
	linkBroke  = 0.65
	linkWary   = 0.8
	linkForget = time.Minute
	linkFalls  = 5 * time.Second // a drop comes in several steps
	// A delay spike with no loss says the queue was briefly busy, not that
	// the link is much smaller than it just carried. Such a drop steps down
	// once by the share asked, then waits for the estimate to recover or for
	// loss to speak; otherwise a still screen cuts the rate to nothing.
	linkLoss = 0.03
	linkStep = 0.85
	// Allows what encoders start with.
	initialEstimate = display.DefaultBitrate * 20 / 17
)

func (l *link) turn(now time.Time) int {
	slot := now.UnixNano() / int64(linkSlot)
	for passed := max(l.slot+1, slot-linkSlots+1); passed <= slot; passed++ {
		l.sizes[passed%linkSlots] = 0
	}
	l.slot = slot
	return int(slot % linkSlots)
}

// sent counts what goes out, and tells once a slot that more may be allowed:
// an estimate at its highest no longer changes, but what is proven does.
func (l *link) sent(size int, now time.Time) (again bool) {
	l.mu.Lock()
	defer l.mu.Unlock()
	last := l.slot
	l.sizes[l.turn(now)] += size
	return l.slot != last
}

func (l *link) estimated(bitrate int, loss float64) {
	l.mu.Lock()
	defer l.mu.Unlock()
	l.estimate = bitrate
	l.loss = loss
}

func (l *link) allow(now time.Time) int {
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.estimate == 0 {
		return 0
	}
	l.turn(now)
	busiest := 0
	for _, size := range l.sizes {
		busiest = max(busiest, size)
	}
	sent := float64(busiest*8) / linkSlot.Seconds()
	proven := int(linkProven * sent)
	if l.allowed == 0 {
		l.allowed = l.estimate
	}
	allowed := min(int(linkShare*float64(l.estimate)), max(l.allowed, proven))
	switch {
	case allowed >= l.allowed:
		l.held = false
	case l.loss >= linkLoss:
		l.held = false
	case l.held:
		allowed = l.allowed
	default:
		allowed = max(allowed, int(linkStep*float64(l.allowed)))
		l.held = true
	}
	if float64(allowed) < linkBroke*float64(l.allowed) && now.Sub(l.brokeAt) > linkFalls {
		l.broke, l.brokeAt = l.allowed, now
	}
	if now.Sub(l.brokeAt) < linkForget {
		allowed = min(allowed, int(linkWary*float64(l.broke)))
	}
	l.allowed = allowed
	return allowed
}
