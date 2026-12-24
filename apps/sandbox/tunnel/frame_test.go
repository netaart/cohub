package tunnel

import (
	"bytes"
	"encoding/hex"
	"encoding/json"
	"os"
	"reflect"
	"testing"
)

type relayFixture struct {
	Binary []struct {
		Name       string `json:"name"`
		Kind       byte   `json:"kind"`
		ID         string `json:"id"`
		PayloadHex string `json:"payloadHex"`
		FrameHex   string `json:"frameHex"`
	} `json:"binary"`
	InvalidBinary []struct {
		Name     string `json:"name"`
		FrameHex string `json:"frameHex"`
	} `json:"invalidBinary"`
	Text []json.RawMessage `json:"text"`
}

func loadFixture(t *testing.T) relayFixture {
	t.Helper()
	raw, err := os.ReadFile("../../../packages/protocol/fixtures/relay.json")
	if err != nil {
		t.Fatal(err)
	}
	var fixture relayFixture
	if err := json.Unmarshal(raw, &fixture); err != nil {
		t.Fatal(err)
	}
	return fixture
}

func mustHex(t *testing.T, value string) []byte {
	t.Helper()
	out, err := hex.DecodeString(value)
	if err != nil {
		t.Fatal(err)
	}
	return out
}

func TestBinaryFramesMatchFixture(t *testing.T) {
	fixture := loadFixture(t)
	for _, item := range fixture.Binary {
		t.Run(item.Name, func(t *testing.T) {
			payload := mustHex(t, item.PayloadHex)
			frame, err := encodeBinary(item.Kind, item.ID, payload)
			if err != nil {
				t.Fatal(err)
			}
			if got := hex.EncodeToString(frame); got != item.FrameHex {
				t.Fatalf("encoded %s, want %s", got, item.FrameHex)
			}
			kind, id, decoded, err := decodeBinary(mustHex(t, item.FrameHex))
			if err != nil || kind != item.Kind || id != item.ID || !bytes.Equal(decoded, payload) {
				t.Fatalf("decoded kind=%d id=%q payload=%x err=%v", kind, id, decoded, err)
			}
		})
	}
	for _, item := range fixture.InvalidBinary {
		t.Run(item.Name, func(t *testing.T) {
			if _, _, _, err := decodeBinary(mustHex(t, item.FrameHex)); err == nil {
				t.Fatal("expected an error")
			}
		})
	}
}

func TestTextFramesRoundTrip(t *testing.T) {
	fixture := loadFixture(t)
	for _, raw := range fixture.Text {
		var probe struct {
			T string `json:"t"`
		}
		if json.Unmarshal(raw, &probe) == nil && probe.T == "hres" {
			var head responseHead
			if err := json.Unmarshal(raw, &head); err != nil || head.Status == 0 {
				t.Fatalf("hres does not fit the response head: %v", err)
			}
			continue
		}
		frame, err := parseFrame(raw)
		if err != nil {
			t.Fatalf("parse %s: %v", raw, err)
		}
		switch frame.T {
		case "hreq", "wopen":
			if frame.ID == "" || len(frame.Scope) == 0 || (frame.Space == "") != (frame.Scope[0] == "ports:public") || frame.Path == "" {
				t.Fatalf("lost routing fields of %s: %+v", raw, frame)
			}
			continue
		case "registered":
			if frame.Proto != Protocol || frame.Window <= 0 {
				t.Fatalf("lost registration fields of %s: %+v", raw, frame)
			}
			continue
		}
		encoded, err := json.Marshal(frame)
		if err != nil {
			t.Fatal(err)
		}
		var want, got map[string]interface{}
		_ = json.Unmarshal(raw, &want)
		_ = json.Unmarshal(encoded, &got)
		if !reflect.DeepEqual(want, got) {
			t.Fatalf("round trip changed %s into %s", raw, encoded)
		}
	}
}
