package router

import (
	"context"
	"slices"
	"strconv"
	"strings"

	"github.com/openweir/openwrt/internal/subscription"
)

// One switch and one interval for every subscription's automatic updates (auto_update,
// update_hours). Routers from before the switch kept one per subscription.

func autoUpdateFrom(hours int, sources []subscription.Status) bool {
	if hours <= 0 {
		return false
	}
	for _, s := range sources {
		if s.Kind != "file" && !s.Manual && !s.Revoked {
			return true
		}
	}
	return false
}

// SettleAutoUpdate gives a router from before the switch its value once: on when a subscription
// had automatic updates on, as the apps decide.
func SettleAutoUpdate(ctx context.Context, sources []subscription.Status) error {
	if uci(ctx, "auto_update") != "" {
		return nil
	}
	hours, _ := strconv.Atoi(uci(ctx, "update_hours"))
	script := "set openweir.main.auto_update='" + bit(autoUpdateFrom(hours, sources)) + "'\n"
	if hours <= 0 {
		script += "set openweir.main.update_hours='6'\n"
	}
	return uciBatch(ctx, script+"commit openweir\n")
}

// SettleDefaults deletes, once, the settings stored at the defaults of a release that wrote every
// one of them into the file, so that they follow the defaults of this one.
func SettleDefaults(ctx context.Context) error {
	if uci(ctx, "defaults") != "" {
		return nil
	}
	return uciBatch(ctx, defaultsScript(func(k string) string { return uci(ctx, k) }))
}

func defaultsScript(stored func(string) string) string {
	script := "set openweir.main.defaults='1'\n"
	old := LatencySettings{"connect", 600, 3, 0, "http://www.gstatic.com/generate_204"}
	for k, v := range old.options() {
		if stored(k) == v {
			script += "delete openweir.main." + k + "\n"
		}
	}
	for k, list := range builtinDNS {
		if slices.Equal(strings.Fields(stored(k)), list) {
			script += "delete openweir.main." + k + "\n"
		}
	}
	return script + "commit openweir\n"
}
