package display

import (
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"net"
	"testing"
	"time"
)

func TestQualityGivesUpWhatItCanDoWithout(t *testing.T) {
	for _, c := range []struct {
		quality Quality
		bitrate int
		want    picture
	}{
		{QualityAuto, 1_000_000, picture{1920, 30}},
		{QualityAuto, 450_000, picture{1920, 15}},
		{QualityAuto, 300_000, picture{1280, 20}},
		{QualitySharp, 300_000, picture{1920, 10}},
		{QualitySharp, 200_000, picture{1280, 15}},
		{QualitySmooth, 5_000_000, picture{1280, 30}},
		{QualitySmooth, 300_000, picture{960, 30}},
	} {
		if got := c.quality.fit(c.bitrate, DefaultFPS, 1920, 1080); got != c.want {
			t.Errorf("%s at %d: got %+v, want %+v", c.quality, c.bitrate, got, c.want)
		}
	}
	if now := (picture{1280, 20}); QualityAuto.next(now, 450_000, DefaultFPS, 1920, 1080) != now {
		t.Error("a link that barely carries a better picture gets it")
	}
}

func TestLastViewerToChooseQualityDecides(t *testing.T) {
	updates := make(chan StreamControl, 16)
	hub := NewHub(func(ctx context.Context) (io.ReadWriteCloser, error) {
		local, remote := net.Pipe()
		go func() {
			conn, err := NewProviderConn(remote, "fake")
			if err != nil {
				return
			}
			_ = conn.SetDisplays([]Info{{ID: "main", Width: 1920, Height: 1080, Stream: true, Quality: true}})
			_ = conn.Serve(ctx, func(_ context.Context, method string, raw json.RawMessage) (any, error) {
				if method == "stream.update" {
					var update StreamControl
					_ = json.Unmarshal(raw, &update)
					updates <- update
				}
				return nil, nil
			})
		}()
		return local, nil
	}, slog.New(slog.DiscardHandler))
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	go hub.Run(ctx)
	for len(hub.Displays()) == 0 && ctx.Err() == nil {
		time.Sleep(5 * time.Millisecond)
	}
	var viewers [2]*Subscriber
	for i, user := range []string{"ada", "bob"} {
		var err error
		if viewers[i], err = hub.Subscribe(ctx, "main", Viewer{UserID: user}); err != nil {
			t.Fatal(err)
		}
		viewers[i].SetBitrate(5_000_000)
	}
	expect := func(edge int) {
		t.Helper()
		for {
			select {
			case update := <-updates:
				if update.MaxSize == edge {
					return
				}
			case <-ctx.Done():
				t.Fatalf("the encoder was never asked for %d", edge)
			}
		}
	}
	chosen := time.Now()
	viewers[0].SetQuality(QualitySmooth, chosen)
	expect(1280)
	viewers[1].SetQuality(QualitySharp, chosen.Add(time.Second))
	expect(1920)
}
