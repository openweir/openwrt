package subscription

import (
	"bytes"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestStartupSnapshotHonorsAccountWithdrawalBeforePurge(t *testing.T) {
	store := OpenStore(t.TempDir())
	src := Source{ID: "plan", Name: "Plan", Kind: "platform", Origin: "https://example.test", UserID: "user", PlanID: 7, Token: "synthetic"}
	if err := store.configure(src, true); err != nil {
		t.Fatal(err)
	}
	ticket, err := store.Begin(src.ID)
	if err != nil {
		t.Fatal(err)
	}
	profile, err := Parse(src.ID, []byte("http://node.example:8080#one"))
	if err != nil {
		t.Fatal(err)
	}
	if err := store.Commit(ticket, Candidate{Decision: "ready", Profile: profile}); err != nil {
		t.Fatal(err)
	}
	snapshot := store.SnapshotReader()
	if _, err := snapshot.Load(src.ID); err != nil || !snapshot.Unchanged() {
		t.Fatal("failed to capture source", err)
	}
	if err := store.markAccount(&src); err != nil {
		t.Fatal(err)
	}
	if snapshot.Unchanged() {
		t.Fatal("account withdrawal accepted before source file was purged")
	}
	if _, err := store.Load(src.ID); !errors.Is(err, ErrRevoked) {
		t.Fatal("withdrawn account readable", err)
	}
}

func TestStartupSnapshotDetectsSameSizePreservedTimeEdit(t *testing.T) {
	store := OpenStore(t.TempDir())
	ticket, err := store.Begin("primary")
	if err != nil {
		t.Fatal(err)
	}
	profile, err := Parse(ticket.Source, []byte("http://one.example:8080#one"))
	if err != nil {
		t.Fatal(err)
	}
	if err := store.Commit(ticket, Candidate{Decision: "ready", Profile: profile}); err != nil {
		t.Fatal(err)
	}
	snapshot := store.SnapshotReader()
	if _, err := snapshot.Load(ticket.Source); err != nil {
		t.Fatal(err)
	}
	path := store.path(ticket.Source)
	st, err := os.Stat(path)
	if err != nil {
		t.Fatal(err)
	}
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	changed := bytes.ReplaceAll(data, []byte("one.example"), []byte("two.example"))
	if bytes.Equal(changed, data) {
		t.Fatal("fixture has no hostname")
	}
	if err := os.WriteFile(path, changed, 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.Chtimes(path, st.ModTime(), st.ModTime()); err != nil {
		t.Fatal(err)
	}
	if snapshot.Unchanged() {
		t.Fatal("in-place source edit accepted")
	}
}

func (s *Store) raw(id string) (*record, error) { return s.decode(s.path(id), fullRecord) }

func TestWalkNodesSkipsInactiveAndUnsupportedNodes(t *testing.T) {
	store := OpenStore(t.TempDir())
	for _, id := range []string{"live", "suspended", "revoked", "pending"} {
		err := store.update(id, func(r *record) error {
			if id != "pending" {
				r.Current = &Profile{Source: id, SchemaVersion: SchemaVersion, Nodes: []Node{{ID: id, Protocol: "http"}, {ID: "legacy", Protocol: "mtproxy"}}}
			}
			r.Suspended = id == "suspended"
			r.Revoked = id == "revoked"
			return nil
		})
		if err != nil {
			t.Fatal(err)
		}
	}
	var ids []string
	if err := store.WalkNodes(func(n Node) { ids = append(ids, n.ID) }); err != nil || len(ids) != 1 || ids[0] != "live" {
		t.Fatal(ids, err)
	}
	if err := os.WriteFile(store.path("bad"), []byte("{"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := store.WalkNodes(func(Node) {}); err == nil {
		t.Fatal("ignored a broken record")
	}
}

func TestRefreshScheduleRechecksFilesAndWithdrawal(t *testing.T) {
	s := OpenStore(t.TempDir())
	read := s.RefreshSchedule()
	check := func(n int) Status {
		t.Helper()
		v, err := read()
		if err != nil || len(v) != n {
			t.Fatal(v, err)
		}
		if n == 0 {
			return Status{}
		}
		return v[0]
	}
	check(0)
	src := Source{ID: "plan", Name: "Plan", Kind: "platform", Origin: "https://example.test", UserID: "user", PlanID: 7, Token: "synthetic"}
	if err := s.configure(src, true); err != nil {
		t.Fatal(err)
	}
	initial := check(1)
	if check(1).Generation != initial.Generation {
		t.Fatal("unstable generation")
	}
	ticket, err := s.Begin(src.ID)
	if err != nil || check(1).Generation != ticket.Generation || ticket.Generation == initial.Generation {
		t.Fatal("stale refresh status", err)
	}
	if err := s.markAccount(&src); err != nil {
		t.Fatal(err)
	}
	check(0)
	if err := os.Remove(s.accountPath(&src)); err != nil {
		t.Fatal(err)
	}
	check(1)
	if err := os.Remove(s.statusPath(src.ID)); err != nil {
		t.Fatal(err)
	}
	if check(1).Generation == ticket.Generation {
		t.Fatal("stale missing status")
	}
	if _, err := s.Begin(src.ID); err != nil {
		t.Fatal(err)
	}
	check(1)
	path := s.path(src.ID)
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	data[0] = '!'
	if err := os.WriteFile(path, data, 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := read(); err == nil {
		t.Fatal("cached a damaged record")
	}
	if err := os.Remove(path); err != nil {
		t.Fatal(err)
	}
	check(0)
}

func TestCurrentReadValidatesRollbackIdentityAndHashesItsContent(t *testing.T) {
	s := OpenStore(t.TempDir())
	if err := s.update("feed", func(r *record) error {
		r.Current = &Profile{SchemaVersion: SchemaVersion, Source: "feed", Title: "current"}
		r.Previous = &Profile{SchemaVersion: SchemaVersion, Source: "feed", Title: "rollback"}
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	reader := s.SnapshotReader()
	if p, err := reader.Load("feed"); err != nil || p.Title != "current" || !reader.Unchanged() {
		t.Fatal(p, err)
	}
	if err := s.update("feed", func(r *record) error {
		if r.Previous.Title != "rollback" {
			t.Fatal("lost rollback")
		}
		r.Previous.Title = "modified"
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	if reader.Unchanged() {
		t.Fatal("missed a rollback-only change")
	}
	if err := s.update("feed", func(r *record) error { r.Previous.Source = "other"; return nil }); err != nil {
		t.Fatal(err)
	}
	if _, err := s.Load("feed"); err == nil {
		t.Fatal("accepted another source's rollback")
	}
}

func TestRefreshScheduleIsolatesDamagedSources(t *testing.T) {
	s := OpenStore(t.TempDir())
	for _, id := range []string{"healthy", "damaged"} {
		src := Source{ID: id, Name: "Plan " + id, Kind: "platform", Origin: "https://example.test", UserID: "user", PlanID: 7, Token: "synthetic"}
		if err := s.configure(src, true); err != nil {
			t.Fatal(err)
		}
		if _, err := s.Begin(id); err != nil {
			t.Fatal(err)
		}
	}
	read := s.RefreshSchedule()
	if list, err := read(); err != nil || len(list) != 2 {
		t.Fatal(list, err)
	}
	if err := os.WriteFile(s.path("damaged"), []byte("{"), 0600); err != nil {
		t.Fatal(err)
	}
	cold := s.RefreshSchedule()
	if _, err := cold(); err == nil || !strings.HasPrefix(err.Error(), filepath.Base(s.path("damaged"))+": ") {
		t.Fatal(err)
	}
	for range 2 {
		list, err := read()
		if err == nil || !strings.HasPrefix(err.Error(), "Plan damaged (damaged): ") || strings.Contains(err.Error(), "healthy") || len(list) != 1 || list[0].Source != "healthy" {
			t.Fatal(list, err)
		}
	}
	if _, err := s.List(); err == nil {
		t.Fatal("an incomplete subscription list looked complete")
	}
}

func TestReplacedRecordCannotDisappearFromAnOwnershipScan(t *testing.T) {
	s := OpenStore(t.TempDir())
	for _, id := range []string{"healthy", "replaced"} {
		if _, err := s.Begin(id); err != nil {
			t.Fatal(err)
		}
	}
	read := s.RefreshSchedule()
	if list, err := read(); err != nil || len(list) != 2 {
		t.Fatal(list, err)
	}
	path := s.path("replaced")
	if err := os.Rename(path, path+".old"); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(path+".old", path); err != nil {
		t.Fatal(err)
	}
	if _, err := s.Status("replaced"); err == nil {
		t.Error("direct read followed a replaced record")
	}
	if list, err := read(); err == nil || len(list) != 1 || list[0].Source != "healthy" {
		t.Error("missing partial-read warning", list, err)
	}
	if _, err := s.List(); err == nil {
		t.Error("presented an incomplete list")
	}
	dir := t.TempDir()
	candidate := dir + "/" + digest("set") + ".mrs"
	if err := os.WriteFile(candidate, []byte("rule data"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := s.CollectSets(dir); err == nil {
		t.Error("trusted an incomplete ownership scan")
	}
	if _, err := os.Stat(candidate); err != nil {
		t.Fatal("deleted a possible live set", err)
	}
}
