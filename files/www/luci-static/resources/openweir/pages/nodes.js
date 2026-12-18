import { h, icon, nodeLabel, pages, regionFlag, latencyTone, protocolNames } from '../dom.js';
import { regionOf } from '../regions.js';
import { t } from '../i18n.js';
import { write } from './sources.js';
import { protocols, protocolOf, fieldNames, visibleFields, isRequired, initialValues, settled, documentOf, settingsFromDocument } from '../protocols.js';

// A subscription's nodes, as its row opens to them and its details list them: the flag, the name over
// the protocol, and the latency at the end. A node opens its settings.
export async function nodesOf(u, source, fresh = false) {
	const cache = (u.memory.nodes ||= new Map());
	if (fresh || !cache.has(source)) {
		const [list, speeds] = await Promise.all([pages(u, source, 'nodes'), u.rpc('latencies', { source }).catch(() => ({}))]);
		cache.set(source, { list, speeds });
	}
	return cache.get(source);
}
export const nodeRoute = (source, id) => 'node:' + source + ':' + id;
function latency(sample, untested) {
	if (sample?.latency) return h('span', { class: 'ow-latency', 'data-tone': latencyTone(sample) }, sample.latency.delay_ms + ' ms');
	if (sample?.error && sample.error !== 'not_applicable') return h('span', { class: 'ow-latency', 'data-tone': 'bad' }, t('超时'));
	return h('span', { class: 'ow-latency ow-muted' }, untested ? t('不支持') : '');
}
// The rows of nodes, fastest first when the page sorts them, fifty at a time.
export function nodeRows(u, source, { list, speeds }, sorted) {
	const ms = (n) => speeds[n.id]?.latency?.delay_ms ?? Infinity;
	const shown = sorted ? [...list].sort((a, b) => ms(a) - ms(b)) : list;
	const box = h('div', { class: 'ow-node-rows' });
	const row = (n) => {
		const place = regionOf(n.name, n.id);
		const b = h('button', { type: 'button', class: 'ow-node-row', 'data-node': n.id },
			regionFlag(place) || h('span', { class: 'ow-flag-space' }),
			h('span', { class: 'ow-node-text' }, h('strong', {}, nodeLabel(n.name)),
				h('small', {}, [protocolNames[n.protocol] || protocolOf(n.protocol).label || n.protocol, n.edited && t('已修改')].filter(Boolean).join(' · '))),
			latency(speeds[n.id], n.tcp_probe === false && !speeds[n.id]));
		b.addEventListener('click', () => u.go('subscriptions', nodeRoute(source, n.id)));
		return b;
	};
	let at = 0;
	const more = () => {
		const next = shown.slice(at, at + 50);
		at += next.length;
		box.append(...next.map(row));
		if (at < shown.length) {
			const rest = u.button(t('再显示 {n} 个', { n: Math.min(50, shown.length - at) }), () => {
				rest.remove();
				more();
			}, 'ow-link ow-node-more');
			box.append(rest);
		}
	};
	if (!shown.length) box.append(h('p', { class: 'ow-muted ow-node-empty' }, t('没有节点')));
	else more();
	return box;
}

// 测速: every node of the subscription, in use or not. The router measures the ones the running core
// has through the proxy and the rest directly, and keeps each result with the time it was taken.
export async function testSource(u, s) {
	const name = s.name || t('订阅');
	const { list } = await nodesOf(u, s.source);
	const ids = list.map((n) => n.id).slice(0, 4096);
	if (!ids.length) return u.toast(t('「{name}」没有可测的节点', { name }), '', { tone: 'error' });
	try {
		await u.run('test_nodes', { source: s.source, args: { nodes: ids } });
	} catch (e) {
		if (e.message === 'context canceled' || e.name === 'AbortError') return;
		throw e;
	}
	const fresh = await nodesOf(u, s.source, true);
	const answered = ids.map((id) => fresh.speeds[id]).filter((x) => x?.latency);
	const silent = ids.filter((id) => fresh.speeds[id]?.error && fresh.speeds[id].error !== 'not_applicable').length;
	const best = answered.reduce((low, x) => Math.min(low, x.latency.delay_ms), Infinity);
	u.toast(t('「{name}」测速完成', { name }), [Number.isFinite(best) && t('最快 {ms} ms', { ms: best }), silent && t('{n} 个超时', { n: silent })].filter(Boolean).join(' · '));
}

const sections = [['auth', t('认证')], ['transport', t('传输')], ['tls', 'TLS'], ['advanced', t('高级')]];
const fieldLabel = (f) => f.label || fieldNames[f.key] || f.key;
const choiceLabel = (f, value) => f.labels?.[value] ?? (value === '' ? t('默认') : value);
// A field's control: text, a secret behind an eye, a number, a choice, a switch, a list or lines.
function control(u, f, value, change) {
	if (f.kind === 'toggle') {
		const b = h('button', { type: 'button', class: 'ow-switch', role: 'switch', 'aria-checked': String(value === true), 'aria-label': fieldLabel(f) });
		b.addEventListener('click', () => {
			const on = b.getAttribute('aria-checked') !== 'true';
			b.setAttribute('aria-checked', String(on));
			change(on);
		});
		return b;
	}
	if (f.kind === 'choice') {
		const options = [...(f.options || [])];
		if (value && !options.includes(value)) options.push(value);
		const el = h('select', {}, ...options.map((o) => h('option', { value: o }, choiceLabel(f, o))));
		el.value = value ?? '';
		el.addEventListener('change', () => change(el.value));
		return el;
	}
	if (f.kind === 'multiline') {
		const el = h('textarea', { rows: 4, spellcheck: false, class: 'ow-mono' }, value ?? '');
		el.addEventListener('input', () => change(el.value));
		return el;
	}
	const el = h('input', { type: f.kind === 'number' ? 'number' : f.kind === 'secret' ? 'password' : 'text', value: value ?? '', autocomplete: 'off', spellcheck: false });
	if (f.kind === 'number') el.inputMode = 'numeric';
	if (f.kind === 'list') el.placeholder = t('用逗号分隔');
	el.addEventListener('input', () => change(el.value));
	if (f.kind !== 'secret') return el;
	const eye = h('button', { type: 'button', class: 'ow-eye', 'aria-label': t('显示{label}', { label: fieldLabel(f) }), 'aria-pressed': 'false' }, icon('eye', 16));
	eye.addEventListener('click', () => {
		const shown = el.type === 'text';
		el.type = shown ? 'password' : 'text';
		eye.setAttribute('aria-pressed', String(!shown));
	});
	return h('span', { class: 'ow-password' }, el, eye);
}
const row = (label, control, required) => {
	const input = control.matches('input, select, textarea') ? control : control.querySelector('input, select, textarea');
	if (input) input.required = !!required;
	return h(input ? 'label' : 'div', { class: 'ow-field' }, h('span', {}, label), control);
};

// A node's settings, over the page: #subscriptions/node:<subscription>:<node> for a node of a
// subscription, #subscriptions/new:<protocol> for one added by hand. A subscription's node keeps its
// name; its changes stay on the router through updates until 还原. A node added by hand can be deleted.
export async function nodePage(u, detail) {
	const fresh = detail.startsWith('new:');
	// A subscription's ID may hold a colon, as local:manual does: the node is what follows a known one.
	const s = fresh ? null : (u.sources || []).find((x) => detail.startsWith('node:' + x.source + ':'));
	const [source, id] = s ? [s.source, detail.slice(6 + s.source.length)] : ['', ''];
	let found = null;
	if (!fresh) {
		if (!s) {
			history.replaceState(history.state, '', '#subscriptions');
			return null;
		}
		const r = await u.rpc('subscription_read', { action: 'node', args: { source, node: id } }).catch(() => null);
		found = r?.ok === false ? null : r?.data ?? r;
		if (!found?.document) {
			history.replaceState(history.state, '', '#subscriptions/' + encodeURIComponent('source:' + source));
			return null;
		}
	}
	const manual = fresh || !!found.manual;
	let settings = found ? settingsFromDocument(JSON.stringify(found.document)) : { name: '', protocol: protocolOf(detail.slice(4)).id, server: '', port: '', values: {} };
	if (fresh) settings.values = initialValues(protocolOf(settings.protocol));
	const back = s ? 'source:' + source : fresh ? 'add' : '';
	const backLink = h('a', { class: 'ow-button ow-sm ow-back-link', href: '#subscriptions' + (back ? '/' + encodeURIComponent(back) : '') }, icon('back', 14, 2), s ? s.name || t('订阅') : fresh ? t('添加订阅') : t('订阅'));
	const title = h('h1', {}, fresh ? t('添加 {protocol} 节点', { protocol: protocolOf(settings.protocol).label }) : nodeLabel(settings.name));
	const name = h('input', { type: 'text', value: settings.name, maxlength: 128, required: true, autocomplete: 'off', readonly: !manual });
	const server = h('input', { type: 'text', value: settings.server, required: true, autocomplete: 'off', spellcheck: false, class: 'ow-mono', placeholder: 'example.com' });
	const port = h('input', { type: 'number', value: settings.port, required: true, min: 1, max: 65535, inputMode: 'numeric', placeholder: '443' });
	const kind = h('select', { 'aria-label': t('协议') }, ...protocols.map((p) => h('option', { value: p.id }, p.label)));
	kind.value = settings.protocol;
	kind.disabled = !manual;
	const basics = h('div', { class: 'ow-card ow-form-card' });
	const groups = h('div', { class: 'ow-stack ow-node-sections' });
	const form = h('form', { class: 'ow-node-form' }, basics, groups);
	function draw() {
		const protocol = protocolOf(settings.protocol);
		basics.replaceChildren(row(t('协议'), kind), row(t('名称'), name, manual),
			...(protocol.address === false ? [] : [row(t('服务器地址'), server, true), row(t('端口'), port, true)]));
		const shown = visibleFields(protocol, settings.values);
		groups.replaceChildren(...sections.map(([key, label]) => {
			const list = shown.filter((f) => f.section === key);
			if (!list.length) return null;
			return h('section', { class: 'ow-stack ow-node-section', 'aria-label': label }, h('h3', { class: 'ow-account-label' }, label),
				h('div', { class: 'ow-card ow-form-card' }, ...list.map((f) => row(fieldLabel(f), control(u, f, settings.values[f.key], (value) => {
					const before = settings.values;
					const next = { ...before, [f.key]: value, ...(f.implies?.({ ...before, [f.key]: value }) || {}) };
					settings.values = settled(protocol, before, next);
					const keys = (values) => visibleFields(protocol, values).map((x) => x.key).join();
					if (keys(before) !== keys(settings.values) || f.implies) redraw();
				}), isRequired(f, settings.values)))));
		}));
	}
	// A change that shows or hides fields redraws them, keeping the focus on the field changed.
	function redraw() {
		const label = document.activeElement?.closest('.ow-field')?.firstChild?.textContent;
		draw();
		const again = [...groups.querySelectorAll('.ow-field')].find((el) => el.firstChild?.textContent === label);
		again?.querySelector('input, select, textarea, button')?.focus({ preventScroll: true });
	}
	kind.addEventListener('change', () => {
		const protocol = protocolOf(kind.value);
		settings = { ...settings, protocol: protocol.id, values: initialValues(protocol), saved: undefined };
		if (fresh) title.textContent = t('添加 {protocol} 节点', { protocol: protocol.label });
		draw();
	});
	draw();
	const documentNow = () => JSON.parse(documentOf({ ...settings, name: name.value, server: server.value, port: port.value }));
	const save = u.button(fresh ? t('添加') : t('保存'), async () => {
		if (!form.reportValidity()) return;
		let into = source;
		try {
			if (fresh) {
				const r = await write(u, 'add_node', { document: documentNow(), name: t('手动添加的节点') });
				into = r?.source || '';
				u.toast(t('已添加节点'), nodeLabel(name.value.trim()));
				history.replaceState(history.state, '', '#subscriptions' + (into ? '/' + encodeURIComponent('source:' + into) : ''));
			} else {
				await write(u, 'edit_node', { source, node: id, document: documentNow() });
				u.toast(t('已保存节点'), nodeLabel(name.value.trim()));
				history.replaceState(history.state, '', '#subscriptions/' + encodeURIComponent('source:' + source));
			}
		} catch (e) {
			if (e.name === 'AbortError') throw e;
			return u.toast(fresh ? t('没有添加节点') : t('没有保存'), e.message, { tone: 'error' });
		}
		u.memory.nodes?.delete(into);
		await u.refresh();
	}, 'ow-primary');
	form.addEventListener('submit', (e) => {
		e.preventDefault();
		save.click();
	});
	const copy = async () => {
		try {
			await navigator.clipboard.writeText(JSON.stringify(documentNow(), null, 2));
			u.toast(t('已复制节点信息'));
		} catch (_) {
			u.toast(t('无法访问剪贴板'), '', { tone: 'error' });
		}
	};
	const restore = () => u.confirm(t('还原「{name}」？', { name: nodeLabel(settings.name) }), t('改回订阅里的设置，这个节点上的修改会丢掉。'), t('还原'), async () => {
		await write(u, 'restore_node', { source, node: id });
		u.memory.nodes?.delete(source);
		u.toast(t('已还原节点'), nodeLabel(settings.name));
		await u.refresh();
	}, { tone: 'primary' });
	const remove = async () => {
		const kept = found.document;
		await write(u, 'remove_node', { source, node: id });
		u.memory.nodes?.delete(source);
		history.replaceState(history.state, '', '#subscriptions');
		u.toast(t('已删除「{name}」', { name: nodeLabel(settings.name) }), '', { undo: async () => {
			await write(u, 'add_node', { document: kept, name: s?.name || t('手动添加的节点') });
			u.memory.nodes?.delete(source);
			await u.refresh();
		} });
		await u.refresh();
	};
	const more = !fresh && u.menu(t('「{name}」的更多操作', { name: nodeLabel(settings.name) }), () => [
		[t('复制节点信息'), copy],
		found.edited && !manual && [t('还原…'), restore],
		manual && '-',
		manual && [t('删除'), remove, { danger: true }],
	]);
	const head = h('div', { class: 'ow-page-head' },
		h('div', { class: 'ow-page-title' }, backLink, title),
		h('div', { class: 'ow-actions' }, more, save));
	return h('div', { class: 'ow-stack ow-node-page' }, head, found?.edited && !manual ? h('p', { class: 'ow-muted' }, t('已修改，订阅更新后保留')) : null, form);
}
