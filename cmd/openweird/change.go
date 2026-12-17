package main

import (
	"context"
	"encoding/json"
	"errors"
	"github.com/openweir/openwrt/internal/router"
	"github.com/openweir/openwrt/internal/subscription"
	"maps"
	"slices"
)

// Select a usable source on first import or when opening an older installation
// with an empty selection. Selecting a source never changes the power setting.
func selectInitialSource(m *router.Manager, store *subscription.Store, updated string) (bool, error) {
	intent := m.Status().Intent
	if intent.Source != "" {
		return false, nil
	}
	eligible := func(st subscription.Status) bool { return st.Ready && !st.LoginRequired && st.NodeCount > 0 }
	id := updated
	if id != "" {
		st, err := store.Status(id)
		if err != nil || !eligible(st) {
			return false, err
		}
	} else {
		sources, err := store.List()
		if err != nil {
			return false, err
		}
		for _, source := range sources {
			if eligible(source) {
				id = source.Source
				break
			}
		}
	}
	if id == "" {
		return false, nil
	}
	_, err := m.Change(&intent.Revision, func(i *router.Intent) error { i.Source = id; return nil })
	if err != nil && m.Status().Intent.Source != "" {
		return false, nil // a concurrent import or manual selection won
	}
	return err == nil, err
}

// Validate a replacement while the previous working config still serves LAN.
// Only the newest request may commit the revision it inspected.
func (s *app) change(ctx context.Context, method string, r request) (any, error) {
	status := s.m.Status()
	next := status.Intent
	if r.Revision != nil && *r.Revision != next.Revision {
		return nil, router.ErrRevisionChanged
	}
	switch method {
	case "mode":
		if r.Mode != "smart" && r.Mode != "global" && r.Mode != "direct" {
			return nil, errors.New("unknown routing mode")
		}
		next.Mode = r.Mode
	case "source":
		if _, e := router.Sources().Load(r.Source); e != nil {
			return nil, errors.New("source unavailable")
		}
		if next.Source == r.Source {
			return revisionTask(next.Revision), nil
		}
		next.Source = r.Source
	case "policy":
		kept := next.Policy.Plans
		next.Policy = r.Policy
		if r.Policy.Legacy() {
			// A backup from an older release: its plans join the router's, and win where both
			// have one.
			next = router.Upgrade(next)
			for _, p := range kept {
				if !slices.ContainsFunc(next.Policy.Plans, func(q router.Plan) bool { return q.ID == p.ID }) {
					next.Policy.Plans = append(next.Policy.Plans, p)
				}
			}
		}
	case "pool":
		// Every subscription to use: the first leads, the others' nodes join its.
		var used []string
		if json.Unmarshal(r.Args, &used) != nil || len(used) == 0 || len(used) > 33 {
			return nil, errors.New("invalid pool")
		}
		next.Pool = nil
		for i, id := range used {
			if _, e := router.Sources().Load(id); e != nil {
				return nil, errors.New("source unavailable")
			}
			if i == 0 {
				next.Source = id
			} else if id != next.Source && !slices.Contains(next.Pool, id) {
				next.Pool = append(next.Pool, id)
			}
		}
	case "save_rules":
		var rules []router.CustomRule
		if json.Unmarshal(r.Args, &rules) != nil {
			return nil, errors.New("invalid custom rules")
		}
		plan := next.CurrentPlan().Editable()
		if plan.ID == router.SubscriptionPlan {
			return nil, errors.New("plan is read only")
		}
		plan.Rules = rules
		next.Policy.Plans = slices.Clone(next.Policy.Plans)
		if k := slices.IndexFunc(next.Policy.Plans, func(p router.Plan) bool { return p.ID == plan.ID }); k >= 0 {
			next.Policy.Plans[k] = plan
		} else {
			next.Policy.Plans = append(next.Policy.Plans, plan)
		}
	default:
		return nil, errors.New("unknown configuration operation")
	}
	if e := router.ValidatePolicy(next.Policy); e != nil {
		return nil, e
	}
	s.edits.Lock()
	s.sequence++
	seq := s.sequence
	s.edits.Unlock()
	commit := func() (uint64, error) {
		s.edits.Lock()
		defer s.edits.Unlock()
		if s.sequence != seq {
			return 0, errors.New("newer configuration accepted")
		}
		revision, e := s.m.Change(&status.Intent.Revision, func(i *router.Intent) error {
			i.Source = next.Source
			i.Pool = next.Pool
			i.Mode = next.Mode
			i.Policy = next.Policy
			return nil
		})
		if e == nil {
			s.tests.reset()
			s.sys.Records().Log("service", "info", method)
		}
		return revision, e
	}
	// An edited override is checked by the kernel before it is kept, while the proxy is off too.
	overridden := next.Policy.Override != status.Intent.Policy.Override || !maps.Equal(next.Policy.Overrides, status.Intent.Policy.Overrides)
	if overridden && next.Source != "" && !(status.Phase == "running" && next.Mode != "direct") {
		if st, e := kernelStatus(ctx); e == nil && st.Selected != "" {
			return s.runJob("", "configure/"+method, func(ctx context.Context) (json.RawMessage, error) {
				if e := s.sys.Preflight(ctx, next, nil, ""); e != nil {
					return nil, e
				}
				revision, e := commit()
				if e != nil {
					return nil, e
				}
				out, _ := json.Marshal(revisionTask(revision))
				return out, nil
			})
		}
	}
	if status.Phase == "running" && next.Mode != "direct" {
		return s.runJob("", "configure/"+method, func(ctx context.Context) (json.RawMessage, error) {
			if e := s.sys.Preflight(ctx, next, nil, ""); e != nil {
				return nil, e
			}
			revision, e := commit()
			if e != nil {
				return nil, e
			}
			out, _ := json.Marshal(revisionTask(revision))
			return out, nil
		})
	}
	id, e := commit()
	return revisionTask(id), e
}
