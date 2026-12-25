# OpenWeir for OpenWrt

[English](README.md) · [下载](https://github.com/openweir/openwrt/releases/latest)

把 OpenWrt 路由器变成全屋透明代理的 LuCI 插件，内核是 OpenWeir 版 [mihomo](https://github.com/openweir/mihomo)。订阅、内核、DNS 和防火墙都由插件管理，常用设置自动选好，不用一个个开关去调。

## 功能

- 支持服务商账户（密码、邮箱验证码或两步验证登录，可看套餐、用量、续费和设备）、订阅链接、本地文件和粘贴的分享链接，常见格式（Clash、sing-box、Surge、Quantumult X、分享链接等）都由 [subconv](https://github.com/openweir/subconv) 统一转换
- 订阅只提供节点，可以多份一起用；分流按方案：默认方案用内置分流模板（来自 dler-io/Rules，每日更新，校验后才用），也可以用订阅自带的或自己的
- 智能分流或全局代理，可按设备分流，节点失联自动切换
- 自己的方案：规则和策略组（手选、按名称，按节点的实际出口地区、否则按名称自动生成地区组）
- Tailscale、ZeroTier、EasyTier 组网和经 Cloudflare WARP 或 VPN Gate 的链式出口，在设置里统一配置：组网和 VPN Gate 每套方案的规则都能用，WARP 在手选策略组或全局模式里选用
- 全局或单个订阅的 YAML 覆写，保存前由内核检查
- 设置、订阅、方案和覆写可以备份到文件，恢复时合并或替换
- 每台设备的当天流量，代理和直连都算在内
- 十种界面语言，跟随 LuCI 的语言设置：简体中文、繁体中文、英语、日语、韩语、德语、法语、西班牙语、意大利语和巴西葡萄牙语
- 自动选择 TProxy 或 TUN，支持 fw4、fw3 和 IPv6
- DNS 保护（Fake-IP）；区域绕过可让大陆 IP 直连，人在海外时也可绕过海外、只让大陆网站走代理；国内列表每周自动更新
- 自动适应网络变化，支持旁路由，防火墙规则被清掉后自动恢复
- 代理异常时回退直连；停止或卸载后总能恢复原网络
- 内核下载经过校验，可回滚

## 截图

![首页：策略组、出口地图、模式和开关](docs/screenshots/zh/home.jpg)

![订阅：服务商账户和它的套餐、链接订阅和本地文件，多个订阅同时使用](docs/screenshots/zh/subscriptions.jpg)

![设备：每台设备的去向和当天流量](docs/screenshots/zh/devices.jpg)

![规则：分流方案、测试分流和方案的规则](docs/screenshots/zh/rules.jpg)

![活动：每条连接的规则、策略组和出口](docs/screenshots/zh/activity.jpg)

## 要求

- OpenWrt 23.05–24.10（`.ipk`），或 25.12 及更高（`.apk`）
- x86、ARM、MIPS、RISC-V 64 或 LoongArch64
- 256 MiB 内存 + 128 MiB 闪存，或 512 MiB 内存 + 64 MiB 闪存
- 推荐 fw4；fw3 上不代理路由器自身流量，也没有 Fake-IP 和区域绕过
- 可选：装上 `kmod-nf-conntrack-netlink`，连接数多的路由器统计设备流量时负担更小

## 安装

先查架构（`grep DISTRIB_ARCH /etc/openwrt_release`），从[最新版本](https://github.com/openweir/openwrt/releases/latest)下载对应的包并核对 SHA-256，然后：

```sh
opkg install ./luci-app-openweir_*.ipk                          # 23.05–24.10
apk add --no-network --allow-untrusted ./luci-app-openweir-*.apk  # 25.12+
```

之后在 LuCI 里点「检查更新」即可升级。卸载会自动恢复直连；如需同时删除已下载的内核、订阅和账户、WARP 设备和组网的密钥、规则集和地理数据，以及你导入的规则文件，先运行 `openweird purge`。

## 快速上手

1. 打开「服务 → OpenWeir」，首次使用的引导会检查路由器、添加第一个订阅并连接。
2. 在「订阅」→「添加」里登录服务商，或者导入链接、文件和节点。每个服务商账户和它的订阅列在一起，点开能看当前套餐。
3. 在「首页」开关代理、选择节点。

启动被拒绝时，看「设置」里的「检查」。页面跟随 LuCI 主题显示浅色或深色。

## 常见问题

**登录时什么时候需要人机验证？** 服务商可分别为密码登录和发送邮件验证码开启验证。出现「人机验证」按钮时，点一次并等到「验证已就绪」再提交。无感模式会在填写表单时自动验证。计算在打开 LuCI 的浏览器里完成。若提示验证失败，请检查服务商 API 和 LuCI 插件是否都已更新。

**能和 OpenClash、PassWall、HomeProxy 一起用吗？** 不能。OpenWeir 启动时会自动停止它们并关闭开机自启；无法自动清理的残留会在启动错误里列出。

**AdGuard Home、SmartDNS 怎么办？** 开启 DNS 保护期间，它们作为 dnsmasq 上游会被暂时摘下，停止后自动恢复。想继续用它们，关闭 DNS 保护即可。

**旁路由能用吗？** 能，会自动识别。设备的网关和 DNS 都要指向旁路由。

**用的是谁的规则？** 「规则」页正在使用的方案。默认方案跟随内置分流模板，改过之后可以「恢复默认」。订阅自带的规则在那里是一套只读方案，可以直接用，也可以复制一份再改。换订阅不换方案，策略组按名称重新匹配新节点。

**首页会访问哪些地址？** 为了显示出口 IP、所在地区和城市，会请求 Cloudflare 的 trace，最多两分钟一次，而且只在打开 OpenWeir 页面时。已连接时经代理请求 `http://cp.cloudflare.com/cdn-cgi/trace`（失败再请求 `http://openweir.org/cdn-cgi/trace`），Cloudflare 看到的是当前节点的出口 IP。未连接时直连请求 `https://1.1.1.1/cdn-cgi/trace`、`https://1.0.0.1/…`、`https://[2606:4700:4700::1111]/…`、`https://[2606:4700:4700::1001]/…`、`https://openweir.org/…` 和 `https://www.openweir.org/…`，每隔四分之一秒多发一个，先答的为准，Cloudflare 看到的是路由器自己的 IP；同时直连 `http://ip-api.com/json/` 查路由器自己所在的城市，这是 ip-api.com 唯一一次看到这个 IP。地图在本地绘制，地区的国旗从 jsDelivr 加载。

**节点按什么分地区？** 先看节点流量实际从哪里出去，否则看节点名称。不论 OpenWeir 页面是否打开都会查询。路由器经节点本身请求 `http://cp.cloudflare.com/cdn-cgi/trace`（失败再请求 `http://openweir.org/cdn-cgi/trace`），Cloudflare 只看到这个节点的出口 IP：名称看不出地区的节点在测速有结果后、订阅更新后各查一次，代理启动、重新载入配置或切换节点时查正在使用的节点。这些出口 IP 所在的城市向 `http://ip-api.com` 查询，一律经节点发出，从不直连，ip-api.com 看到的是出口 IP，而不是路由器的：正在使用的节点经它自己请求 `/json/`；订阅更新后经一个正在使用的节点请求 `/batch`，一次请求最多带 100 个节点的出口 IP。节点的其他信息不会发给这两个服务，这些查询也不下载 GeoIP 数据库；查到的结果只留在路由器上，节点删除后一并删除，一周后再查一次。

**下载从哪里来？** 放在 GitHub 上的内容（内核、地理数据、大陆列表、分流模板和它的地区表、服务商列表、插件更新）按 OpenWeir 各端共用的地址表下载：仓库文件先走 jsDelivr 和它的镜像，再走 GitHub；发行文件先走 GitHub，再走 gh-proxy.com。哪个地址最快就先用哪个，失败了换下一个。每次下载都先校验再使用：核对固定的 SHA-256、发行版摘要或分流模板清单里的哈希；大陆列表则检查内容是否完整可用。

**出问题了怎么办？** 先看「活动」里的「连接」和「日志」，「设置」里的「诊断信息」可以导出去除隐私信息的报告，附在 issue 里。

## 构建

```sh
go test ./...
OPENWEIR_FEED_MODE=test OPENWEIR_PACKAGE_ARCH=aarch64_generic packaging/openwrt/build.sh 24.10.8 aarch64_generic "$(git describe --tags --abbrev=0 | cut -c2-)" dist/feed/aarch64_generic
```

上面的构建命令用最新的发布标签作版本号。在 `main` 上，只要上次发布以来的约定式提交需要发版（`feat` 升次版本号，`fix` 升修订号），CI 就会自动发布新版本。打包细节见 [packaging/openwrt/README.md](packaging/openwrt/README.md)。

## 许可证

[GPL-3.0](LICENSE)。内置的国内规则集来自 MetaCubeX 的 [meta-rules-dat](https://github.com/MetaCubeX/meta-rules-dat)。地图轮廓来自 [Natural Earth](https://www.naturalearthdata.com)（公有领域）。
