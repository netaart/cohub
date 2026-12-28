package rtc

import (
	"bytes"
	"container/list"
	"io"
	"maps"
	"sync"
	"sync/atomic"
	"time"

	"github.com/pion/interceptor"
	"github.com/pion/interceptor/pkg/cc"
	"github.com/pion/rtp"
)

const (
	pacingInterval = 5 * time.Millisecond
	pacingFactor   = 1.5
	pacingBurst    = 15 * time.Millisecond
)

type pacedPacket struct {
	header     rtp.Header
	payload    []byte
	attributes interceptor.Attributes
}

// pacedEstimator keeps pacer and NACK retransmission budgets at least as high
// as the bitrate link allows the encoder to send when a still-screen delay
// blip lowers the raw BWE target.
type pacedEstimator struct {
	cc.BandwidthEstimator
	pacer *bucketPacer
	floor atomic.Int64
}

func (e *pacedEstimator) rawTargetBitrate() int {
	return e.BandwidthEstimator.GetTargetBitrate()
}

func (e *pacedEstimator) GetTargetBitrate() int {
	return max(e.BandwidthEstimator.GetTargetBitrate(), int(e.floor.Load()))
}

func (e *pacedEstimator) setFloor(bitrate int) {
	e.floor.Store(int64(bitrate))
	e.pacer.SetFloor(bitrate)
}

// bucketPacer paces outgoing RTP packets while capping how much credit an idle
// screen can save up, so the first fast scroll after a pause does not dump a
// whole frame onto the socket at once.
type bucketPacer struct {
	mu      sync.Mutex
	target  int
	floor   int
	rate    float64 // paced bytes per second
	tokens  float64
	last    time.Time
	queue   list.List
	writers map[uint32]interceptor.RTPWriter
	closed  bool

	wake      chan struct{}
	done      chan struct{}
	closeOnce sync.Once
}

func newBucketPacer(initialBitrate int) *bucketPacer {
	now := time.Now()
	p := &bucketPacer{
		target:  max(0, initialBitrate),
		last:    now,
		writers: map[uint32]interceptor.RTPWriter{},
		wake:    make(chan struct{}, 1),
		done:    make(chan struct{}),
	}
	p.rate = pacingFactor * float64(p.target) / 8
	p.tokens = p.burst()
	go p.run()
	return p
}

func (p *bucketPacer) burst() float64 {
	return max(float64(2*outboundMTU), p.rate*pacingBurst.Seconds())
}

func (p *bucketPacer) refill(now time.Time) {
	if elapsed := now.Sub(p.last); elapsed > 0 {
		p.tokens = min(p.burst(), p.tokens+elapsed.Seconds()*p.rate)
		p.last = now
	} else if p.last.IsZero() {
		p.last = now
	}
}

func (p *bucketPacer) updateRateLocked() {
	p.refill(time.Now())
	p.rate = pacingFactor * float64(max(p.target, p.floor)) / 8
	p.tokens = min(p.tokens, p.burst())
}

func (p *bucketPacer) AddStream(ssrc uint32, writer interceptor.RTPWriter) {
	p.mu.Lock()
	p.writers[ssrc] = writer
	p.mu.Unlock()
}

func (p *bucketPacer) SetTargetBitrate(bitrate int) {
	p.mu.Lock()
	p.target = max(0, bitrate)
	p.updateRateLocked()
	p.mu.Unlock()
}

func (p *bucketPacer) SetFloor(bitrate int) {
	p.mu.Lock()
	p.floor = max(0, bitrate)
	p.updateRateLocked()
	hasQueued := p.queue.Len() > 0
	p.mu.Unlock()
	if hasQueued {
		select {
		case p.wake <- struct{}{}:
		default:
		}
	}
}

func (p *bucketPacer) Write(header *rtp.Header, payload []byte, attributes interceptor.Attributes) (int, error) {
	p.mu.Lock()
	if p.closed {
		p.mu.Unlock()
		return 0, io.ErrClosedPipe
	}
	wasEmpty := p.queue.Len() == 0
	p.queue.PushBack(&pacedPacket{
		header:     header.Clone(),
		payload:    bytes.Clone(payload),
		attributes: maps.Clone(attributes),
	})
	p.mu.Unlock()
	if wasEmpty {
		select {
		case p.wake <- struct{}{}:
		default:
		}
	}
	return header.MarshalSize() + len(payload), nil
}

func (p *bucketPacer) run() {
	ticker := time.NewTicker(pacingInterval)
	defer ticker.Stop()
	for {
		select {
		case <-p.done:
			return
		case <-p.wake:
			p.drain(time.Now())
		case now := <-ticker.C:
			p.drain(now)
		}
	}
}

func (p *bucketPacer) drain(now time.Time) {
	for {
		p.mu.Lock()
		p.refill(now)
		front := p.queue.Front()
		if front == nil {
			p.mu.Unlock()
			return
		}
		pkt := front.Value.(*pacedPacket)
		size := pkt.header.MarshalSize() + len(pkt.payload)
		if p.tokens < min(float64(size), p.burst()) {
			p.mu.Unlock()
			return
		}
		p.queue.Remove(front)
		p.tokens -= float64(size)
		writer := p.writers[pkt.header.SSRC]
		p.mu.Unlock()
		if writer != nil {
			_, _ = writer.Write(&pkt.header, pkt.payload, pkt.attributes)
		}
	}
}

func (p *bucketPacer) Close() error {
	p.closeOnce.Do(func() {
		p.mu.Lock()
		p.closed = true
		p.queue.Init()
		p.mu.Unlock()
		close(p.done)
	})
	return nil
}
