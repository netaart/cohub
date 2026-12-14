package rpc

import (
	"bytes"
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
)

func TestReadChunk(t *testing.T) {
	root := setupProcRoot(t)
	d := newTreeDispatcher(t, root)
	path := filepath.Join(root, "video.mp4")
	data := make([]byte, 10*1024*1024+3)
	copy(data[len(data)-3:], []byte{0xff, 0, 7})
	if err := os.WriteFile(path, data, 0o600); err != nil {
		t.Fatal(err)
	}
	_, result := d.Handle(mutationRequest(t, "fs.stat", fsStatParams{Path: "video.mp4"}), "api")
	stat, failure := outcome(result)
	if failure != nil {
		t.Fatalf("fs.stat: %v", failure)
	}
	version, _ := stat.(map[string]any)["readVersion"].(string)
	if version == "" {
		t.Fatal("missing file version")
	}
	read := func(length int) any {
		_, result := d.Handle(mutationRequest(t, "fs.readChunk", map[string]any{
			"path": "video.mp4", "version": version, "offset": len(data) - 3, "length": length,
		}), "api")
		return result
	}
	chunk, failure := outcome(read(3))
	encoded, _ := json.Marshal(chunk)
	var got struct{ ContentBase64 []byte }
	if failure != nil || json.Unmarshal(encoded, &got) != nil || !bytes.Equal(got.ContentBase64, data[len(data)-3:]) {
		t.Fatalf("chunk = %s, error = %v", encoded, failure)
	}
	if code := failureCode(t, read(4)); code != "BAD_REQUEST" {
		t.Fatalf("past EOF: %s", code)
	}
	if err := os.Truncate(path, 0); err != nil {
		t.Fatal(err)
	}
	if code := failureCode(t, read(3)); code != "CONFLICT" {
		t.Fatalf("changed file: %s", code)
	}
}
