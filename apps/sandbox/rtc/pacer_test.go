package rtc

import (
	"sync"
	"testing"
	"time"

	"github.com/cohub/apps/sandbox/display"
	"github.com/pion/interceptor"
	"github.com/pion/rtcp"
	"github.com/pion/rtp"
)

func TestBucketPacerCapsBurstAfterIdle(t *testing.T) {
	p := newBucketPacer(8_000_000)
	defer p.Close()

	var (
		mu    sync.Mutex
		times []time.Time
	)
	p.AddStream(1, interceptor.RTPWriterFunc(func(_ *rtp.Header, payload []byte, _ interceptor.Attributes) (int, error) {
		mu.Lock()
		times = append(times, time.Now())
		mu.Unlock()
		return len(payload), nil
	}))

	time.Sleep(80 * time.Millisecond)

	payload := make([]byte, outboundMTU)
	const total = 45
	start := time.Now()
	for seq := range uint16(total) {
		if _, err := p.Write(&rtp.Header{Version: 2, SSRC: 1, SequenceNumber: seq}, payload, nil); err != nil {
			t.Fatal(err)
		}
	}

	deadline := time.After(time.Second)
	for {
		mu.Lock()
		got := len(times)
		mu.Unlock()
		if got == total {
			break
		}
		select {
		case <-deadline:
			t.Fatalf("sent %d of %d packets", got, total)
		case <-time.After(2 * time.Millisecond):
		}
	}

	mu.Lock()
	span := times[total-1].Sub(start)
	mu.Unlock()
	if span < 10*time.Millisecond {
		t.Fatalf("sent %d packets in %v after idle; burst was not capped", total, span)
	}
}

func TestBucketPacerDeliversFullSizePacketsAtMinBitrate(t *testing.T) {
	p := newBucketPacer(display.MinBitrate)
	defer p.Close()

	sent := make(chan uint16, 4)
	p.AddStream(7, interceptor.RTPWriterFunc(func(header *rtp.Header, payload []byte, _ interceptor.Attributes) (int, error) {
		sent <- header.SequenceNumber
		return len(payload), nil
	}))

	payload := make([]byte, outboundMTU)
	for seq := range uint16(3) {
		if _, err := p.Write(&rtp.Header{Version: 2, SSRC: 7, SequenceNumber: seq}, payload, nil); err != nil {
			t.Fatal(err)
		}
	}

	for want := range uint16(3) {
		select {
		case got := <-sent:
			if got != want {
				t.Fatalf("packet order: got %d, want %d", got, want)
			}
		case <-time.After(500 * time.Millisecond):
			t.Fatalf("packet %d stalled at minimum bitrate", want)
		}
	}
}

func TestBucketPacerHonorsEncoderFloorWhenEstimateCollapses(t *testing.T) {
	p := newBucketPacer(8_000_000)
	defer p.Close()

	done := make(chan struct{})
	var count int
	const total = 20
	p.AddStream(3, interceptor.RTPWriterFunc(func(_ *rtp.Header, payload []byte, _ interceptor.Attributes) (int, error) {
		count++
		if count == total {
			close(done)
		}
		return len(payload), nil
	}))

	p.SetFloor(6_800_000)
	p.SetTargetBitrate(display.MinBitrate)

	payload := make([]byte, outboundMTU)
	start := time.Now()
	for seq := range uint16(total) {
		if _, err := p.Write(&rtp.Header{Version: 2, SSRC: 3, SequenceNumber: seq}, payload, nil); err != nil {
			t.Fatal(err)
		}
	}

	select {
	case <-done:
		if took := time.Since(start); took > 150*time.Millisecond {
			t.Fatalf("floor-protected pacer took %v for %d packets", took, total)
		}
	case <-time.After(300 * time.Millisecond):
		t.Fatal("collapsed raw BWE choked packets below the encoder floor")
	}
}

func TestPacedEstimatorIgnoresReorderedAndSparseTWCCLossAndExpiresStaleLoss(t *testing.T) {
	var e pacedEstimator
	now := time.Unix(10_000, 0)

	e.observeRTCP([]rtcp.Packet{&rtcp.TransportLayerCC{
		BaseSequenceNumber: 1,
		PacketStatusCount:  3,
		PacketChunks: []rtcp.PacketStatusChunk{&rtcp.StatusVectorChunk{
			SymbolSize: rtcp.TypeTCCSymbolSizeOneBit,
			SymbolList: []uint16{rtcp.TypeTCCPacketReceivedSmallDelta, rtcp.TypeTCCPacketNotReceived, rtcp.TypeTCCPacketReceivedSmallDelta},
		}},
	}}, now)
	if got := e.lossRate(now); got != 0 {
		t.Fatalf("sparse idle packet loss reported %v, want 0", got)
	}

	now = now.Add(time.Second)
	symbols := make([]uint16, 20)
	for i := range symbols {
		symbols[i] = rtcp.TypeTCCPacketReceivedSmallDelta
	}
	for _, idx := range []int{4, 7, 11, 15} {
		symbols[idx] = rtcp.TypeTCCPacketNotReceived
	}
	e.observeRTCP([]rtcp.Packet{&rtcp.TransportLayerCC{
		BaseSequenceNumber: 100,
		PacketStatusCount:  20,
		PacketChunks:       []rtcp.PacketStatusChunk{&rtcp.StatusVectorChunk{SymbolSize: rtcp.TypeTCCSymbolSizeOneBit, SymbolList: symbols}},
	}}, now)
	if got := e.lossRate(now); got != 0.2 {
		t.Fatalf("loss before reorder recovery = %v, want 0.2", got)
	}

	now = now.Add(40 * time.Millisecond)
	e.observeRTCP([]rtcp.Packet{&rtcp.TransportLayerCC{
		BaseSequenceNumber: 100,
		PacketStatusCount:  20,
		PacketChunks: []rtcp.PacketStatusChunk{&rtcp.RunLengthChunk{
			PacketStatusSymbol: rtcp.TypeTCCPacketReceivedSmallDelta,
			RunLength:          20,
		}},
	}}, now)
	if got := e.lossRate(now); got != 0 {
		t.Fatalf("reordered packets healed in next TWCC report still showed loss %v", got)
	}

	now = now.Add(time.Second)
	e.observeRTCP([]rtcp.Packet{&rtcp.TransportLayerCC{
		BaseSequenceNumber: 200,
		PacketStatusCount:  20,
		PacketChunks: []rtcp.PacketStatusChunk{
			&rtcp.RunLengthChunk{PacketStatusSymbol: rtcp.TypeTCCPacketReceivedSmallDelta, RunLength: 15},
			&rtcp.RunLengthChunk{PacketStatusSymbol: rtcp.TypeTCCPacketNotReceived, RunLength: 5},
		},
	}}, now)
	if got := e.lossRate(now); got != 0.25 {
		t.Fatalf("sustained TWCC loss = %v, want 0.25", got)
	}
	if got := e.lossRate(now.Add(twccLossWindow + 10*time.Millisecond)); got != 0 {
		t.Fatalf("expired TWCC loss lingered at %v", got)
	}
}
