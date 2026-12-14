package rpc

import (
	"encoding/json"
	"fmt"
	"os"

	"github.com/cohub/apps/sandbox/protocol"
)

func readVersion(info os.FileInfo) string {
	ctime, _ := fileCtimeMs(info)
	return fmt.Sprintf("%d:%d:%d", info.Size(), info.ModTime().UnixNano(), ctime)
}

func (d *Dispatcher) handleFSReadChunk(request protocol.RPCRequest) any {
	var params struct {
		Path    string `json:"path"`
		Version string `json:"version"`
		Offset  int64  `json:"offset"`
		Length  int    `json:"length"`
	}
	if err := json.Unmarshal(request.Params, &params); err != nil || params.Offset < 0 || params.Length <= 0 || params.Length > 1024*1024 {
		return d.failed(request, "", "BAD_REQUEST", "invalid file range")
	}
	file, info, failure := d.OpenFile(params.Path)
	if failure != nil {
		return d.failed(request, "", failure.Code, failure.Message)
	}
	defer file.Close()
	if !info.Mode().IsRegular() {
		return d.failed(request, "", "NOT_FILE", "expected a regular file")
	}
	if readVersion(info) != params.Version {
		return d.failed(request, "", "CONFLICT", "file changed during download")
	}
	if int64(params.Length) > info.Size()-params.Offset {
		return d.failed(request, "", "BAD_REQUEST", "range exceeds file size")
	}
	data := make([]byte, params.Length)
	if _, err := file.ReadAt(data, params.Offset); err != nil {
		return d.failed(request, "", "IO_ERROR", err.Error())
	}
	after, err := file.Stat()
	if err != nil || readVersion(after) != params.Version {
		return d.failed(request, "", "CONFLICT", "file changed during download")
	}
	return map[string]any{"contentBase64": data}
}
