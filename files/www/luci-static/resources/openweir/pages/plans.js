import { h, nodeLabel, field, select, pages, icon, emptyState, regionFlag, latencyTone, protocolNames, segment, diagnosticMessage } from '../dom.js';
import { regionOf, region } from '../regions.js';
import { t } from '../i18n.js';
import { importSource } from './sources.js';
import { AUTO, WARP, latencyText } from './proxy.js';

export const DEFAULT = 'default';
export const SUBSCRIPTION = 'subscription';
export const PROXY = 'local:Proxy';
const maxRules = 4096;
export const newID = (prefix) => prefix + Array.from(crypto.getRandomValues(new Uint32Array(2)), (x) => x.toString(16)).join('');

export async function loadView(u, id) {
	const v = await u.rpc('routing', id ? { id } : {});
	v.groups = (v.groups || []).map((g) => (g.id.startsWith('region:') ? { ...g, name: region(g.id.slice(7))?.name || g.name } : g));
	v.id = v.plan.id;
	v.stored = JSON.stringify([v.plan.groups || [], v.plan.rules || [], v.plan.final || '']);
	v.plan.groups = withBuiltins(v.plan.groups);
	v.entry = v.plans.find((p) => p.id === v.id) || { id: v.id };
	const policy = u.status.intent?.policy || {};
	v.mesh = policy.mesh || [];
	v.exits = policy.exits || {};
	const names = new Map([...(v.groups || []).map((g) => [g.id, nodeLabel(g.name)]), ...(v.plan.groups || []).map((g) => [g.id, nodeLabel(g.name)]), ...Object.entries(v.nodes || {}).map(([id, name]) => [id, nodeLabel(name)])]);
	v.name = (id) => ({ '@direct': t('直连'), '@reject': t('拦截'), 'region:*': t('所有地区'), 'exit:warp': t('WARP 出口'), 'exit:vpngate': t('VPN Gate 出口') })[id]
		|| names.get(id)
		|| (id.startsWith('region:') ? region(id.slice(7))?.name || id.slice(7)
			: id.startsWith('mesh:') ? v.mesh.find((m) => 'mesh:' + m.id === id)?.name || id : id);
	return v;
}
function withBuiltins(groups = []) {
	const builtins = [{ id: PROXY, name: 'Proxy', kind: 'selector', all: true, others: [AUTO, 'region:*', '@direct'], members: [] },
		{ id: AUTO, name: 'Auto', kind: 'urltest', all: true, members: [] }];
	return [...groups, ...builtins.filter((b) => !groups.some((g) => g.id === b.id))];
}
export function planTitle(u, id, entry) {
	if (id === DEFAULT) return t('默认');
	if (id === SUBSCRIPTION) return (u.sources || []).find((s) => s.source === u.status.intent?.source)?.name || t('订阅自带');
	return entry?.name || id;
}
export const planIcons = { pin: ['pin', 'red'], briefcase: ['briefcase', 'blue'], house: ['home', 'orange'], plane: ['plane', 'cyan'],
	game: ['game', 'purple'], film: ['film', 'pink'], book: ['book', 'green'], globe: ['globe', 'indigo'] };
const iconNames = { pin: t('定位针'), briefcase: t('公文包'), house: t('房子'), plane: t('飞机'), game: t('手柄'), film: t('影片'), book: t('书'), globe: t('地球') };
export function planIcon(id, entry, size = 24) {
	const [name, tint] = id === DEFAULT ? ['shield', 'indigo'] : id === SUBSCRIPTION ? ['link', 'blue'] : planIcons[entry?.icon] || ['list', 'gray'];
	return h('span', { class: 'ow-plan-icon', 'data-tint': tint, style: `--ow-plan-icon: ${size}px` }, icon(name, Math.round(size * 0.62), 2.2));
}
const freeIcon = (plans) => Object.keys(planIcons).find((id) => !plans.some((p) => p.icon === id)) || 'pin';
export function copyName(name, taken) {
	for (let n = 1; ; n++) if (!taken.includes(`${name} - ${n}`)) return `${name} - ${n}`;
}

export const planOrder = (plans) => [...plans.filter((p) => p.id === DEFAULT), ...plans.filter((p) => p.id === SUBSCRIPTION), ...plans.filter((p) => p.id !== DEFAULT && p.id !== SUBSCRIPTION)];

export async function savePlan(u, v, edit, { routing = true } = {}) {
	if (v.id === DEFAULT || v.id === SUBSCRIPTION) {
		const plan = { ...copyOf(v.plan), id: newID('plan-'), icon: freeIcon(v.plans),
			name: copyName(planTitle(u, v.id, v.entry), v.plans.map((p) => planTitle(u, p.id, p))) };
		plan.groups = withBuiltins(plan.groups);
		edit(plan);
		await u.savePolicy((now) => ({ ...now, plans: [...(now.plans || []), plan], plan_id: v.current === v.id ? plan.id : now.plan_id }));
		u.memory.plan = plan.id;
		return plan.id;
	}
	await u.savePolicy((now) => {
		const plans = now.plans || [];
		const at = plans.findIndex((p) => p.id === v.id);
		const plan = structuredClone(at >= 0 ? plans[at] : { id: v.id });
		if (routing) {
			if (JSON.stringify([plan.groups || [], plan.rules || [], plan.final || '']) !== v.stored)
				throw Error('configuration revision changed');
			plan.groups = withBuiltins(structuredClone(v.plan.groups));
		}
		edit(plan);
		return { ...now, plans: at >= 0 ? plans.map((p, i) => (i === at ? plan : p)) : [...plans, plan] };
	});
	return v.id;
}
export async function usePlan(u, id) {
	await u.savePolicy((now) => ({ ...now, plan_id: id }));
	u.memory.plan = undefined;
	await u.refresh();
}
export async function checkTemplate(u) {
	u.memory.template = 'checking';
	try {
		const r = await u.run('template_check');
		if (r?.updated) {
			const v = await loadView(u, DEFAULT).catch(() => null);
			u.toast(t('分流模板已更新'), v?.template?.generated ? t('更新到 {date}', { date: v.template.generated.slice(0, 10) }) : '');
			await u.refresh();
		} else u.toast(t('分流模板已是最新'));
	} catch (e) {
		if (e.name === 'AbortError') throw e;
		u.toast(t('暂时无法检查分流模板'), diagnosticMessage(e.message), { tone: 'error' });
	} finally {
		u.memory.template = '';
	}
}

export function planMenu(u, v, entry) {
	const id = entry.id, user = id !== DEFAULT && id !== SUBSCRIPTION;
	const source = (u.sources || []).find((s) => s.source === u.status.intent?.source);
	const renewable = id === SUBSCRIPTION && source && source.kind !== 'file' && !source.login_required;
	const read = async () => (id === v.id ? v : loadView(u, id));
	return u.menu(t('「{name}」的更多操作', { name: planTitle(u, id, entry) }), () => [
		[t('复制方案…'), async () => nameDialog(u, await read(), 'duplicate'), entry.rules > maxRules ? { disabled: true, note: t('规则超过 {n} 条，不能复制', { n: maxRules }) } : {}],
		user && [t('重命名和图标…'), async () => nameDialog(u, await read(), 'rename')],
		id === DEFAULT && [t('检查模板更新'), () => checkTemplate(u), { disabled: u.memory.template === 'checking' }],
		renewable && [t('更新'), async () => {
			await importSource(u, source.source);
			await u.refresh();
		}],
		user && '-',
		user && [t('删除方案…'), async () => removePlan(u, await read()), { danger: true }],
	]);
}
const blank = () => ({ groups: [{ id: PROXY, name: 'Proxy', kind: 'selector', others: [AUTO, 'region:*', '@direct'], all: true, members: [] },
	{ id: AUTO, name: 'Auto', kind: 'urltest', all: true, members: [] }], final: PROXY });
const copyOf = (p) => structuredClone(Object.fromEntries(['groups', 'rules', 'final', 'hidden_regions', 'template'].filter((k) => p?.[k] !== undefined).map((k) => [k, p[k]])));
export function nameDialog(u, v, mode) {
	const shown = planTitle(u, v.id, v.entry);
	const taken = new Set(v.plans.filter((p) => !(mode === 'rename' && p.id === v.id)).map((p) => planTitle(u, p.id, p)));
	const input = h('input', { required: mode === 'rename', maxlength: 64, value: mode === 'rename' ? shown : '' });
	let base = 'default';
	const unnamed = () => copyName(mode === 'duplicate' ? shown : base === 'blank' ? t('空白方案') : t('默认'), [...taken]);
	if (mode !== 'rename') input.placeholder = unnamed();
	let chosen = mode === 'rename' && planIcons[v.entry.icon] ? v.entry.icon : freeIcon(v.plans);
	const use = h('input', { type: 'checkbox', checked: true });
	const icons = h('div', { class: 'ow-plan-icons', role: 'radiogroup', 'aria-label': t('图标') }, ...Object.keys(planIcons).map((id) => {
		const b = h('button', { type: 'button', role: 'radio', class: 'ow-plan-icon-pick', 'aria-checked': String(id === chosen), 'aria-label': iconNames[id], tabIndex: id === chosen ? 0 : -1 },
			planIcon('', { icon: id }, 32));
		b.addEventListener('click', () => {
			chosen = id;
			for (const x of icons.children) {
				x.setAttribute('aria-checked', String(x === b));
				x.tabIndex = x === b ? 0 : -1;
			}
		});
		return b;
	}));
	icons.addEventListener('keydown', (e) => {
		const all = [...icons.children], at = all.indexOf(document.activeElement);
		const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
		if (at < 0 || !step) return;
		e.preventDefault();
		const next = all[(at + step + all.length) % all.length];
		next.click();
		next.focus();
	});
	const fields = [field(t('名称'), input), h('div', { class: 'ow-field' }, h('span', {}, t('图标')), icons)];
	if (mode === 'new') fields.push(h('div', { class: 'ow-field' }, h('span', {}, t('基于')),
		segment(u, t('基于'), [['default', t('默认')], ['blank', t('空白方案')]], base, (x) => { base = x; input.placeholder = unnamed(); }, { full: true })));
	if (mode !== 'rename') fields.push(h('label', { class: 'ow-check' }, use, t('创建后改用这套方案')));
	const save = u.button(mode === 'rename' ? t('重命名') : mode === 'duplicate' ? t('复制') : t('创建'), async (e) => {
		e?.preventDefault?.();
		const name = input.value.trim() || (mode === 'rename' ? '' : unnamed());
		if (!input.reportValidity()) return;
		if (taken.has(name)) throw Error(t('已有同名的方案'));
		if (mode === 'rename') {
			await u.savePolicy((now) => ({ ...now, plans: (now.plans || []).map((p) => (p.id === v.id ? { ...p, name, icon: chosen } : p)) }));
		} else {
			const seed = mode === 'duplicate' ? v.plan : base === 'blank' ? blank() : v.id === DEFAULT ? v.plan : (await loadView(u, DEFAULT)).plan;
			const plan = { ...copyOf(seed), id: newID('plan-'), name, icon: chosen };
			await u.savePolicy((now) => ({ ...now, plans: [...(now.plans || []), plan], plan_id: use.checked ? plan.id : now.plan_id }));
			u.memory.plan = plan.id;
		}
		d.close();
		await u.refresh();
	}, 'ow-primary');
	save.type = 'submit';
	const body = h('form', { class: 'ow-stack' }, ...fields, u.foot(u.button(t('取消'), () => d.close()), save));
	body.addEventListener('submit', (e) => {
		e.preventDefault();
		save.click();
	});
	const d = u.dialog(mode === 'rename' ? t('重命名和图标') : mode === 'duplicate' ? t('复制方案') : t('新建方案'), body,
		{ description: mode === 'duplicate' ? t('复制「{name}」的规则和策略组', { name: shown }) : '' });
	input.select();
}
function removePlan(u, v) {
	const name = planTitle(u, v.id, v.entry), n = (v.plan.rules || []).length;
	const inUse = v.current === v.id;
	return u.confirm(t('删除「{name}」？', { name }),
		inUse ? t('这是正在使用的方案，删除后改用「默认」。它的 {n} 条规则会一起删除，无法恢复。', { n })
			: t('它的 {n} 条规则会一起删除，无法恢复。正在使用的「{current}」不受影响。', { n, current: planTitle(u, v.current, v.plans.find((p) => p.id === v.current)) }),
		t('删除'), async () => {
			await u.savePolicy((now) => ({ ...now, plans: (now.plans || []).filter((p) => p.id !== v.id), plan_id: now.plan_id === v.id ? DEFAULT : now.plan_id }));
			u.memory.plan = undefined;
			await u.refresh();
		});
}

const kinds = [['selector', t('手选')], ['urltest', t('自动测速')], ['fallback', t('故障转移')], ['loadbalance', t('负载均衡')]];
export const kindNames = Object.fromEntries(kinds);
const intervals = [['60', t('每 1 分钟')], ['300', t('每 5 分钟')], ['600', t('每 10 分钟')], ['1800', t('每 30 分钟')]];
const base = [PROXY, AUTO];
// WARP is a member of every manual group by itself: one that was ticked by hand counts only where
// it is all the group has.
const chosenOthers = (g) => (g?.others || []).filter((id) => id !== WARP);
const onlyWARP = (g) => (g?.kind || 'selector') === 'selector' && g?.others?.includes(WARP) && !chosenOthers(g).length && !g.members?.length && !g.all && !g.filter;
function membersLine(v, g) {
	const names = (onlyWARP(g) ? [WARP] : chosenOthers(g)).map(v.name);
	if ((g.members || []).length) names.push(t('{n} 个节点', { n: g.members.length }));
	const members = names.length > 3 ? t('{names} 等 {n} 项', { names: names.slice(0, 3).join(t('、')), n: names.length }) : names.join(t('、'));
	const all = g.all ? t('所有节点') : g.filter ? t('名称匹配 {filter}', { filter: g.filter }) : '';
	return [members, all].filter(Boolean).join(t('、'));
}
const groupLine = (v, g) => [kindNames[g.kind || 'selector'] || g.kind, membersLine(v, g)].filter(Boolean).join(' · ');
function usesOf(v, id) {
	const p = v.plan;
	return (p.rules || []).filter((r) => r.target === id).length + (p.groups || []).filter((g) => g.others?.includes(id)).length + (p.final === id ? 1 : 0)
		+ [{ via: v.warp?.via || v.exits.warp?.via }, v.exits.vpngate, ...v.mesh].filter((x) => x?.via === id).length;
}
export function sortable(u, list, move) {
	let from = -1;
	list.addEventListener('dragstart', (e) => {
		const row = e.target.closest?.('[data-index]');
		if (!row || row.parentElement !== list) return;
		from = Number(row.dataset.index);
		row.classList.add('is-dragging');
		e.dataTransfer.effectAllowed = 'move';
		e.dataTransfer.setData('text/plain', String(from));
	});
	list.addEventListener('dragend', (e) => {
		from = -1;
		e.target.closest?.('[data-index]')?.classList.remove('is-dragging');
		list.querySelector('.is-drop')?.classList.remove('is-drop');
	});
	list.addEventListener('dragover', (e) => {
		const row = e.target.closest?.('[data-index]');
		if (from < 0 || !row || row.parentElement !== list || row.dataset.fixed) return;
		e.preventDefault();
		if (!row.classList.contains('is-drop')) {
			list.querySelector('.is-drop')?.classList.remove('is-drop');
			row.classList.add('is-drop');
		}
	});
	list.addEventListener('drop', async (e) => {
		const row = e.target.closest?.('[data-index]');
		const old = from;
		from = -1;
		if (old < 0 || !row || row.dataset.fixed) return;
		e.preventDefault();
		row.classList.remove('is-drop');
		const to = Number(row.dataset.index);
		if (to === old) return;
		try {
			await move(old, to);
		} catch (err) {
			if (err.name !== 'AbortError') u.report(row, err);
		}
	});
	return list;
}
const moved = (list, from, to) => {
	const next = list.slice();
	next.splice(to, 0, next.splice(from, 1)[0]);
	return next;
};

function showRules(u, name) {
	u.memory.ruleQuery = name;
	u.memory.rulesTab = 'rules';
	history.replaceState(history.state, '', '#rules/rules');
	return u.refresh();
}
async function deleteGroup(u, v, g) {
	const at = (v.plan.groups || []).indexOf(g);
	const id = await savePlan(u, v, (p) => {
		p.groups = p.groups.filter((x) => x.id !== g.id);
	});
	await u.refresh();
	u.toast(t('已删除「{name}」', { name: g.name }), '', { seconds: 5, undo: async () => {
		const now = await loadView(u, id);
		await savePlan(u, now, (p) => {
			const next = p.groups.slice();
			next.splice(Math.min(at, next.length), 0, g);
			p.groups = next;
		});
		await u.refresh();
	} });
}

export function groupDetail(u, v, g, live) {
	const ruled = (v.plan.rules || []).filter((r) => r.target === g.id).length;
	const now = groupNow(v, g, live);
	const back = h('a', { class: 'ow-button ow-sm ow-back-link', href: '#rules/groups' }, icon('back', 14, 2), t('策略组'));
	const edit = u.button(t('编辑策略组'), () => groupDialog(u, v, g.id));
	edit.dataset.focusKey = 'group-edit';
	const uses = h('button', { type: 'button', class: 'ow-kv ow-kv-link', disabled: !ruled }, h('span', { class: 'ow-label' }, h('span', {}, t('被规则使用'))),
		h('span', { class: 'ow-kv-value' }, t('{n} 条', { n: ruled })), ruled ? icon('right', 14, 2) : null);
	uses.addEventListener('click', () => showRules(u, g.name));
	const fact = (label, value) => h('div', { class: 'ow-kv' }, h('span', { class: 'ow-label' }, h('span', {}, label)), h('span', { class: 'ow-kv-value' }, value));
	return h('section', { class: 'ow-stack ow-rule-pane', 'aria-label': g.name },
		h('div', { class: 'ow-pane-head' }, back, h('h2', {}, g.name),
			h('small', { class: 'ow-muted' }, [now.line, ruled && t('被 {n} 条规则使用', { n: ruled })].filter(Boolean).join(' · ')), h('span', { class: 'ow-spacer' }), edit),
		h('div', { class: 'ow-rule-detail' },
			h('section', { class: 'ow-field ow-stacked ow-group-detail' }, h('span', {}, t('成员')),
				live?.has(g.id) ? live.panel(g.id) : h('p', { class: 'ow-muted' }, t('用上这套方案后，这里列出成员和它们的延迟'))),
			h('section', { class: 'ow-field ow-stacked' }, h('span', {}, t('设置')),
				h('div', { class: 'ow-list ow-kv-list' }, fact(t('类型'), kindNames[g.kind || 'selector'] || g.kind), fact(t('成员'), membersLine(v, g) || '—'), uses))));
}
function groupNow(v, g, live) {
	const now = live?.now(g.id);
	return { line: now ? [kindNames[g.kind || 'selector'] || g.kind, now.name].join(' · ') : groupLine(v, g), latency: now && latencyText(now.sample) };
}
export function groupsTab(u, v, live = null) {
	const groups = v.plan.groups || [];
	const saveGroups = (next) => savePlan(u, v, (p) => { p.groups = next; }).then(() => u.refresh());
	const listOf = (title, ids) => {
		const rows = ids.map((id, at) => {
			const g = groups.find((x) => x.id === id);
			const index = groups.indexOf(g);
			const uses = usesOf(v, id);
			const ruled = (v.plan.rules || []).filter((r) => r.target === id).length;
			const more = u.menu(t('「{name}」的更多操作', { name: g.name }), () => [
				[t('编辑…'), () => groupDialog(u, v, id)],
				[t('被 {n} 条规则使用', { n: ruled }), () => showRules(u, g.name), { disabled: !ruled }],
				'-',
				[t('上移'), () => saveGroups(moved(groups, index, groups.indexOf(groups.find((x) => x.id === ids[at - 1])))), { disabled: at === 0 }],
				[t('下移'), () => saveGroups(moved(groups, index, groups.indexOf(groups.find((x) => x.id === ids[at + 1])))), { disabled: at === ids.length - 1 }],
				'-',
				[uses ? t('删除（{n} 处在用）', { n: uses }) : t('删除'), () => deleteGroup(u, v, g), { danger: !uses, disabled: !!uses || id === PROXY, note: uses ? t('先改掉在用它的规则和策略组') : '' }],
			]);
			more.dataset.focusKey = 'group-more:' + id;
			const now = groupNow(v, g, live);
			const open = h('button', { type: 'button', class: 'ow-group-open-text' }, h('strong', {}, g.name), h('small', {}, now.line));
			open.addEventListener('click', () => u.go('rules', 'group:' + id));
			const row = h('div', { class: 'ow-group-item ow-group-row', draggable: 'true', 'data-index': String(index) },
				h('span', { class: 'ow-rule-grip', 'aria-hidden': 'true' }, icon('grip', 16)), open, now.latency || h('span'), more);
			row.addEventListener('contextmenu', (e) => {
				e.preventDefault();
				more.click();
			});
			return row;
		});
		const list = sortable(u, h('div', { class: 'ow-card ow-group-card' }, ...rows), (from, to) => saveGroups(moved(groups, from, to)));
		return h('section', { class: 'ow-group-section', 'aria-label': title },
			h('div', { class: 'ow-group-section-head' }, h('strong', {}, title)),
			rows.length ? list : h('div', { class: 'ow-card ow-group-card' }, emptyState({ icon: 'layers', title: t('还没有策略组'), text: t('新建一个，再让规则指向它'), flat: true })));
	};
	const hidden = v.plan.hidden_regions || [];
	const regionRows = [...(v.groups || []).filter((g) => g.id.startsWith('region:')).map((g) => ({ code: g.id.slice(7), count: g.members.length })),
		...hidden.map((code) => ({ code, hidden: true }))].map((r) => {
		const where = region(r.code) || { code: r.code, name: r.code };
		const more = u.menu(t('「{name}」的更多操作', { name: where.name }), [[r.hidden ? t('显示') : t('隐藏'), () => savePlan(u, v, (p) => {
			const list = new Set(p.hidden_regions || []);
			if (r.hidden) list.delete(r.code);
			else list.add(r.code);
			p.hidden_regions = list.size ? [...list] : undefined;
		}, { routing: false }).then(() => u.refresh())]]);
		return h('div', { class: 'ow-group-item' + (r.hidden ? ' is-off' : '') },
			h('span', { class: 'ow-group-text' }, h('strong', { class: 'ow-flag-name' }, regionFlag(where), where.name),
				h('small', {}, r.hidden ? t('已隐藏') : [t('自动测速'), t('{n} 个节点', { n: r.count })].join(' · '))), more);
	});
	const services = groups.filter((g) => !base.includes(g.id)).map((g) => g.id);
	return h('div', { class: 'ow-groups-tab' },
		h('div', { class: 'ow-stack' },
			listOf(t('基础'), groups.filter((g) => base.includes(g.id)).map((g) => g.id)),
			listOf(t('服务'), services)),
		h('div', { class: 'ow-stack' },
			h('section', { class: 'ow-group-section', 'aria-label': t('地区') },
				h('div', { class: 'ow-group-section-head' }, h('strong', {}, t('地区'))),
				regionRows.length ? h('div', { class: 'ow-card ow-group-card' }, ...regionRows) : h('p', { class: 'ow-muted' }, t('节点名称里没有认得出的地区')))));
}
// The router's networks, and VPN Gate while it is on, are ways out of every plan. WARP is chosen in
// the manual groups: only a rule that goes to it already still lists it.
const waysOut = (v, current) => [...v.mesh.map((m) => ['mesh:' + m.id, m.name]),
	...[[WARP, t('WARP 出口')], ['exit:vpngate', t('VPN Gate 出口')]].filter(([id]) => v.exits[id.slice(5)]?.enabled && (id !== WARP || id === current))];

function otherChoices(v, self) {
	const groups = (v.plan.groups || []).filter((g) => g.id !== self).map((g) => [g.id, g.name]);
	const regions = (v.groups || []).filter((g) => g.id.startsWith('region:')).map((g) => [g.id, v.name(g.id)]);
	return [...groups, ['region:*', t('所有地区')], ...regions, ...waysOut(v), ['@direct', t('直连')], ['@reject', t('拦截')]];
}
export async function groupDialog(u, v, id = '') {
	const groups = v.plan.groups || [];
	const g = groups.find((x) => x.id === id) || null;
	const ready = (u.sources || []).filter((x) => x.ready && !x.revoked);
	const latencies = u.rpc('latencies', { method: 'url' }).catch(() => ({}));
	const all = [];
	for (const s of ready) for (const n of await pages(u, s.source, 'nodes')) if (n.availability !== 'unsupported') all.push({ s, n });
	const speeds = await latencies;
	const title = h('input', { required: true, maxlength: 128, placeholder: t('例如 游戏加速') }),
		kind = select(t('类型'), kinds, g?.kind || 'selector', () => counted()),
		url = h('input', { type: 'url', class: 'ow-mono', maxlength: 256, placeholder: 'https://www.gstatic.com/generate_204', value: g?.options?.url || '' }),
		interval = select(t('测速间隔'), intervals, String(g?.options?.interval || 300)),
		probe = h('div', { class: 'ow-field-pair' }, field(t('测试地址'), url), field(t('测速间隔'), interval)),
		everyNode = h('input', { type: 'checkbox', checked: !!g?.all }),
		filter = h('input', { type: 'text', class: 'ow-mono', maxlength: 256, placeholder: t('例如 (?i)香港|HK'), spellcheck: false, value: g?.filter || '' }),
		exclude = h('input', { type: 'text', class: 'ow-mono', maxlength: 256, placeholder: t('例如 (?i)过期|剩余'), spellcheck: false, value: g?.exclude || '' }),
		filterHint = h('small', {}),
		query = h('input', { type: 'search', placeholder: t('搜索节点或地区'), 'aria-label': t('搜索节点或地区') }),
		picker = h('div', { class: 'ow-picker ow-region-picker' }),
		count = h('small', {}),
		choices = [];
	const others = chosenOthers(g);
	const offered = otherChoices(v, id);
	for (const o of others) if (!offered.some(([x]) => x === o)) offered.push([o, v.name(o)]);
	const otherList = h('div', { class: 'ow-chips ow-other-members', role: 'group', 'aria-label': t('其他成员') });
	const drawOthers = () => otherList.replaceChildren(...[...others.map((o) => offered.find(([x]) => x === o)), ...offered.filter(([x]) => !others.includes(x))].map(([o, name]) => {
		const box = h('input', { type: 'checkbox', checked: others.includes(o) });
		box.addEventListener('change', () => {
			if (box.checked) others.push(o);
			else others.splice(others.indexOf(o), 1);
			drawOthers();
			counted();
			otherList.querySelector('[data-member="' + CSS.escape(o) + '"] input')?.focus();
		});
		const at = others.indexOf(o);
		return h('label', { class: 'ow-chip-check', 'data-member': o }, box, at >= 0 ? h('span', { class: 'ow-chip-order' }, String(at + 1)) : null, name);
	}));
	const several = new Set(all.map(({ s }) => s.source)).size > 1;
	const regions = new Map();
	for (const { s, n } of all) {
		const where = regionOf(n.name, n.id);
		const key = where?.code || '';
		if (!regions.has(key)) regions.set(key, { key, where, rows: [] });
		const choice = {
			checked: !!g?.members?.some((r) => r.node === n.id && r.source === s.source),
			text: (n.name + ' ' + (where?.name || '') + ' ' + (where?.code || '')).toLowerCase(),
			name: n.name,
			ref: { source: s.source, node: n.id },
			row: null,
		};
		choice.draw = () => {
			if (choice.row) return choice.row;
			const b = h('input', { type: 'checkbox' });
			b.checked = choice.checked;
			b.addEventListener('change', () => {
				choice.checked = b.checked;
				counted();
			});
			const sample = speeds[n.id];
			choice.row = h('label', { class: 'ow-pick' }, b, regionFlag(where) || h('span', { 'aria-hidden': 'true' }),
				h('span', {}, h('strong', {}, n.name), h('small', {}, [protocolNames[n.protocol] || n.protocol, several && (s.name || s.source)].filter(Boolean).join(' · '))),
				sample?.latency ? h('span', { class: 'ow-latency', 'data-tone': latencyTone(sample) }, sample.latency.delay_ms + ' ms')
					: sample?.error ? h('span', { class: 'ow-latency', 'data-tone': 'bad' }, t('超时')) : h('span'));
			return choice.row;
		};
		choices.push(choice);
		regions.get(key).rows.push(choice);
	}
	const blocks = [...regions.values()].sort((x, y) => Number(!x.where) - Number(!y.where));
	const heads = blocks.map((r) => h('div', { class: 'ow-region-head' }, r.where ? regionFlag(r.where) : null, h('strong', {}, r.where?.name || t('其他')), h('small', {})));
	const regionLimit = 30;
	const whole = new Set();
	const regexp = (text) => new RegExp(text.replace(/^\(\?i\)/, ''), text.startsWith('(?i)') ? 'i' : '');
	let matchers = null;
	function counted() {
		const n = choices.filter((c) => c.checked).length;
		probe.hidden = kind.value === 'selector';
		count.textContent = n ? t('已选 {n} 个', { n }) : '';
		blocks.forEach((r, i) => (heads[i].lastChild.textContent = t('已选 {picked} / {total}', { picked: r.rows.filter((c) => c.checked).length, total: r.rows.length })));
	}
	function matched() {
		matchers = null;
		for (const box of [filter, exclude]) box.removeAttribute('aria-invalid');
		try {
			matchers = [filter, exclude].map((box) => {
				const text = box.value.trim();
				try {
					return text ? regexp(text) : null;
				} catch (e) {
					box.setAttribute('aria-invalid', 'true');
					throw e;
				}
			});
		} catch (_) {
			return (filterHint.textContent = t('正则写法不对'));
		}
		const [take, skip] = matchers;
		if (!everyNode.checked && !take) return (filterHint.textContent = t('正则；名称匹配的新节点自动加入'));
		const n = new Set(Object.values(v.nodes || {}).filter((name) => (everyNode.checked || take.test(name)) && !skip?.test(name))).size;
		filterHint.textContent = t('现在匹配 {n} 个节点', { n });
	}
	function draw() {
		const q = query.value.trim().toLowerCase();
		picker.replaceChildren(...blocks.flatMap((r, i) => {
			const rows = r.rows.filter((c) => !q || c.text.includes(q));
			if (!rows.length) return [];
			const shown = whole.has(r.key) ? rows : rows.filter((c, at) => at < regionLimit || c.checked);
			const rest = rows.length - shown.length;
			const more = rest > 0 && u.button(t('显示全部 {n} 个', { n: rows.length }), () => {
				whole.add(r.key);
				draw();
			}, 'ow-link ow-pick-more');
			return [heads[i], ...shown.map((c) => c.draw()), ...(more ? [more] : [])];
		}));
		if (!picker.firstChild) picker.append(h('p', { class: 'ow-empty' }, t('没有匹配的节点')));
	}
	let typing;
	query.addEventListener('input', () => {
		clearTimeout(typing);
		typing = setTimeout(draw, 150);
	});
	for (const box of [filter, exclude]) box.addEventListener('input', matched);
	everyNode.addEventListener('change', matched);
	title.value = g?.name || '';
	const save = u.button(g ? t('保存') : t('创建'), async () => {
		if (!title.reportValidity()) return;
		const name = title.value.trim();
		if (groups.some((x) => x.name === name && x.id !== id)) throw Error(t('已有同名的策略组'));
		if (!matchers) throw Error(t('按名称匹配的正则写法不对'));
		const members = choices.filter((c) => c.checked).map((c) => c.ref);
		const bare = !members.length && !others.length && !everyNode.checked && !filter.value.trim();
		const kept = bare && kind.value === 'selector' && onlyWARP(g) ? [WARP] : others;
		if (bare && !kept.length) throw Error(t('至少选一个成员，或包含所有节点'));
		const next = { ...g, id: g?.id || newID('local:'), name, kind: kind.value, members, others: kept.length ? kept : undefined,
			all: everyNode.checked || undefined, filter: filter.value.trim() || undefined, exclude: exclude.value.trim() || undefined };
		const options = { ...(g?.options || {}) };
		if (kind.value !== 'selector') {
			if (url.value.trim()) options.url = url.value.trim();
			else delete options.url;
			options.interval = Number(interval.value);
		}
		next.options = Object.keys(options).length ? options : undefined;
		await savePlan(u, v, (p) => {
			const list = p.groups || [];
			p.groups = g ? list.map((x) => (x.id === g.id ? next : x)) : [...list, next];
		});
		d.close();
		await u.refresh();
	}, 'ow-primary');
	const body = h('div', { class: 'ow-stack' },
		h('div', { class: 'ow-field-pair' }, field(t('名称'), title), field(t('类型'), kind)),
		probe,
		h('div', { class: 'ow-field' }, h('span', {}, t('其他成员')), otherList),
		h('label', { class: 'ow-check' }, everyNode, t('包含所有节点')),
		h('div', { class: 'ow-field-pair' }, field(t('按名称匹配（可选）'), filter), field(t('排除（可选）'), exclude)),
		filterHint,
		h('div', { class: 'ow-field ow-stacked' }, h('span', { class: 'ow-row' }, t('手动挑选的节点'), count), h('label', { class: 'ow-search ow-search-lg' }, icon('search', 14), query), picker),
		u.foot(u.button(t('取消'), () => d.close()), save));
	drawOthers();
	matched();
	counted();
	draw();
	const d = u.dialog(g ? t('编辑策略组') : t('新建策略组'), body, {
		size: 'l',
		description: g ? g.name + ' · ' + (kindNames[g.kind || 'selector'] || g.kind) : t('加进方案「{plan}」', { plan: planTitle(u, v.id, v.entry) }),
	});
}

export function targetHeads(v, current) {
	const heads = [
		[t('策略组'), (v.plan.groups || []).map((g) => [g.id, g.name])],
		[t('地区'), (v.groups || []).filter((g) => g.id.startsWith('region:')).map((g) => [g.id, v.name(g.id)])],
		[t('组网'), waysOut(v).filter(([id]) => id.startsWith('mesh:'))],
		[t('链式出口'), waysOut(v, current).filter(([id]) => id.startsWith('exit:'))],
		['', [['@direct', t('直连')], ['@reject', t('拦截')]]],
	].filter(([, list]) => list.length);
	if (current && !heads.some(([, list]) => list.some(([id]) => id === current))) heads.push(['', [[current, t('不可用 · {name}', { name: v.name(current) })]]]);
	return heads;
}
