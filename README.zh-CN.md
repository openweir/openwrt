# OpenWeir for OpenWrt

[English](README.md) · [下载](https://github.com/openweir/openwrt/releases/latest)

把 OpenWrt 路由器变成全屋透明代理的 LuCI 插件，内核是 OpenWeir 版 [mihomo](https://github.com/openweir/mihomo)。订阅、内核、DNS 和防火墙都由插件管理，常用设置自动选好，不用一个个开关去调。

## 功能

- 支持服务商账户（密码、邮箱验证码或两步验证登录，可看套餐、用量、续费和设备）、订阅链接、本地文件和粘贴的分享链接，常见格式（Clash、sing-box、Surge、Quantumult X、分享链接等）都由 [subconv](https://github.com/openweir/subconv) 统一转换
- 订阅没有规则或规则转换不全时，自动使用内置分流规则（来自 dler-io/Rules，每日更新）
- 智能分流或全局代理，可按设备分流，节点失联自动切换
- 规则可直接用订阅自带的，也可以用我的方案：多套自定义规则和策略组（手选、按名称或按地区），经 Cloudflare WARP 或 VPN Gate 的链式出口，以及作为规则去向的 Tailscale、ZeroTier、EasyTier 组网
- 全局或单个订阅的 YAML 覆写，保存前由内核检查
- 设置、订阅、方案和覆写可以备份到文件，恢复时合并或替换
- 每台设备的当天流量，代理和直连都算在内
- 中英文界面，跟随 LuCI 的语言设置
- 自动选择 TProxy 或 TUN，支持 fw4、fw3 和 IPv6
- DNS 保护（Fake-IP）；区域绕过可让大陆 IP 直连，人在海外时也可绕过海外、只让大陆网站走代理；国内列表每周自动更新
- 自动适应网络变化，支持旁路由，防火墙规则被清掉后自动恢复
- 代理异常时回退直连；停止或卸载后总能恢复原网络
- 内核下载经过校验，可回滚

## 截图

![首页：策略组、出口地图、模式和开关](docs/screenshots/zh/home.jpg)

![设备：每台设备的去向和当天流量](docs/screenshots/zh/devices.jpg)

![规则：命中测试和规则集](docs/screenshots/zh/rules.jpg)

![活动：每条连接的规则、策略组和出口](docs/screenshots/zh/activity.jpg)

## 要求

- OpenWrt 23.05 / 24.10（`.ipk`）或 25.12（`.apk`）
- x86、ARM、MIPS、RISC-V 64 或 LoongArch64
- 256 MiB 内存 + 128 MiB 闪存，或 512 MiB 内存 + 64 MiB 闪存
- 推荐 fw4；fw3 上不代理路由器自身流量，也没有 Fake-IP 和区域绕过
- 可选：装上 `kmod-nf-conntrack-netlink`，连接数多的路由器统计设备流量时负担更小

## 安装

先查架构（`grep DISTRIB_ARCH /etc/openwrt_release`），从[最新版本](https://github.com/openweir/openwrt/releases/latest)下载对应的包并核对 SHA-256，然后：

```sh
opkg install ./luci-app-openweir_*.ipk                          # 23.05 / 24.10
apk add --no-network --allow-untrusted ./luci-app-openweir-*.apk  # 25.12
```

之后在 LuCI 里点「检查更新」即可升级。卸载会自动恢复直连；如需同时删除已下载的内核、订阅、规则集和地理数据，以及你导入的规则文件，先运行 `openweird purge`。

## 快速上手

1. 打开「服务 → OpenWeir」，首次使用的引导会检查路由器、添加第一个订阅并连接。
2. 服务商账户在「账号」里登录，链接、文件和节点在「订阅」里添加。
3. 在「首页」开关代理、选择节点。

启动被拒绝时，看「设置」里的「检查」。页面跟随 LuCI 主题显示浅色或深色。

## 常见问题

**能和 OpenClash、PassWall、HomeProxy 一起用吗？** 不能。OpenWeir 启动时会自动停止它们并关闭开机自启；无法自动清理的残留会在启动错误里列出。

**AdGuard Home、SmartDNS 怎么办？** 开启 DNS 保护期间，它们作为 dnsmasq 上游会被暂时摘下，停止后自动恢复。想继续用它们，关闭 DNS 保护即可。

**旁路由能用吗？** 能，会自动识别。设备的网关和 DNS 都要指向旁路由。

**订阅没有规则，或者部分规则用不了？** 默认直接用订阅自带的规则；订阅没有规则、缺少最后的 MATCH，或超过一成规则无法使用时，会自动改用内置规则。想改的话，在「规则」页以此创建我的方案。

**首页会访问哪些地址？** 为了显示出口 IP 和所在地区，会请求 `www.cloudflare.com/cdn-cgi/trace`：已连接时经代理，未连接时直连；最多两分钟一次，而且只在打开 OpenWeir 页面时。地图在本地绘制。

**出问题了怎么办？** 先看「活动」里的「连接」和「日志」，「设置」里的「诊断信息」可以导出去除隐私信息的报告，附在 issue 里。

## 构建

```sh
go test ./...
OPENWEIR_FEED_MODE=test OPENWEIR_PACKAGE_ARCH=aarch64_generic packaging/openwrt/build.sh 24.10.8 aarch64_generic "$(git describe --tags --abbrev=0 | cut -c2-)" dist/feed/aarch64_generic
```

上面的构建命令用最新的发布标签作版本号。在 `main` 上，只要上次发布以来的约定式提交需要发版（`feat` 升次版本号，`fix` 升修订号），CI 就会自动发布新版本。打包细节见 [packaging/openwrt/README.md](packaging/openwrt/README.md)。

## 许可证

[GPL-3.0](LICENSE)。内置的国内规则集来自 MetaCubeX 的 [meta-rules-dat](https://github.com/MetaCubeX/meta-rules-dat)。地图轮廓来自 [Natural Earth](https://www.naturalearthdata.com)（公有领域）。
