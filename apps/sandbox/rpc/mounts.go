package rpc

import (
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"time"

	"github.com/google/uuid"

	"github.com/cohub/apps/sandbox/env"
	"github.com/cohub/apps/sandbox/protocol"
)

// A local sandbox has no Pod mounts: the agent mirrors the platform/user skill
// directories and each enabled Mod into CacheDir, and the fence exposes them
// read-only at their cloud sandbox paths. Revisions are the agent's own
// fingerprints; this side only stores and compares them.

var (
	mountSlugPattern   = regexp.MustCompile(`^[a-z0-9](?:[a-z0-9_-]{0,61}[a-z0-9])?$`)
	mountUploadPattern = regexp.MustCompile(`^[a-z0-9-]{8,64}$`)
	mountsMu           sync.Mutex
)

const (
	mountStateFile      = "mounts.json"
	mountStagingDir     = "mount-staging"
	mountRevisionMaxLen = 256
	// An upload untouched this long was abandoned by its agent.
	mountUploadMaxIdle = 30 * time.Minute
	// Mounts can hold the Space owner's private user skills: readable by this OS user only.
	mountDirMode  = 0o700
	mountFileMode = 0o600
	mountExecMode = 0o700
)

type mountSpec struct {
	Path     string `json:"path"`
	Revision string `json:"revision"`
}

type mountSyncParams struct {
	Mounts []mountSpec `json:"mounts"`
}

type mountFile struct {
	Path          string `json:"path"`
	ContentBase64 string `json:"contentBase64"`
	Executable    bool   `json:"executable,omitempty"`
}

type mountWriteParams struct {
	Path     string      `json:"path"`
	Revision string      `json:"revision"`
	Files    []mountFile `json:"files"`
}

type mountPutFile struct {
	Path          string `json:"path"`
	ContentBase64 string `json:"contentBase64"`
	Offset        int64  `json:"offset,omitempty"`
}

type mountPutParams struct {
	Upload string         `json:"upload"`
	Files  []mountPutFile `json:"files"`
}

type mountManifestFile struct {
	Path       string `json:"path"`
	Size       int64  `json:"size"`
	Executable bool   `json:"executable,omitempty"`
}

type mountCommitParams struct {
	Upload   string              `json:"upload"`
	Path     string              `json:"path"`
	Revision string              `json:"revision"`
	Files    []mountManifestFile `json:"files"`
}

type mountStatus struct {
	Path     string `json:"path"`
	HostPath string `json:"hostPath"`
	Revision string `json:"revision,omitempty"`
}

// mountHostDir maps a mount's sandbox path to its directory under CacheDir.
func (d *Dispatcher) mountHostDir(mountPath string) (string, error) {
	switch mountPath {
	case virtualPlatformAgentsRoot:
		return d.cfg.PlatformAgentsDir, nil
	case virtualUserAgentsRoot:
		return d.cfg.UserAgentsDir, nil
	}
	slug, ok := strings.CutPrefix(mountPath, virtualModsRoot+"/")
	if !ok || !mountSlugPattern.MatchString(slug) {
		return "", fmt.Errorf("unsupported mount path: %s", mountPath)
	}
	return filepath.Join(d.cfg.ModsDir, slug), nil
}

func (d *Dispatcher) readMountState() map[string]string {
	state := map[string]string{}
	if raw, err := os.ReadFile(filepath.Join(d.cfg.CacheDir, mountStateFile)); err == nil {
		_ = json.Unmarshal(raw, &state)
	}
	return state
}

func (d *Dispatcher) writeMountState(state map[string]string) error {
	raw, err := json.Marshal(state)
	if err != nil {
		return err
	}
	target := filepath.Join(d.cfg.CacheDir, mountStateFile)
	if err := os.WriteFile(target+".tmp", raw, mountFileMode); err != nil {
		return err
	}
	return os.Rename(target+".tmp", target)
}

func (d *Dispatcher) mountsSupported() bool {
	return d.cfg.IsLocal() && d.cfg.CacheDir != ""
}

// handleMountsSync drops mounts outside the desired set and reports the revision each desired mount holds.
func (d *Dispatcher) handleMountsSync(request protocol.RPCRequest) interface{} {
	if !d.mountsSupported() {
		return d.failed(request, "", "UNSUPPORTED_METHOD", "mounts are only synced to local sandboxes")
	}
	var params mountSyncParams
	if err := json.Unmarshal(request.Params, &params); err != nil {
		return d.failed(request, "", "BAD_REQUEST", err.Error())
	}
	desired := map[string]string{}
	for _, mount := range params.Mounts {
		dir, err := d.mountHostDir(mount.Path)
		if err != nil {
			return d.failed(request, "", "BAD_REQUEST", err.Error())
		}
		desired[mount.Path] = dir
	}

	mountsMu.Lock()
	defer mountsMu.Unlock()
	state := d.readMountState()
	for mountPath := range state {
		if _, ok := desired[mountPath]; !ok {
			delete(state, mountPath)
		}
	}
	// The platform/user roots stay as empty fence roots when not desired.
	for _, mountPath := range []string{virtualPlatformAgentsRoot, virtualUserAgentsRoot} {
		if _, ok := desired[mountPath]; !ok {
			dir, _ := d.mountHostDir(mountPath)
			if err := resetDir(dir); err != nil {
				return d.failed(request, "", "IO_ERROR", err.Error())
			}
		}
	}
	if err := os.MkdirAll(d.cfg.ModsDir, mountDirMode); err != nil {
		return d.failed(request, "", "IO_ERROR", err.Error())
	}
	entries, err := os.ReadDir(d.cfg.ModsDir)
	if err != nil {
		return d.failed(request, "", "IO_ERROR", err.Error())
	}
	for _, entry := range entries {
		if _, ok := desired[virtualModsRoot+"/"+entry.Name()]; !ok {
			if err := os.RemoveAll(filepath.Join(d.cfg.ModsDir, entry.Name())); err != nil {
				return d.failed(request, "", "IO_ERROR", err.Error())
			}
		}
	}
	for mountPath, dir := range desired {
		if _, err := os.Stat(dir); err != nil {
			delete(state, mountPath)
		}
	}
	if err := d.writeMountState(state); err != nil {
		return d.failed(request, "", "IO_ERROR", err.Error())
	}

	statuses := make([]mountStatus, 0, len(params.Mounts))
	for _, mount := range params.Mounts {
		statuses = append(statuses, mountStatus{Path: mount.Path, HostPath: desired[mount.Path], Revision: state[mount.Path]})
	}
	return map[string]interface{}{"mounts": statuses}
}

// handleMountsWrite replaces a whole mount from one message, for agents that predate
// mounts.put / mounts.commit.
func (d *Dispatcher) handleMountsWrite(request protocol.RPCRequest) interface{} {
	if !d.mountsSupported() {
		return d.failed(request, "", "UNSUPPORTED_METHOD", "mounts are only synced to local sandboxes")
	}
	var params mountWriteParams
	if err := json.Unmarshal(request.Params, &params); err != nil {
		return d.failed(request, "", "BAD_REQUEST", err.Error())
	}
	upload := uuid.NewString()
	defer os.RemoveAll(d.mountUploadDir(upload))
	put := mountPutParams{Upload: upload, Files: make([]mountPutFile, 0, len(params.Files))}
	commit := mountCommitParams{Upload: upload, Path: params.Path, Revision: params.Revision, Files: make([]mountManifestFile, 0, len(params.Files))}
	for _, file := range params.Files {
		put.Files = append(put.Files, mountPutFile{Path: file.Path, ContentBase64: file.ContentBase64})
		commit.Files = append(commit.Files, mountManifestFile{Path: file.Path, Size: decodedSize(file.ContentBase64), Executable: file.Executable})
	}
	if code, err := d.putMountFiles(put); err != nil {
		return d.failed(request, "", code, err.Error())
	}
	status, code, err := d.commitMount(commit)
	if err != nil {
		return d.failed(request, "", code, err.Error())
	}
	return status
}

// handleMountsPut stages file content for an upload; mounts.commit later swaps it in.
func (d *Dispatcher) handleMountsPut(request protocol.RPCRequest) interface{} {
	if !d.mountsSupported() {
		return d.failed(request, "", "UNSUPPORTED_METHOD", "mounts are only synced to local sandboxes")
	}
	var params mountPutParams
	if err := json.Unmarshal(request.Params, &params); err != nil {
		return d.failed(request, "", "BAD_REQUEST", err.Error())
	}
	if code, err := d.putMountFiles(params); err != nil {
		return d.failed(request, "", code, err.Error())
	}
	return map[string]interface{}{}
}

// handleMountsCommit replaces a mount with a fully staged upload in one rename.
func (d *Dispatcher) handleMountsCommit(request protocol.RPCRequest) interface{} {
	if !d.mountsSupported() {
		return d.failed(request, "", "UNSUPPORTED_METHOD", "mounts are only synced to local sandboxes")
	}
	var params mountCommitParams
	if err := json.Unmarshal(request.Params, &params); err != nil {
		return d.failed(request, "", "BAD_REQUEST", err.Error())
	}
	status, code, err := d.commitMount(params)
	if err != nil {
		return d.failed(request, "", code, err.Error())
	}
	return status
}

func decodedSize(contentBase64 string) int64 {
	return int64(len(contentBase64)/4*3 - (len(contentBase64) - len(strings.TrimRight(contentBase64, "="))))
}

func (d *Dispatcher) mountUploadDir(upload string) string {
	return filepath.Join(d.cfg.CacheDir, mountStagingDir, "upload-"+upload)
}

func (d *Dispatcher) putMountFiles(params mountPutParams) (string, error) {
	if !mountUploadPattern.MatchString(params.Upload) {
		return "BAD_REQUEST", fmt.Errorf("invalid upload id: %q", params.Upload)
	}
	staging := d.mountUploadDir(params.Upload)
	if _, err := os.Stat(staging); errors.Is(err, os.ErrNotExist) {
		d.pruneMountUploads()
		if err := os.MkdirAll(staging, mountDirMode); err != nil {
			return "IO_ERROR", err
		}
	}
	for _, file := range params.Files {
		if err := writeMountFile(staging, file); err != nil {
			return "BAD_REQUEST", err
		}
	}
	now := time.Now()
	if err := os.Chtimes(staging, now, now); err != nil {
		return "IO_ERROR", err
	}
	return "", nil
}

// pruneMountUploads removes uploads their agents abandoned mid-way.
func (d *Dispatcher) pruneMountUploads() {
	root := filepath.Join(d.cfg.CacheDir, mountStagingDir)
	entries, err := os.ReadDir(root)
	if err != nil {
		return
	}
	for _, entry := range entries {
		if info, err := entry.Info(); err == nil && time.Since(info.ModTime()) > mountUploadMaxIdle {
			_ = os.RemoveAll(filepath.Join(root, entry.Name()))
		}
	}
}

func (d *Dispatcher) commitMount(params mountCommitParams) (mountStatus, string, error) {
	if !mountUploadPattern.MatchString(params.Upload) {
		return mountStatus{}, "BAD_REQUEST", fmt.Errorf("invalid upload id: %q", params.Upload)
	}
	staging := d.mountUploadDir(params.Upload)
	// The upload is spent whether or not it commits.
	defer os.RemoveAll(staging)
	target, err := d.mountHostDir(params.Path)
	if err != nil {
		return mountStatus{}, "BAD_REQUEST", err
	}
	if params.Revision == "" || len(params.Revision) > mountRevisionMaxLen {
		return mountStatus{}, "BAD_REQUEST", errors.New("invalid revision")
	}
	if err := verifyMountUpload(staging, params.Files); err != nil {
		return mountStatus{}, "BAD_REQUEST", err
	}

	mountsMu.Lock()
	defer mountsMu.Unlock()
	previous := staging + ".previous"
	if err := os.Rename(target, previous); err != nil && !errors.Is(err, os.ErrNotExist) {
		return mountStatus{}, "IO_ERROR", err
	}
	if err := os.Rename(staging, target); err != nil {
		_ = os.Rename(previous, target)
		return mountStatus{}, "IO_ERROR", err
	}
	_ = os.RemoveAll(previous)
	state := d.readMountState()
	state[params.Path] = params.Revision
	if err := d.writeMountState(state); err != nil {
		return mountStatus{}, "IO_ERROR", err
	}
	return mountStatus{Path: params.Path, HostPath: target, Revision: params.Revision}, "", nil
}

// verifyMountUpload checks the staged files are exactly the manifest, then applies executable modes.
func verifyMountUpload(staging string, manifest []mountManifestFile) error {
	staged, err := stagedMountFiles(staging)
	if errors.Is(err, os.ErrNotExist) && len(manifest) == 0 {
		return os.MkdirAll(staging, mountDirMode)
	}
	if err != nil {
		return fmt.Errorf("upload is not staged: %w", err)
	}
	if len(staged) != len(manifest) {
		return fmt.Errorf("upload holds %d files, manifest lists %d", len(staged), len(manifest))
	}
	for _, file := range manifest {
		size, ok := staged[file.Path]
		if !ok || size != file.Size {
			return fmt.Errorf("staged %s does not match the manifest (%d bytes, want %d)", file.Path, size, file.Size)
		}
		if file.Executable {
			if err := os.Chmod(filepath.Join(staging, filepath.FromSlash(file.Path)), mountExecMode); err != nil {
				return err
			}
		}
	}
	return nil
}

func stagedMountFiles(staging string) (map[string]int64, error) {
	files := map[string]int64{}
	err := filepath.WalkDir(staging, func(current string, entry fs.DirEntry, err error) error {
		if err != nil || !entry.Type().IsRegular() {
			return err
		}
		info, err := entry.Info()
		if err != nil {
			return err
		}
		rel, err := filepath.Rel(staging, current)
		if err != nil {
			return err
		}
		files[filepath.ToSlash(rel)] = info.Size()
		return nil
	})
	return files, err
}

func writeMountFile(root string, file mountPutFile) error {
	rel := file.Path
	if rel == "" || strings.ContainsAny(rel, "\\\x00:") || path.IsAbs(rel) || path.Clean(rel) != rel || rel == ".." || strings.HasPrefix(rel, "../") {
		return fmt.Errorf("invalid mount file path: %q", rel)
	}
	content, err := base64.StdEncoding.DecodeString(file.ContentBase64)
	if err != nil {
		return fmt.Errorf("invalid content for %s: %w", rel, err)
	}
	target := filepath.Join(root, filepath.FromSlash(rel))
	if err := os.MkdirAll(filepath.Dir(target), mountDirMode); err != nil {
		return err
	}
	flags := os.O_WRONLY | os.O_CREATE
	if file.Offset == 0 {
		flags |= os.O_TRUNC
	}
	handle, err := os.OpenFile(target, flags, mountFileMode)
	if err != nil {
		return err
	}
	// Rewriting a range is harmless; skipping one would leave a hole.
	if info, err := handle.Stat(); err != nil || file.Offset < 0 || file.Offset > info.Size() {
		return errors.Join(fmt.Errorf("invalid offset %d for %s", file.Offset, rel), err, handle.Close())
	}
	_, err = handle.WriteAt(content, file.Offset)
	return errors.Join(err, handle.Close())
}

// ClearMounts empties every mount; sandboxd calls it at start and on exit so mounts live
// only while it runs, and the agent re-syncs them on its next Turn.
func ClearMounts(cfg env.Config) error {
	if cfg.CacheDir == "" {
		return nil
	}
	mountsMu.Lock()
	defer mountsMu.Unlock()
	return errors.Join(
		resetDir(cfg.PlatformAgentsDir),
		resetDir(cfg.UserAgentsDir),
		resetDir(cfg.ModsDir),
		os.RemoveAll(filepath.Join(cfg.CacheDir, mountStagingDir)),
		os.RemoveAll(filepath.Join(cfg.CacheDir, mountStateFile)),
	)
}

func resetDir(dir string) error {
	if entries, err := os.ReadDir(dir); err == nil && len(entries) == 0 {
		return nil
	}
	if err := os.RemoveAll(dir); err != nil {
		return err
	}
	return os.MkdirAll(dir, mountDirMode)
}
