import { h, icon, badge, bytes, diagnosticMessage, pluginName, conflictItem } from '../dom.js';

// What the router's environment check found, in words: the firewall, the ways to take over traffic,
// DNS, and what is missing.
const networkRequirements = new Map([
	['unsupported capture method', '当前接管方式不受支持'],
	['both fw3 and fw4 are active', 'fw3 和 fw4 同时运行，请只启用其中一个'],
	['no active fw3 or fw4 firewall', '请先启用 fw3 或 fw4 防火墙'],
	['numeric policy routing and marked route lookup', 'ip 命令需要支持数字路由表和按流量标记查询路由'],
	['dnsmasq service with configurable upstream', 'dnsmasq 服务需要支持设置上游 DNS'],
	['DNS lookup command', '缺少用于检查 DNS 解析的命令'],
	['JSON inspection of the active fw4 ruleset', '无法以 JSON 格式读取当前 fw4 规则'],
	['fw4 policy marking and destination lookup', 'fw4 无法标记流量或查询目标地址'],
	['fw4 TProxy target', 'fw4 缺少 TProxy 透明代理支持'],
	['fw4 DNS redirection', 'fw4 无法重定向 DNS 请求'],
	['legacy IPv4 rule inspection and restore', '无法读取或恢复传统 iptables 的 IPv4 规则'],
	['legacy IPv6 rule inspection and restore', '无法读取或恢复传统 iptables 的 IPv6 规则'],
	['active fw3 IPv4 chains', 'fw3 的 IPv4 规则链尚未启用'],
	['active fw3 IPv6 chains', 'fw3 的 IPv6 规则链尚未启用'],
	['fw3 IPv4 DNS redirection', 'fw3 无法重定向 IPv4 DNS 请求'],
	['fw3 IPv6 DNS redirection', 'fw3 无法重定向 IPv6 DNS 请求'],
	['fw3 destination address type match', 'fw3 无法匹配目标地址类型'],
	['fw3 TProxy target', 'fw3 缺少 TProxy 透明代理支持'],
	['fw3 filter and policy marking rules', 'fw3 无法过滤或标记流量'],
	['usable /dev/net/tun device', 'TUN 网络设备不可用（/dev/net/tun）'],
]);
const firewallNames = { fw4: 'fw4 / nftables', fw3: 'fw3 / iptables-legacy', ambiguous: '检测到两套防火墙正在运行', unavailable: '未检测到启用的防火墙' };
export function firewallName(env) {
	return env ? firewallNames[env.firewall_backend] || (env.firewall4 ? firewallNames.fw4 : firewallNames.unavailable) : '暂时无法检查';
}
const ready = (ok) => badge(ok ? '可用' : '缺少运行条件', ok ? 'success' : 'error');
const capture = (env) => (env?.firewall_backend === 'fw3' || env?.firewall_backend === 'fw4'
	? [['firewall_tproxy', 'TProxy'], ['firewall_tun', 'TUN']].filter(([key]) => typeof env[key] === 'boolean')
	: []);
// Whether the environment lets the proxy take over the house's traffic.
export const environmentReady = (env) => !!env && !env.network_requirements?.length && !env.dns_issue && capture(env).some(([key]) => env[key]);
// The rows of the firewall check: [title, value, {note}]. compact puts TProxy and TUN on one row.
export function firewallDetails(env, compact = false) {
	const rows = [['防火墙', h('code', {}, [firewallName(env), env?.firewall_version].filter(Boolean).join(' · '))]];
	const ways = capture(env);
	if (compact && ways.length) rows.push([ways.map(([, name]) => name).join(' · '), ways.map(([key]) => ready(env[key]))]);
	else for (const [key, name] of ways) rows.push([name, ready(env[key])]);
	if (env) rows.push(['DNS 接管', env.dns_issue ? h('span', { class: 'ow-warn-text' }, diagnosticMessage(env.dns_issue)) : ready(true)]);
	return rows;
}
// What is missing, what that means for the house, and the command that installs what brings it:
// apk on OpenWrt 25, opkg before.
export function environmentNeeds(env) {
	if (!env?.network_requirements?.length) return null;
	const missing = env.network_requirements.map((item) => networkRequirements.get(item) || item).join('；') + '。';
	const fallback = env.firewall_tproxy === false && env.firewall_tun ? '接管已改用 TUN。' : '';
	// A requirement some packages meet alike reads 「ip-tiny / ip-full」: the command takes the first.
	const choices = (env.firewall_packages || []).map((p) => p.split(/\s*\/\s*/));
	const packages = choices.map((c) => c[0]).join(' ');
	const others = choices.filter((c) => c.length > 1).map((c) => c[0] + ' 也可换成 ' + c.slice(1).join(' 或 '));
	const command = packages && 'if command -v apk >/dev/null; then apk update && apk add ' + packages +
		'; else opkg update && opkg install ' + packages + '; fi';
	return h('div', { class: 'ow-needs' },
		h('h3', {}, '需要处理'),
		h('p', {}, missing + fallback + (command ? '安装下面的软件包后重新检查' + (others.length ? '（' + others.join('，') + '）' : '') + '：' : '')),
		command && h('div', { class: 'ow-code' }, h('code', {}, command), copyButton(command)));
}
function copyButton(text) {
	const b = h('button', { type: 'button', class: 'ow-sm' }, icon('copy', 14), '复制命令');
	b.addEventListener('click', async () => {
		try {
			await navigator.clipboard.writeText(text);
			b.lastChild.textContent = '已复制';
		} catch (_) {
			b.lastChild.textContent = '无法复制';
		}
	});
	return b;
}
// Starting the proxy stops and disables other proxy plugins; only the rest needs a hand. The row's
// options name both lists, for the setup's warnings.
export function conflictRow(found) {
	if (!found) return ['其他代理插件', '暂时无法检查'];
	if (!found.blocked) return ['其他代理插件', badge('未检测到', 'success')];
	const resources = found.resources || [];
	const plugins = [...new Set(resources.filter((x) => x.service).map((x) => pluginName(x.service)))];
	const manual = [...new Set(resources.filter((x) => !x.service).map((x) => conflictItem(x.kind, x.name)))];
	const note = [plugins.length && plugins.join('、') + ' · 启动时自动停用', manual.length && '需手动处理：' + manual.join('、')]
		.filter(Boolean).join('；') || '暂时无法检查';
	return ['其他代理插件', badge(manual.length ? '需手动处理' : '将停用 ' + plugins.length + ' 个', 'warning'), { note, plugins, manual }];
}
export const storageRow = (env) => ['可用存储', bytes(env?.free_bytes)];
export function environmentRows(rows) {
	return h('div', { class: 'ow-environment' },
		rows.map(([key, value, opts = {}]) => h('div', {},
			h('span', {}, key, opts.note && h('small', {}, opts.note)),
			h('strong', {}, value))));
}
