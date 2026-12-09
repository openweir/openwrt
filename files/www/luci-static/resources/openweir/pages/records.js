import { h, select, segment, clock, bytes, download, resultName, eventMessage, datetime, attach, setLabel, setRefs, icon, badge, tag, emptyState, say, regionBadge } from '../dom.js';
import { regionOf } from '../regions.js';
import { ruleTargets } from './rules.js';

const levels = { info: '信息', warn: '警告', error: '错误' };
const levelKinds = { info: 'neutral', warn: 'warning', error: 'error' };
const sources = {
	service: '服务',
	core: '代理内核',
	task: '后台任务',
	subscription: '订阅',
	dns: 'DNS',
	firewall: '防火墙',
	kernel: '内核',
};
const outcome = (v) => (v === 'traffic_observed' ? '已建立' : resultName[v] || v || '—');
// The router's QUIC rules, as the core reports them (router config.go): QUIC the proxy would carry
// is refused so that browsers fall back to TCP. Mainland names the proxy must carry count as foreign.
// With the overseas bypass the proxy carries the mainland alone, so QUIC to it is refused instead.
const routerRules = {
	'AND,((NETWORK,UDP),(DST-PORT,443),(RULE-SET,openweir-cn-proxied))': '拦截 QUIC · 需代理的大陆域名',
	'AND,((NETWORK,UDP),(DST-PORT,443),(NOT,((RULE-SET,openweir-dns-cn))),(NOT,((RULE-SET,openweir-ip-cn,no-resolve))))':
		'拦截境外 QUIC',
	'AND,((NETWORK,UDP),(DST-PORT,443),(NOT,((RULE-SET,openweir-cn-proxied))),(OR,((RULE-SET,openweir-dns-cn),(RULE-SET,openweir-ip-cn,no-resolve))))':
		'拦截大陆 QUIC · 绕过海外',
};
// A connection's result: a dot by how it went.
const resultDot = (c) => (c.result === 'failed' ? 'bad' : c.outbound === '@reject' ? '' : c.result === 'traffic_observed' ? 'good' : '');
// The time of a log entry: month, day and time.
const stamp = (t) => datetime(t).slice(5);
// How long a connection lasted, or has lasted so far, in its largest unit.
function lasted(c) {
	if (!c.created_at || c.outbound === '@reject') return '—';
	const s = Math.max(0, Math.round(((c.closed_at || Date.now()) - c.created_at) / 1000));
	return s < 60 ? s + ' 秒' : s < 3600 ? Math.floor(s / 60) + ' 分' : Math.floor(s / 3600) + ' 小时';
}
// What a connection carried, by the direction that carried more.
const carried = (c) => (!c.upload && !c.download ? '—' : (c.download || 0) >= (c.upload || 0) ? '↓ ' + bytes(c.download) : '↑ ' + bytes(c.upload));
// Mihomo's rule types, as the page names them.
const mihomoRules = {
	Domain: '域名', DomainSuffix: '域名后缀', DomainKeyword: '域名关键词', DomainRegex: '域名正则', DomainWildcard: '域名通配',
	GeoSite: '域名分类', GeoIP: 'IP 归属地', SrcGeoIP: '来源 IP 归属地', IPASN: 'IP 归属网络', SrcIPASN: '来源 IP 归属网络',
	IPCIDR: '目标 IP 网段', IPCIDR6: '目标 IP 网段', SrcIPCIDR: '来源 IP 网段', IPSuffix: '目标 IP 后缀', SrcIPSuffix: '来源 IP 后缀',
	DstPort: '目标端口', SrcPort: '来源端口', InPort: '入站端口', InType: '入站类型', InUser: '入站用户', InName: '入站名称',
	Network: '网络', ProcessName: '进程', ProcessPath: '进程路径', Uid: '用户', DSCP: 'DSCP',
	AND: '同时满足', OR: '满足任一', NOT: '不满足', SubRules: '子规则',
};
// The custom rules' fields a mihomo rule type comes from.
const customFields = { Domain: 'domain', DomainSuffix: 'domain_suffix', DomainKeyword: 'domain_keyword', IPCIDR: 'ip_cidr', IPCIDR6: 'ip_cidr', SrcIPCIDR: 'source_ip_cidr', DstPort: 'port' };
export async function records(ui) {
	const logs = ui.page === 'logs',
		title = logs ? '日志' : '连接记录';
	// 连接 and 日志 are the two tabs of 活动.
	const tabs = h('nav', { class: 'ow-segment', 'aria-label': '活动' },
		h('a', { href: '#connections', 'aria-current': logs ? null : 'page' }, '连接'),
		h('a', { href: '#logs', 'aria-current': logs ? 'page' : null }, '日志'));
	const state = (ui.memory[ui.page] ||= {
		follow: true,
		category: '',
		source: '',
		query: ui.detail || '',
		limit: 40,
		device: '',
		rule: '',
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
	const custom = ui.status.intent.policy?.rules || [];
	const ruleLabel = (rule) => {
		if (!rule) return '—';
		if (Object.hasOwn(routerRules, rule)) return routerRules[rule];
		const set = ruleSetOf(rule);
		if (set) return '规则集 ' + setLabel(set);
		const [type, ...rest] = rule.split(','),
			payload = rest.join(',');
		if (type === 'Match') return '兜底';
		const field = customFields[type];
		const at = field ? custom.findIndex((r) => [r.match?.[field]].flat().includes(payload)) : -1;
		if (at >= 0) return '自定义规则 #' + (at + 1);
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
		'aria-label': '搜索' + title,
		placeholder: logs ? '搜索消息、来源或任务 ID' : '搜索目标、设备、策略组或节点',
		value: state.query,
	});
	const categories = logs
		? [
				['', '全部'],
				['warn', '警告及以上'],
				['error', '仅错误'],
			]
		: [
				['', '全部'],
				['proxy', '代理'],
				['direct', '直连'],
				['reject', '拦截'],
				['failed', '失败'],
			];
	const category = segment(ui, logs ? '日志级别' : '连接类型', categories, state.category, (value) => {
		state.category = value;
		draw();
	}, { size: 'sm' });
	const source = select('日志来源', [['', '全部来源'], ...Object.entries(sources)], state.source, (v) => {
		state.source = v;
		draw();
	});
	source.classList.add('ow-sm');
	const device = h('select', { 'aria-label': '设备', class: 'ow-sm' });
	device.addEventListener('change', () => {
		state.device = device.value;
		draw();
	});
	const ruleFilter = h('select', { 'aria-label': '命中规则集', class: 'ow-sm' });
	ruleFilter.addEventListener('change', () => {
		state.rule = ruleFilter.value;
		draw();
	});
	let requestId = 0;
	// 实时跟随: on, the list keeps to the newest records. Looking back down the list turns it off;
	// what arrives meanwhile is counted, and 回到最新 goes back and follows again.
	const follow = ui.button('', () => setFollow(!state.follow, true), 'ow-switch');
	follow.setAttribute('role', 'switch');
	follow.setAttribute('aria-label', '实时跟随');
	const paused = h('small', { class: 'ow-follow-note' });
	const latest = ui.button('', () => {
		scroller.scrollTop = 0;
		setFollow(true, true);
	}, 'ow-latest');
	let unseen = 0;
	function setFollow(on, fetch) {
		state.follow = on;
		follow.setAttribute('aria-checked', String(on));
		paused.textContent = on ? '' : '已暂停';
		if (on) {
			unseen = 0;
			requestId++;
			if (fetch) update().catch((e) => ui.report(follow, e));
		}
		showLatest();
	}
	function showLatest() {
		latest.hidden = state.follow || !unseen;
		latest.textContent = '回到最新 · ' + unseen + ' 条新记录';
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
	const columns = ['时间', '设备', '目标', '策略组', '出口', '命中规则', '流量', '时长', '结果'];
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
		carried(c),
		lasted(c),
		outcome(c.result),
	];
	// A node's exit starts with its region code.
	const exitCell = (c, text) => {
		const where = c.outbound?.startsWith('node:') ? regionOf(text) : null;
		return where ? h('span', { class: 'ow-exit' }, regionBadge(where), h('span', {}, text)) : text;
	};
	const typeOf = (v) => (v.result === 'failed' ? 'failed' : v.outbound === '@direct' ? 'direct' : v.outbound === '@reject' ? 'reject' : 'proxy');
	let selected = '';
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
		if (!logs) {
			// The filters' choices are rebuilt only when they change, so an open list stays open.
			const values = [...new Set(entries.map((c) => c.device).filter(Boolean))];
			if (state.device && !values.includes(state.device)) values.push(state.device);
			if (device.dataset.choices !== values.join(' ')) {
				device.dataset.choices = values.join(' ');
				device.replaceChildren(
					h('option', { value: '' }, '全部设备'),
					...values.map((x) => h('option', { value: x }, deviceLabel(x))),
				);
			}
			device.value = state.device;
			const sets = [...new Set(entries.map((c) => ruleSetOf(c.rule)).filter(Boolean))].sort();
			if (state.rule && !sets.includes(state.rule)) sets.unshift(state.rule);
			if (ruleFilter.dataset.choices !== sets.join(' ')) {
				ruleFilter.dataset.choices = sets.join(' ');
				ruleFilter.replaceChildren(
					h('option', { value: '' }, '全部规则集'),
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
				...(state.device ? [filterChip('设备：' + (deviceNames.get(state.device) || state.device), '清除设备筛选', () => { state.device = ''; })] : []),
				...(state.rule ? [filterChip('规则集：' + setLabel(state.rule), '清除规则集筛选', () => { state.rule = ''; })] : []),
				h('small', { class: 'ow-num' }, shown.length + ' 条'),
			);
			chip.hidden = !state.device && !state.rule;
		}
		const filtered = state.category || state.source || q || (!logs && (state.device || state.rule));
		if (!shown.length)
			display.replaceChildren(entries.length || filtered
				? emptyState({ icon: 'search', title: '没有匹配的记录', text: logs ? '换个级别、来源或关键词再试' : '换个类型、设备或关键词再试', action: ui.button('清除筛选', clearFilters, 'ow-primary'), flat: true })
				: emptyState({ icon: 'fileX', title: '暂无' + title, text: logs ? '服务、内核和后台任务的记录会显示在这里' : '设备的每条连接会显示在这里', flat: true }));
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
					h('thead', {}, h('tr', {}, columns.map((x, j) => h('th', { scope: 'col', 'data-column': j === 6 ? 'traffic' : j === 7 ? 'time' : null }, x)))),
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
								h('span', { class: 'ow-latency' }, h('i', { class: 'ow-dot ' + resultDot(c) }), c.outbound === '@reject' && c.result !== 'failed' ? '已拦截' : v[8]),
							];
							const row = h('tr', { tabindex: '0', 'aria-selected': String(selected === c.id), 'data-id': c.id || null },
								cells.map((cell, j) => h('td', { 'data-label': columns[j], 'data-result': j === 8 ? c.result : null, 'data-column': j === 6 ? 'traffic' : j === 7 ? 'time' : null }, cell)));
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
						'加载更早记录',
						() => {
							state.limit += 40;
							draw();
						},
						'ow-ghost ow-sm',
					)
				: h('span'),
			h('small', { class: 'ow-num' }, entries.length.toLocaleString('en-US') + ' 条记录'),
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
	const drawer = h('aside', { class: 'ow-drawer', role: 'dialog', 'aria-label': '连接详情', hidden: true, tabindex: '-1' });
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
		close.setAttribute('aria-label', '关闭');
		const kind = c.result === 'failed' ? ['失败', 'error'] : c.outbound === '@reject' ? ['已拦截', 'neutral'] : c.result === 'traffic_observed' ? ['已建立', 'success'] : [outcome(c.result), 'info'];
		const fact = (label, ...value) => h('div', { class: 'ow-kv' }, h('span', { class: 'ow-muted' }, label), h('span', { class: 'ow-kv-value' }, ...value.filter(Boolean)));
		// The rule: what it matches, where it sends, and for whom.
		let match = ip ? 'ip' : 'domain', to = '@direct';
		const matches = [[ip ? 'ip' : 'domain', (ip ? '目标 IP ' : '域名 ') + hostPart], ...(port ? [['port', '目标端口 ' + port]] : [])];
		const matchPick = segment(ui, '匹配', matches, match, (v) => {
			match = v;
		}, { full: true });
		groupTargets ||= ruleTargets(ui, ui.status.intent?.source, catalog?.primary?.local).catch((e) => {
			groupTargets = null;
			throw e;
		});
		const groups = (await groupTargets).filter(([id]) => id !== '@direct' && id !== '@reject');
		// Opened again meanwhile, the later details win.
		if (asked !== opening || ui.signal.aborted) return;
		const groupPick = select('代理策略组', groups, groups[0]?.[0] || '');
		const groupField = h('div', { class: 'ow-field', hidden: true }, h('span', {}, '策略组'), groupPick);
		const targets = [['@direct', '直连'], ['proxy', '代理'], ['@reject', '拦截']];
		const toPick = segment(ui, '去向', groups.length ? targets : targets.filter(([id]) => id !== 'proxy'), to, (v) => {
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
		const add = ui.button('添加规则', async () => {
			const rule = { id: 'rule-' + Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join(''), ...ruleOf(), enabled: true };
			const { saved } = await ui.rpc('status');
			const current = (await ui.rpc('custom_rules')).items || [];
			await ui.run('save_rules', { args: [rule, ...current], revision: saved.revision });
			ui.status.intent.revision = (await ui.rpc('status')).saved.revision;
			say(line, ['已加在自定义规则第 1 条 ', ui.button('查看规则', () => ui.go('rules'), 'ow-link')], { tone: 'done', control: add });
		}, 'ow-primary');
		attach(add, line);
		const silent = c.result === 'failed' && c.outbound?.startsWith('node:');
		drawer.replaceChildren(
			h('div', { class: 'ow-drawer-head' }, h('div', {}, h('small', {}, '连接详情'), h('h2', { class: 'ow-mono' }, c.destination || '—')), close),
			h('div', { class: 'ow-actions' }, badge(...kind), c.network ? tag(c.network.toUpperCase()) : null,
				h('small', { class: 'ow-num' }, [clock(c.created_at), c.result === 'failed' ? '连接失败' : c.closed_at ? '已关闭' : ''].filter(Boolean).join(' · '))),
			h('div', { class: 'ow-kv-list ow-facts-list' },
				fact('设备', name || c.device || '—', name ? h('small', { class: 'ow-mono' }, c.device) : null),
				fact('命中规则', ruleLabel(c.rule), c.rule?.startsWith('Match') ? h('small', {}, '没有规则匹配') : null),
				fact('策略组', groupOf(c)),
				fact('出口', exitCell(c, c.outbound === '@reject' ? '—' : ui.name(c.outbound)), silent ? h('small', { class: 'ow-bad-text' }, '未响应') : null),
				fact('流量', h('span', { class: 'ow-num' }, c.outbound === '@reject' ? '—' : '↓ ' + bytes(c.download || 0) + ' · ↑ ' + bytes(c.upload || 0))),
			),
			h('section', { class: 'ow-drawer-rule' },
				h('h3', {}, '为这个目标添加规则'),
				h('div', { class: 'ow-field' }, h('span', {}, '匹配'), matchPick),
				h('div', { class: 'ow-field' }, h('span', {}, '去向'), toPick),
				groupField,
				c.device ? h('label', { class: 'ow-check' }, onlyDevice, '只对' + (name || c.device) + '生效') : null,
				h('div', { class: 'ow-rule-preview' }, h('small', {}, '规则预览'), preview),
				add,
				line,
				h('p', { class: 'ow-hint' }, '加在自定义规则最前面，立即生效；之后在规则页调整顺序或删除'),
			),
		);
		drawPreview();
		drawer.hidden = false;
		drawer.focus({ preventScroll: true });
	}
	// The newest 100 first; when there are more, the rest of the 512 the router keeps come together.
	async function readRows(current = () => true) {
		const read = (offset) => ui.rpc(ui.page, { offset, limit: Math.min(100, 512 - offset) }).then((data) => data.items || []);
		const first = await read(0);
		if (ui.signal.aborted || !current()) return [];
		if (first.length < 100) return first;
		const rest = await Promise.all([100, 200, 300, 400, 500].map(read));
		if (ui.signal.aborted || !current()) return [];
		const rows = [...first];
		for (const items of rest) {
			rows.push(...items);
			if (items.length < 100) break;
		}
		return rows;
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
		logs ? '清空日志？' : '清空连接记录？',
		logs ? '服务、内核和后台任务的日志全部清空，无法找回；已经导出的诊断文件不受影响。'
			: '清空活动里的 ' + entries.length.toLocaleString('en-US') + ' 条连接记录，规则集的命中次数同时归零，无法找回。',
		'清空',
		async () => {
			await ui.rpc('clear', { page: ui.page });
			entries = [];
			draw();
			await update();
		},
	);
	const more = ui.menu(title + '的操作', [
		['复制', async () => {
			if (navigator.clipboard?.writeText) {
				await navigator.clipboard.writeText(text());
				return;
			}
			const area = h('textarea', { 'aria-label': '复制筛选结果', readonly: true }, text());
			ui.dialog('复制筛选结果', area);
			area.select();
		}],
		['导出筛选结果', () => download('openweir-' + ui.page + '.json', text())],
		'-',
		[logs ? '清空日志…' : '清空连接记录…', clearAll, { danger: true }],
	]);
	const filters = h('div', { class: 'ow-records-filters' }, category, logs ? source : [device, ruleFilter], h('label', { class: 'ow-search' }, icon('search', 14), search));
	const toolbar = h('div', { class: 'ow-toolbar ow-records-toolbar' }, filters, h('span', { class: 'ow-spacer' }), more);
	attach(toolbar, line);
	const tools = h('div', { class: 'ow-actions ow-records-tools' }, h('span', { class: 'ow-follow' }, follow, h('span', {}, '实时跟随'), paused));
	const header = h('div', { class: 'ow-page-head ow-records-header' },
		h('div', { class: 'ow-page-title' }, h('h1', {}, '活动'), tabs),
		tools);
	// 实时跟随 and 导出诊断 report on the line under the header.
	const headerLine = ui.feedback(header);
	if (logs) {
		const exporter = ui.button('导出诊断', async () => {
			const [status, kernel, env, events] = await Promise.all([
				ui.rpc('status'),
				ui.rpc('kernel_read', { action: 'status' }),
				ui.rpc('environment'),
				entries,
			]);
			const report = {
				schema_version: 1,
				exported_at: new Date().toISOString(),
				phase: status.phase,
				mode: status.saved.mode,
				fail_open: status.fail_open,
				core: {
					target: kernel.target,
					active: kernel.active,
					selected: kernel.selected,
					trust_ready: kernel.trust_ready,
				},
				environment: env,
				// Codes, counts and settings only: no names, links, servers or notice details.
				sources: ui.sources.map((s) => {
					const t = s.template;
					return {
						kind: s.kind,
						ready: s.ready,
						format: s.format || null,
						node_count: s.node_count,
						rule_count: s.rule_count,
						// The 分流规则 setting (unset: the subscription's own rules, or the built-in
						// template when they are missing or too lossy) and what the current profile
						// routes by: its own rules, the template, or the router's local default.
						routing: s.rules || 'auto',
						routing_in_effect: !s.ready ? null : s.local ? 'local' : t ? 'template' : 'subscription',
						local: !!s.local,
						local_fallback: !!s.local_fallback,
						template: t
							? { version: t.version, reason: t.reason, cached: !!t.cached, dropped: t.dropped || 0, total: t.total || 0 }
							: null,
						last_failure: s.last_failure || null,
						notices: [...new Set((s.notices || []).map((n) => n.code))],
					};
				}),
				events: events.map(({ time, source, level, message, detail }) => ({ time, source, level, message, detail })),
			};
			download('openweir-diagnostics.json', JSON.stringify(report, null, 2));
		});
		exporter.prepend(icon('download', 16));
		tools.append(exporter);
	}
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
