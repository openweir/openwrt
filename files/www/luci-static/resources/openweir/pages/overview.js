import { h, fill, planExpired, icon, bytes, day, segment, modeNames, say, hush, attach, diagnosticMessage, probeMethod } from '../dom.js';
import { places, region, regionOf } from '../regions.js';
import { dragged, worldMap } from '../map.js';
import { installLatest, kernelSummary, kernelVersion, watchKernel } from './versions.js';
import { onboarding } from './sources.js';
import { groupPanel, emptyPanel, router } from './proxy.js';
import { deviceWay, sinceMidnight } from './devices.js';
import { focusKeys } from './settings.js';
import { firewallDetails, conflictRow, storageRow } from './environment.js';
import { t, tc, tn } from '../i18n.js';

const modeName = Object.fromEntries(modeNames.map(([id, name]) => [id, t('{mode}模式', { mode: name })]));
// How long the proxy has run, in its largest unit.
function uptime(ms) {
	const s = Math.max(0, Math.floor(ms / 1000));
	const days = Math.floor(s / 86400), hours = Math.floor(s / 3600), minutes = Math.floor(s / 60);
	return days ? t('已运行 {n} 天', { n: days }) : hours ? t('已运行 {n} 小时', { n: hours }) : minutes ? t('已运行 {n} 分钟', { n: minutes }) : t('刚刚连接');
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
	running: [t('全屋已保护'), 'good', 'good'],
	connecting: [t('连接中…'), 'info', 'info'],
	off: [t('全屋未保护'), 'bad', 'bad'],
	empty: [t('还没有订阅'), 'neutral', 'neutral'],
	kernel: [t('还没有内核'), 'neutral', 'neutral'],
	preparing: [t('正在准备内核'), 'info', 'neutral'],
	releasing: [t('正在断开…'), 'neutral', 'neutral'],
	fail_open: [t('已回退直连'), 'warning', 'neutral'],
	protected: [t('故障保护中'), 'warning', 'neutral'],
	release_failed: [t('正在恢复网络'), 'info', 'neutral'],
	direct: [t('直连模式'), 'neutral', 'neutral'],
	mend: [t('状态待修复'), 'bad', 'bad'],
};
const shields = { good: 'shieldCheck', bad: 'shieldX' };
const bypassNames = { mainland: t('国内网站直连'), overseas: t('海外网站直连') };
// The phone and the wide card lay the map out differently: pixels a degree, and where the place sits.
const mapLayout = (width) => (width <= 650 ? { scale: 9.5, at: [0.425, 0.565] } : { scale: 7.5, at: [0.45, 0.49] });
const dotted = (...parts) => parts.filter(Boolean).flatMap((part, i) => (i ? [' · ', part] : [part]));
// What the takeover's repair buttons say they do while they run.
const repairs = { rules: [t('重新写入'), t('正在重新写入…')], restart: [t('重启代理'), t('正在重启代理…')] };
// The probes of the connectivity card, two a row.
const probeNames = [['core', t('核心')], ['dns', 'DNS'], ['baidu', t('百度')], ['google', 'Google'], ['youtube', 'YouTube'], ['github', 'GitHub']];
// 首页: the policy groups on the left; the map card, which is the switch, and a row of summaries.
export async function overview(ui) {
	const intent = ui.status.intent,
		running = ui.status.phase === 'running';
	const method = probeMethod();
	const today = () => ui.rpc('device_traffic', { today: sinceMidnight() }).catch(() => null);
	const [prefs, devices, firstDay, initialKernel, cat, picks, speeds, live, firstTraffic] = await Promise.all([
		ui.rpc('network_preferences'),
		ui.rpc('devices').catch(() => ({ unavailable: true, items: [] })),
		today(),
		ui.kernelStatus(),
		ui.catalog(),
		ui.rpc('groups').catch(() => ({})),
		ui.rpc('latencies', { method }).catch(() => ({})),
		running ? ui.rpc('live_groups').catch(() => ({ items: [] })) : { items: [] },
		running ? ui.rpc('traffic').catch(() => null) : null,
	]);
	let kernel = initialKernel;
	const kernelUpdates = new EventTarget();
	kernelUpdates.addEventListener('change', (event) => { kernel = event.detail; }, { signal: ui.signal });
	watchKernel(ui, kernel, kernelUpdates);
	const policy = intent.policy || {};
	// What the router said about the groups: the saved and running choices and the latencies, shared
	// by the panel and the map, read again every few seconds. A read that answers after a later one is
	// dropped; one that changes anything redraws both through changed().
	let signature = '', asked = 0, answered = 0;
	const net = {
		picks,
		speeds,
		live: new Map((live.items || []).map((g) => [g.tag, g.selected])),
		changed: null,
		async update() {
			const n = ++asked;
			const [s, t, l] = await Promise.all([
				ui.rpc('groups'),
				ui.rpc('latencies', { method }),
				ui.status.phase === 'running' ? ui.rpc('live_groups').catch(() => ({ items: [] })) : { items: [] },
			]);
			if (ui.signal.aborted || n < answered) return false;
			answered = n;
			const next = JSON.stringify([s, t, l.items]);
			if (next === signature) return false;
			signature = next;
			net.picks = s;
			net.speeds = t;
			net.live = new Map((l.items || []).map((g) => [g.tag, g.selected]));
			net.changed?.();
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
	const entryName = entry === '@global' ? t('全局') : entry ? ui.name(entry) : '';
	function exitNode() {
		const end = entry ? router(cat, net, running)(entry).at(-1) : '';
		return end?.startsWith('node:') ? end : '';
	}
	let nodeId = exitNode();
	const proxiedDevice = (d) => deviceWay(policy, d) !== '@direct';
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
	const mapCard = h('section', { class: 'ow-map-card', 'aria-label': t('连接状态') });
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
	// One repair at a time: while one runs, the other waits.
	const fixes = offered.map((name) => {
		const b = ui.button(repairs[name][0], async () => {
			b.textContent = repairs[name][1];
			const others = fixes.filter((x) => x !== b);
			for (const x of others) x.setAttribute('aria-disabled', 'true');
			try {
				await ui.run('repair', { action: name });
				await ui.refresh();
			} finally {
				if (b.isConnected) b.textContent = repairs[name][0];
				for (const x of others) x.removeAttribute('aria-disabled');
			}
		});
		b.dataset.focusKey = 'repair:' + name;
		attach(b, repairLine);
		return b;
	});
	if (problem || mending) {
		if (ui.memory.problem === problem) powerLine.setAttribute('role', 'status');
		say(powerLine, [h('span', { class: 'ow-banner-text' }, problem || t('代理没有接管流量')), ...fixes], { control: action });
	}
	const logLink = (problem || mending) && ui.button(t('查看日志'), () => ui.go('logs'), 'ow-link');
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
					[...dotted(node?.name || entryName, t('出口 IP {ip}', { ip: ip('proxy') })), words && h('span', { class: 'ow-wide-only' }, ' · ' + words)],
					dotted(modeName[intent.mode], intent.mode === 'smart' ? bypassNames[prefs.region_bypass] : intent.mode === 'global' && t('所有流量走代理'), t('{n} 台设备经过代理', { n: proxied }), sideRouter && t('旁路由')),
					dotted(words, flow?.join(' '), t('在线 {online} / {total}', { online, total: devices.items.length })),
				];
			case 'connecting':
				return [phase === 'starting' && confirmEnd
					? t('已接管流量，确认中 {n} 秒', { n: Math.max(1, Math.ceil((confirmEnd - now) / 1000)) })
					: dotted(t('正在启动代理服务'), node?.name)];
			case 'off':
				return [dotted(t('本机 IP {ip}', { ip: ip('direct') }), t('全屋流量直连'))];
			case 'empty':
				return [dotted(t('全屋流量直连'), !devices.unavailable && t('{n} 台局域网设备', { n: devices.items.length }))];
			case 'kernel':
				return [t('连接前先下载内核')];
			case 'preparing':
				return [t('正在下载内核')];
			case 'releasing':
				return [t('正在释放网络规则')];
			case 'fail_open':
				return [t('代理故障，局域网已恢复直连')];
			case 'protected':
				return [t('代理流量已暂停，等待内核恢复')];
			case 'release_failed':
				return [t('防火墙规则被清掉，正在重新写入')];
			case 'direct':
				return [t('所有设备直连，代理保持待命')];
			default:
				return [mending ? (offered.includes('rules') ? t('恢复失败，代理没有接管流量') : t('代理没有接管流量')) : t('无法读取保存的设置，网络保持直连')];
		}
	}
	function timer() {
		const [first, wide, phone] = lines(Date.now());
		line.replaceChildren(...[first].flat().filter(Boolean));
		note.replaceChildren(...[wide, phone].map((text, i) => text?.length && h('span', { class: i ? 'ow-phone-only' : 'ow-wide-only' }, text)).filter(Boolean));
		if (running)
			stats.replaceChildren(
				h('div', {}, h('dt', {}, t('本次流量')), h('dd', {}, traffic?.available ? '↓ ' + bytes(traffic.down_bytes) + ' · ↑ ' + bytes(traffic.up_bytes) : '—')),
				h('div', {}, h('dt', {}, t('实时')), h('dd', {}, traffic?.available ? '↓ ' + bytes(traffic.down_bytes_per_second) + '/s · ↑ ' + bytes(traffic.up_bytes_per_second) + '/s' : '—')),
			);
	}
	// The button: its word, its look, and whether a press does anything now.
	function paint() {
		const now = state();
		const [name, tone, mark] = looks[now];
		mapCard.dataset.tone = tone;
		title.replaceChildren(icon(shields[tone] || 'shield', 30, 1.8), name);
		const [word, kind, glyph, waiting] = {
			running: [t('断开'), 'danger', 'power'],
			direct: [t('断开'), 'danger', 'power'],
			fail_open: [t('断开'), 'danger', 'power'],
			protected: [t('断开'), 'danger', 'power'],
			connecting: [t('取消'), '', ''],
			releasing: [t('断开中…'), '', '', true],
			release_failed: [t('恢复中…'), '', '', true],
			preparing: [t('准备中…'), '', '', true],
			off: [t('快速连接'), 'primary', 'power'],
			empty: [t('添加订阅'), 'primary', 'plus'],
			kernel: [t('下载内核并连接'), 'primary', 'download'],
			mend: [t('查看日志'), '', ''],
		}[now];
		action.className = 'ow-map-action' + (kind ? ' ow-map-' + kind : '');
		action.replaceChildren(...(glyph ? [icon(glyph, 16)] : []), word);
		action.setAttribute('aria-label', t('{action}，{state}', { action: word, state: name }));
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
				await ui.write((saved) => ui.run('stop', { revision: saved.revision }));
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
			await ui.write((saved) => ui.run('start', { revision: saved.revision }));
		} catch (error) {
			look = 'off';
			paint();
			throw error;
		}
		await ui.refresh();
	}
	// The map is drawn once and moved for the size it has, the place it shows and its tone. A drag
	// moves it; a few seconds after the last one it goes back to the place.
	let markTone = '';
	const world = worldMap();
	const nodeCount = new Map();
	for (const n of cat.nodes) {
		const r = regionOf(n.name);
		if (r?.lon != null) nodeCount.set(r.code, (nodeCount.get(r.code) || 0) + 1);
	}
	const label = (r, ...more) => dotted(r.name, nodeCount.get(r.code) && t('{n} 个节点', { n: nodeCount.get(r.code) }), ...more).join('');
	const shown = () => {
		const exitPlace = region(exit?.country);
		const nodePlace = regionOf(byId.get(nodeId)?.name);
		const place = (look === 'off' || state() === 'empty' || state() === 'kernel' ? exitPlace : nodePlace || exitPlace) || null;
		return place?.lon != null ? place : null;
	};
	const hongKong = { lon: 114.17, lat: 22.32 };
	let pan = null;
	const tip = h('div', { class: 'ow-map-tip', hidden: true });
	function drawMap(tone = markTone) {
		markTone = tone;
		const width = map.clientWidth, height = map.clientHeight;
		if (!width || !height) return;
		const place = shown();
		world.draw({
			width,
			height,
			center: pan || place || hongKong,
			...mapLayout(width),
			mark: place && { ...place, tone, label: label(place, t('当前出口')) },
			places: places.filter((r) => nodeCount.has(r.code) && r.code !== place?.code).map((r) => ({ ...r, label: label(r) })),
			spots: places.filter((r) => !nodeCount.has(r.code) && r.code !== place?.code).map((r) => ({ ...r, label: r.name })),
		});
		if (!tip.hidden) point([...world.querySelectorAll('.ow-map-hit')].find((hit) => hit.dataset.label === tip.textContent));
	}
	const resize = new ResizeObserver(() => drawMap());
	resize.observe(map);
	const still = matchMedia('(prefers-reduced-motion: reduce)');
	let drag = null, idle = 0, flight = 0;
	// The name over the place the pointer rests on; a redraw moves it with the place.
	function point(hit) {
		tip.hidden = !hit;
		if (!hit) return;
		tip.textContent = hit.dataset.label;
		tip.style.left = hit.getAttribute('cx') + 'px';
		tip.style.top = hit.getAttribute('cy') + 'px';
	}
	function settle() {
		clearTimeout(idle);
		idle = setTimeout(() => {
			const from = pan, to = shown() || hongKong;
			if (!from) return;
			if (still.matches) {
				pan = null;
				return drawMap();
			}
			const start = performance.now(), across = ((((to.lon - from.lon + 180) % 360) + 360) % 360) - 180;
			const step = (now) => {
				const k = Math.min(1, (now - start) / 700), e = 1 - (1 - k) ** 3;
				pan = k < 1 ? { lon: from.lon + across * e, lat: from.lat + (to.lat - from.lat) * e } : null;
				drawMap();
				if (k < 1) flight = requestAnimationFrame(step);
			};
			flight = requestAnimationFrame(step);
		}, 5000);
	}
	map.addEventListener('pointerdown', (e) => {
		if (e.button !== 0 || e.target.closest('.ow-map-status, .ow-map-stats, .ow-map-panel')) return;
		e.preventDefault();
		clearTimeout(idle);
		cancelAnimationFrame(flight);
		drag = { id: e.pointerId, x: e.clientX, y: e.clientY, from: pan || shown() || hongKong };
		map.setPointerCapture(e.pointerId);
		map.dataset.dragging = '';
		tip.hidden = true;
	});
	map.addEventListener('pointermove', (e) => {
		if (!drag) return point(e.target.closest('.ow-map-hit'));
		if (drag.id !== e.pointerId) return;
		pan = dragged(drag.from, e.clientX - drag.x, e.clientY - drag.y, mapLayout(map.clientWidth).scale);
		drawMap();
	});
	const drop = (e) => {
		if (drag?.id !== e.pointerId) return;
		drag = null;
		delete map.dataset.dragging;
		settle();
	};
	map.addEventListener('pointerup', drop);
	map.addEventListener('pointercancel', drop);
	map.addEventListener('pointerleave', () => point(null));
	ui.signal.addEventListener('abort', () => {
		resize.disconnect();
		clearTimeout(idle);
		cancelAnimationFrame(flight);
	}, { once: true });
	// Kernel progress changes what an idle card offers.
	kernelUpdates.addEventListener('change', () => look === 'off' && !preparing && paint(), { signal: ui.signal });
	// The whole house's traffic today, proxied and direct, over the mode and the switch. A router
	// that keeps no counts leaves it out.
	const todayRow = h('div', { class: 'ow-map-today' });
	function drawToday(day) {
		todayRow.hidden = !day?.counted;
		if (!day?.counted) return;
		const all = Object.values(day.devices || {});
		const up = all.reduce((n, d) => n + d.up, 0), down = all.reduce((n, d) => n + d.down, 0);
		fill(todayRow, h('strong', {}, t('今日 {amount}', { amount: bytes(up + down) })), h('small', {}, ...dotted('↓ ' + bytes(down), '↑ ' + bytes(up), t('在线 {n} 台', { n: online }))));
	}
	drawToday(firstDay);
	ui.poll(async () => {
		const day = await today();
		if (day && !ui.signal.aborted) drawToday(day);
	}, 10000);
	const modes = focusKeys(segment(ui, t('代理模式'), modeNames, intent.mode, async (mode) => {
		await ui.write((saved) => ui.run('mode', { mode, revision: saved.revision }));
		await ui.refresh();
	}, { full: true }), 'mode');
	const conn = h('div', { class: 'ow-map-panel' }, todayRow, ...(cat.primary ? [modes, ui.feedback(modes)] : []), action);
	map.append(
		world,
		tip,
		h('div', { class: 'ow-map-glow' }),
		h('div', { class: 'ow-map-status' }, title, line, note, powerLine, repairLine, logLink),
		...(running ? [stats] : []),
		conn,
	);
	mapCard.append(map);
	confirming(ui.status);
	traffic = firstTraffic;
	paint();
	ui.poll(timer, 1000);
	onShown.push(() => drawMap());
	// Without a subscription the setup opens once; the map card's 添加订阅 offers it again.
	let setup = null;
	if (!ui.sources.some((s) => !s.revoked)) {
		const [env, conflicts] = await Promise.all([ui.rpc('environment').catch(() => null), ui.rpc('conflicts').catch(() => null)]);
		const [kernelLabel, kernelAction, kernelNote] = kernelSummary(ui, kernel, kernelUpdates, true);
		const checks = { env, kernel, rows: [[t('内核'), [kernelLabel, kernelAction], { note: kernelNote }], conflictRow(conflicts), ...firewallDetails(env, true), storageRow(env)] };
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
		nodeId = exitNode();
		drawMap();
		timer();
	}) : emptyPanel(ui, ui.sources.some((s) => !s.revoked));
	const summaries = h('div', { class: 'ow-summary' }, subscriptionCard(ui, cat), deviceCard(ui, devices, proxiedDevice), checksCard(ui, running), updateCard(ui, kernel));
	const content = h('div', { class: 'ow-home' }, panel, h('div', { class: 'ow-home-main' }, mapCard, summaries));
	ui.watch({
		// The countdown keeps in step while an open dialog holds a redraw back.
		each: (st) => st.phase === ui.status.phase && confirming(st),
		async steady(st) {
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
		},
	});
	if (cat.primary) {
		net.changed = () => {
			panel.redraw();
			nodeId = exitNode();
			drawMap();
			timer();
		};
		ui.poll(() => net.update(), 4500);
	}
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
	const waiting = pending && h('span', { class: 'ow-warn-text' }, t('{name}有变更待确认', { name: pending.name || pending.source }));
	if (!s)
		return summary(ui, t('订阅'), 'subscriptions', h('strong', { class: 'ow-summary-figure' }, t('还没有订阅')),
			h('small', {}, ui.sources.length ? t('在订阅页选一个当前订阅') : t('登录服务商、粘贴订阅链接或导入配置文件')));
	const p = s.usage || s.plan;
	if (planExpired(s))
		return summary(ui, t('订阅 · {name}', { name: s.name || s.source }), 'subscriptions', h('strong', { class: 'ow-summary-figure ow-bad-text' }, t('套餐已到期')),
			h('small', {}, ...dotted(p.expireAt && tc('expired', '{date} 到期', { date: day(p.expireAt) }), t('续费后在订阅页更新'), waiting)));
	const used = p ? (Number(p.upload) || 0) + (Number(p.download) || 0) : 0;
	const share = p?.total > 0 ? Math.min(1, used / p.total) : 0;
	if (!(p?.total > 0))
		return summary(ui, t('订阅 · {name}', { name: s.name || s.source }), 'subscriptions',
			h('strong', { class: 'ow-summary-figure ow-num' }, t('{n} 个节点', { n: s.node_count || cat.nodes.length })),
			h('small', {}, ...dotted(p?.expireAt ? t('到期 {date}', { date: day(p.expireAt) }) : t('长期有效'), waiting)));
	return summary(ui, t('订阅 · {name}', { name: s.name || s.source }), 'subscriptions',
		h('strong', { class: 'ow-summary-figure ow-num' }, bytes(used), h('small', {}, ' / ' + bytes(p.total))),
		h('div', { class: 'ow-meter' + (share >= 0.9 ? ' bad' : share >= 0.8 ? ' warn' : ''), role: 'img', 'aria-label': t('已用 {percent}%', { percent: Math.round(share * 100) }) }, h('i', { style: { width: (share * 100).toFixed(1) + '%' } })),
		h('small', {}, ...dotted(p.expireAt ? t('到期 {date}', { date: day(p.expireAt) }) : t('长期有效'), waiting)));
}
function deviceCard(ui, devices, proxied) {
	if (devices.unavailable)
		return summary(ui, t('设备'), 'devices', h('strong', { class: 'ow-summary-figure' }, '—'), h('small', {}, t('局域网接口尚未就绪')));
	const on = devices.items.filter((d) => d.reachability === 'reachable');
	const through = on.filter(proxied).length;
	return summary(ui, t('设备'), 'devices',
		h('strong', { class: 'ow-summary-figure ow-num' }, ...tn('在线 {n}{total}', { n: on.length, total: h('small', {}, ' / ' + devices.items.length) })),
		h('small', { class: 'ow-num' }, t('代理 {proxy} · 直连 {direct}', { proxy: through, direct: on.length - through })));
}
function checksCard(ui, running) {
	const probes = h('div', { class: 'ow-checks' });
	const head = h('div', { class: 'ow-summary-head' }, h('span', {}, t('连通性')));
	// A check outlives a redraw of the page: the card drawn meanwhile follows it to its end.
	async function follow(job) {
		check.textContent = t('检测中');
		draw(true);
		try {
			await job;
		} finally {
			check.textContent = t('检测');
			draw();
		}
	}
	const check = ui.button(t('检测'), () => follow(ui.memory.checking ||= ui.run('health_check', {})
		.then((res) => { ui.memory.checks = { since: ui.status.running_since, result: res, at: Date.now() }; })
		.finally(() => { ui.memory.checking = null; })), 'ow-sm');
	check.dataset.focusKey = 'checks';
	check.disabled = !running;
	// Why it cannot run shows beside it, as a tooltip is out of reach on a phone.
	if (!running) check.title = t('连接后可以检测');
	head.append(check);
	const reason = !running && h('small', { class: 'ow-disabled-reason ow-phone-only' }, t('连接后可以检测'));
	// The head says how long ago the last check ran, and ages with it.
	const age = () => {
		const minutes = Math.floor((Date.now() - (ui.memory.checks?.at || 0)) / 60000);
		return minutes < 1 ? t('刚刚') : minutes < 60 ? t('{n} 分钟前', { n: minutes }) : minutes < 1440 ? t('{n} 小时前', { n: Math.floor(minutes / 60) }) : '';
	};
	let shown = false;
	const label = (busy) => {
		const when = shown && !busy && age();
		head.firstChild.textContent = when ? t('连通性 · {when}', { when }) : t('连通性');
	};
	ui.poll(() => label(!!ui.memory.checking), 30000);
	function draw(busy = false) {
		const v = ui.memory.checks?.since === ui.status.running_since && running ? ui.memory.checks?.result : null;
		shown = !!v;
		label(busy);
		probes.replaceChildren(...probeNames.map(([k, n]) => {
			const r = v?.[k];
			const state = busy && k !== 'core' ? 'busy' : r ? (r.ok ? 'good' : 'bad') : k === 'core' && running ? 'good' : '';
			return h('span', { class: 'ow-check-item', 'data-probe': k },
				state === 'busy' ? h('span', { class: 'ow-spinner ow-sm', 'aria-hidden': 'true' }) : h('i', { class: 'ow-dot' + (state ? ' ' + state : '') }),
				h('span', {}, n),
				h('em', { class: r && !r.ok && !busy ? 'ow-bad-text' : null }, k === 'core' ? (!running ? t('未运行') : r && !r.ok ? t('无响应') : t('运行中')) : busy ? '…' : r ? (r.ok ? r.delay_ms + ' ms' : t('超时')) : '—'));
		}));
	}
	draw();
	if (ui.memory.checking) follow(ui.memory.checking).catch(() => {});
	const card = h('section', { class: 'ow-summary-card ow-checks-card' }, head, reason, probes);
	return h('div', { class: 'ow-summary-slot' }, card, ui.feedback(card));
}
// On a wide screen: the plugin's and the kernel's versions, and the way to their updates.
function updateCard(ui, kernel) {
	const version = ui.status.version && ui.status.version !== 'dev' ? 'v' + ui.status.version : '—';
	return h('section', { class: 'ow-summary-card ow-summary-extra' },
		h('div', { class: 'ow-summary-head' }, h('span', {}, tc('section', '更新')), h('small', {}, kernel.selected ? t('内核 {version}', { version: kernelVersion(kernel.selected) }) : t('内核 未安装'))),
		h('strong', { class: 'ow-summary-figure ow-num' }, version, h('small', {}, t(' 插件'))),
		h('div', { class: 'ow-summary-foot' }, h('small', {}, t('更新时代理重启，全屋断网约 10 秒')), ui.button(t('检查更新'), () => ui.go('settings'), 'ow-sm')));
}
