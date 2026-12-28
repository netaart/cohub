package rtc

import (
	"testing"
	"time"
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
	lost := now.Add(time.Second)
	l.estimated(200_000, 0.2)
	if got := l.allow(lost); got != 170_000 {
		t.Errorf("a lossy link allows %d", got)
	}
}

func TestLinkKeepsItsAllowanceWhenAStillScreenSpikesDelay(t *testing.T) {
	var l link
	now := time.Unix(2_000, 0)
	l.estimated(4_000_000, 0)
	l.allow(now)
	l.sent(20_000, now) // 320 kbps while the screen is still
	l.estimated(150_000, 0)
	first := l.allow(now)
	if first < 2_000_000 {
		t.Errorf("a delay spike while idle cut the allowance to %d", first)
	}
	for i := 0; i < 4; i++ {
		if got := l.allow(now); got != first {
			t.Errorf("a held rate fell again to %d", got)
		}
	}
	l.estimated(4_000_000, 0)
	l.allow(now)
	l.estimated(150_000, 0.2)
	if got := l.allow(now); got > 150_000 {
		t.Errorf("loss of 20%% left the allowance at %d", got)
	}
}
