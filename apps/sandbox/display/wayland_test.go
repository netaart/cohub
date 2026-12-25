//go:build linux && !android

package display

import (
	"bytes"
	"image/color"
	"log/slog"
	"strings"
	"testing"
)

func TestAutoPrefersWaylandOverXWayland(t *testing.T) {
	t.Setenv("DISPLAY", ":1")
	t.Setenv("WAYLAND_DISPLAY", "wayland-none")
	t.Setenv("XDG_RUNTIME_DIR", t.TempDir())
	if _, err := DialerFor("auto", Consent{}, slog.Default()); err == nil || !strings.Contains(err.Error(), "Wayland") {
		t.Fatalf("got %v, want a Wayland error", err)
	}
}

func TestWaylandStillsAreUpright(t *testing.T) {
	// Two pixels wide, one high: red, then blue, with the stride padded.
	buffer := waylandBuffer{waylandFormat: waylandFormat{code: 1, width: 2, height: 1, stride: 12}, data: []byte{0, 0, 255, 0, 255, 0, 0, 0, 9, 9, 9, 9}}
	red, blue := color.RGBA{255, 0, 0, 255}, color.RGBA{0, 0, 255, 255}
	for transform, first := range []color.RGBA{red, red, blue, blue, blue, red, red, blue} {
		img := buffer.image(transform, false)
		size, last := img.Bounds().Max, blue
		if first == blue {
			last = red
		}
		if upright := size.X > size.Y; upright != (transform%2 == 0) || img.At(0, 0) != first || img.At(size.X-1, size.Y-1) != last {
			t.Errorf("transform %d: got %v from %v to %v", transform, size, img.At(0, 0), img.At(size.X-1, size.Y-1))
		}
	}
}

func TestWaylandVideoLeavesOutThePadding(t *testing.T) {
	picture := waylandPicture{waylandBuffer: &waylandBuffer{waylandFormat: waylandFormat{width: 1, height: 2, stride: 8}, data: []byte{1, 2, 3, 0, 9, 9, 9, 9, 4, 5, 6, 0, 9, 9, 9, 9}}}
	var raw bytes.Buffer
	if err := picture.writeTo(&raw); err != nil || !bytes.Equal(raw.Bytes(), []byte{1, 2, 3, 0, 4, 5, 6, 0}) {
		t.Fatalf("wrote %v: %v", raw.Bytes(), err)
	}
}
