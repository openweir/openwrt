import { h, icon, bytes, day, segment, modeNames, say, hush, attach, diagnosticMessage, regionBadge, latencyTone, protocolNames, probeMethod } from '../dom.js';
import { region, regionOf } from '../regions.js';
import { worldMap } from '../map.js';
import { installLatest, kernelSummary } from './versions.js';
import { onboarding } from './sources.js';
import { groupPanel, emptyPanel } from './proxy.js';
import { focusKeys } from './settings.js';
import { firewallDetails, conflictRow, storageRow } from './environment.js';

const modeName = Object.fromEntries(modeNames.map(([id, name]) => [id, name + '模式']));
// How long the proxy has run, in its largest unit.
function uptime(ms) {
	const t = Math.max(0, Math.floor(ms / 1000));
	const days = Math.floor(t / 86400), hours = Math.floor(t / 3600), minutes = Math.floor(t / 60);
	return days ? '已运行 ' + days + ' 天' : hours ? '已运行 ' + hours + ' 小时' : minutes ? '已运行 ' + minutes + ' 分钟' : '刚刚连接';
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
// The probes of the connectivity card, two a row.
const probeNames = [['core', '核心'], ['dns', 'DNS'], ['baidu', '百度'], ['google', 'Google'], ['youtube', 'YouTube'], ['github', 'GitHub']];
// 首页: the policy groups on the left; the map card, which is the switch, and a row of summaries.
export async function overview(ui) {
	const intent = ui.status.intent,
		running = ui.status.phase === 'running';
	const method = probeMethod();
	const [prefs, devices, initialKernel, cat, picks, speeds, live] = await Promise.all([
		ui.rpc('network_preferences'),
		ui.rpc('devices').catch(() => ({ unavailable: true, items: [] })),
		ui.kernelStatus(),
		ui.catalog(),
		ui.rpc('groups').catch(() => ({})),
		ui.rpc('latencies', { method }).catch(() => ({})),
		running ? ui.rpc('live_groups').catch(() => ({ items: [] })) : { items: [] },
	]);
	let kernel = initialKernel, nextKernelPoll = 0;
	const kernelUpdates = new EventTarget();
	kernelUpdates.addEventListener('change', (event) => { kernel = event.detail; }, { signal: ui.signal });
	if (!kernel.selected || kernel.bootstrap?.stage === 'running') ui.poll(async () => {
		if ((kernel.selected && kernel.bootstrap?.stage !== 'running') || Date.now() < nextKernelPoll) return;
		const previous = kernel;
		nextKernelPoll = Date.now() + (kernel.bootstrap?.stage === 'running' ? 3500 : 30000);
		const next = await ui.rpc('kernel_read', { action: 'status' });
		if (!ui.signal.aborted && previous === kernel)
			kernelUpdates.dispatchEvent(new CustomEvent('change', { detail: next }));
	}, 3500);
	const policy = intent.policy || {};
	// What the router said about the groups: the saved and running choices and the latencies, shared
	// by the panel and the map, read again every few seconds.
	let signature = '';
	const net = {
		picks,
		speeds,
		live: new Map((live.items || []).map((g) => [g.tag, g.selected])),
		async update() {
			const [s, t, l] = await Promise.all([
				ui.rpc('groups'),
				ui.rpc('latencies', { method }),
				ui.status.phase === 'running' ? ui.rpc('live_groups').catch(() => ({ items: [] })) : { items: [] },
			]);
			if (ui.signal.aborted) return false;
			const next = JSON.stringify([s, t, l.items]);
			if (next === signature) return false;
			signature = next;
			net.picks = s;
			net.speeds = t;
			net.live = new Map((l.items || []).map((g) => [g.tag, g.selected]));
			return true;
		},
	};
	// A broken takeover the router can mend reads 状态待修复, whatever phase it left the proxy in.
	const offered = (ui.status.repair || []).filter((action) => repairs[action]);
	const mending = offered.length > 0;
	const phase = ui.status.phase;
	// The node the house goes out through: the first group's choice, or the global one, followed
	// through the groups it picks to a node.
	const byId = new Map([...cat.nodes, ...cat.groups].map((x) => [x.id, x]));
	const entry = intent.mode === 'global' ? '@global' : intent.mode === 'smart' ? cat.groups.find((g) => !g.hidden)?.id : '';
	const entryName = entry === '@global' ? '全局' : entry ? ui.name(entry) : '';
	function exitNode() {
		let id = entry;
		for (const seen = new Set(); id && !id.startsWith('node:') && !seen.has(id); ) {
			seen.add(id);
			const g = byId.get(id);
			id = (running && (net.live.get(id) || net.picks[id]?.applied)) || net.picks[id]?.saved ||
				(id === '@global' ? cat.nodes[0]?.id : g?.kind === 'selector' ? g.default || g.members[0] : '');
		}
		return id;
	}
	let nodeId = exitNode();
	const own = (d) => policy.devices?.find((r) => r.address.toLowerCase() === d.mac.toLowerCase())?.target;
	const proxiedDevice = (d) => (own(d) ? own(d) !== '@direct' : !policy.default_direct);
	const proxied = devices.items.filter(proxiedDevice).length;
	const reachable = devices.items.filter((d) => d.reachability === 'reachable');
	const online = reachable.length;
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
	const mapCard = h('section', { class: 'ow-map-card', 'aria-label': '连接状态' });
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
		const node = byId.get(nodeId);
		const words = running && ui.status.running_since ? uptime(now - ui.status.running_since) : '';
		const flow = traffic?.available ? ['↓ ' + bytes(traffic.down_bytes), '↑ ' + bytes(traffic.up_bytes)] : null;
		switch (state()) {
			case 'running':
				return [
					[...dotted(node?.name || entryName, '出口 IP ' + ip('proxy')), words && h('span', { class: 'ow-wide-only' }, ' · ' + words)],
					dotted(modeName[intent.mode], intent.mode === 'smart' ? bypassNames[prefs.region_bypass] : intent.mode === 'global' && '所有流量走代理', proxied + ' 台设备经过代理', sideRouter && '旁路由'),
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
				return ['防火墙规则被清掉，正在重新写入'];
			case 'direct':
				return ['所有设备直连，代理保持待命'];
			default:
				return [mending ? (offered.includes('rules') ? '恢复失败，代理没有接管流量' : '代理没有接管流量') : '无法读取保存的设置，网络保持直连'];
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
		if (now === 'empty') return setup ? setup() : ui.go('subscriptions');
		// Connecting and disconnecting act at once: the card's change is the answer.
		if (look === 'connecting' || look === 'on') {
			const before = look;
			look = 'disconnecting';
			paint();
			try {
				// An open dialog holds the page's redraws back, so a change saved meanwhile is not in
				// the page: the stop names the revision now current.
				const { saved } = await ui.rpc('status');
				await ui.run('stop', { revision: saved.revision });
			} catch (error) {
				look = before;
				paint();
				throw error;
			}
			await ui.refresh();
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
		const nodePlace = regionOf(byId.get(nodeId)?.name);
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
	// The node the house goes out through, over the mode and the switch.
	const nodeRow = h('div', { class: 'ow-map-node' });
	function drawNode() {
		nodeId = exitNode();
		const node = byId.get(nodeId);
		const sample = net.speeds[nodeId];
		if (intent.mode === 'direct') {
			nodeRow.replaceChildren(h('div', {}, h('strong', {}, '全屋直连'), h('small', {}, '规则和节点保持不变')));
			return;
		}
		nodeRow.replaceChildren(regionBadge(regionOf(node?.name)),
			h('div', {},
				h('strong', {}, node?.name || entryName || '尚未选择节点'),
				h('small', {}, ...dotted(entryName, protocolNames[node?.protocol] || node?.protocol,
					sample?.latency && h('span', { class: 'ow-latency', 'data-tone': latencyTone(sample) }, sample.latency.delay_ms + ' ms')))));
	}
	drawNode();
	const modes = focusKeys(segment(ui, '代理模式', modeNames, intent.mode, async (mode) => {
		await ui.run('mode', { mode, revision: intent.revision });
		await ui.refresh();
	}, { full: true }), 'mode');
	const conn = h('div', { class: 'ow-map-panel' }, ...(cat.primary ? [nodeRow, modes, ui.feedback(modes)] : []), action);
	map.append(
		h('div', { class: 'ow-map-glow' }),
		h('div', { class: 'ow-map-status' }, title, line, note, powerLine, repairLine, logLink),
		...(running ? [stats] : []),
		conn,
	);
	mapCard.append(map);
	confirming(ui.status);
	if (running) traffic = await ui.rpc('traffic').catch(() => null);
	paint();
	ui.poll(timer, 1000);
	onShown.push(() => drawMap());
	// Without a subscription the setup opens once; the map card's 添加订阅 offers it again.
	let setup = null;
	if (!ui.sources.some((s) => !s.revoked)) {
		const [env, conflicts] = await Promise.all([ui.rpc('environment').catch(() => null), ui.rpc('conflicts').catch(() => null)]);
		const [kernelLabel, kernelAction, kernelNote] = kernelSummary(ui, kernel, kernelUpdates, true);
		const checks = { env, kernel, rows: [['内核', [kernelLabel, kernelAction], { note: kernelNote }], conflictRow(conflicts), ...firewallDetails(env, true), storageRow(env)] };
		setup = () => onboarding(ui, checks);
		const key = 'openweir.setup.seen.' + location.pathname;
		onShown.push(() => {
			if (ui.memory.setupSeen) return;
			try { if (sessionStorage.getItem(key)) return; } catch (_) {}
			setup();
			ui.memory.setupSeen = true;
			try { sessionStorage.setItem(key, '1'); } catch (_) {}
		});
	}
	const panel = cat.primary ? groupPanel(ui, cat, net, () => {
		drawNode();
		drawMap();
		timer();
	}) : emptyPanel(ui, ui.sources.some((s) => !s.revoked));
	const summaries = h('div', { class: 'ow-summary' }, subscriptionCard(ui, cat), deviceCard(ui, devices, proxiedDevice), checksCard(ui, running), updateCard(ui, kernel));
	const content = h('div', { class: 'ow-home' }, panel, h('div', { class: 'ow-home-main' }, mapCard, summaries));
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
			const t = await ui.rpc('traffic');
			if (ui.signal.aborted) return;
			traffic = t;
		}
		timer();
	}, 2500);
	if (cat.primary)
		ui.poll(async () => {
			if (await net.update()) {
				panel.redraw();
				drawNode();
			}
		}, 4500);
	return content;
}
// A summary card: its title, linking on when it has a page, then the figure and a line.
function summary(ui, title, page, ...body) {
	const head = page
		? h('button', { type: 'button', class: 'ow-summary-head', 'data-focus-key': 'summary:' + page }, h('span', {}, title), icon('right', 14, 2))
		: h('div', { class: 'ow-summary-head' }, title);
	if (page) head.addEventListener('click', () => ui.go(page));
	return h('section', { class: 'ow-summary-card' }, head, ...body);
}
function subscriptionCard(ui, cat) {
	const s = cat.primary;
	const pending = ui.sources.find((x) => !x.revoked && x.pending_update?.code === 'confirmation_required');
	const waiting = pending && h('span', { class: 'ow-warn-text' }, (pending.name || pending.source) + '有变更待确认');
	if (!s)
		return summary(ui, '订阅', 'subscriptions', h('strong', { class: 'ow-summary-figure' }, '还没有订阅'),
			h('small', {}, ui.sources.length ? '在订阅页选一个当前订阅' : '登录服务商、粘贴订阅链接或导入配置文件'));
	const p = s.usage || s.plan;
	const used = p ? (Number(p.upload) || 0) + (Number(p.download) || 0) : 0;
	const share = p?.total > 0 ? Math.min(1, used / p.total) : 0;
	if (!(p?.total > 0))
		return summary(ui, '订阅 · ' + (s.name || s.source), 'subscriptions',
			h('strong', { class: 'ow-summary-figure ow-num' }, (s.node_count || cat.nodes.length) + ' 个节点'),
			h('small', {}, ...dotted(p?.expireAt ? '到期 ' + day(p.expireAt) : '长期有效', waiting)));
	return summary(ui, '订阅 · ' + (s.name || s.source), 'subscriptions',
		h('strong', { class: 'ow-summary-figure ow-num' }, bytes(used), h('small', {}, ' / ' + bytes(p.total))),
		h('div', { class: 'ow-meter' + (share >= 0.9 ? ' bad' : share >= 0.8 ? ' warn' : ''), role: 'img', 'aria-label': '已用 ' + Math.round(share * 100) + '%' }, h('i', { style: { width: (share * 100).toFixed(1) + '%' } })),
		h('small', {}, ...dotted(p.expireAt ? '到期 ' + day(p.expireAt) : '长期有效', waiting)));
}
function deviceCard(ui, devices, proxied) {
	if (devices.unavailable)
		return summary(ui, '设备', 'devices', h('strong', { class: 'ow-summary-figure' }, '—'), h('small', {}, '局域网接口尚未就绪'));
	const on = devices.items.filter((d) => d.reachability === 'reachable');
	const through = on.filter(proxied).length;
	return summary(ui, '设备', 'devices',
		h('strong', { class: 'ow-summary-figure ow-num' }, '在线 ' + on.length, h('small', {}, ' / ' + devices.items.length)),
		h('small', { class: 'ow-num' }, '代理 ' + through + ' · 直连 ' + (on.length - through)));
}
function checksCard(ui, running) {
	const probes = h('div', { class: 'ow-checks' });
	const head = h('div', { class: 'ow-summary-head' }, h('span', {}, '连通性'));
	// A check outlives a redraw of the page: the card drawn meanwhile follows it to its end.
	async function follow(job) {
		check.textContent = '检测中';
		draw(true);
		try {
			await job;
		} finally {
			check.textContent = '检测';
			draw();
		}
	}
	const check = ui.button('检测', () => follow(ui.memory.checking ||= ui.run('health_check', {})
		.then((res) => { ui.memory.checks = { since: ui.status.running_since, result: res }; })
		.finally(() => { ui.memory.checking = null; })), 'ow-sm');
	check.dataset.focusKey = 'checks';
	check.disabled = !running;
	if (!running) check.title = '连接后可以检测';
	head.append(check);
	function draw(busy = false) {
		const v = ui.memory.checks?.since === ui.status.running_since && running ? ui.memory.checks?.result : null;
		head.firstChild.textContent = v && !busy ? '连通性 · 刚刚' : '连通性';
		probes.replaceChildren(...probeNames.map(([k, n]) => {
			const r = v?.[k];
			const state = busy && k !== 'core' ? 'busy' : r ? (r.ok ? 'good' : 'bad') : k === 'core' && running ? 'good' : '';
			return h('span', { class: 'ow-check-item', 'data-probe': k },
				state === 'busy' ? h('span', { class: 'ow-spinner', 'aria-hidden': 'true' }) : h('i', { class: 'ow-dot' + (state ? ' ' + state : '') }),
				n,
				h('em', { class: r && !r.ok && !busy ? 'ow-bad-text' : null }, busy && k !== 'core' ? '…' : r ? (r.ok ? r.delay_ms + ' ms' : '超时') : k === 'core' ? (running ? '运行中' : '未运行') : '—'));
		}));
	}
	draw();
	if (ui.memory.checking) follow(ui.memory.checking).catch(() => {});
	const card = h('section', { class: 'ow-summary-card ow-checks-card' }, head, probes);
	return h('div', { class: 'ow-summary-slot' }, card, ui.feedback(card));
}
// On a wide screen: the plugin's and the kernel's versions, and the way to their updates.
function updateCard(ui, kernel) {
	const version = ui.status.version && ui.status.version !== 'dev' ? 'v' + ui.status.version : '—';
	return h('section', { class: 'ow-summary-card ow-summary-extra' },
		h('div', { class: 'ow-summary-head' }, h('span', {}, '更新'), h('small', {}, '内核 ' + (kernel.selected || '未安装'))),
		h('strong', { class: 'ow-summary-figure ow-num' }, version, h('small', {}, ' 插件')),
		h('div', { class: 'ow-summary-foot' }, h('small', {}, '更新时代理重启，全屋断网约 10 秒'), ui.button('检查更新', () => ui.go('settings'), 'ow-sm')));
}
