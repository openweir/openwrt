package router

import "github.com/openweir/openwrt/internal/subscription"

// regionOf is the region a node's name says it is in, by the table the router places nodes by
// (subscription.Regions), as the pages read it; empty when the name says none.
func regionOf(name string) string { return subscription.Regions().Of(name) }
