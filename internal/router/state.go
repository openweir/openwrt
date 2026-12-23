// Package router serializes the router's forwarding lifecycle.
package router

import (
	"bytes"
	"encoding/json"
	"errors"
	"maps"
	"os"
	"path/filepath"
	"slices"

	"github.com/openweir/openwrt/internal/atomicfile"
)

var ErrNotReady = errors.New("state not ready")
var ErrSchema = errors.New("unsupported state schema")

type Intent struct {
	Schema   int    `json:"schema_version"`
	Revision uint64 `json:"revision"`
	Enabled  bool   `json:"enabled"`
	Mode     string `json:"mode"`
	Source   string `json:"source,omitempty"`
	// Pool are the other subscriptions whose nodes route along with the primary's.
	Pool    []string                     `json:"pool,omitempty"`
	Policy  Policy                       `json:"policy,omitempty"`
	Follow  map[string]map[string]string `json:"follow,omitempty"`
	Choices map[string]map[string]string `json:"choices,omitempty"`
	SavedAt int64                        `json:"saved_at,omitempty"`
}

func initial() Intent {
	return Intent{Schema: 1, Mode: "smart", Policy: Policy{PlanID: DefaultPlan, Layout: planLayout, Defaults: policyDefaults}}
}
func (s Intent) clone() Intent {
	r := s
	r.Pool = slices.Clone(s.Pool)
	r.Follow = make(map[string]map[string]string, len(s.Follow))
	for scope, groups := range s.Follow {
		r.Follow[scope] = maps.Clone(groups)
	}
	r.Choices = make(map[string]map[string]string, len(s.Choices))
	for src, groups := range s.Choices {
		r.Choices[src] = maps.Clone(groups)
	}
	return r
}
func validMode(mode string) bool { return mode == "smart" || mode == "global" || mode == "direct" }

type Disk struct{ Path string }

// Load reads the saved intent, an older release's moved into plans of their own.
func (s Disk) Load() (Intent, error) {
	v, e := s.load()
	if e == nil {
		v = Upgrade(v)
	}
	return v, e
}

// Upgrade brings up to date a policy an older release wrote, or a backup of it.
func Upgrade(i Intent) Intent {
	s := Sources()
	if i.Policy.legacy != nil {
		i = upgradeIntent(i, s, readRouting())
	}
	return settleWARP(StartOnWARP(i), s)
}

func (s Disk) load() (Intent, error) {
	b, e := os.ReadFile(s.Path)
	if e == nil {
		if v, err := decodeIntent(b); !errors.Is(err, ErrNotReady) {
			return v, err
		}
	} else if !os.IsNotExist(e) {
		return Intent{}, e
	}
	previous, backupErr := os.ReadFile(s.Path + ".previous")
	if backupErr == nil {
		return decodeIntent(previous)
	}
	if !os.IsNotExist(backupErr) {
		return Intent{}, backupErr
	}
	if e != nil {
		return Intent{}, e
	}
	return Intent{}, ErrNotReady
}
func decodeIntent(b []byte) (Intent, error) {
	var header struct {
		Schema int `json:"schema_version"`
	}
	if !json.Valid(b) {
		return Intent{}, ErrNotReady
	}
	if e := json.Unmarshal(b, &header); e != nil {
		return Intent{}, ErrNotReady
	}
	if header.Schema != 1 {
		return Intent{}, ErrSchema
	}
	var v Intent
	if e := json.Unmarshal(b, &v); e != nil || !validMode(v.Mode) {
		return Intent{}, ErrNotReady
	}
	if v.Policy.legacy == nil && v.Policy.Layout < planLayout {
		v.Policy.legacy = &legacyPolicy{}
	}
	return v, nil
}
func (s Disk) Save(v Intent) error { return s.save(v, Atomic) }
func (s Disk) save(v Intent, write func(string, []byte, os.FileMode) error) error {
	previous, err := os.ReadFile(s.Path)
	if err == nil {
		if _, e := decodeIntent(previous); e == nil {
			if e = write(s.Path+".previous", previous, 0600); e != nil {
				return e
			}
		} else if errors.Is(e, ErrSchema) {
			return e
		}
	} else if !os.IsNotExist(err) {
		return err
	}
	b, e := json.Marshal(v)
	if e != nil {
		return e
	}
	if e = write(s.Path, b, 0600); e != nil {
		// A directory-sync error can follow a successful rename. If the new
		// bytes became visible, restore the verified checkpoint before returning.
		if live, err := os.ReadFile(s.Path); err == nil && bytes.Equal(live, b) {
			if old, err := os.ReadFile(s.Path + ".previous"); err == nil {
				if restore := Atomic(s.Path, old, 0600); restore != nil {
					return errors.Join(e, restore)
				}
			} else if os.IsNotExist(err) {
				if restore := os.Remove(s.Path); restore != nil {
					return errors.Join(e, restore)
				}
			}
		}
		return e
	}
	return nil
}

// Atomic publishes only a completely written file on the same volume (atomicfile.WriteFile),
// creating its directory, private, if missing.
func Atomic(path string, b []byte, mode os.FileMode) error {
	if e := os.MkdirAll(filepath.Dir(path), 0700); e != nil {
		return e
	}
	return atomicfile.WriteFile(path, b, mode, ".openweir-")
}
