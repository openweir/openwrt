# OpenWeir for OpenWrt

[Chinese](README.zh-CN.md) · [Releases](https://github.com/openweir/openwrt/releases/latest)

A LuCI app that turns an OpenWrt router into a transparent proxy for the whole network, powered by the OpenWeir fork of [mihomo](https://github.com/openweir/mihomo). It manages subscriptions, the core, DNS and the firewall, and picks sensible defaults automatically instead of exposing dozens of switches.

## Features

- Provider accounts, signed in by password, email code or two-factor, with their plans, usage, renewal and devices; subscription URLs, local files and pasted share links in any common format (Clash, sing-box, Surge, Quantumult X, share links and more), converted by [subconv](https://github.com/openweir/subconv)
- Built-in routing rules (from dler-io/Rules, updated daily) for subscriptions without rules or whose rules don't convert well
- Smart (rule-based) or global mode, per-device routes, automatic node failover
- A subscription's own rules as they come, or your plans: several sets of custom rules and proxy groups (by hand, by name or per region), chained exits through Cloudflare WARP or VPN Gate, and Tailscale, ZeroTier or EasyTier networks as rule targets
- YAML overrides for every subscription or one, checked by the core before they are kept
- Backup and restore of settings, subscriptions, plans and overrides, merged or replacing
- Each device's traffic for the day, proxied and direct
- English and Chinese, following LuCI's language
- TProxy or TUN, chosen automatically, on fw4 or fw3, with IPv6
- DNS protection with Fake-IP; a region bypass sends mainland China direct, or, for people abroad, everything but the mainland (lists updated weekly)
- Follows network changes, works as a side router, and restores its firewall rules if they are wiped
- Falls back to direct when the proxy fails; stopping or uninstalling always restores the network
- Verified mihomo core downloads with rollback

## Screenshots

![Home: proxy groups beside a map of the exit, the mode and the switch](docs/screenshots/en/home.jpg)

![Devices: each device's route and its traffic today](docs/screenshots/en/devices.jpg)

![Rules: the rule test and rule sets](docs/screenshots/en/rules.jpg)

![Activity: each connection's rule, proxy group and exit](docs/screenshots/en/activity.jpg)

## Requirements

- OpenWrt 23.05 / 24.10 (`.ipk`) or 25.12 (`.apk`)
- x86, ARM, MIPS, RISC-V 64 or LoongArch64
- 256 MiB RAM with 128 MiB flash, or 512 MiB RAM with 64 MiB flash
- fw4 recommended; on fw3 the router's own traffic, Fake-IP and the region bypass are unavailable
- Optional: `kmod-nf-conntrack-netlink` makes per-device traffic counting lighter on routers with many connections

## Installation

Download the package for your architecture (`grep DISTRIB_ARCH /etc/openwrt_release`) from the [latest release](https://github.com/openweir/openwrt/releases/latest), check its SHA-256, then:

```sh
opkg install ./luci-app-openweir_*.ipk                          # 23.05 / 24.10
apk add --no-network --allow-untrusted ./luci-app-openweir-*.apk  # 25.12
```

Later updates install from LuCI with **Check for updates**. Removing the package restores the direct network; run `openweird purge` first to also delete the downloaded core, subscriptions, rule sets and geodata, and the rule files you imported.

## Getting started

The pages are in Chinese; this guide gives their names in English.

1. Open **Services → OpenWeir**; the setup checks the router, adds your first subscription and connects.
2. Add more under **Accounts** (provider sign-in) and **Subscriptions** (links, files and nodes).
3. Switch the proxy on and off, and pick nodes, on **Home**.

If the start is refused, **Checks** under **Settings** tells you why. The pages follow the LuCI theme, light or dark.

## FAQ

**Can it run with OpenClash, PassWall or HomeProxy?** No. OpenWeir stops them and disables their autostart when it starts. Anything they leave behind that it cannot remove is listed in the start error.

**AdGuard Home or SmartDNS?** While DNS protection is on, they are set aside as dnsmasq's upstream and restored afterwards. Turn DNS protection off to keep them in charge.

**Side router?** Detected automatically. Point devices' gateway and DNS at it.

**My subscription has no rules, or some don't work.** A subscription's own rules are used as they come, and the built-in rules take over when it has none, has no final MATCH, or more than 10% can't be used. To change them, make a plan from them under **Rules**.

**What does the home page contact?** To show the exit IP and its country it asks `www.cloudflare.com/cdn-cgi/trace`, through the proxy while connected and directly otherwise, at most every two minutes and only while the OpenWeir pages are open. The map is drawn locally.

**Something is wrong.** Check **Activity**, under **Connections** and **Logs**; **Diagnostics** under **Settings** exports a redacted report for an issue.

## Building

```sh
go test ./...
OPENWEIR_FEED_MODE=test OPENWEIR_PACKAGE_ARCH=aarch64_generic packaging/openwrt/build.sh 24.10.8 aarch64_generic "$(git describe --tags --abbrev=0 | cut -c2-)" dist/feed/aarch64_generic
```

The build command above takes the latest release tag as its version. On `main`, CI releases a new version when the conventional commits since the last release call for one (`feat` the minor version, `fix` the patch). See [packaging/openwrt/README.md](packaging/openwrt/README.md).

## License

[GPL-3.0](LICENSE). Bundled China rule sets © MetaCubeX ([meta-rules-dat](https://github.com/MetaCubeX/meta-rules-dat)). Map outlines from [Natural Earth](https://www.naturalearthdata.com) (public domain).
