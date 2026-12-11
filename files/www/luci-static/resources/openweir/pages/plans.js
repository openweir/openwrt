import { h, field, select, pages, icon, emptyState, regionFlag, latencyTone, protocolNames, download, segment } from '../dom.js';
import { regionOf, region } from '../regions.js';
import { t } from '../i18n.js';

// 我的方案: the plan in use keeps its rules, groups, hidden regions, exits and networks in the policy;
// the others wait whole in policy.plans. Choosing another swaps them.
export const planName = (p) => p.plan_name || p.name || t('日常');
const planFields = ['rules', 'groups', 'hidden_regions', 'exits', 'mesh'];
const pick = (p) => Object.fromEntries(planFields.filter((k) => p[k] !== undefined).map((k) => [k, p[k]]));
const newID = (prefix) => prefix + Array.from(crypto.getRandomValues(new Uint32Array(2)), (x) => x.toString(16)).join('');
// The policy with plan id in use: the one in use now waits with the others.
export function usePlan(p, id) {
	if (p.plan_id === id) return p;
	const target = (p.plans || []).find((x) => x.id === id);
	if (!target) return p;
	const kept = { id: p.plan_id, name: p.plan_name, ...pick(p) };
	const next = { ...p, plans: [...(p.plans || []).filter((x) => x.id !== id), kept], plan_id: target.id, plan_name: target.name };
	for (const k of planFields) delete next[k];
	return { ...next, ...pick(target) };
}
const kindNames = { selector: t('手动选择'), urltest: t('自动选择'), fallback: t('故障转移'), loadbalance: t('负载均衡') };
const kinds = [['selector', t('手动选择')], ['urltest', t('自动选择（延迟最低）')], ['fallback', t('故障转移')], ['loadbalance', t('负载均衡')]];
const kindHint = { selector: t('在首页面板里手动选一个节点'), urltest: t('定时测速，自动用延迟最低的节点'), fallback: t('按列表顺序使用第一个可用的节点'), loadbalance: t('按连接分散到已选节点') };

// The plan's ⋯: 新建 / 复制 / 重命名, 导入 / 导出, 删除. The plan in use is the one the list shows.
export function planMenu(u) {
	const p = u.status.intent?.policy || {};
	const others = p.plans || [];
	const nameDialog = (title, value, label, done) => {
		const input = h('input', { required: true, maxlength: 64, value });
		const use = h('input', { type: 'checkbox', checked: true });
		const body = h('form', { class: 'ow-stack' }, field(t('名称'), input), label && h('label', { class: 'ow-check' }, use, label));
		const save = u.button(t('保存'), async (e) => {
			e?.preventDefault?.();
			if (!input.reportValidity()) return;
			await done(input.value.trim(), use.checked);
			d.close();
			await u.refresh();
		}, 'ow-primary');
		save.type = 'submit';
		body.append(u.foot(u.button(t('取消'), () => d.close()), save));
		body.addEventListener('submit', (e) => {
			e.preventDefault();
			save.click();
		});
		const d = u.dialog(title, body);
		input.select();
	};
	const add = (plan, use) => u.savePolicy((now) => {
		const next = { ...now, plans: [...(now.plans || []), plan] };
		return use ? usePlan(next, plan.id) : next;
	});
	return u.menu(t('方案的操作'), [
		[t('新建方案…'), () => nameDialog(t('新建方案'), t('新方案'), t('创建后改用这套方案'), (name, use) => add({ id: newID('plan-'), name }, use))],
		[t('复制方案…'), () => nameDialog(t('复制方案'), t('{name} 副本', { name: planName(p) }), t('创建后改用这套方案'), (name, use) => add({ id: newID('plan-'), name, ...copyPlan(pick(p)) }, use))],
		[t('重命名…'), () => nameDialog(t('重命名方案'), planName(p), null, (name) => u.savePolicy((now) => ({ ...now, plan_name: name })))],
		'-',
		[t('导入…'), () => importPlan(u, add)],
		[t('导出…'), () => download(planName(p) + '-' + new Date().toISOString().slice(0, 10).replaceAll('-', '') + '.json', JSON.stringify({ format: 'openweir-plan', version: 1, name: planName(p), ...pick(p) }, null, 2))],
		'-',
		[t('删除方案…'), () => u.confirm(t('删除方案「{name}」？', { name: planName(p) }), t('它的规则、自建策略组、链式出口和组网设置会一起删掉，无法找回；需要时先导出。'), t('删除'), async () => {
			await u.savePolicy((now) => {
				const next = usePlan(now, now.plans[0].id);
				return { ...next, plans: next.plans.filter((x) => x.id !== now.plan_id) };
			});
			await u.refresh();
		}), { danger: !!others.length, disabled: !others.length, note: others.length ? '' : t('至少要有一套方案') }],
	], { trigger: h('button', { type: 'button', class: 'ow-icon-button ow-sm', 'aria-label': t('方案的操作'), 'data-focus-key': 'plan-menu' }, icon('more', 16)) });
}
// A copy's rules and groups get new ids, so the two plans never share one.
function copyPlan(p) {
	const ids = new Map((p.groups || []).map((g) => [g.id, newID('local:')]));
	const to = (x) => ids.get(x) || x;
	return {
		...p,
		rules: (p.rules || []).map((r) => ({ ...r, id: newID('rule-'), target: to(r.target) })),
		groups: (p.groups || []).map((g) => ({ ...g, id: to(g.id), others: g.others?.map(to) })),
	};
}
function importPlan(u, add) {
	const file = h('input', { type: 'file', accept: '.json,application/json' });
	file.addEventListener('change', async () => {
		const item = file.files?.[0];
		if (!item) return;
		let data;
		try {
			data = JSON.parse(await item.text());
		} catch (_) {
			data = null;
		}
		if (data?.format !== 'openweir-plan' || data.version !== 1) return u.notify(t('这不是 OpenWeir 的方案文件'));
		const plan = { id: newID('plan-'), name: String(data.name || t('导入的方案')).slice(0, 64), ...copyPlan(pick(data)) };
		await add(plan, false);
		await u.refresh();
		u.toast(t('已导入方案「{name}」', { name: plan.name }), t('在方案列表里选它就会改用'));
	});
	file.click();
}

// The regions the subscription's nodes are in, by their names, as the router makes their groups.
export function regionGroups(nodes, hidden = []) {
	const out = new Map();
	for (const n of nodes) {
		const where = regionOf(n.name);
		if (!where) continue;
		if (!out.has(where.code)) out.set(where.code, { id: 'region:' + where.code, where, nodes: [], hidden: hidden.includes(where.code) });
		out.get(where.code).nodes.push(n);
	}
	return [...out.values()];
}
export const regionName = (id) => region(id.slice(7))?.name || id.slice(7);

// 规则 › 策略组: the subscription's built-in groups and the regions on the left; the plan's own
// groups, its chained exits and its networks on the right.
export async function groupsTab(u, cat, exits) {
	const p = u.status.intent?.policy || {};
	const own = p.groups || [];
	const name = (id) => (id === '@direct' ? t('直连') : id === '@reject' ? t('拦截') : id.startsWith('region:') ? regionName(id) : u.name(id));
	const row = (title, line, right, more) => h('div', { class: 'ow-group-item' },
		h('span', { class: 'ow-group-text' }, title, h('small', {}, line)), right && h('span', { class: 'ow-group-status' }, right), more);
	const builtIn = cat.groups.filter((g) => !g.hidden && !g.id.startsWith('local:') && g.id !== '@default').map((g) => {
		const others = g.members.filter((m) => !m.startsWith('node:'));
		const nodes = g.members.length - others.length;
		const line = [kindNames[g.kind] || g.kind, [others.slice(0, 3).map(name).join(t('、')) + (others.length > 3 ? t(' 等 {n} 个', { n: others.length }) : ''), nodes && t('{n} 个节点', { n: nodes })].filter(Boolean).join(t('、'))].filter(Boolean).join(' · ');
		return row(h('strong', {}, g.name), line);
	});
	const regions = regionGroups(cat.nodes, p.hidden_regions || []).map((r) => {
		const more = u.menu(t('{name} 的操作', { name: r.where.name }), [[r.hidden ? t('显示') : t('隐藏'), () => u.savePolicy((now) => {
			const list = new Set(now.hidden_regions || []);
			if (r.hidden) list.delete(r.where.code);
			else list.add(r.where.code);
			return { ...now, hidden_regions: list.size ? [...list] : undefined };
		}).then(() => u.refresh())]]);
		return row(h('strong', { class: 'ow-flag-name' }, regionFlag(r.where), r.where.name), [r.hidden && t('已隐藏'), t('自动选择'), t('{n} 个节点', { n: r.hidden ? 0 : r.nodes.length })].filter(Boolean).join(' · '), null, more);
	});
	const custom = own.map((g) => {
		const count = (g.members || []).length;
		const more = u.menu(t('{name} 的操作', { name: g.name }), [
			[t('编辑…'), () => groupDialog(u, g.id)],
			[t('复制…'), () => groupDialog(u, g.id, true)],
			'-',
			[t('删除…'), () => removeGroup(u, g.id), { danger: true }],
		]);
		more.dataset.focusKey = 'group-more:' + g.id;
		const line = [kindNames[g.kind || 'selector'], count && t('{n} 个节点', { n: count }), g.others?.length && t('{n} 个其他成员', { n: g.others.length }), g.filter && t('名称匹配 {filter}', { filter: g.filter })].filter(Boolean).join(t('、')).replace(t('、'), ' · ');
		return row(h('strong', {}, g.name), line, null, more);
	});
	const section = (title, note, rows, empty) => h('section', { class: 'ow-group-section', 'aria-label': title },
		h('div', { class: 'ow-group-section-head' }, h('strong', {}, title), note && h('small', {}, note)),
		rows.length ? h('div', { class: 'ow-card ow-group-card' }, ...rows) : empty);
	return h('div', { class: 'ow-groups-tab' },
		h('div', { class: 'ow-stack' },
			section(t('内置'), '', builtIn, h('p', { class: 'ow-muted' }, t('当前订阅没有策略组'))),
			section(t('地区'), t('按节点名称自动生成'), regions, h('p', { class: 'ow-muted' }, t('节点名称里没有认得出的地区')))),
		h('div', { class: 'ow-stack' },
			section(t('自建'), '', custom, h('div', { class: 'ow-card ow-group-card' }, emptyState({ icon: 'layers', title: t('还没有自建策略组'), text: t('自建组只在这台路由器上，订阅更新时保留'), flat: true }))),
			section(t('链式出口'), t('经自己的节点再出去，只作规则的去向'), exitRows(u, exits, name, cat.groups.find((g) => !g.hidden && g.id !== '@default')?.id || '')),
			section(t('组网'), t('访问自己的设备和内网，只作规则的去向'), meshRows(u, exits, name))));
}

// 新建 and 编辑策略组 share one 600px form: name and type, a name filter, and the nodes under their
// regions with how many each has picked. 删除 waits at the left of an existing one.
export async function groupDialog(u, id = '', copy = false) {
	const policy = u.status.intent.policy || {},
		existing = policy.groups || [];
	const g = existing.find((x) => x.id === id) || null;
	const ready = (u.sources || []).filter((x) => x.ready && !x.revoked);
	const latencies = u.rpc('latencies', { method: 'url' }).catch(() => ({}));
	const all = [];
	// Subscriptions are read one after another: each read parses one on the router.
	for (const s of ready) for (const n of await pages(u, s.source, 'nodes')) if (n.availability !== 'unsupported') all.push({ s, n });
	const speeds = await latencies;
	const primary = u.status.intent?.source;
	const title = h('input', { required: true, maxlength: 128, placeholder: t('例如 游戏加速') }),
		kind = select(t('类型'), kinds, 'selector', () => counted()),
		hint = h('small', {}),
		filter = h('input', { type: 'text', class: 'ow-mono', maxlength: 256, placeholder: t('例如 (?i)香港|HK'), spellcheck: false }),
		filterHint = h('small', {}),
		query = h('input', { type: 'search', placeholder: t('搜索节点或地区'), 'aria-label': t('搜索节点或地区') }),
		picker = h('div', { class: 'ow-picker ow-region-picker' }),
		count = h('small', {}),
		choices = [];
	const several = new Set(all.map(({ s }) => s.source)).size > 1;
	const regions = new Map();
	for (const { s, n } of all) {
		const where = regionOf(n.name);
		const key = where?.code || '';
		if (!regions.has(key)) regions.set(key, { key, where, rows: [] });
		const choice = {
			checked: !!g?.members.some((r) => r.node === n.id && r.source === s.source),
			text: (n.name + ' ' + (where?.name || '') + ' ' + (where?.code || '')).toLowerCase(),
			name: n.name,
			primary: s.source === primary,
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
	let matcher = null;
	function counted() {
		const n = choices.filter((c) => c.checked).length;
		hint.textContent = kindHint[kind.value];
		count.textContent = n ? (kind.value === 'fallback' ? t('已选 {n} 个 · 按顺序转移', { n }) : t('已选 {n} 个', { n })) : filter.value.trim() ? t('按名称匹配') : t('至少选择一个节点，或按名称匹配');
		blocks.forEach((r, i) => (heads[i].lastChild.textContent = t('已选 {picked} / {total}', { picked: r.rows.filter((c) => c.checked).length, total: r.rows.length })));
	}
	function matched() {
		const text = filter.value.trim();
		filter.removeAttribute('aria-invalid');
		matcher = null;
		if (!text) return (filterHint.textContent = t('正则；名称匹配的新节点自动加入'));
		try {
			matcher = new RegExp(text.replace(/^\(\?i\)/, ''), text.startsWith('(?i)') ? 'i' : '');
		} catch (_) {
			filter.setAttribute('aria-invalid', 'true');
			return (filterHint.textContent = t('正则写法不对'));
		}
		const n = choices.filter((c) => c.primary && matcher.test(c.name)).length;
		filterHint.textContent = t('正则；名称匹配的新节点自动加入 · 现在匹配 {n} 个', { n });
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
			return [heads[i], ...shown.map((c) => c.draw()), more];
		}));
		if (!picker.firstChild) picker.append(h('p', { class: 'ow-empty' }, t('没有匹配的节点')));
	}
	let typing;
	query.addEventListener('input', () => {
		clearTimeout(typing);
		typing = setTimeout(draw, 150);
	});
	filter.addEventListener('input', () => {
		matched();
		counted();
	});
	title.value = g ? (copy ? t('{name} 副本', { name: g.name }) : g.name) : '';
	kind.value = g?.kind || 'selector';
	filter.value = g?.filter || '';
	const save = u.button(g && !copy ? t('保存') : t('创建'), async () => {
		if (!title.reportValidity()) return;
		const selected = choices.filter((c) => c.checked).map((c) => c.ref);
		const text = filter.value.trim();
		if (text && !matcher) throw Error(t('按名称匹配的正则写法不对'));
		if (!selected.length && !text && !g?.others?.length) throw Error(t('请至少选择一个节点，或按名称匹配'));
		const groupId = g && !copy ? g.id : newID('local:');
		const next = { id: groupId, name: title.value.trim(), members: selected };
		if (kind.value !== 'selector') next.kind = kind.value;
		if (text) next.filter = text;
		if (g?.others?.length) next.others = g.others;
		await u.savePolicy((now) => ({ ...now, groups: [...(now.groups || []).filter((x) => x.id !== groupId), next] }));
		d.close();
		await u.refresh();
	}, 'ow-primary');
	const body = h('div', { class: 'ow-stack' },
		h('div', { class: 'ow-field-pair' }, field(t('名称'), title), field(t('类型'), kind)),
		hint,
		h('label', { class: 'ow-field' }, h('span', {}, t('按名称匹配（可选）')), filter, filterHint),
		h('div', { class: 'ow-field' }, h('span', { class: 'ow-row' }, t('节点'), count), h('label', { class: 'ow-search ow-search-lg' }, icon('search', 14), query), picker),
		u.foot(g && !copy && u.button(t('删除'), () => removeGroup(u, g.id, d), 'ow-text ow-quiet-danger'), u.button(t('取消'), () => d.close()), save));
	matched();
	counted();
	draw();
	const plan = planName(policy);
	const d = u.dialog(g && !copy ? t('编辑策略组') : t('新建策略组'), body, {
		size: 'l',
		description: g && !copy ? g.name + ' · ' + kindNames[g.kind || 'selector'] : t('加进方案「{plan}」，订阅更新时保留', { plan }),
	});
}
// Deleting a group sends the rules that used it, and the exits that went through it, to the
// subscription's first group; the question lists the rules.
export async function removeGroup(u, id, within) {
	const policy = u.status.intent.policy || {};
	const g = (policy.groups || []).find((x) => x.id === id);
	if (!g) return;
	const cat = await u.catalog();
	const heir = cat.groups.find((x) => !x.hidden && !x.id.startsWith('local:') && x.id !== '@default') || cat.groups.find((x) => x.id === '@default');
	const rules = (policy.rules || []).map((r, i) => [r, i]).filter(([r]) => r.target === id);
	const detail = rules.length > 0 && h('dl', { class: 'ow-facts ow-rule-moves' }, rules.map(([r, i]) => h('div', {},
		h('dt', {}, h('strong', {}, '#' + (i + 1) + ' ' + Object.values(r.match || {}).flat().join(', ')), r.note && h('small', {}, r.note)),
		h('dd', {}, '→ ' + (heir?.name || t('直连'))))));
	const to = heir?.id || '@direct';
	return u.confirm(t('删除策略组「{name}」？', { name: g.name }),
		rules.length ? t('引用它的 {n} 条规则改走「{group}」；删除后无法找回。', { n: rules.length, group: heir?.name || t('直连') }) : t('删除后无法找回。'),
		t('删除'),
		async () => {
			await u.savePolicy((now) => {
				const via = (x) => (x?.via === id ? { ...x, via: to } : x);
				return {
					...now,
					groups: (now.groups || []).filter((x) => x.id !== id).map((x) => (x.others?.includes(id) ? { ...x, others: x.others.filter((o) => o !== id) } : x)),
					rules: (now.rules || []).map((r) => (r.target === id ? { ...r, target: to } : r)),
					exits: now.exits && { warp: via(now.exits.warp), vpngate: via(now.exits.vpngate) },
					mesh: now.mesh?.map(via),
				};
			});
			await u.refresh();
		},
		{ detail, within });
}

// The ways out a plan can send traffic, as the rule editor lists them under their heads: the groups,
// the regions, the networks, the chained exits, then 直连 and 拦截.
export function targetGroups(u, cat) {
	const p = u.status.intent?.policy || {};
	const subscription = p.routing === 'subscription';
	const heads = [[t('策略组'), [...cat.groups.filter((g) => !g.hidden && g.id !== '@default'), ...(subscription ? [] : p.groups || [])].map((g) => [g.id, g.name])]];
	if (!subscription) {
		heads.push([t('地区'), regionGroups(cat.nodes, p.hidden_regions || []).filter((r) => !r.hidden).map((r) => [r.id, r.where.name])]);
		heads.push([t('组网'), (p.mesh || []).map((m) => ['mesh:' + m.id, m.name])]);
		heads.push([t('链式出口'), [['exit:warp', t('WARP 出口')], ['exit:vpngate', t('VPN Gate 出口')]]]);
	}
	heads.push(['', [['@direct', t('直连')], ['@reject', t('拦截')]]]);
	return heads.filter(([, list]) => list.length);
}

// ---- Chained exits ------------------------------------------------------------------------------
const protocols = [['masque', t('MASQUE（HTTP/2）')], ['wireguard', 'WireGuard']];
const viaChoices = (u, cat, p) => [...cat.groups.filter((g) => !g.hidden && g.id !== '@default').map((g) => [g.id, g.name]), ...(p.groups || []).map((g) => [g.id, g.name]),
	...regionGroups(cat.nodes, p.hidden_regions || []).filter((r) => !r.hidden).map((r) => [r.id, r.where.name])];
function exitRows(u, exits, name, first) {
	const p = u.status.intent?.policy || {};
	const warp = p.exits?.warp || {}, gate = p.exits?.vpngate || {};
	const state = (on, ready, waiting) => (on ? (ready ? h('span', { class: 'ow-state' }, h('i', { class: 'ow-dot good' }), t('已就绪')) : h('span', { class: 'ow-state' }, h('i', { class: 'ow-dot warn' }), waiting)) : h('span', { class: 'ow-muted' }, t('未启用')));
	const countries = (gate.countries?.length ? gate.countries : ['JP']).map((c) => region(c)?.name || c).join(t('、'));
	const warpRow = h('button', { type: 'button', class: 'ow-group-item ow-group-open', 'data-focus-key': 'exit:warp' },
		h('span', { class: 'ow-group-text' }, h('strong', {}, t('WARP 出口')), h('small', {}, [t('经由 {via}', { via: (warp.via || first ? name(warp.via || first) : t('直连')) }), (protocols.find(([v]) => v === (warp.protocol || 'masque')) || protocols[0])[1]].join(' · '))),
		h('span', { class: 'ow-group-status' }, state(warp.enabled, exits?.warp?.registered, t('未注册'))));
	warpRow.addEventListener('click', () => warpDialog(u));
	const gateRow = h('button', { type: 'button', class: 'ow-group-item ow-group-open', 'data-focus-key': 'exit:vpngate' },
		h('span', { class: 'ow-group-text' }, h('strong', {}, t('VPN Gate 出口')), h('small', {}, [t('经由 {via}', { via: (gate.via || first ? name(gate.via || first) : t('直连')) }), countries].join(' · '))),
		h('span', { class: 'ow-group-status' }, state(gate.enabled, exits?.vpngate?.in_use?.length, t('取列表中'))));
	gateRow.addEventListener('click', () => vpnGateDialog(u));
	return [warpRow, gateRow];
}
// An exit's settings act as they change; 完成 only closes.
async function exitSave(u, key, change) {
	await u.savePolicy((now) => ({ ...now, exits: { ...(now.exits || {}), [key]: { ...(now.exits?.[key] || {}), ...change } } }));
}
export async function warpDialog(u) {
	const cat = await u.catalog();
	const [exits] = await Promise.all([u.rpc('exits').catch(() => ({}))]);
	const p = u.status.intent?.policy || {};
	const warp = { ...(p.exits?.warp || {}) };
	const via = viaChoices(u, cat, p);
	const on = u.button('', async () => {
		const next = on.getAttribute('aria-checked') !== 'true';
		on.setAttribute('aria-checked', String(next));
		try {
			if (next && !exits.warp?.registered) await register();
			await exitSave(u, 'warp', { enabled: next, via: warp.via || via[0]?.[0], protocol: warp.protocol || 'masque' });
		} catch (e) {
			on.setAttribute('aria-checked', String(!next));
			throw e;
		}
	}, 'ow-switch');
	on.setAttribute('role', 'switch');
	on.setAttribute('aria-checked', String(!!warp.enabled));
	on.setAttribute('aria-label', t('启用'));
	const viaPick = select(t('经由'), via, warp.via || via[0]?.[0] || '', (v) => exitSave(u, 'warp', { via: v }));
	const protoPick = select(t('协议'), protocols, warp.protocol || 'masque', async (v) => {
		if (exits.warp?.registered) await u.run('exit_write', { action: 'warp_register', args: { protocol: v } });
		await exitSave(u, 'warp', { protocol: v });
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
		}, 'ow-primary'))));
}
export async function vpnGateDialog(u) {
	const cat = await u.catalog();
	const exits = await u.rpc('exits').catch(() => ({}));
	const p = u.status.intent?.policy || {};
	const gate = { countries: ['JP'], count: 5, mode: 'site', ...(p.exits?.vpngate || {}) };
	const via = viaChoices(u, cat, p);
	const on = u.button('', async () => {
		const next = on.getAttribute('aria-checked') !== 'true';
		on.setAttribute('aria-checked', String(next));
		try {
			await exitSave(u, 'vpngate', { enabled: next, via: gate.via || via[0]?.[0], countries: gate.countries, count: gate.count, mode: gate.mode });
			if (next && !exits.vpngate?.in_use?.length) await refresh();
		} catch (e) {
			on.setAttribute('aria-checked', String(!next));
			throw e;
		}
	}, 'ow-switch');
	on.setAttribute('role', 'switch');
	on.setAttribute('aria-checked', String(!!gate.enabled));
	on.setAttribute('aria-label', t('启用'));
	const viaPick = select(t('经由'), via, gate.via || via[0]?.[0] || '', (v) => exitSave(u, 'vpngate', { via: v }));
	const count = select(t('服务器数量'), Array.from({ length: 10 }, (_, i) => [String(i + 1), t('{n} 台', { n: i + 1 })]), String(gate.count || 5), (v) => {
		gate.count = Number(v);
		return exitSave(u, 'vpngate', { count: gate.count });
	});
	const modes = [['site', t('按网站分配')], ['single', t('只用一台')]];
	const modeHint = { site: t('同一网站总走同一台，网站看到的 IP 不变'), single: t('一台失效后才换下一台') };
	const hint = h('small', {}, modeHint[gate.mode || 'site']);
	const mode = select(t('分配方式'), modes, gate.mode || 'site', (v) => {
		hint.textContent = modeHint[v];
		return exitSave(u, 'vpngate', { mode: v });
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
			exitSave(u, 'vpngate', { countries: gate.countries }).catch((e) => u.report(box, e));
		});
		return h('label', { class: 'ow-chip-check' }, box, regionFlag(region(code)), region(code)?.name || code);
	}));
	const servers = h('div', { class: 'ow-list ow-server-list' });
	const drawServers = () => {
		const list = exits.vpngate?.in_use || [];
		servers.replaceChildren(...(list.length ? list.map((s) => h('div', { class: 'ow-server' }, regionFlag(region(s.country)), h('span', { class: 'ow-mono' }, s.name), s.ping ? h('span', { class: 'ow-latency', 'data-tone': s.ping < 100 ? 'good' : s.ping < 200 ? 'warn' : 'bad' }, s.ping + ' ms') : h('span'))) : [h('p', { class: 'ow-muted' }, exits.vpngate?.fetched_at ? t('所选国家暂时没有可用的服务器') : t('启用后取公开列表'))]));
		usedCount.textContent = list.length ? t('在用 {n} 台', { n: list.length }) : '';
	};
	const usedCount = h('small');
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
		h('div', { class: 'ow-field' }, h('span', { class: 'ow-row' }, h('span', {}, t('服务器'), ' ', usedCount), h('span', { class: 'ow-spacer' }), again), servers),
		u.foot(u.button(t('完成'), async () => {
			d.close();
			await u.refresh();
		}, 'ow-primary'))), { size: 'l' });
}

// ---- Networks ------------------------------------------------------------------------------------
const meshKinds = [['tailscale', 'Tailscale'], ['zerotier', 'ZeroTier'], ['easytier', 'EasyTier']];
function meshRows(u, exits, name) {
	const p = u.status.intent?.policy || {};
	const rows = (p.mesh || []).map((m) => {
		const st = exits?.mesh?.[m.id] || {};
		const b = h('button', { type: 'button', class: 'ow-group-item ow-group-open', 'data-focus-key': 'mesh:' + m.id },
			h('span', { class: 'ow-group-text' }, h('strong', {}, m.name), h('small', {}, [meshKinds.find(([k]) => k === m.kind)?.[1], st.node_id && t('本机 ID {id}', { id: st.node_id }), m.via && t('经由 {via}', { via: name(m.via) })].filter(Boolean).join(' · '))),
			h('span', { class: 'ow-group-status' }, st.warning ? h('span', { class: 'ow-state ow-warn-text' }, h('i', { class: 'ow-dot warn' }), t('内存偏小')) : h('span', { class: 'ow-muted' }, t('已添加'))));
		b.addEventListener('click', () => meshDialog(u, m.id));
		return b;
	});
	const add = u.button(t('添加网络…'), () => meshDialog(u), 'ow-sm');
	add.dataset.focusKey = 'mesh-add';
	rows.push(h('div', { class: 'ow-group-item' }, h('span', { class: 'ow-group-text' }, h('small', {}, t('Tailscale、ZeroTier、EasyTier'))), add));
	return rows;
}
export async function meshDialog(u, id = '') {
	const cat = await u.catalog();
	const p = u.status.intent?.policy || {};
	const exits = await u.rpc('exits').catch(() => ({}));
	const m = (p.mesh || []).find((x) => x.id === id);
	const via = [['', t('直连')], ...viaChoices(u, cat, p)];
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
			h('div', { class: 'ow-kv' }, h('span', { class: 'ow-label' }, h('span', {}, t('经由'))), h('span', { class: 'ow-kv-value' }, m.via ? u.name(m.via) : t('直连'))));
		const note = m.kind === 'zerotier'
			? t('在 ZeroTier 网络控制台里允许这台路由器加入网络后才能连通；规则里选「{name}」作去向', { name: m.name })
			: m.kind === 'tailscale' ? t('用授权密钥自动加入；规则里选「{name}」作去向', { name: m.name }) : t('规则里选「{name}」作去向', { name: m.name });
		const remove = u.button(t('删除网络'), () => u.confirm(t('删除网络「{name}」？', { name: m.name }), t('引用它的规则暂时不生效；路由器上这个网络的身份和密钥一起删掉，无法找回。'), t('删除'), async () => {
			await u.savePolicy((now) => ({ ...now, mesh: (now.mesh || []).filter((x) => x.id !== m.id) }));
			await u.run('exit_write', { action: 'mesh_remove', args: { id: m.id } }).catch(() => {});
			await u.refresh();
		}, { within: d }), 'ow-text ow-quiet-danger');
		const d = u.dialog(m.name, h('div', { class: 'ow-stack' },
			st.warning && h('div', { class: 'ow-banner ow-sm', 'data-tone': 'warning' }, h('span', { class: 'ow-banner-text' }, meshWarning(st.warning))),
			facts, h('p', { class: 'ow-hint' }, note),
			u.foot(remove, u.button(t('完成'), () => d.close(), 'ow-primary'))), { description: [kindName, m.via && t('经由 {via}', { via: u.name(m.via) })].filter(Boolean).join(' · ') });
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
		const tabs = segment(u, t('网络类型'), meshKinds, kind, (v) => {
			kind = v;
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
			await u.savePolicy((now) => ({ ...now, mesh: [...(now.mesh || []), entry] }));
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
	const d = u.dialog(t('添加网络'), box, { size: 'l' });
	draw();
}
const meshWarning = (code) => ({
	mesh_arch_unsupported: t('EasyTier 在这台路由器的处理器上跑得很慢，只支持 x86_64 和 ARM64 的路由器'),
	mesh_memory_low: t('这台路由器内存不到 512 MB，Tailscale 和 EasyTier 会占用较多内存，可能影响其他功能'),
}[code] || code);

