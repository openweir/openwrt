import { diagnosticMessage, day, pluginName, conflictItem, badge, cardHead, kv, icon, emptyState } from '../dom.js';
import { h, card, bytes, empty, segment, modeNames, clock, resultName, say, hush, attach } from '../dom.js';
import { installLatest, kernelStorage, kernelSummary } from './versions.js';
import { onboarding } from './sources.js';

// The state badge: a Kumo Badge with a dot, or filled blue while something is under way.
const states = {
	running: ['已连接', 'success'],
	direct: ['未连接', 'neutral'],
	initializing: ['正在准备', 'info'],
	starting: ['连接中', 'info'],
	releasing: ['断开中', 'neutral'],
	release_failed: ['正在恢复网络', 'info'],
	fail_open: ['已回退直连', 'warning'],
	protected: ['故障保护中', 'warning'],
	state_unavailable: ['状态待修复', 'error'],
};
const phaseDetail = {
	initializing: '正在读取配置',
	starting: '正在启动代理服务',
	releasing: '正在释放网络规则',
	direct: '全屋流量直连',
	fail_open: '代理故障，局域网已恢复直连',
	protected: '代理流量已暂停，等待内核恢复',
	release_failed: '正在检查网络恢复',
	state_unavailable: '无法读取保存的设置，网络保持直连',
};
const headline = {
	initializing: '正在准备',
	starting: '正在连接',
	releasing: '正在断开',
	direct: '全屋流量直连',
	fail_open: '代理暂时不可用',
	protected: '代理流量已暂停',
	release_failed: '正在恢复网络',
	state_unavailable: '无法读取设置',
};
const modeName = Object.fromEntries(modeNames.map(([id, name]) => [id, name + '模式']));
const svgNS = 'http://www.w3.org/2000/svg';
function shape(tag, attrs) {
	const el = document.createElementNS(svgNS, tag);
	for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
	return el;
}
function chart(samples) {
	const svg = shape('svg', {
		viewBox: '0 0 352 56',
		preserveAspectRatio: 'none',
		role: 'img',
		'aria-label': '近 1 分钟上下行速率',
	});
	const end = Date.now(),
		points = samples.filter((s) => end - s.t <= 60000);
	if (!points.length) return svg;
	const max = Math.max(1, ...points.flatMap((s) => [s.down_bytes_per_second, s.up_bytes_per_second]));
	for (const [key, color, width] of [
		['down_bytes_per_second', 'var(--ow-brand)', 2],
		['up_bytes_per_second', 'var(--ow-upload)', 1.5],
	]) {
		const line = points.map((s) => [Math.max(0, 352 - (end - s.t) / (60000 / 352)), 52 - (s[key] * 46) / max]);
		if (line.length === 1) {
			svg.append(shape('circle', { cx: line[0][0], cy: line[0][1], r: 2, fill: color }));
			continue;
		}
		const d = line.map(([x, y], i) => (i ? 'L' : 'M') + x.toFixed(1) + ' ' + y.toFixed(1)).join(' ');
		if (key === 'down_bytes_per_second')
			svg.append(shape('path', { d: d + ' L' + line.at(-1)[0] + ' 56 L' + line[0][0] + ' 56 Z', fill: 'var(--ow-brand-tint)' }));
		svg.append(shape('path', { d, fill: 'none', stroke: color, 'stroke-width': width, 'vector-effect': 'non-scaling-stroke' }));
	}
	return svg;
}
const pad = (v) => String(v).padStart(2, '0');
// 已运行 2 天 above, the rest of the time below.
function uptime(ms) {
	const t = Math.max(0, Math.floor(ms / 1000));
	const days = Math.floor(t / 86400), hours = Math.floor(t / 3600), minutes = Math.floor(t / 60);
	const words = days ? days + ' 天' : hours ? hours + ' 小时' : minutes ? minutes + ' 分钟' : '';
	return [words ? '已运行 ' + words : '刚刚连接', [hours % 24, minutes % 60, t % 60].map(pad).join(':')];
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
	const avatar = (s) => h('span', { class: 'ow-avatar', 'aria-hidden': 'true' }, Array.from(s.name || '订阅')[0]);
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
				h('span', { class: 'ow-avatar', 'aria-hidden': 'true' }, Array.from(title)[0]),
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
// The power button. Off it is the brand's primary button; connecting it turns white with a pulsing
// ring and disconnecting grey with an ebbing one; connected, and in every other phase the proxy stays
// on in (直连 mode, a fault, a failed release), it is the red-outlined disconnect control.
function powerLook({ intent, phase }) {
	if (phase === 'releasing') return 'disconnecting';
	// Until the router takes up a new intent it still reports the phase of the old one.
	if (!intent.enabled)
		return ['running', 'starting', 'protected', 'release_failed'].includes(phase) ? 'disconnecting' : 'off';
	if (phase === 'initializing' || phase === 'starting' || (phase === 'direct' && intent.mode !== 'direct'))
		return 'connecting';
	return 'on';
}
// The word on the button and its accessible name. Off, the word says what a press does.
function powerWords(look, off) {
	return {
		connecting: ['连接中', '连接中，点按断开'],
		on: ['断开', '断开'],
		disconnecting: ['断开中', '断开中'],
	}[look] || [off, off];
}
const pulsing = (look) => look === 'connecting' || look === 'disconnecting';
// CSS animations run on the document timeline, so a pulse's start is kept on it too.
const timeline = () => document.timeline?.currentTime ?? performance.now();
const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const worn = new WeakMap(),
	fades = new WeakMap();
// Puts a look's classes on the button. A pulse that starts here begins `since` into its cycle,
// through a negative delay; a pulse already running keeps its timing.
function dress(el, look, since) {
	const was = worn.get(el);
	el.classList.toggle('on', look === 'on');
	el.classList.toggle('pulse', pulsing(look));
	el.classList.toggle('gentle', look === 'disconnecting');
	if (was?.look !== look || was?.since !== since)
		el.style.animationDelay = pulsing(look) ? Math.min(0, since - timeline()) + 'ms' : '';
	worn.set(el, { look, since });
}
const fade = (el, from, to, fill) => {
	try {
		return el.animate({ opacity: [from, to] }, { duration: 320, easing: 'ease', fill });
	} catch (_) {
		return null;
	}
};
// The icon over the word: what a press does when off, the power symbol otherwise.
const powerIcons = { 先添加订阅: 'plus', 先选择内核: 'download', 内核准备中: 'download' };
function powerIcon(el, text) {
	const name = powerIcons[text] || 'power';
	if (el.dataset.icon === name) return;
	el.dataset.icon = name;
	el.querySelector('svg')?.replaceWith(icon(name, 28, 1.8));
}
// Shows a look on the power button. `before` ({look, since, text}) is what was on screen until
// now: this button's last look, or what the button a redraw replaces showed, which a new button
// puts on for a moment to measure. With motion the fill, text colour and ring ease over from it
// and the word fades across. A pulse that carries on keeps its phase either way.
function paintPower(el, look, [text, name], before, motion) {
	const since = pulsing(look) ? (before?.look === look ? before.since : timeline()) : null;
	let from;
	if (motion && before && before.look !== look) {
		el.style.transition = 'none';
		dress(el, before.look, before.since);
		const style = getComputedStyle(el);
		from = { offset: 0, backgroundColor: style.backgroundColor, color: style.color, boxShadow: style.boxShadow };
	}
	dress(el, look, since);
	// Off while the kernel downloads, it waits in grey and does not respond.
	el.classList.toggle('wait', look === 'off' && text === '内核准备中');
	powerIcon(el, look === 'off' ? text : '');
	if (from) {
		getComputedStyle(el).color; // the new look applies while transitions are off
		el.style.removeProperty('transition');
		fades.get(el)?.cancel();
		try {
			// One keyframe: the animation ends on whatever the look shows, a running pulse included.
			fades.set(el, el.animate([from], { duration: 420, easing: 'ease' }));
		} catch (_) {} // without partial keyframes the look simply switches
	}
	const word = el.querySelector('.ow-power-label').lastElementChild;
	if (motion && before && before.text !== text) {
		const old = h('span', { 'aria-hidden': 'true' }, before.text);
		word.before(old);
		const out = fade(old, 1, 0, 'forwards');
		fade(word, 0, 1);
		if (out) out.onfinish = out.oncancel = () => old.remove();
		else old.remove();
	}
	word.textContent = text;
	el.setAttribute('aria-label', name);
	// Disconnecting, a press would do nothing until the router lets go: the button says so and
	// stays in the tab order. While its own press runs, the press keeps it marked (app.js button).
	if (look === 'disconnecting' || el.classList.contains('wait')) el.setAttribute('aria-disabled', 'true');
	else if (!el.hasAttribute('aria-busy')) el.removeAttribute('aria-disabled');
	return { look, since, text };
}
// A redraw gives the focus back to the control drawn under the same key (app.js render).
function focusKeys(group, prefix) {
	for (const b of group.querySelectorAll('button')) b.dataset.focusKey = prefix + ':' + b.textContent;
	return group;
}
// Runs fn on the first frame el is in the page, before that frame is painted. The wait ends when
// a newer render replaces this one, or after about 20 seconds of frames if the render failed.
function onFirstFrame(el, signal, fn) {
	let frames = 1200;
	const frame = () => {
		if (el.isConnected) fn();
		else if (!signal.aborted && --frames > 0) requestAnimationFrame(frame);
	};
	requestAnimationFrame(frame);
}
// What the takeover's repair buttons say they do while they run.
const repairs = { rules: ['重新写入规则', '正在重新写入规则…'], restart: ['重启代理', '正在重启代理…'] };
export async function overview(ui) {
	const intent = ui.status.intent,
		running = ui.status.phase === 'running';
	const [prefs, devices, initialKernel, cat, routes, env] = await Promise.all([
		ui.rpc('network_preferences'),
		ui.rpc('devices').catch(() => ({unavailable:true,items:[]})),
		ui.kernelStatus(),
		ui.catalog(),
		ui.rpc('routes', { limit: 12 }),
		ui.rpc('environment').catch(() => null),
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
	const mending = (ui.status.repair || []).some((action) => repairs[action]);
	const [stateName, stateKind] = mending ? states.state_unavailable : states[ui.status.phase] || [ui.status.phase, 'neutral'];
	const state = h('span', { class: 'ow-badge ow-hero-state', 'data-kind': stateKind }, stateName),
		title = h('h2', { class: 'ow-hero-title' }),
		sub = h('span', { class: 'ow-hero-sub' });
	// Running, the line under the headline names the mode, or on a phone the subscription.
	const subMode = h('span', { class: 'ow-wide-only' }),
		subPlan = h('span', { class: 'ow-phone-only' });
	const deviceCount = devices.unavailable ? '' : devices.items.length + ' 台局域网设备';
	// Off, the word says what a press does first; while a press downloads the kernel it says so.
	let preparing = false;
	const offWord = () =>
		!cat.primary
			? '先添加订阅'
			: kernel.selected
				? '连接'
				: preparing || kernel.bootstrap?.stage === 'running' ? '内核准备中' : '先选择内核';
	let look = powerLook(ui.status),
		shown;
	// What the next button needs to carry on from this one: its look, word and pulse timing, and
	// whether it is still on screen. The button itself is held weakly, so a page switch frees it.
	const remember = () => {
		ui.memory.power = { ...shown, el: new WeakRef(power) };
	};
	// Changes the button where it stands: at once on a press, and back if the router refuses.
	const show = (next) => {
		if (!power.isConnected) return;
		look = next;
		shown = paintPower(power, next, powerWords(next, offWord()), shown, !reducedMotion());
		remember();
	};
	const start = async () => {
		// Disconnecting or preparing the kernel: a press waits (the button is aria-disabled).
		if (look === 'disconnecting' || power.classList.contains('wait')) return;
		if (look !== 'off') {
			// The question is left open on its own: the button stays usable while it asks.
			ui.confirm('断开代理', '断开后全屋设备将直连。', '断开', async () => {
				const before = look;
				show('disconnecting');
				try {
					// An open dialog holds the page's redraws back, so a change saved
					// meanwhile is not in the page: the stop names the revision now current.
					const { saved } = await ui.rpc('status');
					await ui.run('stop', { revision: saved.revision });
				} catch (error) {
					show(before);
					throw error;
				}
			}).then((stopped) => stopped && ui.refresh());
			return;
		}
		if (!cat.primary) {
			ui.go('subscriptions', 'add');
			return;
		}
		// Connecting again: what stopped the last attempt no longer applies, and what stops this
		// one is news.
		hush(powerLine);
		powerLine.setAttribute('role', 'alert');
		if (!kernel.selected) {
			// Connecting needs a kernel: download the newest stable one first.
			preparing = true;
			show('off');
			try {
				kernel = await installLatest(ui, kernelUpdates);
			} catch (error) {
				preparing = false;
				show('off');
				if (error.name === 'AbortError') return;
				throw error;
			}
			preparing = false;
		}
		// Connecting shows at once; the refresh confirms it, a refusal rolls it back.
		show('connecting');
		try {
			await ui.run('start', { revision: intent.revision });
		} catch (error) {
			show('off');
			throw error;
		}
		await ui.refresh();
	};
	const power = ui.button('', start, 'ow-power');
	power.dataset.focusKey = 'power';
	power.append(icon('power', 28, 1.8), h('span', { class: 'ow-power-label' }, h('span')));
	// The poll redraws the page on every phase. The new button shows the right look from the start;
	// on its first frame it eases over from what the button it replaces showed, its pulse in step.
	const replacing = !!ui.memory.power?.el?.deref()?.isConnected;
	shown = paintPower(power, look, powerWords(look, offWord()), ui.memory.power, false);
	onFirstFrame(power, ui.signal, () => {
		worn.delete(power); // its pulse starts now: time it afresh
		shown = paintPower(power, look, powerWords(look, offWord()), ui.memory.power, replacing && !reducedMotion());
		remember();
	});
	// Off, the word follows the kernel as it finishes downloading.
	kernelUpdates.addEventListener('change', () => look === 'off' && !preparing && show('off'), { signal: ui.signal });
	// What runs once the page is on screen.
	const onShown = [];
	ui.afterRender = () => {
		for (const fn of onShown) fn();
	};
	// Under the status line: why the proxy is not running as asked, or what the last start said.
	// Either keeps the proxy from working, so it is announced at once, but only as news. The page
	// redraws at every phase, and after a fault the router's retries clear the problem while they
	// start and set it again when they fail: the same problem back in a new line shows without
	// being read out again, until the proxy runs or stops.
	const problem = ui.status.error ? diagnosticMessage(ui.status.error) : '',
		settled = ui.status.phase === 'running' || ui.status.phase === 'direct';
	const powerLine = ui.feedback(power, null, { assertive: true });
	powerLine.classList.add('ow-power-problem');
	if (problem) {
		if (ui.memory.problem === problem) powerLine.setAttribute('role', 'status');
		// With repairs on offer the problem is the card's headline, and the log sits by the buttons.
		say(powerLine, mending ? problem : [problem, ' ', ui.button('查看日志', () => ui.go('logs'), 'ow-link')], { control: power });
		if (mending) powerLine.classList.add('ow-sr-only');
	}
	onShown.push(() => {
		if (problem) ui.memory.problem = problem;
		else if (settled) delete ui.memory.problem;
	});
	// A broken takeover the router can mend: rewrite the firewall rules, or restart the proxy.
	const repairLine = ui.feedback();
	const repairRow = (ui.status.repair || []).length
		? h('div', { class: 'ow-repair' },
			...(ui.status.repair || []).filter((action) => repairs[action]).map((action, i) => {
				const b = ui.button(repairs[action][0], async () => {
					b.textContent = repairs[action][1];
					try {
						await ui.run('repair', { action });
						await ui.refresh();
					} finally {
						if (b.isConnected) b.textContent = repairs[action][0];
					}
				}, i ? '' : 'ow-primary');
				b.dataset.focusKey = 'repair:' + action;
				return attach(b, repairLine) && b;
			}),
			ui.button('查看日志', () => ui.go('logs'), 'ow-link'))
		: null;
	let history = (ui.memory.traffic ||= []);
	if (!running || ui.memory.run !== ui.status.running_since) {
		history.length = 0;
		ui.memory.run = ui.status.running_since;
	}
	const graph = h('div', { class: 'ow-chart' }),
		total = h('span', { class: 'ow-total-values' }, '—'),
		rate = h('span', { class: 'ow-rate-values' }, '—');
	function traffic(t) {
		if (t?.available) {
			history.push({ ...t, t: Date.now() });
			while (history.length && Date.now() - history[0].t > 60000) history.shift();
		}
		const last = history.at(-1);
		total.replaceChildren(
			h('span', {}, '↓ ' + (last ? bytes(last.down_bytes) : '—')),
			h('span', { class: 'ow-muted' }, '↑ ' + (last ? bytes(last.up_bytes) : '—')),
		);
		rate.replaceChildren(
			h('span', {}, h('i', { class: 'ow-dot ow-down' }), '下行 ' + (last ? bytes(last.down_bytes_per_second) + '/s' : '—')),
			h('span', {}, h('i', { class: 'ow-dot ow-up' }), '上行 ' + (last ? bytes(last.up_bytes_per_second) + '/s' : '—')),
		);
		graph.replaceChildren(chart(history));
	}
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
	const phase = ui.status.phase;
	function timer() {
		subMode.textContent = subPlan.textContent = '';
		if (mending) {
			title.textContent = problem || '代理没有接管流量';
			sub.textContent = ui.status.repair.includes('rules') ? '通常是其他插件或手动执行了防火墙重载' : '重启代理通常可以恢复';
			return;
		}
		if (phase === 'starting' && confirmEnd) {
			const left = Math.ceil((confirmEnd - Date.now()) / 1000);
			sub.textContent = '已接管流量，确认中' + (left > 0 ? ' ' + left + ' 秒' : '');
			title.textContent = headline.starting;
			return;
		}
		if (running && ui.status.running_since) {
			const [words, rest] = uptime(Date.now() - ui.status.running_since);
			title.textContent = words;
			sub.textContent = rest;
			subMode.textContent = ' · ' + (sideRouter ? '旁路由 · ' : '') + (modeName[intent.mode] || '');
			subPlan.textContent = cat.primary ? ' · ' + cat.primary.name : '';
			return;
		}
		if (phase === 'direct' && !cat.primary) {
			title.textContent = '尚未选择订阅';
			sub.textContent = ['全屋流量直连', deviceCount].filter(Boolean).join(' · ');
			return;
		}
		if (phase === 'direct' && intent.enabled && intent.mode === 'direct') {
			title.textContent = '直连模式';
			sub.textContent = '所有设备直连，代理保持待命';
			return;
		}
		title.textContent = headline[phase] || stateName;
		sub.textContent = phase === 'direct' ? (look === 'off' ? '点按电源键连接' : '正在启动代理服务') : phaseDetail[phase] || '';
	}
	const sideRouter = running && ui.status.side_router;
	confirming(ui.status);
	timer();
	ui.poll(timer, 1000);
	traffic(running ? await ui.rpc('traffic').catch(() => null) : null);
	const statusSide = h(
		'div',
		{ class: 'ow-connection' },
		h('div', { class: 'ow-hero-status' }, power, h('div', { class: 'ow-hero-text' }, state, title, h('p', { class: 'ow-hero-line' }, sub, subMode, subPlan))),
		powerLine,
		repairRow,
		repairLine,
		h(
			'div',
			{ class: 'ow-hero-facts' },
			h('div', {}, h('span', {}, '订阅'), h('strong', { class: 'ow-plan-label' }, cat.primary?.name || '尚未选择订阅')),
			h('div', {}, h('span', {}, '局域网'), h('span', {}, devices.unavailable ? '等待局域网接口' : devices.items.length + ' 台设备')),
			sideRouter && h('small', {}, '旁路由模式：设备的网关和 DNS 都需要指向本机'),
		),
		h(
			'div',
			{ class: 'ow-graph-block' },
			h('div', { class: 'ow-total' }, h('span', { class: 'ow-muted' }, '本次流量'), total),
			graph,
			h('div', { class: 'ow-rate' }, h('span', {}, '近 1 分钟'), rate),
		),
	);
	const routeBox = h('div', { class: 'ow-routes' });
	const routeIcon = (outbound) => icon(outbound === '@direct' ? 'direct' : outbound === '@reject' ? 'block' : 'arrow', 16);
	function routeRows(rows) {
		routeBox.replaceChildren(
			...rows.slice(0, 6).map((r) => {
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
	const modes = h(
		'div',
		{ class: 'ow-modes' },
		h('span', { class: 'ow-field-title' }, '代理模式'),
		focusKeys(segment(ui, '代理模式', modeNames, intent.mode, async (mode) => {
			await ui.run('mode', { mode, revision: intent.revision });
			await ui.refresh();
		}, { full: true }), 'mode'),
	);
	const right = h('div', { class: 'ow-route-side' }, modes, ui.feedback(modes));
	if (intent.mode === 'global') {
		const groups = await ui.rpc('groups'),
			sel = groups['@global'];
		const nodes = cat.nodes.filter((n) => n.availability !== 'unsupported');
		const saved = sel?.saved || nodes[0]?.id;
		const grid = h('div', { class: 'ow-routes ow-global-nodes', role: 'group', 'aria-label': '全局节点' });
		const gridLine = ui.feedback(grid);
		for (const n of nodes) {
			const cell = h(
				'button',
				{ type: 'button', class: 'ow-route', 'aria-pressed': String(n.id === saved), 'data-focus-key': 'node:' + n.id },
				icon('arrow', 16),
				h(
					'span',
					{},
					h('strong', {}, n.name),
					h(
						'small',
						{},
						n.id === sel?.applied ? '实际出口' : n.id === saved ? '已选择 · 启动后生效' : n.protocol || '',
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
		right.append(
			cardHead(h('h3', {}, '全局节点'), ui.button('管理代理', () => ui.go('proxy'), 'ow-link')),
			...(nodes.length ? [grid, gridLine] : [empty('当前订阅没有可用节点')]),
		);
	} else if (intent.mode === 'direct') {
		right.append(cardHead(h('h3', {}, '全屋直连'), ui.button('管理代理', () => ui.go('proxy'), 'ow-link')),
			h('p', { class: 'ow-muted ow-direct-note' }, '所有设备直连，规则和节点保持不变；切回智能或全局即恢复代理。'));
	} else
		right.append(
			cardHead(
				h('h3', {}, '代理路线'),
				ui.button('管理代理', () => ui.go('proxy'), 'ow-link'),
				ui.button('连接记录 ›', () => ui.go('connections'), 'ow-link ow-wide-only'),
			),
			routeBox,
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
	const hero = h('section', { class: 'ow-card ow-hero', 'aria-label': '连接状态' },
		h('div', { class: 'ow-hero-body' }, statusSide, right), probes, ui.feedback(probes));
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
	const top = h('div', { class: 'ow-dashboard ow-dashboard-top' }, hero, sourceCard(ui, setup));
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
	const content = h('div', { class: 'ow-stack ow-overview' }, top, grid);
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
		timer();
		if (running) {
			const [t, r] = await Promise.all([ui.rpc('traffic'), ui.rpc('routes', { limit: 12 })]);
			if (ui.signal.aborted) return;
			traffic(t);
			routeRows(r.items || []);
		}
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
