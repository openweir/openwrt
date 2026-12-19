package main

import (
	"context"
	"errors"
	"os"
	"syscall"
	"testing"
	"time"
)

func TestUpdateOutcome(t *testing.T) {
	const result = `{"installed":"1"}`
	const reason = "Refusing package downgrade"
	failed := errors.New("exit status 1")
	for _, tc := range []struct {
		out, stderr string
		exit        error
		want, msg   string
	}{
		{result, "noise", nil, result, ""},
		{result, "noise\n" + reason + "\n", failed, "", reason},
		{"bad JSON", reason, nil, "", reason},
		{"", reason + "\nprivate details", failed, "", "verified plugin update failed"},
		{"", "", nil, "", "verified plugin update failed"},
	} {
		got, err := updateOutcome([]byte(tc.out), []byte(tc.stderr), tc.exit)
		if string(got) != tc.want || (err == nil) != (tc.msg == "") || err != nil && err.Error() != tc.msg {
			t.Errorf("%+v: got %q, %v", tc, got, err)
		}
	}
}

func TestLoadPluginUpdate(t *testing.T) {
	const result = `{"installed":"1"}`
	const reason = "Refusing package downgrade"
	for _, tc := range []struct {
		stage, out, stderr, msg string
		locked                  bool
	}{
		{"done", result, "", "", false},
		{"failed", "", reason, reason, false},
		{"interrupted", "", "", "manager restarted before completion", false},
		{"done", result, "", "", true},
	} {
		t.Run(tc.stage, func(t *testing.T) {
			dir := t.TempDir()
			ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
			defer cancel()
			s := &app{
				paths: jobPaths{journal: dir + "/tasks.json", update: dir, lock: dir + "/lock"},
				ctx:   ctx,
				jobs:  map[string]job{},
				busy:  map[string]bool{},
			}
			write := func(path, data string) {
				t.Helper()
				if err := os.WriteFile(path, []byte(data), 0600); err != nil {
					t.Fatal(err)
				}
			}
			write(s.paths.journal, `{"schema_version":1,"tasks":[{"id":"1","stage":"running","action":"plugin_update"}]}`)
			lock, err := os.Create(s.paths.lock)
			if err != nil {
				t.Fatal(err)
			}
			defer lock.Close()
			if tc.locked {
				if err := syscall.Flock(int(lock.Fd()), syscall.LOCK_EX|syscall.LOCK_NB); err != nil {
					t.Fatal(err)
				}
			}
			if tc.stage != "interrupted" {
				write(dir+"/out", tc.out)
				write(dir+"/err", tc.stderr)
			}
			if err := s.loadJobs(); err != nil {
				t.Fatal(err)
			}
			if tc.locked {
				s.mu.Lock()
				running := s.jobs["1"].Stage == "running" && s.busy["plugin"]
				s.mu.Unlock()
				if !running {
					t.Fatal("locked update did not reserve the plugin lane")
				}
				if err := syscall.Flock(int(lock.Fd()), syscall.LOCK_UN); err != nil {
					t.Fatal(err)
				}
			}
			s.activeJobs.Wait()
			got := s.jobs["1"]
			if got.Stage != tc.stage || got.Error != tc.msg || string(got.Result) != tc.out || s.busy["plugin"] {
				t.Fatalf("unexpected recovered job %+v, busy %v", got, s.busy)
			}
		})
	}
}
