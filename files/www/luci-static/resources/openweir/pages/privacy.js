import { h, icon } from '../dom.js';
import { recordingRow } from './settings.js';
import { t } from '../i18n.js';

const sections = [
	[t('你的流量'),
		t('OpenWeir 在路由器上运行，处理经过路由器的设备的网络数据包和连接目标，用来执行你的分流规则；开启「DNS 保护」时，也处理它们的 DNS 查询。'),
		t('流量直接发往目标，或经过你配置的代理。OpenWeir 不运营 VPN 网关，服务器也不会收到你的 VPN 流量。')],
	[t('记录与日志'),
		t('「记录连接」默认开启，可以在本页底部关闭。它最多保留最近 512 条连接，包括设备地址、目标、规则、出口、流量和时间，显示在「活动」页，可以随时在那里清空。'),
		t('日志最多保留 512 条事件，代理内核的报错写入前会去掉其中的域名和 IP 地址。连接记录和日志保存在插件服务的内存里，服务或路由器重启后清空；后台任务的名称和结果另存一份在闪存里。'),
		t('为了分流，代理内核会保留有限的 DNS 映射缓存，只放在路由器的内存里（包括临时文件系统），重启路由器后清空，不写入闪存。'),
		t('OpenWeir 还按 MAC 地址统计每台设备最近 26 小时的上下行字节数，不含访问目标，与「记录连接」无关；服务停止时在闪存里存一份，重启后接着统计。'),
		t('这些内容不会自动上传。诊断信息只在你点「导出…」时生成，由浏览器存到你的设备上，其中有日志，没有连接记录。'),
		t('OpenWeir 不会把 VPN 数据用于分析、广告、跟踪或用户画像。')],
	[t('其他服务'),
		t('使用代理时，代理的运营者会收到经过它的流量。DNS 服务器会收到它解析的域名。配置了 Cloudflare WARP、VPN Gate、Tailscale 等可选线路时，它们也会处理经过的流量。这些服务按各自的政策处理和保留数据，OpenWeir 无法控制其存储地点和保留时间。')],
	[t('路由器 IP 所在地'),
		t('路由器自己的 IP 只在 OpenWeir 的页面打开时查询，连接状态不变时至多每分钟一次。代理未运行时，路由器直接向 Cloudflare（1.1.1.1、1.0.0.1 或 openweir.org）查询自己的 IP 和国家，向 ip-api.com 查询城市，两者都会看到路由器的 IP。代理运行时只向 Cloudflare 查询，按你的分流规则发出，它看到的是流量离开时的 IP。'),
		t('节点的出口所在地不论页面是否打开都会查询：代理启动、重新载入配置或切换节点后，查询正在使用的节点；测速或订阅更新后，查询名称看不出地区的节点。出口 IP 和国家经该节点向 Cloudflare 查询。'),
		t('出口所在的城市向 ip-api.com 查询：正在使用的节点经它自己查询；订阅更新后，多个节点的出口 IP 会放在同一个请求里（最多 100 个），经一个正在使用的节点发出。这些查询里，Cloudflare 和 ip-api.com 只会看到节点的出口 IP，不会收到节点的其他信息。'),
		t('结果存在路由器的闪存里，节点删除后一并删除。这些查询不下载 IP 数据库。')],
];
export function privacy(ui) {
	ui.watch();
	return h('div', { class: 'ow-stack' },
		h('div', { class: 'ow-page-head' }, h('div', { class: 'ow-page-title' },
			h('a', { class: 'ow-button ow-sm ow-back-link', href: '#settings' }, icon('back', 14, 2), t('设置')), h('h1', {}, t('VPN 与隐私')))),
		h('div', { class: 'ow-settings' },
			...sections.map(([title, ...paragraphs]) => h('section', { class: 'ow-set-group', 'aria-label': title }, h('h2', {}, title),
				h('div', { class: 'ow-card' }, ...paragraphs.map((text) => h('p', {}, text))))),
			h('div', { class: 'ow-list' }, ...recordingRow(ui))));
}
