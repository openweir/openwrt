import { h, nodeLabel, planExpired, icon, tag, attach, emptyState, regionFlag, latencyTone, protocolNames, providerMark, siteLogo, probeMethod, diagnosticMessage } from '../dom.js';
import { regionOf } from '../regions.js';
import { t } from '../i18n.js';

const kindName = { selector: t('手选'), urltest: t('自动'), loadbalance: t('负载均衡'), fallback: t('故障转移') };
// The minutes since the last measurement, while it is from today; the router gives seconds.
function since(at) {
	const minutes = Math.floor((Date.now() - at * 1000) / 60000);
	if (!(at > 0) || minutes < 0 || minutes >= 1440) return '';
	return minutes < 1 ? t('刚刚测速') : minutes < 60 ? t('{n} 分钟前测速', { n: minutes }) : t('{n} 小时前测速', { n: Math.floor(minutes / 60) });
}
// Where a choice leads: each group's running choice, else its saved one, else what a hand-picked group
// starts with, followed to a node or to 直连 and 拦截. The panel and the map follow the same way.
export function router(cat, net, running) {
	const groups = new Map(cat.groups.map((g) => [g.id, g]));
	const next = (id) => {
		const g = groups.get(id);
		return (running && (net.live.get(id) || net.picks[id]?.applied)) || net.picks[id]?.saved ||
			(id === '@global' ? cat.nodes[0]?.id : g?.kind === 'selector' ? g.default || g.members[0] : '') || '';
	};
	return (id) => {
		const chain = [];
		for (const seen = new Set(); id && !seen.has(id); id = next(id)) {
			seen.add(id);
			chain.push(id);
		}
		return chain;
	};
}
// The home page's panel of policy groups: each opens to its nodes under their regions, the chosen
// one ticked. net holds what the router said about choices, latencies and the running groups;
// changed() tells the home page a choice moved, so the map follows.
export function groupPanel(ui, cat, net, changed) {
	const { nodes, groups: allGroups, primary } = cat;
	const { intent } = ui.status,
		global = intent.mode === 'global';
	const groups = allGroups.filter((g) => !g.hidden || g.id === ui.detail);
	const state = (ui.memory.proxy ||= { open: new Set(), regions: new Map(), query: '', region: '' });
	if (ui.detail) state.open.add(ui.detail);
	const method = probeMethod();
	const data = new Map([...nodes, ...allGroups].map((x) => [x.id, x]));
	const label = (id) => (id === '@direct' ? t('直连') : id === '@reject' ? t('拦截') : data.get(id) ? nodeLabel(data.get(id).name) : ui.name(id));
	const matches = (s) => String(s).toLocaleLowerCase().includes(state.query.trim().toLocaleLowerCase());
	const running = ui.status.phase === 'running';
	const preferred = (id) => (running ? net.live.get(id) || net.picks[id]?.applied : '');
	// A node's region comes from its name, which does not change; routes are worked out once a draw.
	const places = new Map();
	const place = (id) => {
		if (!id?.startsWith('node:')) return null;
		if (!places.has(id)) places.set(id, regionOf(label(id)));
		return places.get(id);
	};
	let routes = new Map();
	const follow = router(cat, net, running);
	const route = (id) => {
		if (!routes.has(id)) routes.set(id, follow(id));
		return routes.get(id);
	};
	const revisions = new Map();
	// A switch that failed, by group.
	const failed = new Map();
	let probeJob = null;
	const chosenOf = (g) => net.picks[g.id]?.saved || preferred(g.id) || (g.kind === 'selector' ? g.default || g.members[0] : '');
	// A group's way out: the node its choice leads to, or 直连 and 拦截.
	const endOf = (g) => route(g.id).slice(1).at(-1) || '';
	const sample = (id) => net.speeds[id];
	const pending = (id) => probeJob?.candidates.has(id) && JSON.stringify(sample(id) ?? null) === probeJob.before.get(id);
	// A latency in its colour; 测速中 while a batch has yet to reach it; 未响应 without an answer.
	function latency(id, { dash = true } = {}) {
		if (method === 'tcp' && id?.startsWith('node:') && (data.get(id)?.tcp_probe === false || sample(id)?.error === 'not_applicable'))
			return h('span', { class: 'ow-latency ow-muted' }, t('不支持'));
		if (pending(id)) return h('span', { class: 'ow-latency ow-muted' }, h('span', { class: 'ow-spinner ow-sm', 'aria-hidden': 'true' }), t('测速中'));
		const s = sample(id);
		if (s?.latency) return h('span', { class: 'ow-latency', 'data-tone': latencyTone(s) }, s.latency.delay_ms + ' ms');
		if (s?.error) return h('span', { class: 'ow-latency', 'data-tone': 'bad' }, t('未响应'));
		return dash ? h('span', { class: 'ow-latency ow-muted' }, '—') : null;
	}
	const fastest = (ids) => {
		let best = null;
		for (const id of ids) {
			const ms = sample(route(id).at(-1))?.latency?.delay_ms;
			if (ms != null && (best == null || ms < best.ms)) best = { id: route(id).at(-1), ms };
		}
		return best;
	};
	const canMeasure = () => method === 'tcp' || ui.status.phase === 'running';
	const measurable = (id) => {
		const end = route(id).at(-1);
		return end?.startsWith('node:') && data.get(end)?.availability !== 'unsupported' && (method !== 'tcp' || data.get(end)?.tcp_probe !== false) ? end : '';
	};
	async function measure(ids) {
		const candidates = new Set(ids.map(measurable).filter(Boolean));
		if (!candidates.size) return;
		const job = { candidates, before: new Map([...candidates].map((id) => [id, JSON.stringify(sample(id) ?? null)])) };
		probeJob = job;
		draw();
		// The results count up while the batch runs: a read a second, each after the last one ends.
		let tick;
		const progress = async () => {
			if (probeJob !== job || ui.signal.aborted) return;
			await net.update().catch(() => {});
			if (probeJob === job && !ui.signal.aborted) tick = setTimeout(progress, 1000);
		};
		tick = setTimeout(progress, 1000);
		let cancelled = false;
		try {
			await ui.run('test_nodes', { source: intent.source, method, args: { nodes: [...candidates] } });
		} catch (err) {
			// Cancelling or superseding a batch finishes its task with this context error.
			if (err.message !== 'context canceled') throw err;
			cancelled = true;
		} finally {
			clearTimeout(tick);
			if (probeJob === job) {
				probeJob = null;
				if (!ui.signal.aborted) await net.update();
				draw();
			}
		}
		if (cancelled || ui.signal.aborted) return;
		const best = fastest([...candidates]);
		const silent = [...candidates].filter((id) => sample(id)?.error).length;
		tell(t('测速完成'), [best && t('最快 {node} {ms} ms', { node: label(best.id), ms: best.ms }), silent && t('{n} 个节点超时', { n: silent })].filter(Boolean).join(' · '));
	}
	// How a batch went, under the panel's head for a few seconds; the × puts it away sooner.
	const notice = h('div', { class: 'ow-panel-notice', role: 'status', hidden: true });
	let noticeTimer;
	function tell(title, text) {
		const close = h('button', { type: 'button', class: 'ow-icon-button ow-ghost ow-sm', 'aria-label': t('关闭') }, icon('x', 14, 2));
		close.addEventListener('click', () => (notice.hidden = true));
		notice.replaceChildren(h('span', { class: 'ow-toast-icon' }, icon('check', 14, 2.4)), h('span', {}, h('strong', {}, title), text && h('small', {}, text)), close);
		notice.hidden = false;
		clearTimeout(noticeTimer);
		noticeTimer = setTimeout(() => (notice.hidden = true), 8000);
	}
	ui.signal.addEventListener('abort', () => clearTimeout(noticeTimer), { once: true });
	// 全部 and the regions the nodes are in, a chip each, when there are two or more; the one chosen
	// keeps each group to its nodes there.
	const inRegion = (id) => !state.region || place(id)?.code === state.region;
	const visibleIds = () => (global ? nodes.map((n) => n.id) : groups.flatMap((g) => g.members)).filter((id) => matches(label(id)) && inRegion(id));
	// The head: the subscription, its node count and when it was measured, and 测速 or its progress.
	const head = h('div', { class: 'ow-panel-head' });
	const progress = h('div', { class: 'ow-meter ow-probe-progress', role: 'progressbar', 'aria-label': t('测速进度'), hidden: true }, h('i'));
	const testAll = ui.button('', () => measure(visibleIds()), 'ow-icon-button ow-sm');
	testAll.dataset.focusKey = 'panel:test';
	const cancel = ui.button(t('取消'), () => ui.run('cancel_tests', {}), 'ow-sm');
	cancel.dataset.focusKey = 'panel:cancel';
	// Why 测速 cannot run shows under the head, as its tooltip is out of reach on a phone.
	const unmeasurable = t('URL 测速需要先连接；可在设置里改用 TCP');
	const reason = h('small', { class: 'ow-disabled-reason ow-phone-only', hidden: true }, unmeasurable);
	const stamp = h('small', { class: 'ow-num' });
	const avatar = providerMark({ name: primary?.name || t('订'), logo: primary?.kind === 'platform' ? siteLogo(primary.origin) : '' }, 40),
		title = h('span', { class: 'ow-panel-title' }, h('strong', {}, primary?.name || primary?.source || t('当前订阅')), stamp);
	testAll.append(icon('gauge', 16));
	testAll.setAttribute('aria-label', t('测速'));
	// 刚刚测速 turns into minutes as they pass.
	ui.poll(() => {
		if (!probeJob) drawHead();
	}, 30000);
	function drawHead() {
		const done = probeJob ? [...probeJob.candidates].filter((id) => !pending(id)).length : 0;
		const total = probeJob?.candidates.size || 0;
		const last = Math.max(0, ...Object.values(net.speeds).map((s) => s?.latency?.measured_at || 0));
		testAll.disabled = !canMeasure();
		testAll.title = canMeasure() ? t('测速') : unmeasurable;
		const together = (ui.status.intent.pool || []).length;
		stamp.textContent = probeJob ? t('正在测速 {done} / {total}', { done, total })
			: [!global && t('{n} 个策略组', { n: groups.length }), t('{n} 个节点', { n: nodes.length }), together && t('{n} 份订阅一起用', { n: together + 1 }), since(last)].filter(Boolean).join(' · ');
		reason.hidden = canMeasure() || !!probeJob;
		// 测速 and 取消 take each other's place, and the focus with it.
		const action = probeJob ? cancel : testAll;
		if (head.lastChild !== action) {
			const focused = document.activeElement === testAll || document.activeElement === cancel;
			head.replaceChildren(avatar, title, action);
			if (focused) action.focus({ preventScroll: true });
		}
		progress.hidden = !probeJob;
		if (probeJob) {
			progress.setAttribute('aria-valuenow', String(done));
			progress.setAttribute('aria-valuemax', String(total));
			progress.firstChild.style.width = ((done / total) * 100).toFixed(1) + '%';
		}
	}
	const search = h('input', { type: 'search', placeholder: t('搜索节点或策略组'), 'aria-label': t('搜索节点或策略组'), value: state.query });
	let typing;
	search.addEventListener('input', () => {
		state.query = search.value;
		clearTimeout(typing);
		typing = setTimeout(draw, 150);
	});
	ui.signal.addEventListener('abort', () => clearTimeout(typing), { once: true });
	const regions = [];
	for (const n of nodes) {
		const where = place(n.id);
		if (where && !regions.some((r) => r.code === where.code)) regions.push(where);
	}
	if (!regions.some((r) => r.code === state.region)) state.region = '';
	const chips = regions.length >= 2 && h('div', { class: 'ow-chips', role: 'radiogroup', 'aria-label': t('地区') },
		...[{ code: '', name: t('全部') }, ...regions].map((r) => {
			const b = ui.button(r.name, () => {
				state.region = r.code;
				for (const c of chips.children) c.setAttribute('aria-checked', String(c === b));
				draw();
			}, 'ow-chip');
			b.setAttribute('role', 'radio');
			b.setAttribute('aria-checked', String(state.region === r.code));
			b.dataset.focusKey = 'chip:' + r.code;
			return b;
		}));
	const tools = h('div', { class: 'ow-panel-tools' }, h('label', { class: 'ow-search' }, icon('search', 14), search), chips);
	const list = h('div', { class: 'ow-group-list' });
	// Each group reports its choices and tests on its own line, which outlives the redraws.
	const lines = new Map();
	const lineOf = (id) => {
		if (!lines.has(id)) lines.set(id, ui.feedback());
		return lines.get(id);
	};
	// A node's row; in a group chosen by hand, a press picks it.
	function nodeRow(g, id, chosen) {
		const node = data.get(id),
			picked = chosen === id,
			end = route(id).at(-1) || id;
		const unavailable = node?.availability === 'unsupported' ? t('当前内核不支持') : node?.availability === 'unverified' ? t('待选择内核后确认') : '';
		const detail = unavailable || (id.startsWith('node:') ? protocolNames[node?.protocol] || node?.protocol || '' : end !== id ? '→ ' + label(end) : kindName[node?.kind] ? t('策略组') : '');
		const silent = !!sample(end)?.error && !pending(end);
		const content = [
			picked ? icon('check', 16, 2) : null,
			h('span', { class: 'ow-node-text' }, h('strong', {}, label(id)), detail && h('small', {}, detail)),
			latency(end),
		];
		const cls = 'ow-node-row' + (picked ? ' is-active' : '') + (silent ? ' is-silent' : '');
		const key = 'node:' + g.id + ':' + id;
		if (g.kind !== 'selector') return h('div', { class: cls, 'data-focus-key': key }, content);
		const b = ui.button('', () => !picked && pick(g, id), cls);
		b.disabled = node?.availability === 'unsupported';
		b.setAttribute('aria-pressed', String(picked));
		b.dataset.focusKey = key;
		b.append(...content.filter(Boolean));
		return b;
	}
	// A switch that fails says so over the group, naming the node, with 重试.
	async function pick(g, id) {
		const seq = (revisions.get(g.id) || 0) + 1;
		revisions.set(g.id, seq);
		try {
			await ui.run('select_node', { source: intent.source, group: g.id, node: id });
		} catch (e) {
			if (e.name === 'AbortError' || ui.signal.aborted || revisions.get(g.id) !== seq) throw e;
			failed.set(g.id, { node: id, error: diagnosticMessage(e.message) });
			draw();
			return;
		}
		failed.delete(g.id);
		const current = await ui.rpc('groups');
		if (!ui.signal.aborted && revisions.get(g.id) === seq) {
			net.picks[g.id] = current[g.id];
			if (current[g.id]?.state === 'applied') net.live.set(g.id, current[g.id].applied);
			draw();
			changed();
		}
	}
	// The nodes under their regions, in the order the regions first come; members no name places go
	// last, under 其他. The region of the chosen node and the first ones open until the user says otherwise.
	function members(g, found) {
		const chosen = chosenOf(g);
		const ids = g.members.filter((id) => (found || matches(label(id) + ' ' + (data.get(id)?.protocol || ''))) && inRegion(id));
		const regions = new Map();
		for (const id of ids) {
			const where = place(id);
			const key = where?.code || '';
			if (!regions.has(key)) regions.set(key, { key, where, ids: [] });
			regions.get(key).ids.push(id);
		}
		let blocks = [...regions.values()];
		blocks = [...blocks.filter((r) => r.where), ...blocks.filter((r) => !r.where)];
		const opened = state.regions.get(g.id) || new Map();
		const chosenRegion = place(chosen)?.code;
		const out = [];
		blocks.forEach((r, i) => {
			const open = state.query.trim() !== '' || state.region !== '' || blocks.length === 1 ||
				(opened.has(r.key) ? opened.get(r.key) : r.key === chosenRegion || i < (chosenRegion && blocks[0]?.key !== chosenRegion ? 1 : 2));
			const best = fastest(r.ids);
			const toggle = h('button', { type: 'button', class: 'ow-region-row', 'aria-expanded': String(open), 'data-focus-key': 'region:' + g.id + ':' + r.key },
				icon(open ? 'chevron' : 'right', 14, 2), regionFlag(r.where), h('strong', {}, r.where?.name || t('其他')),
				h('small', {}, t('{n} 个节点', { n: r.ids.length })), h('span', { class: 'ow-spacer' }),
				best ? h('span', { class: 'ow-latency', 'data-tone': latencyTone(sample(best.id)) }, best.ms + ' ms') : h('span', { class: 'ow-latency ow-muted' }, '—'));
			toggle.addEventListener('click', () => {
				const next = state.regions.get(g.id) || new Map();
				next.set(r.key, !open);
				state.regions.set(g.id, next);
				draw();
			});
			out.push(toggle);
			if (!open) return;
			for (const id of r.ids) out.push(nodeRow(g, id, chosen));
		});
		return out;
	}
	// A switch that failed shows over the group's nodes, which keep the old choice.
	function failure(g) {
		const miss = failed.get(g.id);
		if (miss) {
			const again = ui.button(t('重试'), () => pick(g, miss.node), 'ow-sm');
			again.dataset.focusKey = 'retry-pick:' + g.id;
			return h('div', { class: 'ow-banner ow-sm', 'data-tone': 'error', role: 'alert' },
				h('span', { class: 'ow-banner-text' }, miss.error ? t('切换到 {node} 失败：{error}', { node: label(miss.node), error: miss.error }) : t('切换到 {node} 失败', { node: label(miss.node) })), again);
		}
		const saved = net.picks[g.id];
		if (!saved?.error) return null;
		return h('div', { class: 'ow-banner ow-sm', 'data-tone': 'error', role: 'alert' },
			h('span', { class: 'ow-banner-text' }, t('切换到 {node} 失败：{error}', { node: label(saved.saved), error: diagnosticMessage(saved.error) })),
			ui.button(t('重试'), async () => {
				await ui.run('select_node', { source: intent.source, group: g.id, node: saved.saved });
				await net.update();
			}, 'ow-sm'));
	}
	// What a closed group shows at its right: where it goes out, or how many nodes a group that
	// chooses by itself has.
	function summary(g) {
		const end = endOf(g);
		if (end === '@direct' || end === '@reject') return h('span', { class: 'ow-group-choice' }, label(end));
		if (g.kind !== 'selector' && !preferred(g.id)) {
			const best = fastest(g.members);
			return h('span', { class: 'ow-group-choice' }, t('{n} 个节点', { n: g.members.length }), best && latency(best.id));
		}
		return h('span', { class: 'ow-group-choice' }, regionFlag(place(end)), h('span', { class: 'ow-truncate' }, end ? label(end) : t('未选择')), end && latency(end, { dash: false }));
	}
	function groupBlock(g, { found, open, note }) {
		const toggle = h('button', { type: 'button', class: 'ow-group-toggle', 'aria-expanded': String(open), 'data-focus-key': 'group:' + g.id },
			icon(open ? 'chevron' : 'right', 16, 2),
			h('strong', {}, nodeLabel(g.name)),
			open ? tag((kindName[g.kind] || g.kind) + ' · ' + g.members.length) : null);
		toggle.addEventListener('click', () => {
			if (state.query.trim()) return;
			state.touched = true;
			if (open) state.open.delete(g.id);
			else state.open.add(g.id);
			draw();
		});
		const end = endOf(g);
		const right = open ? latency(end, { dash: false }) : summary(g);
		const row = h('div', { class: 'ow-group-row' + (open ? ' is-open' : '') }, toggle, right);
		const line = lineOf(g.id);
		const block = h('section', { class: 'ow-group' + (open ? ' is-open' : ''), 'aria-label': g.name }, row);
		if (open) block.append(...[note && h('p', { class: 'ow-group-note' }, note), failure(g), ...members(g, found)].filter(Boolean));
		block.append(attach(block, line));
		return block;
	}
	function draw() {
		routes = new Map();
		const active = document.activeElement,
			focusKey = list.contains(active) || head.contains(active) || tools.contains(active) ? active.dataset.focusKey : '';
		drawHead();
		const blocks = [];
		if (global) {
			const g = { id: '@global', name: t('全局'), kind: 'selector', members: nodes.map((n) => n.id) };
			const block = groupBlock(g, { found: false, open: true, note: t('全局模式下所有流量走这里选的节点，策略组暂不生效') });
			block.querySelector('.ow-group-row .ow-tag').textContent = t('{n} 个节点', { n: nodes.length });
			blocks.push(block);
		} else {
			for (const [i, g] of groups.entries()) {
				const found = matches(g.name) && (!state.region || g.members.some(inRegion));
				if (!found && !g.members.some((id) => matches(label(id) + ' ' + (data.get(id)?.protocol || '')) && inRegion(id))) continue;
				const open = state.query.trim() !== '' || state.open.has(g.id) || (!state.touched && !ui.detail && i === 0);
				blocks.push(groupBlock(g, { found, open }));
			}
		}
		list.replaceChildren(...blocks);
		if (!blocks.length)
			list.append(state.query
				? emptyState({ icon: 'search', title: t('没有匹配项'), text: t('换个名称或协议再试'), flat: true, action: ui.button(t('清除搜索'), () => { search.value = ''; search.dispatchEvent(new Event('input')); }, 'ow-primary') })
				: planExpired(primary)
					? emptyState({ icon: 'alert', title: t('套餐已到期'), text: t('续费后在订阅页更新，节点就会回来'), flat: true, action: ui.button(t('去订阅'), () => ui.go('subscriptions'), 'ow-primary') })
					: emptyState({ icon: 'server', title: t('暂无可用节点'), text: t('当前订阅没有可选的策略组'), flat: true }));
		if (focusKey && (!document.activeElement || document.activeElement === document.body || !document.activeElement.isConnected))
			panel.querySelector('[data-focus-key="' + CSS.escape(focusKey) + '"]')?.focus({ preventScroll: true });
	}
	// The latency colours, at the panel's foot.
	const legend = h('p', { class: 'ow-latency-legend' }, h('span', {}, t('延迟')),
		h('span', { class: 'ow-latency', 'data-tone': 'good' }, '<100'), h('span', { class: 'ow-latency', 'data-tone': 'slow' }, '100–300'),
		h('span', { class: 'ow-latency', 'data-tone': 'bad' }, t('>300 / 超时')));
	const panel = h('aside', { class: 'ow-panel', 'aria-label': t('策略组与节点') }, h('div', { class: 'ow-panel-inner' }, head, reason, progress, notice, tools, list, legend));
	panel.redraw = draw;
	draw();
	return panel;
}
// The panel before there is a subscription to list, or when none is chosen.
export function emptyPanel(ui, hasSources) {
	if (hasSources)
		return h('aside', { class: 'ow-panel', 'aria-label': t('策略组与节点') }, h('div', { class: 'ow-panel-inner' },
			emptyState({ icon: 'server', title: t('选择订阅后可查看节点'), text: t('首页面板的策略组和节点来自当前订阅'), flat: true, action: ui.button(t('管理订阅'), () => ui.go('subscriptions'), 'ow-primary') })));
	return h('aside', { class: 'ow-panel', 'aria-label': t('策略组与节点') }, h('div', { class: 'ow-panel-inner' },
		h('div', { class: 'ow-panel-head' }, h('span', { class: 'ow-avatar' }, icon('inbox', 16)),
			h('span', { class: 'ow-panel-title' }, h('strong', {}, t('还没有订阅')), h('small', {}, t('添加后这里列出策略组和节点')))),
		h('div', { class: 'ow-skeleton', 'aria-hidden': 'true' }, h('i'), h('i'), h('i'), h('i'), h('i'))));
}
