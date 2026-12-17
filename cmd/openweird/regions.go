package main

import (
	"encoding/json"
	"slices"
	"strings"

	"github.com/openweir/openwrt/internal/exitplace"
	"github.com/openweir/openwrt/internal/mirror"
	"github.com/openweir/openwrt/internal/subscription"
	"github.com/openweir/subconv/mirrors"
)

// regionsView is the region table the router places nodes by, and where the router learned each
// node's traffic leaves (nodes, by ID), for the pages to place them the same way; and where the
// pages get a region's round flag: circle-flags, from the hosts of the repository's files, the
// one that served the router last first.
func regionsView(nodes map[string]*exitplace.Spot) map[string]any {
	var flags []string
	for _, h := range mirrors.FileHosts("HatScripts/circle-flags", "v2.9.0") {
		flags = append(flags, h.URL+"/flags/")
	}
	if lead := mirror.Leader("files"); lead != "" {
		if i := slices.IndexFunc(flags, func(u string) bool { return strings.HasPrefix(u, "https://"+lead+"/") }); i > 0 {
			flags = append([]string{flags[i]}, slices.Delete(flags, i, i+1)...)
		}
	}
	return map[string]any{"regions": json.RawMessage(subscription.Regions().JSON()), "flags": flags, "nodes": nodes}
}
