package main

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/cohub/apps/sandbox/process"
)

const (
	// runOutputTail is how much of a run's output Cohub keeps; it matches
	// MACHINE_RUN_OUTPUT_TAIL_BYTES. The machine keeps all of it, up to runLogLimit.
	runOutputTail     = 64 << 10
	runLogLimit       = 1 << 30
	keptRunLogs       = 100
	maxEndedPerReport = 20
	runsSyncInterval  = 2 * time.Minute
	runsRetryDelay    = 10 * time.Second
	runFollowPoll     = 250 * time.Millisecond
	// runFollowIdle ends a quiet output stream before proxies drop it; readers ask again.
	runFollowIdle    = 50 * time.Second
	runShutdownGrace = 5 * time.Second
	runStateHeader   = "x-cohub-run-state"
)

var runIDPattern = regexp.MustCompile(`^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`)

type runEnd struct {
	ID              string `json:"id"`
	Reason          string `json:"reason"`
	ExitCode        *int   `json:"exitCode"`
	Message         string `json:"message,omitempty"`
	Output          string `json:"output"`
	OutputTruncated bool   `json:"outputTruncated"`
	DurationMs      int64  `json:"durationMs"`
}

type runsReport struct {
	// Instance is this sandboxd process; Cohub lets only the current one claim or lose runs.
	Instance string   `json:"instance,omitempty"`
	Running  []string `json:"running"`
	// Ending are runs that have ended here but whose ends are still queued for
	// reporting, so Cohub does not take them for lost.
	Ending   []string `json:"ending,omitempty"`
	Ended    []runEnd `json:"ended"`
	Stopping bool     `json:"stopping,omitempty"`
}

type runOrder struct {
	ID      string `json:"id"`
	Command string `json:"command"`
}

type runsOrders struct {
	Start []runOrder `json:"start"`
	Stop  []string   `json:"stop"`
}

// runRecord is kept beside a run's log until Cohub has its end, so an end
// survives sandboxd restarting, and a run sandboxd lost with it is reported.
type runRecord struct {
	Started time.Time `json:"started"`
	End     *runEnd   `json:"end,omitempty"`
}

type activeRun struct {
	id        string
	processID string
	started   time.Time
	// stopping says why sandboxd stopped it, when it did.
	stopping string
	done     chan struct{}
}

// machineRuns runs the commands Cohub asks this machine to run, in the home
// folder of the user sandboxd runs as, for as long as they take. Each run's
// whole output stays here in a log; Cohub gets how it ended and the last of
// its output, and reads the rest through the relay.
type machineRuns struct {
	dir       string
	home      string
	report    func(ctx context.Context, report runsReport) (runsOrders, error)
	processes *process.Manager
	logger    *slog.Logger
	syncs     chan struct{}
	lock      *os.File

	mu     sync.Mutex
	active map[string]*activeRun
	closed bool
	// starting counts start() calls past the closed check, so shutdown can
	// wait for them to register their runs before it stops everything.
	starting sync.WaitGroup
	// loopDone closes when the sync loop returns; shutdown waits for it so its
	// own report is the last word.
	loopStarted bool
	loopDone    chan struct{}
}

func newMachineRuns(dir string, report func(context.Context, runsReport) (runsOrders, error), logger *slog.Logger) (*machineRuns, error) {
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return nil, fmt.Errorf("cannot create %s: %w", dir, err)
	}
	lock, err := lockRunsDir(dir)
	if err != nil {
		return nil, err
	}
	home, err := os.UserHomeDir()
	if err != nil {
		return nil, fmt.Errorf("no home folder to run commands in: %w", err)
	}
	r := &machineRuns{
		dir:       dir,
		home:      home,
		report:    report,
		processes: process.NewManager(logger),
		logger:    logger,
		syncs:     make(chan struct{}, 1),
		lock:      lock,
		active:    map[string]*activeRun{},
		loopDone:  make(chan struct{}),
	}
	r.recover()
	return r, nil
}

// runsDir keeps each endpoint and machine pairing's runs apart, so another
// machine or a pairing made after removal never reports the old runs.
func runsDir(apiURL, machineID string) (string, error) {
	cache, err := os.UserCacheDir()
	if err != nil {
		return "", fmt.Errorf("no cache folder for runs: %w", err)
	}
	key := sha256.Sum256([]byte(strings.TrimRight(apiURL, "/") + "\x00" + machineID))
	return filepath.Join(cache, "cohub", "machine", "runs", hex.EncodeToString(key[:16])), nil
}

func (r *machineRuns) logPath(id string) string    { return filepath.Join(r.dir, id+".log") }
func (r *machineRuns) recordPath(id string) string { return filepath.Join(r.dir, id+".json") }

func (r *machineRuns) requestSync() {
	select {
	case r.syncs <- struct{}{}:
	default:
	}
}

// recover turns runs a previous sandboxd left running into ended ones: their
// processes went with it, or at least out of its hands.
func (r *machineRuns) recover() {
	records, _ := filepath.Glob(filepath.Join(r.dir, "*.json"))
	for _, path := range records {
		id := strings.TrimSuffix(filepath.Base(path), ".json")
		record, err := r.readRecord(id)
		if err != nil || record.End != nil {
			continue
		}
		finished := record.Started
		if info, err := os.Stat(r.logPath(id)); err == nil {
			finished = info.ModTime()
		}
		end := r.ended(id, record.Started, finished, nil, "aborted", "sandboxd stopped while this ran; it may still be running on the machine", false)
		if err := r.writeRecord(id, runRecord{Started: record.Started, End: &end}); err != nil {
			r.logger.Warn("failed to record a lost run", slog.String("runId", id), slog.String("error", err.Error()))
		}
	}
}

func (r *machineRuns) readRecord(id string) (runRecord, error) {
	var record runRecord
	data, err := os.ReadFile(r.recordPath(id))
	if err != nil {
		return record, err
	}
	return record, json.Unmarshal(data, &record)
}

func (r *machineRuns) writeRecord(id string, record runRecord) error {
	data, err := json.Marshal(record)
	if err != nil {
		return err
	}
	temporary := r.recordPath(id) + ".tmp"
	if err := os.WriteFile(temporary, data, 0o600); err != nil {
		return err
	}
	return os.Rename(temporary, r.recordPath(id))
}

// endedRecords are the ends Cohub does not have yet.
func (r *machineRuns) endedRecords() []runEnd {
	paths, _ := filepath.Glob(filepath.Join(r.dir, "*.json"))
	sort.Strings(paths)
	var ends []runEnd
	for _, path := range paths {
		record, err := r.readRecord(strings.TrimSuffix(filepath.Base(path), ".json"))
		if err == nil && record.End != nil {
			ends = append(ends, *record.End)
		}
	}
	return ends
}

func (r *machineRuns) loop(ctx context.Context) {
	r.mu.Lock()
	r.loopStarted = true
	r.mu.Unlock()
	defer close(r.loopDone)
	ticker := time.NewTicker(runsSyncInterval)
	defer ticker.Stop()
	retry := time.NewTimer(time.Hour)
	retry.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-r.syncs:
		case <-ticker.C:
		case <-retry.C:
		}
		more, err := r.sync(ctx)
		if err != nil {
			if ctx.Err() == nil {
				r.logger.Warn("failed to sync runs", slog.String("error", err.Error()))
				retry.Reset(runsRetryDelay)
			}
			continue
		}
		if more {
			r.requestSync()
		}
	}
}

// sync reports what runs and what ended, then starts and stops what Cohub
// says. It answers whether ends are left to report.
func (r *machineRuns) sync(ctx context.Context) (bool, error) {
	return r.syncWith(ctx, false)
}

// syncWith reports under one snapshot: the running runs are read before the
// ended ones, so a run that finishes in between appears in both rather than
// neither. A stopping report ends pending runs on Cohub instead of claiming
// new ones, since this sandboxd will not start them.
func (r *machineRuns) syncWith(ctx context.Context, stopping bool) (bool, error) {
	r.mu.Lock()
	running := make([]string, 0, len(r.active))
	for id := range r.active {
		running = append(running, id)
	}
	r.mu.Unlock()
	allEnded := r.endedRecords()
	more := len(allEnded) > maxEndedPerReport
	ended := allEnded
	var ending []string
	if more {
		ended = allEnded[:maxEndedPerReport]
		ending = make([]string, 0, len(allEnded)-maxEndedPerReport)
		for _, end := range allEnded[maxEndedPerReport:] {
			ending = append(ending, end.ID)
		}
	}
	if ended == nil {
		ended = []runEnd{}
	}

	callCtx, cancel := context.WithTimeout(ctx, 30*time.Second)
	orders, err := r.report(callCtx, runsReport{Running: running, Ending: ending, Ended: ended, Stopping: stopping})
	cancel()
	if err != nil {
		return false, err
	}
	for _, end := range ended {
		if err := os.Remove(r.recordPath(end.ID)); err != nil && !errors.Is(err, os.ErrNotExist) {
			r.logger.Warn("failed to forget a reported run", slog.String("runId", end.ID), slog.String("error", err.Error()))
		}
	}
	if stopping {
		return more, nil
	}
	for _, id := range orders.Stop {
		r.stop(id, "Stopped")
	}
	for _, order := range orders.Start {
		r.start(order.ID, order.Command)
	}
	return more, nil
}

func (r *machineRuns) start(id, command string) {
	if !runIDPattern.MatchString(id) {
		r.logger.Warn("refused a run with an invalid id", slog.String("runId", id))
		return
	}
	r.mu.Lock()
	_, running := r.active[id]
	closed := r.closed
	if !running && !closed {
		r.starting.Add(1)
	}
	r.mu.Unlock()
	if running || closed {
		return
	}
	defer r.starting.Done()
	if _, err := os.Stat(r.recordPath(id)); err == nil {
		return
	}
	r.prune()
	started := time.Now()
	fail := func(message string) {
		end := r.ended(id, started, time.Now(), nil, "aborted", message, false)
		if err := r.writeRecord(id, runRecord{Started: started, End: &end}); err != nil {
			r.logger.Warn("failed to record a run that did not start", slog.String("runId", id), slog.String("error", err.Error()))
		}
		r.requestSync()
	}
	// The log, its record and the active entry appear together under the lock:
	// a reader never sees a log for a run that is not tracked yet, and so
	// never mistakes a starting run for an ended one.
	r.mu.Lock()
	file, err := os.OpenFile(r.logPath(id), os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o600)
	if err != nil {
		r.mu.Unlock()
		fail("Could not keep the output: " + err.Error())
		return
	}
	if err := r.writeRecord(id, runRecord{Started: started}); err != nil {
		r.mu.Unlock()
		_ = file.Close()
		fail("Could not record the run: " + err.Error())
		return
	}
	run := &activeRun{id: id, started: started, done: make(chan struct{})}
	r.active[id] = run
	r.mu.Unlock()
	processID, stdout, stderr, exits, err := r.processes.StartWithOptions("machine-run:"+id, process.StartOptions{Command: command, Login: true, CWD: r.home})
	if err != nil {
		r.mu.Lock()
		delete(r.active, id)
		r.mu.Unlock()
		close(run.done)
		_ = file.Close()
		fail(err.Error())
		return
	}
	r.mu.Lock()
	run.processID = processID
	r.mu.Unlock()
	r.logger.Info("run started", slog.String("runId", id))

	output := &runLog{file: file, limit: runLogLimit}
	var copies sync.WaitGroup
	for _, stream := range []io.Reader{stdout, stderr} {
		copies.Add(1)
		go func(stream io.Reader) {
			defer copies.Done()
			_, _ = io.Copy(output, stream)
		}(stream)
	}
	go func() {
		exit := <-exits
		copies.Wait()
		_ = file.Close()
		r.finish(run, exit, output.dropped)
	}()
}

func (r *machineRuns) finish(run *activeRun, exit process.ExitInfo, dropped bool) {
	r.mu.Lock()
	stopping := run.stopping
	r.mu.Unlock()
	reason, message, exitCode := "exited", "", exit.ExitCode
	if exit.Reason != "exited" || stopping != "" {
		reason, message, exitCode = "aborted", stopping, nil
	}
	if dropped {
		message = strings.TrimSpace(message + " Output past 1 GiB was not kept.")
	}
	end := r.ended(run.id, run.started, time.Now(), exitCode, reason, message, exit.OutputTruncated)
	if err := r.writeRecord(run.id, runRecord{Started: run.started, End: &end}); err != nil {
		r.logger.Warn("failed to record how a run ended", slog.String("runId", run.id), slog.String("error", err.Error()))
	}
	r.mu.Lock()
	delete(r.active, run.id)
	r.mu.Unlock()
	close(run.done)
	r.logger.Info("run ended", slog.String("runId", run.id), slog.String("reason", reason))
	r.requestSync()
}

// ended describes how a run ended, with the last of its output.
func (r *machineRuns) ended(id string, started, finished time.Time, exitCode *int, reason, message string, truncated bool) runEnd {
	output, cut := r.tail(id)
	if len(message) > 1000 {
		message = strings.ToValidUTF8(message[:1000], "")
	}
	return runEnd{
		ID:              id,
		Reason:          reason,
		ExitCode:        exitCode,
		Message:         message,
		Output:          output,
		OutputTruncated: truncated || cut,
		DurationMs:      max(0, finished.Sub(started).Milliseconds()),
	}
}

// tail is the last runOutputTail bytes of a run's output, as valid UTF-8, and
// whether there was more.
func (r *machineRuns) tail(id string) (string, bool) {
	file, err := os.Open(r.logPath(id))
	if err != nil {
		return "", false
	}
	defer file.Close()
	info, err := file.Stat()
	if err != nil {
		return "", false
	}
	offset := max(0, info.Size()-runOutputTail)
	data := make([]byte, info.Size()-offset)
	if _, err := file.ReadAt(data, offset); err != nil && !errors.Is(err, io.EOF) {
		return "", false
	}
	if offset > 0 {
		for skipped := 0; skipped < utf8.UTFMax && len(data) > 0 && !utf8.RuneStart(data[0]); skipped++ {
			data = data[1:]
		}
	}
	return strings.ToValidUTF8(string(data), "\uFFFD"), offset > 0
}

func (r *machineRuns) stop(id, why string) {
	r.mu.Lock()
	run := r.active[id]
	if run != nil && run.stopping == "" {
		run.stopping = why
	}
	r.mu.Unlock()
	if run == nil {
		return
	}
	if err := r.processes.Abort(run.processID); err != nil {
		r.logger.Warn("failed to stop a run", slog.String("runId", id), slog.String("error", err.Error()))
	}
}

// shutdown stops every run, since sandboxd will not be there to report them,
// and tells Cohub how they ended if it can.
func (r *machineRuns) shutdown() {
	r.mu.Lock()
	r.closed = true
	started := r.loopStarted
	r.mu.Unlock()
	if started {
		select {
		case <-r.loopDone:
		case <-time.After(runShutdownGrace):
		}
	}
	// A start() that passed its closed check registers its run here; wait for
	// it so shutdown stops that command too.
	r.starting.Wait()
	r.mu.Lock()
	runs := make([]*activeRun, 0, len(r.active))
	for _, run := range r.active {
		runs = append(runs, run)
	}
	r.mu.Unlock()
	for _, run := range runs {
		r.stop(run.id, "The machine's sandboxd stopped")
	}
	deadline := time.Now().Add(runShutdownGrace)
wait:
	for _, run := range runs {
		wait := time.Until(deadline)
		if wait <= 0 {
			break
		}
		timer := time.NewTimer(wait)
		select {
		case <-run.done:
			timer.Stop()
		case <-timer.C:
			break wait
		}
	}
	ctx, cancel := context.WithTimeout(context.Background(), runShutdownGrace)
	defer cancel()
	for {
		more, err := r.syncWith(ctx, true)
		if err != nil {
			r.logger.Warn("failed to report runs before stopping; they are reported on the next start", slog.String("error", err.Error()))
			return
		}
		if !more || ctx.Err() != nil {
			return
		}
	}
}

// prune keeps the newest logs; those of runs still running or not reported
// yet stay.
func (r *machineRuns) prune() {
	logs, _ := filepath.Glob(filepath.Join(r.dir, "*.log"))
	if len(logs) < keptRunLogs {
		return
	}
	type entry struct {
		path     string
		modified time.Time
	}
	entries := make([]entry, 0, len(logs))
	for _, path := range logs {
		if info, err := os.Stat(path); err == nil {
			entries = append(entries, entry{path, info.ModTime()})
		}
	}
	sort.Slice(entries, func(a, b int) bool { return entries[a].modified.After(entries[b].modified) })
	for _, old := range entries[min(len(entries), keptRunLogs-1):] {
		id := strings.TrimSuffix(filepath.Base(old.path), ".log")
		if _, err := os.Stat(r.recordPath(id)); err == nil {
			continue
		}
		_ = os.Remove(old.path)
	}
}

// serveOutput streams a run's output from offset, following it while it runs.
func (r *machineRuns) serveOutput(w http.ResponseWriter, request *http.Request, id string) {
	offset, err := strconv.ParseInt(request.URL.Query().Get("offset"), 10, 64)
	if err != nil || offset < 0 {
		offset = 0
	}
	r.mu.Lock()
	run := r.active[id]
	r.mu.Unlock()
	var file *os.File
	if runIDPattern.MatchString(id) {
		file, err = os.Open(r.logPath(id))
	}
	if file != nil && err == nil {
		// The run may have registered while the file was opening.
		r.mu.Lock()
		if current := r.active[id]; current != nil {
			run = current
		}
		r.mu.Unlock()
	}
	if file == nil || err != nil {
		// A run that ended here and whose log is gone is lost; one with no record was never started here.
		state, message := "unknown", "This machine has not started that run"
		if _, statErr := os.Stat(r.recordPath(id)); statErr == nil {
			state, message = "lost", "This machine no longer has that run's output"
		}
		w.Header().Set("content-type", "application/json")
		w.Header().Set(runStateHeader, state)
		w.WriteHeader(http.StatusNotFound)
		_ = json.NewEncoder(w).Encode(map[string]string{"message": message})
		return
	}
	defer file.Close()
	if _, err := file.Seek(offset, io.SeekStart); err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	state := "ended"
	var done <-chan struct{}
	if run != nil {
		state, done = "running", run.done
	}
	w.Header().Set("content-type", "application/octet-stream")
	w.Header().Set(runStateHeader, state)
	w.WriteHeader(http.StatusOK)

	buffer := make([]byte, 64<<10)
	quiet := time.Now()
	for {
		n, err := file.Read(buffer)
		if n > 0 {
			if _, err := w.Write(buffer[:n]); err != nil {
				return
			}
			quiet = time.Now()
			continue
		}
		if err != nil && !errors.Is(err, io.EOF) {
			return
		}
		if done == nil {
			return
		}
		select {
		case <-done:
			// Read what it wrote last, then end.
			done = nil
		case <-request.Context().Done():
			return
		case <-time.After(runFollowPoll):
			if time.Since(quiet) > runFollowIdle {
				return
			}
		}
	}
}

// runLog keeps a run's output, both streams in the order they arrive, up to
// its limit.
type runLog struct {
	mu      sync.Mutex
	file    *os.File
	size    int64
	limit   int64
	dropped bool
}

func (l *runLog) Write(data []byte) (int, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	keep := data[:min(int64(len(data)), max(0, l.limit-l.size))]
	if len(keep) < len(data) {
		l.dropped = true
	}
	if len(keep) > 0 {
		written, err := l.file.Write(keep)
		l.size += int64(written)
		if err != nil {
			// Keep draining the command, so it never blocks on output nobody keeps.
			l.dropped = true
		}
	}
	return len(data), nil
}
