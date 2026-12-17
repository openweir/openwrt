import { h, select, segment, clock, bytes, download, resultName, eventMessage, datetime, attach, setLabel, setRefs, icon, badge, tag, emptyState, say, regionBadge } from '../dom.js';
import { t, tc, tn } from '../i18n.js';
import { regionOf } from '../regions.js';
import { ruleTargets } from './rules.js';

const levels = { info: t('信息'), warn: t('警告'), error: t('错误') };
const levelKinds = { info: 'neutral', warn: 'warning', error: 'error' };
const sources = {
	service: t('服务'),
	core: t('代理内核'),
	task: t('后台任务'),
	subscription: tc('source', '订阅'),
	dns: 'DNS',
	firewall: t('防火墙'),
	kernel: t('内核'),
};
const outcome = (v) => (v === 'traffic_observed' ? t('已建立') : resultName[v] || v || '—');
// The router's QUIC rules, as the core reports them (router config.go): QUIC the proxy would carry
// is refused so that browsers fall back to TCP. Mainland names the proxy must carry count as foreign.
// With the overseas bypass the proxy carries the mainland alone, so QUIC to it is refused instead.
const routerRules = {
	'AND,((NETWORK,UDP),(DST-PORT,443),(RULE-SET,openweir-cn-proxied))': t('拦截 QUIC · 需代理的大陆域名'),
	'AND,((NETWORK,UDP),(DST-PORT,443),(NOT,((RULE-SET,openweir-dns-cn))),(NOT,((RULE-SET,openweir-ip-cn,no-resolve))))':
		t('拦截境外 QUIC'),
	'AND,((NETWORK,UDP),(DST-PORT,443),(NOT,((RULE-SET,openweir-cn-proxied))),(OR,((RULE-SET,openweir-dns-cn),(RULE-SET,openweir-ip-cn,no-resolve))))':
		t('拦截大陆 QUIC · 绕过海外'),
};
// A connection's result: a dot by how it went.
const resultDot = (c) => (c.result === 'failed' ? 'bad' : c.outbound === '@reject' ? '' : c.result === 'traffic_observed' ? 'good' : '');
// The time of a log entry: month, day and time.
const stamp = (t) => datetime(t).slice(5);
// How long a connection lasted, or has lasted so far, in its largest unit.
function lasted(c) {
	if (!c.created_at || c.outbound === '@reject') return '—';
	const s = Math.max(0, Math.round(((c.closed_at || Date.now()) - c.created_at) / 1000));
	return s < 60 ? t('{n} 秒', { n: s }) : s < 3600 ? t('{n} 分', { n: Math.floor(s / 60) }) : t('{n} 小时', { n: Math.floor(s / 3600) });
}
// What a connection carried, by the direction that carried more.
const carried = (c) => (!c.upload && !c.download ? '—' : (c.download || 0) >= (c.upload || 0) ? '↓ ' + bytes(c.download) : '↑ ' + bytes(c.upload));
// Whether a connection is still open: the core relays it and the page can close it.
const live = (c) => c.id && !c.closed_at && c.result !== 'failed' && c.outbound !== '@reject';
// How fast an open connection moves now, by the faster direction.
const speed = (c) => (!live(c) ? '—' : (c.down_rate || 0) >= (c.up_rate || 0) ? '↓ ' + bytes(c.down_rate || 0) + '/s' : '↑ ' + bytes(c.up_rate) + '/s');
// The orders the connections can take, newest first by default; each sorts the largest first.
const sorts = [['time', t('按时间排序')], ['rate', t('按速率排序')], ['traffic', t('按流量排序')], ['duration', t('按时长排序')]];
const sortKey = {
	time: (c) => c.created_at || 0,
	rate: (c) => (live(c) ? (c.down_rate || 0) + (c.up_rate || 0) : -1),
	traffic: (c) => (c.download || 0) + (c.upload || 0),
	duration: (c) => (c.created_at && c.outbound !== '@reject' ? (c.closed_at || Date.now()) - c.created_at : -1),
};
// Mihomo's rule types, as the page names them.
const mihomoRules = {
	Domain: t('域名'), DomainSuffix: t('域名后缀'), DomainKeyword: t('域名关键词'), DomainRegex: t('域名正则'), DomainWildcard: t('域名通配'),
	GeoSite: t('域名分类'), GeoIP: t('IP 归属地'), SrcGeoIP: t('来源 IP 归属地'), IPASN: t('IP 归属网络'), SrcIPASN: t('来源 IP 归属网络'),
	IPCIDR: t('目标 IP 网段'), IPCIDR6: t('目标 IP 网段'), SrcIPCIDR: t('来源 IP 网段'), IPSuffix: t('目标 IP 后缀'), SrcIPSuffix: t('来源 IP 后缀'),
	DstPort: t('目标端口'), SrcPort: t('来源端口'), InPort: t('入站端口'), InType: t('入站类型'), InUser: t('入站用户'), InName: t('入站名称'),
	Network: t('网络'), ProcessName: t('进程'), ProcessPath: t('进程路径'), Uid: t('用户'), DSCP: 'DSCP',
	AND: t('同时满足'), OR: t('满足任一'), NOT: t('不满足'), SubRules: t('子规则'),
};
// The custom rules' fields a mihomo rule type comes from.
const customFields = { Domain: 'domain', DomainSuffix: 'domain_suffix', DomainKeyword: 'domain_keyword', IPCIDR: 'ip_cidr', IPCIDR6: 'ip_cidr', SrcIPCIDR: 'source_ip_cidr', DstPort: 'port' };
export async function records(ui) {
	const logs = ui.page === 'logs';
	// 连接 and 日志 are the two tabs of 活动.
	const tabs = h('nav', { class: 'ow-segment', 'aria-label': t('活动') },
		h('a', { href: '#connections', 'aria-current': logs ? null : 'page' }, t('连接')),
		h('a', { href: '#logs', 'aria-current': logs ? 'page' : null }, t('日志')));
	const state = (ui.memory[ui.page] ||= {
		follow: true,
		category: '',
		source: '',
		query: ui.detail || '',
		limit: 40,
		device: '',
		rule: '',
		sort: 'time',
	});
	if (ui.detail && state.detail !== ui.detail) {
		const rule = !logs && ui.detail.startsWith('rule:') ? ui.detail.slice(5) : '';
		const device = !logs && ui.detail.startsWith('device:') ? ui.detail.slice(7) : '';
		state.query = rule || device ? '' : ui.detail;
		state.rule = rule;
		state.device = device;
		state.detail = ui.detail;
	}
	const ruleSetOf = (rule) => /^RuleSet,(.+)$/.exec(rule || '')?.[1] || '';
	// A custom rule reads as its place in the list; another rule by its type in Chinese.
	// The rules of the plan in use, as the router keeps them.
	const policy = ui.status.intent.policy || {};
	const custom = (policy.plans || []).find((p) => p.id === (policy.plan_id || 'default'))?.rules || [];
	const ruleLabel = (rule) => {
		if (!rule) return '—';
		if (Object.hasOwn(routerRules, rule)) return routerRules[rule];
		const set = ruleSetOf(rule);
		if (set) return t('规则集 {name}', { name: setLabel(set) });
		const [type, ...rest] = rule.split(','),
			payload = rest.join(',');
		if (type === 'Match') return t('兜底');
		const field = customFields[type];
		const at = field ? custom.findIndex((r) => [r.match?.[field]].flat().includes(payload)) : -1;
		if (at >= 0) return t('规则 #{position}', { position: at + 1 });
		// A logical rule names its rule sets inside its conditions.
		return (mihomoRules[type] || type) + (payload ? ' ' + setRefs(payload) : '');
	};
	const deviceNames = new Map();
	let catalog = null;
	if (!logs) {
		const [cat, devices] = await Promise.all([ui.catalog(), ui.rpc('devices').catch(() => ({ items: [] }))]);
		catalog = cat;
		for (const device of devices.items || [])
			for (const address of device.addresses || [])
				if (device.name && device.name !== address) deviceNames.set(address, device.name);
	}
	const deviceLabel = (address) =>
		deviceNames.has(address) ? deviceNames.get(address) + ' · ' + address : address;
	const search = h('input', {
		type: 'search',
		class: 'ow-sm ow-records-filter',
		'aria-label': logs ? t('搜索日志') : t('搜索连接记录'),
		placeholder: logs ? t('搜索消息、来源或任务 ID') : t('搜索目标、设备、策略组或节点'),
		value: state.query,
	});
	const categories = logs
		? [
				['', t('全部')],
				['warn', t('警告及以上')],
				['error', t('仅错误')],
			]
		: [
				['', t('全部')],
				['proxy', t('代理')],
				['direct', t('直连')],
				['reject', t('拦截')],
				['failed', t('失败')],
			];
	const category = segment(ui, logs ? t('日志级别') : t('连接类型'), categories, state.category, (value) => {
		state.category = value;
		draw();
	}, { size: 'sm' });
	const source = select(t('日志来源'), [['', t('全部来源')], ...Object.entries(sources)], state.source, (v) => {
		state.source = v;
		draw();
	});
	source.classList.add('ow-sm');
	const device = h('select', { 'aria-label': tc('column', '设备'), class: 'ow-sm' });
	device.addEventListener('change', () => {
		state.device = device.value;
		draw();
	});
	const ruleFilter = h('select', { 'aria-label': t('命中规则集'), class: 'ow-sm' });
	ruleFilter.addEventListener('change', () => {
		state.rule = ruleFilter.value;
		draw();
	});
	// Where the table is too narrow for the rate, traffic and duration columns, a list sorts; where they
	// show, their heads do.
	const sorter = select(t('排序'), sorts, state.sort, (v) => {
		state.sort = v;
		draw();
	});
	sorter.classList.add('ow-sm', 'ow-records-sort');
	let requestId = 0;
	// 实时跟随 (连接) and 暂停 / 继续 (日志): on, the list keeps to the newest records. Looking back down the
	// list turns it off; what arrives meanwhile is counted, and 回到最新 or 继续 goes back and follows again.
	const follow = ui.button('', () => {
		if (!state.follow) scroller.scrollTop = 0;
		setFollow(!state.follow, true);
	}, logs ? 'ow-sm' : 'ow-switch');
	if (!logs) {
		follow.setAttribute('role', 'switch');
		follow.setAttribute('aria-label', t('实时跟随'));
	}
	const paused = h('small', { class: 'ow-follow-note' });
	const latest = ui.button('', () => {
		scroller.scrollTop = 0;
		setFollow(true, true);
	}, 'ow-latest');
	let unseen = 0;
	function setFollow(on, fetch) {
		state.follow = on;
		if (logs) follow.replaceChildren(icon(on ? 'pause' : 'play', 14, 2), on ? t('暂停') : t('继续'));
		else follow.setAttribute('aria-checked', String(on));
		paused.textContent = on ? '' : logs && unseen ? t('已暂停 · {n} 条新日志', { n: unseen }) : t('已暂停');
		if (on) {
			unseen = 0;
			requestId++;
			if (fetch) update().catch((e) => ui.report(follow, e));
		}
		showLatest();
	}
	function showLatest() {
		if (logs) paused.textContent = state.follow ? '' : unseen ? t('已暂停 · {n} 条新日志', { n: unseen }) : t('已暂停');
		latest.hidden = logs || state.follow || !unseen;
		latest.textContent = t('回到最新 · {n} 条新记录', { n: unseen });
	}
	const scroller = h('div', { class: 'ow-records-scroll' });
	scroller.addEventListener('scroll', () => {
		if (state.follow && scroller.scrollTop > 24) setFollow(false);
	}, { passive: true });
	const display = h('div', {}),
		footer = h('div', { class: 'ow-records-foot' });
	scroller.append(display);
	let entries = [],
		shown = [];
	const columns = [t('时间'), tc('column', '设备'), t('目标'), t('策略组'), t('出口'), t('命中规则'), t('速率'), t('流量'), t('时长'), t('结果')];
	// The columns a narrower table leaves out, and the order their heads sort by.
	const optional = { 6: 'rate', 7: 'traffic', 8: 'time' };
	const sortOf = { 6: 'rate', 7: 'traffic', 8: 'duration' };
	const groupOf = (c) =>
		c.chain
			?.slice()
			.reverse()
			.filter((x) => x.startsWith('group:') || x.startsWith('local:') || ['@global', '@default'].includes(x))
			.map(ui.name)
			.join(' → ') || (c.outbound === '@direct' || c.outbound === '@reject' ? ui.name(c.outbound) : '—');
	const rowValues = (c) => [
		clock(c.created_at),
		deviceLabel(c.device) || '—',
		c.destination || '—',
		groupOf(c),
		c.outbound === '@reject' ? '—' : ui.name(c.outbound),
		ruleLabel(c.rule),
		speed(c),
		carried(c),
		lasted(c),
		outcome(c.result),
	];
	// A node's exit starts with its region code.
	const exitCell = (c, text) => {
		const where = c.outbound?.startsWith('node:') ? regionOf(text, c.outbound) : null;
		return where ? h('span', { class: 'ow-exit' }, regionBadge(where), h('span', {}, text)) : text;
	};
	const typeOf = (v) => (v.result === 'failed' ? 'failed' : v.outbound === '@direct' ? 'direct' : v.outbound === '@reject' ? 'reject' : 'proxy');
	let selected = '';
	const running = ui.status.phase === 'running';
	// 关闭 an open connection at once with its row's ×; 全部关闭 asks first.
	function closeButton(c) {
		const b = ui.button('', async () => {
			await ui.rpc('close_connections', { id: c.id });
			await update();
		}, 'ow-icon-button ow-ghost ow-sm');
		b.append(icon('x', 14, 2));
		b.setAttribute('aria-label', t('关闭连接 {target}', { target: c.destination || '' }));
		b.dataset.focusKey = 'close:' + c.id;
		return b;
	}
	// 全部关闭 sits in the toolbar, and on a phone in the head beside 实时跟随.
	const closeAllOf = (where) => {
		const b = ui.button(t('全部关闭'), () => {
			const open = entries.filter(live).length;
			return ui.confirm(t('关闭全部连接？'), t('正在进行的 {n} 条连接会断开，下载和通话会中断；应用通常会自己重连。', { n: open.toLocaleString('en-US') }), t('全部关闭'), async () => {
				await ui.rpc('close_connections', {});
				await update();
			});
		}, 'ow-sm ow-close-all');
		b.dataset.place = where;
		b.dataset.focusKey = 'close-all:' + where;
		return b;
	};
	const closeAll = closeAllOf('toolbar'), closeAllHead = closeAllOf('head');
	function draw() {
		// A row that had the focus has it again in the new table.
		const focusedRow = display.contains(document.activeElement) ? document.activeElement.closest('tr')?.dataset.id : '';
		const q = state.query.trim().toLocaleLowerCase();
		shown = entries.filter((v) => {
			if (logs)
				return (
					(!state.category ||
						(state.category === 'warn' ? ['warn', 'error'].includes(v.level) : v.level === state.category)) &&
					(!state.source || v.source === state.source) &&
					(!q || (v.message + ' ' + eventMessage(v) + ' ' + v.source + ' ' + (sources[v.source] || '')).toLocaleLowerCase().includes(q))
				);
			return (
				(!state.category || state.category === typeOf(v)) &&
				(!state.device || state.device === v.device) &&
				(!state.rule || ruleSetOf(v.rule) === state.rule) &&
				(!q || rowValues(v).join(' ').toLocaleLowerCase().includes(q))
			);
		});
		if (!logs && state.sort !== 'time') {
			const key = sortKey[state.sort];
			shown = shown.map((c) => [key(c), c]).sort((a, b) => b[0] - a[0]).map(([, c]) => c);
		}
		if (!logs) {
			sorter.value = state.sort;
			const open = entries.filter(live).length;
			for (const b of [closeAll, closeAllHead]) {
				b.disabled = !running || !open;
				b.title = running ? '' : t('连接后可以关闭连接');
			}
		}
		if (!logs) {
			// The filters' choices are rebuilt only when they change, so an open list stays open.
			const values = [...new Set(entries.map((c) => c.device).filter(Boolean))];
			if (state.device && !values.includes(state.device)) values.push(state.device);
			if (device.dataset.choices !== values.join(' ')) {
				device.dataset.choices = values.join(' ');
				device.replaceChildren(
					h('option', { value: '' }, t('全部设备')),
					...values.map((x) => h('option', { value: x }, deviceLabel(x))),
				);
			}
			device.value = state.device;
			const sets = [...new Set(entries.map((c) => ruleSetOf(c.rule)).filter(Boolean))].sort();
			if (state.rule && !sets.includes(state.rule)) sets.unshift(state.rule);
			if (ruleFilter.dataset.choices !== sets.join(' ')) {
				ruleFilter.dataset.choices = sets.join(' ');
				ruleFilter.replaceChildren(
					h('option', { value: '' }, t('全部规则集')),
					...sets.map((x) => h('option', { value: x }, setLabel(x))),
				);
			}
			ruleFilter.value = state.rule;
			// A device or rule set another page opened the records for shows as a filter a press clears.
			const filterChip = (text, label, reset) => {
				const clear = ui.button('', () => {
					reset();
					draw();
				}, 'ow-chip-x');
				clear.append(icon('x', 12, 2));
				clear.setAttribute('aria-label', label);
				return h('span', { class: 'ow-filter-chip' }, text, clear);
			};
			chip.replaceChildren(
				...(state.device ? [filterChip(t('设备：{device}', { device: deviceNames.get(state.device) || state.device }), t('清除设备筛选'), () => { state.device = ''; })] : []),
				...(state.rule ? [filterChip(t('规则集：{name}', { name: setLabel(state.rule) }), t('清除规则集筛选'), () => { state.rule = ''; })] : []),
				h('small', { class: 'ow-num' }, tc('connections', '{n} 条', { n: shown.length })),
			);
			chip.hidden = !state.device && !state.rule;
		}
		const filtered = state.category || state.source || q || (!logs && (state.device || state.rule));
		if (!shown.length)
			display.replaceChildren(entries.length || filtered
				? emptyState({ icon: 'search', title: t('没有匹配的记录'), text: logs ? t('换个级别、来源或关键词再试') : t('换个类型、设备或关键词再试'), action: ui.button(t('清除筛选'), clearFilters, 'ow-primary'), flat: true })
				: emptyState({ icon: 'fileX', title: logs ? t('暂无日志') : t('暂无连接记录'), text: logs ? t('服务、内核和后台任务的记录会显示在这里') : t('设备的每条连接会显示在这里'), flat: true }));
		else if (logs)
			display.replaceChildren(
				...shown.slice(0, state.limit).map((v) => {
					const row = h('details', { class: 'ow-log', 'data-level': v.level });
					const message = eventMessage(v);
					row.append(
						h(
							'summary',
							{},
							h('time', {}, stamp(v.time)),
							badge(levels[v.level] || v.level, levelKinds[v.level] || 'neutral'),
							h('span', { class: 'ow-log-message' }, message, v.count > 1 ? [' ', tag('×' + v.count)] : null),
							h('small', { class: 'ow-log-source' }, sources[v.source] || v.source),
						),
						h(
							'div',
							{ class: 'ow-log-more' },
							h('small', {}, (sources[v.source] || v.source) + ' · ' + datetime(v.time) + ' · ' + v.message),
							// A detail the sentence above quotes as it is, such as the core's words, shows once.
							...(v.detail && !message.includes(v.detail) ? [h('code', { class: 'ow-log-detail' }, v.detail)] : []),
						),
					);
					return row;
				}),
			);
		else
			display.replaceChildren(
				h(
					'table',
					{ class: 'ow-table ow-connections' },
					h('thead', {}, h('tr', {}, columns.map((x, j) => {
						const by = sortOf[j];
						if (!by) return h('th', { scope: 'col', 'data-column': optional[j] || null }, x);
						const sorted = state.sort === by;
						const b = ui.button('', () => {
							state.sort = sorted ? 'time' : by;
							draw();
						}, 'ow-sort-head');
						b.append(...[x, sorted && icon('down', 12, 2)].filter(Boolean));
						b.dataset.focusKey = 'sort:' + by;
						return h('th', { scope: 'col', 'data-column': optional[j], 'aria-sort': sorted ? 'descending' : null }, b);
					}), h('th', { scope: 'col', class: 'ow-close-col' }, h('span', { class: 'ow-sr' }, t('关闭'))))),
					h(
						'tbody',
						{},
						shown.slice(0, state.limit).map((c) => {
							const v = rowValues(c),
								name = deviceNames.get(c.device);
							const cells = [
								h('span', { class: 'ow-mono' }, v[0]),
								name ? h('span', { class: 'ow-two' }, h('strong', {}, name), h('small', { class: 'ow-mono' }, c.device)) : h('span', { class: 'ow-mono' }, v[1]),
								h('span', { class: 'ow-target' }, h('span', { class: 'ow-mono' }, v[2]), c.network ? tag(c.network.toUpperCase()) : null),
								v[3] !== '—' ? h('strong', {}, v[3]) : v[3],
								exitCell(c, v[4]),
								v[5],
								h('span', { class: 'ow-num' }, v[6]),
								h('span', { class: 'ow-num' }, v[7]),
								h('span', { class: 'ow-num' }, v[8]),
								h('span', { class: 'ow-latency' }, h('i', { class: 'ow-dot ' + resultDot(c) }), c.outbound === '@reject' && c.result !== 'failed' ? t('已拦截') : v[9]),
							];
							const row = h('tr', { tabindex: '0', 'aria-selected': String(selected === c.id), 'data-id': c.id || null },
								cells.map((cell, j) => h('td', { 'data-label': columns[j], 'data-result': j === 9 ? c.result : null, 'data-column': optional[j] || null }, cell)),
								h('td', { class: 'ow-close-col' }, running && live(c) ? closeButton(c) : null));
							const open = () => detail(c, row);
							row.addEventListener('click', (e) => !e.target.closest('button,a') && open());
							row.addEventListener('keydown', (e) => {
								if (e.key === 'Enter' || e.key === ' ') {
									e.preventDefault();
									open();
								}
							});
							return row;
						}),
					),
				),
			);
		footer.replaceChildren(
			shown.length > state.limit
				? ui.button(
						t('加载更早记录'),
						() => {
							state.limit += 40;
							draw();
						},
						'ow-ghost ow-sm',
					)
				: h('span'),
			h('small', { class: 'ow-num' }, t('{n} 条记录', { n: entries.length.toLocaleString('en-US') })),
		);
		if (focusedRow) display.querySelector('tr[data-id="' + CSS.escape(focusedRow) + '"]')?.focus({ preventScroll: true });
	}
	function clearFilters() {
		state.category = state.source = state.query = state.rule = state.device = '';
		search.value = '';
		for (const b of category.children) b.setAttribute('aria-pressed', String(b === category.firstElementChild));
		source.value = '';
		draw();
	}
	// A connection's details, beside the list, with a rule for its target in one step.
	const drawer = h('aside', { class: 'ow-drawer', role: 'dialog', 'aria-label': t('连接详情'), hidden: true, tabindex: '-1' });
	function closeDetail() {
		drawer.hidden = true;
		const opener = selected && display.querySelector('tr[data-id="' + CSS.escape(selected) + '"]');
		selected = '';
		for (const r of display.querySelectorAll('tr[aria-selected="true"]')) r.setAttribute('aria-selected', 'false');
		opener?.focus({ preventScroll: true });
	}
	// The groups a rule from a connection can go to, read once the first details open.
	let groupTargets = null;
	drawer.addEventListener('keydown', (e) => {
		if (e.key === 'Escape') closeDetail();
	});
	let opening = 0;
	async function detail(c, row) {
		const asked = ++opening;
		selected = c.id;
		for (const r of display.querySelectorAll('tr')) r.setAttribute('aria-selected', String(r === row));
		const [hostPart, port] = splitTarget(c.destination || '');
		const ip = /^[\d.]+$/.test(hostPart) || hostPart.includes(':');
		const name = deviceNames.get(c.device);
		const close = ui.button('', closeDetail, 'ow-close');
		close.append(icon('x', 16, 2));
		close.setAttribute('aria-label', t('关闭'));
		const kind = c.result === 'failed' ? [t('失败'), 'error'] : c.outbound === '@reject' ? [t('已拦截'), 'neutral'] : c.result === 'traffic_observed' ? [t('已建立'), 'success'] : [outcome(c.result), 'info'];
		const fact = (label, ...value) => h('div', { class: 'ow-kv' }, h('span', { class: 'ow-muted' }, label), h('span', { class: 'ow-kv-value' }, ...value.filter(Boolean)));
		// The rule: what it matches, where it sends, and for whom.
		let match = ip ? 'ip' : 'domain', to = '@direct';
		const matches = [[ip ? 'ip' : 'domain', ip ? t('目标 IP {host}', { host: hostPart }) : t('域名 {host}', { host: hostPart })], ...(port ? [['port', t('目标端口 {port}', { port })]] : [])];
		const matchPick = segment(ui, t('匹配'), matches, match, (v) => {
			match = v;
		}, { full: true });
		groupTargets ||= ruleTargets(ui).catch((e) => {
			groupTargets = null;
			throw e;
		});
		const groups = (await groupTargets).filter(([id]) => id !== '@direct' && id !== '@reject');
		// Opened again meanwhile, the later details win.
		if (asked !== opening || ui.signal.aborted) return;
		const groupPick = select(t('代理策略组'), groups, groups[0]?.[0] || '');
		const groupField = h('div', { class: 'ow-field', hidden: true }, h('span', {}, t('策略组')), groupPick);
		const targets = [['@direct', t('直连')], ['proxy', t('代理')], ['@reject', t('拦截')]];
		const toPick = segment(ui, t('去向'), groups.length ? targets : targets.filter(([id]) => id !== 'proxy'), to, (v) => {
			to = v;
			groupField.hidden = v !== 'proxy';
		}, { full: true });
		const onlyDevice = h('input', { type: 'checkbox' });
		const line = ui.feedback();
		const ruleOf = () => {
			const rule = {
				match: match === 'port' ? { port: [Number(port)] } : match === 'ip' ? { ip_cidr: [hostPart + (hostPart.includes(':') ? '/128' : '/32')] } : { domain: [hostPart] },
				target: to === 'proxy' ? groupPick.value : to,
			};
			if (onlyDevice.checked && c.device) rule.match.source_ip_cidr = [c.device + (c.device.includes(':') ? '/128' : '/32')];
			return rule;
		};
		const preview = h('code', {});
		const drawPreview = () => {
			const rule = ruleOf();
			const [key, value] = Object.entries(rule.match)[0];
			preview.textContent = { domain: 'DOMAIN', ip_cidr: 'IP-CIDR', port: 'DST-PORT' }[key] + ' ' + value[0] + (rule.match.source_ip_cidr ? ' · SRC-IP ' + rule.match.source_ip_cidr[0] : '') + ' → ' + (to === 'proxy' ? groupPick.selectedOptions[0]?.textContent || '' : ui.name(to));
		};
		for (const el of [matchPick, toPick]) el.addEventListener('click', () => setTimeout(drawPreview));
		groupPick.addEventListener('change', drawPreview);
		onlyDevice.addEventListener('change', drawPreview);
		const add = ui.button(t('添加规则'), async () => {
			const rule = { id: 'rule-' + Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join(''), ...ruleOf(), enabled: true };
			const { saved } = await ui.rpc('status');
			const current = (await ui.rpc('custom_rules')).items || [];
			await ui.run('save_rules', { args: [rule, ...current], revision: saved.revision });
			ui.status.intent.revision = (await ui.rpc('status')).saved.revision;
			say(line, tn('已加在方案的第 1 条 {view}', { view: ui.button(t('查看规则'), () => ui.go('rules'), 'ow-link') }), { tone: 'done', control: add });
		}, 'ow-primary');
		attach(add, line);
		const silent = c.result === 'failed' && c.outbound?.startsWith('node:');
		drawer.replaceChildren(
			h('div', { class: 'ow-drawer-head' }, h('div', {}, h('small', {}, t('连接详情')), h('h2', { class: 'ow-mono' }, c.destination || '—')), close),
			h('div', { class: 'ow-actions' }, badge(...kind), c.network ? tag(c.network.toUpperCase()) : null,
				h('small', { class: 'ow-num' }, [clock(c.created_at), c.result === 'failed' ? t('连接失败') : c.closed_at ? t('已关闭') : ''].filter(Boolean).join(' · '))),
			h('div', { class: 'ow-kv-list ow-facts-list' },
				fact(tc('column', '设备'), name || c.device || '—', name ? h('small', { class: 'ow-mono' }, c.device) : null),
				fact(t('命中规则'), ruleLabel(c.rule), c.rule?.startsWith('Match') ? h('small', {}, t('没有规则匹配')) : null),
				fact(t('策略组'), groupOf(c)),
				fact(t('出口'), exitCell(c, c.outbound === '@reject' ? '—' : ui.name(c.outbound)), silent ? h('small', { class: 'ow-bad-text' }, t('未响应')) : null),
				fact(t('流量'), h('span', { class: 'ow-num' }, c.outbound === '@reject' ? '—' : '↓ ' + bytes(c.download || 0) + ' · ↑ ' + bytes(c.upload || 0))),
			),
			h('section', { class: 'ow-drawer-rule' },
				h('h3', {}, t('为这个目标添加规则')),
				h('div', { class: 'ow-field' }, h('span', {}, t('匹配')), matchPick),
				h('div', { class: 'ow-field' }, h('span', {}, t('去向')), toPick),
				groupField,
				c.device ? h('label', { class: 'ow-check' }, onlyDevice, t('只对{device}生效', { device: name || c.device })) : null,
				h('div', { class: 'ow-rule-preview' }, h('small', {}, t('规则预览')), preview),
				add,
				line,
				h('p', { class: 'ow-hint' }, t('加在正在用的方案最前面，立即生效；之后在规则页调整顺序或删除')),
			),
		);
		drawPreview();
		drawer.hidden = false;
		drawer.focus({ preventScroll: true });
	}
	// The router keeps 512 records and gives them in one read: pages of a list that moves between
	// reads would repeat or skip rows at their edges.
	async function readRows(current = () => true) {
		const data = await ui.rpc(ui.page, { offset: 0, limit: 512 });
		return ui.signal.aborted || !current() ? [] : data.items || [];
	}
	const timeOf = (v) => v.time ?? v.created_at ?? 0;
	async function update() {
		const id = ++requestId;
		const rows = await readRows(() => id === requestId);
		if (ui.signal.aborted || id !== requestId) return;
		// Paused, what arrived is only counted.
		if (!state.follow && entries.length) {
			const newest = Math.max(...entries.map(timeOf));
			unseen = rows.filter((v) => timeOf(v) > newest).length;
			showLatest();
			return;
		}
		if (JSON.stringify(rows) !== JSON.stringify(entries)) {
			entries = rows;
			draw();
		}
	}
	// The page holds every record the router keeps, so the search filters them where they are, once
	// the typing pauses.
	let typing;
	search.addEventListener('input', () => {
		state.query = search.value;
		state.limit = 40;
		clearTimeout(typing);
		typing = setTimeout(draw, 150);
	});
	ui.signal.addEventListener('abort', () => clearTimeout(typing), { once: true });
	// What the toolbar's search and actions report sits under the toolbar.
	const line = ui.feedback();
	const text = () => JSON.stringify(shown, null, 2);
	const clearAll = () => ui.confirm(
		logs ? t('清空日志？') : t('清空连接记录？'),
		logs ? t('服务、内核和后台任务的日志全部清空，无法找回；已经导出的诊断文件不受影响。')
			: t('清空活动里的 {n} 条连接记录，规则集的命中次数同时归零，无法找回。', { n: entries.length.toLocaleString('en-US') }),
		t('清空'),
		async () => {
			await ui.rpc('clear', { page: ui.page });
			entries = [];
			draw();
			await update();
		},
	);
	const more = ui.menu(logs ? t('日志的操作') : t('连接记录的操作'), [
		[t('复制'), async () => {
			if (navigator.clipboard?.writeText) {
				await navigator.clipboard.writeText(text());
				return;
			}
			const area = h('textarea', { 'aria-label': t('复制筛选结果'), readonly: true }, text());
			ui.dialog(t('复制筛选结果'), area);
			area.select();
		}],
		[t('导出筛选结果'), () => download('openweir-' + ui.page + '.json', text())],
		'-',
		[logs ? t('清空日志…') : t('清空连接记录…'), clearAll, { danger: true }],
	]);
	const filters = h('div', { class: 'ow-records-filters' }, category, logs ? source : [device, sorter, ruleFilter], h('label', { class: 'ow-search' }, icon('search', 14), search));
	const toolbar = h('div', { class: 'ow-toolbar ow-records-toolbar' }, filters, h('span', { class: 'ow-spacer' }), logs ? null : closeAll, more);
	attach(toolbar, line);
	const tools = h('div', { class: 'ow-actions ow-records-tools' }, logs ? h('span', { class: 'ow-follow' }, paused, follow) : [closeAllHead, h('span', { class: 'ow-follow' }, follow, h('span', {}, t('实时跟随')), paused)]);
	const header = h('div', { class: 'ow-page-head ow-records-header' },
		h('div', { class: 'ow-page-title' }, h('h1', {}, t('活动')), tabs),
		tools);
	// 实时跟随 and 暂停 report on the line under the header.
	const headerLine = ui.feedback(header);
	const chip = h('div', { class: 'ow-records-chip', hidden: true });
	setFollow(state.follow, false);
	draw();
	await update();
	ui.poll(async () => {
		if (!display.querySelector('details[open]') || !state.follow) await update();
	});
	return h('div', { class: 'ow-records-page' + (logs ? '' : ' ow-connections-page'), 'data-page': ui.page }, header, headerLine, toolbar, line,
		h('div', { class: 'ow-records-body' }, h('section', { class: 'ow-records' }, chip, scroller, footer, latest), drawer));
}
// A destination's host and port: host:port, or [v6]:port.
function splitTarget(target) {
	const v6 = /^\[(.+)\]:(\d+)$/.exec(target);
	if (v6) return [v6[1], v6[2]];
	const i = target.lastIndexOf(':');
	return i > 0 && /^\d+$/.test(target.slice(i + 1)) ? [target.slice(0, i), target.slice(i + 1)] : [target, ''];
}
