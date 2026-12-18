package main

import (
	"context"
	"encoding/json"
	"maps"
	"os"
	"sync"

	"github.com/openweir/openwrt/internal/router"
)

type ruleSizes struct {
	sync.Mutex
	path  string
	kept  map[string]int
	dirty bool
}

func (r *ruleSizes) open(path string) {
	r.path = path
	var kept map[string]int
	if b, e := os.ReadFile(path); e == nil && json.Unmarshal(b, &kept) == nil {
		r.kept = kept
	}
	if r.kept == nil {
		r.kept = map[string]int{}
	}
}

func (r *ruleSizes) read(ctx context.Context, fetch func(context.Context) (map[string]int, error)) map[string]int {
	r.Lock()
	defer r.Unlock()
	if fetch != nil {
		if sizes, e := fetch(ctx); e == nil && !maps.Equal(r.kept, sizes) {
			r.kept = sizes
			r.dirty = true
		}
		if r.path != "" && r.dirty {
			b, _ := json.Marshal(r.kept)
			r.dirty = router.Atomic(r.path, b, 0600) != nil
		}
	}
	if r.kept == nil {
		return map[string]int{}
	}
	return r.kept
}
