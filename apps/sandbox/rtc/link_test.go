package rtc

import (
	"testing"
	"time"

	"github.com/cohub/apps/sandbox/display"
)

func TestLinkOnlyTrustsAnEstimateItTried(t *testing.T) {
	var l link
	now := time.Unix(1_000, 0)
	allow := func(estimate int, now time.Time) int {
		l.estimated(estimate, 0)
		return l.allow(now)
	}
	allow(500_000, now)
	if got := allow(5_000_000, now); got > 500_000 {
		t.Errorf("a still screen raised the rate to %d", got)
	}
	l.sent(50_000, now) // 800 kbps over a slot
	if got := allow(5_000_000, now); got != 1_200_000 {
		t.Errorf("sending 800 kbps allows %d", got)
	}
	if got := allow(200_000, now); got != 1_020_000 {
		t.Errorf("one lossless delay spike cut the rate to %d", got)
	}
	if got := allow(200_000, now); got != 1_020_000 {
		t.Errorf("a held rate fell again to %d", got)
	}
	// Sustained heavy loss steps the allowance down slot by slot instead of
	// holding forever.
	var got int
	for range 8 {
		now = now.Add(linkSlot)
		l.sent(50_000, now)
		l.estimated(200_000, 0.5)
		got = l.allow(now)
	}
	if got > 200_000 {
		t.Errorf("sustained loss left allowance at %d", got)
	}
}

func TestLinkKeepsItsAllowanceWhenAStillScreenSpikesDelay(t *testing.T) {
	var l link
	now := time.Unix(2_000, 0)
	l.estimated(4_000_000, 0)
	l.allow(now)
	l.sent(20_000, now)
	l.estimated(150_000, 0)
	first := l.allow(now)
	if first < 2_000_000 {
		t.Errorf("a delay spike while idle cut the allowance to %d", first)
	}
	for range 4 {
		if got := l.allow(now); got != first {
			t.Errorf("a held rate fell again to %d", got)
		}
	}
}

func TestLinkStaysSharpDuringRapidClickBurstsOnLowRTTLink(t *testing.T) {
	var l link
	now := time.Unix(3_000, 0)
	l.observeRTT(8 * time.Millisecond)
	l.estimated(initialEstimate, 0)
	start := l.allow(now)

	now = now.Add(2 * time.Second)
	l.sent(800, now)
	l.estimated(150_000, 0.5)
	if got := l.allow(now); got < int(linkStep*float64(start)) {
		t.Fatalf("single lost packet while idle collapsed allowance to %d", got)
	}

	now = now.Add(linkSlot)
	l.sent(40_000, now)
	l.estimatedUsage(220_000, 0, false)
	if got := l.allow(now); got < 6_000_000 {
		t.Fatalf("non-overuse estimate clamp cut allowance to %d", got)
	}

	for click := range 20 {
		now = now.Add(linkSlot)
		l.observeRTT(12 * time.Millisecond)
		l.sent(60_000, now)
		loss := 0.0
		if click == 5 {
			loss = 0.15
		}
		l.estimated(200_000, loss)
		if got := l.allow(now); got < 6_000_000 {
			t.Fatalf("click %d: low-RTT direct link collapsed to %d (started at %d)", click, got, start)
		}
	}
}

func TestLinkStepsDownUnderBufferbloatAndRecoversToDefaultBitrate(t *testing.T) {
	var l link
	now := time.Unix(5_000, 0)
	l.observeRTT(20 * time.Millisecond)
	l.estimated(2_000_000, 0)
	l.allow(now)

	for range 8 {
		now = now.Add(linkSlot)
		l.observeRTT(110 * time.Millisecond)
		l.sent(80_000, now)
		l.estimated(400_000, 0.25)
		l.allow(now)
	}
	if l.allowed > 500_000 {
		t.Fatalf("congested link stayed too high: %d", l.allowed)
	}

	now = now.Add(linkForget + time.Second)
	raw := 350_000
	var got int
	for range 16 {
		now = now.Add(linkSlot)
		l.observeRTT(22 * time.Millisecond)
		l.sent(15_000, now)
		raw = int(float64(raw) * 1.04)
		l.estimated(raw, 0)
		got = l.allow(now)
	}
	if got < display.DefaultBitrate/2 {
		t.Fatalf("clean recovery stalled at %d", got)
	}
}
