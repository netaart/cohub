package rtc

import "time"

// stillSize is how large and how sharp a still is.
type stillSize struct{ edge, quality int }

// stillSizes go from the sharpest to the one for the slowest link.
var stillSizes = []stillSize{{1600, 60}, {1280, 55}, {960, 50}, {720, 45}, {540, 40}}

const (
	smallestStill     = 4 // goes first, to show something at once and to measure the link
	usualStill        = 1
	slowLinkStill     = 3
	maxInFlight       = 2
	maxInFlightBytes  = 600 << 10
	lostAfter         = 3 * time.Second
	slowDelivery      = 900 * time.Millisecond
	fastDelivery      = 300 * time.Millisecond
	largestRoundTrip  = 400 * time.Millisecond
	stepDownInterval  = 2 * time.Second
	stepUpAfter       = 5 * time.Second
	roundTripsKept    = 16
	deliverySmoothing = 0.3
)

type sentStill struct {
	at    time.Time
	bytes int
}

// stillFlow keeps stills fresh on a slow link, as alma's screen does (MIT,
// https://github.com/yetone/alma): the viewer acknowledges each one it drew,
// few are on their way at a time so the next is always the newest, and their
// size follows how long they take.
type stillFlow struct {
	inFlight  map[uint32]sentStill
	bytes     int
	size      int
	delivery  time.Duration // smoothed
	recent    []time.Duration
	changedAt time.Time
	fastSince time.Time
}

func newStillFlow() *stillFlow {
	return &stillFlow{inFlight: map[uint32]sentStill{}, size: smallestStill}
}

func (f *stillFlow) sent(id uint32, bytes int, now time.Time) {
	f.inFlight[id] = sentStill{at: now, bytes: bytes}
	f.bytes += bytes
}

func (f *stillFlow) acknowledged(id uint32, now time.Time) {
	still, ok := f.inFlight[id]
	if !ok {
		return
	}
	f.forget(id)
	f.took(now.Sub(still.at), now)
}

func (f *stillFlow) forget(id uint32) {
	f.bytes -= f.inFlight[id].bytes
	delete(f.inFlight, id)
}

// roundTrip is the link's own delay, which says nothing about its width.
func (f *stillFlow) roundTrip() time.Duration {
	least := largestRoundTrip
	for _, took := range f.recent {
		least = min(least, took)
	}
	return least
}

func (f *stillFlow) took(took time.Duration, now time.Time) {
	if f.recent = append(f.recent, took); len(f.recent) > roundTripsKept {
		f.recent = f.recent[1:]
	}
	if f.delivery == 0 {
		f.delivery = took
	} else {
		f.delivery += time.Duration(deliverySmoothing * float64(took-f.delivery))
	}
	own := f.delivery - f.roundTrip()
	if len(f.recent) == 1 {
		f.size, f.changedAt = usualStill, now
		if own > fastDelivery {
			f.size = slowLinkStill
		}
		return
	}
	switch {
	case own > slowDelivery:
		f.fastSince = time.Time{}
		if f.size < len(stillSizes)-1 && now.Sub(f.changedAt) > stepDownInterval {
			f.size, f.changedAt = f.size+1, now
		}
	case own > fastDelivery:
		f.fastSince = time.Time{}
	case f.fastSince.IsZero():
		f.fastSince = now
	case f.size > 0 && now.Sub(f.fastSince) > stepUpAfter && now.Sub(f.changedAt) > stepUpAfter:
		f.size, f.changedAt, f.fastSince = f.size-1, now, now
	}
}

// ready tells whether another still may go, or how long until one counts as lost.
func (f *stillFlow) ready(now time.Time) (bool, time.Duration) {
	wait := lostAfter
	for id, still := range f.inFlight {
		if left := lostAfter - now.Sub(still.at); left > 0 {
			wait = min(wait, left)
			continue
		}
		f.forget(id)
		f.took(lostAfter, now)
	}
	most := maxInFlight
	if len(f.recent) == 0 || f.delivery-f.roundTrip() > slowDelivery/2 {
		most = 1
	}
	return len(f.inFlight) < most && f.bytes < maxInFlightBytes, wait
}
