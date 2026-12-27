package rtc

import (
	"testing"
	"time"
)

func TestLinkOnlyTrustsAnEstimateItTried(t *testing.T) {
	var l link
	now := time.Unix(1_000, 0)
	allow := func(estimate int, now time.Time) int {
		l.estimated(estimate)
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
	if got := allow(200_000, now); got != 170_000 {
		t.Errorf("a slower link allows %d", got)
	}
	later := now.Add(10 * time.Second)
	l.sent(200_000, later)
	if got := allow(5_000_000, later); got != 960_000 {
		t.Errorf("a rate that just broke the link is tried again: %d", got)
	}
}
