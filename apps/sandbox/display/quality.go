package display

import (
	"math"
	"time"
)

// Quality is what a viewer would rather keep when the link cannot carry
// everything: sharp keeps the resolution, smooth the frame rate.
type Quality string

const (
	QualityAuto   Quality = "auto"
	QualitySharp  Quality = "sharp"
	QualitySmooth Quality = "smooth"
)

func (q Quality) Valid() bool {
	return qualities[string(q)]
}

const (
	// Fewer bits for a pixel than this and scrolling text falls apart into
	// blocks. Above it, a smaller picture or fewer frames only make it worse.
	bitsPerPixel = 0.0125
	// A better picture has to fit with this much to spare, so that it lasts.
	qualityHeadroom = 1.6
	// After it got worse, it stays that way at least this long.
	pictureHold = 10 * time.Second
)

var (
	pictureEdges = []int{DefaultMaxSize, 1280, 960, 640}
	pictureRates = []int{MaxFPS, DefaultFPS, 20, 15, 10}
)

// picture is what an encoder is asked for: the longest edge and frame rate.
type picture struct{ edge, fps int }

func (p picture) better(than picture) bool {
	return p.edge > than.edge || p.edge == than.edge && p.fps > than.fps
}

// fit gives up frames down to what the quality can do without, then pixels.
func (q Quality) fit(bitrate, maxFPS, width, height int) picture {
	edges, least := pictureEdges, 15
	switch q {
	case QualitySharp:
		least = 10
	case QualitySmooth:
		edges, least = pictureEdges[1:], DefaultFPS
	}
	least = min(least, maxFPS)
	best := picture{fps: pictureRates[len(pictureRates)-1]}
	for _, edge := range edges {
		w, h := fitSize(width, height, edge)
		affordable := float64(bitrate) / (bitsPerPixel * math.Max(1, float64(w*h)))
		best.edge = edge
		for _, rate := range pictureRates {
			if rate <= maxFPS && float64(rate) <= affordable {
				best.fps = rate
				break
			}
		}
		if best.fps >= least && affordable >= float64(least) {
			break
		}
	}
	return best
}

// next is fit, but moves up from now only with headroom.
func (q Quality) next(now picture, bitrate, maxFPS, width, height int) picture {
	wanted := q.fit(bitrate, maxFPS, width, height)
	if !wanted.better(now) {
		return wanted
	}
	if sure := q.fit(int(float64(bitrate)/qualityHeadroom), maxFPS, width, height); sure.better(now) {
		return sure
	}
	return picture{edge: now.edge, fps: min(now.fps, maxFPS)}
}
