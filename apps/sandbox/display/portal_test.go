//go:build linux && !android

package display

import (
	"bytes"
	"context"
	"image/color"
	"io"
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestPortalPermissionIsReplacedWhole(t *testing.T) {
	path := filepath.Join(t.TempDir(), "cohub", "screen")
	for _, token := range []string{"first", "second"} {
		if err := writePortalToken(path, token); err != nil || readPortalToken(path) != token {
			t.Fatalf("kept %q: %v", readPortalToken(path), err)
		}
	}
	if info, err := os.Stat(path); err != nil || info.Mode().Perm() != 0o600 {
		t.Fatalf("%v %v", info.Mode(), err)
	}
	for range 2 {
		if err := writePortalToken(path, ""); err != nil {
			t.Fatal(err)
		}
	}
	if left, _ := os.ReadDir(filepath.Dir(path)); len(left) != 0 {
		t.Fatalf("left %v behind", left)
	}
}

// y4mPictures writes 2x1 pictures, each of one brightness.
func y4mPictures(to io.Writer, header bool, levels ...byte) {
	if header {
		_, _ = io.WriteString(to, "YUV4MPEG2 W2 H1 Ip F0:1 C444\n")
	}
	for _, level := range levels {
		_, _ = to.Write(append([]byte("FRAME\n"), level, level, 128, 128, 128, 128))
	}
}

func TestStillsFromVideoAreNeverOld(t *testing.T) {
	stills := &portalStills{changed: make(chan struct{})}
	branch, takeBack, err := stills.lend()
	if err != nil {
		t.Fatal(err)
	}
	y4mPictures(branch, true, 10, 200) // one the pipeline held since before, and the newest
	level := func() color.Gray {
		t.Helper()
		picture, err := stills.take(context.Background())
		if err != nil {
			t.Fatal(err)
		}
		return color.GrayModel.Convert(picture.At(1, 0)).(color.Gray)
	}
	if got := level(); got.Y != 200 {
		t.Fatalf("got the picture from before: %v", got)
	}
	y4mPictures(branch, false, 90)
	time.Sleep(3 * portalStillInterval)
	if got := level(); got.Y != 90 {
		t.Fatalf("missed the change: %v", got)
	}
	takeBack()
	if stills.source != nil || stills.fresh {
		t.Fatal("still reads from a video that ended")
	}
}

func TestWaylandPicturesReachFFmpegTight(t *testing.T) {
	picture := waylandPicture{waylandBuffer: &waylandBuffer{waylandFormat: waylandFormat{code: 1, width: 1, height: 2, stride: 8}, data: []byte{1, 2, 3, 0, 9, 9, 9, 9, 4, 5, 6, 0, 9, 9, 9, 9}}}
	var raw bytes.Buffer
	if err := picture.writeTo(&raw); err != nil || !bytes.Equal(raw.Bytes(), []byte{1, 2, 3, 0, 4, 5, 6, 0}) {
		t.Fatalf("wrote %v: %v", raw.Bytes(), err)
	}
	if pixels, width, height := picture.video(); pixels != "bgr0" || width != 1 || height != 2 {
		t.Fatalf("%s %dx%d", pixels, width, height)
	}
	picture.transform = 1
	if pixels, width, height := picture.video(); pixels != "rgba" || width != 2 || height != 1 {
		t.Fatalf("turned: %s %dx%d", pixels, width, height)
	}
}
