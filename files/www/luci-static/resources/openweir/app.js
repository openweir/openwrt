import { h, knownNames, nodeLabel, pages, feedback, feedbackFor, say, hush, diagnosticMessage, nameMembers, logo, icon, emptyState } from './dom.js';
import { locale, t } from './i18n.js';
import { region, loadRegions } from './regions.js';
import { overview } from './pages/overview.js';
import { WARP } from './pages/proxy.js';
import { subscriptions } from './pages/sources.js';
import { rules } from './pages/rules.js';
import { devices } from './pages/devices.js';
import { records } from './pages/records.js';
import { settings } from './pages/settings.js';
import { privacy } from './pages/privacy.js';

const views = {
	overview: [t('首页'), overview, 'shield'],
	subscriptions: [t('订阅'), subscriptions, 'link'],
	rules: [t('规则'), rules, 'branch'],
	devices: [t('设备'), devices, 'monitor'],
	connections: [t('活动'), records, 'pulse'],
	logs: [t('活动'), records, 'pulse'],
	settings: [t('设置'), settings, 'gear'],
	privacy: [t('VPN 与隐私'), privacy, 'gear'],
};
const railPages = ['overview', 'rules', 'connections', 'subscriptions', 'devices', 'settings'];
const under = { logs: 'connections', privacy: 'settings' };
const aliases = {
	home: 'overview',
	proxy: 'overview',
	nodes: 'overview',
	groups: 'overview',
	subs: 'subscriptions',
	accounts: 'subscriptions',
	account: 'subscriptions',
	activity: 'connections',
	events: 'logs',
};
function route() {
	const [key, raw = ''] = location.hash.slice(1).split('/');
	let detail = '';
	try {
		detail = decodeURIComponent(raw);
	} catch (_) {}
	const page = aliases[key] || key;
	return { page: Object.hasOwn(views, page) ? page : 'overview', detail };
}
const systemDark = matchMedia('(prefers-color-scheme: dark)');
function fillHeight(root) {
	let scroller = null;
	for (let el = root.parentElement; el && el !== document.body && !scroller; el = el.parentElement)
		if (/auto|scroll|overlay/.test(getComputedStyle(el).overflowY)) scroller = el;
	const view = scroller ? scroller.clientHeight : innerHeight;
	const top = root.getBoundingClientRect().top + (scroller ? scroller.scrollTop - scroller.getBoundingClientRect().top : scrollY);
	const px = (v) => parseFloat(v) || 0;
	const before = root.style.getPropertyValue('--ow-height');
	root.style.setProperty('--ow-height', Math.max(480, Math.floor(view - top)) + 'px');
	let below = 0;
	for (let el = root; el.parentElement && el !== scroller && el !== document.body; el = el.parentElement) {
		const box = el.getBoundingClientRect();
		below += px(getComputedStyle(el).marginBottom);
		for (let next = el.nextElementSibling; next; next = next.nextElementSibling) {
			const style = getComputedStyle(next), r = next.getBoundingClientRect();
			if (style.position === 'fixed' || style.position === 'absolute' || r.height === 0 || r.top < box.bottom - 1) continue;
			below += r.height + px(style.marginTop) + px(style.marginBottom);
		}
		const parent = getComputedStyle(el.parentElement);
		if (el.parentElement !== scroller) below += px(parent.paddingBottom) + px(parent.borderBottomWidth);
	}
	root.style.setProperty('--ow-height', before);
	return Math.max(480, Math.floor(view - top - below));
}
function themeScheme(root) {
	let host = '', scheme = '';
	for (let el = root.parentElement; el && !host; el = el.parentElement) {
		const c = getComputedStyle(el).backgroundColor.match(/^rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)(?:,\s*([\d.]+))?\)$/);
		if (!c || (c[4] !== undefined && Number(c[4]) < 0.5)) continue;
		const [r, g, b] = c.slice(1, 4).map(Number);
		host = 'rgb(' + r + ' ' + g + ' ' + b + ')';
		scheme = 0.2126 * r + 0.7152 * g + 0.0722 * b < 128 ? 'dark' : 'light';
	}
	const flag = document.documentElement.getAttribute('data-darkmode');
	if (flag === 'true' || flag === 'false') scheme = flag === 'true' ? 'dark' : 'light';
	scheme ||= systemDark.matches ? 'dark' : 'light';
	return { scheme, host: host || (scheme === 'dark' ? '#1e1e1e' : '#fff') };
}
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
export function mount(root, invoke) {
	root.className = 'ow';
	root.lang = locale;
	const items = h('div', { class: 'ow-rail-items' });
	const nav = h('nav', { class: 'ow-rail', 'aria-label': 'OpenWeir' }, h('div', { class: 'ow-rail-mark' }, logo(26), h('strong', {}, 'OpenWeir')), items);
	for (const page of railPages)
		items.append(h('a', { href: '#' + page, class: page === 'settings' ? 'ow-rail-foot' : null, 'data-page': page }, icon(views[page][2], 18), h('span', {}, views[page][0])));
	const main = h('div', { class: 'ow-main' });
	const toasts = h('div', { class: 'ow-toasts', role: 'status' });
	const loading = h('div', { class: 'ow-loading-bar', role: 'progressbar', 'aria-label': t('正在加载') });
	const pane = h('div', { class: 'ow-page' }, loading, main);
	const pendingCount = h('em', { class: 'ow-count', 'aria-hidden': 'true', hidden: true }),
		pendingNote = h('span', { id: 'ow-pending-subscriptions', hidden: true });
	items.querySelector('a[href="#subscriptions"]').append(pendingCount);
	nav.append(pendingNote);
	function countPending(sources) {
		const n = sources.filter((s) => !s.revoked && s.pending_update?.code === 'confirmation_required').length;
		pendingCount.textContent = n || '';
		pendingCount.hidden = !n;
		pendingNote.textContent = n ? t('{n} 个订阅变更待确认', { n }) : '';
		const link = pendingCount.parentElement;
		if (n) link.setAttribute('aria-describedby', pendingNote.id);
		else link.removeAttribute('aria-describedby');
	}
	root.replaceChildren(h('div', { class: 'ow-frame' }, nav, pane), toasts);
	const paintScheme = () => {
		const { scheme, host } = themeScheme(root);
		if (root.dataset.scheme !== scheme) root.dataset.scheme = scheme;
		root.style.setProperty('--ow-host', host);
	};
	paintScheme();
	const fit = () => {
		if (!root.isConnected) return;
		const height = fillHeight(root) + 'px';
		if (root.style.getPropertyValue('--ow-height') !== height) root.style.setProperty('--ow-height', height);
	};
	const fitWatch = new ResizeObserver(fit);
	fitWatch.observe(document.body);
	fitWatch.observe(root);
	const styled = (e) => e.target instanceof HTMLLinkElement && fit();
	document.addEventListener('load', styled, true);
	window.addEventListener('resize', fit);
	const themeWatch = new MutationObserver(paintScheme);
	themeWatch.observe(document.documentElement, { attributes: true, attributeFilter: ['data-darkmode', 'class', 'style'] });
	if (document.body) themeWatch.observe(document.body, { attributes: true, attributeFilter: ['class', 'style'] });
	systemDark.addEventListener('change', paintScheme);
	let scope,
		disconnected = false,
		onceMounted = root.isConnected,
		drawn = '',
		drawnDetail = '';
	const memory = {};
	let keyed = new Map();
	const linger = 8000;
	let names = new Map(),
		catalogKey = '',
		catalogRequest,
		regionsRequest;
	const name = (id) => names.get(id) || knownNames[id] || id || '—';
	nameMembers((id) => names.get(id) || '');
	const transient = (e) => /aborted|timed? ?out|network|xhr/i.test(e?.message || '');
	// While a package replaces the manager, rpcd answers a call to it with no data, or has no openweir
	// object until it loads the new one.
	const managerAway = (e) => transient(e) || /ubus code (?:4|5|10):|Object not found/.test(e?.message || '');
	// Plugin updates under way: the page's polls fail with their task's reads and wait with them.
	let replacing = 0;
	const tries = (e) => (/timed? ?out/i.test(e?.message || '') ? 2 : 6);
	const rereadable = new Set(['task', 'status', 'traffic', 'groups', 'live_groups', 'latencies', 'logs',
		'connections', 'environment', 'devices', 'custom_rules', 'network_preferences', 'plugin_check',
		'subscription_read', 'source_url', 'kernel_read', 'conflicts', 'rule_sets']);
	const call = async (method, args) => {
		for (let attempt = 1; ; attempt++) {
			try {
				return await invoke(method, args);
			} catch (e) {
				if (!transient(e) || !rereadable.has(method) || attempt >= tries(e) || disconnected) throw e;
				await delay(500 * attempt);
			}
		}
	};
	const rpc = async (method, args = {}) => {
		const v = await call(method, args);
		if ((v === 0 || v == null) && (method === 'groups' || method === 'latencies')) return {};
		if (!v || v.ok === false || (v.error && !('saved' in v || 'stage' in v)))
			throw new Error(v?.error || t('路由器未返回结果'));
		return v;
	};
	const notify = (message, tone = 'error', retry = null, within = null) => {
		if (disconnected) return;
		const status = tone === 'error' && within?.open && within.querySelector('.ow-modal-status');
		if (!status) return toast(String(message), '', { tone: tone === 'done' || tone === 'info' ? '' : 'error' });
		if (retry) status.replaceChildren(h('span', { class: 'ow-banner-text' }, String(message)), button(t('重试'), retry));
		else status.textContent = String(message);
		status.hidden = false;
	};
	function toast(title, text = '', { undo = null, seconds = 0, tone = '' } = {}) {
		if (disconnected) return;
		const said = title + '\n' + text;
		if (!undo) for (const old of toasts.querySelectorAll('.ow-toast:not([data-page])')) if (old.dataset.said === said) old.remove();
		const close = h('button', { type: 'button', 'aria-label': t('关闭') }, icon('x', 14, 2));
		const back = undo && h('button', { type: 'button', class: 'ow-link ow-toast-undo' }, t('撤销'));
		const failed = tone === 'error';
		const item = h('div', { class: 'ow-toast', role: failed ? 'alert' : 'status', 'data-tone': failed ? 'error' : null, 'data-page': undo ? route().page : null, 'data-said': undo ? null : said },
			h('span', { class: 'ow-toast-icon' }, icon(failed ? 'alert' : 'check', 14, 2.4)),
			h('div', {}, h('strong', {}, title), text && h('span', {}, text)), back, close);
		const remove = () => item.remove();
		close.addEventListener('click', remove);
		back?.addEventListener('click', async () => {
			remove();
			try {
				await undo();
			} catch (e) {
				if (e.name !== 'AbortError') notify(e.message);
			}
		});
		toasts.append(item);
		setTimeout(remove, (seconds || (failed ? 6 : undo ? 5 : 2)) * 1000);
	}
	const told = new Map();
	function keep(line, text, tone) {
		for (const [key, held] of keyed) if (held === line) told.set(key, { line, text, tone, until: Date.now() + linger });
	}
	function retell() {
		for (const [key, note] of told) {
			const line = keyed.get(key);
			if (note.until < Date.now() || note.line.textContent !== note.text) told.delete(key);
			else if (line && line !== note.line) {
				say(line, note.text, { tone: note.tone });
				note.line = line;
			}
		}
	}
	function report(control, error) {
		const shown = error?.shown,
			open = control?.closest('dialog[open]');
		if (shown?.isConnected && (!open || open.contains(shown))) return;
		const message = diagnosticMessage(error?.message ?? String(error)),
			line = control && feedbackFor(control);
		if (line?.isConnected) {
			say(line, message, { control });
			keep(line, message, 'error');
		} else notify(message, 'error', open && control.isConnected && !control.closest('.ow-modal-head') ? () => control.isConnected && control.click() : null, open);
	}
	function tell(keys, text, tone = 'error') {
		for (const key of [keys].flat()) {
			if (!keyed.has(key)) continue;
			const line = keyed.get(key);
			if (!line) return;
			if (line.isConnected) {
				say(line, text, { tone });
				return keep(line, text, tone);
			}
		}
		notify(text, tone);
	}
	function button(text, handler, cls = '') {
		const el = h('button', { type: 'button', class: cls }, text);
		el.addEventListener('click', async (ev) => {
			if (el.disabled || el.hasAttribute('aria-busy') || el.getAttribute('aria-disabled') === 'true' || held(el)) {
				ev.preventDefault();
				return;
			}
			const line = feedbackFor(el);
			if (line && !line.contains(el) && !line.classList.contains('ow-blocking')) hush(line);
			const status = el.closest('dialog')?.querySelector('.ow-modal-status');
			if (status) {
				status.hidden = true;
				status.textContent = '';
			}
			el.setAttribute('aria-busy', 'true');
			el.setAttribute('aria-disabled', 'true');
			try {
				await handler(ev);
			} catch (e) {
				if (e.name !== 'AbortError') report(el, e);
			} finally {
				el.removeAttribute('aria-busy');
				el.removeAttribute('aria-disabled');
			}
		});
		return el;
	}
	function refocus(scope, key) {
		const active = document.activeElement;
		if (!key || (active && active !== document.body) || root.querySelector('dialog[open]')) return;
		scope.querySelector('[data-focus-key="' + CSS.escape(key) + '"]')?.focus({ preventScroll: true });
	}
	const held = (el) => {
		const d = el.closest('dialog.ow-modal');
		return !!d && el.closest('.ow-modal-foot, .ow-modal-head') !== null && !!d.querySelector('.ow-modal-foot [aria-busy="true"]') && !el.hasAttribute('aria-busy');
	};
	let saying = 0;
	function dialogHead(d, { title, description = '', steps = null, back = null, question = false }) {
		const said = description && h('p', { id: 'ow-said-' + ++saying }, description);
		if (said) d.setAttribute('aria-describedby', said.id);
		else d.removeAttribute('aria-describedby');
		const text = h('div', {}, h('h2', { tabindex: '-1' }, title),
			steps && h('div', { class: 'ow-steps' },
				h('span', { 'aria-hidden': 'true' }, ...Array.from({ length: steps.of }, (_, i) => h('i', { class: i < steps.at ? 'on' : null }))),
				h('span', {}, t('第 {at} 步，共 {total} 步', { at: steps.at, total: steps.of }) + (steps.name ? ' · ' + steps.name : ''))),
			said);
		const head = h('div', { class: 'ow-modal-head' });
		if (back) {
			const b = button('', back, 'ow-back');
			b.append(icon('back', 16, 2));
			b.setAttribute('aria-label', t('返回'));
			head.append(b);
		}
		head.append(text);
		if (!question) {
			const close = button('', () => d.close(), 'ow-close');
			close.append(icon('x', 16, 2));
			close.setAttribute('aria-label', t('关闭'));
			head.append(close);
		}
		d.setAttribute('aria-label', title);
		return head;
	}
	function dialog(title, body, { description = '', size = '', steps = null, back = null, question = false } = {}) {
		const opener = document.activeElement,
			openerKey = opener?.dataset?.focusKey;
		const d = h('dialog', { class: 'ow-modal' + (size ? ' ow-' + size : '') });
		const grip = h('div', { class: 'ow-sheet-grip', 'aria-hidden': 'true' });
		let head = dialogHead(d, { title, description, steps, back, question });
		d.append(grip, head, watchBody(h('div', { class: 'ow-modal-body' }, h('p', { class: 'ow-modal-status', role: 'alert', hidden: true }), body)));
		d.grip = grip;
		d.head = (options) => {
			const held = head.contains(document.activeElement);
			const next = dialogHead(d, { title, ...options });
			head.replaceWith(next);
			head = next;
			if (held) (next.querySelector('.ow-back') || next.querySelector('h2')).focus();
			requestAnimationFrame(() => {
				const at = document.activeElement;
				if (d.open && (!at || at === document.body || !d.contains(at))) next.querySelector('h2')?.focus();
			});
		};
		d.setAttribute('autofocus', '');
		d.tabIndex = -1;
		root.append(d);
		const busy = () => !!d.querySelector('.ow-modal-foot [aria-busy="true"]');
		d.addEventListener('cancel', (e) => {
			if (busy()) e.preventDefault();
		});
		d.addEventListener('close', () => {
			d.remove();
			if (openerKey && !opener.isConnected) refocus(main, openerKey);
		}, { once: true });
		d.showModal();
		d.focus();
		const opened = performance.now(),
			outside = (e) => {
				if (e.target !== d) return false;
				const r = d.getBoundingClientRect();
				return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
			};
		let pressed = false;
		d.addEventListener('pointerdown', (e) => {
			pressed = outside(e) && performance.now() - opened > 400;
		});
		d.addEventListener('click', (e) => {
			if (pressed && outside(e) && !busy()) d.dispatchEvent(new Event('cancel', { cancelable: true })) && d.close();
			pressed = false;
		});
		grip.addEventListener('pointerdown', (e) => {
			const from = e.clientY;
			grip.setPointerCapture(e.pointerId);
			const move = (m) => {
				d.style.translate = '0 ' + Math.max(0, m.clientY - from) + 'px';
			};
			const end = (u) => {
				grip.removeEventListener('pointermove', move);
				grip.removeEventListener('pointerup', end);
				grip.removeEventListener('pointercancel', end);
				d.style.translate = '';
				if (u.type === 'pointerup' && u.clientY - from > 80 && !busy() && d.dispatchEvent(new Event('cancel', { cancelable: true }))) d.close();
			};
			grip.addEventListener('pointermove', move);
			grip.addEventListener('pointerup', end);
			grip.addEventListener('pointercancel', end);
		});
		return d;
	}
	function watchBody(body) {
		const look = () => {
			const more = body.scrollTop + body.clientHeight < body.scrollHeight - 1;
			if (more !== body.hasAttribute('data-more')) body.toggleAttribute('data-more', more);
		};
		body.addEventListener('scroll', look, { passive: true });
		new ResizeObserver(look).observe(body);
		new MutationObserver(look).observe(body, { childList: true, subtree: true });
		look();
		return body;
	}
	const foot = (...buttons) => h('div', { class: 'ow-modal-foot' }, ...buttons);
	function swap(within, { title, description = '', question = false, content }) {
		const kept = [...within.childNodes],
			asker = document.activeElement,
			named = within.getAttribute('aria-label'),
			described = within.getAttribute('aria-describedby');
		let settle;
		const ended = new Promise((resolve) => (settle = resolve));
		const back = (value = false) => {
			within.replaceChildren(...kept);
			within.removeAttribute('data-asking');
			within.setAttribute('aria-label', named);
			if (described) within.setAttribute('aria-describedby', described);
			else within.removeAttribute('aria-describedby');
			within.removeEventListener('cancel', esc);
			(asker?.isConnected ? asker : within).focus();
			settle(value);
		};
		const esc = (e) => {
			e.preventDefault();
			if (!within.querySelector('.ow-modal-foot [aria-busy="true"]')) back();
		};
		within.addEventListener('cancel', esc);
		within.toggleAttribute('data-asking', question);
		within.replaceChildren(
			within.grip || h('div', { class: 'ow-sheet-grip', 'aria-hidden': 'true' }),
			dialogHead(within, { title, description, question }),
			watchBody(h('div', { class: 'ow-modal-body' }, h('p', { class: 'ow-modal-status', role: 'alert', hidden: true }), ...content(back))),
		);
		within.focus();
		return { back, ended, settle };
	}
	function confirm(title, text, label, handler, { tone = 'danger', detail = null, later = t('取消'), size = 's', question = true, stay = false, within = null } = {}) {
		let accepted = false;
		const act = (done) => button(label, async () => {
			accepted = (await handler()) !== false;
			done();
		}, tone === 'danger' ? 'ow-danger' : 'ow-primary');
		if (within) {
			const view = swap(within, { title, description: text, question: true, content: (back) => [detail, foot(button(later, () => back()), act(() => (stay ? view.back(accepted) : within.close())))] });
			within.addEventListener('close', () => view.settle(accepted), { once: true });
			return view.ended;
		}
		const body = h('div', { class: 'ow-stack' });
		const d = dialog(title, body, { description: text, size, question });
		body.append(...[detail, foot(button(later, () => d.close()), act(() => d.close()))].filter(Boolean));
		return new Promise((resolve) => d.addEventListener('close', () => resolve(accepted), { once: true }));
	}
	const openMenus = new Map();
	const menuKey = (b) => b.getAttribute('aria-label') || b.textContent.trim();
	const triggers = (within, key) => [...within.querySelectorAll('[aria-haspopup="menu"]')].filter((b) => menuKey(b) === key);
	function menu(label, items, { trigger = null } = {}) {
		const t = trigger || h('button', { type: 'button', class: 'ow-more' }, icon('more', 16, 2.6));
		if (!trigger) t.setAttribute('aria-label', label);
		t.setAttribute('aria-haspopup', 'menu');
		t.setAttribute('aria-expanded', 'false');
		let list = null, point = null;
		const close = (refocus = true) => {
			if (!list) return;
			openMenus.delete(close);
			list.remove();
			list = null;
			t.setAttribute('aria-expanded', 'false');
			document.removeEventListener('pointerdown', away, true);
			window.removeEventListener('scroll', drop, true);
			window.removeEventListener('resize', drop);
			if (refocus) t.focus({ preventScroll: true });
		};
		const away = (e) => {
			if (list && !list.contains(e.target) && !t.contains(e.target)) close(false);
		};
		const place = () => {
			if (!list) return;
			const m = list.getBoundingClientRect();
			if (point) {
				list.style.top = Math.max(8, point.y + m.height <= innerHeight - 8 ? point.y : point.y - m.height) + 'px';
				list.style.left = Math.max(8, Math.min(point.x, innerWidth - 8 - m.width)) + 'px';
				return;
			}
			const r = t.getBoundingClientRect();
			if (r.bottom < 0 || r.top > innerHeight) return close(false);
			const below = r.bottom + 6 + m.height <= innerHeight - 8;
			list.style.top = (below ? r.bottom + 6 : Math.max(8, r.top - 6 - m.height)) + 'px';
			list.style.left = Math.max(8, Math.min(r.right - m.width, innerWidth - 8 - m.width)) + 'px';
		};
		const drop = (e) => {
			if (list?.contains(e?.target)) return;
			if (point) close(false);
			else place();
		};
		t.addEventListener('click', () => {
			if (list) return close();
			point = null;
			open();
		});
		t.openAt = (x, y) => {
			close(false);
			point = { x, y };
			open();
		};
		function open() {
			if (t.getAttribute('aria-disabled') === 'true' || t.disabled) return;
			list = h('div', { class: 'ow-menu', role: 'menu', 'aria-label': label });
			for (const item of typeof items === 'function' ? items() : items) {
				if (!item) continue;
				if (item === '-') {
					list.append(h('hr'));
					continue;
				}
				const [text, run, opts = {}] = item;
				const role = opts.on != null ? 'menuitemcheckbox' : opts.checked == null ? 'menuitem' : 'menuitemradio';
				const b = h('button', { type: 'button', role, class: opts.danger ? 'ow-quiet-danger' : null, tabIndex: -1 }, text);
				if (opts.checked != null) {
					b.setAttribute('aria-checked', String(!!opts.checked));
					if (opts.checked) b.append(icon('check', 16, 2));
				}
				if (opts.on != null) {
					b.setAttribute('aria-checked', String(!!opts.on));
					b.append(h('span', { class: 'ow-switch ow-menu-switch', 'aria-checked': String(!!opts.on), 'aria-hidden': 'true' }));
				}
				if (opts.note) b.append(h('small', {}, opts.note));
				if (opts.disabled) b.setAttribute('aria-disabled', 'true');
				b.addEventListener('click', async () => {
					if (opts.disabled) return;
					close();
					try {
						await run();
					} catch (e) {
						if (e.name !== 'AbortError') report(t, e);
					}
				});
				list.append(b);
			}
			list.addEventListener('keydown', (e) => {
				const enabled = [...list.querySelectorAll('button:not([aria-disabled="true"])')];
				const at = enabled.indexOf(document.activeElement);
				const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: enabled.length - 1 }[e.key];
				if (to != null) {
					e.preventDefault();
					enabled[(to + enabled.length) % enabled.length]?.focus();
				} else if (e.key === 'Escape') {
					e.preventDefault();
					e.stopPropagation();
					close();
				} else if (e.key === 'Tab') {
					close();
				}
			});
			(t.closest('dialog[open]') || root).append(list);
			openMenus.set(close, t);
			place();
			const alive = () => {
				if (!list) return;
				if (!t.isConnected) return close(false);
				requestAnimationFrame(alive);
			};
			requestAnimationFrame(alive);
			t.setAttribute('aria-expanded', 'true');
			document.addEventListener('pointerdown', away, true);
			window.addEventListener('scroll', drop, true);
			window.addEventListener('resize', drop);
			list.querySelector('button:not([aria-disabled="true"])')?.focus({ preventScroll: true });
		}
		t.addEventListener('keydown', (e) => {
			if (e.key === 'ArrowDown' && !list) {
				e.preventDefault();
				t.click();
			}
		});
		return t;
	}
	function go(page, detail = '') {
		const dest = '#' + page + (detail ? '/' + encodeURIComponent(detail) : '');
		if (location.hash === dest) render();
		else location.hash = dest;
	}
	const storageKey = 'openweir.pending.' + location.pathname;
	function track(ids) {
		try {
			sessionStorage.setItem(storageKey, JSON.stringify(ids.slice(-32)));
		} catch (_) {}
	}
	function pending() {
		try {
			return JSON.parse(sessionStorage.getItem(storageKey)) || [];
		} catch (_) {
			return [];
		}
	}
	async function run(method, args = {}, onAccepted) {
		if (method !== 'plugin_update') return follow(method, args, onAccepted);
		replacing++;
		try {
			return await follow(method, args, onAccepted);
		} finally {
			replacing--;
		}
	}
	async function follow(method, args, onAccepted) {
		let accepted;
		try {
			accepted = await rpc(method, args);
		} catch (e) {
			if (!transient(e) || !['start', 'stop', 'mode'].includes(method)) throw e;
			await delay(1500);
			return {};
		}
		onAccepted?.();
		if (!accepted.task || accepted.task.startsWith('intent-')) return accepted;
		const id = accepted.task;
		track([...new Set([...pending(), id])]);
		let failedSince;
		for (let pause = 250; !disconnected; pause = Math.min(1600, pause + 150)) {
			await delay(pause);
			let info;
			try {
				info = await rpc('task', { task: id });
				failedSince = undefined;
			} catch (e) {
				if (!managerAway(e) || disconnected) throw e;
				failedSince ??= Date.now();
				if (Date.now() - failedSince >= 120000) throw e;
				continue;
			}
			if (info.stage === 'running') continue;
			track(pending().filter((x) => x !== id));
			if (info.stage !== 'done') {
				const failure = new Error(info.result?.error || info.error || t('任务未完成'));
				if (method === 'subscription_write') {
					failure.provider = info.result?.provider;
					failure.tls = info.result?.tls;
				}
				throw failure;
			}
			return info.result?.ok === true ? info.result.data : info.result;
		}
		throw new DOMException(t('已离开页面'), 'AbortError');
	}
	async function render() {
		scope?.abort();
		const controller = new AbortController();
		scope = controller;
		const { page, detail } = route();
		const tab = under[page] || page;
		paintScheme();
		for (const a of items.querySelectorAll('a')) {
			if (a.dataset.page === tab) a.setAttribute('aria-current', 'page');
			else a.removeAttribute('aria-current');
		}
		if (tab === 'connections') items.querySelector('a[data-page="connections"]').href = '#' + page;
		const pill = items.querySelector('a[aria-current]');
		if (pill && drawn !== page && items.scrollWidth > items.clientWidth) {
			const r = pill.getBoundingClientRect(), row = items.getBoundingClientRect();
			if (r.left < row.left) items.scrollLeft -= row.left - r.left + 16;
			else if (r.right > row.right) items.scrollLeft += r.right - row.right + 16;
		}
		main.setAttribute('aria-busy', 'true');
		const moving = drawn !== page;
		if (moving && main.firstChild) main.inert = true;
		const slow = setTimeout(() => {
			if (controller.signal.aborted || !moving) return;
			pane.setAttribute('data-loading', '');
			if (!main.firstChild) main.replaceChildren(h('div', { class: 'ow-page-loading' }, h('span', { class: 'ow-spinner', 'aria-hidden': 'true' }), t('正在加载…')));
		}, 300);
		try {
			// Activity and 设置 do not need the subscriptions, so a list the router cannot read leaves them usable.
			const [status, sourceList] = await Promise.all([
				rpc('status'),
				rpc('subscription_read', { action: 'list', args: {} }).catch((e) => {
					if (tab !== 'connections' && tab !== 'settings') throw e;
					return { failed: e };
				}),
			]);
			if (controller.signal.aborted) return;
			status.intent = status.saved;
			const sources = sourceList.data || [];
			countPending(sources);
			const lines = new Map();
			const ui = {
				h,
				rpc,
				run,
				go,
				dialog,
				foot,
				confirm,
				swap,
				menu,
				toast,
				notify,
				report,
				tell,
				feedback: (scope, key, { assertive = false, covered = false } = {}) => {
					const line = feedback(scope, assertive);
					if (assertive) line.classList.add('ow-blocking');
					if (key) lines.set(key, covered ? null : line);
					return line;
				},
				name,
				button,
				memory,
				page,
				detail,
				status,
				sources,
				sourcesFailed: !!sourceList.failed,
				signal: controller.signal,
				refresh: async () => route().page === page && render(),
				write,
				savePolicy: (edit) => write((saved) => run('policy', { revision: saved.revision, policy: edit(saved.policy || {}) })),
			};
			let kernelState;
			ui.kernelStatus = () => kernelState ||= rpc('kernel_read', { action: 'status' });
			ui.catalog = async () => {
				const source = status.intent.source;
				const selectedKernel = (await ui.kernelStatus()).selected || '';
				const pool = [source, ...(status.intent.pool || [])].filter((id) => sources.some((s) => s.source === id && s.ready));
				const key = JSON.stringify([
					selectedKernel, source, pool,
					sources.map((x) => [x.source, x.generation, x.epoch]),
					status.intent.policy?.plan_id, status.intent.policy?.plans, status.places,
					status.intent.mode, status.intent.policy?.exits, status.intent.policy?.mesh, memory.warp,
				]);
				if (catalogKey !== key) {
					catalogKey = key;
					names = new Map();
					const primary = sources.find((s) => s.source === source);
					catalogRequest = Promise.all([rpc('routing', {}), ...pool.map((id) => pages({ rpc }, id, 'nodes'))])
						.then(([view, ...lists]) => {
							const seen = new Set();
							const nodes = lists.flat().filter((n) => !seen.has(n.id) && seen.add(n.id));
							const g = (view.groups || []).map((x) => ({ ...x, name: x.id.startsWith('region:') ? region(x.id.slice(7))?.name || x.name : x.name, members: x.members || [] }));
							const warp = view.warp || {};
							if (primary?.local && !g.length)
								g.unshift({
									id: '@default',
									name: t('默认代理'),
									kind: 'selector',
									members: [...nodes.map((n) => n.id), ...(warp.ready ? [WARP] : [])],
								});
							if (catalogKey === key) names = new Map([...nodes, ...g].map((x) => [x.id, nodeLabel(x.name)]));
							return { nodes, groups: g, primary, scope: view.scope, warp, auto: view.global_auto || '' };
						})
						.catch((e) => {
							if (catalogKey === key) catalogKey = '';
							throw e;
						});
				}
				return catalogRequest;
			};
			ui.poll = (callback, interval = 3500) => {
				let timer;
				const tick = async () => {
					if (controller.signal.aborted) return;
					if (!document.hidden) {
						try {
							await callback();
						} catch (e) {
							if (!controller.signal.aborted && !(replacing && managerAway(e))) notify(diagnosticMessage(e.message));
						}
					}
					if (!controller.signal.aborted) timer = setTimeout(tick, interval);
				};
				timer = setTimeout(tick, interval);
				controller.signal.addEventListener('abort', () => clearTimeout(timer), { once: true });
			};
			const settings = (saved) => JSON.stringify({ ...saved, revision: 0, choices: null, follow: null });
			ui.watch = ({ each, steady } = {}, interval = 2500) => ui.poll(async () => {
				const st = await rpc('status');
				if (controller.signal.aborted) return;
				each?.(st);
				const placed = st.places !== status.places;
				if (placed || st.phase !== status.phase || settings(st.saved) !== settings(status.saved) || String(st.repair || '') !== String(status.repair || '')) {
					if (!root.querySelector('dialog[open]')) {
						if (placed) regionsRequest = null;
						await render();
					}
					return;
				}
				status.saved.revision = st.saved.revision;
				status.saved.choices = st.saved.choices;
				status.saved.follow = st.saved.follow;
				await steady?.(st);
			}, interval);
			await (regionsRequest ||= loadRegions(rpc).catch(() => (regionsRequest = null)));
			if (controller.signal.aborted) return;
			const content = await views[page][1](ui);
			if (controller.signal.aborted) return;
			if (sourceList.failed)
				content.querySelector('.ow-page-head')?.after(h('div', { class: 'ow-banner ow-sm', 'data-tone': 'error', role: 'alert' },
					h('span', { class: 'ow-banner-text' }, t('订阅列表读取失败：{error}', { error: diagnosticMessage(sourceList.failed.message) })), button(t('重试'), render)));
			const focused = document.activeElement,
				focusKey = drawn === page && main.contains(focused) ? focused.dataset.focusKey : '';
			const again = drawn === page && drawnDetail === detail,
				reopen = [...openMenus].filter(([, b]) => main.contains(b)).map(([close, b]) => {
					const at = [again && menuKey(b), triggers(main, menuKey(b)).indexOf(b)];
					close(false);
					return at;
				}),
				item = reopen.length && focused?.closest?.('.ow-menu') ? focused.textContent : '';
			keyed = lines;
			retell();
			pane.classList.toggle('ow-flush', page === 'overview');
			main.replaceChildren(content);
			if (drawn && moving) for (let el = pane; el; el = el.parentElement) el.scrollTop = 0;
			drawn = page;
			drawnDetail = detail;
			refocus(content, focusKey);
			for (const [key, at] of reopen) if (key) triggers(content, key)[at]?.click();
			if (item) [...root.querySelectorAll('.ow-menu [role^="menuitem"]')].find((b) => b.textContent === item)?.focus({ preventScroll: true });
			ui.afterRender?.();
		} catch (e) {
			if (!controller.signal.aborted) {
				keyed = new Map();
				drawn = '';
				pane.classList.remove('ow-flush');
				main.replaceChildren(emptyState({ icon: 'alert', title: t('无法加载页面'), text: diagnosticMessage(e.message), action: button(t('重试'), render, 'ow-primary') }));
			}
		} finally {
			clearTimeout(slow);
			if (!controller.signal.aborted) {
				main.setAttribute('aria-busy', 'false');
				main.inert = false;
				pane.removeAttribute('data-loading');
			}
		}
	}
	let writing = Promise.resolve();
	function write(change) {
		const next = writing.then(async () => change((await rpc('status')).saved));
		writing = next.catch(() => {});
		return next;
	}
	function changePage() {
		for (const d of root.querySelectorAll('dialog[open]')) d.close();
		for (const close of [...openMenus.keys()]) close(false);
		const now = route().page;
		for (const item of toasts.querySelectorAll('.ow-toast[data-page]')) if (item.dataset.page !== now) item.remove();
		render();
	}
	window.addEventListener('hashchange', changePage);
	const observer = new MutationObserver(() => {
		if (root.isConnected && !onceMounted) {
			onceMounted = true;
			fit();
			render();
		}
		else if (!root.isConnected && onceMounted) dispose();
	});
	observer.observe(document.documentElement, { childList: true, subtree: true });
	function dispose() {
		disconnected = true;
		scope?.abort();
		observer.disconnect();
		themeWatch.disconnect();
		fitWatch.disconnect();
		document.removeEventListener('load', styled, true);
		window.removeEventListener('resize', fit);
		systemDark.removeEventListener('change', paintScheme);
		window.removeEventListener('hashchange', changePage);
	}
	if (onceMounted) {
		fit();
		render();
	}
	async function restoreTasks() {
		for (const id of pending()) {
			try {
				const task = await rpc('task', { task: id });
				if (task.stage !== 'running') {
					track(pending().filter((x) => x !== id));
					if (task.stage !== 'done') notify(diagnosticMessage(task.error) || t('上次任务未完成'));
					else render();
				}
			} catch (_) {
				track(pending().filter((x) => x !== id));
			}
		}
		if (!disconnected && pending().length) setTimeout(restoreTasks, 2000);
	}
	if (pending().length) restoreTasks();
	return dispose;
}
