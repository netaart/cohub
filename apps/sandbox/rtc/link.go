package rtc

import (
	"math"
	"sync"
	"time"

	"github.com/cohub/apps/sandbox/display"
)

// link turns congestion signals into what the encoder may send. A screen is
// mostly still or bursty on clicks, where Pion's 500 ms window averages a
// short frame burst across preceding idle time and reports ~200 kbps even on a
// fast LAN, so rate reductions step proportionally rather than cliff-diving to
// that idle-diluted figure.
type link struct {
	mu           sync.Mutex
	estimate     int
	loss         float64
	overusing    bool
	heldDip      bool // took the single cautious step for an unloaded estimate dip
	minRTT       time.Duration
	bloated      bool
	allowed      int
	lastDropSlot int64
	broke        int // what was sent/allowed when the link last broke under load
	brokeAt      time.Time
	recoveredAt  time.Time
	sizes        [linkSlots]int // bytes sent in each slot of the last seconds
	slot         int64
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
	linkForget = 20 * time.Second
	linkFalls  = 5 * time.Second
	// Below 10% loss (RFC GCC's decrease threshold), NACK recovers stray drops;
	// sparse idle traffic (<linkActiveBytes per slot) cannot measure a loss
	// ratio reliably from a single missing packet.
	linkLoss        = 0.10
	linkCleanLoss   = 0.02
	linkStep        = 0.85
	linkMaxLossStep = 0.65
	linkBloatMargin = 40 * time.Millisecond
	linkActiveBytes = 4 * outboundMTU
	linkProbeBytes  = 2 * outboundMTU
	linkRecoverRate = 1.0
	linkRecoverStep = 50 * time.Millisecond
	// Allows what encoders start with.
	initialEstimate = (display.DefaultBitrate*20 + 16) / 17
)

func (l *link) turn(now time.Time) int {
	slot := now.UnixNano() / int64(linkSlot)
	for passed := max(l.slot+1, slot-linkSlots+1); passed <= slot; passed++ {
		l.sizes[passed%linkSlots] = 0
	}
	l.slot = slot
	return int(slot % linkSlots)
}

func (l *link) busiestLocked() int {
	busiest := 0
	for _, size := range l.sizes {
		busiest = max(busiest, size)
	}
	return busiest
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
	l.overusing = l.estimate > 0 && bitrate < l.estimate
	l.estimate = bitrate
	l.loss = loss
}

func (l *link) estimatedUsage(bitrate int, loss float64, overusing bool) {
	l.mu.Lock()
	defer l.mu.Unlock()
	l.overusing = overusing && l.estimate > 0 && bitrate < l.estimate
	l.estimate = bitrate
	l.loss = loss
}

func (l *link) refreshLoss(loss float64) {
	l.mu.Lock()
	defer l.mu.Unlock()
	l.loss = loss
	l.overusing = false
}

func (l *link) resetPath() {
	l.mu.Lock()
	defer l.mu.Unlock()
	l.minRTT = 0
	l.bloated = false
}

func (l *link) observeRTT(rtt time.Duration) {
	if rtt <= 0 {
		return
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	switch {
	case l.minRTT == 0 || rtt < l.minRTT:
		l.minRTT = rtt
	case l.busiestLocked() < linkProbeBytes:
		l.minRTT += (rtt - l.minRTT) / 4
	}
	l.bloated = rtt > l.minRTT+linkBloatMargin
}

func (l *link) allow(now time.Time) int {
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.estimate == 0 {
		return 0
	}
	l.turn(now)
	busiest := l.busiestLocked()
	sent := float64(busiest*8) / linkSlot.Seconds()
	proven := int(linkProven * sent)
	target := int(linkShare * float64(l.estimate))
	if l.allowed == 0 {
		l.allowed = target
		l.recoveredAt = now
		l.lastDropSlot = -1
		return l.allowed
	}

	lossy := l.loss >= linkLoss && busiest >= linkActiveBytes
	delayCongested := l.bloated && busiest >= linkActiveBytes && proven > target && target < l.allowed
	cleanActive := busiest >= linkProbeBytes && l.loss < linkCleanLoss && !l.bloated

	var allowed int
	switch {
	case lossy:
		l.recoveredAt = now
		allowed = l.allowed
		if l.slot != l.lastDropSlot {
			l.lastDropSlot = l.slot
			base := l.allowed
			factor := max(linkMaxLossStep, 1-0.5*min(l.loss, 1))
			if l.bloated && proven > 0 {
				base = min(base, max(proven, target))
				factor = max(linkMaxLossStep, min(linkStep, 1-min(l.loss, 1)))
			}
			allowed = max(display.MinBitrate, max(target, int(factor*float64(base))))
			if (l.bloated || proven >= int(linkBroke*float64(l.allowed))) && now.Sub(l.brokeAt) > linkFalls {
				l.broke, l.brokeAt = base, now
			}
		}

	case delayCongested:
		l.recoveredAt = now
		allowed = l.allowed
		if l.slot != l.lastDropSlot {
			l.lastDropSlot = l.slot
			base := min(l.allowed, max(proven, target))
			allowed = max(display.MinBitrate, max(target, int(linkStep*float64(base))))
			if now.Sub(l.brokeAt) > linkFalls {
				l.broke, l.brokeAt = base, now
			}
		}

	case target < l.allowed:
		if l.overusing && !l.heldDip {
			l.heldDip = true
			l.overusing = false
			l.recoveredAt = now
			allowed = max(target, int(linkStep*float64(l.allowed)))
		} else if cleanActive && l.allowed < display.DefaultBitrate {
			allowed = l.stepRecovery(l.allowed, now)
		} else {
			allowed = l.allowed
			l.recoveredAt = now
		}

	default:
		l.heldDip = false
		l.overusing = false
		allowed = min(target, max(l.allowed, proven))
		if allowed < display.DefaultBitrate && cleanActive {
			allowed = l.stepRecovery(allowed, now)
		} else {
			l.recoveredAt = now
		}
	}

	if l.broke > 0 && now.Sub(l.brokeAt) < linkForget {
		allowed = min(allowed, int(linkWary*float64(l.broke)))
	}
	l.allowed = allowed
	return allowed
}

func (l *link) stepRecovery(base int, now time.Time) int {
	if l.recoveredAt.IsZero() {
		l.recoveredAt = now
		return base
	}
	elapsed := now.Sub(l.recoveredAt)
	if elapsed < linkRecoverStep {
		return base
	}
	l.recoveredAt = now
	grown := int(float64(base) * math.Pow(1+linkRecoverRate, elapsed.Seconds()))
	return min(display.DefaultBitrate, max(base, grown))
}
