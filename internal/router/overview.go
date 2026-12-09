package router

import (
	"github.com/openweir/openwrt/internal/control"
	"slices"
	"strings"
)

func (r *Records) Logs(offset, limit int, source, level, q string) []Event {
	r.mu.Lock()
	defer r.mu.Unlock()
	out := []Event{}
	limit = min(max(limit, 1), 100)
	q = strings.ToLower(q)
	for j := len(r.events) - 1; j >= 0 && len(out) < limit; j-- {
		v := r.events[j]
		if source != "" && v.Source != source || level != "" && v.Level != level || q != "" && !strings.Contains(strings.ToLower(v.Message), q) {
			continue
		}
		if offset > 0 {
			offset--
			continue
		}
		out = append(out, v)
	}
	return out
}
func sliceConnection(c control.Connection) control.Connection {
	// Bound individual values as well as record count on a low-memory router.
	if len(c.Chain) > 32 {
		c.Chain = slices.Clone(c.Chain[:32])
	}
	values := []*string{&c.ID, &c.Source, &c.Destination, &c.Network, &c.Rule, &c.Outbound}
	for _, s := range values {
		if len(*s) > 512 {
			*s = (*s)[:512]
		}
	}
	for i, s := range c.Chain {
		if len(s) > 128 {
			c.Chain[i] = s[:128]
		}
	}
	return c
}
