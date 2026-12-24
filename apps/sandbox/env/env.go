package env

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"strings"
)

type FilesystemRoot struct {
	Path     string
	Writable bool
	Label    string
}

const (
	DefaultSandboxWSHost     = "0.0.0.0"
	DefaultSandboxWSPort     = 8788
	DefaultHeartbeatSecs     = 5
	DefaultSearchVersion     = "latest"
	DefaultSearchCDNBaseURL  = "https://public.cohub.live/search"
	DefaultSearchDownloadDir = "/tmp/cohub-search/bin"
)

// Mode selects how the sandbox exposes itself.
//   - ModeListen: cloud sandbox; accepts inbound websocket connections (default).
//   - ModeLocal:  local sandbox; dials out to the gateway relay and fences all
//     filesystem/process access inside WorkspaceDir.
const (
	ModeListen = "listen"
	ModeLocal  = "local"
)

type Config struct {
	SpaceID                        string
	Mode                           string
	WorkspaceDir                   string
	PlatformAgentsDir              string
	UserAgentsDir                  string
	UserCohubDir                   string
	ModPaths                       []string
	ImageVersion                   string
	InternalAPIBaseURL             string
	SandboxReportToken             string
	SandboxRPCToken                string
	PublicURLPrefix                string
	PodIP                          string
	PublicPorts                    []int
	ZombieSelfHealThreshold        int
	ZombieSelfHealConsecutiveTicks int
	SearchEnabled                  bool
	SearchBinaryPath               string
	SearchVersion                  string
	SearchCDNBaseURL               string
	SearchDownloadDir              string
	SearchIndexDir                 string
	SearchSocketPath               string

	// Local mode only. RelayURL is the gateway control endpoint the sandbox
	// dials out to; RelayToken is the user's access token used to authorize the
	// space binding. Fence, when true, restricts path access to WorkspaceDir and
	// the read-only mount directories. CacheDir holds those mounts (ModsDir,
	// PlatformAgentsDir, UserAgentsDir), which the agent syncs over RPC.
	RelayURL   string
	RelayToken string
	Fence      bool
	CacheDir   string
	ModsDir    string
}

// IsLocal reports whether the sandbox runs in local dial-out mode.
func (c Config) IsLocal() bool { return c.Mode == ModeLocal }

// ResolveSandboxVersion prefers the Cohub-specific env and accepts IMAGE_VERSION
// for sandboxes created before the env migration.
func ResolveSandboxVersion(fallback string) string {
	if version := strings.TrimSpace(os.Getenv("COHUB_SANDBOX_VERSION")); version != "" {
		return version
	}
	if version := strings.TrimSpace(os.Getenv("IMAGE_VERSION")); version != "" {
		return version
	}
	return fallback
}

func Load() (Config, error) {
	spaceID := strings.TrimSpace(os.Getenv("COHUB_SPACE_ID"))
	if spaceID == "" {
		return Config{}, fmt.Errorf("COHUB_SPACE_ID is required")
	}

	rpcToken := strings.TrimSpace(os.Getenv("SANDBOX_RPC_TOKEN"))
	if rpcToken == "" {
		return Config{}, fmt.Errorf("SANDBOX_RPC_TOKEN is required")
	}
	reportToken := strings.TrimSpace(os.Getenv("SANDBOX_REPORT_TOKEN"))
	// Keep credentials in Config, not in environments inherited by setup or tools.
	for _, key := range []string{"SANDBOX_RPC_TOKEN", "SANDBOX_REPORT_TOKEN"} {
		if err := os.Unsetenv(key); err != nil {
			return Config{}, fmt.Errorf("remove %s from environment: %w", key, err)
		}
	}

	workspaceDir := strings.TrimSpace(os.Getenv("WORKSPACE_DIR"))
	if workspaceDir == "" {
		workspaceDir = "/workspace"
	}
	workspaceDir = filepath.Clean(workspaceDir)

	platformAgentsDir := strings.TrimSpace(os.Getenv("PLATFORM_AGENTS_DIR"))
	if platformAgentsDir == "" {
		platformAgentsDir = "/configs/platform/.agents"
	}
	platformAgentsDir = filepath.Clean(platformAgentsDir)

	userAgentsDir := strings.TrimSpace(os.Getenv("USER_AGENTS_DIR"))
	if userAgentsDir == "" {
		userAgentsDir = "/configs/user/.agents"
	}
	userAgentsDir = filepath.Clean(userAgentsDir)

	userCohubDir := strings.TrimSpace(os.Getenv("USER_COHUB_DIR"))
	if userCohubDir == "" {
		userCohubDir = "/configs/user/.cohub"
	}
	userCohubDir = filepath.Clean(userCohubDir)

	imageVersion := ResolveSandboxVersion("sandbox:dev")
	var modPaths []string
	if raw := os.Getenv("COHUB_MOD_PATHS"); raw != "" {
		if err := json.Unmarshal([]byte(raw), &modPaths); err != nil {
			return Config{}, fmt.Errorf("invalid COHUB_MOD_PATHS: %w", err)
		}
		if len(modPaths) > 126 {
			return Config{}, fmt.Errorf("too many setup mod paths")
		}
		for _, path := range modPaths {
			if filepath.Dir(path) != "/mods" || filepath.Clean(path) != path {
				return Config{}, fmt.Errorf("invalid mod path: %s", path)
			}
		}
	}

	return Config{
		SpaceID:                        spaceID,
		Mode:                           ModeListen,
		WorkspaceDir:                   workspaceDir,
		PlatformAgentsDir:              platformAgentsDir,
		UserAgentsDir:                  userAgentsDir,
		UserCohubDir:                   userCohubDir,
		ModPaths:                       modPaths,
		ImageVersion:                   imageVersion,
		InternalAPIBaseURL:             strings.TrimSpace(os.Getenv("INTERNAL_API_BASE_URL")),
		SandboxReportToken:             reportToken,
		SandboxRPCToken:                rpcToken,
		PublicURLPrefix:                strings.TrimSpace(os.Getenv("PUBLIC_URL_PREFIX")),
		PodIP:                          strings.TrimSpace(os.Getenv("POD_IP")),
		PublicPorts:                    parsePortsEnv("COHUB_PUBLIC_PORTS", []int{3000, 5173}),
		ZombieSelfHealThreshold:        parseIntEnv("ZOMBIE_SELF_HEAL_THRESHOLD", 0),
		ZombieSelfHealConsecutiveTicks: parseIntEnv("ZOMBIE_SELF_HEAL_CONSECUTIVE_TICKS", 3),
		SearchEnabled:                  parseBoolEnv("COHUB_SEARCH_ENABLED", true),
		SearchBinaryPath:               strings.TrimSpace(os.Getenv("COHUB_SEARCH_BIN")),
		SearchVersion:                  resolveSearchVersion(),
		SearchCDNBaseURL:               resolveSearchCDNBaseURL(),
		SearchDownloadDir:              resolveSearchDownloadDir(),
		SearchIndexDir:                 resolveSearchIndexDir(),
		SearchSocketPath:               resolveSearchSocketPath(),
	}, nil
}

// LocalOptions carries the flag values for local dial-out mode.
type LocalOptions struct {
	SpaceID    string
	RootDir    string
	RelayURL   string
	RelayToken string
}

// LoadLocal builds a Config for local dial-out mode through the gateway relay.
func LoadLocal(opts LocalOptions) (Config, error) {
	if strings.TrimSpace(opts.RelayURL) == "" {
		return Config{}, fmt.Errorf("relay url is required")
	}
	if strings.TrimSpace(opts.RelayToken) == "" {
		return Config{}, fmt.Errorf("relay token is required")
	}
	cfg, err := LoadLocalWorkspace(opts.SpaceID, opts.RootDir)
	if err != nil {
		return Config{}, err
	}
	cfg.RelayURL = strings.TrimSpace(opts.RelayURL)
	cfg.RelayToken = strings.TrimSpace(opts.RelayToken)
	return cfg, nil
}

// LoadLocalWorkspace builds the Config of one Space a local sandboxd serves.
// The workspace is the user-chosen directory and all access is fenced inside
// it. Platform/user agents dirs point at a per-space cache under the user's
// home directory so skills can be materialized later without touching the
// workspace.
func LoadLocalWorkspace(spaceID, root string) (Config, error) {
	if strings.TrimSpace(spaceID) == "" {
		return Config{}, fmt.Errorf("space id is required")
	}

	// A folder name may end in a space; only an empty value is missing.
	if strings.TrimSpace(root) == "" {
		return Config{}, fmt.Errorf("root dir is required")
	}
	rootDir := root
	absRoot, err := filepath.Abs(rootDir)
	if err != nil {
		return Config{}, fmt.Errorf("resolve root dir: %w", err)
	}
	resolvedRoot, err := filepath.EvalSymlinks(absRoot)
	if err != nil {
		return Config{}, fmt.Errorf("root dir does not exist: %w", err)
	}
	info, err := os.Stat(resolvedRoot)
	if err != nil || !info.IsDir() {
		return Config{}, fmt.Errorf("root dir is not a directory: %s", resolvedRoot)
	}

	homeDir, err := os.UserHomeDir()
	if err != nil {
		return Config{}, fmt.Errorf("resolve home dir: %w", err)
	}
	cacheDir := filepath.Join(homeDir, ".cache", "cohub", "spaces", spaceID)
	mountsDir := prepareMountsDir(cacheDir)
	if mountsDir != "" {
		cacheDir = mountsDir
	}

	imageVersion := ResolveSandboxVersion("sandboxd:dev")

	return Config{
		SpaceID:           spaceID,
		Mode:              ModeLocal,
		WorkspaceDir:      resolvedRoot,
		PlatformAgentsDir: filepath.Join(cacheDir, "platform-agents"),
		UserAgentsDir:     filepath.Join(cacheDir, "user-agents"),
		UserCohubDir:      filepath.Join(cacheDir, "user-cohub"),
		ImageVersion:      imageVersion,
		PublicPorts:       parsePortsEnv("COHUB_PUBLIC_PORTS", []int{3000, 5173}),
		SearchEnabled:     false,
		SearchBinaryPath:  strings.TrimSpace(os.Getenv("COHUB_SEARCH_BIN")),
		SearchVersion:     resolveSearchVersion(),
		SearchCDNBaseURL:  resolveSearchCDNBaseURL(),
		SearchDownloadDir: filepath.Join(cacheDir, "search-bin"),
		SearchIndexDir:    filepath.Join(cacheDir, "index", "workspace-candidates"),
		SearchSocketPath:  filepath.Join(cacheDir, "search.sock"),
		Fence:             true,
		CacheDir:          mountsDir,
		ModsDir:           modsDir(mountsDir),
	}, nil
}

// prepareMountsDir creates the mount roots, private to this OS user, and returns the
// symlink-resolved cache dir the fence compares against, or "" when the cache is unusable;
// the sandbox then holds no mounts.
func prepareMountsDir(cacheDir string) string {
	for _, dir := range []string{"platform-agents", "user-agents", "mods"} {
		if err := os.MkdirAll(filepath.Join(cacheDir, dir), 0o700); err != nil {
			return ""
		}
	}
	resolved, err := filepath.EvalSymlinks(cacheDir)
	if err != nil {
		return ""
	}
	return resolved
}

func modsDir(cacheDir string) string {
	if cacheDir == "" {
		return ""
	}
	return filepath.Join(cacheDir, "mods")
}

func resolveSearchVersion() string {
	if value := strings.TrimSpace(os.Getenv("COHUB_SEARCH_VERSION")); value != "" {
		return value
	}
	return DefaultSearchVersion
}

func resolveSearchCDNBaseURL() string {
	if value := strings.TrimSpace(os.Getenv("COHUB_SEARCH_CDN_BASE_URL")); value != "" {
		return strings.TrimRight(value, "/")
	}
	return DefaultSearchCDNBaseURL
}

func resolveSearchDownloadDir() string {
	if value := strings.TrimSpace(os.Getenv("COHUB_SEARCH_DOWNLOAD_DIR")); value != "" {
		return filepath.Clean(value)
	}
	return DefaultSearchDownloadDir
}

func resolveSearchIndexDir() string {
	if value := strings.TrimSpace(os.Getenv("COHUB_SEARCH_INDEX_DIR")); value != "" {
		return filepath.Clean(value)
	}
	return "/index/workspace-candidates"
}

func resolveSearchSocketPath() string {
	if value := strings.TrimSpace(os.Getenv("COHUB_SEARCH_SOCKET")); value != "" {
		return filepath.Clean(value)
	}
	return "/tmp/cohub-search/search.sock"
}

func parseBoolEnv(name string, defaultValue bool) bool {
	raw := strings.TrimSpace(os.Getenv(name))
	if raw == "" {
		return defaultValue
	}
	value, err := strconv.ParseBool(raw)
	if err != nil {
		return defaultValue
	}
	return value
}

func parseIntEnv(name string, defaultValue int) int {
	raw := strings.TrimSpace(os.Getenv(name))
	if raw == "" {
		return defaultValue
	}
	value, err := strconv.Atoi(raw)
	if err != nil {
		return defaultValue
	}
	if value < 0 {
		return 0
	}
	return value
}

func parsePortsEnv(name string, defaultValue []int) []int {
	raw := strings.TrimSpace(os.Getenv(name))
	if raw == "" {
		return append([]int(nil), defaultValue...)
	}
	seen := map[int]struct{}{}
	ports := []int{}
	for _, part := range strings.Split(raw, ",") {
		port, err := strconv.Atoi(strings.TrimSpace(part))
		if err != nil || port <= 0 || port > 65535 {
			continue
		}
		if _, ok := seen[port]; ok {
			continue
		}
		seen[port] = struct{}{}
		ports = append(ports, port)
	}
	if len(ports) == 0 {
		return append([]int(nil), defaultValue...)
	}
	return ports
}

func (c Config) FilesystemRoots() []FilesystemRoot {
	return []FilesystemRoot{
		{Path: c.WorkspaceDir, Writable: true, Label: "cwd"},
		{Path: c.PlatformAgentsDir, Writable: false, Label: "platform-agents"},
		{Path: c.UserAgentsDir, Writable: false, Label: "user-agents"},
		{Path: c.UserCohubDir, Writable: false, Label: "user-cohub"},
		{Path: "/sessions", Writable: false, Label: "sessions"},
		{Path: "/tmp", Writable: true, Label: "tmp"},
	}
}
