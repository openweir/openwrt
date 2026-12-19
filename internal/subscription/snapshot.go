package subscription

import (
	"bytes"
	"crypto/sha256"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
)

type sourceSnapshot struct {
	path, withdrawal string
	digest           []byte
}

// SnapshotReader records the exact source files read for one startup. It stores
// only digests and paths and is used by a single goroutine.
type SnapshotReader struct {
	store *Store
	files []sourceSnapshot
}

func (s *Store) SnapshotReader() *SnapshotReader { return &SnapshotReader{store: s} }

func (s *SnapshotReader) Load(id string) (Profile, error) {
	r, err := s.store.readPath(s.store.path(id), currentOnly)
	profile, err := currentProfile(r, err)
	if err == nil {
		s.files = append(s.files, sourceSnapshot{s.store.path(id), s.store.withdrawalPath(r), r.disk.digest})
	}
	return profile, err
}

// Unchanged rechecks the bytes that were decoded, including credentials and
// authorization state. Account withdrawal can precede any write to plan files.
func (s *SnapshotReader) Unchanged() bool {
	if len(s.files) == 0 {
		return false
	}
	buf := make([]byte, 32<<10)
	for _, entry := range s.files {
		if !matchesFile(entry.path, entry.digest, maxRecord, buf) {
			return false
		}
	}
	for _, entry := range s.files {
		if !entry.authorized() {
			return false
		}
	}
	return true
}

func (s sourceSnapshot) authorized() bool {
	if s.withdrawal == "" {
		return true
	}
	_, err := os.Stat(s.withdrawal)
	return errors.Is(err, os.ErrNotExist)
}

func matchesFile(path string, digest []byte, limit int64, buf []byte) bool {
	f, err := openRecordFile(path, limit)
	if err != nil {
		return false
	}
	defer f.Close()
	hash := sha256.New()
	n, err := io.CopyBuffer(hash, io.LimitReader(f, limit+1), buf)
	return err == nil && n <= limit && bytes.Equal(hash.Sum(nil), digest)
}

// RefreshSchedule returns a single scheduler's reader. Recheck both files and
// account withdrawals on every tick without keeping or decoding unchanged profiles.
// A damaged source returns an error alongside the other sources that can still refresh.
func (s *Store) RefreshSchedule() func() ([]Status, error) {
	type entry struct {
		sourceSnapshot
		statusDigest [sha256.Size]byte
		status       Status
	}
	var previous map[string]entry
	var labels map[string]string
	buf := make([]byte, 32<<10)
	return func() ([]Status, error) {
		paths, err := s.recordPaths()
		if err != nil {
			return nil, err
		}
		var failed error
		nextLabels := make(map[string]string)
		next := make(map[string]entry, len(paths))
		list := make([]Status, 0, len(paths))
		for _, path := range paths {
			cached, ok := previous[path]
			if ok && matchesFile(path, cached.digest, maxRecord, buf) &&
				matchesFile(s.statusPath(cached.status.Source), cached.statusDigest[:], maxStatus, buf) && cached.authorized() {
				next[path] = cached
				list = append(list, cached.status)
				continue
			}
			r, err := s.listedRecord(path)
			if err != nil {
				label := labels[path]
				if ok {
					label = scheduleLabel(cached.status)
				} else if label == "" {
					label = filepath.Base(path)
				}
				nextLabels[path] = label
				failed = errors.Join(failed, fmt.Errorf("%s: %w", label, err))
				continue
			}
			st := statusOf(r)
			if st.Revoked {
				continue
			}
			st.Notices, st.Plan, st.PendingUpdate, st.LastProvider = nil, nil, nil, nil
			list = append(list, st)
			if r.disk.status != nil {
				next[path] = entry{sourceSnapshot{path, s.withdrawalPath(r), r.disk.digest}, sha256.Sum256(r.disk.status), st}
			} else {
				nextLabels[path] = scheduleLabel(st)
			}
		}
		previous, labels = next, nextLabels
		return list, failed
	}
}

func scheduleLabel(st Status) string {
	if st.Name == "" {
		return st.Source
	}
	return fmt.Sprintf("%s (%s)", st.Name, st.Source)
}
