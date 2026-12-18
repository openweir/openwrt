package subscription

import (
	"os"
	"path/filepath"
	"testing"
)

func BenchmarkReadSources(b *testing.B) {
	s := OpenStore(b.TempDir())
	sets := filepath.Join(b.TempDir(), "sets")
	if err := os.Mkdir(sets, 0700); err != nil {
		b.Fatal(err)
	}
	p, err := Parse("feed", largeClash(1000, 5000))
	if err != nil {
		b.Fatal(err)
	}
	for range 2 {
		t, err := s.Begin("feed")
		if err != nil {
			b.Fatal(err)
		}
		if err = s.Commit(t, Candidate{Profile: p, Decision: "ready"}); err != nil {
			b.Fatal(err)
		}
	}
	b.Run("schedule", func(b *testing.B) {
		list := s.RefreshSchedule()
		for b.Loop() {
			v, err := list()
			if err != nil || len(v) != 1 || !v[0].Ready {
				b.Fatal(err)
			}
		}
	})
	b.Run("collect", func(b *testing.B) {
		for b.Loop() {
			if err := s.CollectSets(sets); err != nil {
				b.Fatal(err)
			}
		}
	})
	b.Run("snapshot", func(b *testing.B) {
		for b.Loop() {
			if _, err := s.SnapshotReader().Load("feed"); err != nil {
				b.Fatal(err)
			}
		}
	})
}
