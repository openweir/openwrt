package main

import (
	"context"
	"os"
	"path/filepath"
	"testing"
)

func TestRuleSizesSurviveStopAndRestart(t *testing.T) {
	path := filepath.Join(t.TempDir(), "rule_sets.json")
	var sizes ruleSizes
	sizes.open(path)
	if got := sizes.read(t.Context(), nil); got == nil || len(got) != 0 {
		t.Fatal(got)
	}
	sizes.read(t.Context(), func(context.Context) (map[string]int, error) { return map[string]int{"old": 1}, nil })
	sizes.read(t.Context(), func(context.Context) (map[string]int, error) { return map[string]int{"geo": 1204}, nil })
	if got := sizes.read(t.Context(), nil); len(got) != 1 || got["geo"] != 1204 {
		t.Fatal(got)
	}
	info, err := os.Stat(path)
	if err != nil || info.Mode().Perm() != 0600 {
		t.Fatal(info, err)
	}
	var restarted ruleSizes
	restarted.open(path)
	if got := restarted.read(t.Context(), nil); got["geo"] != 1204 {
		t.Fatal(got)
	}
	if got := restarted.read(t.Context(), func(context.Context) (map[string]int, error) { return nil, context.Canceled }); got["geo"] != 1204 {
		t.Fatal(got)
	}
	if got := restarted.read(t.Context(), func(context.Context) (map[string]int, error) { return map[string]int{}, nil }); len(got) != 0 {
		t.Fatal(got)
	}
}
