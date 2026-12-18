import { t, tc } from './i18n.js';
import { flagSources, OTHER } from './regions.js';
// What h and fill draw: lists flattened, with null, undefined, false and '' left out.
const drawn = (children) => children.flat(Infinity).filter((c) => c != null && c !== false && c !== '');
export function h(tag, attributes = {}, ...children) {
	const el = document.createElement(tag);
	for (const [key, value] of Object.entries(attributes || {})) {
		if (value == null || value === false) continue;
		if (key.startsWith('on') && typeof value === 'function')
			el.addEventListener(key.slice(2).toLowerCase(), value);
		else if (key === 'class' || key === 'className') el.className = value;
		else if (key === 'style' && typeof value === 'object') Object.assign(el.style, value);
		else el.setAttribute(key, value === true ? '' : String(value));
	}
	el.append(...drawn(children));
	return el;
}
// replaceChildren with what h would draw.
export function fill(el, ...children) {
	el.replaceChildren(...drawn(children));
	return el;
}
const svgNS = 'http://www.w3.org/2000/svg';
// Stroke icons on a 24 grid.
const icons = {
	power: 'M12 3v8 M6.3 6.3a8 8 0 1 0 11.4 0',
	plus: 'M12 5v14 M5 12h14',
	refresh: 'M3 12a9 9 0 0 1 15-6.7L21 8 M21 3v5h-5 M21 12a9 9 0 0 1-15 6.7L3 16 M3 21v-5h5',
	download: 'M12 4v11 M7 10l5 5 5-5 M5 20h14',
	upload: 'M12 20V9 M7 14l5-5 5 5 M5 4h14',
	search: 'M11 4a7 7 0 1 0 0 14a7 7 0 1 0 0-14 M20 20l-4-4',
	check: 'M5 12l5 5 9-10',
	chevron: 'M6 9l6 6 6-6',
	right: 'M9 6l6 6-6 6',
	x: 'M6 6l12 12 M18 6L6 18',
	info: 'M12 3.5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17z M12 11v5 M12 8h.01',
	alert: 'M12 4l9 16H3z M12 10v4 M12 17h.01',
	error: 'M12 3.5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17z M9 9l6 6 M15 9l-6 6',
	arrow: 'M4 12h14 M13 6l6 6-6 6',
	direct: 'M7 17L17 7 M9 7h8v8',
	block: 'M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18 M5.6 5.6l12.8 12.8',
	bolt: 'M13 3L5 14h6l-1 7 8-11h-6l1-7z',
	gauge: 'M5.6 18.4a9 9 0 1 1 12.8 0 M12 13l3.5-3.5 M12 13h.01',
	up: 'M12 19V5 M6 11l6-6 6 6',
	down: 'M12 5v14 M6 13l6 6 6-6',
	grip: 'M9 6h.01 M15 6h.01 M9 12h.01 M15 12h.01 M9 18h.01 M15 18h.01',
	lock: 'M6 11h12v9H6z M8.5 11V8a3.5 3.5 0 0 1 7 0v3',
	routes: 'M6 3v8a4 4 0 0 0 4 4h8 M15 12l3 3-3 3 M6 21a2 2 0 1 0 0-4a2 2 0 1 0 0 4',
	user: 'M12 12a4 4 0 1 0 0-8a4 4 0 1 0 0 8 M4 21a8 8 0 0 1 16 0',
	link: 'M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1 M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1',
	file: 'M14 3H6v18h12V7z M14 3v4h4',
	fileX: 'M6 3h8l4 4v14H6z M14 3v4h4 M10 12l4 4 M14 12l-4 4',
	box: 'M3 7l9-4 9 4v10l-9 4-9-4z M3 7l9 4 9-4 M12 11v10',
	server: 'M4 4h16v6H4z M4 14h16v6H4z M8 7h.01 M8 17h.01',
	inbox: 'M3 13l3-8h12l3 8v6H3z M3 13h5l1 3h6l1-3h5',
	filter: 'M4 5h16 M7 12h10 M10 19h4',
	eye: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z',
	home: 'M4 11l8-7 8 7v9H4z M10 20v-6h4v6',
	globe: 'M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18 M3 12h18 M12 3c2.5 2.7 3.8 5.7 3.8 9s-1.3 6.3-3.8 9 M12 3c-2.5 2.7-3.8 5.7-3.8 9s1.3 6.3 3.8 9',
	branch: 'M6 3v12 M18 9a3 3 0 1 0 0-6a3 3 0 1 0 0 6 M6 21a3 3 0 1 0 0-6a3 3 0 1 0 0 6 M18 9a9 9 0 0 1-9 9',
	pulse: 'M3 12h4l3-8 4 16 3-8h4',
	shield: 'M12 3l8 3v6c0 4.5-3.4 8.3-8 9-4.6-.7-8-4.5-8-9V6z',
	shieldCheck: 'M12 3l8 3v6c0 4.5-3.4 8.3-8 9-4.6-.7-8-4.5-8-9V6z M8.5 12l2.5 2.5 4.5-5',
	shieldX: 'M12 3l8 3v6c0 4.5-3.4 8.3-8 9-4.6-.7-8-4.5-8-9V6z M9.5 9.5l5 5 M14.5 9.5l-5 5',
	monitor: 'M3 5h18v11H3z M8 20h8 M12 16v4',
	gear: 'M12 9a3 3 0 1 0 0 6a3 3 0 1 0 0-6 M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z',
	more: 'M5 12h.01 M12 12h.01 M19 12h.01',
	sort: 'M7 4v16 M3 8l4-4 4 4 M17 20V4 M13 16l4 4 4-4',
	back: 'M15 6l-6 6 6 6',
	copy: 'M9 9h11v11H9z M5 15H4V4h11v1',
	pause: 'M9 5v14 M15 5v14',
	play: 'M7 4.5l12 7.5-12 7.5z',
	external: 'M14 4h6v6 M20 4l-9 9 M18 14v6H4V6h6',
	pencil: 'M4 20h4L19 9l-4-4L4 16z M13 7l4 4',
	layers: 'M12 3l9 5-9 5-9-5z M3 13l9 5 9-5',
	pin: 'M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11z M12 12.5a2.5 2.5 0 1 0 0-5a2.5 2.5 0 0 0 0 5z',
	briefcase: 'M4 8h16v11H4z M9 8V5.5h6V8 M4 13h16',
	plane: 'M21 3L3 10.5l7 2.5 2.5 7z M10 13l11-10',
	game: 'M7.5 8.5h9a4.5 4.5 0 0 1 4.4 5.4l-.4 1.9a2.6 2.6 0 0 1-4.5 1.2L14 15h-4l-2 2a2.6 2.6 0 0 1-4.5-1.2l-.4-1.9a4.5 4.5 0 0 1 4.4-5.4z M8 11v3 M6.5 12.5h3 M15.5 12h.01 M17.5 13.5h.01',
	film: 'M4 5h16v14H4z M10 9l5 3-5 3z',
	book: 'M5 5.5A2.5 2.5 0 0 1 7.5 3H19v15H7.5A2.5 2.5 0 0 0 5 20.5z M5 20.5A2.5 2.5 0 0 0 7.5 23H19v-5',
	list: 'M9 6h11 M9 12h11 M9 18h11 M4.5 6h.01 M4.5 12h.01 M4.5 18h.01',
};
export function icon(name, size = 16, stroke = 1.8) {
	const svg = document.createElementNS(svgNS, 'svg');
	for (const [k, v] of Object.entries({ viewBox: '0 0 24 24', width: size, height: size, fill: 'none', stroke: 'currentColor',
		'stroke-width': stroke, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true', class: 'ow-icon' }))
		svg.setAttribute(k, v);
	const path = document.createElementNS(svgNS, 'path');
	path.setAttribute('d', icons[name] || '');
	svg.append(path);
	return svg;
}
// The OpenWeir mark (assets/openweir.svg), in the text colour.
export function logo(size = 26) {
	const svg = document.createElementNS(svgNS, 'svg');
	for (const [k, v] of Object.entries({ viewBox: '0 0 100 100', width: size, height: size, fill: 'currentColor', 'aria-hidden': 'true', class: 'ow-icon' }))
		svg.setAttribute(k, v);
	const path = document.createElementNS(svgNS, 'path');
	path.setAttribute('d', 'M15.56 54.92L15.56 34.01Q15.56 32.042 17.036 30.566L30.566 17.036Q32.042 15.56 34.01 15.56L65.99 15.56Q67.958 15.56 69.434 17.036L83.456 31.058Q85.178 32.78 82.718 32.78L62.054 32.78Q59.348 32.78 57.134 34.871L39.176 52.829Q37.085 54.92 34.256 54.92ZM84.44 45.08L84.44 65.99Q84.44 67.958 82.964 69.434L69.434 82.964Q67.958 84.44 65.99 84.44L34.01 84.44Q32.042 84.44 30.566 82.964L16.544 68.942Q14.822 67.22 17.282 67.22L37.946 67.22Q40.652 67.22 42.866 65.129L60.824 47.171Q62.915 45.08 65.744 45.08Z');
	svg.append(path);
	return svg;
}
// A provider's mark: its logo, without a frame or background, or the first character of its name on
// a square while there is none or it cannot load.
export function providerMark(p, size) {
	const fallback = Array.from(p?.name || t('服'))[0];
	const mark = h('span', { class: 'ow-avatar ow-provider-logo', 'aria-hidden': 'true', style: { width: size + 'px', height: size + 'px', fontSize: Math.max(11, Math.round(size * 0.44)) + 'px' } }, fallback);
	if (p?.logo && /^https:\/\//.test(p.logo)) {
		const img = h('img', { src: p.logo, alt: '', referrerpolicy: 'no-referrer' });
		img.addEventListener('error', () => img.replaceWith(fallback), { once: true });
		mark.replaceChildren(img);
	}
	return mark;
}
// The logo an OpenWeir provider's site publishes, where its account was signed in.
export function siteLogo(origin) {
	try {
		const url = new URL(origin);
		return url.protocol === 'https:' ? url.origin + '/api/v1/app/logos/site/logo' : '';
	} catch {
		return '';
	}
}
// A provider's plan that has run out: the router says so, or its end has passed.
export function planExpired(s) {
	const p = s?.usage || s?.plan;
	if (!p) return false;
	if (p.status === 'expired') return true;
	const end = p.expireAt ? new Date(p.expireAt).getTime() : 0;
	return end > 0 && end < Date.now();
}
// A status badge: success, warning, error and neutral carry a status dot; info and the default are filled.
export const badge = (text, kind) => h('span', { class: 'ow-badge', 'data-kind': kind || null }, text);
export const tag = (text, blue = false) => h('span', { class: 'ow-tag' + (blue ? ' ow-tag-blue' : '') }, text);
// The code of the region a node is in, as a small block before its name.
export const regionBadge = (place) => place && h('span', { class: 'ow-region', title: place.name }, place.code);
// A region's round flag, from circle-flags on the hosts the router names (regions.js), the next
// host when one fails and from then on the one that served; its two letters show until it loads,
// or if no host can.
let flagLead = 0;
export function regionFlag(place) {
	if (!place) return null;
	if (place.code === OTHER) return icon('globe', 17, 1.7);
	const mark = h('span', { class: 'ow-flag', title: place.name, 'aria-hidden': 'true' }, h('span', {}, place.code));
	const hosts = flagSources();
	const order = hosts.map((_, i) => (flagLead + i) % hosts.length);
	if (!order.length) return mark;
	const img = h('img', { alt: '', decoding: 'async', width: 18, height: 18 });
	let tried = 0;
	const next = () => (img.src = hosts[order[tried]] + place.code.toLowerCase() + '.svg');
	img.addEventListener('load', () => {
		flagLead = order[tried];
		mark.classList.add('is-loaded');
	}, { once: true });
	img.addEventListener('error', () => (++tried < order.length ? next() : img.remove()));
	next();
	mark.append(img);
	return mark;
}
// A latency under 100 ms reads green, up to 300 ms orange, slower or no answer red.
export const latencyTone = (sample) => {
	const ms = sample?.latency?.delay_ms;
	return ms != null ? (ms < 100 ? 'good' : ms <= 300 ? 'slow' : 'bad') : sample?.error ? 'bad' : '';
};
export const protocolNames = {
	vless: 'VLESS',
	vmess: 'VMess',
	trojan: 'Trojan',
	snell: 'Snell',
	anytls: 'AnyTLS',
	hysteria2: 'Hysteria2',
	tuic: 'TUIC',
	shadowsocks: 'Shadowsocks',
	shadowsocksr: 'ShadowsocksR',
	socks: 'SOCKS5',
	socks5: 'SOCKS5',
	http: 'HTTP',
	https: 'HTTPS',
	naive: 'Naive',
	mieru: 'Mieru',
	nowhere: 'Nowhere',
};
// A setting: its title with a note under it on the left, the control on the right.
export const kv = (title, note, ...controls) =>
	h('div', { class: 'ow-kv' }, h('span', { class: 'ow-label' }, h('span', {}, title), note == null ? null : typeof note === 'string' ? h('small', {}, note) : note), ...controls);
// An empty state: an icon, what is going on, and at most one main action.
export const emptyState = ({ icon: name = 'box', title, text, action, flat = false }) =>
	h('div', { class: 'ow-empty-state' + (flat ? ' ow-flat' : '') }, icon(name, 32, 1.5),
		h('div', {}, h('strong', {}, title), text && h('p', {}, text)), action);
export function field(label, input, hint) {
	return h(
		input.matches('input,select,textarea') ? 'label' : 'div',
		{ class: 'ow-field' },
		h('span', {}, label),
		input,
		hint && h('small', {}, hint),
	);
}
export function select(label, options, value, change) {
	const el = h(
		'select',
		{ 'aria-label': label },
		options.map(([id, text]) => h('option', { value: id }, text)),
	);
	el.value = value ?? '';
	if (change) el.addEventListener('change', () => change(el.value));
	return el;
}
// Two or three peer options: a segmented control. size 'sm' is the compact one; full spreads
// the options over the width. The option already chosen asks nothing; another shows as chosen at
// once, and goes back if its change fails or returns false.
export function segment(ui, label, options, value, change, { size = '', full = false } = {}) {
	const group = h('div', { class: 'ow-segment' + (size ? ' ow-' + size : '') + (full ? ' ow-full' : ''), role: 'group', 'aria-label': label });
	const mark = (chosen) => {
		for (const other of group.children) other.setAttribute('aria-pressed', String(other === chosen));
	};
	for (const [id, text] of options) {
		const b = ui.button(text, async () => {
			if (b.getAttribute('aria-pressed') === 'true') return;
			const before = [...group.children].find((other) => other.getAttribute('aria-pressed') === 'true');
			mark(b);
			try {
				if ((await change(id)) === false) mark(before);
			} catch (e) {
				mark(before);
				throw e;
			}
		});
		b.setAttribute('aria-pressed', String(id === value));
		group.append(b);
	}
	return group;
}
// Inline feedback: a line under the row or card whose controls it reports on. A ui.button inside
// that scope writes its error there rather than in the alert at the top of the page, and its next
// press clears the line. The line stays in the accessibility tree while empty, so what is written
// into it is announced: politely, or at once (role alert) for a line about blocking errors, which
// the page clears itself when it retries.
const scopes = new WeakMap();
let lines = 0;
export function feedback(scope, assertive = false) {
	const line = h('p', { class: 'ow-feedback', id: 'ow-feedback-' + ++lines, role: assertive ? 'alert' : 'status' });
	return scope ? attach(scope, line) : line;
}
// A redrawn row keeps its line: the new row reports to the same one.
export function attach(scope, line) {
	scopes.set(scope, line);
	return line;
}
export function feedbackFor(el) {
	for (let node = el; node; node = node.parentElement) if (scopes.has(node)) return scopes.get(node);
	return null;
}
// Text, or text and nodes such as a link; the tone is 'error' or 'done'. The control that
// acted is described by the line.
export function say(line, content, { tone = 'error', control } = {}) {
	line.replaceChildren(...[content].flat());
	line.dataset.tone = tone;
	if (!control) return;
	const ids = (control.getAttribute('aria-describedby') || '').split(/\s+/).filter(Boolean);
	if (!ids.includes(line.id)) control.setAttribute('aria-describedby', [...ids, line.id].join(' '));
}
export function hush(line) {
	if (!line?.firstChild) return;
	line.replaceChildren();
	delete line.dataset.tone;
}
export function bytes(n) {
	if (n == null || !Number.isFinite(n)) return '—';
	const units = ['B', 'KB', 'MB', 'GB', 'TB'];
	let i = 0;
	while (n >= 1024 && i < units.length - 1) {
		n /= 1024;
		i++;
	}
	return n.toLocaleString(undefined, { maximumFractionDigits: i ? 1 : 0 }) + ' ' + units[i];
}
export function clock(t) {
	if (!t) return '—';
	const d = new Date(t < 1e11 ? t * 1000 : t);
	return Number.isNaN(d.getTime()) ? '—' : d.toLocaleTimeString([], { hour12: false });
}
export function download(name, value) {
	const url = URL.createObjectURL(new Blob([value], { type: 'application/json;charset=utf-8' }));
	const link = h('a', { href: url, download: name });
	link.click();
	setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export const modeNames = [
	['smart', t('智能')],
	['global', t('全局')],
	['direct', t('直连')],
];
export const knownNames = {
	'@global': t('全局'),
	'@direct': t('直连'),
	'@reject': t('拦截'),
	'@default': t('默认代理'),
};
// The plugin's mainland lists, by the names the core loads them under and its connections
// report. A subscription's GEOSITE,CN and GEOIP,CN rules name them by tag, and so do lookups
// in them; a local profile routes both direct.
export const mainlandSets = {
	'openweir-dns-cn': { label: t('大陆域名'), tag: '@openweir-geosite-cn' },
	'openweir-ip-cn': { label: t('大陆 IP'), tag: '@openweir-geoip-cn' },
};
const mainlandTags = new Map(Object.entries(mainlandSets).map(([name, set]) => [set.tag, name]));
export const isMainland = (name) => Object.hasOwn(mainlandSets, name);
// A rule set's name in the core: a mainland tag reads as its list's.
export const mainlandName = (tag) => mainlandTags.get(tag) || tag;
// The router's other sets its rules match connections by (router config.go): the mainland names
// the proxy must carry, such as Google Play's. They are no mainland list and have no card.
const routerSets = { 'openweir-cn-proxied': t('需代理的大陆域名') };
// A rule set as the pages show it.
export function setLabel(name) {
	const core = mainlandName(name);
	if (isMainland(core)) return mainlandSets[core].label;
	return Object.hasOwn(routerSets, core) ? routerSets[core] : name;
}
// The rule sets a rule's text names (RULE-SET,name), as the pages show them.
// A node or group name as shown: flags and other emoji are left out, as the flag is drawn beside it.
const pictograph = (code) => (code >= 0x1f000 && code <= 0x1faff) || (code >= 0x2600 && code <= 0x27bf) || (code >= 0x2300 && code <= 0x23ff)
	|| (code >= 0x2b00 && code <= 0x2bff) || (code >= 0xe0020 && code <= 0xe007f) || code === 0xfe0e || code === 0xfe0f || code === 0x200d || code === 0x20e3;
export function nodeLabel(name = '') {
	const text = [...name].filter((c) => !pictograph(c.codePointAt(0))).join('').split(/\s+/).filter(Boolean).join(' ');
	return text || name;
}
export const setRefs = (text) => text.replace(/(RULE-SET,)([^,()]+)/gi, (_, kind, name) => kind + setLabel(name));
export const resultName = { routed: t('已分流'), failed: t('失败') };
export async function pages(ui, source, action) {
	if (!source) return [];
	const read = (offset) => {
		if (ui.signal?.aborted) throw new DOMException(t('页面已切换'), 'AbortError');
		return ui.rpc('subscription_read', { action, args: { source, offset, limit: 256 } }).then((r) => r.data);
	};
	// The first page says how many there are; the rest come two at a time, as each read starts a
	// process on the router that parses the subscription.
	const first = await read(0);
	if (first.items.length < 256 || first.items.length >= first.total) return first.items;
	const offsets = [];
	for (let offset = 256; offset < first.total; offset += 256) offsets.push(offset);
	const rest = new Array(offsets.length);
	let next = 0;
	const worker = async () => {
		while (next < offsets.length) {
			const at = next++;
			rest[at] = await read(offsets[at]);
		}
	};
	await Promise.all([worker(), worker()]);
	return [first, ...rest].flatMap((d) => d.items);
}

const diagnosticText = {
    // Failed subscription updates, read alike on the subscriptions and log pages.
    subscription_empty: t('订阅内容为空'),
    subscription_web_page: t('服务商返回的是网页（错误、登录或验证页面），不是订阅。请检查订阅链接，或稍后重试'),
    subscription_message: t('服务商返回了一条提示而不是订阅，例如链接过期或流量用尽。请到服务商处查看'),
    unsupported_format: t('无法识别的订阅格式'),
    no_usable_nodes: t('订阅中没有可用的节点'),
    subscription_tls_untrusted: t('路由器不信任此订阅服务的 HTTPS 证书，请检查固件的 CA 证书和服务商的证书链'),
    subscription_link_unavailable: t('服务商未提供可用的套餐订阅链接，或链接的下载地址拒绝了请求，请联系服务商'),
    subscription_link_unreachable: t('套餐订阅链接暂时无法下载（连接中断、超时或服务器繁忙），请稍后重试'),
    invalid_plan_detail: t('服务商返回的套餐详情不完整或与当前套餐不匹配'),
    starting: t('正在启动代理'),
    releasing: t('正在清理接管规则'),
    fail_open: t('局域网已回退直连'),
    protected: t('故障保护已生效'),
    release_failed: t('网络恢复未完成'),
    running: t('代理已启动'),
    mode: t('切换代理模式'),
    start: t('请求启动代理'),
    stop: t('手动停止代理'),
    source: t('切换订阅'),
    policy: t('修改代理策略'),
    save_rules: t('保存分流规则'),
    pool: t('修改一起用的订阅'),
    uninstall: t('准备卸载'),
    node_failover_requested: t('当前节点不可用，已请求切换节点'),
    firewall_rules_restored: t('防火墙重启或其他程序清除了代理规则，已自动恢复'),
    conflict_services_stopped: t('已停用冲突的代理插件'),
    connections_not_reset: t('未能断开旧连接，已打开的页面可能仍走原线路，刷新或重开即可'),
    kernel_bootstrap_marker_invalid: t('首次内核准备标记无效，已忽略'),
    kernel_bootstrap_queue_failed: t('首次内核准备未能加入任务队列'),
    rule_provider_cleanup_failed: t('清理未使用的规则集失败'),
    auto_update_settle_failed: t('未能沿用原来的订阅自动更新设置，请到设置里确认'),
    // Why an update a refresh downloaded was not applied (task stage held).
    confirmation_required: t('订阅有变更待确认，请到订阅页查看并确认'),
    update_blocked: t('订阅的新版本无法使用，已保留上次配置，可到订阅页查看原因'),
    initial_subscription_select_failed: t('无法选择初始订阅'),
    superseded: t('已被更新的任务取代'),
    task_journal_write_failed: t('任务记录写入失败'),
    china_lists_update_failed: t('大陆域名与 IP 列表多次更新失败，继续使用现有列表'),
    network_unreachable: t('内核发起连接时，系统报告网络不可达'),
    connection_refused: t('目标端拒绝了连接'),
    dns_name_not_found: t('DNS 查询未找到域名'),
    tls_certificate_error: t('TLS 证书校验失败'),
    io_timeout: t('连接读写超时'),
    deadline_exceeded: t('操作超过时限'),
    core_diagnostic: t('内核报告了一条其他消息（原文可能含地址或域名，未记录）'),
    connection_reset: t('连接被对端重置'),
    connection_closed: t('连接被对端提前关闭'),
    geodata_unavailable: t('GeoIP / GeoSite 数据读取或下载失败'),
    rule_provider_issue: t('规则集加载或更新失败'),
    node_provider_issue: t('节点提供方加载或更新失败'),
    sniffer_issue: t('域名嗅探出错'),
    core_tun_issue: t('TUN 设备或路由设置出错'),
    dial_failed: t('内核连接目标失败'),
    dns_query_failed: t('DNS 查询失败'),
    listen_address_in_use: t('内核监听地址已被占用'),
    core_listener_failed: t('内核无法在配置的地址上监听'),
    disk_full: t('可写存储空间已满'),
    permission_denied: t('内核报告权限不足，展开查看被拒绝的操作'),
    core_tproxy_socket_permission: t('内核没有权限设置透明代理套接字'),
    core_tproxy_udp_reply_permission: t('内核没有权限绑定低端口发送 UDP 回包，QUIC 等流量会丢包'),
    core_icmp_socket_permission: t('内核没有权限使用 ICMP 套接字'),
    core_listener_permission: t('内核没有权限绑定监听端口'),
    core_route_mark_permission: t('内核没有权限设置套接字路由标记'),
    core_thread_creation_failed: t('内核无法创建工作线程'),
    core_out_of_memory: t('路由器内存不足，内核无法再分配内存，可能已退出'),
    core_file_limit_reached: t('内核打开的连接和文件数达到上限（too many open files），新连接会失败或被断开'),
    core_file_limit_low: t('无法把内核的文件描述符上限提高到 1000000，连接较多时可能出现“too many open files”'),
    core_outbound_blocked: t('内核的出站连接被系统拒绝，常见原因是防火墙拦截了路由器自身发出的流量'),
    core_process_lookup_permission: t('内核无法读取进程信息，按进程匹配的规则不会生效'),
    core_file_permission: t('内核没有权限访问某个文件'),
    handshake_failed: t('连接握手失败'),
    invalid_configuration: t('内核拒绝了配置'),
    dns_default_upstream: t('存在 OpenWeir 无法自动接管的默认上游或全域 DNS 规则，通常来自其他插件的配置文件。请将它改为按域名转发，或关闭 OpenWeir 的 DNS 保护'),
    dns_servers_file: t('servers-file 可在运行时更换上游，请检查该文件或关闭 OpenWeir 的 DNS 保护'),
    dns_dynamic_config: t('conf-script 动态生成 DNS 配置，无法确认上游。可关闭 OpenWeir 的 DNS 保护'),
    dns_no_instance: t('找不到为所选局域网接口提供解析的 dnsmasq 实例'),
    dns_include_directory: t('需要一个由此局域网使用、可加载 .conf 文件的临时 conf-dir'),
    dns_shared_instance: t('此 dnsmasq 实例同时服务受管与其他网络，请拆分实例或关闭 OpenWeir 的 DNS 保护'),
    dns_config_unreadable: t('无法读取 dnsmasq 实例及其引用的配置，请检查 conf-file 和 conf-dir'),
    dns_file_collision: t('dnsmasq 已有同名上游配置，请检查 99-openweir-upstream.conf 的归属'),
    'network apply failed at fault_flow_offload': t('防火墙已启用流量分载，现有连接可能绕过故障保护。请关闭防火墙流量分载，或启用故障时回退直连'),
    'network apply failed at service_stopping': t('正在停止服务，本次接管已取消'),
    kernel_validation_timeout: t('内核配置校验超时'),
    kernel_storage_reserve: t('剩余空间不足以保存配置和恢复预留空间'),
    kernel_storage_full: t('保存内核状态时空间已满'),
    kernel_permission_denied: t('读取内核或保存配置时权限不足'),
    kernel_selection_changed: t('内核版本正在切换，请在当前任务完成后重试'),
    kernel_integrity_check_failed: t('已安装内核的文件大小或 SHA-256 校验失败'),
    kernel_config_unreadable: t('无法读取生成的配置文件'),
    kernel_file_missing: t('缺少启动所需的内核或配置文件'),
    kernel_not_installed: t('请先在设置的内核一栏安装一个版本'),
    kernel_restore_unavailable: t('无法从下载源恢复临时内核'),
    kernel_preparation_failed: t('内核准备失败，未取得更具体的错误分类'),
    // Why a subscription operation failed (openweir-subscription's error codes), on the
    // subscriptions page and in the log.
    subscription_request_failed: t('无法连接订阅服务器，请检查网络后重试'),
    invalid_response_size: t('服务器返回的内容超过大小上限'),
    subscription_incomplete: t('与订阅服务器的连接中断或超时，内容未完整下载，请稍后重试'),
    subscription_redirect_refused: t('订阅服务器要求跳转，但跳转不符合下载要求，已拒绝。请检查订阅链接或联系服务商'),
    subscription_size_limit: t('订阅内容超过大小上限'),
    expanded_subscription_limit: t('展开引用的节点和规则后，订阅超过大小上限'),
    invalid_subscription: t('无法解析订阅内容'),
    update_failed: t('订阅更新失败'),
    operation_failed: t('订阅操作失败'),
    context_deadline_exceeded: t('操作超时'),
    not_found: t('找不到这个订阅'),
    not_ready: t('订阅尚未就绪，请先更新订阅'),
    login_required: t('登录已失效，请重新登录服务商账户'),
    suspended: t('服务商暂停了此订阅，请到服务商处查看'),
    platform_account_revoked: t('服务商账户已停用'),
    subscription_app_disabled: t('服务商已停止向此客户端提供订阅，请联系服务商'),
    entitlement_check_failed: t('无法向服务商确认套餐状态，请稍后重试'),
    invalid_plan_list: t('服务商返回的套餐列表无效'),
    invalid_node_inventory: t('服务商返回的节点清单无效'),
    invalid_platform_site: t('这个地址不是受支持的服务商站点'),
    invalid_origin: t('服务商站点地址无效'),
    invalid_login: t('请填写有效的邮箱或用户名和密码'),
    invalid_credentials: t('邮箱、用户名或密码错误'),
    invalid_login_response: t('服务商返回的登录结果无效'),
    invalid_login_token: t('服务商不接受这次登录的凭据，请稍后重试或联系服务商'),
    invalid_email: t('请填写有效的邮箱'),
    invalid_email_code: t('邮箱验证码错误或已过期'),
    invalid_two_factor_code: t('两步验证码错误，请填写身份验证器显示的 6 位数字'),
    provider_two_factor_expired: t('两步验证已超时，请重新登录'),
    provider_captcha_required: t('服务商要求在网页上完成人机验证，请到服务商网站复制订阅链接，改用粘贴订阅链接添加'),
    provider_sign_in_unsupported: t('这个服务商只能在网页上登录，请到服务商网站复制订阅链接，改用粘贴订阅链接添加'),
    provider_email_unverified: t('请先到服务商网站验证邮箱'),
    provider_rate_limited: t('请求过于频繁，请稍后再试'),
    invalid_sign_in_methods: t('服务商返回的登录方式无效'),
    platform_source_required: t('这不是服务商账户的订阅'),
    verified_login_required: t('请先登录服务商账户'),
    source_identity_mismatch: t('订阅类型或服务商账户与原订阅不一致'),
    redirect_refused: t('服务器的跳转不符合下载要求，已拒绝'),
    authenticated_redirect_refused: t('带登录凭据的请求不能跳转到其他站点，已拒绝'),
    candidate_validation_failed: t('新配置未通过校验，已保留上次配置'),
    preflight_revision_missing: t('新配置未完成校验，请重试'),
    preflight_revision_changed: t('校验期间配置已变更，请重试'),
    preflight_confirmation_timeout: t('确认新配置超时，请重试'),
    invalid_candidate: t('新配置无效'),
    kernel_invalidation_pending: t('订阅已撤销，内核尚未停用它的配置，稍后会自动重试'),
    invalid_request: t('请求无效'),
    unknown_method: t('不支持的订阅操作'),
    invalid_page: t('分页参数无效'),
    invalid_source: t('订阅设置无效'),
    invalid_source_kind: t('订阅类型无效'),
    invalid_source_url: t('订阅链接无效，请填写 http 或 https 地址'),
    invalid_external_source: t('链接订阅的设置无效'),
    invalid_file_source: t('本地文件订阅的设置无效'),
    invalid_platform_source: t('服务商订阅的设置无效'),
    invalid_template_filter: t('模板筛选条件无效'),
    source_config_required: t('缺少订阅设置'),
    source_preferences_required: t('缺少要修改的订阅设置'),
    external_source_required: t('只有链接订阅可以更换链接'),
    not_external: t('这不是链接订阅'),
    proxy_not_core: t('代理端口不属于内核，已停止经由它下载'),
    proxy_connect_refused: t('内核代理拒绝了下载连接'),
    socket_group_unavailable: t('无法建立绕过代理的下载连接'),
    literal_address_required: t('绕过代理下载需要 IP 地址'),
    template_rule_set_unavailable: t('内置分流规则引用的规则集暂时无法取得'),
    template_cache_write_failed: t('无法保存内置分流规则的本机副本'),
    routing_unavailable: t('读不到分流模板'),
    geodata_download_failed: t('GeoIP / GeoSite 数据下载失败'),
    geodata_digest_mismatch: t('GeoIP / GeoSite 数据校验失败'),
    invalid_binary_set_config: t('规则集设置无效'),
    binary_set_digest_mismatch: t('规则集文件校验失败'),
    invalid_cached_rule_file: t('本机缓存的规则集文件无效'),
    invalid_rule_set_format: t('规则集格式无效'),
    invalid_rule_directory: t('规则集目录无效'),
    invalid_rule_directory_owner: t('规则集目录的属主不正确'),
    rule_file_size_exceeds_limit: t('规则文件超过大小上限'),
    invalid_set_query: t('请输入域名或 IP 地址'),
    snapshot_exceeds_storage_limit: t('订阅数据超过存储上限'),
    invalid_subscription_storage: t('订阅存储目录无效'),
    invalid_subscription_state: t('订阅状态文件无效'),
    invalid_subscription_snapshot: t('订阅快照文件无效'),
    // Import notices the subscriptions page reads here (noticeRows).
    invalid_endpoint: t('节点的地址、端口或名称无效'),
    duplicate_node: t('已有同名节点'),
    ambiguous_group: t('策略组与其他节点或策略组同名，对它的引用无法使用'),
    mihomo_unavailable_member: t('策略组的部分成员不存在或不可用，已移除'),
    invalid_group: t('策略组没有可用成员或配置无效，已跳过'),
    cyclic_group: t('策略组之间形成循环引用'),
    unresolved_target: t('规则指向的节点或策略组不存在，已跳过这条规则'),
    unsupported_group_option: t('策略组有路由器无法使用的选项，已忽略'),
    // A node the page chose that the current kernel cannot use (select_node).
    mihomo_protocol_unsupported: t('当前内核无法使用该协议，请切换到支持它的版本'),
};

const taskText = {
    'subscription_write/refresh': t('更新订阅'),
    'subscription_write/add_node': t('添加节点'),
    'subscription_write/edit_node': t('保存节点'),
    'subscription_write/restore_node': t('还原节点'),
    'subscription_write/remove_node': t('删除节点'),
    'kernel/bootstrap': t('首次准备内核'),
    save_network: t('保存网络设置'),
    health_check: t('连通性检测'),
    plugin_check: t('检查插件更新'),
    plugin_update: t('更新插件'),
    subscription_write: tc('task', '订阅'),
    kernel_read: t('读取内核'),
    kernel: t('内核'),
    configure: t('应用配置'),
    latency: t('节点测速'),
    'repair/rules': t('重新写入规则'),
    providers: t('读取服务商列表'),
    'repair/restart': t('重启代理'),
    'exits/warp': t('注册 WARP'),
    'exits/vpngate': t('读取 VPN Gate 列表'),
    'routing/check': t('检查分流模板更新'),
};
const taskStep = {
    configure: t('修改设置'), login: t('登录'), logout: t('退出登录'), site: t('获取站点信息'),
    preferences: t('修改偏好'), rollback: t('回滚'), revoke: t('撤销授权'),
    methods: t('获取登录方式'), send_code: t('发送验证码'), verify_two_factor: t('两步验证'), account: t('同步账户'), auto_renew: t('自动续费'),
    connect: t('CONNECT 测速'), tcp: t('TCP 测速'), icmp: t('ICMP 测速'), versions: t('获取版本列表'), 'install-json': t('安装'), select: t('切换版本'),
};
const taskStage = { done: t('完成'), failed: t('失败'), held: t('未应用') };
function taskName(action) {
    if (taskText[action]) return taskText[action];
    const [head, ...tail] = action.split('/');
    const rest = tail.join('/');
    const name = taskStep[rest] || diagnosticText[rest] || rest;
    return taskText[head] ? taskText[head] + (rest ? ' · ' + name : '') : action;
}

export function datetime(t) {
    if (!t) return '—';
    const d = new Date(typeof t === 'number' && t < 1e11 ? t * 1000 : t);
    if (Number.isNaN(d.getTime())) return '—';
    const p = (n) => String(n).padStart(2, '0');
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' +
        p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds());
}
export const day = (t) => datetime(t).slice(0, 10);

// What LuCI's own request layer says when a call does not reach the router or is refused.
const luciErrors = {
    'XHR request timed out': t('路由器没有及时响应，请稍后重试'),
    'XHR request aborted by browser': t('请求被中断，请重试'),
    'Permission denied': t('没有权限，请重新登录 LuCI 后重试'),
    'Access denied': t('没有权限，请重新登录 LuCI 后重试'),
    'Object not found': t('找不到 OpenWeir 服务，请重新安装插件或重启路由器'),
};
const errorText = {
    'active subscription unavailable': t('当前订阅不可用'),
    'candidate has unavailable source references': t('配置引用了不可用的订阅'),
    'cannot launch core': t('无法启动内核'),
    'cannot prepare authorized rule sets': t('无法准备规则集文件'),
    'capability information does not match selected release': t('内核能力信息与所选版本不符'),
    'capability revision mismatch': t('内核能力信息版本不符'),
    'choose at least one LAN network': t('请至少选择一个局域网'),
    'configuration revision changed': t('配置已被其他操作修改，请刷新后重试'),
    'control unavailable': t('内核控制接口不可用'),
    'core credential unavailable': t('内核控制凭据不可用'),
    'core did not confirm saved group selection': t('内核未确认已保存的节点选择'),
    'core returned another member': t('内核选中了组里的另一个节点'),
    'core exited during startup': t('内核在启动过程中退出'),
    'core group unavailable': t('无法读取内核运行用户组 nogroup'),
    'core selection unavailable': t('无法读取内核的节点选择'),
    'could not save network preferences': t('无法保存网络设置'),
    'verified plugin update failed': t('插件更新失败'),
    'A package update is already in progress': t('已有插件更新正在进行'),
    'APK identity does not match release': t('下载的 APK 与发布信息不一致'),
    'IPK identity does not match release': t('下载的 IPK 与发布信息不一致'),
    'Cannot compare package versions': t('无法比较插件版本'),
    'Cannot download a package matching the release digest': t('无法下载与发布校验值一致的安装包，请检查网络或下载镜像'),
    'Cannot plan the offline APK upgrade': t('无法规划 APK 升级，可能缺少依赖'),
    'Cannot read the router architecture': t('无法读取路由器架构'),
    'Cannot verify the official release metadata': t('无法验证官方发布信息'),
    'Checking plugin updates requires the ucode command': t('检查更新需要 ucode 命令'),
    'Checking plugin updates requires an HTTPS downloader (uclient-fetch, curl or GNU Wget)': t('检查更新需要 HTTPS 下载工具（uclient-fetch、curl 或 GNU Wget）'),
    'Installed APK providers changed during preflight': t('升级检查期间已安装的组件发生变化，请重试'),
    'Insufficient temporary storage for update': t('临时空间不足，无法更新'),
    'Invalid installed package version': t('已安装的插件版本无效'),
    'Package manager did not apply the requested version': t('包管理器没有安装目标版本'),
    'Refusing package downgrade': t('不允许降级插件'),
    'invalid network preferences': t('设置无效'),
    'could not verify network prerequisites': t('无法确认网络前置条件'),
    'default route has no available group': t('默认路线没有可用的策略组'),
    'invalid control credential': t('内核控制凭据无效'),
    'invalid core group': t('内核运行用户组 nogroup 无效（不能是 root 组）'),
    'invalid launch ticket': t('内核启动凭证无效'),
    'invalid managed LAN': t('受管局域网无效'),
    'invalid private core work directory': t('内核工作目录无效'),
    'invalid rule provider digest': t('规则集文件校验失败'),
    'local core control unavailable': t('本地内核控制接口不可用'),
    'local core did not confirm the selection': t('内核没有确认这次切换'),
    'local core DNS answer unavailable': t('内核 DNS 没有应答'),
    'local proxy listener unavailable': t('内核代理端口不可用'),
    'local proxy negotiation failed': t('内核代理握手失败'),
    'local TUN not ready': t('TUN 设备未就绪'),
    'managed LAN has no usable address': t('受管局域网没有可用地址'),
    'managed LAN interface unavailable': t('受管局域网接口不可用'),
    'missing control secret': t('缺少内核控制密钥'),
    'network ownership lost': t('网络接管已被其他程序修改'),
    'network resource conflict or incomplete inspection': t('网络资源冲突，或检查未完成'),
    'no authorized primary source': t('没有可用的主订阅'),
    'no compatible general-purpose nodes on this release': t('当前内核版本不支持订阅中的任何节点'),
    'no managed LAN': t('没有受管局域网'),
    'policy exceeds router limits': t('代理策略超出路由器限制'),
    'previous confirmed kernel available for recovery': t('可回退到上一个确认可用的内核'),
    'revoked': t('订阅授权已撤销'),
    'route check returned an error': t('路由检查出错'),
    'router intent changed during validation': t('校验期间配置已变更'),
    'rule provider name collision': t('规则集名称冲突'),
    'selected release lacks the configured interception method': t('所选内核版本不支持当前的接管方式'),
    'source has changed': t('订阅内容已变更'),
    'state not ready': t('服务状态尚未就绪'),
    'subscription authorization changed': t('订阅授权已变更'),
    'subscription changed during startup': t('启动过程中订阅已变更'),
    'transparent listeners not ready': t('透明代理端口未就绪'),
    'unsafe core work directory': t('内核工作目录权限不安全'),
    'unsupported core control interface': t('不支持的内核控制接口'),
    'unsupported network method': t('不支持的接管方式'),
    'unknown region bypass': t('未知的区域绕过选项'),
    'unsupported rule provider format': t('不支持的规则集格式'),
    'unsupported state schema': t('不支持的状态文件版本'),
    'unverified network fault disposition': t('未确认故障时的网络处理方式'),
    'context deadline exceeded': t('操作超时'),
    'context canceled': t('操作已取消'),
    'operation already in progress': t('已有相同的操作正在进行，请稍后重试'),
    'manager restarted before completion': t('任务完成前服务已重启'),
    'operation failed': t('操作失败'),
    'response too large': t('辅助程序返回的内容过大'),
    'invalid helper response': t('辅助程序返回了无效结果'),
    'core is not running': t('代理未运行'),
    'candidate core rejected the configuration': t('内核拒绝了此配置'),
    'no compatible members on this device': t('没有当前内核可用的成员'),
    'saved member unavailable on this device': t('保存的节点在当前内核中不可用'),
    // What a start or a kernel check fails with besides: the configuration the router compiles,
    // the core's control interface and the router's own commands.
    "cannot reclaim the core's runtime directory": t('无法清理内核的运行目录'),
    'unexpected path in core home': t('内核数据目录中有无法识别的文件'),
    'unknown routing mode': t('未知的代理模式'),
    'unknown interception method': t('未知的接管方式'),
    'invalid or duplicate node identity': t('订阅中有无效或重复的节点标识'),
    'duplicate group identity': t('订阅中有重复的策略组标识'),
    'too many local groups': t('自定义策略组过多'),
    'invalid local group': t('自定义策略组无效'),
    'invalid group name filter': t('按名称匹配的正则写法不对'),
    'invalid plan': t('方案无效'),
    'plan unavailable': t('这个方案已不存在'),
    'invalid pool': t('一起用的订阅无效'),
    'plan is read only': t('订阅自带的分流只能查看，复制一份再改'),
    'invalid group option': t('策略组的测速设置无效'),
    'override too large': t('覆写太长，每段最多 64 KB'),
    'invalid region': t('地区无效'),
    'invalid chained exit': t('链式出口的设置无效'),
    'invalid mesh network': t('组网的设置无效'),
    'invalid request': t('请求无效'),
    'network still in use': t('这个网络还在方案里，先删除它'),
    'warp_protocol_unknown': t('不支持这种 WARP 协议'),
    'warp_account_invalid': t('WARP 账户已失效，请重新注册'),
    'warp_unreachable': t('连不上 Cloudflare，请检查经由的节点'),
    'warp_rate_limited': t('Cloudflare 限制了注册频率，请稍后再试，或换一个经由的节点'),
    'warp_registration_failed': t('Cloudflare 拒绝了注册'),
    'warp_bad_response': t('Cloudflare 的回答无法识别'),
    'warp_not_enabled': t('Cloudflare 没有为这台设备开启 WARP'),
    'vpngate_unreachable': t('连不上 VPN Gate，请检查经由的节点'),
    'vpngate_list_invalid': t('VPN Gate 返回的不是服务器列表'),
    'mesh_kind_unknown': t('不支持这种组网类型'),
    'mesh_id_invalid': t('网络标识无效'),
    'mesh_name_invalid': t('名称不能为空，不能含逗号或换行'),
    'mesh_dialer_invalid': t('经由必须是一个策略组'),
    'mesh_hostname_invalid': t('设备名只能包含字母、数字和中间的连字符，最长 63 个字符'),
    'mesh_control_url_invalid': t('控制服务器须是 https 地址'),
    'mesh_auth_key_invalid': t('授权密钥格式不对（Tailscale 的密钥以 tskey- 开头）'),
    'mesh_network_id_invalid': t('网络 ID 应为 16 位十六进制'),
    'mesh_network_name_invalid': t('请填写网络名称'),
    'mesh_network_secret_missing': t('请填写网络密钥'),
    'mesh_network_secret_invalid': t('网络密钥不能含换行等控制字符，最长 512 个字符'),
    'mesh_peers_missing': t('至少填写一个对等节点'),
    'mesh_peer_invalid': t('对等节点地址无效，例如 tcp://example.com:11010'),
    'mesh_ipv4_invalid': t('本机地址应写成 IPv4 加前缀长度，例如 10.144.144.2/24'),
    'invalid explicit source/node reference': t('所选订阅或节点的引用无效'),
    'expected a device MAC or IP prefix': t('设备须以 MAC 地址或 IP 段指定'),
    'invalid native rule': t('分流规则无效'),
    'empty rule condition': t('分流规则的条件为空'),
    'empty or invalid rule condition': t('分流规则的条件为空或无效'),
    'invalid rule operand': t('分流规则的条件无效'),
    'invalid rule value': t('分流规则的匹配值无效'),
    'invalid IP version': t('分流规则的 IP 版本无效'),
    'missing local control credential': t('缺少内核控制凭据'),
    'missing controller proxies': t('内核没有返回节点列表'),
    'oversized local control response': t('内核控制接口返回的内容过大'),
    'invalid control object name': t('节点或策略组的名称无效'),
    'empty core version': t('内核没有返回版本号'),
    'empty traffic sample': t('内核没有返回流量数据'),
    'core did not confirm selection': t('内核未确认节点切换'),
    'node probe failed': t('节点测速失败'),
    'too many repairs in a minute': t('一分钟内修复次数过多，请稍后再试'),
    'provider list unavailable': t('服务商列表暂时获取不到'),
    'invalid provider list': t('服务商列表的内容无效'),
    // What an action fails with, shown where it was.
    'uninstall in progress': t('正在卸载'),
    'source unavailable': t('订阅不可用'),
    'subscription unavailable': t('订阅不可用'),
    'source required': t('请选择订阅'),
    'source already refreshing': t('这个订阅正在更新'),
    'unknown selectable member': t('所选节点已不在策略组中，请刷新后重试'),
    'invalid selection': t('所选节点无效'),
    'subscription operation failed': t('订阅操作失败'),
    'newer configuration accepted': t('已有更新的设置，本次修改未保存'),
    'invalid custom rules': t('分流规则无效'),
    'invalid custom rule': t('分流规则无效'),
    'invalid or duplicate custom rule identifier': t('分流规则的标识无效或重复'),
    'custom rule note exceeds 256 characters': t('分流规则的备注超过 256 个字符'),
    'unsupported custom rule condition': t('不支持的分流规则条件'),
    'invalid device route': t('设备的分流设置无效'),
    'invalid subscription refresh period': t('订阅更新周期无效'),
    'choose one to four DNS upstreams': t('请选择一到四个 DNS 上游'),
    'invalid DNS upstream': t('DNS 上游无效'),
    'invalid or duplicate LAN network': t('局域网无效或重复'),
    'configuration intent has changed': t('配置已被其他操作修改，请刷新后重试'),
    'configuration changed during preflight': t('校验期间配置已变更，请重试'),
    'manager is starting or unavailable': t('服务正在启动或不可用，请稍后重试'),
    'network ownership must first be released': t('请先停止代理再进行此操作'),
    'invalid candidate': t('新配置无效'),
    'invalid candidate snapshot': t('新配置无效'),
    'source preflight failed': t('新订阅未通过校验'),
    'source preflight expired': t('新订阅的校验已过期，请重试'),
    'choose between 1 and 4096 imported nodes': t('请选择 1 到 4096 个节点'),
    'invalid or duplicate node': t('所选节点无效或重复'),
    'invalid node identifier': t('节点标识无效'),
    'node no longer belongs to the active configuration': t('节点已不在当前配置中，请刷新后重试'),
    'active source changed or core stopped': t('当前订阅已切换或代理已停止'),
    'unrecognized task journal; state retained': t('无法识别任务记录，已保留原文件'),
    'invalid refresh request': t('更新请求无效'),
    'invalid kernel request': t('内核请求无效'),
    'invalid version': t('版本无效'),
    'unsupported kernel request field': t('内核请求包含不支持的字段'),
    'RPC body too large': t('请求内容过大'),
    'expected an RPC object': t('请求无效'),
    'unknown intent': t('未知的任务'),
    'unknown task': t('找不到这个任务'),
    'unknown log type': t('未知的日志类型'),
    'unknown probe method': t('不支持的测速方式'),
    'unknown kernel operation': t('不支持的内核操作'),
    'unknown kernel query': t('不支持的内核查询'),
    'unknown read operation': t('不支持的读取操作'),
    'unknown subscription operation': t('不支持的订阅操作'),
    'unknown configuration operation': t('不支持的设置操作'),
    'unknown operation': t('不支持的操作'),
};
// Why a referenced node or rule file could not be downloaded (provider_diagnostic.go), after
// the provider's kind and file on the subscriptions page.
export const providerErrors = {
    provider_timeout: t('请求超时'), provider_dns_failed: t('无法解析提供方域名'),
    provider_tls_untrusted: t('HTTPS 证书校验失败'), provider_connection_refused: t('提供方拒绝连接'),
    provider_unreachable: t('无法连接提供方'), private_provider_address: t('提供方指向私有或本地地址，已阻止访问'),
    provider_redirect_refused: t('提供方重定向不符合下载策略'), invalid_provider_url: t('提供方下载地址无效'),
    provider_limit: t('引用的提供方数量超过上限'), provider_size_limit: t('提供方文件超过下载上限'), provider_incomplete: t('文件传输不完整'),
    provider_cancelled: t('下载已取消'), provider_download_failed: t('引用文件下载失败'),
    invalid_proxy_provider: t('节点文件格式无效'), invalid_rule_provider: t('规则文件格式无效'),
    node_limit: t('节点数量超过上限'), rule_limit: t('规则数量超过上限'),
};
// The kernel's errors, read alike on the kernel page and in the log: what the kernel helper
// reports through openweird (publicKernelError), what the kernel's jobs fail with, and a helper
// command the router ran that failed without a reason.
const kernelErrors = {
    'release checksum mismatch': t('下载的文件未通过校验，请稍后重试'),
    'upstream release checksum unavailable': t('暂时无法取得官方校验值，请稍后重试'),
    'release archive incompatible with this router': t('这个版本不支持此路由器'),
    'release executable failed version validation': t('内核未能在此路由器上运行'),
    'insufficient resources for this storage mode': t('存储空间或内存不足'),
    'release source unreachable': t('无法连接下载地址，请检查网络后重试'),
    'release source temporarily unreachable': t('下载地址暂时不可用，请稍后重试'),
    'GitHub release API rate limit reached': t('GitHub 查询次数已达上限，请稍后重试'),
    'latest stable release unreachable': t('无法获取最新版本，请检查网络后重试'),
    'publisher has no stable release': t('暂时没有可用的正式版'),
    'invalid latest stable release identity': t('最新版本信息未通过校验'),
    'latest stable release lacks a verified archive for this router': t('最新版本没有适用于此路由器的文件'),
    'kernel operation failed': t('内核操作失败'),
    'kernel selection revision changed': t('内核版本已被其他操作切换，请刷新后重试'),
    'router intent changed; version was not selected': t('配置在此期间已变更，未切换内核版本，请重试'),
    'no retained version available': t('没有可回退的内核版本'),
    'missing primary source for candidate validation': t('缺少主订阅，无法校验新内核'),
    'service stopped before the kernel change was confirmed': t('内核切换确认前代理已停止'),
    'invalid initial kernel marker': t('首次内核准备标记无效'),
    'openweir-kernel status failed': t('读取内核状态失败'),
    'openweir-kernel capabilities failed': t('读取内核能力信息失败'),
    'openweir-kernel recover failed': t('恢复内核失败'),
    'openweir-kernel closed failed': t('内核退出后的清理失败'),
    'openweir-kernel reject failed': t('退回上次确认的内核版本失败'),
    'openweir-kernel begin failed': t('准备启动内核失败，未取得具体原因'),
    'openweir-kernel confirm failed': t('确认新内核失败'),
    'openweir-kernel abort failed': t('结束内核试运行失败'),
    'openweir-kernel cancel failed': t('结束内核试运行失败'),
    'openweir-kernel check failed': t('内核校验配置失败，未取得具体原因'),
};
// The name of a node or group by its ID, when the page has read the subscription (app.js).
let memberName = () => '';
export function nameMembers(name) {
    memberName = name;
}
// The objects the kernel's rejections name besides a node or group (kernelcli rejection).
const rejectedEntries = { proxy: t('某个节点'), 'proxy group': t('某个策略组'), rule: t('某条规则'), rules: t('某条规则') };
// The proxy plugins OpenWeir stops when it starts, by their init script names.
const pluginNames = {
    openclash: 'OpenClash', passwall: 'PassWall', passwall2: 'PassWall 2', homeproxy: 'HomeProxy',
    v2raya: 'v2rayA', shadowsocksr: 'ShadowSocksR Plus+', nikki: 'Nikki', momo: 'Momo',
};
export const pluginName = (id) => pluginNames[id] || id;
const conflictKinds = {
    service: t('服务'), process: t('进程'), nft: 'nftables', xtables: 'iptables', route: t('策略路由'), listener: t('端口'),
    dnsmasq: t('dnsmasq 配置'), interface: t('网络接口'), autostart: t('无法关闭开机自启'), unverified: t('无法检查'),
};
// One thing the conflict scan found holding the network.
export function conflictItem(kind, name) {
    if (kind === 'service' || kind === 'autostart') name = pluginName(name);
    return conflictKinds[kind] ? conflictKinds[kind] + ' ' + name : name;
}
// A download the server refused, by what its status means for the person: what happened and what to do.
export function httpMessage(status, provider) {
    const n = Number(status);
    if (n === 401 || n === 403) return provider ? t('服务商拒绝下载订阅引用的文件，订阅可能已到期，续费或更新订阅后再试') : t('订阅链接可能已过期或被重置，请到服务商处取得新链接');
    if (n === 404 || n === 410) return provider ? t('找不到订阅引用的节点或规则文件，请稍后再更新，一直这样请联系服务商') : t('找不到这个订阅，请检查链接，或到服务商处取得新链接');
    if (n === 429) return t('请求太频繁，请过几分钟再更新');
    if (n >= 500) return t('服务商的服务器暂时出错，请稍后再更新');
    return provider ? t('订阅引用的节点或规则文件下载失败，请稍后再更新') : t('订阅下载失败，请检查链接后再更新');
}
const errorPatterns = [
    [/^local health: (.+)$/s, (m) => t('内核健康检查连续失败 · {reason}', { reason: errorMessage(m[1]) })],
    [/^local control unavailable: (.+)$/s, () => t('本地控制接口不可用')],
    [/^(.+) \(release failed: (.+)\)$/s, (m) => t('{error} · 清理接管规则也失败：{reason}', { error: errorMessage(m[1]), reason: errorMessage(m[2]) })],
    [/^network takeover blocked by: (.+)$/s, (m) => t('仍有无法自动处理的冲突：{items}', { items: m[1].split('; ').map((item) => {
        const [kind, ...name] = item.split(' ');
        return conflictItem(kind, name.join(' '));
    }).join(t('、')) })],
    [/^member unavailable in (.+)$/s, (m) => t('策略组 {group} 中的所选节点不可用', { group: m[1] })],
    [/^saved member unavailable for (.+)$/s, (m) => t('策略组 {group} 保存的节点不可用', { group: m[1] })],
    [/^unavailable (?:device|rule) target (.+)$/s, (m) => t('规则指向的策略组 {group} 不可用', { group: m[1] })],
    [/^unsupported group type (.+)$/s, (m) => t('不支持的策略组类型 {type}', { type: m[1] })],
    // A change the core could not apply in place; it restarts instead.
    [/^reload fallback (.+)$/s, (m) => t('无法直接应用更改，已重启内核 · {reason}', { reason: errorMessage(m[1]) })],
    // What the kernel rejected: a generated node or group, an entry of the configuration or the
    // whole configuration.
    [/^(node|group):([0-9a-f]{32}): (.+)$/s, (m) => {
        const name = memberName(m[1] + ':' + m[2]), node = m[1] === 'node';
        return (name ? (node ? t('节点 {name}', { name }) : t('策略组 {name}', { name })) : node ? t('某个节点') : t('某个策略组')) + ' · ' + errorMessage(m[3]);
    }],
    [/^(configuration|proxy|proxy group|rules?)(?:\[\d+\])?: (.+)$/s, (m) => (rejectedEntries[m[1]] ? rejectedEntries[m[1]] + ' · ' : '') + errorMessage(m[2])],
    [/^candidate core rejected (\S+) configuration$/, (m) => t('内核拒绝了 {name} 配置', { name: m[1] })],
    [/^subscription_http_([1-5][0-9]{2})$/, (m) => httpMessage(m[1], false)],
    [/^provider_http_([1-5][0-9]{2})$/, (m) => httpMessage(m[1], true)],
    [/^(?:subscription|provider)_tls_([a-z_]+)$/, (m) => tlsMessage({ reason: m[1] }) || t('HTTPS 证书校验失败')],
    // The certificate check a kernel download failed, with its validity dates (tlsdiag Wire).
    [/^release_tls (\{.*\})$/, (m) => {
        try { return tlsMessage(JSON.parse(m[1])) || t('HTTPS 证书校验失败'); } catch { return t('HTTPS 证书校验失败'); }
    }],
    // A kernel change the service did not confirm (waitForKernel).
    [/^candidate failed startup or health checks; previous kernel (\S+) is running$/, (m) => t('新内核未通过启动或健康检查，已恢复上一版 {version}', { version: m[1] })],
    [/^kernel change unconfirmed: (.*)$/s, (m) => t('未能确认内核切换') + (m[1] ? ' · ' + diagnosticMessage(m[1]) : '')],
    // Errors joined (errors.Join), one per line.
    [/^([^\n]+)\n(.+)$/s, (m) => errorMessage(m[1]) + ' · ' + errorMessage(m[2])],
    // A start that timed out, with the check that failed last (startupTimeout).
    [/^(.+) \(last failed check: (.+)\)$/s, (m) => t('{error} · 最后一次检查：{check}', { error: errorMessage(m[1]), check: errorMessage(m[2]) })],
    [/^core rejected the new configuration: (.+)$/s, (m) => t('内核拒绝了新配置 · {reason}', { reason: errorMessage(m[1]) })],
    [/^network prerequisites unavailable: /, () => t('路由器缺少接管所需的功能，请到设置 › 检查运行环境查看需要处理的项目')],
    // A command the router ran that failed without a reason: the network helper, or another.
    [/^([\w.-]+) ([\w-]+) failed$/, (m) => m[1] === 'network'
        ? t('网络{action}失败', { action: networkVerbs[m[2]] || tc('network', '处理') })
        : t('命令 {command} 执行失败', { command: m[1] + ' ' + m[2] })],
    [/^condition (\S+) cannot be expressed in Mihomo$/, (m) => t('分流规则的条件 {condition} 无法转换为内核规则', { condition: m[1] })],
    // A file operation the system refused, without its path (os.PathError, os.LinkError).
    [/: (read-only file system|no space left on device|permission denied|operation not permitted|input\/output error|no such file or directory)$/, (m) => ({
        'read-only file system': t('存储为只读，无法写入'), 'no space left on device': t('存储空间已满'),
        'permission denied': t('没有访问所需文件的权限'), 'operation not permitted': t('系统不允许此文件操作'),
        'input/output error': t('存储读写出错'), 'no such file or directory': t('找不到所需的文件'),
    })[m[1]]],
];
// What the network helper was doing (files/usr/libexec/openweir/network).
const networkVerbs = {
    apply: tc('network', '接管'), verify: tc('network', '检查'), release: tc('network', '恢复'), repair: tc('network', '修复'),
    fault: tc('network', '故障处理'), refresh: tc('network', '更新'), 'refresh-cn': tc('network', '更新'),
};
function errorMessage(text) {
    if (diagnosticText[text]) return diagnosticText[text];
    if (luciErrors[text]) return luciErrors[text];
    if (errorText[text]) return errorText[text];
    if (providerErrors[text]) return providerErrors[text];
    if (kernelErrors[text]) return kernelErrors[text];
    for (const [re, fn] of errorPatterns) {
        const m = re.exec(text);
        if (m) return fn(m);
    }
    const network = /^network ([\w-]+) failed at (\w+)$/.exec(text);
    if (network) return t('网络{action}在 {step} 步骤失败', { action: networkVerbs[network[1]] || tc('network', '处理'), step: network[2] });
    const wrapped = /^([^:]{1,80}): (.+)$/s.exec(text);
    if (wrapped && (errorText[wrapped[2]] || diagnosticText[wrapped[2]])) return errorMessage(wrapped[2]);
    return text;
}

export function diagnosticMessage(text) {
    if (!text) return '';
    if (diagnosticText[text]) return diagnosticText[text];
    // A task's ID is 24 hex digits (runJob), so an error that reads "x failed y" is not one.
    const task = /^(\S+) (done|failed|held) ([0-9a-f]{24})(?: (.*))?$/s.exec(text);
    if (task) {
        const extra = task[4] && task[4][0] !== '{' ? diagnosticMessage(task[4]) : '';
        return taskName(task[1]) + ' · ' + taskStage[task[2]] + (extra ? ' · ' + extra : '');
    }
    const dns = /^(dns_[a-z_]+) ([a-zA-Z0-9_-]{1,48})$/.exec(text);
    if (dns && diagnosticText[dns[1]]) return t('dnsmasq 实例 {name}', { name: dns[2] }) + ' · ' + diagnosticText[dns[1]];
    const prefix = /^(starting|releasing|release_failed|protected|fail_open|running) (.+)$/s.exec(text);
    return prefix ? diagnosticText[prefix[1]] + ' · ' + diagnosticMessage(prefix[2]) : errorMessage(text);
}

// Log entries whose detail completes the sentence.
const detailSentences = {
    conflict_services_stopped: (d) => t('已停用冲突的代理插件：{plugins}', { plugins: d.split(', ').map(pluginName).join(t('、')) }),
    // The core's own words, with addresses, host names, links, paths and names taken out
    // (records.go coreDetail).
    core_diagnostic: (d) => t('内核报告：{detail}', { detail: d }),
    // Which listener, or what in the configuration (redacted alike).
    core_listener_failed: (d) => t('内核无法在配置的地址上监听：{detail}', { detail: d }),
    invalid_configuration: (d) => t('内核拒绝了配置：{detail}', { detail: d }),
};
// An entry that counts lines of more different details than the log keeps apart within a minute
// (records.go LogDetail): the reason's own text, unless it speaks of a single line.
const foldedText = {
    core_diagnostic: t('内核报告了多条内容各不相同的其他消息，已合并为一条'),
    permission_denied: t('内核多次报告权限不足，被拒绝的操作各不相同，已合并为一条'),
};
export function eventMessage(v) {
    const sentence = v.detail && detailSentences[v.message];
    if (sentence) return sentence(v.detail);
    return (v.folded && foldedText[v.message]) || diagnosticMessage(v.message);
}

export function tlsMessage(detail) {
	const messages = {
		expired: t('HTTPS 证书已过期'), not_yet_valid: t('HTTPS 证书尚未生效'),
		hostname: t('HTTPS 证书与请求的域名不匹配'), untrusted: t('路由器不信任 HTTPS 证书的签发机构'),
		verification_failed: t('HTTPS 证书未通过校验'),
	};
	const message = messages[detail?.reason];
	if (!message || ![detail.checked_at, detail.not_before, detail.not_after].every(value => typeof value === 'string')) return message;
	const stamp = value => value.replace('T', ' ').replace(/(\.\d+)?Z$/, '');
	return t('{message}。核验时路由器时间 {checked}，证书有效期 {from} 至 {to}（UTC）。请核对系统时间及服务端证书。', {
		message, checked: stamp(detail.checked_at), from: stamp(detail.not_before), to: stamp(detail.not_after),
	});
}
