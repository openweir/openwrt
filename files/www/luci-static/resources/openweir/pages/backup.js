import { h, fill, icon, bytes, download, datetime } from '../dom.js';
import { t } from '../i18n.js';
import { write, sourceURL, importSource, importLater, ids } from './sources.js';

const FORMAT = 'openweir-backup';
const VERSION = 1;
const settingKeys = ['dns', 'dns_domestic', 'dns_foreign', 'region_bypass', 'fail_open', 'sort_by_latency', 'auto_update', 'update_hours', 'enabled'];
const policyKeys = ['default_direct', 'auto_failover', 'record_connections', 'devices', 'exits', 'mesh', 'plan_id', 'plans', 'layout', 'defaults', 'override', 'overrides'];
const legacyKeys = ['routing', 'plan_name', 'rules', 'groups', 'hidden_regions'];
const pick = (o, keys) => Object.fromEntries(keys.filter((k) => o?.[k] !== undefined).map((k) => [k, o[k]]));
const legacy = (p) => !(p?.layout >= 2);
// Older releases kept the exits and networks in each plan: they join the router's own, the plan in use's first.
function settled(p) {
	const plans = p.plans || [];
	const inUse = plans.find((x) => x.id === (p.plan_id || 'default')) || plans.find((x) => x.id === 'default');
	const mesh = [...(p.mesh || [])], exits = { ...(p.exits || {}) };
	for (const x of [inUse, ...plans.filter((x) => x !== inUse)].filter(Boolean)) {
		for (const m of x.mesh || []) if (!mesh.some((n) => n.id === m.id)) mesh.push(m);
		for (const k of ['warp', 'vpngate']) if (x.exits?.[k] && !exits[k]) exits[k] = x.exits[k];
	}
	return { ...p, mesh: mesh.length ? mesh : undefined, exits: Object.keys(exits).length ? exits : undefined,
		plans: p.plans && plans.map((x) => Object.fromEntries(Object.entries(x).filter(([k]) => k !== 'mesh' && k !== 'exits'))) };
}
const plansOf = (p) => (legacy(p) ? 1 + (p?.plans?.length || 0) : 1 + (p.plans || []).filter((x) => x.id !== 'default').length);

const noAdmin = () => new Error(t('当前账号没有管理权限，无法导出完整的备份'));

async function gather(ui) {
	const [prefs, status] = await Promise.all([ui.rpc('network_preferences'), ui.rpc('status')]);
	if (status.overrides_hidden) throw noAdmin();
	const link = async (source) => {
		try {
			return (await sourceURL(ui, source)).url;
		} catch (e) {
			throw /^(Access|Permission) denied$/.test(e?.message) ? noAdmin() : e;
		}
	};
	const subscriptions = [];
	for (const s of (ui.sources || []).filter((x) => !x.revoked)) {
		if (s.kind === 'external') subscriptions.push({ id: s.source, kind: 'external', name: s.name, url: await link(s.source) });
		else if (s.kind === 'file' && s.pasted) subscriptions.push({ id: s.source, kind: 'file', pasted: true, name: s.name, links: await link(s.source) });
	}
	return {
		format: FORMAT,
		version: VERSION,
		created_at: new Date().toISOString(),
		device: 'OpenWrt',
		app_version: status.version || '',
		settings: pick(prefs, settingKeys),
		policy: pick(status.saved?.policy || {}, policyKeys),
		subscriptions,
	};
}

export function backupDialog(ui) {
	const p = ui.status.intent?.policy || {};
	const sources = (ui.sources || []).filter((s) => !s.revoked);
	const links = sources.filter((s) => s.kind === 'external' || s.pasted).length;
	const overrides = Object.keys(p.overrides || {}).length;
	const item = (title, line) => h('div', { class: 'ow-option ow-backup-item' }, icon('check', 16, 2), h('span', {}, h('strong', {}, title), h('small', {}, line)));
	const file = 'openweir-backup-' + new Date().toISOString().slice(0, 10) + '.json';
	const go = ui.button(t('导出'), async () => {
		download(file, JSON.stringify(await gather(ui), null, 2));
		d.close();
	}, 'ow-primary');
	const d = ui.dialog(t('导出到文件'), h('div', { class: 'ow-stack' },
		h('div', { class: 'ow-list ow-backup-list' },
			item(t('插件设置'), t('DNS、区域绕过、故障与恢复、设备的去向、组网和链式出口')),
			item(t('订阅'), t('{n} 份外部订阅，和服务商订阅的覆写', { n: links })),
			item(t('我的方案'), t('{n} 套：规则和策略组', { n: plansOf(p) })),
			item(t('覆写'), p.override ? t('全局覆写和 {n} 份订阅的覆写', { n: overrides }) : t('{n} 份订阅的覆写', { n: overrides }))),
		h('p', { class: 'ow-hint' }, t('不含服务商的登录凭据、组网密钥和 WARP 账户；恢复后重新登录、重新填写。保存为 {file}', { file })),
		ui.foot(ui.button(t('取消'), () => d.close()), go)));
}

function readBackup(text, size) {
	if (size > 8 << 20) return { error: t('文件太大，备份不超过 8 MB') };
	let data;
	try {
		data = JSON.parse(text);
	} catch (_) {
		return { error: t('这不是 OpenWeir 的备份文件') };
	}
	if (data?.format !== FORMAT || typeof data.version !== 'number') return { error: t('这不是 OpenWeir 的备份文件') };
	if (data.version > VERSION) return { error: t('这份备份来自更新版本的插件，先更新插件再恢复') };
	if (data.settings && data.settings.auto_update === undefined)
		data.settings.auto_update = data.settings.update_hours > 0 && (data.subscriptions || []).some((x) => x.kind === 'external' && !x.manual);
	return { data };
}

export function restoreDialog(ui) {
	let backup = null;
	let mode = 'merge';
	const input = h('input', { type: 'file', accept: '.json,application/json', hidden: true });
	const box = h('div', { class: 'ow-stack' });
	const progress = h('p', { class: 'ow-loading', hidden: true }, h('span', { class: 'ow-spinner ow-sm' }), t('正在恢复，并重新下载订阅…'));
	const cancel = ui.button(t('取消'), () => d.close());
	const go = ui.button(t('恢复'), () => (mode === 'replace'
		? ui.confirm(t('替换现在的内容？'), t('路由器上的订阅、方案、覆写和设置会换成备份里的内容，无法找回；服务商账户要重新登录。'), t('替换'), () => restore(), { within: d })
		: restore()), 'ow-primary');
	const sources = (ui.sources || []).filter((s) => !s.revoked);
	const here = t('路由器上已有 {n} 份订阅、{plans} 套方案', { n: sources.length, plans: plansOf(ui.status.intent?.policy) });
	function draw(file, error) {
		const pickFile = ui.button(t('更换'), () => input.click(), 'ow-link');
		const name = file ? h('div', { class: 'ow-option' }, h('span', { class: 'ow-avatar' }, icon('file', 16)),
			h('span', {}, h('strong', {}, file.name), h('small', {}, backup
				? ['OpenWrt', datetime(backup.created_at).slice(0, 16), t('{n} 份订阅、{plans} 套方案', { n: (backup.subscriptions || []).length, plans: plansOf(backup.policy) })].join(' · ')
				: bytes(file.size))), pickFile)
			: (() => {
				const drop = h('button', { type: 'button', class: 'ow-drop' }, icon('upload', 20), h('strong', {}, t('选择备份文件')));
				drop.addEventListener('click', () => input.click());
				return drop;
			})();
		const option = (value, title, line) => {
			const radio = h('input', { type: 'radio', name: 'ow-restore-mode', value, checked: mode === value });
			radio.addEventListener('change', () => (mode = value));
			return h('label', { class: 'ow-option ow-plan-option' }, radio, h('span', {}, h('strong', {}, title), h('small', {}, line)));
		};
		fill(box, name,
			error ? h('small', { class: 'ow-field-error', role: 'alert' }, error) : backup ? h('small', { class: 'ow-muted' }, here) : null,
			h('div', { class: 'ow-options', role: 'radiogroup', 'aria-label': t('恢复方式') },
				option('merge', t('合并'), t('按记录合并，两边都改过的，以较新的修改为准')),
				option('replace', t('替换'), t('路由器上的订阅、方案、覆写和设置全部换成备份里的内容'))),
			progress, input);
		go.disabled = !backup;
	}
	input.addEventListener('change', async () => {
		const file = input.files?.[0];
		if (!file) return;
		const { data, error } = readBackup(await file.text(), file.size);
		backup = data || null;
		draw(file, error);
	});
	async function restore() {
		progress.hidden = false;
		go.textContent = t('恢复中…');
		go.setAttribute('aria-busy', 'true');
		cancel.disabled = true;
		try {
			const done = await apply(ui, backup, mode);
			d.close();
			await ui.refresh();
			ui.toast(t('已从文件恢复'), [mode === 'merge' ? t('合并了 {n} 份订阅、{plans} 套方案', done) : t('替换为 {n} 份订阅、{plans} 套方案', done), ui.status.phase === 'running' && t('代理已重启')].filter(Boolean).join(' · '));
		} finally {
			if (go.isConnected) {
				progress.hidden = true;
				go.textContent = t('恢复');
				go.removeAttribute('aria-busy');
				cancel.disabled = false;
			}
		}
	}
	const d = ui.dialog(t('从文件恢复'), h('div', { class: 'ow-stack' }, box, ui.foot(cancel, go)), { size: 'l' });
	draw(null, '');
	input.click();
}

async function apply(ui, backup, mode) {
	const status = await ui.rpc('status');
	const newer = Date.parse(backup.created_at) > (status.saved?.saved_at || 0);
	const before = status.saved?.policy || {};
	let theirs = settled(backup.policy || {});
	if (legacy(theirs)) {
		await ui.savePolicy(() => pick(theirs, [...policyKeys, ...legacyKeys]));
		theirs = (await ui.rpc('status')).saved?.policy || {};
	}
	await ui.savePolicy((now) => (mode === 'replace' ? { ...pick(theirs, policyKeys), plan_id: theirs.plan_id || now.plan_id } : mergePolicy(before, theirs, newer)));
	if (mode === 'replace' || newer) await ui.run('save_network', { args: pick(backup.settings, settingKeys) });
	const sources = (ui.sources || []).filter((s) => !s.revoked);
	const urls = new Map();
	for (const s of sources.filter((x) => x.kind === 'external' || x.pasted)) urls.set((await sourceURL(ui, s.source)).url, s);
	const wanted = backup.subscriptions || [];
	if (mode === 'replace') {
		const keep = new Set(wanted.map((x) => (x.kind === 'external' ? x.url : x.links)));
		for (const s of sources) {
			if (s.kind === 'platform') continue;
			const key = s.kind === 'external' || s.pasted ? [...urls].find(([, v]) => v === s)?.[0] : null;
			if (!key || !keep.has(key)) await write(ui, 'revoke', { source: s.source });
		}
		const accounts = new Map(sources.filter((s) => s.kind === 'platform').map((s) => [s.origin + '\n' + (s.account || ''), s]));
		for (const s of accounts.values()) await write(ui, 'logout', { source: s.source });
	}
	const added = [];
	for (const x of wanted) {
		const key = x.kind === 'external' ? x.url : x.links;
		if (!key || urls.has(key)) continue;
		const id = 'src-' + ids();
		await write(ui, 'configure', { config: x.kind === 'external'
			? { id, kind: 'external', name: x.name || '', url: x.url }
			: { id, kind: 'file', pasted: true, name: x.name || t('我的节点'), links: x.links } });
		added.push({ id, old: x.id, content: x.kind === 'external' ? '' : x.links });
	}
	for (const x of wanted) {
		const key = x.kind === 'external' ? x.url : x.links;
		if (urls.has(key)) added.push({ id: urls.get(key).source, old: x.id, kept: true });
	}
	const ids2 = new Map(added.filter((a) => a.old && a.old !== a.id).map((a) => [a.old, a.id]));
	if (ids2.size)
		await ui.savePolicy((now) => {
			const out = { ...now };
			if (now.overrides) out.overrides = Object.fromEntries(Object.entries(now.overrides).map(([k, v]) => [ids2.get(k) || k, v]));
			const moveGroups = (groups) => groups?.map((g) => ({ ...g, members: (g.members || []).map((m) => ({ ...m, source: ids2.get(m.source) || m.source })) }));
			if (now.plans) out.plans = now.plans.map((x) => (x.groups ? { ...x, groups: moveGroups(x.groups) } : x));
			return out;
		});
	const fresh = added.filter((a) => !a.kept);
	const current = status.saved?.source;
	const kept = mode !== 'replace' || added.some((a) => a.kept && a.id === current);
	if (fresh.length && (!kept || !current)) {
		const first = fresh.shift();
		if (await importSource(ui, first.id, first.content)) await ui.write((saved) => ui.run('source', { source: first.id, revision: saved.revision }));
	}
	for (const x of fresh.filter((a) => a.content)) await importSource(ui, x.id, x.content).catch(() => {});
	importLater(ui, fresh.filter((a) => !a.content).map((a) => a.id));
	return { n: wanted.length, plans: plansOf(theirs) };
}

function mergePolicy(now, theirs, newer) {
	const out = { ...now };
	if (newer) for (const k of ['default_direct', 'auto_failover', 'record_connections']) if (k in theirs) out[k] = theirs[k];
	const mine = new Map((now.plans || []).map((x) => [x.id, x]));
	for (const x of theirs.plans || []) if (x.id && (!mine.has(x.id) || newer)) mine.set(x.id, x);
	out.plans = [...mine.values()];
	if (!out.plans.length) delete out.plans;
	const devices = new Map((now.devices || []).map((d) => [d.address, d]));
	for (const d of theirs.devices || []) if (!devices.has(d.address) || newer) devices.set(d.address, d);
	if (devices.size) out.devices = [...devices.values()];
	const mesh = new Map((now.mesh || []).map((m) => [m.id, m]));
	for (const m of theirs.mesh || []) if (!mesh.has(m.id) || newer) mesh.set(m.id, m);
	if (mesh.size) out.mesh = [...mesh.values()];
	const exits = { ...(now.exits || {}) };
	for (const [k, x] of Object.entries(theirs.exits || {})) if (x && (!exits[k] || newer)) exits[k] = x;
	if (Object.keys(exits).length) out.exits = exits;
	// An older release's WARP goes through the router's one-time move to the default 经由. The router
	// knows only its own plan in use: the first group of the backup's is what 经由 was saved with there,
	// which a copy of 订阅自带 shares with it.
	if (exits.warp && exits.warp === theirs.exits?.warp && !theirs.defaults) {
		const inUse = (theirs.plans || []).filter((x) => x.id === theirs.plan_id || theirs.plan_id === 'subscription');
		if (exits.warp.via && inUse.some((x) => x.groups?.[0]?.id === exits.warp.via)) exits.warp = { ...exits.warp, via: undefined };
		delete out.defaults;
	}
	if (theirs.override && (!now.override || newer)) out.override = theirs.override;
	const overrides = { ...(now.overrides || {}) };
	for (const [k, v] of Object.entries(theirs.overrides || {})) if (!overrides[k] || newer) overrides[k] = v;
	if (Object.keys(overrides).length) out.overrides = overrides;
	return out;
}

export async function exportDiagnostics(ui) {
	const [status, kernel, env, logs] = await Promise.all([
		ui.rpc('status'),
		ui.rpc('kernel_read', { action: 'status' }),
		ui.rpc('environment'),
		ui.rpc('logs', { offset: 0, limit: 512 }),
	]);
	const report = {
		schema_version: 1,
		exported_at: new Date().toISOString(),
		phase: status.phase,
		mode: status.saved.mode,
		routing: status.saved.policy?.routing || 'plan',
		fail_open: status.fail_open,
		core: { target: kernel.target, active: kernel.active, selected: kernel.selected, trust_ready: kernel.trust_ready },
		environment: env,
		sources: (ui.sources || []).map((s) => {
			const tpl = s.template;
			return {
				kind: s.kind,
				ready: s.ready,
				format: s.format || null,
				node_count: s.node_count,
				rule_count: s.rule_count,
				routing_in_effect: !s.ready ? null : s.local ? 'local' : tpl ? 'template' : 'subscription',
				local_fallback: !!s.local_fallback,
				template: tpl ? { version: tpl.version, reason: tpl.reason, cached: !!tpl.cached, dropped: tpl.dropped || 0, total: tpl.total || 0 } : null,
				last_failure: s.last_failure || null,
				notices: [...new Set((s.notices || []).map((n) => n.code))],
			};
		}),
		events: (logs.items || []).map(({ time, source, level, message, detail }) => ({ time, source, level, message, detail })),
	};
	download('openweir-diagnostics.json', JSON.stringify(report, null, 2));
}
