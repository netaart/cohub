package main

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/url"
	"os"
	"os/signal"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"sync"
	"syscall"
	"time"

	"github.com/cohub/apps/sandbox/env"
	"github.com/cohub/apps/sandbox/local"
	"github.com/cohub/apps/sandbox/protocol"
	"github.com/cohub/apps/sandbox/rpc"
	"github.com/cohub/apps/sandbox/tunnel"
	"github.com/cohub/apps/sandbox/ws"
	"github.com/fsnotify/fsnotify"
)

// machineConfig is written by `cohub machine up` when it pairs the machine.
// The credential is this machine's alone; Cohub keeps only its hash.
type machineConfig struct {
	APIURL     string `json:"apiUrl"`
	MachineID  string `json:"machineId"`
	Name       string `json:"name"`
	Credential string `json:"credential"`
	// Roots are the folders, with everything inside them, that this computer's
	// user allowed Cohub to serve. Cohub assigns Spaces; the machine decides.
	Roots []string `json:"roots"`
	Ports []int    `json:"ports,omitempty"`
	// PortKeys are part of each port's address and go with the port, so an old
	// address stays closed when the port is allowed again.
	PortKeys map[int]string `json:"portKeys,omitempty"`
}

var errFolderMissing = errors.New("does not exist on this computer")

func within(base, path string) bool {
	rel, err := filepath.Rel(base, path)
	return err == nil && rel != ".." && !strings.HasPrefix(rel, ".."+string(filepath.Separator)) && !filepath.IsAbs(rel)
}

// folderChecks holds the allowed folders with their symlinks resolved once, so
// one sync or listing does not resolve each allowed folder for every path.
type folderChecks struct {
	roots []string
	bases []string
}

func (c machineConfig) folderChecks() folderChecks {
	checks := folderChecks{roots: c.Roots, bases: make([]string, 0, len(c.Roots))}
	for _, allowed := range c.Roots {
		if base, err := filepath.EvalSymlinks(allowed); err == nil {
			checks.bases = append(checks.bases, base)
		}
	}
	return checks
}

// checkRoot refuses root unless it lies, symlinks resolved, within a folder
// the user allowed. Nothing is said about paths outside those folders.
func (c machineConfig) checkRoot(root string) error {
	return c.folderChecks().check(root)
}

func (c folderChecks) check(root string) error {
	refused := fmt.Errorf("%s is not a folder this computer allows; run `cohub machine serve %s` on it", root, root)
	if !slices.ContainsFunc(c.bases, func(base string) bool { return within(base, filepath.Clean(root)) }) &&
		!slices.ContainsFunc(c.roots, func(allowed string) bool { return within(filepath.Clean(allowed), filepath.Clean(root)) }) {
		return refused
	}
	resolved, err := filepath.EvalSymlinks(root)
	if errors.Is(err, os.ErrNotExist) {
		return fmt.Errorf("%s %w", root, errFolderMissing)
	}
	if err != nil {
		return err
	}
	if !slices.ContainsFunc(c.bases, func(base string) bool { return within(base, resolved) }) {
		return refused
	}
	return nil
}

type folderEntry struct {
	Name string `json:"name"`
	Path string `json:"path"`
}

type folderListing struct {
	Path    *string       `json:"path"`
	Parent  *string       `json:"parent"`
	Folders []folderEntry `json:"folders"`
}

const maxListedFolders = 1000

// listFolders lists the allowed folders, or with a path inside them, its
// subfolders that stay inside them. Hidden folders are left out.
func (c machineConfig) listFolders(path string) (folderListing, int, error) {
	folders := []folderEntry{}
	if path == "" {
		for _, root := range c.Roots {
			folders = append(folders, folderEntry{Name: root, Path: root})
		}
		return folderListing{Folders: folders}, 0, nil
	}
	checks := c.folderChecks()
	if err := checks.check(path); err != nil {
		if errors.Is(err, errFolderMissing) {
			return folderListing{}, http.StatusNotFound, err
		}
		return folderListing{}, http.StatusForbidden, err
	}
	entries, err := os.ReadDir(path)
	if err != nil {
		return folderListing{}, http.StatusInternalServerError, err
	}
	for _, entry := range entries {
		if len(folders) == maxListedFolders {
			break
		}
		full := filepath.Join(path, entry.Name())
		if strings.HasPrefix(entry.Name(), ".") {
			continue
		}
		if info, err := os.Stat(full); err != nil || !info.IsDir() || checks.check(full) != nil {
			continue
		}
		folders = append(folders, folderEntry{Name: entry.Name(), Path: full})
	}
	listing := folderListing{Path: &path, Folders: folders}
	if parent := filepath.Dir(path); parent != path && checks.check(parent) == nil {
		listing.Parent = &parent
	}
	return listing, 0, nil
}

const machineCredentialHeader = "x-machine-credential"

func loadMachineConfig(path string) (machineConfig, error) {
	var config machineConfig
	raw, err := os.ReadFile(path)
	if err != nil {
		return config, fmt.Errorf("read machine config: %w", err)
	}
	if err := json.Unmarshal(raw, &config); err != nil {
		return config, fmt.Errorf("parse machine config %s: %w", path, err)
	}
	if strings.TrimSpace(config.APIURL) == "" || !strings.HasPrefix(config.Credential, "chm_") {
		return config, fmt.Errorf("machine config %s has no apiUrl or credential; pair the machine with cohub machine up", path)
	}
	return config, nil
}

// machineAPI is the machine's side of /api/machines: its relay token and the
// folders it serves.
type machineAPI struct {
	base       string
	credential string
	instance   string
	client     *http.Client
}

// errMachineRemoved means Cohub no longer knows this credential.
var errMachineRemoved = &tunnel.FatalError{Code: tunnel.CloseRevoked, Reason: "this machine was removed from Cohub; pair it again with cohub machine up"}

// errMachineRefused means Cohub will not serve this machine now, as when its owner's account is deactivated.
var errMachineRefused = &tunnel.FatalError{Code: 403, Reason: "Cohub refused this machine"}

func (a machineAPI) call(ctx context.Context, method, path string, body, out interface{}) error {
	var payload io.Reader
	if body != nil {
		data, err := json.Marshal(body)
		if err != nil {
			return err
		}
		payload = bytes.NewReader(data)
	}
	request, err := http.NewRequestWithContext(ctx, method, strings.TrimRight(a.base, "/")+path, payload)
	if err != nil {
		return err
	}
	request.Header.Set(machineCredentialHeader, a.credential)
	if body != nil {
		request.Header.Set("content-type", "application/json")
	}
	response, err := a.client.Do(request)
	if err != nil {
		return err
	}
	defer response.Body.Close()
	if response.StatusCode == http.StatusUnauthorized {
		return errMachineRemoved
	}
	if response.StatusCode == http.StatusForbidden {
		return errMachineRefused
	}
	if response.StatusCode != http.StatusOK {
		message, _ := io.ReadAll(io.LimitReader(response.Body, 1024))
		return fmt.Errorf("%s %s: HTTP %d: %s", method, path, response.StatusCode, strings.TrimSpace(string(message)))
	}
	return json.NewDecoder(io.LimitReader(response.Body, 8<<20)).Decode(out)
}

func (a machineAPI) token(ctx context.Context) (string, string, error) {
	var result struct {
		Token    string `json:"token"`
		RelayURL string `json:"relayUrl"`
	}
	body := map[string]string{"version": buildVersion}
	if a.instance != "" {
		body["instance"] = a.instance
	}
	if err := a.call(ctx, http.MethodPost, "/api/machines/token", body, &result); err != nil {
		return "", "", err
	}
	return result.RelayURL, result.Token, nil
}

type assignment struct {
	SpaceID string `json:"spaceId"`
	Root    string `json:"root"`
	Binding string `json:"binding"`
}

func (a machineAPI) syncRuns(ctx context.Context, report runsReport) (runsOrders, error) {
	var orders runsOrders
	err := a.call(ctx, http.MethodPost, "/api/machines/runs/sync", report, &orders)
	return orders, err
}

func (a machineAPI) spaces(ctx context.Context) ([]assignment, error) {
	var result struct {
		Spaces []assignment `json:"spaces"`
	}
	err := a.call(ctx, http.MethodGet, "/api/machines/spaces", nil, &result)
	return result.Spaces, err
}

type machineSpace struct {
	root       string
	binding    string
	dispatcher *rpc.Dispatcher
	session    *ws.Server
	resync     func()
	// ctx ends every session served for this Space and every process it started.
	ctx    context.Context
	cancel context.CancelFunc
	close  func()
}

// machineRouter routes peer streams to the Spaces this machine serves now.
type machineRouter struct {
	mu     sync.RWMutex
	spaces map[string]*machineSpace
	// config gives the allowed folders, for listing them to the machine's owner.
	config func() machineConfig
	// change applies a setting the machine's owner made from Cohub.
	change func(settingsChange) (settingsResult, error)
	// addresses gives the allowed ports with their keys.
	addresses func() ([]portAddress, error)
	display   *machineDisplay
	runs      *machineRuns
	ports     openPorts
}

func (r *machineRouter) space(id string) *machineSpace {
	r.mu.RLock()
	defer r.mu.RUnlock()
	return r.spaces[id]
}

func (r *machineRouter) HTTP(space string, scope []string, pin *tunnel.Pin, method, path string) (http.Handler, int, string) {
	if space == "" {
		if strings.HasPrefix(path, "/display/") && r.display != nil && pin == nil {
			return r.display.route(scope, method, path)
		}
		if path == "/ports" {
			return r.listPorts(scope, method)
		}
		if strings.HasPrefix(path, "/ports/") {
			return r.proxyPort(scope, path)
		}
		if path == "/settings" {
			return r.settings(scope, pin, method)
		}
		if path == "/transfer" {
			return r.transfer(scope, pin, method)
		}
		if strings.HasPrefix(path, "/runs/") {
			return r.runOutput(scope, method, path)
		}
		return r.folders(scope, method, path)
	}
	served := r.space(space)
	if served == nil {
		return nil, http.StatusNotFound, "This machine does not serve the Space"
	}
	target, err := url.Parse(path)
	if err == nil && target.Path == "/preview" {
		if !slices.Contains(scope, "preview:space") || served.binding == "" || target.Query().Get("binding") != served.binding {
			return nil, http.StatusForbidden, "This preview no longer matches the Space"
		}
		if method != http.MethodGet && method != http.MethodHead {
			return nil, http.StatusMethodNotAllowed, "Method not allowed"
		}
		return local.Files(served.dispatcher, ""), 0, ""
	}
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

// folders answers a request for the machine itself: the folders it allows, or
// any folder for its owner to pick one from.
func (r *machineRouter) folders(scope []string, method, path string) (http.Handler, int, string) {
	target, err := url.Parse(path)
	if err != nil || target.Path != "/folders" || r.config == nil {
		return nil, http.StatusNotFound, "Not found"
	}
	if method != http.MethodGet {
		return nil, http.StatusMethodNotAllowed, "Method not allowed"
	}
	list := machineConfig.listFolders
	if slices.Contains(scope, "folders:browse") {
		list = machineConfig.browseFolders
	} else if !slices.Contains(scope, "folders:read") {
		return nil, http.StatusForbidden, "The relay token does not allow folders:read"
	}
	return http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		listing, status, err := list(r.config(), target.Query().Get("path"))
		w.Header().Set("content-type", "application/json")
		if err != nil {
			w.WriteHeader(status)
			_ = json.NewEncoder(w).Encode(map[string]string{"message": err.Error()})
			return
		}
		_ = json.NewEncoder(w).Encode(listing)
	}), 0, ""
}

// runOutput answers a request for a run's output, which the relay checked
// the token is for.
func (r *machineRouter) runOutput(scope []string, method, path string) (http.Handler, int, string) {
	target, err := url.Parse(path)
	if err != nil || r.runs == nil {
		return nil, http.StatusNotFound, "Not found"
	}
	id, found := strings.CutSuffix(strings.TrimPrefix(target.Path, "/runs/"), "/output")
	if !found {
		return nil, http.StatusNotFound, "Not found"
	}
	if method != http.MethodGet {
		return nil, http.StatusMethodNotAllowed, "Method not allowed"
	}
	if !slices.Contains(scope, "runs:read") {
		return nil, http.StatusForbidden, "The relay token does not allow runs:read"
	}
	return http.HandlerFunc(func(w http.ResponseWriter, request *http.Request) {
		r.runs.serveOutput(w, request, id)
	}), 0, ""
}

func (r *machineRouter) Session(space string, scope []string, path string) (tunnel.SessionFunc, string) {
	served := r.space(space)
	if served == nil {
		return nil, "This machine does not serve the Space"
	}
	if path != "/session" || !slices.Contains(scope, "session") {
		return nil, "The relay token does not allow a session"
	}
	return func(ctx context.Context, conn tunnel.Conn, remote string) {
		ctx, cancel := context.WithCancel(ctx)
		defer cancel()
		stop := context.AfterFunc(served.ctx, cancel)
		defer stop()
		if served.ctx.Err() != nil {
			return
		}
		served.session.ServeConn(ctx, conn, remote)
	}, ""
}

// machine serves the Spaces Cohub assigns to it, each with its own fence,
// file watcher, processes and mounts.
type machine struct {
	configPath string
	// config is the last machine.json that loaded; a file that fails to load
	// (a typo, a half-written edit) keeps serving what it allowed.
	configMu sync.Mutex
	config   machineConfig
	// settingsMu orders the changes this process makes to machine.json.
	settingsMu sync.Mutex
	logger     *slog.Logger
	api        machineAPI
	hostname   string
	router     *machineRouter
	syncs      chan struct{}
	mu         sync.Mutex
	send       func(tunnel.Frame) error
	// resync makes every Space report its whole tree after a reconnect, since
	// changes made while offline never reached Cohub.
	resync bool
	// fail stops the machine for good, with why.
	fail func(error)

	eventsMu   sync.Mutex
	events     []tunnel.Event
	overflowed map[string]bool
	flush      *time.Timer
}

const (
	eventFlushDelay    = 500 * time.Millisecond
	maxQueuedEvents    = 500
	assignmentsRefresh = 5 * time.Minute
)

func isMachineFatal(err error) bool {
	return errors.Is(err, errMachineRemoved) || errors.Is(err, errMachineRefused)
}

func (m *machine) requestSync() {
	select {
	case m.syncs <- struct{}{}:
	default:
	}
}

func (m *machine) connected(send func(tunnel.Frame) error) {
	m.mu.Lock()
	m.send = send
	m.resync = true
	m.mu.Unlock()
	m.requestSync()
}

func (m *machine) sender() func(tunnel.Frame) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.send
}

// publish queues a watcher batch for the relay. Batches go out together every
// eventFlushDelay, so a burst of changes wakes the relay and the API once; a
// Space with more than the queue holds is asked for a resync instead.
func (m *machine) publish(spaceID, kind string, payload interface{}) {
	m.eventsMu.Lock()
	defer m.eventsMu.Unlock()
	if m.overflowed[spaceID] {
		return
	}
	if len(m.events) >= maxQueuedEvents {
		if m.overflowed == nil {
			m.overflowed = map[string]bool{}
		}
		m.overflowed[spaceID] = true
		kept := m.events[:0]
		for _, event := range m.events {
			if event.Space != spaceID {
				kept = append(kept, event)
			}
		}
		m.events = kept
	} else {
		m.events = append(m.events, tunnel.Event{Space: spaceID, Type: kind, Payload: payload})
	}
	if m.flush == nil {
		m.flush = time.AfterFunc(eventFlushDelay, m.flushEvents)
	}
}

func (m *machine) flushEvents() {
	m.eventsMu.Lock()
	events, overflowed := m.events, m.overflowed
	m.events, m.overflowed, m.flush = nil, nil, nil
	m.eventsMu.Unlock()
	if send := m.sender(); send != nil && len(events) > 0 {
		if err := send(tunnel.Frame{T: "events", Events: events}); err != nil {
			m.logger.Warn("failed to send file changes", slog.String("error", err.Error()))
		}
	}
	for spaceID := range overflowed {
		if served := m.router.space(spaceID); served != nil {
			served.resync()
		}
	}
}

func (m *machine) disconnected() {
	m.mu.Lock()
	m.send = nil
	m.mu.Unlock()
}

// syncLoop fetches the assignments, serves them, and reports what it serves.
// A failed fetch is retried; the API also asks again whenever they change.
func (m *machine) syncLoop(ctx context.Context) {
	retry := time.NewTimer(time.Hour)
	retry.Stop()
	// Refreshing now and then catches a machine removed or refused while its tunnel stayed up.
	ticker := time.NewTicker(assignmentsRefresh)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-m.syncs:
		case <-retry.C:
		case <-ticker.C:
		}
		fetchCtx, cancel := context.WithTimeout(ctx, 30*time.Second)
		assignments, err := m.api.spaces(fetchCtx)
		cancel()
		if err != nil {
			if isMachineFatal(err) {
				m.fail(err)
				return
			}
			if ctx.Err() == nil {
				m.logger.Warn("failed to fetch this machine's Spaces", slog.String("error", err.Error()))
				retry.Reset(10 * time.Second)
			}
			continue
		}
		serving := m.reconcile(assignments)
		m.mu.Lock()
		send, resync := m.send, m.resync
		m.resync = false
		m.mu.Unlock()
		if send != nil {
			if err := send(tunnel.Frame{T: "serving", Spaces: serving}); err != nil {
				m.logger.Warn("failed to report served Spaces", slog.String("error", err.Error()))
			}
		}
		if resync {
			m.router.mu.RLock()
			for _, served := range m.router.spaces {
				served.resync()
			}
			m.router.mu.RUnlock()
		}
	}
}

// watchConfig applies machine.json when it changes, so a folder allowed on
// this computer is served, or a port no longer allowed is closed, at once.
func (m *machine) watchConfig(ctx context.Context) {
	watcher, err := fsnotify.NewWatcher()
	if err != nil {
		m.logger.Warn("cannot watch machine config", slog.String("error", err.Error()))
		return
	}
	defer watcher.Close()
	if err := watcher.Add(filepath.Dir(m.configPath)); err != nil {
		m.logger.Warn("cannot watch machine config", slog.String("error", err.Error()))
		return
	}
	for {
		select {
		case <-ctx.Done():
			return
		case event, ok := <-watcher.Events:
			if !ok {
				return
			}
			if filepath.Clean(event.Name) == filepath.Clean(m.configPath) && event.Op&(fsnotify.Create|fsnotify.Write|fsnotify.Rename) != 0 {
				m.requestSync()
				if _, err := m.portAddresses(); err != nil {
					m.logger.Warn("cannot update the port keys", slog.String("error", err.Error()))
				}
				m.router.ports.keep(m.currentConfig())
			}
		case _, ok := <-watcher.Errors:
			if !ok {
				return
			}
		}
	}
}

// currentConfig re-reads the allowed folders, which change on this computer
// while it serves, and falls back to the last config that loaded.
func (m *machine) currentConfig() machineConfig {
	config, err := loadMachineConfig(m.configPath)
	m.configMu.Lock()
	defer m.configMu.Unlock()
	if err != nil {
		m.logger.Warn("failed to reload machine config; keeping the folders allowed before", slog.String("error", err.Error()))
		return m.config
	}
	m.config = config
	return config
}

// canonicalRoot is the folder a path really names, so two assignments that
// point at the same directory never serve it as two Spaces.
func canonicalRoot(root string) string {
	clean := filepath.Clean(root)
	resolved, err := filepath.EvalSymlinks(clean)
	if err != nil {
		resolved = clean
	}
	if runtime.GOOS == "windows" {
		return strings.ToLower(resolved)
	}
	return resolved
}

// folderOwnership remembers which Space won a folder when two assignments name
// the same directory, so a restart makes the same choice.
type folderOwnership struct {
	SpaceID string `json:"spaceId"`
	Root    string `json:"root"`
	Binding string `json:"binding,omitempty"`
}

func (m *machine) ownershipPath() string {
	if m.configPath == "" {
		return ""
	}
	return strings.TrimSuffix(m.configPath, filepath.Ext(m.configPath)) + "-spaces.json"
}

func (m *machine) loadOwnership() []folderOwnership {
	path := m.ownershipPath()
	if path == "" {
		return nil
	}
	data, err := os.ReadFile(path)
	if err != nil {
		return nil
	}
	var owned []folderOwnership
	if json.Unmarshal(data, &owned) != nil {
		return nil
	}
	return owned
}

func (m *machine) saveOwnership(owned []folderOwnership) {
	path := m.ownershipPath()
	if path == "" {
		return
	}
	data, err := json.Marshal(owned)
	if err != nil {
		return
	}
	temp := path + ".tmp"
	if err := os.WriteFile(temp, data, 0o600); err != nil {
		m.logger.Warn("cannot record which Space serves a folder", slog.String("error", err.Error()))
		return
	}
	if err := os.Rename(temp, path); err != nil {
		os.Remove(temp)
		m.logger.Warn("cannot record which Space serves a folder", slog.String("error", err.Error()))
	}
}

type resolvedOwnership struct {
	spaceID string
	binding string
	root    string
	info    os.FileInfo
}

func sameOwnedFolder(item resolvedOwnership, root string, info os.FileInfo) bool {
	if item.root == root {
		return true
	}
	return item.info != nil && info != nil && os.SameFile(item.info, info)
}

// resolveOwnership reads each claim's folder once per sync, so matching many
// Spaces against many claims does no file system work per pair.
func resolveOwnership(ownership []folderOwnership, assigned map[string]assignment) []resolvedOwnership {
	resolved := make([]resolvedOwnership, 0, len(ownership))
	for _, item := range ownership {
		current, ok := assigned[item.SpaceID]
		if !ok || current.Binding != item.Binding {
			continue
		}
		root := canonicalRoot(item.Root)
		info, _ := os.Stat(root)
		resolved = append(resolved, resolvedOwnership{
			spaceID: item.SpaceID,
			binding: item.Binding,
			root:    root,
			info:    info,
		})
	}
	return resolved
}

func ownsFolder(resolved []resolvedOwnership, spaceID, binding, root string, info os.FileInfo) bool {
	for _, item := range resolved {
		if item.spaceID == spaceID && item.binding == binding && sameOwnedFolder(item, root, info) {
			return true
		}
	}
	return false
}

// claimedByOther names the Space that still claims this folder through its
// current binding, even when its path to it is missing right now (a link or a
// drive away).
func claimedByOther(resolved []resolvedOwnership, spaceID, root string, info os.FileInfo) string {
	for _, item := range resolved {
		if item.spaceID != spaceID && sameOwnedFolder(item, root, info) {
			return item.spaceID
		}
	}
	return ""
}

func (m *machine) reconcile(assignments []assignment) []tunnel.Serving {
	checks := m.currentConfig().folderChecks()
	type wantedSpace struct {
		root    string
		binding string
	}
	type refusedSpace struct {
		reason  string
		binding string
	}
	type candidate struct {
		spaceID string
		root    string
		binding string
		info    os.FileInfo
		active  bool
		owned   bool
		claimed string
	}
	ownership := m.loadOwnership()
	assigned := make(map[string]assignment, len(assignments))
	for _, item := range assignments {
		assigned[item.SpaceID] = item
	}
	resolved := resolveOwnership(ownership, assigned)
	refused := map[string]refusedSpace{}
	candidates := make([]candidate, 0, len(assignments))
	seenIDs := map[string]bool{}
	for _, item := range assignments {
		if seenIDs[item.SpaceID] {
			continue
		}
		seenIDs[item.SpaceID] = true
		if err := checks.check(item.Root); err != nil {
			refused[item.SpaceID] = refusedSpace{err.Error(), item.Binding}
			continue
		}
		root := canonicalRoot(item.Root)
		// A symlink inside an allowed folder may not name a folder outside it.
		if root != filepath.Clean(item.Root) {
			if err := checks.check(root); err != nil {
				refused[item.SpaceID] = refusedSpace{err.Error(), item.Binding}
				continue
			}
		}
		info, err := os.Stat(root)
		if err != nil {
			refused[item.SpaceID] = refusedSpace{err.Error(), item.Binding}
			continue
		}
		served := m.router.space(item.SpaceID)
		candidates = append(candidates, candidate{
			spaceID: item.SpaceID,
			root:    root,
			binding: item.Binding,
			info:    info,
			active:  served != nil && served.root == root && served.binding == item.Binding,
			owned:   ownsFolder(resolved, item.SpaceID, item.Binding, root, info),
			claimed: claimedByOther(resolved, item.SpaceID, root, info),
		})
	}
	present := make(map[string]bool, len(candidates))
	for _, item := range candidates {
		present[item.spaceID] = true
	}
	// Another Space still claims this folder but its own folder is out of reach:
	// refuse this one too, so writes do not land in a Space that has no claim.
	allowed := candidates[:0]
	for _, item := range candidates {
		if item.claimed != "" && !present[item.claimed] {
			refused[item.spaceID] = refusedSpace{fmt.Sprintf("Another Space (%s) claims this folder", item.claimed), item.binding}
			continue
		}
		allowed = append(allowed, item)
	}
	candidates = allowed
	var kept []candidate
	for _, item := range candidates {
		duplicate := -1
		// Case-insensitive folders can spell one directory two ways; the file identity tells them apart.
		for index, other := range kept {
			if other.root == item.root || os.SameFile(other.info, item.info) {
				duplicate = index
				break
			}
		}
		if duplicate < 0 {
			kept = append(kept, item)
			continue
		}
		other := kept[duplicate]
		// The recorded owner keeps the folder, then the Space already serving it,
		// then the lower Space id: a sync or a restart never swaps the owner on its own.
		itemWins := item.owned != other.owned && item.owned
		same := item.owned == other.owned
		if same && item.active != other.active {
			itemWins = item.active
		} else if same && item.active == other.active {
			itemWins = item.spaceID < other.spaceID
		}
		if itemWins {
			refused[other.spaceID] = refusedSpace{fmt.Sprintf("Another Space (%s) already serves this folder", item.spaceID), other.binding}
			kept[duplicate] = item
		} else {
			refused[item.spaceID] = refusedSpace{fmt.Sprintf("Another Space (%s) already serves this folder", other.spaceID), item.binding}
		}
	}
	wanted := make(map[string]wantedSpace, len(kept))
	owned := make([]folderOwnership, 0, len(kept)+len(ownership))
	keptIDs := map[string]bool{}
	for _, item := range kept {
		wanted[item.spaceID] = wantedSpace{item.root, item.binding}
		keptIDs[item.spaceID] = true
		owned = append(owned, folderOwnership{SpaceID: item.spaceID, Root: item.root, Binding: item.binding})
	}
	// Keep a Space's claim while its folder is unreachable; only an unbind or a
	// rebind ends it.
	for _, item := range ownership {
		if keptIDs[item.SpaceID] {
			continue
		}
		if current, ok := assigned[item.SpaceID]; ok && current.Binding == item.Binding {
			owned = append(owned, item)
		}
	}
	m.router.mu.Lock()
	var stale []*machineSpace
	for id, served := range m.router.spaces {
		next, ok := wanted[id]
		if !ok || next.root != served.root || next.binding != served.binding {
			stale = append(stale, served)
			delete(m.router.spaces, id)
		}
	}
	m.router.mu.Unlock()
	for _, served := range stale {
		served.close()
	}

	serving := make([]tunnel.Serving, 0, len(wanted)+len(refused))
	for id, item := range refused {
		serving = append(serving, tunnel.Serving{SpaceID: id, Binding: item.binding, Error: item.reason})
	}
	failed := map[string]bool{}
	for id, item := range wanted {
		if m.router.space(id) == nil {
			served, err := m.serve(id, item.root, item.binding)
			if err != nil {
				failed[id] = true
				m.logger.Error("cannot serve Space", slog.String("spaceId", id), slog.String("root", item.root), slog.String("error", err.Error()))
				serving = append(serving, tunnel.Serving{SpaceID: id, Binding: item.binding, Error: err.Error()})
				continue
			}
			m.router.mu.Lock()
			m.router.spaces[id] = served
			m.router.mu.Unlock()
		}
		serving = append(serving, tunnel.Serving{SpaceID: id, Binding: item.binding})
	}
	if len(failed) > 0 {
		owned = slices.DeleteFunc(owned, func(item folderOwnership) bool { return failed[item.SpaceID] })
	}
	if !slices.Equal(ownership, owned) {
		m.saveOwnership(owned)
	}
	return serving
}

func (m *machine) serve(spaceID, root, binding string) (*machineSpace, error) {
	logger := m.logger.With(slog.String("spaceId", spaceID))
	cfg, err := env.LoadLocalWorkspace(spaceID, root)
	if err != nil {
		return nil, err
	}
	// Ports belong to the machine; per-Space port watching would report each port to every Space.
	cfg.PublicPorts = nil
	if err := rpc.ClearMounts(cfg); err != nil {
		logger.Warn("failed to clear mounts", slog.String("error", err.Error()))
	}
	// Like the Gateway, watcher batches go to Cohub rather than to attached sessions; Cohub publishes them.
	fsSink := func(payload protocol.FSChangedPayload) { m.publish(spaceID, "fs.changed", payload) }
	sandbox := buildRuntime(logger, cfg, &prepareState{status: "ready"}, nil, m.hostname, fsSink, nil)
	logger.Info("serving Space", slog.String("workspaceDir", cfg.WorkspaceDir))
	ctx, cancel := context.WithCancel(context.Background())
	return &machineSpace{
		root:       root,
		binding:    binding,
		dispatcher: sandbox.dispatcher,
		session:    sandbox.server,
		resync:     sandbox.requestFSResync,
		ctx:        ctx,
		cancel:     cancel,
		close: func() {
			cancel()
			sandbox.processes.AbortAll()
			sandbox.close()
			if err := rpc.ClearMounts(cfg); err != nil {
				logger.Warn("failed to clear mounts", slog.String("error", err.Error()))
			}
			logger.Info("stopped serving Space")
		},
	}, nil
}

func (m *machine) closeAll() {
	m.router.mu.Lock()
	spaces := m.router.spaces
	m.router.spaces = map[string]*machineSpace{}
	m.router.mu.Unlock()
	for _, served := range spaces {
		served.close()
	}
}

// runMachine serves this machine's Spaces over one relay tunnel and returns
// the process exit code: 3 when Cohub refused the machine for good.
func runMachine(logger *slog.Logger, configPath string) int {
	// Commands run as this user; no Cohub token of the CLI that started sandboxd may reach them.
	for _, key := range []string{"COHUB_EXECUTION_TOKEN", "COHUB_RELAY_TOKEN", "COHUB_LOCAL_TOKEN", "COHUB_SANDBOX_RPC_TOKEN"} {
		_ = os.Unsetenv(key)
	}
	_ = os.Setenv("COHUB_SANDBOX_VERSION", buildVersion)
	// A physical screen belongs to the machine, not to whichever Space starts first.
	_ = os.Unsetenv("COHUB_DISPLAY")
	config, err := loadMachineConfig(configPath)
	if err != nil {
		logger.Error("failed to load machine config", slog.String("error", err.Error()))
		return 1
	}
	logger = logger.With(slog.String("machine", config.Name))

	signalCtx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()
	ctx, cancel := context.WithCancel(signalCtx)
	defer cancel()
	var fatalMu sync.Mutex
	var fatalErr error
	fail := func(err error) {
		fatalMu.Lock()
		if fatalErr == nil {
			fatalErr = err
		}
		fatalMu.Unlock()
		cancel()
	}
	hostname, _ := os.Hostname()
	// The credential header must never follow a redirect to another host.
	client := &http.Client{
		Timeout:       30 * time.Second,
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}
	instanceBytes := make([]byte, 16)
	_, _ = rand.Read(instanceBytes)
	instance := hex.EncodeToString(instanceBytes)
	m := &machine{
		configPath: configPath,
		config:     config,
		logger:     logger,
		api:        machineAPI{base: config.APIURL, credential: config.Credential, instance: instance, client: client},
		hostname:   hostname,
		router:     &machineRouter{spaces: map[string]*machineSpace{}},
		syncs:      make(chan struct{}, 1),
		fail:       fail,
	}
	m.router.config = m.currentConfig
	m.router.change = m.changeSettings
	m.router.addresses = m.portAddresses
	m.router.display = &machineDisplay{configPath: configPath, machineID: config.MachineID, logger: logger, spec: "auto"}
	dir, err := runsDir(config.APIURL, config.MachineID)
	reportRuns := func(reportCtx context.Context, report runsReport) (runsOrders, error) {
		report.Instance = instance
		orders, err := m.api.syncRuns(reportCtx, report)
		if isMachineFatal(err) {
			m.fail(err)
		}
		return orders, err
	}
	if err == nil {
		m.router.runs, err = newMachineRuns(dir, reportRuns, logger)
	}
	if err != nil {
		logger.Error("cannot run commands", slog.String("error", err.Error()))
		return 1
	}
	runsCtx, stopRuns := context.WithCancel(ctx)
	defer func() {
		stopRuns()
		m.router.runs.shutdown()
	}()
	defer m.closeAll()
	go m.syncLoop(ctx)
	go m.watchConfig(ctx)
	go m.router.runs.loop(runsCtx)
	m.router.runs.requestSync()

	err = tunnel.Run(ctx, tunnel.Options{
		Dial:   m.api.token,
		Router: m.router,
		Logger: logger,
		OnConnected: func(send func(tunnel.Frame) error) {
			m.connected(send)
			m.router.runs.requestSync()
		},
		OnDisconnected: m.disconnected,
		OnSync:         m.requestSync,
		OnRuns:         m.router.runs.requestSync,
	})
	fatalMu.Lock()
	refused := fatalErr
	fatalMu.Unlock()
	if refused == nil {
		var fatal *tunnel.FatalError
		if errors.As(err, &fatal) {
			refused = err
		}
	}
	if refused != nil {
		logger.Error("machine stopped", slog.String("error", refused.Error()))
		return 3
	}
	logger.Info("machine stopped")
	return 0
}
