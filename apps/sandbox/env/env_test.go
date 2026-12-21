package env

import (
	"os"
	"path/filepath"
	"testing"
)

func TestCloudSearchDefaultsToEnabledLatestRelease(t *testing.T) {
	t.Setenv("COHUB_SPACE_ID", "00000000-0000-0000-0000-000000000001")
	t.Setenv("SANDBOX_RPC_TOKEN", "instance-a-token")
	t.Setenv("COHUB_SEARCH_ENABLED", "")
	t.Setenv("COHUB_SEARCH_VERSION", "")
	cfg, err := Load()
	if err != nil {
		t.Fatal(err)
	}
	if !cfg.SearchEnabled {
		t.Fatal("cloud workspace search should be enabled by default")
	}
	if cfg.SearchVersion != DefaultSearchVersion {
		t.Fatalf("SearchVersion = %q", cfg.SearchVersion)
	}
}

func TestSearchDownloadDefaults(t *testing.T) {
	t.Setenv("COHUB_SEARCH_VERSION", "")
	t.Setenv("COHUB_SEARCH_CDN_BASE_URL", "")
	t.Setenv("COHUB_SEARCH_DOWNLOAD_DIR", "")
	if got := resolveSearchVersion(); got != DefaultSearchVersion {
		t.Fatalf("resolveSearchVersion() = %q", got)
	}
	if got := resolveSearchCDNBaseURL(); got != DefaultSearchCDNBaseURL {
		t.Fatalf("resolveSearchCDNBaseURL() = %q", got)
	}
	if got := resolveSearchDownloadDir(); got != DefaultSearchDownloadDir {
		t.Fatalf("resolveSearchDownloadDir() = %q", got)
	}
}

func TestSearchFeatureCanBeDisabled(t *testing.T) {
	t.Setenv("COHUB_SEARCH_ENABLED", "false")
	if got := parseBoolEnv("COHUB_SEARCH_ENABLED", true); got {
		t.Fatal("search feature should be disabled")
	}
}

func TestLoadRequiresRPCToken(t *testing.T) {
	t.Setenv("COHUB_SPACE_ID", "space-a")
	t.Setenv("SANDBOX_RPC_TOKEN", "")
	if _, err := Load(); err == nil || err.Error() != "SANDBOX_RPC_TOKEN is required" {
		t.Fatalf("Load() error = %v", err)
	}
	t.Setenv("SANDBOX_RPC_TOKEN", "instance-a-token")
	cfg, err := Load()
	if err != nil || cfg.SandboxRPCToken != "instance-a-token" {
		t.Fatalf("Load() token configuration failed: %v", err)
	}
}

func TestResolveSandboxVersion(t *testing.T) {
	t.Run("prefers Cohub version", func(t *testing.T) {
		t.Setenv("COHUB_SANDBOX_VERSION", " cohub-sandbox:current ")
		t.Setenv("IMAGE_VERSION", "cohub-sandbox:legacy")
		if got := ResolveSandboxVersion("fallback"); got != "cohub-sandbox:current" {
			t.Fatalf("ResolveSandboxVersion() = %q, want current version", got)
		}
	})

	t.Run("accepts legacy version", func(t *testing.T) {
		t.Setenv("COHUB_SANDBOX_VERSION", "")
		t.Setenv("IMAGE_VERSION", " cohub-sandbox:legacy ")
		if got := ResolveSandboxVersion("fallback"); got != "cohub-sandbox:legacy" {
			t.Fatalf("ResolveSandboxVersion() = %q, want legacy version", got)
		}
	})

	t.Run("uses fallback", func(t *testing.T) {
		t.Setenv("COHUB_SANDBOX_VERSION", "")
		t.Setenv("IMAGE_VERSION", "")
		if got := ResolveSandboxVersion("fallback"); got != "fallback" {
			t.Fatalf("ResolveSandboxVersion() = %q, want fallback", got)
		}
	})
}

func TestLoadLocalWorkspaceKeepsTrailingSpaceInRoot(t *testing.T) {
	base := t.TempDir()
	root := filepath.Join(base, "project ")
	if err := os.MkdirAll(root, 0o755); err != nil {
		t.Fatal(err)
	}
	plain := filepath.Join(base, "project")
	if err := os.MkdirAll(plain, 0o755); err != nil {
		t.Fatal(err)
	}
	cfg, err := LoadLocalWorkspace("space-1", root)
	if err != nil {
		t.Fatal(err)
	}
	// macOS temp folders sit behind a symlink, which the workspace resolves.
	want, err := filepath.EvalSymlinks(root)
	if err != nil {
		t.Fatal(err)
	}
	if cfg.WorkspaceDir != want {
		t.Fatalf("WorkspaceDir = %q, want %q", cfg.WorkspaceDir, want)
	}
}
