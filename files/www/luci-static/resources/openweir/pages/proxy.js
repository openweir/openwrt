import { h, nodeLabel, planExpired, icon, attach, emptyState, regionFlag, latencyTone, protocolNames, providerMark, siteLogo, diagnosticMessage } from '../dom.js';
import { regionOf, OTHER } from '../regions.js';
import { t } from '../i18n.js';

export const WARP = 'exit:warp';
export const AUTO = 'local:Auto';
export const kindName = { selector: t('手选'), urltest: t('自动'), loadbalance: t('负载均衡'), fallback: t('故障转移') };
function since(at) {
	const minutes = Math.floor((Date.now() - at * 1000) / 60000);
	if (!(at > 0) || minutes < 0 || minutes >= 1440) return '';
	return minutes < 1 ? t('刚刚测速') : minutes < 60 ? t('{n} 分钟前测速', { n: minutes }) : t('{n} 小时前测速', { n: Math.floor(minutes / 60) });
}
// What a group keeps chosen. WARP stays chosen while it is off, and counts again once it is back.
const savedPick = (cat, net, id) => {
	const { saved } = net.picks[id] || {};
	if (saved !== WARP || (id === '@global' ? cat.warp.ready : cat.groups.find((g) => g.id === id)?.members.includes(WARP))) return saved;
	return '';
};
export function router(cat, net, running) {
	const groups = new Map(cat.groups.map((g) => [g.id, g]));
	const next = (id) => {
		const g = groups.get(id);
		return (running && (net.live.get(id) || net.picks[id]?.applied)) || savedPick(cat, net, id) ||
			(id === '@global' ? cat.auto || cat.nodes[0]?.id : g?.kind === 'selector' ? g.default || g.members[0] : '') || '';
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
export function groupPanel(ui, cat, net, changed, { only = '' } = {}) {
	const { nodes, groups: allGroups, primary } = cat;
	const { intent } = ui.status,
		global = intent.mode === 'global' && !only;
	const state = only ? { open: new Set([only]), regions: new Map(), leads: new Map(), tried: new Map(), query: '', touched: true }
		: (ui.memory.proxy ||= { open: new Set(), regions: new Map(), leads: new Map(), tried: new Map(), query: '' });
	if (ui.detail && !only) state.open.add(ui.detail);
	const method = net.method;
	const data = new Map([...nodes, ...allGroups].map((x) => [x.id, x]));
	const label = (id) => (id === '@direct' ? t('直连') : id === '@reject' ? t('拦截') : data.get(id) ? nodeLabel(data.get(id).name) : ui.name(id));
	const query = () => state.query.trim().toLocaleLowerCase();
	const matches = (s) => String(s).toLocaleLowerCase().includes(query());
	const running = ui.status.phase === 'running';
	const preferred = (id) => (running ? net.live.get(id) || net.picks[id]?.applied : '');
	const places = new Map();
	const place = (id) => {
		if (!id?.startsWith('node:')) return null;
		if (!places.has(id)) places.set(id, regionOf(label(id), id));
		return places.get(id);
	};
	const codeOf = (id) => place(id)?.code || OTHER;
	// An automatic group of one region's nodes stands for that region: a region row of the groups
	// holding it, and not a group of the panel's own.
	const regionIn = (id) => {
		const g = data.get(id);
		if (!g?.members?.length || g.kind === 'selector' || !g.members.every((m) => m.startsWith('node:'))) return '';
		const code = codeOf(g.members[0]);
		return g.members.every((m) => codeOf(m) === code) ? code : '';
	};
	const groups = only ? allGroups.filter((g) => g.id === only)
		: allGroups.filter((g) => (!g.hidden && !g.id.startsWith('region:') && !regionIn(g.id)) || g.id === ui.detail);
	let routes = new Map();
	const follow = router(cat, net, running);
	const route = (id) => {
		if (!routes.has(id)) routes.set(id, follow(id));
		return routes.get(id);
	};
	const revisions = new Map();
	const choosing = new Map();
	const failed = new Map();
	let probeJob = null;
	const nowOf = (g) => {
		const c = choosing.get(g.id);
		if (c) return c.node || c.via || '';
		return savedPick(cat, net, g.id) || preferred(g.id) || (g.kind === 'selector' ? g.default || g.members[0] : '');
	};
	const followOf = (g) => (choosing.has(g.id) ? choosing.get(g.id).region || '' : net.picks[g.id]?.follow || '');
	const endOf = (g) => route(g.id).slice(1).at(-1) || '';
	const sample = (id) => net.speeds[id];
	const pending = (id) => probeJob?.candidates.has(id) && (sample(id) == null || JSON.stringify(sample(id)) === probeJob.before.get(id));
	const direct = method === 'tcp' || method === 'icmp';
	function latency(id, { dash = true } = {}) {
		if (direct && id?.startsWith('node:') && (data.get(id)?.tcp_probe === false || sample(id)?.error === 'not_applicable'))
			return h('span', { class: 'ow-latency ow-muted' }, t('不支持'));
		const s = sample(id);
		if (s?.latency) return h('span', { class: 'ow-latency', 'data-tone': latencyTone(s) }, s.latency.delay_ms + ' ms');
		if (s?.error && !pending(id)) return h('span', { class: 'ow-latency', 'data-tone': 'bad' }, t('超时'));
		return dash ? h('span', { class: 'ow-latency ow-muted' }, '—') : h('span', { class: 'ow-latency' });
	}
	const fastest = (ids) => {
		let best = null;
		for (const id of ids) {
			const end = route(id).at(-1);
			const ms = sample(end)?.latency?.delay_ms;
			if (ms != null && (best == null || ms < best.ms)) best = { id: end, ms };
		}
		return best;
	};
	const byLatency = (ids) => {
		if (!net.sorted) return ids;
		const ms = (id) => sample(route(id).at(-1))?.latency?.delay_ms || Infinity;
		return [...ids].sort((a, b) => ms(a) - ms(b) || 0);
	};
	const straight = () => direct || ui.status.phase !== 'running';
	const measurable = (id) => {
		const end = route(id).at(-1);
		if (end === WARP) return cat.warp.ready && !straight() ? end : '';
		return end?.startsWith('node:') && data.get(end)?.availability !== 'unsupported' && (!straight() || data.get(end)?.tcp_probe !== false) ? end : '';
	};
	async function measure(ids, { quiet = false } = {}) {
		const candidates = new Set(ids.map(measurable).filter(Boolean));
		if (!candidates.size) return;
		const job = { candidates, before: new Map([...candidates].map((id) => [id, JSON.stringify(sample(id) ?? null)])) };
		probeJob = job;
		draw();
		let tick;
		const progress = async () => {
			if (probeJob !== job || ui.signal.aborted) return;
			await net.update().catch(() => {});
			if (probeJob === job && !ui.signal.aborted) tick = setTimeout(progress, 1000);
		};
		tick = setTimeout(progress, 1000);
		let cancelled = false;
		try {
			await ui.run('test_nodes', { source: intent.source, args: { nodes: [...candidates] } });
		} catch (err) {
			if (err.message !== 'context canceled' && !quiet) throw err;
			cancelled = true;
		} finally {
			clearTimeout(tick);
			for (const id of candidates) state.tried.set(id, Date.now());
			if (probeJob === job) {
				probeJob = null;
				if (!ui.signal.aborted) await net.update().catch(() => {});
				draw();
			}
		}
		if (cancelled || quiet || ui.signal.aborted) return;
		const best = fastest([...candidates]);
		const silent = [...candidates].filter((id) => sample(id)?.error).length;
		const tcp = [...candidates].some((id) => sample(id)?.fallback === 'tcp');
		ui.toast(t('测速完成'), [best && t('最快 {node} {ms} ms', { node: label(best.id), ms: best.ms }), silent && t('{n} 个节点超时', { n: silent }),
			tcp && t('代理未运行，改用 TCP 测速')].filter(Boolean).join(' · '));
	}
	const stale = (id) => Date.now() - Math.max((sample(id)?.latency?.measured_at || 0) * 1000, state.tried.get(id) || 0) > 300000;
	function refresh(ids) {
		if (probeJob || ui.signal.aborted) return;
		const due = ids.filter((id) => measurable(id) && stale(id));
		if (due.length) queueMicrotask(() => measure(due, { quiet: true }));
	}
	const reachable = (id) => (id.startsWith('region:') ? data.get(id)?.members || [] : [id]);
	const visibleIds = () => [...new Set((global ? [...nodes.map((n) => n.id), WARP] : groups.flatMap((g) => g.members.flatMap(reachable))).filter((id) => matches(label(id))))];
	const head = h('div', { class: 'ow-panel-head' });
	const progress = h('div', { class: 'ow-meter ow-probe-progress', role: 'progressbar', 'aria-label': t('测速进度'), hidden: true }, h('i'));
	const testAll = ui.button('', () => measure(visibleIds()), 'ow-icon-button');
	testAll.dataset.focusKey = 'panel:test';
	const cancel = ui.button(t('取消'), () => ui.run('cancel_tests', {}), 'ow-sm');
	cancel.dataset.focusKey = 'panel:cancel';
	const stamp = h('small', { class: 'ow-num' });
	const avatar = providerMark({ name: primary?.name || t('订'), logo: primary?.kind === 'platform' ? siteLogo(primary.origin) : '' }, 40),
		title = h('span', { class: 'ow-panel-title' }, h('strong', {}, primary?.name || primary?.source || t('当前订阅')), stamp);
	testAll.append(icon('refresh', 20));
	testAll.setAttribute('aria-label', t('测速'));
	ui.poll(() => {
		if (!probeJob) drawHead();
	}, 30000);
	function drawHead() {
		const done = probeJob ? [...probeJob.candidates].filter((id) => !pending(id)).length : 0;
		const total = probeJob?.candidates.size || 0;
		const last = Math.max(0, ...Object.values(net.speeds).map((s) => s?.latency?.measured_at || 0));
		testAll.title = t('测速');
		const together = (ui.status.intent.pool || []).length;
		stamp.textContent = probeJob ? t('正在测速 {done} / {total}', { done, total })
			: [!global && t('{n} 个策略组', { n: groups.length }), t('{n} 个节点', { n: nodes.length }), together && t('{n} 份订阅一起用', { n: together + 1 }), since(last)].filter(Boolean).join(' · ');
		if (only) stamp.textContent = probeJob ? t('正在测速 {done} / {total}', { done, total }) : [uses(groups[0]), since(last)].filter(Boolean).join(' · ');
		const action = probeJob ? cancel : testAll;
		if (head.lastChild !== action) {
			const focused = document.activeElement === testAll || document.activeElement === cancel;
			head.replaceChildren(...(only ? [stamp] : [avatar, title]), action);
			if (focused) action.focus({ preventScroll: true });
		}
		progress.hidden = !probeJob;
		if (probeJob) {
			progress.setAttribute('aria-valuenow', String(done));
			progress.setAttribute('aria-valuemax', String(total));
			progress.firstChild.style.width = ((done / total) * 100).toFixed(1) + '%';
		}
	}
	const search = h('input', { type: 'search', placeholder: t('搜索国家、城市或节点'), 'aria-label': t('搜索国家、城市或节点'), value: state.query });
	let typing;
	search.addEventListener('input', () => {
		state.query = search.value;
		clearTimeout(typing);
		typing = setTimeout(draw, 150);
	});
	ui.signal.addEventListener('abort', () => clearTimeout(typing), { once: true });
	const tools = h('div', { class: 'ow-panel-tools' }, h('label', { class: 'ow-search' }, icon('search', 14), search));
	const list = h('div', { class: 'ow-group-list' });
	const lines = new Map();
	const lineOf = (id) => {
		if (!lines.has(id)) lines.set(id, ui.feedback());
		return lines.get(id);
	};
	function layoutOf(g, lead) {
		const members = [], exits = [], rows = new Map();
		const row = (code, id) => {
			if (!rows.has(code)) rows.set(code, { code, name: code === OTHER ? t('其他') : place(id)?.name || code, nodes: [], via: '', own: false });
			return rows.get(code);
		};
		for (const id of g.members) {
			if (id === WARP) continue;
			if (id === '@direct' || id === '@reject') exits.push(id);
			else if (id.startsWith('node:')) row(codeOf(id), id).nodes.push(id);
			else {
				const code = regionIn(id);
				const r = code && row(code, data.get(id).members[0]);
				if (!r || r.via) members.push(id);
				else r.via = id;
			}
		}
		for (const r of rows.values()) {
			r.own = r.nodes.length > 0;
			if (!r.own) r.nodes = [...data.get(r.via).members];
			r.nodes = byLatency(r.nodes);
		}
		let regions = [...rows.values()];
		regions = [...regions.filter((r) => r.code !== OTHER), ...regions.filter((r) => r.code === OTHER)];
		const at = regions.findIndex((r) => r.code === lead && r.code !== OTHER);
		if (at > 0) regions = [regions[at], ...regions.slice(0, at), ...regions.slice(at + 1)];
		return { members, regions, exits };
	}
	const regionChosen = (g, r) => (r.via ? !followOf(g) && nowOf(g) === r.via : followOf(g) === r.code);
	const holdsNow = (g, r) => r.own && !followOf(g) && r.nodes.includes(nowOf(g));
	const lone = (r) => r.nodes.length === 1;
	function pickRow({ key, lead, name, detail, end, chosen, silent, disabled, press, cls = '' }) {
		const parts = [
			h('span', { class: 'ow-choice-icon' }, lead),
			h('span', { class: 'ow-choice-text' }, h('strong', {}, name), detail && h('small', {}, detail)),
			end ?? h('span', { class: 'ow-latency' }),
			h('span', { class: 'ow-choice-check' }, chosen ? icon('check', 14, 2.6) : null),
		];
		const c = 'ow-choice ' + cls + (chosen ? ' is-chosen' : '') + (silent ? ' is-silent' : '');
		if (!press) return h('div', { class: c, 'data-focus-key': key }, ...parts);
		const b = ui.button('', press, c);
		b.disabled = !!disabled;
		b.setAttribute('aria-pressed', String(!!chosen));
		b.dataset.focusKey = key;
		b.append(...parts);
		return b;
	}
	const grey = (name) => icon(name, 17, 1.7);
	const nodeMark = (id) => regionFlag(place(id)) || grey('globe');
	function nodeRow(g, r, id, alone = false) {
		const node = data.get(id),
			chosen = (alone && regionChosen(g, r)) || (r.own && holdsNow(g, r) && nowOf(g) === id);
		const unavailable = node?.availability === 'unsupported' ? t('当前内核不支持') : node?.availability === 'unverified' ? t('待选择内核后确认') : '';
		const detail = pending(id) ? t('测速中') : unavailable || protocolNames[node?.protocol] || node?.protocol || '';
		return pickRow({
			key: 'node:' + g.id + ':' + id, cls: 'ow-node-row' + (alone ? ' ow-lone' : ''), lead: nodeMark(id), name: label(id), detail, end: latency(id), chosen,
			silent: !!sample(id)?.error && !pending(id), disabled: node?.availability === 'unsupported',
			press: g.kind === 'selector' ? () => !chosen && choose(g, r.own ? { node: id } : { via: r.via }) : null,
		});
	}
	function memberRow(g, id) {
		const chosen = !followOf(g) && nowOf(g) === id;
		const tail = route(id).slice(1).at(-1);
		return pickRow({
			key: 'member:' + g.id + ':' + id, lead: grey(data.get(id)?.kind === 'selector' ? 'layers' : 'gauge'), name: label(id),
			detail: tail ? label(tail) : '', end: latency(tail, { dash: false }), chosen,
			press: g.kind === 'selector' ? () => !chosen && choose(g, { node: id }) : null,
		});
	}
	// WARP comes after the nodes, greyed with the reason where it cannot be chosen.
	function warpRow(g) {
		const { via, blocked, error } = cat.warp;
		const reason = error ? diagnosticMessage(error) : blocked?.includes(g.id) ? t('WARP 经由这个策略组连接，不能在这里选') : '';
		if (g.kind !== 'selector' || !(reason || g.members.includes(WARP)) || !matches(label(WARP))) return null;
		const chosen = !followOf(g) && nowOf(g) === WARP;
		return pickRow({
			key: 'exit:' + g.id + ':' + WARP, cls: reason && 'ow-unavailable', lead: grey('link'), name: label(WARP),
			detail: reason || (pending(WARP) ? t('测速中') : t('经由 {group}', { group: via === AUTO ? t('自动选择') : label(via) })),
			end: error ? null : latency(WARP, { dash: false }), silent: !reason && !!sample(WARP)?.error && !pending(WARP), chosen, disabled: reason,
			press: () => !chosen && choose(g, { node: WARP }),
		});
	}
	function choose(g, choice) {
		const seq = (revisions.get(g.id) || 0) + 1;
		revisions.set(g.id, seq);
		choosing.set(g.id, choice);
		failed.delete(g.id);
		draw();
		return send(g, choice, seq);
	}
	async function send(g, choice, seq) {
		try {
			if (choice.region) await ui.run('select_region', { source: intent.source, group: g.id, region: choice.region });
			else await ui.run('select_node', { source: intent.source, group: g.id, node: choice.node || choice.via });
		} catch (e) {
			if (revisions.get(g.id) !== seq) return;
			choosing.delete(g.id);
			if (e.name === 'AbortError' || ui.signal.aborted) throw e;
			failed.set(g.id, { choice, error: diagnosticMessage(e.message) });
			draw();
			return;
		}
		const current = await ui.rpc('groups');
		if (ui.signal.aborted || revisions.get(g.id) !== seq) return;
		net.picks[g.id] = current[g.id];
		if (current[g.id]?.state === 'applied') net.live.set(g.id, current[g.id].applied);
		choosing.delete(g.id);
		draw();
		changed();
	}
	function failure(g) {
		const miss = failed.get(g.id);
		if (!miss) return null;
		const again = ui.button(t('重试'), () => choose(g, miss.choice), 'ow-sm');
		again.dataset.focusKey = 'retry-pick:' + g.id;
		const name = miss.choice.region ? regionName(miss.choice.region) : label(miss.choice.node || miss.choice.via);
		return h('div', { class: 'ow-banner ow-sm', 'data-tone': 'error', role: 'alert' },
			h('span', { class: 'ow-banner-text' }, miss.error ? t('切换到 {node} 失败：{error}', { node: name, error: miss.error }) : t('切换到 {node} 失败', { node: name })), again);
	}
	const regionName = (code) => (code === OTHER ? t('其他') : nodes.map((n) => place(n.id)).find((p) => p?.code === code)?.name || code);
	const uses = (g) => {
		const now = nowOf(g);
		return [kindName[g.kind] || g.kind, now ? label(now) : followOf(g) && regionName(followOf(g))].filter(Boolean).join(' · ');
	};
	function groupBlock(g) {
		const searching = query() !== '';
		const open = searching || state.open.has(g.id);
		// The region of the choice leads, open unless the choice is its region group.
		if (!open) state.leads.delete(g.id);
		else if (!state.leads.has(g.id)) {
			const first = layoutOf(g, '').regions.find((r) => regionChosen(g, r) || holdsNow(g, r));
			state.leads.set(g.id, { code: first?.code || '', open: !!first && !(first.via && regionChosen(g, first)) });
		}
		const lead = state.leads.get(g.id) || { code: '', open: false };
		const layout = layoutOf(g, lead.code);
		// A region the group reaches only through its region group lists no nodes: the search finds
		// it by its name.
		const found = (r) => (!r.own ? (matches(r.name) ? r.nodes : []) : r.nodes.filter((id) => matches(r.name + ' ' + label(id) + ' ' + (data.get(id)?.protocol || ''))));
		const shown = layout.regions.map((r) => ({ r, ids: searching ? found(r) : r.nodes })).filter((x) => x.ids.length);
		const warp = warpRow(g);
		if (searching && !shown.length && !warp) return null;
		const end = endOf(g);
		const toggle = pickRow({
			key: 'group:' + g.id, cls: 'ow-group-head', lead: grey(open ? 'chevron' : 'right'), name: nodeLabel(g.name), detail: uses(g),
			end: latency(end, { dash: false }),
			press: () => {
				if (searching) return;
				state.touched = true;
				if (open) state.open.delete(g.id);
				else state.open.add(g.id);
				draw();
			},
		});
		toggle.removeAttribute('aria-pressed');
		toggle.setAttribute('aria-expanded', String(open));
		const block = h('section', { class: 'ow-group' + (open ? ' is-open' : ''), 'aria-label': g.name }, only ? '' : toggle);
		if (open) {
			const selector = g.kind === 'selector';
			const settled = !followOf(g);
			const rows = [failure(g)];
			if (!searching) rows.push(...layout.members.map((id) => memberRow(g, id)));
			const opened = state.regions.get(g.id) || new Map();
			const tests = [];
			for (const { r, ids } of shown) {
				if (lone(r)) {
					rows.push(nodeRow(g, r, ids[0], true));
					if (!searching) tests.push(ids[0]);
					continue;
				}
				const expanded = r.own && (searching || (opened.has(r.code) ? opened.get(r.code) : lead.open && r.code === lead.code));
				const chosen = regionChosen(g, r);
				const best = fastest(ids);
				const detail = searching && r.own ? t('{n} 个结果', { n: ids.length }) : ids.some(pending) ? t('测速中') : t('{n} 个节点', { n: ids.length });
				const disclose = r.own ? h('button', { type: 'button', class: 'ow-disclose', 'aria-expanded': String(expanded),
					'aria-label': expanded ? t('收起{region}的节点', { region: r.name }) : t('展开{region}的节点', { region: r.name }), 'data-focus-key': 'region:' + g.id + ':' + r.code }, grey(expanded ? 'chevron' : 'right'))
					: h('span', { class: 'ow-disclose' }, grey('gauge'));
				if (r.own)
					disclose.addEventListener('click', () => {
						const next = state.regions.get(g.id) || new Map();
						next.set(r.code, !expanded);
						state.regions.set(g.id, next);
						draw();
					});
				const pick = pickRow({
					key: 'pick-region:' + g.id + ':' + r.code, lead: null, name: r.name, detail, chosen,
					end: best ? h('span', { class: 'ow-latency', 'data-tone': latencyTone(sample(best.id)) }, best.ms + ' ms') : h('span', { class: 'ow-latency ow-muted' }, '—'),
					press: selector ? () => !chosen && choose(g, r.via ? { via: r.via } : { region: r.code }) : null,
				});
				pick.firstChild.remove();
				rows.push(h('div', { class: 'ow-region-row' + (chosen ? ' is-chosen' : '') }, disclose, pick));
				if (!expanded) continue;
				if (!searching) tests.push(...ids);
				for (const id of ids) rows.push(nodeRow(g, r, id));
			}
			rows.push(warp);
			if (warp && !searching) tests.push(WARP);
			if (!searching)
				for (const id of layout.exits) {
					const chosen = settled && nowOf(g) === id;
					rows.push(pickRow({
						key: 'exit:' + g.id + ':' + id, lead: grey(id === '@reject' ? 'block' : 'direct'), name: label(id),
						detail: id === '@reject' ? 'REJECT' : 'DIRECT', chosen, press: selector ? () => !chosen && choose(g, { node: id }) : null,
					}));
				}
			block.append(...rows.filter(Boolean));
			refresh(tests);
		}
		block.append(attach(block, lineOf(g.id)));
		return block;
	}
	function globalBlock() {
		const own = nodes.map((n) => n.id);
		const g = { id: '@global', name: t('全局'), kind: 'selector', members: [cat.auto, ...own, cat.warp.ready && WARP].filter(Boolean) };
		const ids = byLatency(own.filter((id) => matches(label(id) + ' ' + (place(id)?.name || '') + ' ' + (data.get(id)?.protocol || ''))));
		const auto = own.length && cat.auto && matches(label(cat.auto)) && memberRow(g, cat.auto);
		const warp = own.length && warpRow(g);
		if (!ids.length && !auto && !warp) return null;
		const r = { own: true, nodes: ids };
		const block = h('section', { class: 'ow-group is-open ow-global', 'aria-label': g.name }, failure(g) || '', auto || '', ...ids.map((id) => nodeRow(g, r, id)), warp || '');
		block.append(attach(block, lineOf(g.id)));
		return block;
	}
	function draw() {
		routes = new Map();
		const active = document.activeElement,
			focusKey = list.contains(active) || head.contains(active) || tools.contains(active) ? active.dataset.focusKey : '';
		drawHead();
		const blocks = [];
		if (global) blocks.push(globalBlock());
		else
			for (const [i, g] of groups.entries()) {
				if (!state.touched && !ui.detail && i === 0) state.open.add(g.id);
				blocks.push(groupBlock(g));
			}
		list.replaceChildren(...blocks.filter(Boolean));
		if (!list.children.length)
			list.append(state.query
				? h('p', { class: 'ow-empty' }, t('没有匹配的节点'))
				: planExpired(primary)
					? emptyState({ icon: 'alert', title: t('套餐已到期'), text: t('续费后在订阅页更新，节点就会回来'), flat: true, action: ui.button(t('去订阅'), () => ui.go('subscriptions'), 'ow-primary') })
					: emptyState({ icon: 'server', title: t('暂无可用节点'), text: t('当前订阅没有可选的策略组'), flat: true }));
		if (focusKey && (!document.activeElement || document.activeElement === document.body || !document.activeElement.isConnected))
			panel.querySelector('[data-focus-key="' + CSS.escape(focusKey) + '"]')?.focus({ preventScroll: true });
	}
	const legend = h('p', { class: 'ow-latency-legend' }, h('span', {}, t('延迟')),
		h('span', { class: 'ow-latency', 'data-tone': 'good' }, '<100'), h('span', { class: 'ow-latency', 'data-tone': 'slow' }, '100–300'),
		h('span', { class: 'ow-latency', 'data-tone': 'bad' }, t('>300 / 超时')));
	const panel = h('aside', { class: 'ow-panel' + (only ? ' ow-panel-one' : ''), 'aria-label': only ? groups[0]?.name : t('策略组与节点') },
		h('div', { class: 'ow-panel-inner' }, head, progress, tools, list, only ? null : legend));
	panel.redraw = draw;
	draw();
	return panel;
}
export function emptyPanel(ui, hasSources) {
	if (hasSources)
		return h('aside', { class: 'ow-panel', 'aria-label': t('策略组与节点') }, h('div', { class: 'ow-panel-inner' },
			emptyState({ icon: 'server', title: t('选择订阅后可查看节点'), text: t('首页面板的策略组和节点来自当前订阅'), flat: true, action: ui.button(t('管理订阅'), () => ui.go('subscriptions'), 'ow-primary') })));
	return h('aside', { class: 'ow-panel', 'aria-label': t('策略组与节点') }, h('div', { class: 'ow-panel-inner' },
		h('div', { class: 'ow-panel-head' }, h('span', { class: 'ow-avatar' }, icon('inbox', 16)),
			h('span', { class: 'ow-panel-title' }, h('strong', {}, t('还没有订阅')), h('small', {}, t('添加后这里列出策略组和节点')))),
		h('div', { class: 'ow-skeleton', 'aria-hidden': 'true' }, h('i'), h('i'), h('i'), h('i'), h('i'))));
}

export async function liveGroups(ui) {
	const running = ui.status.phase === 'running';
	const [cat, picks, speeds, live, prefs] = await Promise.all([ui.catalog(), ui.rpc('groups').catch(() => ({})), ui.rpc('latencies').catch(() => ({})),
		running ? ui.rpc('live_groups').catch(() => ({ items: [] })) : { items: [] }, ui.rpc('network_preferences').catch(() => ({}))]);
	const net = { method: prefs.latency?.method || 'connect', sorted: prefs.sort_by_latency !== false, picks, speeds,
		live: new Map((live.items || []).map((g) => [g.tag, g.selected])), changed: null };
	const names = new Map([...cat.nodes, ...cat.groups].map((x) => [x.id, x.name]));
	const follow = router(cat, net, running);
	const known = new Set(cat.groups.map((g) => g.id));
	const label = (id) => (id === '@direct' ? t('直连') : id === '@reject' ? t('拦截') : nodeLabel(names.get(id) || ui.name(id)));
	return {
		cat, net,
		has: (id) => known.has(id),
		now(id) {
			if (!known.has(id)) return null;
			const end = follow(id).slice(1).at(-1);
			return end ? { name: label(end), sample: speeds[end] || null } : null;
		},
		panel(id) {
			const panel = groupPanel(ui, cat, net, () => {}, { only: id });
			net.update = async () => {
				if (!panel.isConnected) return;
				const [s, l, x] = await Promise.all([ui.rpc('groups'), ui.rpc('latencies'),
					ui.status.phase === 'running' ? ui.rpc('live_groups').catch(() => ({ items: [] })) : { items: [] }]);
				net.picks = s;
				net.speeds = l;
				net.live = new Map((x.items || []).map((g) => [g.tag, g.selected]));
				if (panel.isConnected) panel.redraw();
			};
			ui.poll(() => net.update(), 4500);
			return panel;
		},
	};
}
export const latencyText = (sample) => sample?.latency ? h('span', { class: 'ow-latency', 'data-tone': latencyTone(sample) }, sample.latency.delay_ms + ' ms')
	: sample?.error ? h('span', { class: 'ow-latency', 'data-tone': 'bad' }, t('超时')) : null;
