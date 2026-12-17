package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"net/url"
	"os"
	"os/signal"
	"slices"
	"strings"
	"syscall"

	"github.com/cohub/apps/sandbox/env"
	"github.com/cohub/apps/sandbox/local"
	"github.com/cohub/apps/sandbox/rpc"
	"github.com/cohub/apps/sandbox/tunnel"
	"github.com/cohub/apps/sandbox/ws"
)

// machineConfig is written by the CLI: the relay this machine dials and the
// folders it serves, one per Space.
type machineConfig struct {
	RelayURL string `json:"relayUrl"`
	Spaces   []struct {
		SpaceID string `json:"spaceId"`
		Root    string `json:"root"`
	} `json:"spaces"`
}

type machineSpace struct {
	dispatcher *rpc.Dispatcher
	session    *ws.Server
}

type machineRouter map[string]*machineSpace

func (r machineRouter) HTTP(space string, scope []string, pin *tunnel.Pin, method, path string) (http.Handler, int, string) {
	served := r[space]
	if served == nil {
		return nil, http.StatusNotFound, "This machine does not serve the Space"
	}
	target, err := url.Parse(path)
	if err != nil || target.Path != "/files" {
		return nil, http.StatusNotFound, "Not found"
	}
	needed := "files:read"
	if method == http.MethodPut {
		needed = "files:write"
	} else if method != http.MethodGet && method != http.MethodHead {
		return nil, http.StatusMethodNotAllowed, "Method not allowed"
	}
	if !slices.Contains(scope, needed) {
		return nil, http.StatusForbidden, "The relay token does not allow " + needed
	}
	if pin == nil {
		return local.Files(served.dispatcher, ""), 0, ""
	}
	if target.Query().Get("path") != pin.Path {
		return nil, http.StatusForbidden, "The relay token is for another file"
	}
	return local.Files(served.dispatcher, pin.Version), 0, ""
}

func (r machineRouter) Session(space string, scope []string, path string) (tunnel.SessionFunc, string) {
	served := r[space]
	if served == nil {
		return nil, "This machine does not serve the Space"
	}
	if path != "/session" || !slices.Contains(scope, "session") {
		return nil, "The relay token does not allow a session"
	}
	return func(ctx context.Context, conn tunnel.Conn, remote string) {
		served.session.ServeConn(ctx, conn, remote)
	}, ""
}

func loadMachineConfig(path string) (machineConfig, error) {
	var config machineConfig
	raw, err := os.ReadFile(path)
	if err != nil {
		return config, fmt.Errorf("read machine config: %w", err)
	}
	if err := json.Unmarshal(raw, &config); err != nil {
		return config, fmt.Errorf("parse machine config %s: %w", path, err)
	}
	if strings.TrimSpace(config.RelayURL) == "" {
		return config, fmt.Errorf("machine config %s has no relayUrl", path)
	}
	return config, nil
}

// runMachine serves every Space bound to this machine over one relay tunnel
// and returns the process exit code.
func runMachine(logger *slog.Logger, configPath string) int {
	token := strings.TrimSpace(os.Getenv("COHUB_RELAY_TOKEN"))
	_ = os.Unsetenv("COHUB_RELAY_TOKEN")
	_ = os.Unsetenv("COHUB_LOCAL_TOKEN")
	_ = os.Setenv("COHUB_SANDBOX_VERSION", buildVersion)
	// A physical screen belongs to the machine, not to whichever Space starts first.
	_ = os.Unsetenv("COHUB_DISPLAY")
	if token == "" {
		logger.Error("machine mode needs COHUB_RELAY_TOKEN")
		return 1
	}
	config, err := loadMachineConfig(configPath)
	if err != nil {
		logger.Error("failed to load machine config", slog.String("error", err.Error()))
		return 1
	}

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()
	hostname, _ := os.Hostname()
	router := machineRouter{}
	for _, entry := range config.Spaces {
		spaceLogger := logger.With(slog.String("spaceId", entry.SpaceID))
		if _, duplicate := router[entry.SpaceID]; duplicate {
			spaceLogger.Warn("Space listed twice in the machine config; serving the first folder")
			continue
		}
		cfg, err := env.LoadLocalWorkspace(entry.SpaceID, entry.Root)
		if err != nil {
			spaceLogger.Error("cannot serve Space", slog.String("root", entry.Root), slog.String("error", err.Error()))
			continue
		}
		// Ports belong to the machine too; per-Space port watching would report each port to every Space.
		cfg.PublicPorts = nil
		if err := rpc.ClearMounts(cfg); err != nil {
			spaceLogger.Warn("failed to clear mounts", slog.String("error", err.Error()))
		}
		sandbox := buildRuntime(spaceLogger, cfg, &prepareState{status: "ready"}, nil, hostname, nil, nil)
		sandbox.server.SetFSResyncOnAttach(true)
		router[entry.SpaceID] = &machineSpace{dispatcher: sandbox.dispatcher, session: sandbox.server}
		defer func() {
			sandbox.close()
			if err := rpc.ClearMounts(cfg); err != nil {
				spaceLogger.Warn("failed to clear mounts", slog.String("error", err.Error()))
			}
		}()
		spaceLogger.Info("serving Space", slog.String("workspaceDir", cfg.WorkspaceDir))
	}

	err = tunnel.Run(ctx, tunnel.Options{
		URL:    config.RelayURL,
		Token:  func(context.Context) (string, error) { return token, nil },
		Router: router,
		Logger: logger,
	})
	var fatal *tunnel.FatalError
	if errors.As(err, &fatal) {
		logger.Error("machine stopped", slog.String("error", err.Error()))
		return 3
	}
	logger.Info("machine stopped")
	return 0
}
