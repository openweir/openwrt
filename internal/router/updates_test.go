package router

import (
	"testing"

	"github.com/openweir/openwrt/internal/subscription"
)

// A router from before 订阅自动更新 was one switch keeps updating when a subscription of its own
// did, and stays still otherwise.
func TestAutoUpdateStartsOnOnlyWhenASubscriptionHadItsOwnOn(t *testing.T) {
	external := subscription.Status{Kind: "external", Ready: true}
	manual := subscription.Status{Kind: "external", Ready: true, Manual: true}
	pasted := subscription.Status{Kind: "file", Ready: true}
	gone := subscription.Status{Kind: "platform", Revoked: true}
	for _, c := range []struct {
		hours   int
		sources []subscription.Status
		want    bool
	}{
		{6, []subscription.Status{manual, external}, true},
		{12, []subscription.Status{{Kind: "platform", Ready: true}}, true},
		{6, []subscription.Status{manual, pasted, gone}, false},
		{0, []subscription.Status{external}, false},
		{6, nil, false},
	} {
		if got := autoUpdateFrom(c.hours, c.sources); got != c.want {
			t.Fatalf("%d hours, %+v: %v", c.hours, c.sources, got)
		}
	}
}
