import { h, field, select, segment, pages, attach, icon, badge, tag, emptyState, regionBadge, latencyTone, protocolNames } from '../dom.js';
import { regionOf } from '../regions.js';

const kindName = { selector: '手选', urltest: '自动', loadbalance: '负载均衡', fallback: '故障转移' };

export async function proxy(ui) {
	const { nodes, groups: allGroups, primary } = await ui.catalog();
	const groups = allGroups.filter(g => !g.hidden || g.id === ui.detail);
	if (!primary)
		return h(
			'div',
			{ class: 'ow-proxy-page' },
			h('h2', { class: 'ow-sr-only' }, '代理'),
			emptyState({
				icon: 'server',
				title: '选择订阅后可查看节点',
				text: '代理页的策略组和节点来自当前订阅',
				action: ui.button('管理订阅', () => ui.go('subscriptions'), 'ow-primary'),
			}),
		);
	const { intent } = ui.status,
		global = intent.mode === 'global';
	let selections = {},
		live = new Map(),
		timings = {};
	const state = (ui.memory.proxy ||= { open: new Set(), query: '', sort: 'default' });
	state.method ||= 'url';
	if (ui.detail) state.open.add(ui.detail);
	const search = h('input', {
		type: 'search',
		class: 'ow-sm',
		placeholder: '搜索节点或策略组',
		'aria-label': '搜索节点或策略组',
		value: state.query,
	});
	const body = h('div', { class: global ? 'ow-global-body' : 'ow-group-columns' });
	const revisions = new Map(),
		displayLimits = new Map();
	const data = new Map([...nodes, ...allGroups].map((x) => [x.id, x]));
	const label = (id) => data.get(id)?.name || ui.name(id);
	const matches = (s) => String(s).toLocaleLowerCase().includes(state.query.trim().toLocaleLowerCase());
	const preferred = (id) => (ui.status.phase === 'running' ? live.get(id) || selections[id]?.applied : '');
	const compact = window.matchMedia('(max-width: 640px)');
	const initialLimit = () => (compact.matches && !global ? 6 : global ? 16 : 9);
	let probeJob = null;
	let snapshotRevision = 0;
	// Each group panel reports its choices and tests on its own line. Panels are redrawn as
	// results arrive, so the line outlives them and each new panel reports to it.
	const lines = new Map();
	const reported = (panel, id) => {
		if (!lines.has(id)) lines.set(id, ui.feedback());
		panel.append(attach(panel, lines.get(id)));
		return panel;
	};
	const bulk = ui.button(
		'全部测速',
		() => {
			const visible = global
				? nodes.filter((n) => matches(n.name + ' ' + n.protocol)).map((n) => n.id)
				: groups.flatMap((g) =>
						matches(g.name)
							? g.members
							: g.members.filter((id) => matches(label(id) + ' ' + (data.get(id)?.protocol || ''))),
					);
			return measure(visible);
		},
		'ow-primary',
	);
	const canMeasure = () => state.method === 'tcp' || ui.status.phase === 'running';
	bulk.disabled = !canMeasure();
	const extra = h('span', { class: 'ow-proxy-extra' });
	const cancel = ui.button('取消测速', () => ui.run('cancel_tests', {}));
	// While a batch runs the main button counts the nodes measured, over a bar.
	const progress = h('div', { class: 'ow-meter ow-probe-progress', role: 'progressbar', 'aria-label': '测速进度', hidden: true }, h('i'));
	function showProgress() {
		if (!probeJob) {
			progress.hidden = true;
			bulk.textContent = '全部测速';
			bulk.classList.remove('ow-spin');
			return;
		}
		const total = probeJob.candidates.size;
		const done = [...probeJob.candidates].filter((id) => JSON.stringify(timings[id] ?? null) !== probeJob.before.get(id)).length;
		bulk.textContent = '测速中 ' + done + '/' + total;
		bulk.classList.add('ow-spin');
		progress.hidden = false;
		progress.setAttribute('aria-valuenow', String(done));
		progress.setAttribute('aria-valuemax', String(total));
		progress.firstChild.style.width = ((done / total) * 100).toFixed(1) + '%';
	}
	async function measure(ids) {
		const candidates = new Set();
		for (const candidate of ids) {
			// A group member has a measurable endpoint only when its live group
			// chain leads to a particular node, including cross-source members.
			const id = route(candidate).at(-1);
			if (
				id?.startsWith('node:') &&
				data.get(id)?.availability !== 'unsupported' &&
				(state.method !== 'tcp' || data.get(id)?.tcp_probe !== false)
			)
				candidates.add(id);
		}
		if (!candidates.size) return;
		const job = { method: state.method, candidates, before: new Map([...candidates].map((id) => [id, JSON.stringify(timings[id] ?? null)])) };
		probeJob = job;
		bulk.before(cancel);
		showProgress();
		draw();
		// The results count up while the batch runs.
		const tick = setInterval(() => probeJob === job && update().catch(() => {}), 1000);
		try {
			await ui.run('test_nodes', {
				source: intent.source,
				method: job.method,
				args: { nodes: [...candidates] },
			});
		} catch (err) {
			// Cancelling or superseding a batch finishes its task with this context error.
			if (err.message !== 'context canceled') throw err;
		} finally {
			clearInterval(tick);
			if (probeJob === job) {
				probeJob = null;
				cancel.remove();
				showProgress();
				if (!ui.signal.aborted) {
					draw();
					await update();
				}
			}
		}
	}
	function route(id) {
		const chain = [],
			seen = new Set();
		while (id && !seen.has(id)) {
			seen.add(id);
			chain.push(id);
			id = preferred(id);
		}
		return chain;
	}
	const measured = (id) => {
		const sample = timings[id];
		if (
			state.method === 'tcp' &&
			(!id?.startsWith('node:') || data.get(id)?.tcp_probe === false || sample?.error === 'not_applicable')
		)
			return '不支持';
		if (probeJob?.method === state.method && probeJob.candidates.has(id) && JSON.stringify(sample ?? null) === probeJob.before.get(id)) return '测速中';
		return sample?.latency
			? sample.latency.delay_ms + ' ms'
			: sample?.error
				? '未响应'
				: '';
	};
	// The latency in its colour: green, orange, red, or grey while it is measured or unsupported.
	const latency = (id) => {
		const text = measured(id);
		if (!text) return null;
		const known = text.endsWith(' ms') || text === '未响应';
		return h('span', { class: 'ow-latency' + (known ? '' : ' ow-muted'), 'data-tone': known ? latencyTone(timings[id]) || null : null }, text);
	};
	const place = (id) => (id?.startsWith('node:') ? regionOf(label(id)) : null);
	function tile(id, g, chosen, actual) {
		const node = data.get(id),
			picked = chosen === id,
			active = actual === id;
		const name = h('strong', { title: label(id) }, label(id));
		const memberRoute = route(preferred(id));
		const used = memberRoute.at(-1) || id;
		const unavailable = node?.availability === 'unsupported' ? '当前内核不支持' :
			node?.availability === 'unverified' ? '待选择内核后确认' : '';
		const status = active
			? global
				? '当前出口'
				: '使用中'
			: picked
				? selections[g.id]?.saved
					? '已保存'
					: '默认'
				: '';
		const detail = h(
			'small',
			{ class: 'ow-node-detail', 'data-status': status || null },
			unavailable || (memberRoute.length
				? '→ ' + memberRoute.map(label).join(' → ')
				: protocolNames[node?.protocol] ||
						node?.protocol ||
						kindName[node?.kind] ||
						(id === '@direct' ? '直连' : id === '@reject' ? '拦截' : '策略组')),
		);
		const content = [
			h('span', { class: 'ow-node-name' }, regionBadge(place(id)), name, status && badge(status, active ? 'info' : null)),
			h('span', { class: 'ow-node-copy' }, detail, latency(used)),
		];
		if (g.kind !== 'selector') return h('div', { class: 'ow-node' + (active ? ' is-active' : '') }, content);
		const b = ui.button(
			'',
			async () => {
				const seq = (revisions.get(g.id) || 0) + 1;
				revisions.set(g.id, seq);
				snapshotRevision++;
				await ui.run('select_node', { source: intent.source, group: g.id, node: id });
				const current = await ui.rpc('groups');
				if (!ui.signal.aborted && revisions.get(g.id) === seq) {
					selections[g.id] = current[g.id];
					if (current[g.id]?.state === 'applied') live.set(g.id, current[g.id].applied);
					snapshotRevision++;
					draw();
				}
			},
			'ow-node' + (picked ? ' is-active' : ''),
		);
		b.disabled = node?.availability === 'unsupported';
		b.setAttribute('aria-pressed', String(picked));
		b.dataset.member = id;
		b.dataset.group = g.id;
		b.append(...content);
		return b;
	}
	function memberGrid(g, found) {
		const actual = preferred(g.id),
			chosen = selections[g.id]?.saved || actual || (g.kind === 'selector' ? g.default || g.members[0] : '');
		const ids = g.members.filter((id) => found || matches(label(id) + ' ' + (data.get(id)?.protocol || '')));
		if (state.sort === 'name') ids.sort((a, b) => label(a).localeCompare(label(b)));
		if (state.sort === 'delay')
			ids.sort(
				(a, b) => (timings[a]?.latency?.delay_ms ?? Infinity) - (timings[b]?.latency?.delay_ms ?? Infinity),
			);
		const limit = displayLimits.get(g.id) || initialLimit();
		// Nodes go under the region their names say, in the order the regions first come, or by the
		// fastest when sorting by latency; members no name places go last, under 其他.
		const regions = new Map();
		for (const id of ids) {
			const where = place(id);
			const key = where?.code || '';
			if (!regions.has(key)) regions.set(key, { where, ids: [] });
			regions.get(key).ids.push(id);
		}
		const fastest = (r) => Math.min(...r.ids.map((id) => timings[id]?.latency?.delay_ms ?? Infinity));
		let blocks = [...regions.values()];
		if (state.sort === 'delay') blocks.sort((x, y) => fastest(x) - fastest(y));
		if (state.sort === 'name') blocks.sort((x, y) => (x.where?.name || '').localeCompare(y.where?.name || ''));
		blocks = [...blocks.filter((r) => r.where), ...blocks.filter((r) => !r.where)];
		const grouped = blocks.some((r) => r.where);
		let left = limit;
		const cells = [];
		for (const r of grouped ? blocks : [{ ids }]) {
			if (left <= 0) break;
			if (grouped) {
				const best = fastest(r);
				cells.push(h('div', { class: 'ow-region-head' },
					r.where ? regionBadge(r.where) : null,
					h('strong', {}, r.where?.name || '其他'),
					h('small', {}, r.ids.length + ' 个节点 · 最快 ' + (Number.isFinite(best) ? best + ' ms' : '—'))));
			}
			for (const id of r.ids.slice(0, left)) cells.push(tile(id, g, chosen, actual));
			left -= r.ids.length;
		}
		return h(
			'div',
			{ class: 'ow-node-grid' },
			cells,
			ids.length > limit &&
				ui.button(
					'显示更多节点（' + (ids.length - limit) + '）',
					() => {
						displayLimits.set(g.id, limit + 96);
						draw();
					},
					'ow-link ow-node-more',
				),
		);
	}
	// A switch that failed shows over the group's nodes, which keep the old choice.
	function retry(g, saved) {
		if (!saved?.error) return null;
		return h(
			'div',
			{ class: 'ow-banner ow-sm ow-selection-error', 'data-tone': 'error', role: 'alert' },
			h('span', { class: 'ow-banner-text' }, saved.error),
			ui.button(
				'重试',
				async () => {
					await ui.run('select_node', { source: intent.source, group: g.id, node: saved.saved });
					await update();
				},
			),
		);
	}
	function testButton(g, name) {
		const test = ui.button('', () => measure(g.members), 'ow-icon-button ow-group-test');
		test.append(icon('bolt', 14));
		test.dataset.group = g.id;
		test.dataset.control = 'measure';
		test.setAttribute('aria-label', '测速 ' + name);
		test.title = '测速 ' + name;
		test.disabled = !canMeasure();
		return test;
	}

	function draw() {
		const active = document.activeElement,
			prev = active?.dataset?.member,
			prevGroup = active?.dataset?.group,
			groupControl = active?.dataset?.control;
		const fragment = document.createDocumentFragment();
		if (global) {
			const group = { id: '@global', kind: 'selector', members: nodes.map((n) => n.id) };
			const saved = selections[group.id],
				actual = preferred(group.id);
			const grid = memberGrid(group, false);
			const panel = h(
				'section',
				{ class: 'ow-group-panel ow-open' },
				h(
					'div',
					{ class: 'ow-group-head' },
					icon('chevron', 16),
					h('span', { class: 'ow-group-title' },
						h('span', { class: 'ow-group-name' }, h('strong', {}, '全局'), tag(nodes.length + ' 个节点 · ' + (primary.name || primary.source))),
						h('small', { class: 'ow-group-route' }, saved?.saved || actual
							? [saved?.saved && '已保存 · ', regionBadge(place(actual || saved.saved)), label(actual || saved.saved), actual && ' · 当前出口']
							: '未连接时保存选择，连接后生效')),
					latency(actual),
					testButton(group, '全局'),
				),
				retry(group, saved),
				grid,
			);
			if (!grid.querySelector('.ow-node')) grid.replaceWith(h('p', { class: 'ow-empty' }, state.query ? '没有匹配项' : '暂无可用节点'));
			fragment.append(reported(panel, group.id));
		} else {
			const panels = [];
			for (const [i, g] of groups.entries()) {
				const found = matches(g.name);
				if (!found && !g.members.some((id) => matches(label(id) + ' ' + (data.get(id)?.protocol || ''))))
					continue;
				const chosen = selections[g.id],
					chain = route(preferred(g.id));
				const routeText = chain.length
					? chain.map(label).join(' → ')
					: chosen?.saved
						? '已保存 · ' + label(chosen.saved)
						: '';
				const details = h('details', { class: 'ow-accordion' });
				details.open =
					state.query.trim() !== '' || state.open.has(g.id) || (!state.touched && !ui.detail && i === 0);
				const summary = h(
					'summary',
					{ 'data-group': g.id, 'data-control': 'expand' },
					icon('right', 16),
					h(
						'span',
						{ class: 'ow-group-title' },
						h('span', { class: 'ow-group-name' },
							h('strong', {}, g.name),
							tag((kindName[g.kind] || g.kind) + ' · ' + g.members.length),
							g.id.startsWith('local:') ? tag('本地', true) : null),
						h('small', { class: 'ow-truncate ow-group-route', title: routeText }, regionBadge(place(chain.at(-1) || chosen?.saved)), routeText),
					),
					h('span', { class: 'ow-group-delay' }, latency(chain.at(-1))),
				);
				// Member dots, by each member's last measurement.
				const indicator = h('span', { class: 'ow-group-dots', 'aria-hidden': 'true' });
				for (const id of g.members.slice(0, 24)) indicator.append(h('i', { class: latencyTone(timings[route(id).at(-1)]) }));
				summary.append(indicator);
				summary.addEventListener('click', () => {
					if (state.query.trim()) return;
					if (!state.touched && !ui.detail && groups[0]) state.open.add(groups[0].id);
					if (details.open) state.open.delete(g.id);
					else state.open.add(g.id);
					state.touched = true;
				});
				// A switch that failed shows in the group, over its nodes.
				details.append(summary, ...[retry(g, chosen)].filter(Boolean));
				const syncMembers = () => {
					const grid = details.querySelector('.ow-node-grid');
					if (details.open && !grid) details.append(memberGrid(g, found));
					else if (!details.open && grid) grid.remove();
				};
				syncMembers();
				details.addEventListener('toggle', syncMembers);
				const measurable = g.members.some((id) => route(id).at(-1)?.startsWith('node:'));
				panels.push(reported(h('section', { class: 'ow-group-panel' }, details, measurable ? testButton(g, g.name) : null), g.id));
			}
			const middle = Math.ceil(panels.length / 2);
			for (const column of [panels.slice(0, middle), panels.slice(middle)])
				if (column.length) fragment.append(h('div', { class: 'ow-group-column' }, column));
		}
		if (!global && !fragment.querySelector('summary'))
			fragment.append(state.query
				? emptyState({ icon: 'search', title: '没有匹配项', text: '换个名称或协议再试', action: ui.button('清除搜索', () => { search.value = ''; search.dispatchEvent(new Event('input')); }, 'ow-primary') })
				: emptyState({ icon: 'server', title: '暂无可用节点', text: '当前订阅没有可选的策略组' }));
		body.replaceChildren(fragment);
		if (prevGroup && (prev || groupControl))
			[...body.querySelectorAll('[data-group]')]
				.find(
					(b) =>
						b.dataset.member === prev && b.dataset.control === groupControl && b.dataset.group === prevGroup,
				)
				?.focus({ preventScroll: true });
	}
	let signature = '';
	async function update() {
		const revision = ++snapshotRevision;
		const [s, t, l] = await Promise.all([
			ui.rpc('groups'),
			ui.rpc('latencies', { method: state.method }),
			ui.status.phase === 'running' ? ui.rpc('live_groups').catch(() => ({ items: [] })) : { items: [] },
		]);
		if (ui.signal.aborted || revision !== snapshotRevision) return;
		const next = JSON.stringify([state.method, s, t, l.items]);
		if (next !== signature) {
			signature = next;
			selections = s;
			timings = t;
			live = new Map((l.items || []).map((group) => [group.tag, group.selected]));
			showProgress();
			draw();
		}
	}
	search.addEventListener('input', () => {
		state.query = search.value;
		displayLimits.clear();
		draw();
	});
	compact.addEventListener('change', draw);
	ui.signal.addEventListener('abort', () => compact.removeEventListener('change', draw), { once: true });
	await update();
	ui.poll(update, 4500);
	const sort = select(
		'节点排序',
		[
			['default', '默认顺序'],
			['delay', '按延迟'],
			['name', '按名称'],
		],
		state.sort,
		(v) => {
			state.sort = v;
			draw();
		},
	);
	sort.classList.add('ow-sm');
	const methods = [
		['url', 'URL'],
		['tcp', 'TCP'],
	];
	const methodSelector = segment(ui, '测速方式', methods, state.method, async (method) => {
		if (method === state.method) return;
		state.method = method;
		for (const [i, [name]] of methods.entries())
			methodSelector.children[i].setAttribute('aria-pressed', String(method === name));
		timings = {};
		bulk.disabled = !canMeasure();
		draw();
		await update();
	}, { size: 'sm' });
	const toolbar = h(
		'div',
		{ class: 'ow-proxy-toolbar' },
		h('h2', { class: 'ow-sr-only' }, '代理'),
		h('div', { class: 'ow-proxy-filters' }, h('span', { class: 'ow-method-label' }, '测速方式'), methodSelector, sort, search),
		h('div', { class: 'ow-proxy-tools' }, extra, bulk),
	);
	if (!global) extra.append(ui.button('本地策略组', () => localGroups(ui)));
	// 全部测速, the test method and the entry dialogs report under the toolbar.
	return h('div', { class: 'ow-proxy-page' }, toolbar, progress, ui.feedback(toolbar), body);
}
const localKinds = [['selector', '手动选择'], ['urltest', '自动选择'], ['fallback', '故障转移'], ['loadbalance', '负载均衡']];
const kindNote = { selector: '手动选择', urltest: '按延迟自动选择', fallback: '按顺序转移', loadbalance: '负载均衡' };
async function localGroups(ui) {
	const policy = ui.status.intent.policy || {},
		existing = policy.groups || [];
	const all = [];
	for (const s of ui.sources.filter((x) => x.ready))
		for (const n of await pages(ui, s.source, 'nodes')) if (n.availability !== 'unsupported') all.push({ s, n });
	const speeds = await ui.rpc('latencies', { method: 'url' }).catch(() => ({}));
	const title = h('input', { required: true, maxlength: 128 }),
		kind = select('选择方式', localKinds, 'selector', () => counted()),
		query = h('input', { type: 'search', class: 'ow-sm', placeholder: '搜索节点或地区', 'aria-label': '搜索节点或地区' }),
		members = h('div', { class: 'ow-picker ow-region-picker' }),
		count = h('small', {}),
		choices = [];
	const several = new Set(all.map(({ s }) => s.source)).size > 1;
	// Nodes under their regions, each region saying how many of its nodes are picked.
	const regions = new Map();
	for (const { s, n } of all) {
		const where = regionOf(n.name);
		const key = where?.code || '';
		if (!regions.has(key)) regions.set(key, { where, rows: [] });
		const b = h('input', { type: 'checkbox' });
		b.addEventListener('change', counted);
		const sample = speeds[n.id];
		const row = h('label', { class: 'ow-pick' }, b, regionBadge(where),
			h('span', {}, h('strong', {}, n.name), h('small', {}, [protocolNames[n.protocol] || n.protocol, several && (s.name || s.source)].filter(Boolean).join(' · '))),
			sample?.latency ? h('span', { class: 'ow-latency', 'data-tone': latencyTone(sample) }, sample.latency.delay_ms + ' ms') : h('span'));
		const choice = { b, row, text: (n.name + ' ' + (where?.name || '') + ' ' + (where?.code || '')).toLowerCase(), ref: { source: s.source, node: n.id } };
		choices.push(choice);
		regions.get(key).rows.push(choice);
	}
	const blocks = [...regions.values()].sort((x, y) => Number(!x.where) - Number(!y.where));
	const heads = blocks.map((r) => h('div', { class: 'ow-region-head' }, r.where ? regionBadge(r.where) : null, h('strong', {}, r.where?.name || '其他'), h('small', {})));
	function counted() {
		const n = choices.filter((c) => c.b.checked).length;
		count.textContent = n ? '已选 ' + n + ' 个 · ' + kindNote[kind.value] : '至少选择一个节点';
		blocks.forEach((r, i) => (heads[i].lastChild.textContent = '已选 ' + r.rows.filter((c) => c.b.checked).length + ' / ' + r.rows.length));
	}
	function draw() {
		const q = query.value.trim().toLowerCase();
		members.replaceChildren(...blocks.flatMap((r, i) => {
			const rows = r.rows.filter((c) => !q || c.text.includes(q));
			return rows.length ? [heads[i], ...rows.map((c) => c.row)] : [];
		}));
		if (!members.firstChild) members.append(h('p', { class: 'ow-empty' }, '没有匹配的节点'));
	}
	query.addEventListener('input', draw);
	const fill = (g) => {
		title.value = g?.name || '';
		kind.value = g?.kind || 'selector';
		for (const { b, ref } of choices)
			b.checked = !!g?.members.some((r) => r.node === ref.node && r.source === ref.source);
		remove.hidden = !g;
		cancel.hidden = !!g;
		confirm.textContent = g ? '保存' : '创建';
		counted();
	};
	const edit = existing.length
		? select('本地策略组', [['', '新建策略组'], ...existing.map((g) => [g.id, g.name])], existing[0].id, (id) => fill(existing.find((x) => x.id === id)))
		: null;
	const apply = async (groups) => {
		await ui.run('policy', { revision: ui.status.intent.revision, policy: { ...policy, groups } });
		d.close();
		await ui.refresh();
	};
	// Deleting asks first.
	const remove = ui.button('删除', async () => {
		if (!edit?.value) return;
		const name = existing.find((x) => x.id === edit.value)?.name || '';
		await ui.confirm('删除本地策略组', '删除本地策略组「' + name + '」。', '删除', () => apply(existing.filter((x) => x.id !== edit.value)));
	}, 'ow-quiet-danger');
	// A new group pairs 创建 with 取消; an existing one 保存 with 删除.
	const cancel = ui.button('取消', () => d.close());
	const confirm = ui.button('创建', async () => {
		if (!title.reportValidity()) return;
		const selected = choices.filter((c) => c.b.checked).map((c) => c.ref);
		if (!selected.length) throw Error('请至少选择一个节点');
		const id =
			edit?.value ||
			'local:' + Array.from(crypto.getRandomValues(new Uint32Array(2)), (x) => x.toString(16)).join('');
		const group = { id, name: title.value.trim(), members: selected };
		if (kind.value !== 'selector') group.kind = kind.value;
		await apply([...existing.filter((x) => x.id !== id), group]);
	}, 'ow-primary');
	const form = h(
		'div',
		{ class: 'ow-stack' },
		edit && field('策略组', edit, '选「新建策略组」新增一个'),
		h('div', { class: 'ow-field-pair' }, field('名称', title), field('选择方式', kind)),
		h('div', { class: 'ow-field' }, h('span', { class: 'ow-row' }, '节点', count), query, members),
		ui.foot(remove, cancel, confirm),
	);
	fill(existing[0]);
	draw();
	const d = existing.length
		? ui.dialog('本地策略组', form)
		: ui.dialog('新建本地策略组', form, { description: '只在这台路由器上生效，订阅更新时保留' });
}
