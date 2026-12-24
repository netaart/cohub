// Package tunnel connects a machine's sandboxd to the Cohub relay. One
// WebSocket carries every peer stream for the Spaces this machine serves: HTTP
// requests (file reads with ranges, uploads) and bridged WebSockets (agent
// protocol sessions). Frames follow packages/protocol/src/relay; see
// docs/relay.md.
package tunnel

import (
	"encoding/json"
	"errors"
	"unicode/utf8"
)

const (
	Protocol = 1

	KindResponseChunk byte = 1
	KindRequestBody   byte = 2
	KindSocketBinary  byte = 3
	KindSocketText    byte = 4

	DefaultWindow = 1 << 20
	// readLimit fits the largest message a Durable Object accepts (32 MiB) and its frame header.
	readLimit  = 32<<20 + 1024
	Slice      = 256 << 10
	maxIDBytes = 255

	CloseReplaced     = 4000
	CloseUnauthorized = 4401
	CloseRevoked      = 4403
)

// Frame is any JSON text frame; each type uses a subset of the fields.
type Frame struct {
	T       string            `json:"t"`
	ID      string            `json:"id,omitempty"`
	Space   string            `json:"space,omitempty"`
	Scope   []string          `json:"scope,omitempty"`
	Method  string            `json:"method,omitempty"`
	Path    string            `json:"path,omitempty"`
	Headers map[string]string `json:"headers,omitempty"`
	Stream  bool              `json:"stream,omitempty"`
	Pin     *Pin              `json:"pin,omitempty"`
	N       int64             `json:"n,omitempty"`
	Message string            `json:"message,omitempty"`
	// Protocol is the subprotocol the machine's server chose for a WebSocket.
	Protocol string    `json:"protocol,omitempty"`
	Code     int       `json:"code,omitempty"`
	Reason   string    `json:"reason,omitempty"`
	Proto    int       `json:"proto,omitempty"`
	Window   int64     `json:"window,omitempty"`
	Spaces   []Serving `json:"spaces,omitempty"`
	Events   []Event   `json:"events,omitempty"`
}

// Event is a watcher batch of one Space, which the relay hands to Cohub.
type Event struct {
	Space   string      `json:"space"`
	Type    string      `json:"type"`
	Payload interface{} `json:"payload"`
}

// Serving is what a machine reports about one Space it was asked to serve.
type Serving struct {
	SpaceID string `json:"spaceId"`
	Binding string `json:"binding,omitempty"`
	Error   string `json:"error,omitempty"`
}

// Pin binds a file request to the path, and the read to the file version, its
// relay token was issued for.
type Pin struct {
	Path    string `json:"path"`
	Version string `json:"version,omitempty"`
}

type responseHead struct {
	T       string                 `json:"t"`
	ID      string                 `json:"id"`
	Status  int                    `json:"status"`
	Headers map[string]interface{} `json:"headers"`
}

var errBadFrame = errors.New("malformed binary frame")

func encodeBinary(kind byte, id string, payload []byte) ([]byte, error) {
	if len(id) == 0 || len(id) > maxIDBytes {
		return nil, errors.New("stream id must be 1-255 bytes")
	}
	frame := make([]byte, 2+len(id)+len(payload))
	frame[0] = kind
	frame[1] = byte(len(id))
	copy(frame[2:], id)
	copy(frame[2+len(id):], payload)
	return frame, nil
}

func decodeBinary(frame []byte) (kind byte, id string, payload []byte, err error) {
	if len(frame) < 2 {
		return 0, "", nil, errBadFrame
	}
	kind = frame[0]
	if kind < KindResponseChunk || kind > KindSocketText {
		return 0, "", nil, errBadFrame
	}
	idLength := int(frame[1])
	if idLength == 0 || len(frame) < 2+idLength || !utf8.Valid(frame[2:2+idLength]) {
		return 0, "", nil, errBadFrame
	}
	return kind, string(frame[2 : 2+idLength]), frame[2+idLength:], nil
}

func parseFrame(data []byte) (Frame, error) {
	var frame Frame
	if err := json.Unmarshal(data, &frame); err != nil {
		return Frame{}, err
	}
	if frame.T == "" {
		return Frame{}, errors.New("frame has no type")
	}
	return frame, nil
}
