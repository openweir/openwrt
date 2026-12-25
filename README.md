# OpenWeir for OpenWrt

[Chinese](README.zh-CN.md) · [Releases](https://github.com/openweir/openwrt/releases/latest)

A LuCI app that turns an OpenWrt router into a transparent proxy for the whole network, powered by the OpenWeir fork of [mihomo](https://github.com/openweir/mihomo). It manages subscriptions, the core, DNS and the firewall, and picks sensible defaults automatically instead of exposing dozens of switches.

## Features

- Provider accounts, signed in by password, email code or two-factor, with their plans, usage, renewal and devices; subscription URLs, local files and pasted share links in any common format (Clash, sing-box, Surge, Quantumult X, share links and more), converted by [subconv](https://github.com/openweir/subconv)
- Subscriptions provide the nodes, and several can be used together; routing follows a plan: the default one on the built-in routing template (from dler-io/Rules, updated daily and checked before use), a subscription's own, or your own
- Smart (rule-based) or global mode, per-device routes, automatic node failover
- Plans of your own: rules and proxy groups (by hand, by name, with region groups made from where each node's traffic leaves, else its name)
- Tailscale, ZeroTier and EasyTier networks, and chained exits through Cloudflare WARP or VPN Gate, set up once in Settings: networks and VPN Gate are open to the rules of every plan, WARP is chosen in any manual proxy group or in Global mode
- YAML overrides for every subscription or one, checked by the core before they are kept
- Backup and restore of settings, subscriptions, plans and overrides, merged or replacing
- Each device's traffic for the day, proxied and direct
- Ten languages, following LuCI's: English, Simplified and Traditional Chinese, Japanese, Korean, German, French, Spanish, Italian and Brazilian Portuguese
- TProxy or TUN, chosen automatically, on fw4 or fw3, with IPv6
- DNS protection with Fake-IP; a region bypass sends mainland China direct, or, for people abroad, everything but the mainland (lists updated weekly)
- Follows network changes, works as a side router, and restores its firewall rules if they are wiped
- Falls back to direct when the proxy fails; stopping or uninstalling always restores the network
- Verified mihomo core downloads with rollback

## Screenshots

![Home: proxy groups beside a map of the exit, the mode and the switch](docs/screenshots/en/home.jpg)

![Subscriptions: a provider account with its plan, subscription links and files, several used together](docs/screenshots/en/subscriptions.jpg)

![Devices: each device's route and its traffic today](docs/screenshots/en/devices.jpg)

![Rules: the routing plans, the rule test and the plan's rules](docs/screenshots/en/rules.jpg)

![Activity: each connection's rule, proxy group and exit](docs/screenshots/en/activity.jpg)

## Requirements

- OpenWrt 23.05–24.10 (`.ipk`), or 25.12 and later (`.apk`)
- x86, ARM, MIPS, RISC-V 64 or LoongArch64
- 256 MiB RAM with 128 MiB flash, or 512 MiB RAM with 64 MiB flash
- fw4 recommended; on fw3 the router's own traffic, Fake-IP and the region bypass are unavailable
- Optional: `kmod-nf-conntrack-netlink` makes per-device traffic counting lighter on routers with many connections

## Installation

Download the package for your architecture (`grep DISTRIB_ARCH /etc/openwrt_release`) from the [latest release](https://github.com/openweir/openwrt/releases/latest), check its SHA-256, then:

```sh
opkg install ./luci-app-openweir_*.ipk                          # 23.05–24.10
apk add --no-network --allow-untrusted ./luci-app-openweir-*.apk  # 25.12+
```

Later updates install from LuCI with **Check for updates**. Removing the package restores the direct network; run `openweird purge` first to also delete the downloaded core, subscriptions and accounts, the WARP device and mesh networks' keys, rule sets and geodata, and the rule files you imported.

## Getting started

The pages follow LuCI's language; this guide gives their names in English.

1. Open **Services → OpenWeir**; the setup checks the router, adds your first subscription and connects.
2. Add more under **Subscriptions** → **Add**: sign in to a provider, or import a link, a file or nodes. Each provider account lists its subscriptions there, and opens to show the plan in use.
3. Switch the proxy on and off, and pick nodes, on **Home**.

If the start is refused, **Checks** under **Settings** tells you why. The pages follow the LuCI theme, light or dark.

## FAQ

**When do I need to verify a sign-in?** Providers can require verification for password sign-in and for sending email codes independently. If the form shows a verification button, press it and wait until verification is ready before submitting. Invisible verification runs while you fill out the form. Your browser does the work. If verification fails, check that both the provider API and the LuCI plugin are up to date.

**Can it run with OpenClash, PassWall or HomeProxy?** No. OpenWeir stops them and disables their autostart when it starts. Anything they leave behind that it cannot remove is listed in the start error.

**AdGuard Home or SmartDNS?** While DNS protection is on, they are set aside as dnsmasq's upstream and restored afterwards. Turn DNS protection off to keep them in charge.

**Side router?** Detected automatically. Point devices' gateway and DNS at it.

**Whose rules are used?** The plan in use under **Rules**. The default plan follows the built-in routing template until you change it, and **Restore default** brings it back. A subscription's own rules show there as a read-only plan; use it as it is, or copy it to change it. Switching subscriptions keeps the plan, and its proxy groups match the new nodes by name.

**What does the home page contact?** To show the exit IP, its country and city it asks Cloudflare's trace, at most every two minutes and only while the OpenWeir pages are open. While connected it asks `http://cp.cloudflare.com/cdn-cgi/trace` (then `http://openweir.org/cdn-cgi/trace`) through the proxy, so Cloudflare sees the exit IP of the node in use. Otherwise it asks `https://1.1.1.1/cdn-cgi/trace`, `https://1.0.0.1/…`, `https://[2606:4700:4700::1111]/…`, `https://[2606:4700:4700::1001]/…`, `https://openweir.org/…` and `https://www.openweir.org/…` directly, a quarter of a second apart until one answers, so Cloudflare sees the router's own IP; alongside, `http://ip-api.com/json/` names the router's own city, the only time ip-api.com sees that IP. The map is drawn locally; the regions' flags load from jsDelivr.

**How are nodes placed in regions?** By where each node's traffic leaves, else by its name. The router looks that up whether or not the OpenWeir pages are open. It asks `http://cp.cloudflare.com/cdn-cgi/trace` (then `http://openweir.org/cdn-cgi/trace`) through the node itself, so Cloudflare sees only that node's exit IP: for a node whose name names no region, after its latency test answers or after its subscription updates, and for the nodes in use when the proxy starts, reloads its configuration or switches nodes. The cities of those exit IPs come from `http://ip-api.com`, asked through a node, never directly, so ip-api.com sees the exit IPs and not the router's: `/json/` through a node in use for that node, and after a subscription update `/batch` through a node in use, with the exit IPs of up to 100 nodes in one request. Neither service is sent anything else about the nodes, and no GeoIP database is downloaded for these lookups; what the router learns stays on it until the node is gone, and a node is looked up again after a week.

**Where do downloads come from?** What lives on GitHub (the core, geodata, the mainland China lists, the routing template and its region table, the provider list and plugin updates) comes through the host list OpenWeir's apps share: a repository's files from jsDelivr and its mirrors before GitHub, a release's files from GitHub and then gh-proxy.com. The fastest host leads, and the next one takes over when it fails. Each download is checked before use: against a pinned SHA-256, the release's digest or the routing template's manifest, and the mainland lists against what a working list must hold.

**Something is wrong.** Check **Activity**, under **Connections** and **Logs**; **Diagnostics** under **Settings** exports a redacted report for an issue.

## Building

```sh
go test ./...
OPENWEIR_FEED_MODE=test OPENWEIR_PACKAGE_ARCH=aarch64_generic packaging/openwrt/build.sh 24.10.8 aarch64_generic "$(git describe --tags --abbrev=0 | cut -c2-)" dist/feed/aarch64_generic
```

The build command above takes the latest release tag as its version. On `main`, CI releases a new version when the conventional commits since the last release call for one (`feat` the minor version, `fix` the patch). See [packaging/openwrt/README.md](packaging/openwrt/README.md).

## License

[GPL-3.0](LICENSE). Bundled China rule sets © MetaCubeX ([meta-rules-dat](https://github.com/MetaCubeX/meta-rules-dat)). Map outlines from [Natural Earth](https://www.naturalearthdata.com) (public domain).
