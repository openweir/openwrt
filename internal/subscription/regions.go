package subscription

import (
	"bytes"
	"context"
	"os"
	"sync"
	"time"

	"github.com/openweir/openwrt/internal/atomicfile"
	"github.com/openweir/subconv/regions"
	"github.com/openweir/subconv/rules"
)

// RegionsFile is the region table the rules branch last carried (rules.RegionsPath), once one
// arrived as its manifest lists it and parsed; without it the router places nodes by subconv's.
var RegionsFile = "/etc/openweir/regions.json"

var regionCache struct {
	sync.Mutex
	stamp time.Time
	size  int64
	table *regions.Table
}

// Regions is the region table the router places nodes by, and the pages with it.
func Regions() *regions.Table {
	regionCache.Lock()
	defer regionCache.Unlock()
	st, err := os.Stat(RegionsFile)
	if err != nil {
		return regions.Default()
	}
	if regionCache.table != nil && st.ModTime().Equal(regionCache.stamp) && st.Size() == regionCache.size {
		return regionCache.table
	}
	data, err := os.ReadFile(RegionsFile)
	if err != nil {
		return regions.Default()
	}
	t, err := regions.Parse(data)
	if err != nil {
		return regions.Default()
	}
	regionCache.stamp, regionCache.size, regionCache.table = st.ModTime(), st.Size(), t
	return t
}

// refreshRegions keeps the region table of the branch's latest version, when it lists one that
// parses and differs from the router's.
func refreshRegions(ctx context.Context, client *rules.Client) {
	snap, err := client.Latest(ctx)
	if err != nil {
		return
	}
	data, err := snap.Fetch(ctx, rules.RegionsPath)
	if err != nil {
		return
	}
	if _, err := regions.Parse(data); err != nil {
		return
	}
	if current, err := os.ReadFile(RegionsFile); err == nil && bytes.Equal(current, data) {
		return
	}
	_ = atomicfile.WriteFile(RegionsFile, data, 0o644, ".regions-*")
}
