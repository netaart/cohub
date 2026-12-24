package rpc

import (
	"encoding/base64"
	"log/slog"
	"os"
	"path/filepath"
	"testing"

	"github.com/cohub/apps/sandbox/env"
	"github.com/cohub/apps/sandbox/process"
)

func newMountsDispatcher(t *testing.T) (*Dispatcher, env.Config) {
	t.Helper()
	base, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	cache := filepath.Join(base, "cache")
	cfg := env.Config{
		Mode:              env.ModeLocal,
		WorkspaceDir:      filepath.Join(base, "workspace"),
		CacheDir:          cache,
		PlatformAgentsDir: filepath.Join(cache, "platform-agents"),
		UserAgentsDir:     filepath.Join(cache, "user-agents"),
		ModsDir:           filepath.Join(cache, "mods"),
		Fence:             true,
	}
	for _, dir := range []string{cfg.WorkspaceDir, cfg.PlatformAgentsDir, cfg.UserAgentsDir, cfg.ModsDir} {
		if err := os.MkdirAll(dir, 0o755); err != nil {
			t.Fatal(err)
		}
	}
	return NewDispatcher(cfg, process.NewManager(slog.Default()), slog.Default()), cfg
}

func syncedRevision(t *testing.T, result interface{}, mountPath string) string {
	t.Helper()
	for _, status := range result.(map[string]interface{})["mounts"].([]mountStatus) {
		if status.Path == mountPath {
			return status.Revision
		}
	}
	t.Fatalf("mount %s missing from %v", mountPath, result)
	return ""
}

func TestMountsSyncWriteAndFence(t *testing.T) {
	d, cfg := newMountsDispatcher(t)
	content := base64.StdEncoding.EncodeToString([]byte("skill"))
	write := func(revision string, files ...mountFile) interface{} {
		return d.handleMountsWrite(mutationRequest(t, "mounts.write", mountWriteParams{Path: "/mods/demo", Revision: revision, Files: files}))
	}

	if code := failureCode(t, write("r1", mountFile{Path: "../escape", ContentBase64: content})); code != "BAD_REQUEST" {
		t.Fatalf("escaping file path: got %q", code)
	}
	if code := failureCode(t, write("r1", mountFile{Path: ".agents/skills/demo/SKILL.md", ContentBase64: content}, mountFile{Path: "run.sh", ContentBase64: content, Executable: true})); code != "" {
		t.Fatalf("write failed: %s", code)
	}
	skill := filepath.Join(cfg.ModsDir, "demo", ".agents", "skills", "demo", "SKILL.md")
	if info, err := os.Stat(skill); err != nil || info.Mode().Perm() != mountFileMode {
		t.Fatalf("mount files must be private: %v %v", info, err)
	}

	result := d.handleMountsSync(mutationRequest(t, "mounts.sync", mountSyncParams{Mounts: []mountSpec{{Path: "/mods/demo"}, {Path: "/configs/platform/.agents"}}}))
	if got := syncedRevision(t, result, "/mods/demo"); got != "r1" {
		t.Fatalf("revision: got %q", got)
	}

	resolved, err := resolveSandboxPath(cfg, "/mods/demo/.agents/skills/demo/SKILL.md", "/workspace")
	if err != nil || resolved.path != skill || !resolved.isReadOnly(cfg) {
		t.Fatalf("virtual mount path must resolve read-only: %v %+v", err, resolved)
	}
	if direct, err := resolveSandboxPath(cfg, skill, "/workspace"); err != nil || direct.path != skill || !direct.isReadOnly(cfg) {
		t.Fatalf("the host path the prompt lists must resolve read-only: %v %+v", err, direct)
	}
	if _, err := resolveSandboxPath(cfg, filepath.Join(cfg.CacheDir, "mounts.json"), "/workspace"); err == nil {
		t.Fatalf("mount state outside the mount roots must stay fenced")
	}
	// A symlink into a mount stays read-only, also when the workspace contains the cache.
	home := cfg
	home.WorkspaceDir = filepath.Dir(cfg.CacheDir)
	for _, c := range []env.Config{cfg, home} {
		link := filepath.Join(c.WorkspaceDir, "linked")
		_ = os.Remove(link)
		if err := os.Symlink(filepath.Join(cfg.ModsDir, "demo"), link); err != nil {
			t.Fatal(err)
		}
		if aliased, err := resolveSandboxPath(c, "/workspace/linked/run.sh", "/workspace"); err != nil || !aliased.isReadOnly(c) {
			t.Fatalf("a workspace symlink into a mount must stay read-only: %v %+v", err, aliased)
		}
	}

	if err := ClearMounts(cfg); err != nil {
		t.Fatal(err)
	}
	if got := syncedRevision(t, d.handleMountsSync(mutationRequest(t, "mounts.sync", mountSyncParams{Mounts: []mountSpec{{Path: "/mods/demo"}}})), "/mods/demo"); got != "" {
		t.Fatalf("cleared mounts must be re-synced, got revision %q", got)
	}
	write("r2", mountFile{Path: "run.sh", ContentBase64: content})
	d.handleMountsSync(mutationRequest(t, "mounts.sync", mountSyncParams{}))
	if _, err := os.Stat(filepath.Join(cfg.ModsDir, "demo")); !os.IsNotExist(err) {
		t.Fatalf("undesired mod should be removed: %v", err)
	}
	if code := failureCode(t, d.handleMountsSync(mutationRequest(t, "mounts.sync", mountSyncParams{Mounts: []mountSpec{{Path: "/mods/../etc"}}}))); code != "BAD_REQUEST" {
		t.Fatalf("invalid mount path: got %q", code)
	}
}

func TestMountsStagedUpload(t *testing.T) {
	d, cfg := newMountsDispatcher(t)
	b64 := func(s string) string { return base64.StdEncoding.EncodeToString([]byte(s)) }
	put := func(upload string, files ...mountPutFile) string {
		return failureCode(t, d.handleMountsPut(mutationRequest(t, "mounts.put", mountPutParams{Upload: upload, Files: files})))
	}
	commit := func(upload, revision string, files ...mountManifestFile) string {
		return failureCode(t, d.handleMountsCommit(mutationRequest(t, "mounts.commit", mountCommitParams{Upload: upload, Path: "/mods/demo", Revision: revision, Files: files})))
	}
	revision := func() string {
		return syncedRevision(t, d.handleMountsSync(mutationRequest(t, "mounts.sync", mountSyncParams{Mounts: []mountSpec{{Path: "/mods/demo"}}})), "/mods/demo")
	}
	big := filepath.Join(cfg.ModsDir, "demo", "assets", "big.bin")

	if code := put("../../escape", mountPutFile{Path: "a", ContentBase64: b64("x")}); code != "BAD_REQUEST" {
		t.Fatalf("escaping upload id: got %q", code)
	}

	// Two interleaved uploads of the same mount; a file spans several puts.
	const first, second = "11111111-aaaa", "22222222-bbbb"
	if code := put(first, mountPutFile{Path: "assets/big.bin", ContentBase64: b64("hello ")}, mountPutFile{Path: "empty", ContentBase64: ""}); code != "" {
		t.Fatalf("put: %s", code)
	}
	put(second, mountPutFile{Path: "assets/big.bin", ContentBase64: b64("other")})
	put(first, mountPutFile{Path: "assets/big.bin", ContentBase64: b64("world"), Offset: 6}, mountPutFile{Path: "run.sh", ContentBase64: b64("echo")})
	if code := put(first, mountPutFile{Path: "assets/big.bin", ContentBase64: b64("world"), Offset: 6}); code != "" {
		t.Fatalf("repeating a piece must be harmless: %s", code)
	}
	if code := put(first, mountPutFile{Path: "assets/big.bin", ContentBase64: b64("gap"), Offset: 20}); code != "BAD_REQUEST" {
		t.Fatalf("a piece past the end must be rejected: got %q", code)
	}
	if got := revision(); got != "" {
		t.Fatalf("an uncommitted upload must not be held, got %q", got)
	}
	manifest := []mountManifestFile{{Path: "assets/big.bin", Size: 11}, {Path: "empty"}, {Path: "run.sh", Size: 4, Executable: true}}
	if code := commit(first, "r1", manifest...); code != "" {
		t.Fatalf("commit: %s", code)
	}
	if content, err := os.ReadFile(big); err != nil || string(content) != "hello world" {
		t.Fatalf("split file: %q %v", content, err)
	}
	if info, err := os.Stat(filepath.Join(cfg.ModsDir, "demo", "run.sh")); err != nil || info.Mode().Perm() != mountExecMode {
		t.Fatalf("executable mode: %v %v", info, err)
	}
	if got := revision(); got != "r1" {
		t.Fatalf("revision: got %q", got)
	}

	// An upload that does not match its manifest leaves the held mount untouched.
	if code := commit(second, "r2", manifest...); code != "BAD_REQUEST" {
		t.Fatalf("mismatched manifest: got %q", code)
	}
	if code := commit(first, "r2", manifest...); code != "BAD_REQUEST" {
		t.Fatalf("a committed upload cannot commit again: got %q", code)
	}
	if content, _ := os.ReadFile(big); string(content) != "hello world" || revision() != "r1" {
		t.Fatalf("failed commits must keep the held mount, got %q", content)
	}
	d.handleMountsWrite(mutationRequest(t, "mounts.write", mountWriteParams{Path: "/mods/demo", Revision: "r3", Files: []mountFile{{Path: "../escape", ContentBase64: b64("x")}}}))
	if entries, _ := os.ReadDir(filepath.Join(cfg.CacheDir, mountStagingDir)); len(entries) != 0 {
		t.Fatalf("spent uploads must be removed, got %d", len(entries))
	}
}
