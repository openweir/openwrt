import { diagnosticMessage, day, pluginName, conflictItem, badge, cardHead, kv, icon, logo, emptyState, regionBadge, latencyTone, protocolNames } from '../dom.js';
import { region, regionOf } from '../regions.js';
import { worldMap } from '../map.js';
import { h, card, bytes, empty, segment, modeNames, clock, resultName, say, hush, attach } from '../dom.js';
import { installLatest, kernelStorage, kernelSummary } from './versions.js';
import { onboarding } from './sources.js';

const modeName = Object.fromEntries(modeNames.map(([id, name]) => [id, name + '模式']));
// How long the proxy has run, in its largest unit.
function uptime(ms) {
	const t = Math.max(0, Math.floor(ms / 1000));
	const days = Math.floor(t / 86400), hours = Math.floor(t / 3600), minutes = Math.floor(t / 60);
	return days ? '已运行 ' + days + ' 天' : hours ? '已运行 ' + hours + ' 小时' : minutes ? '已运行 ' + minutes + ' 分钟' : '刚刚连接';
}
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
function firewallName(env) {
	return env ? firewallNames[env.firewall_backend] || (env.firewall4 ? firewallNames.fw4 : firewallNames.unavailable) : '暂时无法检查';
}
const ready = (ok) => badge(ok ? '可用' : '缺少运行条件', ok ? 'success' : 'error');
// The rows of the firewall check: [title, value, {block, note}]. Compact puts TProxy and TUN on one row.
function firewallDetails(env, compact = false) {
	const rows = [['防火墙', h('code', {}, [firewallName(env), env?.firewall_version].filter(Boolean).join(' · '))]];
	if (env?.firewall_backend === 'fw3' || env?.firewall_backend === 'fw4') {
		const capture = [['firewall_tproxy', 'TProxy'], ['firewall_tun', 'TUN']].filter(([key]) => typeof env[key] === 'boolean');
		if (compact && capture.length) rows.push([capture.map(([, name]) => name).join(' · '), capture.map(([key]) => ready(env[key]))]);
		else for (const [key, name] of capture) rows.push([name, ready(env[key])]);
	}
	if (env) rows.push(['DNS 接管', env.dns_issue ? h('span', { class: 'ow-warn-text' }, diagnosticMessage(env.dns_issue)) : ready(true)]);
	if (env?.network_requirements?.length) {
		rows.push(['需要处理', env.network_requirements.map((item, i) => [i > 0 && h('br'), networkRequirements.get(item) || item]), { block: true }]);
		if (env.firewall_packages?.length) rows.push(['可提供所缺功能的软件包', h('code', {}, env.firewall_packages.join('、')), { block: true }]);
	}
	return rows;
}
// Starting the proxy stops and disables other proxy plugins; only the rest needs a hand.
function conflictRow(found) {
	if (!found) return ['其他代理插件', '暂时无法检查'];
	if (!found.blocked) return ['其他代理插件', badge('未检测到', 'success')];
	const resources = found.resources || [];
	const plugins = [...new Set(resources.filter((x) => x.service).map((x) => pluginName(x.service)))];
	const manual = [...new Set(resources.filter((x) => !x.service).map((x) => conflictItem(x.kind, x.name)))];
	const note = [plugins.length && plugins.join('、') + ' · 启动时自动停用', manual.length && '需手动处理：' + manual.join('、')]
		.filter(Boolean).join('；') || '暂时无法检查';
	return ['其他代理插件', badge(manual.length ? '需手动处理' : '将停用 ' + plugins.length + ' 个', 'warning'), { note }];
}
function environmentRows(rows) {
	return h('div', { class: 'ow-environment' },
		rows.map(([key, value, opts = {}]) => h('div', { class: opts.block ? 'ow-environment-block' : null },
			h('span', {}, key, opts.note && h('small', {}, opts.note)),
			h('strong', {}, value))));
}
function sourceCard(ui, setup) {
	const current = ui.status.intent.source;
	const sources = [...ui.sources.filter((s) => !s.revoked)].sort(
		(a, b) => Number(b.source === current) - Number(a.source === current),
	);
	const box = card('', cardHead('订阅来源', ui.button('管理', () => ui.go('subscriptions'), 'ow-link')));
	box.classList.add('ow-sources');
	// Switching fails here; a subscription added from the setup reports its import here too.
	box.append(ui.feedback(box, 'sources'));
	const avatar = (s) => h('span', { class: 'ow-avatar', 'aria-hidden': 'true' }, s?.kind === 'platform' ? logo(16) : Array.from(s?.name || '订阅')[0]);
	const kindNames = { platform: '服务商账户', external: '链接订阅', file: '本地文件' };
	function item(s) {
		const active = s.source === current,
			pending = s.pending_update?.code === 'confirmation_required',
			p = s.usage || s.plan;
		const choose = ui.button(
			pending || active ? '查看' : s.ready ? '切换' : '管理',
			async () => {
				if (pending || active || !s.ready) ui.go('subscriptions', s.source);
				else {
					await ui.run('source', { source: s.source, revision: ui.status.intent.revision });
					await ui.refresh();
				}
			},
			'ow-link',
		);
		choose.setAttribute('aria-label', (pending || active || !s.ready ? '管理' : '切换至') + ' ' + (s.name || s.source));
		choose.dataset.focusKey = 'source:' + s.source;
		const name = h('div', { class: 'ow-source-head' },
			h('strong', {}, s.name || s.source),
			pending ? badge('变更待确认', 'warning') : null,
			h('span', { class: 'ow-spacer' }),
			active && !pending ? badge('当前订阅', 'info') : choose);
		const used = p ? (Number(p.upload) || 0) + (Number(p.download) || 0) : 0;
		const share = p?.total > 0 ? Math.min(1, used / p.total) : 0;
		const meter = p?.total > 0 && h('div', { class: 'ow-meter' + (share >= 0.8 ? ' warn' : ''), role: 'img', 'aria-label': '已用 ' + Math.round(share * 100) + '%' },
			h('i', { style: { width: (share * 100).toFixed(1) + '%' } }));
		const tail = p?.total > 0
			? h('div', { class: 'ow-source-sub' }, h('span', {}, '已用 ' + bytes(used) + ' / ' + bytes(p.total)),
				h('span', {}, p.expireAt ? '到期 ' + day(p.expireAt) : '长期有效'))
			: h('div', { class: 'ow-source-sub' }, h('span', {}, [kindNames[s.kind], (s.node_count || 0) + ' 个节点'].filter(Boolean).join(' · ')));
		return h('div', { class: 'ow-source-line' + (active ? ' is-active' : '') }, avatar(s), h('div', { class: 'ow-source-info' }, name, meter, tail));
	}
	if (sources.length) {
		const primary = sources.find((s) => s.source === current);
		const title = primary?.name || '选择订阅';
		const menu = h('div', { class: 'ow-menu', role: 'menu' },
			...sources.map((s) => {
				const b = ui.button(s.name || s.source, async () => {
					if (s.source === current) return;
					if (!s.ready) return ui.go('subscriptions', s.source);
					await ui.run('source', { source: s.source, revision: ui.status.intent.revision });
					await ui.refresh();
				}, 'ow-menu-item');
				b.setAttribute('role', 'menuitemradio');
				b.setAttribute('aria-checked', String(s.source === current));
				if (s.source === current) b.append(icon('check', 16, 2));
				return b;
			}),
			h('hr'),
			(() => {
				const b = ui.button('管理订阅', () => ui.go('subscriptions'), 'ow-menu-item');
				b.setAttribute('role', 'menuitem');
				return b;
			})(),
		);
		box.append(h('details', { class: 'ow-source-mobile' },
			h('summary', {},
				avatar(primary || { name: title }),
				h('span', { class: 'ow-source-info' }, h('small', {}, '订阅来源'), h('strong', {}, title)),
				h('span', { class: 'ow-select-like', 'aria-label': '切换订阅' }, '切换订阅', icon('chevron', 14, 2))),
			menu,
		));
		box.append(h('div', { class: 'ow-source-list' }, ...sources.map(item)));
	} else
		// Without a subscription the card offers the setup that adds the first one.
		box.append(setup
			? emptyState({ icon: 'inbox', title: '还没有订阅', text: '添加第一个订阅，开始配置全屋代理。', action: setup })
			: empty('尚未添加订阅'));
	return box;
}
function deviceCard(ui, devices) {
	const policy = ui.status.intent.policy || {},
		section = card('');
	section.replaceChildren();
	section.classList.add('ow-devices');
	let filter = 'all';
	const query = h('input', { type: 'search', class: 'ow-sm', placeholder: '搜索名称 / IP / MAC', 'aria-label': '搜索设备' }),
		list = h('div', { class: 'ow-device-list' });
	// A device's line follows its row through searches and filters.
	const lines = new Map();
	const reported = (row, mac) => {
		if (!lines.has(mac)) lines.set(mac, ui.feedback());
		return [row, attach(row, lines.get(mac))];
	};
	const online = devices.filter((d) => d.reachability === 'reachable').length;
	const filters = h('div', { class: 'ow-segment ow-sm', 'aria-label': '设备筛选', role: 'group' });
	function policyOf(d) {
		return policy.devices?.find((r) => r.address.toLowerCase() === d.mac.toLowerCase())?.target || '';
	}
	// Each row shows the effective choice; picking what new devices get anyway drops the override.
	const effective = (d) => policyOf(d) || (policy.default_direct ? '@direct' : '@proxy');
	async function choose(d, target) {
		if (target === (policy.default_direct ? '@direct' : '@proxy')) target = '';
		const all = (policy.devices || []).filter((x) => x.address.toLowerCase() !== d.mac.toLowerCase());
		if (target) all.push({ address: d.mac, target });
		await ui.run('policy', { revision: ui.status.intent.revision, policy: { ...policy, devices: all } });
		await ui.refresh();
	}
	function draw() {
		const q = query.value.toLowerCase(),
			visible = devices.filter((d) => {
				const explicit = policyOf(d),
					direct = explicit === '@direct' || (!explicit && policy.default_direct);
				return (
					(!q || [d.name, d.mac, ...d.addresses].join(' ').toLowerCase().includes(q)) &&
					(filter === 'all' ||
						(filter === 'online' && d.reachability === 'reachable') ||
						(filter === 'direct' && direct) ||
						(filter === 'proxy' && !direct))
				);
			});
		for (const b of filters.children) b.setAttribute('aria-pressed', String(b.dataset.value === filter));
		list.replaceChildren(
			...visible.flatMap((d) => {
				const reachable = d.reachability === 'reachable';
				// The arrow opens the connection records of this device.
				const records = ui.button('', () => ui.go('connections', 'device:' + (d.addresses[0] || d.mac)), 'ow-icon-button');
				records.append(icon('right', 16));
				records.setAttribute('aria-label', '查看 ' + (d.name || d.mac) + ' 的连接');
				records.dataset.focusKey = 'records:' + d.mac;
				return reported(
					h(
						'div',
						{ class: 'ow-device-row' },
						h('span', { class: 'ow-dot' + (reachable ? ' good' : '') }),
						h(
							'div',
							{ class: 'ow-device-name' },
							h('strong', {}, d.name || d.mac),
							h('small', { class: 'ow-mono' }, [d.addresses.join(' · '), !reachable && '离线'].filter(Boolean).join(' · ')),
						),
						focusKeys(segment(ui, '代理方式', [['@proxy', '代理'], ['@direct', '直连']], effective(d), (v) => choose(d, v), { size: 'sm' }), 'device:' + d.mac),
						records,
					),
					d.mac,
				);
			}),
		);
		if (!visible.length) list.append(empty(devices.length ? '暂无匹配设备' : '暂无局域网设备'));
	}
	for (const [id, text] of [
		['all', '全部'],
		['online', '在线'],
		['proxy', '代理'],
		['direct', '直连'],
	]) {
		const b = ui.button(text, () => {
			filter = id;
			draw();
		});
		b.dataset.value = id;
		filters.append(b);
	}
	query.addEventListener('input', draw);
	draw();
	section.append(
		cardHead('设备', h('small', { class: 'ow-num' }, '在线 ' + online + ' / ' + devices.length)),
		h('div', { class: 'ow-device-toolbar' }, filters, query),
		list,
	);
	return section;
}
// What a press on the card's button does: off it connects; connecting, the router is still taking
// over; on, it disconnects; disconnecting, it waits for the router to let go.
function powerLook({ intent, phase }) {
	if (phase === 'releasing') return 'disconnecting';
	// Until the router takes up a new intent it still reports the phase of the old one.
	if (!intent.enabled)
		return ['running', 'starting', 'protected', 'release_failed'].includes(phase) ? 'disconnecting' : 'off';
	if (phase === 'initializing' || phase === 'starting' || (phase === 'direct' && intent.mode !== 'direct'))
		return 'connecting';
	return 'on';
}
// A redraw gives the focus back to the control drawn under the same key (app.js render).
function focusKeys(group, prefix) {
	for (const b of group.querySelectorAll('button')) b.dataset.focusKey = prefix + ':' + b.textContent;
	return group;
}
// The map card's states: [title, tone of the title and glow, tone of the place on the map].
const looks = {
	running: ['全屋已保护', 'good', 'good'],
	connecting: ['连接中…', 'info', 'info'],
	off: ['全屋未保护', 'bad', 'bad'],
	empty: ['还没有订阅', 'neutral', 'neutral'],
	kernel: ['还没有内核', 'neutral', 'neutral'],
	preparing: ['正在准备内核', 'info', 'neutral'],
	releasing: ['正在断开…', 'neutral', 'neutral'],
	fail_open: ['已回退直连', 'warning', 'neutral'],
	protected: ['故障保护中', 'warning', 'neutral'],
	release_failed: ['正在恢复网络', 'info', 'neutral'],
	direct: ['直连模式', 'neutral', 'neutral'],
	mend: ['状态待修复', 'bad', 'bad'],
};
const shields = { good: 'shieldCheck', bad: 'shieldX' };
const bypassNames = { mainland: '国内网站直连', overseas: '海外网站直连' };
// The phone and the wide card lay the map out differently: pixels a degree, and where the place sits.
const mapLayout = (width) => (width <= 650 ? { scale: 9.5, at: [0.425, 0.565] } : { scale: 7.5, at: [0.45, 0.49] });
const dotted = (...parts) => parts.filter(Boolean).flatMap((part, i) => (i ? [' · ', part] : [part]));
// What the takeover's repair buttons say they do while they run.
const repairs = { rules: ['重新写入', '正在重新写入…'], restart: ['重启代理', '正在重启代理…'] };
export async function overview(ui) {
	const intent = ui.status.intent,
		running = ui.status.phase === 'running';
	const [prefs, devices, initialKernel, cat, routes, env, picks, speeds, live] = await Promise.all([
		ui.rpc('network_preferences'),
		ui.rpc('devices').catch(() => ({unavailable:true,items:[]})),
		ui.kernelStatus(),
		ui.catalog(),
		ui.rpc('routes', { limit: 12 }),
		ui.rpc('environment').catch(() => null),
		ui.rpc('groups').catch(() => ({})),
		ui.rpc('latencies', { method: 'url' }).catch(() => ({})),
		running ? ui.rpc('live_groups').catch(() => ({ items: [] })) : { items: [] },
	]);
	let kernel = initialKernel, nextKernelPoll = 0;
	const kernelUpdates = new EventTarget();
	kernelUpdates.addEventListener('change', (event) => { kernel = event.detail; }, {signal:ui.signal});
	if (!kernel.selected || kernel.bootstrap?.stage === 'running') ui.poll(async () => {
		if ((kernel.selected && kernel.bootstrap?.stage !== 'running') || Date.now() < nextKernelPoll) return;
		const previous = kernel;
		nextKernelPoll = Date.now() + (kernel.bootstrap?.stage === 'running' ? 3500 : 30000);
		const next = await ui.rpc('kernel_read', { action: 'status' });
		if (!ui.signal.aborted && previous === kernel)
			kernelUpdates.dispatchEvent(new CustomEvent('change', {detail:next}));
	}, 3500);
	const policy = intent.policy || {};
	// bypass_cn is the mainland switch of pages from before region_bypass; this page sends the region.
	const { bypass_cn: _, ...current } = prefs;
	const saveP = async (changes) => {
		await ui.run('save_network', { args: { ...current, ...changes } });
		await ui.refresh();
	};
	const savePolicy = async (changes) => {
		await ui.run('policy', { revision: intent.revision, policy: { ...policy, ...changes } });
		await ui.refresh();
	};
	// A broken takeover the router can mend reads 状态待修复, whatever phase it left the proxy in.
	const offered = (ui.status.repair || []).filter((action) => repairs[action]);
	const mending = offered.length > 0;
	const phase = ui.status.phase;
	// The node the house goes out through: the first group's choice, or the global one, followed
	// through the groups it picks to a node.
	const byId = new Map([...cat.nodes, ...cat.groups].map((x) => [x.id, x]));
	const liveChoice = new Map((live.items || []).map((g) => [g.tag, g.selected]));
	const entry = intent.mode === 'global' ? '@global' : intent.mode === 'smart' ? cat.groups.find((g) => !g.hidden)?.id : '';
	let nodeId = entry;
	for (const seen = new Set(); nodeId && !nodeId.startsWith('node:') && !seen.has(nodeId); ) {
		seen.add(nodeId);
		const g = byId.get(nodeId);
		nodeId = (running && (liveChoice.get(nodeId) || picks[nodeId]?.applied)) || picks[nodeId]?.saved ||
			(nodeId === '@global' ? cat.nodes[0]?.id : g?.kind === 'selector' ? g.default || g.members[0] : '');
	}
	const node = byId.get(nodeId);
	const nodePlace = regionOf(node?.name);
	const entryName = entry === '@global' ? '全局' : entry ? ui.name(entry) : '';
	const proxied = devices.items.filter((d) => {
		const target = policy.devices?.find((r) => r.address.toLowerCase() === d.mac.toLowerCase())?.target;
		return target ? target !== '@direct' : !policy.default_direct;
	}).length;
	const online = devices.items.filter((d) => d.reachability === 'reachable').length;
	// Off, the card's button says what a press does first; while a press downloads the kernel it says so.
	let preparing = false;
	let look = powerLook(ui.status);
	function state() {
		if (mending || phase === 'state_unavailable') return 'mend';
		if (look === 'disconnecting') return 'releasing';
		if (phase === 'release_failed') return 'release_failed';
		if (look === 'connecting') return 'connecting';
		if (look === 'on') return phase === 'fail_open' || phase === 'protected' ? phase : phase === 'direct' ? 'direct' : 'running';
		if (!cat.primary) return 'empty';
		if (!kernel.selected) return preparing || kernel.bootstrap?.stage === 'running' ? 'preparing' : 'kernel';
		return 'off';
	}
	let exit = ui.status.exit || null;
	const mapCard = h('section', { class: 'ow-card ow-map-card', 'aria-label': '连接状态' });
	const map = h('div', { class: 'ow-map' });
	const title = h('h2', { class: 'ow-map-title' }),
		line = h('p', { class: 'ow-map-line' }),
		note = h('small', { class: 'ow-map-note' });
	const stats = h('dl', { class: 'ow-map-stats' });
	// Under the status line: why the proxy is not running as asked, with the repairs on offer, or
	// what the last start said. It keeps the proxy from working, so it is announced at once, but
	// only as news: the page redraws at every phase, and after a fault the router's retries clear the
	// problem while they start and set it again when they fail; the same problem back in a new line
	// shows without being read out again, until the proxy runs or stops.
	const problem = ui.status.error ? diagnosticMessage(ui.status.error) : '',
		settled = phase === 'running' || phase === 'direct';
	const action = ui.button('', () => press(), 'ow-map-action');
	action.dataset.focusKey = 'power';
	const powerLine = ui.feedback(action, null, { assertive: true });
	powerLine.classList.add('ow-map-problem');
	const repairLine = ui.feedback();
	const fixes = offered.map((name) => {
		const b = ui.button(repairs[name][0], async () => {
			b.textContent = repairs[name][1];
			try {
				await ui.run('repair', { action: name });
				await ui.refresh();
			} finally {
				if (b.isConnected) b.textContent = repairs[name][0];
			}
		});
		b.dataset.focusKey = 'repair:' + name;
		attach(b, repairLine);
		return b;
	});
	if (problem || mending) {
		if (ui.memory.problem === problem) powerLine.setAttribute('role', 'status');
		say(powerLine, [h('span', { class: 'ow-banner-text' }, problem || '代理没有接管流量'), ...fixes], { control: action });
	}
	const logLink = (problem || mending) && ui.button('查看日志', () => ui.go('logs'), 'ow-link');
	const onShown = [];
	ui.afterRender = () => {
		for (const fn of onShown) fn();
	};
	onShown.push(() => {
		if (problem) ui.memory.problem = problem;
		else if (settled) delete ui.memory.problem;
	});
	// Once the core runs and the traffic is taken over, the router waits a few seconds for the
	// core to stay healthy before it counts the start; those seconds count down here every second,
	// between status reads. The router rounds up, so the earliest end it has given is the closest;
	// one more than a second later belongs to a new attempt.
	let confirmEnd = 0;
	function confirming(st) {
		if (!(st.confirmation_seconds > 0)) return;
		const end = Date.now() + st.confirmation_seconds * 1000;
		confirmEnd = confirmEnd && end <= confirmEnd + 1000 ? Math.min(confirmEnd, end) : end;
	}
	let traffic = null;
	const sideRouter = running && ui.status.side_router;
	const ip = (via) => (exit?.via === via && exit.ip) || '—';
	function lines(now) {
		const words = running && ui.status.running_since ? uptime(now - ui.status.running_since) : '';
		const flow = traffic?.available ? ['↓ ' + bytes(traffic.down_bytes), '↑ ' + bytes(traffic.up_bytes)] : null;
		switch (state()) {
			case 'running':
				return [
					[...dotted(node?.name || entryName, '出口 IP ' + ip('proxy')), words && h('span', { class: 'ow-wide-only' }, ' · ' + words)],
					dotted(proxied + ' 台设备经过代理', sideRouter && '旁路由', modeName[intent.mode], intent.mode === 'smart' && bypassNames[prefs.region_bypass]),
					dotted(words, flow?.join(' '), '在线 ' + online + ' / ' + devices.items.length),
				];
			case 'connecting':
				return [phase === 'starting' && confirmEnd
					? '已接管流量，确认中 ' + Math.max(1, Math.ceil((confirmEnd - now) / 1000)) + ' 秒'
					: dotted('正在启动代理服务', node?.name)];
			case 'off':
				return [dotted('本机 IP ' + ip('direct'), '全屋流量直连')];
			case 'empty':
				return [dotted('全屋流量直连', !devices.unavailable && devices.items.length + ' 台局域网设备')];
			case 'kernel':
				return ['连接前先下载内核'];
			case 'preparing':
				return ['正在下载内核'];
			case 'releasing':
				return ['正在释放网络规则'];
			case 'fail_open':
				return ['代理故障，局域网已恢复直连'];
			case 'protected':
				return ['代理流量已暂停，等待内核恢复'];
			case 'release_failed':
				return ['正在检查网络恢复'];
			case 'direct':
				return ['所有设备直连，代理保持待命'];
			default:
				return [mending ? (offered.includes('rules') ? '防火墙规则被清掉，代理没有接管流量' : '代理没有接管流量') : '无法读取保存的设置，网络保持直连'];
		}
	}
	function timer() {
		const [first, wide, phone] = lines(Date.now());
		line.replaceChildren(...[first].flat().filter(Boolean));
		note.replaceChildren(...[wide, phone].map((text, i) => text?.length && h('span', { class: i ? 'ow-phone-only' : 'ow-wide-only' }, text)).filter(Boolean));
		if (running)
			stats.replaceChildren(
				h('div', {}, h('dt', {}, '本次流量'), h('dd', {}, traffic?.available ? '↓ ' + bytes(traffic.down_bytes) + ' · ↑ ' + bytes(traffic.up_bytes) : '—')),
				h('div', {}, h('dt', {}, '实时'), h('dd', {}, traffic?.available ? '↓ ' + bytes(traffic.down_bytes_per_second) + '/s · ↑ ' + bytes(traffic.up_bytes_per_second) + '/s' : '—')),
				h('div', {}, h('dt', {}, '设备'), h('dd', {}, '在线 ' + online + ' / ' + devices.items.length)),
			);
	}
	// The button: its word, its look, and whether a press does anything now.
	function paint() {
		const now = state();
		const [name, tone, mark] = looks[now];
		mapCard.dataset.tone = tone;
		title.replaceChildren(icon(shields[tone] || 'shield', 30, 1.8), name);
		const [word, kind, glyph, waiting] = {
			running: ['断开', 'danger', 'power'],
			direct: ['断开', 'danger', 'power'],
			fail_open: ['断开', 'danger', 'power'],
			protected: ['断开', 'danger', 'power'],
			connecting: ['取消', '', ''],
			releasing: ['断开中…', '', '', true],
			release_failed: ['恢复中…', '', '', true],
			preparing: ['准备中…', '', '', true],
			off: ['快速连接', 'primary', 'power'],
			empty: ['添加订阅', 'primary', 'plus'],
			kernel: ['下载内核并连接', 'primary', 'download'],
			mend: ['查看日志', '', ''],
		}[now];
		action.className = 'ow-map-action' + (kind ? ' ow-map-' + kind : '');
		action.replaceChildren(...(glyph ? [icon(glyph, 16)] : []), word);
		if (waiting) action.setAttribute('aria-disabled', 'true');
		else if (!action.hasAttribute('aria-busy')) action.removeAttribute('aria-disabled');
		drawMap(mark);
		timer();
	}
	async function press() {
		const now = state();
		if (now === 'releasing' || now === 'release_failed' || now === 'preparing') return;
		if (now === 'mend') return ui.go('logs');
		if (now === 'empty') return ui.go('subscriptions', 'add');
		if (look === 'connecting' || look === 'on') {
			const stop = async () => {
				const before = look;
				look = 'disconnecting';
				paint();
				try {
					// An open dialog holds the page's redraws back, so a change saved
					// meanwhile is not in the page: the stop names the revision now current.
					const { saved } = await ui.rpc('status');
					await ui.run('stop', { revision: saved.revision });
				} catch (error) {
					look = before;
					paint();
					throw error;
				}
			};
			// Cancelling a start needs no question; disconnecting the house does.
			if (look === 'connecting') {
				await stop();
				await ui.refresh();
			} else ui.confirm('断开代理', '断开后全屋设备将直连。', '断开', stop).then((stopped) => stopped && ui.refresh());
			return;
		}
		// Connecting again: what stopped the last attempt no longer applies, and what stops this
		// one is news.
		hush(powerLine);
		powerLine.setAttribute('role', 'alert');
		if (!kernel.selected) {
			// Connecting needs a kernel: download the newest stable one first.
			preparing = true;
			paint();
			try {
				kernel = await installLatest(ui, kernelUpdates);
			} catch (error) {
				preparing = false;
				paint();
				if (error.name === 'AbortError') return;
				throw error;
			}
			preparing = false;
		}
		// Connecting shows at once; the refresh confirms it, a refusal rolls it back.
		look = 'connecting';
		paint();
		try {
			await ui.run('start', { revision: intent.revision });
		} catch (error) {
			look = 'off';
			paint();
			throw error;
		}
		await ui.refresh();
	}
	// The map is drawn for the size it has, and again when that changes.
	let markTone = '';
	function drawMap(tone = markTone) {
		markTone = tone;
		const width = map.clientWidth, height = map.clientHeight;
		if (!width || !height) return;
		const exitPlace = region(exit?.country);
		const place = (look === 'off' || state() === 'empty' || state() === 'kernel' ? exitPlace : nodePlace || exitPlace) || null;
		const center = place?.lon != null ? place : { lon: 114.17, lat: 22.32 };
		const places = [...new Map(cat.nodes.map((n) => regionOf(n.name)).filter((r) => r?.lon != null && r.code !== place?.code).map((r) => [r.code, r])).values()];
		map.querySelector('.ow-map-svg')?.remove();
		map.prepend(worldMap({ width, height, center, ...mapLayout(width), mark: place?.lon != null ? { ...place, tone } : null, places }));
	}
	const resize = new ResizeObserver(() => drawMap());
	resize.observe(map);
	ui.signal.addEventListener('abort', () => resize.disconnect(), { once: true });
	// Kernel progress changes what an idle card offers.
	kernelUpdates.addEventListener('change', () => look === 'off' && !preparing && paint(), { signal: ui.signal });
	const sample = speeds[nodeId];
	const nodeRow = intent.mode === 'direct'
		? h('div', { class: 'ow-map-node' }, h('div', {}, h('strong', {}, '全屋直连'), h('small', {}, '规则和节点保持不变')))
		: h('div', { class: 'ow-map-node' },
			regionBadge(nodePlace),
			h('div', {},
				h('strong', {}, node?.name || entryName || '尚未选择节点'),
				h('small', {}, ...dotted(entryName, protocolNames[node?.protocol] || node?.protocol,
					sample?.latency && h('span', { class: 'ow-latency', 'data-tone': latencyTone(sample) }, sample.latency.delay_ms + ' ms')))),
			ui.button('更换 ›', () => ui.go('proxy', entry === '@global' ? '' : entry), 'ow-link'));
	const modes = focusKeys(segment(ui, '代理模式', modeNames, intent.mode, async (mode) => {
		await ui.run('mode', { mode, revision: intent.revision });
		await ui.refresh();
	}, { full: true }), 'mode');
	const panel = h('div', { class: 'ow-map-panel' }, ...(cat.primary ? [nodeRow, modes, ui.feedback(modes)] : []), action);
	map.append(
		h('div', { class: 'ow-map-glow' }),
		h('div', { class: 'ow-map-status' }, title, line, note, powerLine, repairLine, logLink),
		...(running ? [stats] : []),
		panel,
	);
	const probes = h('div', { class: 'ow-checks' }),
		check = ui.button(
			'检测',
			async () => {
				const res = await ui.run('health_check', {});
				ui.memory.checks = { since: ui.status.running_since, result: res };
				drawChecks();
			},
			'ow-link',
		);
	function drawChecks() {
		const v =
			ui.memory.checks?.since === ui.status.running_since && running ? ui.memory.checks?.result : null;
		probes.replaceChildren(
			...[
				['core', '核心'],
				['dns', 'DNS'],
				['baidu', '百度'],
				['netease', '网易云'],
				['google', 'Google'],
				['youtube', 'YouTube'],
				['github', 'GitHub'],
			].map(([k, n]) =>
				h(
					'span',
					{ class: 'ow-check-item', 'data-probe': k },
					h('i', {
						class:
							'ow-dot' + (v?.[k] ? (v[k].ok ? ' good' : ' bad') : k === 'core' && running ? ' good' : ''),
					}),
					n,
					(v?.[k] || (k === 'core' && running)) &&
						h('em', {}, ' ' + (v?.[k] ? (v[k].ok ? v[k].delay_ms + ' ms' : '超时') : '运行中')),
				),
			),
			check,
		);
		check.disabled = !running;
	}
	drawChecks();
	mapCard.append(map, ...(cat.primary ? [probes, ui.feedback(probes)] : []));
	confirming(ui.status);
	if (running) traffic = await ui.rpc('traffic').catch(() => null);
	paint();
	ui.poll(timer, 1000);
	onShown.push(() => drawMap());
	const routeBox = h('div', { class: 'ow-routes' });
	const routeIcon = (outbound) => icon(outbound === '@direct' ? 'direct' : outbound === '@reject' ? 'block' : 'arrow', 16);
	function routeRows(rows) {
		routeBox.replaceChildren(
			...rows.slice(0, 9).map((r) => {
				const cell = h(
					r.group ? 'button' : 'div',
					r.group
						? { type: 'button', class: 'ow-route', onClick: () => ui.go('proxy', r.group) }
						: { class: 'ow-route' },
					routeIcon(r.outbound),
					h(
						'span',
						{},
						h('strong', {}, r.group ? ui.name(r.group) : ui.name(r.outbound)),
						h(
							'small',
							{},
							r.group
								? ui.name(r.outbound)
								: r.evidence === 'traffic_observed'
									? '已建立'
									: resultName[r.evidence] || '已分流',
						),
					),
				);
				cell.title = clock(r.time);
				return cell;
			}),
		);
		if (!rows.length) routeBox.append(empty(running ? '暂无实际代理路线' : '连接后显示实际走的路线'));
	}
	routeRows(routes.items || []);
	const routesCard = card('');
	routesCard.classList.add('ow-route-card');
	if (intent.mode === 'global') {
		const sel = picks['@global'];
		const nodes = cat.nodes.filter((n) => n.availability !== 'unsupported');
		const saved = sel?.saved || nodes[0]?.id;
		const grid = h('div', { class: 'ow-routes ow-global-nodes', role: 'group', 'aria-label': '全局节点' });
		const gridLine = ui.feedback(grid);
		for (const n of nodes) {
			const cell = h(
				'button',
				{ type: 'button', class: 'ow-route', 'aria-pressed': String(n.id === saved), 'data-focus-key': 'node:' + n.id },
				regionBadge(regionOf(n.name)) || icon('arrow', 16),
				h(
					'span',
					{},
					h('strong', {}, n.name),
					h(
						'small',
						{},
						n.id === sel?.applied ? '实际出口' : n.id === saved ? '已选择 · 启动后生效' : protocolNames[n.protocol] || n.protocol || '',
					),
				),
			);
			cell.addEventListener('click', async () => {
				if (n.id === saved) return;
				hush(gridLine);
				try {
					await ui.run('select_node', { source: intent.source, group: '@global', node: n.id });
					await ui.refresh();
				} catch (e) {
					if (e.name !== 'AbortError') ui.report(cell, e);
				}
			});
			grid.append(cell);
		}
		routesCard.append(
			cardHead('全局节点', ui.button('管理代理', () => ui.go('proxy'), 'ow-link')),
			...(nodes.length ? [grid, gridLine] : [empty('当前订阅没有可用节点')]),
		);
	} else if (intent.mode === 'direct') {
		routesCard.append(cardHead('全屋直连', ui.button('管理代理', () => ui.go('proxy'), 'ow-link')),
			h('p', { class: 'ow-muted ow-direct-note' }, '所有设备直连，规则和节点保持不变；切回智能或全局即恢复代理。'));
	} else
		routesCard.append(
			cardHead(
				'代理路线',
				ui.button('管理代理', () => ui.go('proxy'), 'ow-link'),
				ui.button('连接记录 ›', () => ui.go('connections'), 'ow-link ow-wide-only'),
			),
			routeBox,
		);
	function toggle(label, value, fn) {
		const b = ui.button('', () => fn(!value), 'ow-switch');
		b.dataset.focusKey = 'switch:' + label;
		b.setAttribute('role', 'switch');
		b.setAttribute('aria-label', label);
		b.setAttribute('aria-checked', String(value));
		return b;
	}
	// A setting that fails to save says so on the line under its row.
	const lined = (row, key) => [row, ui.feedback(row, key)];
	const settings = (title, ...rows) => {
		const c = card(title, h('div', { class: 'ow-kv-list' }, ...rows.flat()));
		c.classList.add('ow-settings');
		return c;
	};
	const regionRow = kv('区域绕过', '绕过的地区直连，不经内核；在海外选绕过海外；全局模式下不生效',
		focusKeys(segment(ui, '区域绕过', [['off', '关闭'], ['mainland', '绕过大陆'], ['overseas', '绕过海外']],
			prefs.region_bypass || 'off', (v) => saveP({ region_bypass: v }), { size: 'sm', full: true }), 'region'));
	regionRow.classList.add('ow-kv-wide');
	const proxyPrefs = settings(
		'代理',
		lined(kv('新设备默认', '新接入的设备先按这个走', focusKeys(segment(
			ui,
			'新设备默认',
			[
				['proxy', '代理'],
				['direct', '直连'],
			],
			policy.default_direct ? 'direct' : 'proxy',
			(v) => savePolicy({ default_direct: v === 'direct' }),
			{ size: 'sm' },
		), 'default'))),
		lined(regionRow),
		lined(kv('开机启动', '路由器重启后自动连接', toggle('开机启动', prefs.enabled, (v) => saveP({ enabled: v })))),
	);
	// With the overseas bypass, mainland names resolve through the proxy and the rest directly.
	const overseas = intent.mode === 'smart' && prefs.region_bypass === 'overseas';
	const dnsPrefs = settings(
		'DNS',
		lined(kv('DNS 保护', '由内核解析，防污染', toggle('DNS 保护', prefs.dns, (v) => saveP({ dns: v })))),
		upstreamRow(ui, '国内域名', overseas ? '经代理解析' : '直连解析', 'domestic', prefs.dns_domestic, (v) => saveP({ dns_domestic: v })),
		upstreamRow(ui, '其他域名', overseas ? '直连加密解析' : '经代理加密解析', 'foreign', prefs.dns_foreign, (v) => saveP({ dns_foreign: v })),
	);
	const failOpen = prefs.fail_open !== false;
	const failOpenLabel = '代理无响应时回退直连';
	const fallback = toggle(failOpenLabel, failOpen, (v) => saveP({ fail_open: v }));
	fallback.setAttribute('aria-describedby', 'ow-fail-open-help');
	// Recommended settings; the LAN networks, start at boot and the update period are kept.
	const restoreDefaults = () => ui.confirm(
		'恢复默认设置',
		'DNS、区域绕过、故障回退和节点自动切换恢复默认，代理会重启一次；订阅、规则、设备设置和局域网不受影响。',
		'恢复默认',
		async () => {
			await ui.run('policy', { revision: intent.revision, policy: { ...policy, auto_failover: undefined } });
			await ui.refresh();
			await ui.run('save_network', { args: {
				...current, dns: true, fail_open: true, region_bypass: 'off',
				dns_domestic: builtinDNS.domestic, dns_foreign: builtinDNS.foreign,
			} });
			await ui.refresh();
			ui.toast('已恢复默认设置', running ? '代理已重启' : '');
		},
	);
	const restore = ui.button('恢复默认', restoreDefaults, 'ow-link');
	restore.dataset.focusKey = 'restore-defaults';
	const inspect = ui.button('检查运行环境', () => environmentDialog(ui), 'ow-link');
	const repair = settings(
		'',
		lined(kv('防火墙', h('small', { class: 'ow-mono' }, firewallName(env) + ' · ' + (prefs.method === 'tun' ? 'TUN' : 'TProxy')), inspect)),
		lined(kv(failOpenLabel, h('small', { id: 'ow-fail-open-help' }, failOpen
			? '连续 3 次检查失败后恢复直连'
			: '内核故障时代理流量中断'), fallback)),
		lined(kv('节点失联时自动切换', '切到同组可用节点',
			toggle('节点失联时自动切换', policy.auto_failover !== false, (v) => savePolicy({ auto_failover: v })))),
		lined(kv('记录连接', '在连接记录里保留每条连接的去向',
			toggle('记录连接', policy.record_connections !== false, (v) => savePolicy({ record_connections: v })))),
	);
	// 恢复默认 reports here if it fails once its dialog closed.
	repair.prepend(...lined(cardHead('故障与恢复', restore), 'repair'));
	repair.append(ui.button('查看日志', () => ui.go('logs'), 'ow-link ow-start'));
	const updates = settings(
		'更新',
		lined(kv('订阅自动更新', prefs.update_hours > 0 ? updateInterval(ui, prefs.update_hours, saveP) : '只在手动更新时获取',
			toggle('订阅自动更新', prefs.update_hours > 0, (on) => saveP({ update_hours: on ? ui.memory.updateHours || 6 : 0 })))),
		kvOf('OpenWeir 插件', ...pluginUpdate(ui)),
		kvOf(...kernelSummary(ui, kernel, kernelUpdates)),
		kvOf('内核存储位置', ...kernelStorage(ui, kernel, kernelUpdates, segment)),
		// The router checks these lists itself once a week; there is nothing to press.
		kv('大陆域名与 IP 列表', '每周自动更新',
			h('span', { class: 'ow-kv-value ow-num' }, ui.status.china_lists ? '更新于 ' + day(ui.status.china_lists) : '插件内置版本')),
	);
	// Without a subscription the setup opens once; the subscription card offers it again.
	let setup = null;
	if (!ui.sources.some((s) => !s.revoked)) {
		const conflicts = await ui.rpc('conflicts').catch(() => null);
		const [kernelLabel, kernelAction, kernelNote] = kernelSummary(ui, kernel, kernelUpdates, true);
		const environment = environmentRows([
			['内核', [kernelLabel, kernelAction], { note: kernelNote }],
			...firewallDetails(env, true),
			conflictRow(conflicts),
			['可用存储', bytes(env?.free_bytes)],
		]);
		const open = () => onboarding(ui, environment, setup);
		setup = ui.button('打开初始化引导', open, 'ow-primary');
		const key = 'openweir.setup.seen.' + location.pathname;
		onShown.push(() => {
			if (ui.memory.setupSeen) return;
			try { if (sessionStorage.getItem(key)) return; } catch (_) {}
			open();
			ui.memory.setupSeen = true;
			try { sessionStorage.setItem(key, '1'); } catch (_) {}
		});
	}
	// Without a subscription there are no routes yet: the subscription card, with the setup, takes the row.
	const top = h('div', { class: 'ow-dashboard ow-dashboard-top' }, cat.primary && routesCard, sourceCard(ui, setup));
	const grid = h(
		'div',
		{ class: 'ow-dashboard' },
		devices.unavailable
			? card('设备', emptyState({ icon: 'alert', title: '局域网接口尚未就绪', text: '路由器还在获取局域网地址', action: ui.button('重新检测', ui.refresh, 'ow-primary') }))
			: deviceCard(ui, devices.items),
		proxyPrefs,
		dnsPrefs,
		repair,
		updates,
	);
	grid.firstElementChild.classList.add('ow-devices');
	const content = h('div', { class: 'ow-stack ow-overview' }, mapCard, top, grid);
	ui.poll(async () => {
		const st = await ui.rpc('status');
		if (ui.signal.aborted) return;
		// The countdown keeps in step while an open dialog holds a redraw back.
		if (st.phase === ui.status.phase) confirming(st);
		if (st.phase !== ui.status.phase || st.saved.revision !== intent.revision || String(st.repair || '') !== String(ui.status.repair || '')) {
			if (content.closest('.ow')?.querySelector('dialog[open]')) return;
			await ui.refresh();
			return;
		}
		// The exit is looked up in the background; once known it moves the place on the map.
		const moved = (st.exit?.country || '') !== (exit?.country || '');
		exit = st.exit || null;
		if (moved) drawMap();
		if (running) {
			const [t, r] = await Promise.all([ui.rpc('traffic'), ui.rpc('routes', { limit: 12 })]);
			if (ui.signal.aborted) return;
			traffic = t;
			routeRows(r.items || []);
		}
		timer();
	}, 2500);
	return content;
}
// A row from the [title, action, note] the update helpers return.
function kvOf(title, action, note) {
	return h('div', { class: 'ow-kv' }, h('span', { class: 'ow-label' }, typeof title === 'string' ? h('span', {}, title) : title, note), action);
}
async function environmentDialog(ui) {
	const body = h('div', { class: 'ow-stack' });
	const d = ui.dialog('防火墙运行环境', body);
	const draw = async () => {
		const env = await ui.rpc('environment');
		if (!d.open) return;
		const again = ui.button('重新检查', draw);
		again.prepend(icon('refresh', 16));
		body.replaceChildren(environmentRows(firewallDetails(env)), h('div', { class: 'ow-modal-foot' }, again));
	};
	body.append(h('p', { class: 'ow-muted' }, '正在检查…'));
	await draw();
}

function pluginUpdate(ui) {
	const action = ui.button('检查更新', () => {}, 'ow-sm'),
		note = h('small', { role: 'status' });
	let candidate = '', latest = false;
	const installed = ui.status.version && ui.status.version !== 'dev' ? ui.status.version : '';
	note.textContent = installed ? '当前 v' + installed : '';
	function show(text) {
		action.textContent = text || (candidate ? '更新到 ' + candidate : latest ? '已是最新' : '检查更新');
		action.disabled = !!text || (latest && !candidate);
		action.classList.toggle('ow-primary', !text && !!candidate);
	}
	action.addEventListener('click', async () => {
		note.textContent = '';
		delete note.dataset.tone;
		try {
			if (candidate) {
				show('正在更新…');
				await ui.run('plugin_update', {});
				note.textContent = '已安装 ' + candidate + '，刷新页面后生效';
				candidate = '';
				latest = true;
				return;
			}
			show('正在检查…');
			const info = await ui.run('plugin_check', {});
			candidate = info.available ? info.candidate : '';
			latest = !candidate;
			note.textContent = '当前 v' + info.installed.replace(/^v/, '');
		} catch (error) {
			if (error.name !== 'AbortError') {
				note.textContent = diagnosticMessage(error.message);
				note.dataset.tone = 'error';
			}
		} finally {
			show();
		}
	});
	return [action, note];
}

// Hours between automatic subscription refreshes, typed by the user (1–720), in the row's note. A
// value out of range or a failed save is reported on the line under it.
function updateInterval(ui, hours, saveP) {
	ui.memory.updateHours = hours;
	const line = ui.feedback();
	const input = h('input', {
		type: 'number', min: 1, max: 720, step: 1, inputmode: 'numeric', value: hours,
		'aria-label': '更新间隔（小时）', class: 'ow-hours', 'aria-describedby': line.id, 'data-focus-key': 'update-hours',
	});
	input.addEventListener('change', async () => {
		hush(line);
		const value = Number(input.value);
		if (!Number.isInteger(value) || value < 1 || value > 720) {
			say(line, '请输入 1 到 720 之间的整数小时');
			input.value = hours;
			return;
		}
		if (value === hours) return;
		try {
			ui.memory.updateHours = value;
			await saveP({ update_hours: value });
		} catch (e) {
			if (e.name !== 'AbortError') say(line, diagnosticMessage(e.message));
			input.value = hours;
		}
	});
	return h('span', { class: 'ow-interval' }, h('small', {}, '每'), input, h('small', {}, '小时'), line);
}

// Upstreams show a short summary; a dialog edits the list and restores the built-in servers.
const presetDNS = {
	domestic: [
		['阿里 DoH', 'https://223.5.5.5/dns-query'], ['阿里 DoH 备用', 'https://223.6.6.6/dns-query'],
		['腾讯 DoH', 'https://120.53.53.53/dns-query'], ['腾讯 DoH 备用', 'https://1.12.12.12/dns-query'],
		['阿里 DoT', 'tls://223.5.5.5'], ['腾讯 DoT', 'tls://1.12.12.12'],
	],
	foreign: [
		['Cloudflare DoH', 'https://1.1.1.1/dns-query'], ['Cloudflare DoH 备用', 'https://1.0.0.1/dns-query'],
		['Google DoH', 'https://8.8.8.8/dns-query'], ['Google DoH 备用', 'https://8.8.4.4/dns-query'],
		['Quad9 DoH', 'https://9.9.9.9/dns-query'], ['Cloudflare DoT', 'tls://1.1.1.1'], ['Google DoT', 'tls://8.8.8.8'],
	],
};
const builtinDNS = {
	domestic: ['https://223.5.5.5/dns-query', 'https://120.53.53.53/dns-query'],
	foreign: ['https://1.1.1.1/dns-query', 'https://8.8.8.8/dns-query'],
};
function upstreamRow(ui, title, note, kind, list, save) {
	const builtin = builtinDNS[kind];
	const current = list?.length ? list : builtin;
	const named = new Map(presetDNS[kind].map(([name, v]) => [v, name]));
	const host = (v) => named.get(v) || v.replace(/^[a-z]+:\/\//, '').replace(/\/.*$/, '');
	const same = current.join(' ') === builtin.join(' ');
	const summary = (same ? '内置 · ' : '') + current.map(host).join('、');
	const open = () => {
		let items = [...current];
		const rows = h('div', { class: 'ow-upstreams' });
		const presets = h('div', { class: 'ow-dns-presets' });
		// The dialog reports beside its own controls: the list limit and a failed save.
		const body = h('div', { class: 'ow-stack' });
		const line = ui.feedback(body);
		const add = (v) => {
			if (!v || items.includes(v)) return false;
			if (items.length >= 4) {
				say(line, '最多 4 个服务器', { control: input });
				return false;
			}
			items.push(v);
			render();
			return true;
		};
		const input = h('input', { type: 'text', class: 'ow-mono', placeholder: 'https://… 、tls://… 或 IP', 'aria-label': '添加 DNS 服务器', spellcheck: 'false' });
		const render = () => {
			presets.replaceChildren(...presetDNS[kind].map(([name, v]) => {
				const on = items.includes(v);
				const b = ui.button(name, () => {
					if (on) items.splice(items.indexOf(v), 1);
					else if (!add(v)) return;
					render();
				}, 'ow-chip');
				if (on) b.prepend(icon('check', 14, 2));
				b.setAttribute('aria-pressed', String(on));
				b.title = v;
				return b;
			}));
			rows.replaceChildren(...items.map((v, i) => h('div', { class: 'ow-upstream' },
				h('span', { class: 'ow-muted ow-num' }, String(i + 1)),
				h('code', {}, v),
				ui.button('移除', () => { items.splice(i, 1); render(); }, 'ow-link'))));
			if (!items.length) rows.append(h('p', { class: 'ow-muted' }, '还没有服务器'));
		};
		const addButton = ui.button('添加', () => {
			if (add(input.value.trim())) input.value = '';
		});
		body.append(
			h('div', { class: 'ow-field' }, h('span', {}, '常用服务器'), presets),
			h('div', { class: 'ow-field' }, h('span', {}, '已选（按顺序使用）'), rows),
			h('div', { class: 'ow-field' }, h('span', {}, '添加服务器'), h('div', { class: 'ow-inline-field' }, input, addButton),
				h('small', {}, '最多 4 个服务器，至少保留 1 个')),
			line,
			ui.foot(
				ui.button('恢复内置', () => { items = [...builtin]; render(); }),
				ui.button('保存', async (ev) => {
					if (!items.length) return say(line, '至少保留 1 个服务器', { control: ev.currentTarget });
					await save(items);
					d.close();
				}, 'ow-primary')),
		);
		const d = ui.dialog(title + ' DNS', body);
		render();
	};
	const manage = ui.button('管理', open, 'ow-link');
	manage.dataset.focusKey = 'dns:' + kind;
	return h('div', { class: 'ow-kv' }, h('span', { class: 'ow-label' }, h('span', {}, title), h('small', {}, note + ' · ' + summary)), manage);
}
