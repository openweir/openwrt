import { h, fill, field, select, icon, regionFlag, latencyTone, diagnosticMessage } from '../dom.js';
import { region } from '../regions.js';
import { t, tc } from '../i18n.js';
import { SUBSCRIPTION, loadView, newID } from './plans.js';
import { AUTO, WARP, router } from './proxy.js';

// 设置 › 组网 and 链式出口: the router's networks and exits, shared by every plan. A row for each kind
// of network and for each exit, its state on the right, opens its settings.
const kinds = [['tailscale', 'Tailscale'], ['zerotier', 'ZeroTier'], ['easytier', 'EasyTier']];
const protocols = [['masque', t('MASQUE（HTTP/2）')], ['wireguard', 'WireGuard']];

const state = (tone, text) => (tone ? h('span', { class: 'ow-state' }, h('i', { class: 'ow-dot ' + tone }), text) : h('span', { class: 'ow-muted' }, text));
// A network that is on shows what the core reports of it, as the other clients do; a core too old to
// report one shows 已就绪.
const meshState = (m, st) => {
	if (!m) return state('', tc('mesh', '关闭'));
	if (m.enabled === false || st?.state === 'off') return state('', tc('mesh', '已停用'));
	if (m.kind === 'easytier' && st?.has_secret === false) return state('warn', t('等待登录'));
	if (st?.state === 'online') return state('good', t('在线'));
	if (st?.state === 'waiting') return state('warn', m.kind === 'tailscale' ? t('等待登录') : t('等待授权'));
	if (st?.state === 'connecting') return state('info', tc('mesh', '正在连接'));
	return state('good', t('已就绪'));
};
// While a network is on, its state follows the core's.
const following = (mesh) => mesh.some((m) => m.enabled !== false);
const warpState = (w, exits) => (!w?.enabled ? state('', t('未启用')) : exits?.warp?.registered ? state('good', t('已就绪')) : state('warn', t('未注册')));
const gateState = (g, exits) => (!g?.enabled ? state('', t('未启用')) : exits?.vpngate?.in_use?.length ? state('good', t('已就绪')) : state('warn', t('取列表中')));

function row(ui, title, note, value, key, open) {
	const b = ui.button('', open, 'ow-kv ow-kv-link');
	b.dataset.focusKey = key;
	b.append(h('span', { class: 'ow-label' }, h('span', {}, title), note ? h('small', {}, note) : null), h('span', { class: 'ow-kv-value' }, value), icon('right', 14, 2));
	return b;
}
export function networkRows(ui, exits) {
	const mesh = ui.status.intent?.policy?.mesh || [];
	const rows = kinds.map(([kind, name]) => {
		const m = mesh.find((x) => x.kind === kind);
		return [m, row(ui, name, m && m.name !== name ? m.name : '', meshState(m, exits?.mesh?.[m?.id]), 'mesh:' + kind, () => meshDialog(ui, kind))];
	});
	if (following(mesh))
		ui.poll(async () => {
			const now = await ui.rpc('exits').catch(() => null);
			if (now) for (const [m, b] of rows) b.querySelector('.ow-kv-value').replaceChildren(meshState(m, now.mesh?.[m?.id]));
		}, 5000);
	return rows.map(([, b]) => b);
}
export function exitRows(ui, exits) {
	const x = ui.status.intent?.policy?.exits || {};
	return [row(ui, 'WARP', '', warpState(x.warp, exits), 'exit:warp', () => warpDialog(ui)),
		row(ui, 'VPN Gate', '', gateState(x.vpngate, exits), 'exit:vpngate', () => vpnGateDialog(ui))];
}

// What a network or an exit connects through: the plan in use's groups and regions. One another plan
// has is kept; where the plan in use lacks it, the router goes through Proxy.
async function ways(u) {
	const v = await loadView(u).catch(() => null);
	// The subscription's own plan is read as a copy: the router knows its groups by the subscription's ids.
	const groups = v?.id === SUBSCRIPTION ? v.groups.filter((g) => !g.hidden && !g.id.startsWith('region:')) : v?.plan.groups || [];
	const list = [...groups.map((g) => [g.id, g.name]), ...(v?.groups || []).filter((g) => g.id.startsWith('region:')).map((g) => [g.id, v.name(g.id)])];
	return { view: v, list, name: (id) => list.find(([x]) => x === id)?.[1] || v?.name(id) || id, with: (id) => (id && !list.some(([x]) => x === id) ? [...list, [id, v?.name(id) || id]] : list) };
}
function toggle(u, on, flip) {
	const b = u.button('', async () => {
		const next = b.getAttribute('aria-checked') !== 'true';
		b.setAttribute('aria-checked', String(next));
		try {
			if ((await flip(next)) === false) b.setAttribute('aria-checked', String(!next));
		} catch (e) {
			b.setAttribute('aria-checked', String(!next));
			throw e;
		}
	}, 'ow-switch');
	b.setAttribute('role', 'switch');
	b.setAttribute('aria-checked', String(!!on));
	b.setAttribute('aria-label', t('启用'));
	return b;
}
const switchRow = (on) => h('div', { class: 'ow-option ow-switch-row' }, h('strong', {}, t('启用')), on);
const saveExit = (u, key, change) => u.savePolicy((now) => ({ ...now, exits: { ...(now.exits || {}), [key]: { ...(now.exits?.[key] || {}), ...change } } }));
const saveMesh = (u, edit) => u.savePolicy((now) => {
	const mesh = edit(now.mesh || []);
	return { ...now, mesh: mesh.length ? mesh : undefined };
});
// A dialog that changed something redraws the page under it once it closes.
function settingsDialog(u, title, body, options) {
	const d = u.dialog(title, body, options);
	d.addEventListener('close', () => d.changed && u.refresh());
	return d;
}

// The groups whose traffic leaves through WARP now, straight or through another group: 全局 alone in
// global mode.
async function warpUsers(u, v) {
	if (!v?.warp?.ready || u.status.intent?.mode === 'direct') return [];
	const running = u.status.phase === 'running';
	const [picks, live] = await Promise.all([u.rpc('groups').catch(() => ({})), running ? u.rpc('live_groups').catch(() => ({})) : {}]);
	const nodes = Object.keys(v.nodes || {}).map((id) => ({ id }));
	const groups = v.groups.length ? v.groups : [{ id: '@default', kind: 'selector', members: [...nodes.map((n) => n.id), WARP] }];
	const cat = { groups, nodes, warp: v.warp, auto: v.global_auto };
	const chain = router(cat, { picks, live: new Map((live.items || []).map((g) => [g.tag, g.selected])) }, running);
	const heads = u.status.intent?.mode === 'global' ? ['@global'] : groups.filter((g) => !g.hidden).map((g) => g.id);
	return heads.filter((id) => chain(id).at(-1) === WARP);
}
function openGroup(u, id) {
	u.memory.plan = undefined;
	return id.startsWith('local:') ? u.go('rules', 'group:' + id) : u.go('overview', id === '@global' ? '' : id);
}
export async function warpDialog(u) {
	const [exits, via] = await Promise.all([u.rpc('exits').catch(() => ({})), ways(u)]);
	const running = u.status.phase === 'running';
	const warp = { ...(u.status.intent?.policy?.exits?.warp || {}) };
	const save = async (change) => {
		await saveExit(u, 'warp', change);
		Object.assign(warp, change);
		d.changed = true;
		await look();
	};
	const on = toggle(u, warp.enabled, async (next) => {
		if (next && !exits.warp?.registered && !(await register())) return false;
		await save({ enabled: next, protocol: warp.protocol || 'masque' });
	});
	const viaPick = select(t('经由'), [['', t('自动选择')], ...via.with(warp.via).filter(([id]) => id !== AUTO)], warp.via === AUTO ? '' : warp.via, (x) => save({ via: x || undefined }));
	const viaField = field(t('经由'), viaPick), viaError = h('small', { class: 'ow-field-error', role: 'status', hidden: true });
	viaField.append(viaError);
	const protoPick = select(t('协议'), protocols, warp.protocol || 'masque', async (x) => {
		try {
			if (exits.warp?.registered) {
				const r = await u.run('exit_write', { action: 'warp_register', args: { protocol: x } });
				exits.warp = r?.warp || exits.warp;
				drawAccount();
			}
			await save({ protocol: x });
		} catch (e) {
			protoPick.value = warp.protocol || 'masque';
			if (e.name === 'AbortError') return;
			u.report(protoPick, e);
			exits.warp = (await u.rpc('exits').catch(() => null))?.warp || exits.warp;
			drawAccount();
		}
	});
	const account = h('div', { class: 'ow-stack' });
	const register = async (again) => {
		try {
			const r = await u.run('exit_write', { action: 'warp_register', args: { protocol: protoPick.value, again } });
			exits.warp = r?.warp || exits.warp;
		} catch (e) {
			const now = e.name === 'AbortError' ? null : await u.rpc('exits').catch(() => null);
			if (!now?.warp?.failure) throw e;
			exits.warp = now.warp;
			drawAccount();
			return false;
		}
		d.changed = true;
		u.memory.warp = exits.warp?.registered_at;
		drawAccount();
		return true;
	};
	function drawAccount() {
		const a = exits.warp, focused = account.contains(document.activeElement);
		const again = u.menu(t('WARP 账户的操作'), [[t('重新注册'), () => register(true)]]);
		fill(account, a?.registered
			? h('div', { class: 'ow-option' }, h('span', {}, h('strong', {}, t('已注册')), h('small', {}, [a.registered_at && t('{date} 注册', { date: String(a.registered_at).slice(5, 10) }), a.short_id && t('设备 {id}', { id: a.short_id })].filter(Boolean).join(' · '))), again)
			: h('div', { class: 'ow-option' }, h('span', {}, h('strong', {}, t('还没有注册'))), u.button(t('注册'), () => register(), 'ow-sm')),
		a?.failure && h('div', { class: 'ow-banner ow-sm', 'data-tone': 'error', role: 'alert' },
			h('span', { class: 'ow-banner-text' }, t('注册未成功：{reason}', { reason: diagnosticMessage(a.failure.error) })), u.button(t('重试'), () => register(true), 'ow-sm')));
		if (focused) (account.querySelector('.ow-banner button') || account.querySelector('button')).focus();
	}
	drawAccount();
	const users = h('div', { class: 'ow-list ow-kv-list ow-server-list ow-user-list' });
	let shown;
	const drawUsers = (v, ids) => {
		if (shown === (shown = ids.join('\n'))) return;
		const name = (id) => (id.startsWith('@') ? u.name(id) : v.name(id));
		fill(users, ...(ids.length ? ids.map((id) => row(u, name(id), '', '', 'warp-user:' + id, () => openGroup(u, id))) : [h('p', { class: 'ow-muted' }, t('在策略组或全局模式里选 WARP 后显示在这里'))]));
	};
	const place = h('small', { role: 'status' }), result = h('span', { class: 'ow-kv-value' });
	const check = u.button('', async () => {
		result.replaceChildren();
		place.className = '';
		place.textContent = t('正在检测…');
		try {
			const r = await u.run('exit_write', { action: 'warp_check', args: {} });
			const country = region(r.country)?.name || r.country;
			place.textContent = [country, r.city !== country && r.city].filter(Boolean).join(' · ');
			fill(result, h('span', { class: 'ow-mono' }, r.ip), r.delay_ms && h('span', { class: 'ow-latency', 'data-tone': latencyTone({ latency: r }) }, r.delay_ms + ' ms'));
		} catch (e) {
			if (e.name === 'AbortError') throw e;
			place.className = 'ow-field-error';
			place.textContent = diagnosticMessage(e.message);
		}
	}, 'ow-kv ow-kv-link');
	check.append(h('span', { class: 'ow-label' }, h('span', {}, t('检测连接')), place), result, icon('refresh', 14, 2));
	check.disabled = !running;
	if (!running) place.textContent = t('代理运行时才能检测');
	const checks = h('div', { class: 'ow-list ow-kv-list ow-server-list' }, check);
	async function look(v) {
		v ||= await loadView(u).catch(() => null);
		const ids = await warpUsers(u, v);
		drawUsers(v, ids);
		viaError.textContent = v?.warp?.error ? diagnosticMessage(v.warp.error) : '';
		viaError.hidden = !viaError.textContent;
		checks.hidden = !warp.enabled || !exits.warp?.registered;
	}
	await look(via.view);
	const d = settingsDialog(u, 'WARP', h('div', { class: 'ow-stack' },
		switchRow(on),
		viaField,
		field(t('协议'), protoPick),
		account,
		checks,
		h('div', { class: 'ow-field' }, h('span', {}, t('正在使用')), users),
		u.foot(u.button(t('完成'), () => d.close(), 'ow-primary'))));
	const watch = setInterval(() => document.hidden || look(), 5000);
	d.addEventListener('close', () => clearInterval(watch), { once: true });
}

export async function vpnGateDialog(u) {
	const [exits, via] = await Promise.all([u.rpc('exits').catch(() => ({})), ways(u)]);
	const gate = { countries: ['JP'], count: 5, mode: 'site', ...(u.status.intent?.policy?.exits?.vpngate || {}) };
	const save = async (change) => {
		await saveExit(u, 'vpngate', change);
		d.changed = true;
	};
	const on = toggle(u, gate.enabled, async (next) => {
		await save({ enabled: next, via: gate.via || via.list[0]?.[0], countries: gate.countries, count: gate.count, mode: gate.mode });
		if (next && !exits.vpngate?.in_use?.length) await refresh();
	});
	const viaPick = select(t('经由'), via.with(gate.via), gate.via || via.list[0]?.[0] || '', (x) => save({ via: x }));
	const count = select(t('服务器数量'), Array.from({ length: 10 }, (_, i) => [String(i + 1), t('{n} 台', { n: i + 1 })]), String(gate.count || 5), (x) => {
		gate.count = Number(x);
		return save({ count: gate.count });
	});
	const modes = [['site', t('按网站分配')], ['single', t('只用一台')]];
	const mode = select(t('分配方式'), modes, gate.mode || 'site', (x) => save({ mode: x }));
	const places = [...new Set(['JP', 'KR', 'US', 'TH', ...(exits.vpngate?.countries || []), ...gate.countries])];
	const chips = h('div', { class: 'ow-chips', role: 'group', 'aria-label': t('国家') }, ...places.map((code) => {
		const box = h('input', { type: 'checkbox', checked: gate.countries.includes(code) });
		box.addEventListener('change', () => {
			gate.countries = places.filter((c, i) => chips.children[i].querySelector('input').checked);
			if (!gate.countries.length) {
				box.checked = true;
				gate.countries = [code];
			}
			save({ countries: gate.countries }).catch((e) => u.report(box, e));
		});
		return h('label', { class: 'ow-chip-check' }, box, regionFlag(region(code)), region(code)?.name || code);
	}));
	const servers = h('div', { class: 'ow-list ow-server-list' });
	const usedCount = h('small');
	const drawServers = () => {
		const list = exits.vpngate?.in_use || [];
		servers.hidden = !list.length && !exits.vpngate?.fetched_at;
		servers.replaceChildren(...(list.length ? list.map((s) => h('div', { class: 'ow-server' }, regionFlag(region(s.country)), h('span', { class: 'ow-mono' }, s.name), s.ping ? h('span', { class: 'ow-latency', 'data-tone': s.ping < 100 ? 'good' : s.ping < 200 ? 'warn' : 'bad' }, s.ping + ' ms') : h('span'))) : [h('p', { class: 'ow-muted' }, t('所选国家暂时没有可用的服务器'))]));
		usedCount.textContent = list.length ? t('在用 {n} 台', { n: list.length }) : '';
	};
	const refresh = async () => {
		const r = await u.run('exit_write', { action: 'vpngate_refresh', args: {} });
		if (r?.vpngate) exits.vpngate = r.vpngate;
		d.changed = true;
		drawServers();
	};
	const again = u.button(t('立即刷新'), refresh, 'ow-sm');
	again.prepend(icon('refresh', 14));
	drawServers();
	const d = settingsDialog(u, 'VPN Gate', h('div', { class: 'ow-stack' },
		switchRow(on),
		h('div', { class: 'ow-banner ow-sm', 'data-tone': 'warning' }, h('span', { class: 'ow-banner-text' }, t('换一个 IP 访问网站，不保护隐私：服务器由志愿者提供，他们能看到访问的网站并保留日志。不要用于大流量下载和视频。'))),
		h('div', { class: 'ow-field-pair' }, field(t('经由'), viaPick), field(t('服务器数量'), count)),
		h('div', { class: 'ow-field' }, h('span', {}, t('国家')), chips),
		field(t('分配方式'), mode),
		h('div', { class: 'ow-field ow-stacked' }, h('span', { class: 'ow-row' }, h('span', {}, t('服务器'), ' ', usedCount), h('span', { class: 'ow-spacer' }), again), servers),
		u.foot(u.button(t('完成'), () => d.close(), 'ow-primary'))), { size: 'l' });
}

// A network of the kind: the router has at most one of each. Without one the dialog is its form, and
// 启用 adds it once the form is complete; with one, its state and what it is, 启用 turning it on and off.
export async function meshDialog(u, kind) {
	const [first, via] = await Promise.all([u.rpc('exits').catch(() => ({})), ways(u)]);
	let exits = first;
	let m = (u.status.intent?.policy?.mesh || []).find((x) => x.kind === kind) || null;
	const kindName = kinds.find(([k]) => k === kind)[1];
	const box = h('div', { class: 'ow-stack' });
	const d = settingsDialog(u, kindName, box);
	const draw = () => fill(box, ...(m ? existing() : blank()));
	const done = () => u.button(t('完成'), () => d.close(), 'ow-primary');
	function blank() {
		const support = exits.platform?.[kind] || {};
		const blocked = support.supported === false;
		const needed = t('必填');
		const name = h('input', { required: true, maxlength: 64, value: kindName, placeholder: needed });
		const host = h('input', { maxlength: 63, class: 'ow-mono', value: 'openwrt', pattern: '[a-z0-9]([a-z0-9\\-]*[a-z0-9])?', placeholder: t('可选') });
		const secret = h('input', { type: 'password', required: kind !== 'zerotier', class: 'ow-mono', autocomplete: 'off', placeholder: needed });
		const keyField = field(t('授权密钥'), secret);
		const login = select(t('登录方式'), [['browser', t('浏览器登录')], ['key', t('授权密钥')]], 'key', (x) => {
			keyField.hidden = x !== 'key';
			secret.required = x === 'key';
		});
		const network = h('input', { required: kind !== 'tailscale', class: 'ow-mono', maxlength: 128, pattern: kind === 'zerotier' && '[0-9a-fA-F]{16}', placeholder: needed });
		const control = h('input', { type: 'url', class: 'ow-mono', placeholder: t('可选') });
		const peers = h('textarea', { class: 'ow-mono', rows: 2, required: kind === 'easytier', spellcheck: false, placeholder: needed });
		const viaPick = select(t('经由'), [['', t('直连')], ...via.list], '');
		const fields = kind === 'tailscale'
			? [field(t('名称'), name), field(t('设备名'), host), field(t('登录方式'), login), keyField, field(t('控制服务器'), control)]
			: kind === 'zerotier'
				? [field(t('名称'), name), field(t('网络 ID'), network)]
				: [field(t('名称'), name), field(t('设备名'), host), field(t('网络名'), network), field(t('网络密码'), secret), field(t('对等节点'), peers)];
		const on = toggle(u, false, async () => {
			if (!form.reportValidity()) return false;
			const entry = { id: newID('m').slice(0, 12), name: name.value.trim(), kind, via: viaPick.value || undefined };
			if (kind !== 'zerotier') entry.hostname = host.value.trim() || undefined;
			if (kind !== 'tailscale') entry.network = network.value.trim();
			if (kind === 'tailscale' && control.value.trim()) entry.control_url = control.value.trim();
			if (kind === 'easytier') entry.peers = peers.value.split(/\s+/).filter(Boolean);
			if (secret.value && secret.required) await u.run('exit_write', { action: 'mesh_secret', args: { id: entry.id, secret: secret.value } });
			await saveMesh(u, (list) => [...list, entry]);
			m = entry;
			d.changed = true;
			exits = await u.rpc('exits').catch(() => exits);
			draw();
			box.querySelector('[role=switch]')?.focus();
		});
		on.disabled = blocked;
		const form = h('form', { class: 'ow-stack' }, switchRow(on),
			(blocked || support.warning) && h('div', { class: 'ow-banner ow-sm', 'data-tone': 'warning' }, h('span', { class: 'ow-banner-text' }, meshWarning(blocked ? 'mesh_arch_unsupported' : support.warning))),
			...fields, field(t('经由'), viaPick),
			u.foot(done()));
		form.addEventListener('submit', (e) => e.preventDefault());
		form.addEventListener('keydown', (e) => {
			if (e.key !== 'Enter' || !e.target.matches('input')) return;
			e.preventDefault();
			on.click();
		});
		return [form];
	}
	function existing() {
		let st = exits.mesh?.[m.id] || {};
		const on = toggle(u, m.enabled !== false, async (next) => {
			const enabled = next ? undefined : false;
			await saveMesh(u, (list) => list.map((x) => (x.id === m.id ? { ...x, enabled } : x)));
			m = { ...m, enabled };
			st = { ...st, state: next && st.state ? 'connecting' : undefined, address: undefined, devices: undefined };
			d.changed = true;
			drawFacts();
		});
		const fact = (label, value, mono) => h('div', { class: 'ow-kv' }, h('span', { class: 'ow-label' }, h('span', {}, label)), h('span', { class: 'ow-kv-value' + (mono ? ' ow-mono' : '') }, value));
		const facts = h('div', { class: 'ow-list ow-kv-list' });
		const note = h('p', { class: 'ow-hint', role: 'status' });
		function drawFacts() {
			const waiting = m.enabled !== false && st.state === 'waiting';
			const online = m.enabled !== false && st.state === 'online';
			const nodeID = m.kind === 'zerotier' && (st.address || st.node_id);
			const signIn = waiting && m.kind === 'tailscale' && u.button(t('登录…'), () => openSignIn(u, m), 'ow-sm');
			const copy = nodeID && (waiting || !st.state) && u.button(t('复制'), () => copyNodeID(u, nodeID, facts), 'ow-sm');
			if (copy) copy.prepend(icon('copy', 12));
			fill(facts,
				h('div', { class: 'ow-kv' }, h('span', { class: 'ow-label' }, h('span', {}, t('状态'))), h('span', { class: 'ow-kv-value' }, signIn, meshState(m, st))),
				fact(t('名称'), m.name),
				m.network && fact(m.kind === 'zerotier' ? t('网络 ID') : t('网络名'), m.network, true),
				m.hostname && fact(t('设备名'), m.hostname, true),
				nodeID && fact(t('本机节点 ID'), [h('span', { class: 'ow-mono', 'data-node-id': '' }, nodeID), copy]),
				online && m.kind !== 'zerotier' && st.address && fact(t('地址'), st.address, true),
				online && st.devices && fact(t('设备'), t('{n} 台', { n: st.devices })),
				fact(t('经由'), m.via ? via.name(m.via) : t('直连')));
			note.textContent = waiting ? (m.kind === 'zerotier' ? t('在 ZeroTier 的管理页里授权这台设备后连上。') : t('在浏览器里登录 Tailscale 后连上。')) : '';
			note.hidden = !waiting;
		}
		drawFacts();
		const watch = setInterval(async () => {
			if (document.hidden || m?.enabled === false || !box.contains(facts)) return;
			const next = await u.rpc('exits').catch(() => null);
			if (!next || !box.contains(facts)) return;
			exits = next;
			st = { ...exits.mesh?.[m.id] };
			drawFacts();
		}, 5000);
		d.addEventListener('close', () => clearInterval(watch), { once: true });
		const remove = u.button(t('删除网络'), async () => {
			const removed = await u.confirm(t('删除网络「{name}」？', { name: m.name }), t('引用它的规则暂时不生效；路由器上这个网络的身份和密钥一起删掉，无法找回。'), t('删除'), async () => {
				await saveMesh(u, (list) => list.filter((x) => x.id !== m.id));
				await u.run('exit_write', { action: 'mesh_remove', args: { id: m.id } }).catch(() => {});
				d.changed = true;
			}, { within: d, stay: true });
			if (!removed) return;
			m = null;
			draw();
		}, 'ow-text ow-quiet-danger');
		// A backup leaves keys out: an EasyTier network restored from one waits for its password again.
		// Tailscale signs in through the browser instead.
		const missing = m.kind === 'easytier' && st.has_secret === false;
		const key = missing && h('input', { type: 'password', required: true, class: 'ow-mono', autocomplete: 'off', placeholder: t('必填') });
		const keep = missing && u.button(t('保存'), async () => {
			if (!key.reportValidity()) return;
			await u.run('exit_write', { action: 'mesh_secret', args: { id: m.id, secret: key.value } });
			st.has_secret = true;
			exits.mesh = { ...exits.mesh, [m.id]: st };
			d.changed = true;
			draw();
		}, 'ow-primary');
		return [switchRow(on),
			st.warning && h('div', { class: 'ow-banner ow-sm', 'data-tone': 'warning' }, h('span', { class: 'ow-banner-text' }, meshWarning(st.warning))),
			facts,
			note,
			missing && field(t('网络密码'), key),
			u.foot(remove, missing ? keep : done())];
	}
	draw();
}
// The core's sign-in page for the network, in a tab opened at the tap so the browser lets it through.
async function openSignIn(u, m) {
	const tab = window.open('', '_blank');
	try {
		const { url } = await u.run('exit_write', { action: 'mesh_login', args: { id: m.id } });
		if (!tab) throw Error('blocked');
		tab.opener = null;
		tab.location.replace(url);
		u.toast(t('已在浏览器里打开登录页，登录后连上'));
	} catch (e) {
		tab?.close();
		if (e.message === 'blocked') u.toast(t('没能打开登录页，请稍后再试'), '', { tone: 'error' });
		else throw e;
	}
}
async function copyNodeID(u, id, facts) {
	try {
		await navigator.clipboard.writeText(id);
		u.toast(t('已复制本机 ID，请网络管理员授权这台设备'));
	} catch (_) {
		getSelection()?.selectAllChildren(facts.querySelector('[data-node-id]'));
		u.toast(t('没能复制，请稍后再试'), '', { tone: 'error' });
	}
}
const meshWarning = (code) => ({
	mesh_arch_unsupported: t('EasyTier 在这台路由器的处理器上跑得很慢，只支持 x86_64 和 ARM64 的路由器'),
	mesh_memory_low: t('这台路由器内存不到 512 MB，Tailscale 和 EasyTier 会占用较多内存，可能影响其他功能'),
}[code] || code);
