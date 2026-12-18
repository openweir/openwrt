import { h, nodeLabel, field, select, pages, icon, emptyState, regionFlag, latencyTone, protocolNames, segment, diagnosticMessage } from '../dom.js';
import { regionOf, region } from '../regions.js';
import { t } from '../i18n.js';
import { importSource } from './sources.js';
import { latencyText } from './proxy.js';

// 分流方案: each plan holds the whole routing, its groups, rules and where everything else goes. The
// default one follows the routing template and the subscription's own routing follows the
// subscription; a change to either is made on a copy of it.
export const DEFAULT = 'default';
export const SUBSCRIPTION = 'subscription';
export const PROXY = 'local:Proxy';
const AUTO = 'local:Auto';
const maxRules = 4096;
const newID = (prefix) => prefix + Array.from(crypto.getRandomValues(new Uint32Array(2)), (x) => x.toString(16)).join('');

// The routing page's view of a plan (the one in use unless id names another), with the names its
// rules and groups refer to.
export async function loadView(u, id) {
	const v = await u.rpc('routing', id ? { id } : {});
	v.groups = (v.groups || []).map((g) => (g.id.startsWith('region:') ? { ...g, name: region(g.id.slice(7))?.name || g.name } : g));
	v.id = v.plan.id;
	// The routing as the router keeps it, to tell a change made elsewhere; the groups as it routes
	// by them, Proxy and Auto among them even where the plan leaves them out.
	v.stored = JSON.stringify([v.plan.groups || [], v.plan.rules || [], v.plan.final || '']);
	v.plan.groups = withBuiltins(v.plan.groups);
	v.entry = v.plans.find((p) => p.id === v.id) || { id: v.id };
	const names = new Map([...(v.groups || []).map((g) => [g.id, nodeLabel(g.name)]), ...(v.plan.groups || []).map((g) => [g.id, nodeLabel(g.name)]), ...Object.entries(v.nodes || {}).map(([id, name]) => [id, nodeLabel(name)])]);
	v.name = (id) => ({ '@direct': t('直连'), '@reject': t('拦截'), 'region:*': t('所有地区'), 'exit:warp': t('WARP 出口'), 'exit:vpngate': t('VPN Gate 出口') })[id]
		|| names.get(id)
		|| (id.startsWith('region:') ? region(id.slice(7))?.name || id.slice(7)
			: id.startsWith('mesh:') ? (v.plan.mesh || []).find((m) => 'mesh:' + m.id === id)?.name || id : id);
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
// A plan's icon, as the apps draw it: the default plan's shield, the subscription's link, the user's
// own, or a list where a plan has none.
export const planIcons = { pin: ['pin', 'red'], briefcase: ['briefcase', 'blue'], house: ['home', 'orange'], plane: ['plane', 'cyan'],
	game: ['game', 'purple'], film: ['film', 'pink'], book: ['book', 'green'], globe: ['globe', 'indigo'] };
const iconNames = { pin: t('定位针'), briefcase: t('公文包'), house: t('房子'), plane: t('飞机'), game: t('手柄'), film: t('影片'), book: t('书'), globe: t('地球') };
export function planIcon(id, entry, size = 24) {
	const [name, tint] = id === DEFAULT ? ['shield', 'indigo'] : id === SUBSCRIPTION ? ['link', 'blue'] : planIcons[entry?.icon] || ['list', 'gray'];
	return h('span', { class: 'ow-plan-icon', 'data-tint': tint, style: `--ow-plan-icon: ${size}px` }, icon(name, Math.round(size * 0.62), 2.2));
}
// The icon a new plan suggests: the first one no other plan has.
const freeIcon = (plans) => Object.keys(planIcons).find((id) => !plans.some((p) => p.icon === id)) || 'pin';
// The name a copy of a plan gets: its name and the first number no plan has, as in every language.
export function copyName(name, taken) {
	for (let n = 1; ; n++) if (!taken.includes(`${name} - ${n}`)) return `${name} - ${n}`;
}

// The plans in the order the list shows them: the default, the subscription's, then the user's.
export const planOrder = (plans) => [...plans.filter((p) => p.id === DEFAULT), ...plans.filter((p) => p.id === SUBSCRIPTION), ...plans.filter((p) => p.id !== DEFAULT && p.id !== SUBSCRIPTION)];

// A change to the shown plan, made by edit on it as the router keeps it now; it resolves to the
// plan changed. The default and the subscription's plans are never changed: the change is made on a
// copy named after it, which takes its place where it is used and shown. A plan changed elsewhere
// since the page read it is not changed over.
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
// The template 默认 follows, as the plan list's note says it.
export function templateNote(v) {
	const when = v.template?.generated ? v.template.generated.slice(0, 10) : '';
	return when ? t('「默认」基于 {date} 的分流模板', { date: when }) : t('「默认」基于内置分流模板');
}
// 检查模板更新: what it found goes to a toast.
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

// A plan's menu in the list, as its right-click or ⋯ opens it: copy; rename and its icon; check the
// template, or update the subscription; delete. What acts on a plan reads it first.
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
// A blank plan: every node in Proxy, by hand, the fastest or by region, and the rest through it.
const blank = () => ({ groups: [{ id: PROXY, name: 'Proxy', kind: 'selector', others: [AUTO, 'region:*', '@direct'], all: true, members: [] },
	{ id: AUTO, name: 'Auto', kind: 'urltest', all: true, members: [] }], final: PROXY });
const copyOf = (p) => structuredClone(Object.fromEntries(['groups', 'rules', 'final', 'hidden_regions', 'exits', 'mesh', 'template'].filter((k) => p?.[k] !== undefined).map((k) => [k, p[k]])));
// 新建, 复制 and 重命名 share one form: the name, what a new plan starts from, and whether to use it.
export function nameDialog(u, v, mode) {
	const shown = planTitle(u, v.id, v.entry);
	const taken = new Set(v.plans.filter((p) => !(mode === 'rename' && p.id === v.id)).map((p) => planTitle(u, p.id, p)));
	const input = h('input', { required: mode === 'rename', maxlength: 64, value: mode === 'rename' ? shown : '' });
	let base = 'default';
	// Left empty, a new plan or a copy is named after what it starts from.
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
		segment(u, t('基于'), [['default', t('默认')], ['blank', t('空白方案')]], base, (x) => { base = x; input.placeholder = unnamed(); }, { full: true }),
		h('small', {}, t('空白方案只有 Proxy、Auto 和按地区自动生成的组'))));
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
		{ description: mode === 'duplicate' ? t('复制「{name}」的规则、策略组、链式出口和组网', { name: shown }) : '' });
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

// ---- Groups --------------------------------------------------------------------------------------
const kinds = [['selector', t('手动选择')], ['urltest', t('自动测速')], ['fallback', t('故障转移')], ['loadbalance', t('负载均衡')]];
export const kindNames = Object.fromEntries(kinds);
const kindHint = { selector: t('在首页的节点里手动选'), urltest: t('定时测速，用延迟最低的'), fallback: t('按顺序用第一个可用的'), loadbalance: t('把连接分到多个成员') };
const intervals = [['60', t('每 1 分钟')], ['300', t('每 5 分钟')], ['600', t('每 10 分钟')], ['1800', t('每 30 分钟')]];
const base = [PROXY, AUTO];
// A group as its row says it: how it picks, then its first members.
function groupLine(v, g) {
	const names = (g.others || []).map(v.name);
	if ((g.members || []).length) names.push(t('{n} 个节点', { n: g.members.length }));
	const members = names.length > 3 ? t('{names} 等 {n} 项', { names: names.slice(0, 3).join(t('、')), n: names.length }) : names.join(t('、'));
	const all = g.all ? t('所有节点') : g.filter ? t('名称匹配 {filter}', { filter: g.filter }) : '';
	return [kindNames[g.kind || 'selector'] || g.kind, [members, all].filter(Boolean).join(t('、'))].filter(Boolean).join(' · ');
}
// Where a group is used: the rules that go to it, the groups it is a member of, the plan's last
// rule, and the exits and networks that go through it.
function usesOf(v, id) {
	const p = v.plan;
	return (p.rules || []).filter((r) => r.target === id).length + (p.groups || []).filter((g) => g.others?.includes(id)).length + (p.final === id ? 1 : 0)
		+ [p.exits?.warp, p.exits?.vpngate, ...(p.mesh || [])].filter((x) => x?.via === id).length;
}
// A list whose rows move by their handles; move(from, to) saves the new order.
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

// The rules that send traffic to a group, as the rules tab's search finds them by its name.
function showRules(u, name) {
	u.memory.ruleQuery = name;
	u.memory.rulesTab = 'rules';
	history.replaceState(history.state, '', '#rules/rules');
	return u.refresh();
}
// Deleting a group no rule or group uses takes effect at once; 撤销 puts it back for five seconds.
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

// A group's details, as the node panel shows it, with 编辑策略组; a group the router does not run
// now opens its form.
function groupDetail(u, v, g, live) {
	if (!live?.has(g.id)) return groupDialog(u, v, g.id);
	const edit = u.button(t('编辑策略组'), () => {
		d.close();
		return groupDialog(u, v, g.id);
	}, 'ow-text');
	const d = u.dialog(g.name, h('div', { class: 'ow-stack ow-group-detail' }, live.panel(g.id), u.foot(edit, h('span', { class: 'ow-spacer' }), u.button(t('完成'), () => d.close(), 'ow-primary'))),
		{ size: 'l', description: groupLine(v, g) });
}
// A group's row: its name over how it picks and the node it uses now, then that node's latency.
function groupNow(v, g, live) {
	const now = live?.now(g.id);
	return { line: now ? [kindNames[g.kind || 'selector'] || g.kind, now.name].join(' · ') : groupLine(v, g), latency: now && latencyText(now.sample) };
}
// 策略组: the plan's groups, Proxy and Auto first, then the regions made from the node names; the
// plan's networks and chained exits beside them. live is what the router runs, for the plan in use.
export function groupsTab(u, v, exits, live = null) {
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
			open.addEventListener('click', () => groupDetail(u, v, g, live));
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
			listOf(t('服务'), services),
			h('section', { class: 'ow-group-section', 'aria-label': t('地区') },
				h('div', { class: 'ow-group-section-head' }, h('strong', {}, t('地区'))),
				regionRows.length ? h('div', { class: 'ow-card ow-group-card' }, ...regionRows) : h('p', { class: 'ow-muted' }, t('节点名称里没有认得出的地区')))),
		h('div', { class: 'ow-stack' },
			section(t('组网'), meshRows(u, v, exits)),
			section(t('链式出口'), exitRows(u, v, exits))));
}
const section = (title, rows) => h('section', { class: 'ow-group-section', 'aria-label': title },
	h('div', { class: 'ow-group-section-head' }, h('strong', {}, title)), h('div', { class: 'ow-card ow-group-card' }, ...rows));

// The members a group can have besides nodes, in the order the list offers them.
function otherChoices(v, self) {
	const groups = (v.plan.groups || []).filter((g) => g.id !== self).map((g) => [g.id, g.name]);
	const regions = (v.groups || []).filter((g) => g.id.startsWith('region:')).map((g) => [g.id, v.name(g.id)]);
	return [...groups, ['region:*', t('所有地区')], ...regions, ['exit:warp', t('WARP 出口')], ['exit:vpngate', t('VPN Gate 出口')],
		...(v.plan.mesh || []).map((m) => ['mesh:' + m.id, m.name]), ['@direct', t('直连')], ['@reject', t('拦截')]];
}
// 新建 and 编辑策略组 share one form: the name and how it picks, its other members in the order
// checked, all or some of the pool's nodes by name, and nodes picked by hand under their regions.
export async function groupDialog(u, v, id = '') {
	const groups = v.plan.groups || [];
	const g = groups.find((x) => x.id === id) || null;
	const ready = (u.sources || []).filter((x) => x.ready && !x.revoked);
	const latencies = u.rpc('latencies', { method: 'url' }).catch(() => ({}));
	const all = [];
	// Subscriptions are read one after another: each read parses one on the router.
	for (const s of ready) for (const n of await pages(u, s.source, 'nodes')) if (n.availability !== 'unsupported') all.push({ s, n });
	const speeds = await latencies;
	const title = h('input', { required: true, maxlength: 128, placeholder: t('例如 游戏加速') }),
		kind = select(t('类型'), kinds, g?.kind || 'selector', () => counted()),
		hint = h('small', {}),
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
	// The other members, checked in order: the first is what a manual group starts on.
	const others = (g?.others || []).slice();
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
					: sample?.error ? h('span', { class: 'ow-latency', 'data-tone': 'bad' }, t('未响应')) : h('span'));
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
		hint.textContent = kindHint[kind.value];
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
		if (!members.length && !others.length && !everyNode.checked && !filter.value.trim()) throw Error(t('至少选一个成员，或包含所有节点'));
		const next = { ...g, id: g?.id || newID('local:'), name, kind: kind.value, members, others: others.length ? others : undefined,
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
		hint, probe,
		h('div', { class: 'ow-field' }, h('span', {}, t('其他成员')), otherList, h('small', {}, t('按勾选的顺序排在节点前面；手动选择的组默认用第一项'))),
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

// The ways out a plan can send its rules to, under their heads: its groups, the regions, its
// networks, the chained exits, then 直连 and 拦截.
export function targetHeads(v, current) {
	const heads = [
		[t('策略组'), (v.plan.groups || []).map((g) => [g.id, g.name])],
		[t('地区'), (v.groups || []).filter((g) => g.id.startsWith('region:')).map((g) => [g.id, v.name(g.id)])],
		[t('组网'), (v.plan.mesh || []).map((m) => ['mesh:' + m.id, m.name])],
		[t('链式出口'), [['exit:warp', t('WARP 出口')], ['exit:vpngate', t('VPN Gate 出口')]]],
		['', [['@direct', t('直连')], ['@reject', t('拦截')]]],
	].filter(([, list]) => list.length);
	if (current && !heads.some(([, list]) => list.some(([id]) => id === current))) heads.push(['', [[current, t('不可用 · {name}', { name: v.name(current) })]]]);
	return heads;
}

// ---- Chained exits ------------------------------------------------------------------------------
const protocols = [['masque', t('MASQUE（HTTP/2）')], ['wireguard', 'WireGuard']];
const viaChoices = (v) => [...(v.plan.groups || []).map((g) => [g.id, g.name]), ...(v.groups || []).filter((g) => g.id.startsWith('region:')).map((g) => [g.id, v.name(g.id)])];
function exitRows(u, v, exits) {
	const warp = v.plan.exits?.warp || {}, gate = v.plan.exits?.vpngate || {};
	const first = viaChoices(v)[0]?.[0];
	const state = (on, ready, waiting) => (on ? (ready ? h('span', { class: 'ow-state' }, h('i', { class: 'ow-dot good' }), t('已就绪')) : h('span', { class: 'ow-state' }, h('i', { class: 'ow-dot warn' }), waiting)) : h('span', { class: 'ow-muted' }, t('未启用')));
	const countries = (gate.countries?.length ? gate.countries : ['JP']).map((c) => region(c)?.name || c).join(t('、'));
	const via = (x) => t('经由 {via}', { via: x.via || first ? v.name(x.via || first) : t('直连') });
	const warpRow = h('button', { type: 'button', class: 'ow-group-item ow-group-open', 'data-focus-key': 'exit:warp' },
		h('span', { class: 'ow-group-text' }, h('strong', {}, t('WARP 出口')), h('small', {}, [via(warp), (protocols.find(([x]) => x === (warp.protocol || 'masque')) || protocols[0])[1]].join(' · '))),
		h('span', { class: 'ow-group-status' }, state(warp.enabled, exits?.warp?.registered, t('未注册'))));
	warpRow.addEventListener('click', () => warpDialog(u, v));
	const gateRow = h('button', { type: 'button', class: 'ow-group-item ow-group-open', 'data-focus-key': 'exit:vpngate' },
		h('span', { class: 'ow-group-text' }, h('strong', {}, t('VPN Gate 出口')), h('small', {}, [via(gate), countries].join(' · '))),
		h('span', { class: 'ow-group-status' }, state(gate.enabled, exits?.vpngate?.in_use?.length, t('取列表中'))));
	gateRow.addEventListener('click', () => vpnGateDialog(u, v));
	return [warpRow, gateRow];
}
// An exit's settings act as they change; 完成 only closes.
const exitSave = (u, v, key, change) => savePlan(u, v, (p) => {
	p.exits = { ...(p.exits || {}), [key]: { ...(p.exits?.[key] || {}), ...change } };
}, { routing: false });
const switchButton = (u, on, flip) => {
	const b = u.button('', async () => {
		const next = b.getAttribute('aria-checked') !== 'true';
		b.setAttribute('aria-checked', String(next));
		try {
			await flip(next);
		} catch (e) {
			b.setAttribute('aria-checked', String(!next));
			throw e;
		}
	}, 'ow-switch');
	b.setAttribute('role', 'switch');
	b.setAttribute('aria-checked', String(!!on));
	b.setAttribute('aria-label', t('启用'));
	return b;
};
export async function warpDialog(u, v) {
	const exits = await u.rpc('exits').catch(() => ({}));
	const warp = { ...(v.plan.exits?.warp || {}) };
	const via = viaChoices(v);
	const on = switchButton(u, warp.enabled, async (next) => {
		if (next && !exits.warp?.registered) await register();
		await exitSave(u, v, 'warp', { enabled: next, via: warp.via || via[0]?.[0], protocol: warp.protocol || 'masque' });
	});
	const viaPick = select(t('经由'), via, warp.via || via[0]?.[0] || '', (x) => exitSave(u, v, 'warp', { via: x }));
	const protoPick = select(t('协议'), protocols, warp.protocol || 'masque', async (x) => {
		if (exits.warp?.registered) await u.run('exit_write', { action: 'warp_register', args: { protocol: x } });
		await exitSave(u, v, 'warp', { protocol: x });
	});
	const account = h('div');
	const register = async () => {
		const r = await u.run('exit_write', { action: 'warp_register', args: { protocol: protoPick.value } });
		exits.warp = r?.warp || exits.warp;
		drawAccount();
	};
	function drawAccount() {
		const a = exits.warp;
		const again = u.menu(t('WARP 账户的操作'), [[t('重新注册'), register]]);
		account.replaceChildren(a?.registered
			? h('div', { class: 'ow-option' }, h('span', {}, h('strong', {}, t('已注册')), h('small', {}, [a.registered_at && t('{date} 注册', { date: String(a.registered_at).slice(5, 10) }), a.short_id && t('设备 {id}', { id: a.short_id })].filter(Boolean).join(' · '))), again)
			: h('div', { class: 'ow-option' }, h('span', {}, h('strong', {}, t('还没有注册')), h('small', {}, t('启用时经「经由」的组向 Cloudflare 注册一台设备'))), u.button(t('注册'), register, 'ow-sm')));
	}
	drawAccount();
	const d = u.dialog(t('WARP 出口'), h('div', { class: 'ow-stack' },
		h('p', { class: 'ow-muted' }, t('Cloudflare 能看到访问的网站，代理节点看不到。')),
		h('div', { class: 'ow-option ow-switch-row' }, h('strong', {}, t('启用')), on),
		field(t('经由'), viaPick),
		h('label', { class: 'ow-field' }, h('span', {}, t('协议')), protoPick, h('small', {}, t('只需要 TCP，任何节点都能当跳板；WireGuard 要节点能转发 UDP'))),
		account,
		u.foot(u.button(t('完成'), async () => {
			d.close();
			await u.refresh();
		}, 'ow-primary'))), { description: t('属于方案「{plan}」', { plan: planTitle(u, v.id, v.entry) }) });
}
export async function vpnGateDialog(u, v) {
	const exits = await u.rpc('exits').catch(() => ({}));
	const gate = { countries: ['JP'], count: 5, mode: 'site', ...(v.plan.exits?.vpngate || {}) };
	const via = viaChoices(v);
	const on = switchButton(u, gate.enabled, async (next) => {
		await exitSave(u, v, 'vpngate', { enabled: next, via: gate.via || via[0]?.[0], countries: gate.countries, count: gate.count, mode: gate.mode });
		if (next && !exits.vpngate?.in_use?.length) await refresh();
	});
	const viaPick = select(t('经由'), via, gate.via || via[0]?.[0] || '', (x) => exitSave(u, v, 'vpngate', { via: x }));
	const count = select(t('服务器数量'), Array.from({ length: 10 }, (_, i) => [String(i + 1), t('{n} 台', { n: i + 1 })]), String(gate.count || 5), (x) => {
		gate.count = Number(x);
		return exitSave(u, v, 'vpngate', { count: gate.count });
	});
	const modes = [['site', t('按网站分配')], ['single', t('只用一台')]];
	const modeHint = { site: t('同一网站总走同一台，网站看到的 IP 不变'), single: t('一台失效后才换下一台') };
	const hint = h('small', {}, modeHint[gate.mode || 'site']);
	const mode = select(t('分配方式'), modes, gate.mode || 'site', (x) => {
		hint.textContent = modeHint[x];
		return exitSave(u, v, 'vpngate', { mode: x });
	});
	const places = [...new Set(['JP', 'KR', 'US', 'TH', ...(exits.vpngate?.countries || []), ...gate.countries])];
	const chips = h('div', { class: 'ow-chips', role: 'group', 'aria-label': t('国家') }, ...places.map((code) => {
		const box = h('input', { type: 'checkbox', checked: gate.countries.includes(code) });
		box.addEventListener('change', () => {
			gate.countries = places.filter((c, i) => chips.children[i].querySelector('input').checked);
			if (!gate.countries.length) {
				box.checked = true;
				gate.countries = [code];
			}
			exitSave(u, v, 'vpngate', { countries: gate.countries }).catch((e) => u.report(box, e));
		});
		return h('label', { class: 'ow-chip-check' }, box, regionFlag(region(code)), region(code)?.name || code);
	}));
	const servers = h('div', { class: 'ow-list ow-server-list' });
	const usedCount = h('small');
	const drawServers = () => {
		const list = exits.vpngate?.in_use || [];
		servers.replaceChildren(...(list.length ? list.map((s) => h('div', { class: 'ow-server' }, regionFlag(region(s.country)), h('span', { class: 'ow-mono' }, s.name), s.ping ? h('span', { class: 'ow-latency', 'data-tone': s.ping < 100 ? 'good' : s.ping < 200 ? 'warn' : 'bad' }, s.ping + ' ms') : h('span'))) : [h('p', { class: 'ow-muted' }, exits.vpngate?.fetched_at ? t('所选国家暂时没有可用的服务器') : t('启用后取公开列表'))]));
		usedCount.textContent = list.length ? t('在用 {n} 台', { n: list.length }) : '';
	};
	const refresh = async () => {
		const r = await u.run('exit_write', { action: 'vpngate_refresh', args: {} });
		if (r?.vpngate) exits.vpngate = r.vpngate;
		drawServers();
	};
	const again = u.button(t('立即刷新'), refresh, 'ow-sm');
	again.prepend(icon('refresh', 14));
	drawServers();
	const d = u.dialog(t('VPN Gate 出口'), h('div', { class: 'ow-stack' },
		h('div', { class: 'ow-banner ow-sm', 'data-tone': 'warning' }, h('span', { class: 'ow-banner-text' }, t('换一个 IP 访问网站，不保护隐私：服务器由志愿者提供，他们能看到访问的网站并保留日志。不要用于大流量下载和视频。'))),
		h('div', { class: 'ow-option ow-switch-row' }, h('strong', {}, t('启用')), on),
		h('div', { class: 'ow-field-pair' }, field(t('经由'), viaPick), field(t('服务器数量'), count)),
		h('div', { class: 'ow-field' }, h('span', {}, t('国家')), chips, h('small', {}, t('一台服务器失效后，分到它的网站可能换到另一个国家的服务器'))),
		h('label', { class: 'ow-field' }, h('span', {}, t('分配方式')), mode, hint),
		h('div', { class: 'ow-field ow-stacked' }, h('span', { class: 'ow-row' }, h('span', {}, t('服务器'), ' ', usedCount), h('span', { class: 'ow-spacer' }), again), servers),
		u.foot(u.button(t('完成'), async () => {
			d.close();
			await u.refresh();
		}, 'ow-primary'))), { size: 'l', description: t('属于方案「{plan}」', { plan: planTitle(u, v.id, v.entry) }) });
}

// ---- Networks ------------------------------------------------------------------------------------
const meshKinds = [['tailscale', 'Tailscale'], ['zerotier', 'ZeroTier'], ['easytier', 'EasyTier']];
function meshRows(u, v, exits) {
	const rows = (v.plan.mesh || []).map((m) => {
		const st = exits?.mesh?.[m.id] || {};
		const b = h('button', { type: 'button', class: 'ow-group-item ow-group-open', 'data-focus-key': 'mesh:' + m.id },
			h('span', { class: 'ow-group-text' }, h('strong', {}, m.name), h('small', {}, [meshKinds.find(([k]) => k === m.kind)?.[1], st.node_id && t('本机 ID {id}', { id: st.node_id }), m.via && t('经由 {via}', { via: v.name(m.via) })].filter(Boolean).join(' · '))),
			h('span', { class: 'ow-group-status' }, st.warning ? h('span', { class: 'ow-state ow-warn-text' }, h('i', { class: 'ow-dot warn' }), t('内存偏小')) : h('span', { class: 'ow-muted' }, t('已添加'))));
		b.addEventListener('click', () => meshDialog(u, v, m.id));
		return b;
	});
	const add = u.button(t('添加网络…'), () => meshDialog(u, v), 'ow-sm');
	add.dataset.focusKey = 'mesh-add';
	rows.push(h('div', { class: 'ow-group-item' }, h('span', { class: 'ow-group-text' }, h('small', {}, t('Tailscale、ZeroTier、EasyTier'))), add));
	return rows;
}
export async function meshDialog(u, v, id = '') {
	const exits = await u.rpc('exits').catch(() => ({}));
	const m = (v.plan.mesh || []).find((x) => x.id === id);
	const via = [['', t('直连')], ...viaChoices(v)];
	if (m) {
		const st = exits.mesh?.[m.id] || {};
		const kindName = meshKinds.find(([k]) => k === m.kind)?.[1];
		const copy = st.node_id && u.button(t('复制'), () => navigator.clipboard?.writeText(st.node_id), 'ow-sm');
		copy?.prepend(icon('copy', 12));
		const facts = h('div', { class: 'ow-list ow-kv-list' },
			h('div', { class: 'ow-kv' }, h('span', { class: 'ow-label' }, h('span', {}, t('类型'))), h('span', { class: 'ow-kv-value' }, kindName)),
			m.network && h('div', { class: 'ow-kv' }, h('span', { class: 'ow-label' }, h('span', {}, m.kind === 'zerotier' ? t('网络 ID') : t('网络名'))), h('span', { class: 'ow-kv-value ow-mono' }, m.network)),
			m.hostname && h('div', { class: 'ow-kv' }, h('span', { class: 'ow-label' }, h('span', {}, t('设备名'))), h('span', { class: 'ow-kv-value ow-mono' }, m.hostname)),
			st.node_id && h('div', { class: 'ow-kv' }, h('span', { class: 'ow-label' }, h('span', {}, t('本机 ID'))), h('span', { class: 'ow-kv-value' }, h('span', { class: 'ow-mono' }, st.node_id), copy)),
			h('div', { class: 'ow-kv' }, h('span', { class: 'ow-label' }, h('span', {}, t('经由'))), h('span', { class: 'ow-kv-value' }, m.via ? v.name(m.via) : t('直连'))));
		const note = m.kind === 'zerotier'
			? t('在 ZeroTier 网络控制台里允许这台路由器加入网络后才能连通；规则里选「{name}」作去向', { name: m.name })
			: m.kind === 'tailscale' ? t('用授权密钥自动加入；规则里选「{name}」作去向', { name: m.name }) : t('规则里选「{name}」作去向', { name: m.name });
		const remove = u.button(t('删除网络'), () => u.confirm(t('删除网络「{name}」？', { name: m.name }), t('引用它的规则暂时不生效；路由器上这个网络的身份和密钥一起删掉，无法找回。'), t('删除'), async () => {
			await savePlan(u, v, (p) => { p.mesh = (p.mesh || []).filter((x) => x.id !== m.id); }, { routing: false });
			await u.run('exit_write', { action: 'mesh_remove', args: { id: m.id } }).catch(() => {});
			await u.refresh();
		}, { within: d }), 'ow-text ow-quiet-danger');
		const d = u.dialog(m.name, h('div', { class: 'ow-stack' },
			st.warning && h('div', { class: 'ow-banner ow-sm', 'data-tone': 'warning' }, h('span', { class: 'ow-banner-text' }, meshWarning(st.warning))),
			facts, h('p', { class: 'ow-hint' }, note),
			u.foot(remove, u.button(t('完成'), () => d.close(), 'ow-primary'))), { description: [kindName, m.via && t('经由 {via}', { via: v.name(m.via) })].filter(Boolean).join(' · ') });
		return;
	}
	let kind = 'tailscale';
	const box = h('div', { class: 'ow-stack' });
	const support = exits.platform || {};
	const draw = () => {
		const name = h('input', { required: true, maxlength: 64, placeholder: kind === 'tailscale' ? t('例如 家里') : t('例如 办公室') });
		const host = h('input', { maxlength: 63, class: 'ow-mono', value: 'openwrt', pattern: '[a-z0-9]([a-z0-9-]*[a-z0-9])?' });
		const secret = h('input', { type: 'password', required: kind !== 'zerotier', class: 'ow-mono', autocomplete: 'off' });
		const network = h('input', { required: kind !== 'tailscale', class: 'ow-mono', maxlength: 128, ...(kind === 'zerotier' ? { pattern: '[0-9a-fA-F]{16}', placeholder: '8056c2e21c000001' } : {}) });
		const control = h('input', { type: 'url', class: 'ow-mono', placeholder: 'https://headscale.example' });
		const peers = h('textarea', { class: 'ow-mono', rows: 2, required: kind === 'easytier', spellcheck: false, placeholder: 'tcp://public.easytier.top:11010' });
		const viaPick = select(t('经由'), via, '');
		const blocked = support[kind]?.supported === false;
		const warning = support[kind]?.warning;
		const fields = kind === 'tailscale'
			? [h('div', { class: 'ow-field-pair' }, field(t('名称'), name), field(t('设备名'), host)), field(t('授权密钥'), secret, t('在 Tailscale 后台生成；ZeroTier 填网络 ID，EasyTier 填网络名和密码')), field(t('控制服务器（可选）'), control, t('留空使用 Tailscale；自建的 Headscale 填它的地址'))]
			: kind === 'zerotier'
				? [field(t('名称'), name), field(t('网络 ID'), network, t('ZeroTier 网络控制台里的 16 位网络 ID'))]
				: [h('div', { class: 'ow-field-pair' }, field(t('名称'), name), field(t('设备名'), host)), h('div', { class: 'ow-field-pair' }, field(t('网络名'), network), field(t('网络密码'), secret)),
					field(t('对等节点'), peers, t('每行一个，例如 tcp://public.easytier.top:11010'))];
		const tabs = segment(u, t('网络类型'), meshKinds, kind, (x) => {
			kind = x;
			draw();
		}, { full: true });
		const add = u.button(t('添加'), async (e) => {
			e?.preventDefault?.();
			if (!form.reportValidity()) return;
			const entry = { id: newID('m').slice(0, 12), name: name.value.trim(), kind, via: viaPick.value || undefined };
			if (kind !== 'zerotier') entry.hostname = host.value.trim() || undefined;
			if (kind !== 'tailscale') entry.network = network.value.trim();
			if (kind === 'tailscale' && control.value.trim()) entry.control_url = control.value.trim();
			if (kind === 'easytier') entry.peers = peers.value.split(/\s+/).filter(Boolean);
			if (secret.value) await u.run('exit_write', { action: 'mesh_secret', args: { id: entry.id, secret: secret.value } });
			await savePlan(u, v, (p) => { p.mesh = [...(p.mesh || []), entry]; }, { routing: false });
			d.close();
			await u.refresh();
		}, 'ow-primary');
		add.type = 'submit';
		add.disabled = blocked;
		const form = h('form', { class: 'ow-stack' }, tabs,
			blocked && h('div', { class: 'ow-banner ow-sm', 'data-tone': 'warning' }, h('span', { class: 'ow-banner-text' }, meshWarning('mesh_arch_unsupported'))),
			!blocked && warning && h('div', { class: 'ow-banner ow-sm', 'data-tone': 'warning' }, h('span', { class: 'ow-banner-text' }, meshWarning(warning))),
			...fields, h('label', { class: 'ow-field' }, h('span', {}, t('经由')), viaPick, h('small', {}, t('经节点连接时没有点对点直连，只走中继'))),
			u.foot(u.button(t('取消'), () => d.close()), add));
		form.addEventListener('submit', (e) => {
			e.preventDefault();
			add.click();
		});
		box.replaceChildren(form);
		name.focus();
	};
	const d = u.dialog(t('添加网络'), box, { size: 'l', description: t('属于方案「{plan}」', { plan: planTitle(u, v.id, v.entry) }) });
	draw();
}
const meshWarning = (code) => ({
	mesh_arch_unsupported: t('EasyTier 在这台路由器的处理器上跑得很慢，只支持 x86_64 和 ARM64 的路由器'),
	mesh_memory_low: t('这台路由器内存不到 512 MB，Tailscale 和 EasyTier 会占用较多内存，可能影响其他功能'),
}[code] || code);
