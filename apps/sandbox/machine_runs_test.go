package main

import (
	"context"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"
	"unicode/utf8"
)

const testRunID = "6f1c2a9e-1b2c-4d3e-8f40-5a6b7c8d9e0f"

// fakeCohub answers runs reports with queued orders and keeps the reports.
type fakeCohub struct {
	mu      sync.Mutex
	reports []runsReport
	orders  []runsOrders
}

func (f *fakeCohub) report(_ context.Context, report runsReport) (runsOrders, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.reports = append(f.reports, report)
	if len(f.orders) == 0 {
		return runsOrders{}, nil
	}
	next := f.orders[0]
	f.orders = f.orders[1:]
	return next, nil
}

func (f *fakeCohub) order(orders runsOrders) {
	f.mu.Lock()
	f.orders = append(f.orders, orders)
	f.mu.Unlock()
}

func newTestRuns(t *testing.T) (*machineRuns, *fakeCohub) {
	t.Helper()
	home := t.TempDir()
	t.Setenv("HOME", home)
	t.Setenv("USERPROFILE", home)
	cohub := &fakeCohub{}
	runs, err := newMachineRuns(filepath.Join(t.TempDir(), "runs"), cohub.report, slog.New(slog.DiscardHandler))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(runs.shutdown)
	return runs, cohub
}

func syncRuns(t *testing.T, runs *machineRuns) {
	t.Helper()
	if _, err := runs.sync(context.Background()); err != nil {
		t.Fatal(err)
	}
}

// ended waits for a run to end and answers how, as it will be reported.
func ended(t *testing.T, runs *machineRuns, id string) runEnd {
	t.Helper()
	deadline := time.Now().Add(10 * time.Second)
	for time.Now().Before(deadline) {
		if record, err := runs.readRecord(id); err == nil && record.End != nil {
			return *record.End
		}
		time.Sleep(20 * time.Millisecond)
	}
	t.Fatalf("run %s did not end", id)
	return runEnd{}
}

func TestMachineRunsRunInTheHomeFolderAndReportUntilCohubHasTheEnd(t *testing.T) {
	runs, cohub := newTestRuns(t)
	cohub.order(runsOrders{Start: []runOrder{{ID: testRunID, Command: "pwd; printf done >&2; exit 3"}}})
	syncRuns(t, runs)

	end := ended(t, runs, testRunID)
	if end.Reason != "exited" || end.ExitCode == nil || *end.ExitCode != 3 {
		t.Fatalf("end = %+v, want exited with 3", end)
	}
	home, _ := os.UserHomeDir()
	// stdout and stderr are copied into the log concurrently, so either may come first.
	if !strings.Contains(end.Output, home) || !strings.Contains(end.Output, "done") || end.OutputTruncated {
		t.Fatalf("output = %q, want the home folder and both streams", end.Output)
	}

	syncRuns(t, runs)
	last := cohub.reports[len(cohub.reports)-1]
	if len(last.Running) != 0 || len(last.Ended) != 1 || last.Ended[0].ID != testRunID {
		t.Fatalf("report = %+v, want the end", last)
	}
	if _, err := os.Stat(runs.recordPath(testRunID)); !os.IsNotExist(err) {
		t.Fatal("a reported end was kept")
	}
	syncRuns(t, runs)
	if last := cohub.reports[len(cohub.reports)-1]; len(last.Ended) != 0 {
		t.Fatalf("report = %+v, want the end reported once", last)
	}
}

func TestMachineRunsUseTheLoginEnvironment(t *testing.T) {
	if _, err := exec.LookPath("bash"); err != nil {
		t.Skip("bash is not installed")
	}
	runs, cohub := newTestRuns(t)
	if err := os.WriteFile(filepath.Join(runs.home, ".bash_profile"), []byte("export PATH=\"$HOME/tools:$PATH\"\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	cohub.order(runsOrders{Start: []runOrder{{ID: testRunID, Command: `case "$PATH" in "$HOME/tools:"*) printf found;; esac`}}})
	syncRuns(t, runs)
	if end := ended(t, runs, testRunID); end.Output != "found" {
		t.Fatalf("output = %q, want the profile's PATH", end.Output)
	}
}

func TestMachineRunsStopWhatCohubStops(t *testing.T) {
	runs, cohub := newTestRuns(t)
	cohub.order(runsOrders{Start: []runOrder{{ID: testRunID, Command: "printf started; sleep 30"}}})
	syncRuns(t, runs)
	for deadline := time.Now().Add(10 * time.Second); time.Now().Before(deadline); time.Sleep(20 * time.Millisecond) {
		if output, _ := os.ReadFile(runs.logPath(testRunID)); string(output) == "started" {
			break
		}
	}
	cohub.order(runsOrders{Stop: []string{testRunID}})
	syncRuns(t, runs)
	if report := cohub.reports[1]; len(report.Running) != 1 || report.Running[0] != testRunID {
		t.Fatalf("report = %+v, want the run running", report)
	}

	end := ended(t, runs, testRunID)
	if end.Reason != "aborted" || end.ExitCode != nil || end.Message != "Stopped" || end.Output != "started" {
		t.Fatalf("end = %+v, want stopped", end)
	}
}

func TestMachineRunsReportRunsLostWithAnEarlierSandboxd(t *testing.T) {
	dir := filepath.Join(t.TempDir(), "runs")
	if err := os.MkdirAll(dir, 0o700); err != nil {
		t.Fatal(err)
	}
	lost := &machineRuns{dir: dir}
	if err := os.WriteFile(lost.logPath(testRunID), []byte("halfway"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := lost.writeRecord(testRunID, runRecord{Started: time.Now().Add(-time.Minute)}); err != nil {
		t.Fatal(err)
	}

	t.Setenv("HOME", t.TempDir())
	cohub := &fakeCohub{}
	runs, err := newMachineRuns(dir, cohub.report, slog.New(slog.DiscardHandler))
	if err != nil {
		t.Fatal(err)
	}
	syncRuns(t, runs)
	report := cohub.reports[0]
	if len(report.Ended) != 1 || report.Ended[0].Reason != "aborted" || report.Ended[0].Output != "halfway" || report.Ended[0].DurationMs < 50_000 {
		t.Fatalf("report = %+v, want the lost run aborted with its output", report)
	}
}

func TestMachineRunsFollowOutputUntilTheRunEnds(t *testing.T) {
	runs, cohub := newTestRuns(t)
	cohub.order(runsOrders{Start: []runOrder{{ID: testRunID, Command: "printf one; sleep 1; printf two"}}})
	syncRuns(t, runs)

	following := httptest.NewRecorder()
	runs.serveOutput(following, httptest.NewRequest(http.MethodGet, "/runs/"+testRunID+"/output", nil), testRunID)
	if following.Header().Get(runStateHeader) != "running" || following.Body.String() != "onetwo" {
		t.Fatalf("followed %q (%s), want the whole output", following.Body.String(), following.Header().Get(runStateHeader))
	}

	ended(t, runs, testRunID)
	resumed := httptest.NewRecorder()
	runs.serveOutput(resumed, httptest.NewRequest(http.MethodGet, "/runs/"+testRunID+"/output?offset=3", nil), testRunID)
	if resumed.Header().Get(runStateHeader) != "ended" || resumed.Body.String() != "two" {
		t.Fatalf("resumed %q (%s), want the rest of an ended run", resumed.Body.String(), resumed.Header().Get(runStateHeader))
	}

	for _, id := range []string{"6f1c2a9e-0000-4d3e-8f40-5a6b7c8d9e0f", "../../etc/passwd"} {
		missing := httptest.NewRecorder()
		runs.serveOutput(missing, httptest.NewRequest(http.MethodGet, "/runs/x/output", nil), id)
		if missing.Code != http.StatusNotFound || missing.Header().Get(runStateHeader) != "unknown" {
			t.Fatalf("%s: status %d (%s), want 404 unknown", id, missing.Code, missing.Header().Get(runStateHeader))
		}
	}

	// A run this machine ended and no longer keeps the log of is lost, not one it never started.
	goneID := "6f1c2a9e-1111-4d3e-8f40-5a6b7c8d9e0f"
	if err := runs.writeRecord(goneID, runRecord{Started: time.Now()}); err != nil {
		t.Fatal(err)
	}
	gone := httptest.NewRecorder()
	runs.serveOutput(gone, httptest.NewRequest(http.MethodGet, "/runs/"+goneID+"/output", nil), goneID)
	if gone.Code != http.StatusNotFound || gone.Header().Get(runStateHeader) != "lost" {
		t.Fatalf("gone: status %d (%s), want 404 lost", gone.Code, gone.Header().Get(runStateHeader))
	}
}

func TestMachineRunsKeepTheLastOfALongOutputAsText(t *testing.T) {
	runs := &machineRuns{dir: t.TempDir()}
	long := strings.Repeat("é", runOutputTail)
	if err := os.WriteFile(runs.logPath(testRunID), []byte(long+"end"), 0o600); err != nil {
		t.Fatal(err)
	}
	tail, cut := runs.tail(testRunID)
	if !cut || !utf8.ValidString(tail) || !strings.HasSuffix(tail, "éend") || len(tail) > runOutputTail || strings.ContainsRune(tail, utf8.RuneError) {
		t.Fatalf("tail of %d bytes, cut %v, want the last whole characters", len(tail), cut)
	}
}
