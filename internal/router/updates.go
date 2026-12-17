package router

import (
	"context"
	"strconv"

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
