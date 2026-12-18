package router

import (
	"context"
	"errors"
	"sync"
	"sync/atomic"
	"testing"
	"testing/synctest"
	"time"
)

func TestChoiceRetry(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		var calls atomic.Int32
		m, end := runningTest(t, fakeService{selectNode: func(context.Context, string, string) error {
			if calls.Add(1) <= 2 {
				return errors.New("busy")
			}
			return nil
		}}, time.Second)
		defer end()
		synctest.Wait()
		rev, err := m.Choose(m.Status(), "A", "1")
		if err != nil {
			t.Fatal(err)
		}
		for n, delay := range []time.Duration{250 * time.Millisecond, 500 * time.Millisecond} {
			synctest.Wait()
			r := m.GroupState("primary")["A"]
			if r.State != "pending" || r.Error == "" || m.Status().Applied == rev || calls.Load() != int32(n+1) {
				t.Fatalf("after %d calls: %+v", calls.Load(), r)
			}
			time.Sleep(delay)
		}
		synctest.Wait()
		r := m.GroupState("primary")["A"]
		if r.State != "applied" || r.Applied != "1" || r.Error != "" || m.Status().Applied != rev || calls.Load() != 3 {
			t.Fatalf("after %d calls: %+v", calls.Load(), r)
		}
	})
}

func TestChoiceRetrySuperseded(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		var mu sync.Mutex
		var calls string
		seen := func() string { mu.Lock(); defer mu.Unlock(); return calls }
		m, end := runningTest(t, fakeService{selectNode: func(_ context.Context, _, node string) error {
			mu.Lock()
			calls += node
			mu.Unlock()
			if node == "1" {
				return errors.New("busy")
			}
			return nil
		}}, time.Second)
		defer end()
		synctest.Wait()
		if _, err := m.Choose(m.Status(), "A", "1"); err != nil {
			t.Fatal(err)
		}
		synctest.Wait()
		if _, err := m.Choose(m.Status(), "A", "2"); err != nil {
			t.Fatal(err)
		}
		synctest.Wait()
		if r := m.GroupState("primary")["A"]; r.Applied != "2" || seen() != "12" {
			t.Fatalf("calls %q: %+v", seen(), r)
		}
		time.Sleep(time.Second)
		synctest.Wait()
		if seen() != "12" {
			t.Fatal(seen())
		}
	})
}

func TestChoiceRetryStopsWithCore(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		var calls atomic.Int32
		m, end := runningTest(t, fakeService{selectNode: func(context.Context, string, string) error {
			calls.Add(1)
			return errors.New("busy")
		}}, time.Second)
		synctest.Wait()
		if _, err := m.Choose(m.Status(), "A", "1"); err != nil {
			t.Fatal(err)
		}
		synctest.Wait()
		time.Sleep(250 * time.Millisecond)
		synctest.Wait()
		end()
		synctest.Wait()
		m.mu.Lock()
		workers := len(m.lanes)
		m.mu.Unlock()
		if calls.Load() != 2 || workers != 0 {
			t.Fatalf("%d calls, %d workers", calls.Load(), workers)
		}
	})
}

func TestFollowRetriesAndSwitches(t *testing.T) {
	p := placedProfile(t)
	synctest.Test(t, func(t *testing.T) {
		var calls atomic.Int32
		m, end := runningTest(t, fakeService{selectNode: func(context.Context, string, string) error {
			if calls.Add(1) == 1 {
				return errors.New("busy")
			}
			return nil
		}}, time.Second)
		defer end()
		synctest.Wait()
		if _, err := m.ChooseRegion(m.Status(), Local, "HK", p, nil); err != nil {
			t.Fatal(err)
		}
		synctest.Wait()
		if g := m.GroupState("primary")[Local]; g.State != "pending" || g.Follow != "HK" {
			t.Fatal(g)
		}
		time.Sleep(250 * time.Millisecond)
		synctest.Wait()
		if g := m.GroupState("primary")[Local]; g.Applied != p.Nodes[0].ID || g.Follow != "HK" {
			t.Fatal(g)
		}
		if err := m.FollowRegions(m.Status(), p, map[string]uint64{p.Nodes[2].ID: 8}); err != nil {
			t.Fatal(err)
		}
		synctest.Wait()
		if g := m.GroupState("primary")[Local]; g.Applied != p.Nodes[2].ID || g.Follow != "HK" || calls.Load() != 3 {
			t.Fatal(g)
		}
	})
}

func TestChoiceRejectsStalePlanEvenWithSameScope(t *testing.T) {
	i := initial()
	i.Source = "old"
	m := New(&fakeStore{i: i}, fakeService{}, DefaultTiming)
	if _, err := m.Change(nil, func(next *Intent) error { next.Source = "new"; return nil }); err != nil {
		t.Fatal(err)
	}
	if _, err := m.Choose(Status{Intent: i}, "group", "old-node"); !errors.Is(err, ErrRevisionChanged) {
		t.Fatal(err)
	}
	if got := m.Status().Intent; got.Revision != 1 || len(got.Choices) != 0 {
		t.Fatal(got)
	}
}

func TestStatusViewSurvivesLaterChoices(t *testing.T) {
	m := New(&fakeStore{i: initial()}, nil, DefaultTiming)
	first := m.StatusView()
	if _, err := m.Choose(first, "group", "one"); err != nil {
		t.Fatal(err)
	}
	second := m.StatusView()
	if _, err := m.Choose(second, "group", "two"); err != nil {
		t.Fatal(err)
	}
	scope := second.Intent.Scope()
	if len(first.Intent.Choices) != 0 || second.Intent.Choices[scope]["group"] != "one" || m.StatusView().Intent.Choices[scope]["group"] != "two" {
		t.Fatal("published choice mutated")
	}
}

func TestSourceRefreshInvalidatesSelectionsWithoutAnIntentChange(t *testing.T) {
	p := placedProfile(t)
	i := initial()
	i.Source = p.Source
	m := New(&fakeStore{i: i}, nil, DefaultTiming)
	before := m.Status()
	m.SourceUpdated(p.Source, true)
	if _, err := m.Choose(before, Local, p.Nodes[0].ID); !errors.Is(err, ErrRevisionChanged) {
		t.Fatalf("saved a node checked before refresh: %v", err)
	}
	if _, err := m.ChooseRegion(before, Local, "HK", p, nil); !errors.Is(err, ErrRevisionChanged) {
		t.Fatalf("followed a region checked before refresh: %v", err)
	}
	if got := m.Status().Intent; got.Revision != i.Revision || len(got.Choices) != 0 {
		t.Fatal(got)
	}
	current := m.Status()
	m.SourceUpdated("other", true)
	m.SourceUpdated(p.Source, false)
	if _, err := m.ChooseRegion(current, Local, "HK", p, nil); err != nil {
		t.Fatal(err)
	}
}
