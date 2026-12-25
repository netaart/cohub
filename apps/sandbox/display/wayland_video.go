//go:build linux && !android

package display

import (
	"context"
	"fmt"
	"io"
	"os/exec"
	"strconv"
	"time"
)

const (
	waylandRetry = 250 * time.Millisecond
	// waylandLead is how long before a picture is due it is asked for, since the
	// compositor hands it out with the next one it draws.
	waylandLead = 17 * time.Millisecond
)

// waylandPixels names ffmpeg's layout of a wl_shm format.
var waylandPixels = map[uint32]string{
	0: "bgr0", 1: "bgr0",
	0x34324241: "rgb0", 0x34324258: "rgb0",
	0x34324152: "0bgr", 0x34325852: "0bgr",
	0x34324142: "0rgb", 0x34325842: "0rgb",
	0x30335241: "x2rgb10le", 0x30335258: "x2rgb10le",
	0x30334241: "x2bgr10le", 0x30334258: "x2bgr10le",
}

// nativeEncoder has ffmpeg encode the pictures the compositor draws, each
// once the screen changed. They reach it as they lie in the shared memory.
func (s *waylandScreen) nativeEncoders() []*videoEncoder {
	f := findFFmpeg()
	if f == nil || !s.captures() {
		return nil
	}
	return []*videoEncoder{{name: "ffmpeg", command: func(ctx context.Context, fps, bitrate, maxSize int) (*encoderRun, error) {
		capture := &waylandCapture{screen: s, pointer: true}
		first, err := capture.next(ctx, false)
		if err != nil {
			capture.close()
			return nil, err
		}
		pixels, width, height := first.video()
		cmd := exec.CommandContext(ctx, f.path, f.encodeArgs([]string{
			"-use_wallclock_as_timestamps", "1", "-f", "rawvideo", "-framerate", strconv.Itoa(fps), "-pix_fmt", pixels,
			"-video_size", fmt.Sprintf("%dx%d", width, height), "-i", "pipe:0",
		}, "", fps, bitrate, maxSize)...)
		return &encoderRun{Cmd: cmd, close: capture.close, feed: func(ctx context.Context, to io.Writer) error {
			return capture.feed(ctx, to, first, time.Second/time.Duration(fps))
		}}, nil
	}}}
}

// feed writes first and then every change, at most one each interval, and
// repeats the last one often enough for key frames. While it writes one
// picture, the compositor already draws the next into the other buffer.
func (c *waylandCapture) feed(ctx context.Context, to io.Writer, first waylandPicture, interval time.Duration) error {
	ctx, cancel := context.WithCancel(ctx)
	type result struct {
		picture waylandPicture
		err     error
	}
	results, taking := make(chan result, 1), false
	defer func() {
		cancel()
		if taking {
			<-results
		}
	}()
	take := func(wait time.Duration, changed bool) {
		taking = true
		go func() {
			if !pause(ctx, wait) {
				results <- result{err: ctx.Err()}
				return
			}
			picture, err := c.next(ctx, changed)
			results <- result{picture, err}
		}()
	}
	repeat := time.NewTimer(0)
	defer repeat.Stop()
	for last := first; ; {
		if !taking {
			take(interval-waylandLead, true)
		}
		due := time.Now().Add(interval)
		if err := last.writeTo(to); err != nil {
			return err
		}
		repeat.Reset(stillFrameSeconds * time.Second)
		for waiting := true; waiting; {
			select {
			case <-ctx.Done():
				return ctx.Err()
			case <-repeat.C:
				waiting = false
			case taken := <-results:
				taking = false
				if taken.err != nil {
					// As while the output is off; any picture after that is news.
					take(waylandRetry, false)
					continue
				}
				if taken.picture.waylandFormat != first.waylandFormat || taken.picture.transform != first.transform || taken.picture.inverted != first.inverted {
					return errPictureChanged
				}
				if !pause(ctx, time.Until(due)) {
					return ctx.Err()
				}
				last, waiting = taken.picture, false
			}
		}
	}
}

func pause(ctx context.Context, wait time.Duration) bool {
	if wait > 0 {
		select {
		case <-ctx.Done():
		case <-time.After(wait):
		}
	}
	return ctx.Err() == nil
}

func (p waylandPicture) upright() bool { return p.transform == 0 && !p.inverted }

// video tells how writeTo lays the picture out.
func (p waylandPicture) video() (pixels string, width, height int) {
	if p.upright() {
		return waylandPixels[p.code], int(p.width), int(p.height)
	}
	width, height = waylandOutput{width: int(p.width), height: int(p.height), transform: p.transform}.size()
	return "rgba", width, height
}

func (p waylandPicture) writeTo(to io.Writer) error {
	if !p.upright() {
		_, err := to.Write(p.image().Pix)
		return err
	}
	row, stride := int(p.width)*4, int(p.stride)
	if row == stride {
		_, err := to.Write(p.data[:stride*int(p.height)])
		return err
	}
	for y := range int(p.height) {
		if _, err := to.Write(p.data[y*stride:][:row]); err != nil {
			return err
		}
	}
	return nil
}
