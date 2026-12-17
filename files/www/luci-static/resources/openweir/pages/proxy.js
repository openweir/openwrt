import { h, nodeLabel, planExpired, icon, attach, emptyState, regionFlag, latencyTone, protocolNames, providerMark, siteLogo, diagnosticMessage } from '../dom.js';
import { regionOf, OTHER } from '../regions.js';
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
// The home page's panel of policy groups, as the apps draw it: each group a box that opens in
// place to its member groups, its regions and 直连 / 拦截. A region row chooses the region, its
// chevron only opens it; a region of one node is that node's row. net holds what the router said about choices,
// latencies and the running groups; changed() tells the home page a choice moved, so the map follows.
export function groupPanel(ui, cat, net, changed) {
	const { nodes, groups: allGroups, primary } = cat;
	const { intent } = ui.status,
		global = intent.mode === 'global';
	const groups = allGroups.filter((g) => (!g.hidden && !g.id.startsWith('region:')) || g.id === ui.detail);
	const state = (ui.memory.proxy ||= { open: new Set(), regions: new Map(), leads: new Map(), tried: new Map(), query: '' });
	if (ui.detail) state.open.add(ui.detail);
	const method = net.method;
	const data = new Map([...nodes, ...allGroups].map((x) => [x.id, x]));
	const label = (id) => (id === '@direct' ? t('直连') : id === '@reject' ? t('拦截') : data.get(id) ? nodeLabel(data.get(id).name) : ui.name(id));
	const query = () => state.query.trim().toLocaleLowerCase();
	const matches = (s) => String(s).toLocaleLowerCase().includes(query());
	const running = ui.status.phase === 'running';
	const preferred = (id) => (running ? net.live.get(id) || net.picks[id]?.applied : '');
	// A node's region comes from its name, which does not change; routes are worked out once a draw.
	const places = new Map();
	const place = (id) => {
		if (!id?.startsWith('node:')) return null;
		if (!places.has(id)) places.set(id, regionOf(label(id), id));
		return places.get(id);
	};
	const codeOf = (id) => place(id)?.code || OTHER;
	let routes = new Map();
	const follow = router(cat, net, running);
	const route = (id) => {
		if (!routes.has(id)) routes.set(id, follow(id));
		return routes.get(id);
	};
	const revisions = new Map();
	// A choice the router has yet to answer shows at once; one it refused shows over the group.
	const choosing = new Map();
	const failed = new Map();
	const slow = new Map();
	let probeJob = null;
	const nowOf = (g) => {
		const c = choosing.get(g.id);
		if (c) return c.node || c.via || '';
		return net.picks[g.id]?.saved || preferred(g.id) || (g.kind === 'selector' ? g.default || g.members[0] : '');
	};
	const followOf = (g) => (choosing.has(g.id) ? choosing.get(g.id).region || '' : net.picks[g.id]?.follow || '');
	// A switch the core has not taken a second after it was made reads 正在应用….
	const applying = (g) => {
		if (!choosing.has(g.id) && net.picks[g.id]?.state !== 'pending') {
			slow.delete(g.id);
			return false;
		}
		if (!slow.has(g.id)) {
			slow.set(g.id, Date.now());
			setTimeout(() => !ui.signal.aborted && draw(), 1000);
		}
		return Date.now() - slow.get(g.id) >= 1000;
	};
	const endOf = (g) => route(g.id).slice(1).at(-1) || '';
	const sample = (id) => net.speeds[id];
	// A node of the batch is measured once it has a new result: the router drops its old one as the
	// batch starts.
	const pending = (id) => probeJob?.candidates.has(id) && (sample(id) == null || JSON.stringify(sample(id)) === probeJob.before.get(id));
	const direct = method === 'tcp' || method === 'icmp';
	// A latency in its colour; 未响应 without an answer.
	function latency(id, { dash = true } = {}) {
		if (direct && id?.startsWith('node:') && (data.get(id)?.tcp_probe === false || sample(id)?.error === 'not_applicable'))
			return h('span', { class: 'ow-latency ow-muted' }, t('不支持'));
		const s = sample(id);
		if (s?.latency) return h('span', { class: 'ow-latency', 'data-tone': latencyTone(s) }, s.latency.delay_ms + ' ms');
		if (s?.error && !pending(id)) return h('span', { class: 'ow-latency', 'data-tone': 'bad' }, t('未响应'));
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
	// 节点按延迟排序: fastest first, what has no latency yet last.
	const byLatency = (ids) => {
		if (!net.sorted) return ids;
		const ms = (id) => sample(route(id).at(-1))?.latency?.delay_ms || Infinity;
		return [...ids].sort((a, b) => ms(a) - ms(b) || 0);
	};
	const canMeasure = () => direct || ui.status.phase === 'running';
	const measurable = (id) => {
		const end = route(id).at(-1);
		return end?.startsWith('node:') && data.get(end)?.availability !== 'unsupported' && (!direct || data.get(end)?.tcp_probe !== false) ? end : '';
	};
	async function measure(ids, { quiet = false } = {}) {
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
			await ui.run('test_nodes', { source: intent.source, args: { nodes: [...candidates] } });
		} catch (err) {
			// Cancelling or superseding a batch finishes its task with this context error.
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
		tell(t('测速完成'), [best && t('最快 {node} {ms} ms', { node: label(best.id), ms: best.ms }), silent && t('{n} 个节点超时', { n: silent })].filter(Boolean).join(' · '));
	}
	// An opened region tests the nodes measured more than five minutes ago, once in that time.
	const stale = (id) => Date.now() - Math.max((sample(id)?.latency?.measured_at || 0) * 1000, state.tried.get(id) || 0) > 300000;
	function refresh(ids) {
		if (probeJob || !canMeasure() || ui.signal.aborted) return;
		const due = ids.filter((id) => measurable(id) && stale(id));
		if (due.length) queueMicrotask(() => measure(due, { quiet: true }));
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
	const reachable = (id) => (id.startsWith('region:') ? data.get(id)?.members || [] : [id]);
	const visibleIds = () => [...new Set((global ? nodes.map((n) => n.id) : groups.flatMap((g) => g.members.flatMap(reachable))).filter((id) => matches(label(id))))];
	// The head: the subscription, its node count and when it was measured, and 测速 or its progress.
	const head = h('div', { class: 'ow-panel-head' });
	const progress = h('div', { class: 'ow-meter ow-probe-progress', role: 'progressbar', 'aria-label': t('测速进度'), hidden: true }, h('i'));
	const testAll = ui.button('', () => measure(visibleIds()), 'ow-icon-button');
	testAll.dataset.focusKey = 'panel:test';
	const cancel = ui.button(t('取消'), () => ui.run('cancel_tests', {}), 'ow-sm');
	cancel.dataset.focusKey = 'panel:cancel';
	// Why 测速 cannot run shows under the head, as its tooltip is out of reach on a phone.
	const unmeasurable = t('CONNECT 测速需要先连接；可在设置里改用 TCP 或 ICMP');
	const reason = h('small', { class: 'ow-disabled-reason ow-phone-only', hidden: true }, unmeasurable);
	const stamp = h('small', { class: 'ow-num' });
	const avatar = providerMark({ name: primary?.name || t('订'), logo: primary?.kind === 'platform' ? siteLogo(primary.origin) : '' }, 40),
		title = h('span', { class: 'ow-panel-title' }, h('strong', {}, primary?.name || primary?.source || t('当前订阅')), stamp);
	testAll.append(icon('refresh', 20));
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
	// Each group reports its choices and tests on its own line, which outlives the redraws.
	const lines = new Map();
	const lineOf = (id) => {
		if (!lines.has(id)) lines.set(id, ui.feedback());
		return lines.get(id);
	};
	// An automatic group of one region's nodes stands for that region.
	const regionIn = (id) => {
		const g = data.get(id);
		if (!g?.members?.length || g.kind === 'selector' || !g.members.every((m) => m.startsWith('node:'))) return '';
		const code = codeOf(g.members[0]);
		return g.members.every((m) => codeOf(m) === code) ? code : '';
	};
	// A group's rows: its member groups, its regions in the order they first come with 其他 last and
	// the lead region first, then 直连 and 拦截.
	function layoutOf(g, lead) {
		const members = [], exits = [], rows = new Map();
		const row = (code, id) => {
			if (!rows.has(code)) rows.set(code, { code, name: code === OTHER ? t('其他') : place(id)?.name || code, nodes: [], via: '', own: false });
			return rows.get(code);
		};
		for (const id of g.members) {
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
	// The node of a region of one stands for the region: through its region group when the group
	// reaches it no other way, and chosen with either. The nodes of a region the group reaches only
	// through its region group are not listed.
	const lone = (r) => r.nodes.length === 1;
	// One row of a box: its icon, name and detail, latency and the check of the one chosen.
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
		const detail = pending(id) ? t('测速中') : chosen && applying(g) ? t('正在应用…') : unavailable || protocolNames[node?.protocol] || node?.protocol || '';
		return pickRow({
			key: 'node:' + g.id + ':' + id, cls: 'ow-node-row' + (alone ? ' ow-lone' : ''), lead: nodeMark(id), name: label(id), detail, end: latency(id), chosen,
			silent: !!sample(id)?.error && !pending(id), disabled: node?.availability === 'unsupported',
			press: g.kind === 'selector' ? () => !chosen && choose(g, r.own ? { node: id } : { via: r.via }) : null,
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
	// A choice the router refused shows over the group's rows, with 重试; one the core has yet to take
	// the router retries by itself.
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
	// What a group is and what it uses, under its name: 手选 · 香港 02.
	const uses = (g) => {
		const now = nowOf(g);
		return [kindName[g.kind] || g.kind, now ? label(now) : followOf(g) && regionName(followOf(g))].filter(Boolean).join(' · ');
	};
	function groupBlock(g) {
		// A search finds nodes by region, name and protocol, never by a group's name; a group shows
		// only the nodes it finds.
		const searching = query() !== '';
		const open = searching || state.open.has(g.id);
		if (!open) state.leads.delete(g.id);
		else if (!state.leads.has(g.id)) {
			const first = layoutOf(g, '').regions.find((r) => regionChosen(g, r) || holdsNow(g, r));
			state.leads.set(g.id, first?.code || '');
		}
		const layout = layoutOf(g, state.leads.get(g.id) || '');
		const shown = layout.regions.map((r) => ({ r, ids: !searching ? r.nodes : r.nodes.filter((id) => matches(r.name + ' ' + label(id) + ' ' + (data.get(id)?.protocol || ''))) }))
			.filter((x) => x.ids.length);
		if (searching && !shown.length) return null;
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
		const block = h('section', { class: 'ow-group' + (open ? ' is-open' : ''), 'aria-label': g.name }, toggle);
		if (open) {
			const selector = g.kind === 'selector';
			const settled = !followOf(g);
			const rows = [failure(g)];
			if (!searching)
				for (const id of layout.members) {
					const chosen = settled && nowOf(g) === id;
					const tail = route(id).slice(1).at(-1);
					rows.push(pickRow({
						key: 'member:' + g.id + ':' + id, lead: grey(data.get(id)?.kind === 'selector' ? 'layers' : 'gauge'), name: label(id),
						detail: chosen && applying(g) ? t('正在应用…') : tail ? label(tail) : '', end: latency(tail, { dash: false }), chosen,
						press: selector ? () => !chosen && choose(g, { node: id }) : null,
					}));
				}
			const opened = state.regions.get(g.id) || new Map();
			const tests = [];
			for (const { r, ids } of shown) {
				if (lone(r)) {
					rows.push(nodeRow(g, r, ids[0], true));
					if (!searching) tests.push(ids[0]);
					continue;
				}
				const expanded = r.own && (searching || (opened.has(r.code) ? opened.get(r.code) : r.code === state.leads.get(g.id)));
				const chosen = regionChosen(g, r);
				const best = fastest(ids);
				const detail = searching ? t('{n} 个结果', { n: ids.length }) : ids.some(pending) ? t('测速中') : chosen && applying(g) ? t('正在应用…') : t('{n} 个节点', { n: ids.length });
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
			if (!searching)
				for (const id of layout.exits) {
					const chosen = settled && nowOf(g) === id;
					rows.push(pickRow({
						key: 'exit:' + g.id + ':' + id, lead: grey(id === '@reject' ? 'block' : 'direct'), name: label(id),
						detail: chosen && applying(g) ? t('正在应用…') : '', chosen, press: selector ? () => !chosen && choose(g, { node: id }) : null,
					}));
				}
			block.append(...rows.filter(Boolean));
			refresh(tests);
		}
		block.append(attach(block, lineOf(g.id)));
		return block;
	}
	// Global mode lists the nodes on their own: what is chosen here carries all traffic.
	function globalBlock() {
		const g = { id: '@global', name: t('全局'), kind: 'selector', members: nodes.map((n) => n.id) };
		const ids = byLatency(g.members.filter((id) => matches(label(id) + ' ' + (place(id)?.name || '') + ' ' + (data.get(id)?.protocol || ''))));
		if (!ids.length) return null;
		const r = { own: true, nodes: ids };
		const block = h('section', { class: 'ow-group is-open ow-global', 'aria-label': g.name }, failure(g) || '', ...ids.map((id) => nodeRow(g, r, id)));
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
