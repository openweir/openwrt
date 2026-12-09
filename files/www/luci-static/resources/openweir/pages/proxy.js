import { h, field, select, segment, pages, attach, icon, badge, tag, emptyState } from '../dom.js';

const kindName = { selector: '手选', urltest: '自动', loadbalance: '负载均衡', fallback: '故障转移' };
const protocolNames = {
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
// A latency under 150 ms reads green, slower orange, no answer red.
const speed = (sample) => (sample?.latency ? (sample.latency.delay_ms < 150 ? 'good' : 'warn') : sample?.error ? 'bad' : '');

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
	// The latency with its dot: green, orange, red, or grey while it is measured or unsupported.
	const latency = (id) => {
		const text = measured(id);
		if (!text) return null;
		const known = text.endsWith(' ms') || text === '未响应';
		return h('span', { class: 'ow-latency' + (known ? '' : ' ow-muted') }, h('i', { class: 'ow-dot ' + (known ? speed(timings[id]) : '') }), text);
	};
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
			h('span', { class: 'ow-node-name' }, name, status && badge(status, active ? 'info' : null)),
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
		return h(
			'div',
			{ class: 'ow-node-grid' },
			ids.slice(0, limit).map((id) => tile(id, g, chosen, actual)),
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
						h('small', {}, [saved?.saved && '已保存 · ' + label(saved.saved), actual && '当前出口 · ' + label(actual)].filter(Boolean).join(' · ') || '未连接时保存选择，连接后生效')),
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
					? '→ ' + chain.map(label).join(' → ')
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
						h('small', { class: 'ow-truncate ow-group-route', title: routeText }, routeText),
					),
					h('span', { class: 'ow-group-delay' }, latency(chain.at(-1))),
				);
				// Member dots, by each member's last measurement.
				const indicator = h('span', { class: 'ow-group-dots', 'aria-hidden': 'true' });
				for (const id of g.members.slice(0, 24)) indicator.append(h('i', { class: speed(timings[route(id).at(-1)]) }));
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
async function localGroups(ui) {
	const policy = ui.status.intent.policy || {},
		existing = policy.groups || [];
	const all = [];
	for (const s of ui.sources.filter((x) => x.ready))
		for (const n of await pages(ui, s.source, 'nodes')) if (n.availability !== 'unsupported') all.push({ s, n });
	const title = h('input', { required: true, maxlength: 128 }),
		members = h('div', { class: 'ow-picker' }),
		count = h('small', { class: 'ow-hint' }),
		choices = [];
	const several = new Set(all.map(({ s }) => s.source)).size > 1;
	const counted = () => {
		const n = choices.filter((c) => c.b.checked).length;
		count.textContent = n ? '已选 ' + n + ' 个，负载均衡' : '至少选择一个节点';
	};
	for (const { s, n } of all) {
		const b = h('input', { type: 'checkbox' });
		b.addEventListener('change', counted);
		choices.push({ b, ref: { source: s.source, node: n.id } });
		members.append(h('label', {}, b, n.name, several ? h('small', {}, s.name || s.source) : null));
	}
	const edit = select('本地策略组', [['', '新建策略组'], ...existing.map((g) => [g.id, g.name])], '', (id) => {
		const g = existing.find((x) => x.id === id);
		title.value = g?.name || '';
		for (const { b, ref } of choices)
			b.checked = !!g?.members.some((r) => r.node === ref.node && r.source === ref.source);
		remove.hidden = !id;
		cancel.hidden = !!id;
		counted();
	});
	const apply = async (groups) => {
		await ui.run('policy', { revision: ui.status.intent.revision, policy: { ...policy, groups } });
		d.close();
		await ui.refresh();
	};
	// Deleting asks first.
	const remove = ui.button('删除', async () => {
		if (!edit.value) return;
		const name = existing.find((x) => x.id === edit.value)?.name || '';
		await ui.confirm('删除本地策略组', '删除本地策略组「' + name + '」。', '删除', () => apply(existing.filter((x) => x.id !== edit.value)));
	}, 'ow-quiet-danger');
	remove.hidden = true;
	// A new group pairs 保存 with 取消; an existing one with 删除.
	const cancel = ui.button('取消', () => d.close());
	const form = h(
		'div',
		{ class: 'ow-stack' },
		field('策略组', edit, '选「新建策略组」新增一个'),
		field('名称', title),
		h('div', { class: 'ow-field' }, h('span', {}, '节点'), members, count),
		ui.foot(
			remove,
			cancel,
			ui.button(
				'保存',
				async () => {
					if (!title.reportValidity()) return;
					const selected = choices.filter((c) => c.b.checked).map((c) => c.ref);
					if (!selected.length) throw Error('请至少选择一个节点');
					const id =
						edit.value ||
						'local:' + Array.from(crypto.getRandomValues(new Uint32Array(2)), (x) => x.toString(16)).join('');
					await apply([
						...existing.filter((x) => x.id !== id),
						{ id, name: title.value.trim(), members: selected },
					]);
				},
				'ow-primary',
			),
		),
	);
	counted();
	const d = ui.dialog('本地策略组', form);
}
