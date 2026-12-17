import { h, fill, icon, bytes, segment, modeNames, say, hush, attach, diagnosticMessage, latencyTone, nodeLabel } from '../dom.js';
import { exitPlace, places, region, regionOf } from '../regions.js';
import { clear, dragged, framing, inView, placeTags, projector, worldMap } from '../map.js';
import { installLatest, kernelSummary, watchKernel } from './versions.js';
import { onboarding } from './sources.js';
import { groupPanel, emptyPanel, router } from './proxy.js';
import { focusKeys } from './settings.js';
import { firewallDetails, conflictRow, storageRow } from './environment.js';
import { t } from '../i18n.js';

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
// The phone and the wide card lay the map out differently: pixels a degree, and where the place sits.
const mapLayout = (width) => (width <= 650 ? { scale: 9.5, at: [0.425, 0.565] } : { scale: 7.5, at: [0.45, 0.49] });
const dotted = (...parts) => parts.filter(Boolean).flatMap((part, i) => (i ? [' · ', part] : [part]));
// What the takeover's repair buttons say they do while they run.
const repairs = { rules: [t('重新写入'), t('正在重新写入…')], restart: [t('重启代理'), t('正在重启代理…')] };
// 首页: the policy groups on the left; the map card, which is the switch.
export async function overview(ui) {
	const intent = ui.status.intent,
		running = ui.status.phase === 'running';
	const [devices, initialKernel, cat, picks, speeds, live, firstTraffic, prefs] = await Promise.all([
		ui.rpc('devices').catch(() => ({ unavailable: true, items: [] })),
		ui.kernelStatus(),
		ui.catalog(),
		ui.rpc('groups').catch(() => ({})),
		ui.rpc('latencies').catch(() => ({})),
		running ? ui.rpc('live_groups').catch(() => ({ items: [] })) : { items: [] },
		running ? ui.rpc('traffic').catch(() => null) : null,
		ui.rpc('network_preferences').catch(() => ({})),
	]);
	let kernel = initialKernel;
	const kernelUpdates = new EventTarget();
	kernelUpdates.addEventListener('change', (event) => { kernel = event.detail; }, { signal: ui.signal });
	watchKernel(ui, kernel, kernelUpdates);
	// What the router said about the groups: the saved and running choices and the latencies, shared
	// by the panel and the map, read again every few seconds. A read that answers after a later one is
	// dropped; one that changes anything redraws both through changed().
	let signature = '', asked = 0, answered = 0;
	const net = {
		method: prefs.latency?.method || 'connect',
		sorted: prefs.sort_by_latency !== false,
		picks,
		speeds,
		live: new Map((live.items || []).map((g) => [g.tag, g.selected])),
		changed: null,
		async update() {
			const n = ++asked;
			const [s, t, l] = await Promise.all([
				ui.rpc('groups'),
				ui.rpc('latencies'),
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
	const ip = (via) => (exit?.via === via && exit.ip) || '—';
	function lines(now) {
		const node = byId.get(nodeId);
		const words = running && ui.status.running_since ? uptime(now - ui.status.running_since) : '';
		switch (state()) {
			case 'running': {
				const rates = traffic?.available ? '↓ ' + bytes(traffic.down_bytes_per_second) + '/s ↑ ' + bytes(traffic.up_bytes_per_second) + '/s' : '';
				const said = dotted(words, rates).join('');
				return [dotted(node?.name || entryName, t('出口 IP {ip}', { ip: ip('proxy') })), said, said];
			}
			case 'connecting':
				return [phase === 'starting' && confirmEnd
					? t('已接管流量，确认中 {n} 秒', { n: Math.max(1, Math.ceil((confirmEnd - now) / 1000)) })
					: dotted(t('正在启动代理服务'), node?.name)];
			case 'off':
				return [dotted(t('本机 IP {ip}', { ip: ip('direct') }), exit?.via === 'direct' && (exit.city || region(exit.country)?.name), t('全屋流量直连'))];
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
		note.replaceChildren(...(wide === phone ? [wide] : [wide, phone].map((text, i) => text?.length && h('span', { class: i ? 'ow-phone-only' : 'ow-wide-only' }, text))).filter(Boolean));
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
	// The map is drawn once and moved for the size it has, the places it marks and their tone. While on,
	// it marks every exit in use as the apps do, frames them together and names each beside its place.
	// A drag moves it and a pinch, or ctrl and the wheel, zooms it: a few seconds after a drag it goes
	// back, and a zoom springs back as it is let go.
	let markTone = '';
	const world = worldMap();
	const stocked = new Set(cat.nodes.map((n) => regionOf(n.name, n.id)).filter((r) => r?.lon != null).map((r) => r.code));
	// Where a node's traffic leaves: its region, at the city it was seen leaving from when the router
	// knows it.
	const spotOf = (id) => {
		const r = regionOf(byId.get(id)?.name, id), seen = exitPlace(id);
		return r && seen?.lat != null && seen.lon != null ? { ...r, lat: seen.lat, lon: seen.lon, city: seen.city } : r;
	};
	const shown = () => {
		const ownPlace = region(exit?.country);
		const nodePlace = spotOf(nodeId);
		const place = (look === 'off' || state() === 'empty' || state() === 'kernel' ? ownPlace : nodePlace || ownPlace) || null;
		return place?.lon != null ? place : null;
	};
	const hongKong = { lon: 114.17, lat: 22.32 };
	const still = matchMedia('(prefers-reduced-motion: reduce)');
	const tip = h('div', { class: 'ow-map-tip', hidden: true });
	const tagLayer = h('div', { class: 'ow-map-tags' });
	const sizes = new WeakMap(), fingers = new Map();
	let pan = null, drag = null, idle = 0, flight = 0;
	let pinch = 1, pinching = null, spring = 0, wheelEnd = 0;
	let rest = null, glide = null, glideFrame = 0, drawnScale = 7.5, covered = [], sides = new Map();
	// A region was chosen when the way out follows one or goes through a group of one region's nodes.
	const codes = new Map();
	const codeOf = (id) => {
		if (!codes.has(id)) codes.set(id, regionOf(byId.get(id)?.name, id)?.code);
		return codes.get(id);
	};
	const regional = (id) => {
		const g = byId.get(id);
		if (id.startsWith('region:') || net.picks[id]?.follow) return true;
		if (!g?.members?.length || g.kind === 'selector' || !g.members.every((m) => m.startsWith('node:'))) return false;
		const code = codeOf(g.members[0]);
		return !!code && g.members.every((m) => codeOf(m) === code);
	};
	// The exits in use, as the apps light them: each shown group's in smart mode, the global one's in
	// global mode. Each is a region, the node first used there and whether a group chose it as a region.
	let used = null;
	function exits() {
		if (used?.picks === net.picks && used.live === net.live) return used.list;
		const follow = router(cat, net, running);
		const heads = intent.mode === 'global' ? ['@global']
			: intent.mode === 'smart' ? cat.groups.filter((g) => !g.hidden && !g.id.startsWith('region:')).map((g) => g.id) : [];
		const list = [];
		for (const head of heads) {
			const chain = follow(head), end = chain.at(-1);
			const place = end?.startsWith('node:') ? spotOf(end) : null;
			if (place?.lon == null) continue;
			let out = list.find((x) => x.place.code === place.code);
			if (!out) list.push((out = { place, node: end, viaRegion: false }));
			out.viaRegion ||= chain.some(regional);
		}
		used = { picks: net.picks, live: net.live, list };
		return list;
	}
	// What the map marks: while on, the exits in use with the one shown() picks first; otherwise that place.
	function marked() {
		const place = shown();
		const list = state() === 'running' ? exits() : [];
		const all = [...list.filter((x) => x.place.code === place?.code), ...list.filter((x) => x.place.code !== place?.code)];
		return all.length ? all : place ? [{ place, node: '', viaRegion: false }] : [];
	}
	// An exit's label, as the apps write it: the region when it was chosen as a region, else the node in
	// use there, and that node's latency in its colour.
	function words(out) {
		const node = byId.get(out.node);
		const sample = node ? net.speeds[node.id] : null;
		const ms = sample?.latency?.delay_ms;
		const delay = ms != null ? ms + ' ms' : sample?.error && sample.error !== 'not_applicable' ? t('未响应') : '';
		return { name: out.viaRegion || !node ? out.place.name : nodeLabel(node.name), delay, tone: delay && latencyTone(sample) };
	}
	// The cards over the map, in the map's own pixels.
	function cards() {
		const frame = map.getBoundingClientRect();
		return [...map.querySelectorAll(':scope > :is(.ow-map-status, .ow-map-panel)')].filter((el) => el.offsetWidth).map((el) => {
			const box = el.getBoundingClientRect();
			return { left: box.left - frame.left, top: box.top - frame.top, right: box.right - frame.left, bottom: box.bottom - frame.top };
		});
	}
	// The view at rest: one place where the layout puts it, several framed together in what the cards
	// leave of the map around that point.
	function resting(spots, width, height, lead, scale, at) {
		const key = spots.map((p) => p.code).join();
		if (spots.length < 2) return { key, center: spots[0] || hongKong, zoom: 1 };
		const x = width * at[0], y = height * at[1];
		const top = Math.max(0, ...covered.filter((b) => b.bottom <= y).map((b) => b.bottom));
		const bottom = Math.min(height, ...covered.filter((b) => b.top >= y).map((b) => b.top));
		const size = { width: 2 * Math.min(x - lead, width - x), height: 2 * Math.max(0, Math.min(y - top, bottom - y)) };
		return { key, ...framing(spots, size, { scale }) };
	}
	// Where the view is: at rest, or on its way there from the last one.
	function view() {
		if (!glide) return rest;
		const k = Math.min(1, (performance.now() - glide.start) / 600), e = 1 - (1 - k) ** 3, from = glide.from;
		const across = ((((rest.center.lon - from.center.lon + 180) % 360) + 360) % 360) - 180;
		return {
			center: { lon: from.center.lon + across * e, lat: from.center.lat + (rest.center.lat - from.center.lat) * e },
			zoom: from.zoom + (rest.zoom - from.zoom) * e,
			done: k >= 1,
		};
	}
	const centre = () => pan || (rest ? view().center : hongKong);
	const sizeOf = (el) => {
		if (!sizes.has(el)) {
			el.hidden = false;
			sizes.set(el, { width: el.offsetWidth, height: el.offsetHeight });
		}
		return sizes.get(el);
	};
	// The labels, placed where the map rests (or was dragged to) and moved with their places. While a drag,
	// a zoom or the way back runs they keep their sides and fade where they would leave the free map.
	function drawTags(lit, landed, others, room, placing) {
		const named = state() === 'running' ? lit : [];
		while (tagLayer.children.length < named.length) tagLayer.append(h('div', { class: 'ow-map-tag', hidden: true }));
		const tags = [...tagLayer.children];
		tags.slice(named.length).forEach((el) => (el.hidden = true));
		named.forEach((out, i) => {
			const said = words(out), key = JSON.stringify(said);
			if (tags[i].dataset.words === key) return;
			tags[i].dataset.words = key;
			tags[i].replaceChildren(h('span', {}, said.name), ...(said.delay
				? [h('span', { class: 'ow-map-tag-dot' }, ' · '), h('span', { class: 'ow-latency', 'data-tone': said.tone }, said.delay)]
				: []));
			sizes.delete(tags[i]);
		});
		if (placing) {
			const dots = [...named.map((x) => placing(x.place)), ...others.map(placing)].map(([x, y], i) => ({ x, y, radius: i < named.length ? 7 : 4 }));
			const boxes = placeTags(named.map((_, i) => ({ dot: inView([dots[i].x, dots[i].y], room.right, room.bottom) ? i : -1, ...sizeOf(tags[i]) })), dots, room, covered);
			sides = new Map(named.map((x, i) => [x.place.code, boxes[i] && [boxes[i].left - dots[i].x, boxes[i].top - dots[i].y]]));
		}
		named.forEach((out, i) => {
			const el = tags[i], side = sides.get(out.place.code), at = landed[i];
			el.hidden = !side || !at;
			if (el.hidden) return;
			const size = sizeOf(el), left = at[0] + side[0], top = at[1] + side[1];
			el.style.left = left.toFixed(1) + 'px';
			el.style.top = top.toFixed(1) + 'px';
			el.toggleAttribute('data-out', !clear({ left, top, right: left + size.width, bottom: top + size.height }, room, covered));
		});
	}
	function drawMap(tone = markTone) {
		markTone = tone;
		const width = map.clientWidth, height = map.clientHeight;
		if (!width || !height) return;
		// The place sits in the middle of what the floating rail and panel leave of the map.
		const lead = Math.min(width / 2, parseFloat(getComputedStyle(map).getPropertyValue('--ow-lead')) || 0);
		const layout = mapLayout(width - lead);
		const at = [(lead + (width - lead) * layout.at[0]) / width, layout.at[1]];
		const holding = !!(drag || pinching || pinch !== 1 || flight);
		if (!holding && !glide) covered = cards();
		const lit = marked(), spots = lit.map((x) => x.place);
		const target = resting(spots, width, height, lead, layout.scale, at);
		if (rest && target.key !== rest.key && !still.matches) glide = { from: view(), start: performance.now() };
		rest = target;
		const now = view();
		cancelAnimationFrame(glideFrame);
		if (glide && now.done) glide = null;
		else if (glide) glideFrame = requestAnimationFrame(() => drawMap());
		drawnScale = layout.scale * now.zoom * pinch;
		const litCodes = new Set(spots.map((p) => p.code));
		const others = places.filter((r) => stocked.has(r.code) && !litCodes.has(r.code));
		const landed = world.draw({
			width,
			height,
			center: pan || now.center,
			scale: drawnScale,
			at,
			marks: spots.map((p, i) => ({ ...p, tone, label: i ? p.name : dotted(p.name, t('当前出口')).join('') })),
			places: others.map((r) => ({ ...r, label: r.name })),
			spots: places.filter((r) => !stocked.has(r.code) && !litCodes.has(r.code)).map((r) => ({ ...r, label: r.name })),
		});
		const placing = !holding && projector({ width, height, center: pan || rest.center, at, scale: layout.scale * rest.zoom });
		drawTags(lit, landed, others, { left: lead, top: 0, right: width, bottom: height }, placing);
		if (!tip.hidden) point([...world.querySelectorAll('.ow-map-hit')].find((hit) => hit.dataset.label === tip.textContent));
	}
	const resize = new ResizeObserver(() => drawMap());
	resize.observe(map);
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
			const from = pan, to = rest?.center || hongKong;
			if (!from) return;
			if (still.matches) {
				pan = null;
				return drawMap();
			}
			const start = performance.now(), across = ((((to.lon - from.lon + 180) % 360) + 360) % 360) - 180;
			const step = (now) => {
				const k = Math.min(1, (now - start) / 700), e = 1 - (1 - k) ** 3;
				pan = k < 1 ? { lon: from.lon + across * e, lat: from.lat + (to.lat - from.lat) * e } : null;
				flight = k < 1 ? requestAnimationFrame(step) : 0;
				drawMap();
			};
			flight = requestAnimationFrame(step);
		}, 5000);
	}
	// A zoom holds between 0.6 and 4 times the view at rest while it is held, and springs back to it
	// when let go; a map moved away then goes back as after a drag.
	const held = (value) => Math.min(4, Math.max(0.6, value));
	function holdZoom(by, from = {}) {
		clearTimeout(idle);
		cancelAnimationFrame(spring);
		spring = 0;
		tip.hidden = true;
		pinching = { by, value: pinch, ...from };
	}
	function letGo() {
		pinching = null;
		if (still.matches) {
			pinch = 1;
			drawMap();
			if (pan) settle();
			return;
		}
		let velocity = 0, last = performance.now();
		const step = (now) => {
			const dt = Math.min(0.032, (now - last) / 1000);
			last = now;
			velocity += (-170 * (pinch - 1) - 26 * velocity) * dt;
			pinch += velocity * dt;
			const done = Math.abs(pinch - 1) < 0.002 && Math.abs(velocity) < 0.02;
			if (done) pinch = 1;
			spring = done ? 0 : requestAnimationFrame(step);
			drawMap();
			if (done && pan) settle();
		};
		spring = requestAnimationFrame(step);
	}
	const spread = () => {
		const [a, b] = [...fingers.values()];
		return Math.hypot(a.x - b.x, a.y - b.y) || 1;
	};
	map.addEventListener('pointerdown', (e) => {
		if (e.button !== 0 || e.target.closest('.ow-map-status, .ow-map-panel')) return;
		e.preventDefault();
		clearTimeout(idle);
		cancelAnimationFrame(flight);
		flight = 0;
		if (e.pointerType === 'touch') fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
		map.setPointerCapture(e.pointerId);
		tip.hidden = true;
		if (fingers.size >= 2) {
			drag = null;
			delete map.dataset.dragging;
			holdZoom('touch', { distance: spread() });
			return;
		}
		if (pinching) return;
		drag = { id: e.pointerId, x: e.clientX, y: e.clientY, from: centre() };
		map.dataset.dragging = '';
	});
	map.addEventListener('pointermove', (e) => {
		if (fingers.has(e.pointerId)) fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
		if (pinching?.by === 'touch') {
			if (fingers.size < 2) return;
			pinch = held((pinching.value * spread()) / pinching.distance);
			return drawMap();
		}
		if (!drag) return point(e.target.closest('.ow-map-hit'));
		if (drag.id !== e.pointerId) return;
		pan = dragged(drag.from, e.clientX - drag.x, e.clientY - drag.y, drawnScale);
		drawMap();
	});
	const drop = (e) => {
		fingers.delete(e.pointerId);
		if (pinching?.by === 'touch') {
			if (fingers.size < 2) letGo();
			return;
		}
		if (drag?.id !== e.pointerId) return;
		drag = null;
		delete map.dataset.dragging;
		settle();
	};
	map.addEventListener('pointerup', drop);
	map.addEventListener('pointercancel', drop);
	map.addEventListener('pointerleave', () => point(null));
	// Browsers send a trackpad's pinch as the wheel with ctrl held; the wheel alone scrolls the page.
	map.addEventListener('wheel', (e) => {
		if (!e.ctrlKey) return;
		e.preventDefault();
		if (pinching?.by !== 'wheel') holdZoom('wheel');
		const dy = e.deltaMode === 1 ? e.deltaY * 40 : e.deltaY;
		pinch = held(pinch * Math.exp(-dy / (Math.abs(dy) >= 50 ? 450 : 100)));
		drawMap();
		clearTimeout(wheelEnd);
		wheelEnd = setTimeout(letGo, 200);
	}, { passive: false });
	// Safari sends a trackpad's pinch as gestures; on a touch screen the fingers above handle it.
	map.addEventListener('gesturestart', (e) => {
		e.preventDefault();
		if (!fingers.size) holdZoom('gesture');
	});
	map.addEventListener('gesturechange', (e) => {
		e.preventDefault();
		if (pinching?.by !== 'gesture') return;
		pinch = held(pinching.value * e.scale);
		drawMap();
	});
	map.addEventListener('gestureend', (e) => {
		e.preventDefault();
		if (pinching?.by === 'gesture') letGo();
	});
	ui.signal.addEventListener('abort', () => {
		resize.disconnect();
		clearTimeout(idle);
		clearTimeout(wheelEnd);
		for (const frame of [flight, spring, glideFrame]) cancelAnimationFrame(frame);
	}, { once: true });
	// Kernel progress changes what an idle card offers.
	kernelUpdates.addEventListener('change', () => look === 'off' && !preparing && paint(), { signal: ui.signal });
	const modes = focusKeys(segment(ui, t('代理模式'), modeNames, intent.mode, async (mode) => {
		await ui.write((saved) => ui.run('mode', { mode, revision: saved.revision }));
		await ui.refresh();
	}, { full: true }), 'mode');
	const conn = h('div', { class: 'ow-map-panel' }, ...(cat.primary ? [modes, ui.feedback(modes)] : []), action);
	fill(map,
		world,
		tagLayer,
		tip,
		h('div', { class: 'ow-map-glow' }),
		h('div', { class: 'ow-map-status' }, title, line, note, powerLine, repairLine, logLink),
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
	const content = h('div', { class: 'ow-home' }, panel, h('div', { class: 'ow-home-main' }, mapCard));
	ui.watch({
		// The countdown keeps in step while an open dialog holds a redraw back.
		each: (st) => st.phase === ui.status.phase && confirming(st),
		async steady(st) {
			// The exit is looked up in the background; once known it moves the place on the map.
			const moved = (st.exit?.country || '') !== (exit?.country || '') || (st.exit?.city || '') !== (exit?.city || '');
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
