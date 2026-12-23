// Deterministic rpcd replies for exercising presentation states without a router.
// state names a real router's state the pages must also draw: an account whose plan says nothing of its
// traffic, quota or dates (noplan), an unlimited plan, usage without a quota (usageonly), only a link
// subscription (external), only a file (noaccount), or the proxy off (stopped).
export function fixture(empty = false, preparing = false, state = '') {
	const id = (n) => 'node:' + String(n).padStart(32, '0');
	const nodes = ['香港 01', '日本 02', '美国 03', '新加坡 01'].map((name, i) => ({
		name,
		id: id(i + 1),
		protocol: ['snell', 'vless', 'trojan', 'hysteria2'][i],
		tcp_probe: i !== 3,
	}));
	// A node's settings as the router keeps them; a subscription's node keeps a change until 还原, and
	// nodes added by hand make a source of their own.
	const secrets = { snell: { psk: 'fixture' }, vless: { uuid: '00000000-0000-4000-8000-000000000000' }, trojan: { password: 'fixture' }, hysteria2: { password: 'fixture' } };
	const documentOf = (n) => ({ name: n.name, type: n.protocol, server: 'node' + n.id.slice(-2) + '.example.com', port: 443, ...secrets[n.protocol] });
	const edits = new Map();
	const manual = [];
	let manualSerial = 0;
	const groups = [
		{ id: 'group:watch', name: '流媒体', kind: 'selector', members: nodes.map((n) => n.id) },
		{ id: 'group:domestic', name: 'Domestic', kind: 'selector', members: ['@direct', nodes[0].id] },
	];
	const sources = ['标准套餐', '外部订阅', '家庭套餐', '备用订阅'].map((name, i) => ({
		source: 'p' + i,
		name: i === 0 ? '示例服务商 · ' + name : name,
		kind: i === 0 ? 'platform' : 'external',
		format: i === 0 ? 'openweir' : 'clash',
		ready: true,
		epoch: 1,
		generation: 1,
		node_count: 4,
		group_count: 2,
		rule_count: 1,
		...(i === 0 ? { origin: 'https://platform.invalid', account: 'lin@example.com', updated_at: new Date(Date.now() - 120000).toISOString(), notices: [{code:'platform_routing_warnings', at:'1'}],
			plan: { id: 1, planName: name, status: 'active', usable: true, total: 200 * 2 ** 30, upload: 5 * 2 ** 30, download: 37 * 2 ** 30, expireAt: '2030-12-19',
				autoRenew: false, onlineDevices: 2, deviceLimit: 3, resetMode: 'purchase_day', nextResetAt: '2026-12-28' } } : {}),
		// A link's host, without its credential.
		...(i > 0 ? { host: 'fixture.invalid' } : {}),
		// An automatic refresh got a version the router cannot use; the last update dropped the edit
		// of a node it no longer has.
		...(i === 1 ? { pending_update: {code:'update_blocked', notices:['routing_disappeared']}, dropped_edits: 1 } : {}),
		...(i === 2 ? {
			notices: [{code:'mihomo_unsupported_rule_set',at:'Media',resource:'SRS'}],
			// An automatic refresh downloaded an update that waits for confirmation.
			pending_update: {code:'confirmation_required', notices:['rejection_removed']},
		} : {}),
	}));
	Object.assign(sources[3], {
		last_failure: 'subscription_tls_not_yet_valid',
		last_tls: {
			reason: 'not_yet_valid', checked_at: '1970-01-02T00:00:00Z',
			not_before: '2026-01-01T00:00:00Z', not_after: '2027-01-01T00:00:00Z',
		},
	});
	// A configuration file imported by hand: no link and no request UA, so the store reports no
	// agent, and only importing it again updates it.
	sources.push({
		source: 'p4', name: '离线配置', kind: 'file', format: 'clash', ready: true, local: false,
		epoch: 1, generation: 1, node_count: 4, group_count: 2, rule_count: 1,
	});
	if (empty) sources.length = 0;
	if (state === 'noplan') {
		sources[0].plan = { id: 1, planName: null, status: 'active', usable: true, upload: 0, download: 0, expireAt: null, nextResetAt: null, resetMode: null, onlineDevices: null, deviceLimit: null, autoRenew: null };
		delete sources[0].account;
	}
	if (state === 'unlimited') sources[0].plan = { ...sources[0].plan, total: null, expireAt: null };
	if (state === 'usageonly') sources[0].usage = { upload: 1e9, download: 2e10 };
	if (state === 'external' || state === 'noaccount') sources.splice(0, 1);
	// The routing template the router bundles, cut short, as a plan holds it (router references.go
	// templatePlan): Proxy, Auto and the regions, groups for services, and the rules that use them.
	const template = { version: 1797516670, generated: '2026-12-15T02:00:00Z' };
	const services = ['AdBlock', 'OpenAI', 'YouTube', 'Netflix', 'Telegram', 'GitHub'];
	const templateGroups = [
		{ id: 'local:Proxy', name: 'Proxy', kind: 'selector', all: true, others: ['local:Auto', 'region:*', '@direct'], members: [] },
		{ id: 'local:Domestic', name: 'Domestic', kind: 'selector', others: ['@direct', 'local:Proxy'], members: [] },
		{ id: 'local:Others', name: 'Others', kind: 'selector', others: ['local:Proxy', '@direct'], members: [] },
		...services.map((name) => ({ id: 'local:' + name, name, kind: 'selector', members: [],
			others: name === 'AdBlock' ? ['@reject', '@direct'] : ['local:Proxy', 'region:*', '@direct'] })),
		{ id: 'local:Auto', name: 'Auto', kind: 'urltest', all: true, members: [] },
	];
	const templateRules = [
		{ id: 't1', match: { clash: 'DST-PORT,22' }, target: '@direct' },
		...services.map((set, i) => ({ id: 't' + (i + 2), match: { clash: 'RULE-SET,' + set }, rule_set: set, target: 'local:' + set })),
		{ id: 't8', match: { clash: 'RULE-SET,@openweir-geoip-cn' }, rule_set: '@openweir-geoip-cn', target: 'local:Domestic' },
	];
	const templatePlan = () => ({ id: 'default', groups: structuredClone(templateGroups), rules: structuredClone(templateRules), final: 'local:Others', template: template.version, edited: true });
	// The subscription's own routing, and the copy of it the routing page shows (copyRouting).
	const ownRules = [
		{ match: { rule_set: 'Streaming' }, rule_set: 'Streaming', target: 'group:watch' },
		{ match: { rule_set: 'Domestic' }, rule_set: 'Domestic', target: 'group:domestic' },
		{ match: { clash: 'RULE-SET,@openweir-geosite-cn' }, rule_set: '@openweir-geosite-cn', target: '@direct' },
		{ match: { clash: 'RULE-SET,@openweir-geoip-cn' }, rule_set: '@openweir-geoip-cn', target: '@direct' },
	];
	const copied = { 'group:watch': 'local:watch', 'group:domestic': 'local:Domestic', '@direct': '@direct' };
	const subscriptionPlan = () => ({ id: 'subscription',
		groups: groups.map((g) => ({ id: copied[g.id], name: g.name, kind: g.kind, members: g.members.filter((m) => !m.startsWith('@')).map((node) => ({ source: saved.source, node })),
			...(g.members.some((m) => m.startsWith('@')) ? { others: g.members.filter((m) => m.startsWith('@')) } : {}) })),
		rules: ownRules.map((r, i) => ({ ...r, id: 's' + (i + 1), target: copied[r.target] })), final: 'local:watch' });
	// Custom rules as the plan keeps them: a match, a target, and an optional note or off switch.
	// The second matches one long name, which has to wrap in the rules page's narrow column. The
	// upgrade put them before a copy of the subscription's routing, as the plan 日常.
	const customRules = [
		{ id: 'rule-1', match: { domain_suffix: ['example.com', 'example.net'] }, target: '@direct', note: '工作网站' },
		{ id: 'rule-2', match: { domain: ['mediaassetsdeliverynetworkforstreamingvideosegments.edgecachenodesacrosstheasiapacificregion.originshieldtier.cdn.example.org'] }, target: 'local:watch' },
		{ id: 'rule-3', match: { ip_cidr: ['192.0.2.0/24'] }, target: '@reject', enabled: false },
	];
	const daily = () => { const copy = subscriptionPlan(); return { ...copy, id: 'daily', name: '日常', rules: [...customRules, ...copy.rules] }; };
	const saved = { revision: 5, mode: 'smart', enabled: !empty, source: empty ? '' : 'p0', policy: { layout: 2, defaults: 1, plan_id: empty ? 'default' : 'daily', ...(empty ? {} : { upgraded: true }) }, choices: {} };
	if (!empty) saved.policy.plans = [daily()];
	if (state === 'external') saved.source = 'p3';
	if (state === 'noaccount') saved.source = 'p4';
	if (state === 'stopped') saved.enabled = false;
	if (state === 'unchosen') Object.assign(saved, { source: '', enabled: false });
	const kernel = { target: 'arm64', selected: preparing ? '' : 'openweir-v0.1.3', trust_ready: false };
	if (preparing) kernel.bootstrap = {id:'initial', action:'kernel/bootstrap', stage:'running'};
	const installs = [];
	const probes = { connect: {}, tcp: {}, icmp: {} };
	const controls = { holdProbe: false, longRefresh: false, phase: null, loginPlans: 1, failRefresh: false,
		// Each device's traffic since the viewer's midnight, up and down; whether fw4 offloads in hardware.
		deviceTraffic: { '02:00:00:01:00:01': [0.3 * 2 ** 30, 6.5 * 2 ** 30], '02:00:00:01:00:02': [0, 0] },
		hardwareOffload: false,
		// The built-in provider list (assets providers.json); providersFail makes reading it fail.
		providers: [
			{ name: '示例服务商', url: 'https://platform.example', logo: '' },
			{ name: 'OpenWeir 演示', url: 'https://demo.example', logo: '' },
		],
		providersFail: false,
		// What status.repair offers, and which repairs ran.
		repair: null, repairs: [],
		// What status.exit reports: undefined follows the phase, null leaves it out.
		exit: undefined };
	let pendingProbe;
	const refreshTasks = new Set();
	const reads = [];
	// What each refresh was asked: the source, the file's text, the routing choice and confirmation.
	const refreshes = [];
	// Updates a refresh reviewed that still wait for a confirmation, by source.
	const reviews = new Map();
	let maxRefreshTasks = 0;
	const choices = {},
		tasks = new Map(),
		trace = [];
	let serial = 0,
		logs = [
			{ time: Date.now(), source: 'service', level: 'warn', message: 'conflict_services_stopped', detail: 'openclash, passwall2' },
			{ time: Date.now(), source: 'service', level: 'info', message: 'running' },
			{ time: Date.now(), source: 'kernel', level: 'warn', message: 'local_core_unavailable' },
			{ time: Date.now(), source: 'core', level: 'error', message: 'network_unreachable', count: 3 },
			// The core's own words, redacted (records.go coreDetail), and a refresh runJob logs as held.
			{ time: Date.now(), source: 'core', level: 'warn', message: 'core_diagnostic', detail: 'tcp keepalive not supported on <addr>' },
			{ time: Date.now(), source: 'task', level: 'info', message: 'subscription_write/refresh held 0123456789abcdef01234567 confirmation_required' },
		],
		connections = [
			{
				id: 'c',
				created_at: Date.now(),
				device: '192.168.1.23',
				destination: 'media.example:443',
				chain: [nodes[0].id, 'local:watch'],
				outbound: nodes[0].id,
				network: 'tcp',
				rule: 'DomainSuffix,media.example',
				result: 'traffic_observed',
				download: 412 * 2 ** 20,
				upload: 3.1 * 2 ** 20,
				down_rate: 2.1 * 2 ** 20,
				up_rate: 46 * 2 ** 10,
			},
			// The router's rules: a mainland name the proxy must carry, a mainland name, and QUIC
			// that would leave through the proxy, refused (router config.go).
			{
				id: 'c-play', created_at: Date.now(), device: '192.168.1.31', destination: 'play.googleapis.cn:443',
				chain: [nodes[1].id, 'local:watch'], outbound: nodes[1].id, network: 'tcp',
				rule: 'RuleSet,openweir-cn-proxied', result: 'traffic_observed', download: 86 * 2 ** 10, upload: 4 * 2 ** 10, down_rate: 12 * 2 ** 10,
			},
			{
				id: 'c-cn', created_at: Date.now(), device: '192.168.1.31', destination: 'www.baidu.com:443',
				chain: ['@direct'], outbound: '@direct', network: 'tcp', rule: 'RuleSet,openweir-dns-cn', result: 'traffic_observed',
				upload: 2 * 2 ** 20,
			},
			{
				id: 'c-quic', created_at: Date.now(), device: '192.168.1.23', destination: 'video.example:443',
				chain: ['@reject'], outbound: '@reject', network: 'udp', result: 'routed',
				rule: 'AND,((NETWORK,UDP),(DST-PORT,443),(NOT,((RULE-SET,openweir-dns-cn))),(NOT,((RULE-SET,openweir-ip-cn,no-resolve))))',
			},
		];
	// controls.log(entry) adds a newer log entry, as the router would.
	controls.log = (entry) => { logs = [entry, ...logs]; };
	// controls.grow(bytes) lets the first connection carry more, as the core reports it.
	controls.grow = (bytes) => { connections[0] = { ...connections[0], download: connections[0].download + bytes }; };
	// controls.rate(id, down) sets how fast a connection moves now, as the core's snapshots report it.
	controls.rate = (id, down) => { connections = connections.map((c) => (c.id === id ? { ...c, down_rate: down } : c)); };
	// controls.saveElsewhere() changes a setting as another browser would; the pages redraw for it,
	// while a node picked (a new revision alone) they follow in place.
	controls.saveElsewhere = () => {
		saved.policy = { ...saved.policy, elsewhere: (saved.policy.elsewhere || 0) + 1 };
		saved.revision++;
	};
	// controls.addNodes(n) gives the first subscription n more nodes in 香港, all in 流媒体: its own and
	// the plans' copies of it.
	controls.addNodes = (n) => {
		for (let i = 0; i < n; i++) {
			const node = { name: '香港 ' + String(i + 2).padStart(2, '0'), id: id(100 + i), protocol: 'trojan', tcp_probe: true };
			nodes.push(node);
			groups[0].members.push(node.id);
			for (const plan of saved.policy.plans || [])
				plan.groups.find((g) => g.id === 'local:watch')?.members.push({ source: sources[0].source, node: node.id });
		}
		sources[0].node_count = nodes.length;
		sources[0].generation++;
	};
	let prefs = {
		method: 'tproxy',
		latency: { method: 'connect', interval: 600, timeout: 3, tolerance: 50, url: 'http://www.gstatic.com/generate_204' },
		dns: true,
		// The helper reads the region back with the mainland switch of earlier pages.
		region_bypass: 'off',
		bypass_cn: false,
		ipv6: false,
		sort_by_latency: true,
		// A router whose subscriptions updated on their own before 订阅自动更新 was one switch.
		auto_update: true,
		update_hours: 6,
		enabled: false,
		networks: ['lan'],
	};
	// A start goes through starting: the first status read after it reports starting, and so does
	// every read while controls.holdStart is set. From that first read the router confirms the
	// start for 3 seconds, and reports the seconds left as it does.
	// A stop goes through releasing while controls.holdStop is set.
	let starting = false,
		startSeen = false,
		confirmUntil = 0,
		releasing = false;
	const phase = () =>
			controls.phase || (releasing ? 'releasing'
				: saved.enabled && saved.mode !== 'direct' ? (starting ? 'starting' : 'running') : 'direct'),
		activeSince = Date.now() - 86400000;
	// The plan a view shows, as the router keeps it: the default one follows the template until it
	// is edited; the subscription's is a copy of its routing (router references.go Editable).
	const stored = (id) => (saved.policy.plans || []).find((p) => p.id === id);
	const planOf = (id) => {
		if (id === 'subscription') return subscriptionPlan();
		if (id === 'default' && !stored(id)?.edited) return { ...stored(id), ...templatePlan() };
		return stored(id);
	};
	const currentPlan = () => {
		const id = saved.policy.plan_id || 'default';
		return id === 'subscription' || id === 'default' || stored(id) ? id : 'default';
	};
	const scopeOf = (id) => (id === 'subscription' ? saved.source : 'plan:' + id);
	// The plan's groups over the nodes, then a group for each region the nodes are in, 其他 (ZZ) last (compose).
	const regionCodes = { 香港: 'HK', 日本: 'JP', 美国: 'US', 新加坡: 'SG' };
	// Region group names as the router composes them with LuCI following the browser (router regions.go).
	const regionNames = { HK: '香港', JP: '日本', US: '美国', SG: '新加坡', ZZ: '其他地区' };
	const allNodes = nodes;
	// Each selector also holds, after its own, the nodes of its members that pick by themselves among
	// one region's nodes and nothing else (router regions.go spreadRegions).
	const spread = (groups, nodes) => {
		const codeOf = (id) => {
			const n = nodes.find((x) => x.id === id);
			return n && (regionCodes[n.name.split(' ')[0]] || 'ZZ');
		};
		const picks = new Map(groups.filter((g) => ['urltest', 'fallback', 'loadbalance'].includes(g.kind) && g.members.length
			&& g.members.every((m) => codeOf(m) && codeOf(m) === codeOf(g.members[0]))).map((g) => [g.id, g.members]));
		return groups.map((g) => (g.kind === 'selector' ? { ...g, members: [...new Set([...g.members, ...g.members.flatMap((m) => picks.get(m) || [])])] } : g));
	};
	const composed = (plan, nodes = saved.source ? allNodes : []) => {
		if (plan.id === 'subscription') return controls.nodesOnly ? [] : spread(groups.map((g) => ({ id: g.id, name: g.name, kind: g.kind, members: g.members })), nodes);
		const all = [...plan.groups];
		if (!all.some((g) => g.id === 'local:Proxy')) all.push({ id: 'local:Proxy', name: 'Proxy', kind: 'selector', all: true, others: ['local:Auto', 'region:*', '@direct'], members: [] });
		if (!all.some((g) => g.id === 'local:Auto')) all.push({ id: 'local:Auto', name: 'Auto', kind: 'urltest', all: true, members: [] });
		const ids = new Set(all.map((g) => g.id)), regions = [], by = {};
		for (const n of nodes) {
			const code = regionCodes[n.name.split(' ')[0]] || 'ZZ';
			if ((plan.hidden_regions || []).includes(code)) continue;
			if (!by[code] && code !== 'ZZ') regions.push(code);
			(by[code] ||= []).push(n.id);
		}
		if (by.ZZ) regions.push('ZZ');
		const taken = new Set([...nodes.map((n) => n.name), ...all.map((g) => g.name)]);
		const regionName = (code) => {
			let name = regionNames[code];
			if (taken.has(name)) {
				const coded = name + ' (' + code + ')';
				name = coded;
				for (let i = 2; taken.has(name); i++) name = coded + ' ' + i;
			}
			taken.add(name);
			return name;
		};
		return spread([...all.map((g) => {
			const members = [];
			const add = (x) => members.includes(x) || members.push(x);
			for (const o of g.others || []) {
				if (o === 'region:*') regions.forEach((c) => add('region:' + c));
				else if (o !== g.id && !(o.startsWith('local:') && !ids.has(o))) add(o);
			}
			for (const ref of g.members || []) if (nodes.some((n) => n.id === ref.node)) add(ref.node);
			if (g.all || g.filter) {
				// Go's syntax, as the router reads it: a leading (?i) ignores case.
				const re = (text) => text && new RegExp(text.replace(/^\(\?i\)/, ''), text.startsWith('(?i)') ? 'i' : '');
				const match = re(g.filter), exclude = re(g.exclude);
				for (const n of nodes) if ((g.all || match.test(n.name)) && !(exclude && exclude.test(n.name))) add(n.id);
			}
			return { id: g.id, name: g.name, kind: g.kind || 'selector', members, ...(g.hidden ? { hidden: true } : {}) };
		}), ...regions.map((c) => ({ id: 'region:' + c, name: regionName(c), kind: 'urltest', members: by[c] }))], nodes);
	};
	// WARP as the router offers it (router warp.go): last in every selector its own connection does not
	// pass through. controls.warpRoute is what the router says instead.
	const offered = (plan) => {
		const groups = composed(plan), byId = new Map(groups.map((g) => [g.id, g])), w = saved.policy.exits?.warp;
		let warp = { ready: false };
		if (w?.enabled && controls.warp?.registered) {
			const via = byId.has(w.via) || w.via === '@direct' ? w.via : 'local:Auto', reached = new Set();
			const visit = (id) => {
				if (reached.has(id)) return;
				reached.add(id);
				byId.get(id)?.members.forEach(visit);
			};
			visit(via);
			warp = controls.warpRoute || { ready: true, via, blocked: groups.map((g) => g.id).filter((id) => reached.has(id)) };
		}
		const takes = (g) => warp.ready && g.kind === 'selector' && g.members.length && !warp.blocked?.includes(g.id);
		return { warp, global_auto: (byId.get('local:Auto')?.members || (saved.source ? allNodes : [])).length ? 'local:Auto' : '',
			groups: groups.map((g) => ({ ...g, members: [...g.members.filter((m) => m !== 'exit:warp'), ...(takes(g) ? ['exit:warp'] : [])] })) };
	};
	const methodOf = (r) => r.method === 'url' ? 'connect' : r.method || prefs.latency.method;
	const fastest = (group, region) => {
		const members = composed(planOf(currentPlan())).find(g => g.id === group && g.kind === 'selector')?.members;
		const delay = n => probes[prefs.latency.method][n.id]?.latency?.delay_ms ?? Infinity;
		return nodes.filter(n => (group === '@global' || members?.includes(n.id)) && (regionCodes[n.name.split(' ')[0]] || 'ZZ') === region)
			.sort((a, b) => delay(a) - delay(b))[0]?.id;
	};
	const choose = (group, node, follow) => {
		const scope = scopeOf(currentPlan());
		(saved.choices[scope] ||= {})[group] = node;
		(saved.follow ||= {})[scope] ||= {};
		if (follow) saved.follow[scope][group] = follow;
		else delete saved.follow[scope][group];
		const running = phase() === 'running';
		choices[group] = { saved: node, state: running ? 'applied' : 'saved', ...(running && { applied: node }), ...(follow && { follow }) };
	};
	let activeScope = scopeOf(currentPlan());
	const updateRegions = () => {
		const scope = scopeOf(currentPlan());
		if (activeScope !== scope) {
			activeScope = scope;
			for (const key of Object.keys(choices)) delete choices[key];
			for (const [group, node] of Object.entries(saved.choices[scope] || {})) choose(group, node, saved.follow?.[scope]?.[group]);
		}
		for (const [group, region] of Object.entries(saved.follow?.[scope] || {})) {
			const node = fastest(group, region);
			const old = saved.choices[scope][group];
			if (node === old) continue;
			choose(group, node || old, node && region);
			saved.revision++;
		}
	};
	const job = (result) => {
		const task = 'job-' + ++serial;
		tasks.set(task, { stage: 'done', result });
		return { task };
	};
	async function rpc(m, r = {}) {
		trace.push(m);
		// controls.fail = { method: 'router error' } makes that call fail as rpcd reports it.
		if (controls.fail?.[m]) throw Error(controls.fail[m]);
		// While a package replaces the manager (controls.away), its status reads fail the same way.
		if (m === 'status' && controls.away?.length) throw Error('RPC call to openweir/status failed with ubus code 5: No data received');
		switch (m) {
			case 'status': {
				if (startSeen && !controls.holdStart) starting = false;
				startSeen = starting;
				if (!controls.holdStop) releasing = false;
				if (starting && !confirmUntil) confirmUntil = Date.now() + 3000;
				const left = phase() === 'starting' && confirmUntil ? Math.ceil((confirmUntil - Date.now()) / 1000) : 0;
				return {
					saved, phase: phase(), running_since: activeSince,
					...(left > 0 ? { confirmation_seconds: left } : {}),
					...(controls.problem ? { error: controls.problem } : {}),
					...(controls.repair ? { repair: controls.repair } : {}),
					// controls.readOnly: a LuCI session without admin rights, which the router does not show the overrides.
					...(controls.readOnly ? { saved: { ...saved, policy: { ...saved.policy, override: undefined, overrides: undefined } }, overrides_hidden: true } : {}),
					// controls.places = { at, nodes }: what the router learned of where nodes and WARP leave.
					...(controls.places ? { places: controls.places.at } : {}),
					// The exit openweird looked up: through the proxy while it runs, else the router's own.
					...(controls.exit !== null ? { exit: controls.exit || (phase() === 'running'
						? { ip: '203.0.113.8', country: 'HK', via: 'proxy' }
						: { ip: '198.51.100.23', country: 'CN', via: 'direct' }) } : {}),
				};
			}
			case 'providers':
				if (controls.providersFail) {
					const task = 'job-' + ++serial;
					tasks.set(task, { stage: 'failed', error: 'provider list unavailable' });
					return { task };
				}
				// controls.holdProviders keeps the list coming until controls.releaseProviders().
				if (controls.holdProviders) {
					controls.holdProviders = false;
					const held = job({ providers: controls.providers });
					const done = tasks.get(held.task);
					tasks.set(held.task, { stage: 'running' });
					controls.releaseProviders = () => tasks.set(held.task, done);
					return held;
				}
				return job({ providers: controls.providers });
			case 'rule_test': {
				// The plan's rules in order, then where everything else goes (router config.go): a
				// plan's rule by its ID, the subscription's by its place.
				const q = String(r.query || '').trim().toLowerCase();
				if (!q || /[\s/:@*+,]/.test(q)) throw Error('invalid_set_query');
				const ip = /^[\d.]+$/.test(q);
				const plan = planOf(r.id || currentPlan());
				const sets = { Streaming: /stream/i, OpenAI: /openai|chatgpt/, YouTube: /youtube/, '@openweir-geosite-cn': /(\.cn|baidu\.com)$/ };
				const steps = [];
				for (const [i, rule] of plan.rules.entries()) {
					const m = rule.match || {}, off = rule.enabled === false;
					if (off) continue;
					const set = rule.rule_set || (m.clash?.startsWith('RULE-SET,') ? m.clash.slice(9) : '');
					const hit = set ? !!sets[set]?.test(q) : (m.domain || []).includes(q) || (m.domain_suffix || []).some((d) => q === d || q.endsWith('.' + d)) ||
						(ip && (m.ip_cidr || []).some((c) => q.startsWith(c.split('/')[0].split('.').slice(0, 3).join('.') + '.')));
					// A rule for one device needs the connection's source: a lookup skips it.
					const sourced = !!m.source_ip_cidr;
					steps.push({ kind: plan.id === 'subscription' ? 'rule' : 'custom', index: i + 1, ...(plan.id === 'subscription' ? {} : { id: rule.id }),
						...(set ? { set } : {}), target: rule.target, matched: hit && !sourced, ...(sourced ? { skipped: 'source' } : {}) });
				}
				steps.push({ kind: 'final', rule: 'MATCH,' + plan.final, target: plan.final, matched: true });
				const matched = steps.findIndex((x) => x.matched);
				return { query: q, kind: ip ? 'ip' : 'domain', mode: saved.mode, steps: steps.slice(0, matched + 1), matched, target: steps[matched].target };
			}
			case 'regions':
				// The router's table is subconv's (check.mjs serves it); flags come as in production.
				return { regions: await (await fetch('/regions.json')).json(), nodes: controls.places?.nodes, flags: ['https://cdn.jsdelivr.net/gh/HatScripts/circle-flags@v2.9.0/flags/', 'https://fastly.jsdelivr.net/gh/HatScripts/circle-flags@v2.9.0/flags/'] };
			case 'routing': {
				const current = currentPlan(), id = r.id || current;
				const entryOf = (p) => {
					const e = planOf(p.id);
					const groups = e.groups.length + ['local:Proxy', 'local:Auto'].filter((id) => !e.groups.some((g) => g.id === id)).length;
					return { id: p.id, ...(p.name ? { name: p.name } : {}), ...(p.icon ? { icon: p.icon } : {}), ...(p.template ? { template: p.template } : {}), rules: e.rules.length, groups };
				};
				const plans = [entryOf(stored('default') || { id: 'default' })];
				if (saved.source || current === 'subscription') plans.push({ id: 'subscription', rules: ownRules.length, groups: groups.length });
				for (const p of saved.policy.plans || []) if (p.id !== 'default') plans.push(entryOf(p));
				if (!plans.some((p) => p.id === id)) throw Error('plan unavailable');
				const plan = planOf(id);
				return { template, current, plans, plan, ...offered(plan),
					nodes: saved.source ? Object.fromEntries(nodes.map((n) => [n.id, n.name])) : {}, final: plan.final || 'local:Proxy',
					pool: saved.pool || [], scope: scopeOf(id), choices: saved.choices[scopeOf(id)] || {} };
			}
			case 'template_check':
				return job({ ok: true, data: { updated: false } });
			case 'pool':
				if (r.revision !== saved.revision) throw Error('configuration revision changed');
				saved.source = r.args[0];
				saved.pool = r.args.slice(1).filter((x) => x !== saved.source);
				break;
			case 'repair':
				controls.repairs.push(r.action);
				controls.repair = null;
				delete controls.problem;
				controls.phase = null;
				return job(r.action === 'rules' ? { repaired: true } : null);
			case 'source_url': {
				if (controls.readOnly) return { ok: false, error: 'Access denied' };
				// A pasted source answers with its links.
				const pasted = sources.find((x) => x.source === r.source && x.pasted);
				return { ok: true, data: { url: pasted ? pasted.links || '' : 'https://fixture.invalid/current' } };
			}
			case 'subscription_read': {
				const action = r.action;
				reads.push(action);
				// controls.failList: a damaged record stops the router listing the subscriptions.
				if (action === 'list') return controls.failList ? { ok: false, error: 'invalid subscription record' } : { ok: true, data: sources };
				if (action === 'node') {
					const { source, node } = r.args;
					// controls.denyNode: a LuCI session without read access to node settings.
					if (controls.denyNode) return { ok: false, error: 'Permission denied' };
					if (source === 'local:manual') {
						const n = manual.find((x) => x.id === node);
						return n ? { ok: true, data: { document: n.document, edited: false, manual: true } } : { ok: false, error: 'not_found' };
					}
					const n = nodes.find((x) => x.id === node);
					const key = source + ' ' + node;
					return n ? { ok: true, data: { document: edits.get(key) || documentOf(n), edited: edits.has(key), manual: false } } : { ok: false, error: 'not_found' };
				}
				if (action === 'agents') return { ok: true, data: ['clash', 'sing-box', 'OpenWeir'] };
				if (action === 'profile')
					return {
						ok: true,
						data: {
							source: saved.source,
							format: 'clash',
							nodes,
							groups,
							rules: [],
							local: false,
							final: groups[0].id,
						},
					};
				if (action === 'status') return { ok: true, data: sources.find((s) => s.source === r.args.source) };
                if (action === 'rules') {
                    // The subscription's own sets, then its GEOSITE,CN and GEOIP,CN rules, which name the
                    // plugin's mainland lists by their tags.
                    const tags = ['Streaming', 'Domestic', '@openweir-geosite-cn', '@openweir-geoip-cn'];
					const items = tags.filter(tag => !r.args.rule_set || tag === r.args.rule_set)
						.map(tag => ({match:tag.startsWith('@') ? {clash:'RULE-SET,' + tag} : {rule_set:tag},rule_set:tag,target:'@direct'}));
					const sets = Object.fromEntries(tags.map(tag => [tag,1])),
						own = Object.fromEntries(tags.slice(0, 2).map(tag => [tag,1]));
					return {ok:true,data:{items,total:items.length,positions:items.map(row => tags.indexOf(row.rule_set)+1),sets,entries:own,binary:own}};
				}
				const rows =
					action === 'nodes'
						? (r.args.source === 'local:manual'
							? manual.map(({ id, document }) => ({ id, name: document.name, protocol: document.type, tcp_probe: true }))
							: nodes.map((n) => (edits.has(r.args.source + ' ' + n.id) ? { ...n, edited: true } : n)))
						: action === 'groups'
							? groups
							: [];
				return {
					ok: true,
					data: {
						items: rows.slice(r.args.offset || 0, (r.args.offset || 0) + (r.args.limit || 50)),
						total: rows.length,
					},
				};
			}
			case 'subscription_write':
				if (r.action === 'site') return job({ok:true,data:{name:'本地服务商'}});
				// How the provider lets people sign in; controls.methods replaces it.
				if (r.action === 'methods') return job({ok:true,data:controls.methods || {password:true, code:true, username:false, otp_length:6}});
				if (r.action === 'captcha') {
					controls.verifications = (controls.verifications || 0) + 1;
					return job({ok:true, data:controls.captcha});
				}
				if (r.action === 'send_code') {
					controls.sendProof = r.args.captcha;
					controls.codes = [...(controls.codes || []), r.args.email];
					return job({ok:true,data:{}});
				}
				// controls.twoFactor makes the next sign-in ask for the authenticator's code.
				if (r.action === 'login' && controls.twoFactor) {
					controls.twoFactor = false;
					controls.signIn = r.args;
					return job({ok:true,data:{two_factor:true}});
				}
				if (r.action === 'verify_two_factor' && r.args.code !== '123456') {
					const refused = job({});
					tasks.set(refused.task, {stage:'failed', error:'invalid_two_factor_code'});
					return refused;
				}
				if (r.action === 'auto_renew') {
					const s = sources.find((x) => x.source === r.args.source);
					s.plan = { ...s.plan, autoRenew: r.args.on };
					return job({ok:true,data:{plan:s.plan}});
				}
				if (r.action === 'account') {
					controls.accountRefreshes = (controls.accountRefreshes || 0) + 1;
					const refreshed = job({ok:true,data:{plans:sources.filter((x) => x.kind === 'platform').map((x) => x.plan), sources:sources.filter((x) => x.kind === 'platform').map((x) => x.source)}});
					// controls.holdAccount keeps the next account refresh running until controls.releaseAccount().
					if (controls.holdAccount) {
						controls.holdAccount = false;
						const done = tasks.get(refreshed.task);
						tasks.set(refreshed.task, { stage: 'running' });
						controls.releaseAccount = () => tasks.set(refreshed.task, done);
					}
					return refreshed;
				}
				if (r.action === 'login' || r.action === 'verify_two_factor') {
					controls.signIn = r.action === 'login' ? r.args : controls.signIn;
					const plans = Array.from({length:controls.loginPlans}, (_, i) => ({id:i+1, usable:true, status:'active', planName:'测试套餐 '+(i+1), total: 100 * 2 ** 30, upload: 0, download: (i + 1) * 2 ** 30, expireAt: '2027-03-01'}));
					const ids = plans.map(p=>'account-plan-'+p.id);
					for(const [i,plan] of plans.entries()) {
						if(!sources.some(s=>s.source===ids[i])) sources.push({source:ids[i],name:'本地服务商 · '+plan.planName,kind:'platform',origin:'https://platform.example',account:controls.signIn?.email || '',plan,ready:false});
					}
					return job({ok:true,data:{site:{name:'本地服务商'}, plans, sources:ids}});
				}
				if (r.action === 'configure') {
					controls.configured = r.args.config;
					// Unnamed, a link takes its host for a name until its own title arrives.
					const { id, kind, name, url, pasted, links } = r.args.config;
					sources.push({ source: id, kind, name: name || (url ? new URL(url).hostname : ''), ready: false, ...(pasted ? { pasted, links } : {}) });
				}
				// 自动更新 and a pasted source's links are kept with its preferences.
				if (r.action === 'preferences') {
					const s = sources.find((x) => x.source === r.args.source);
					const { manual, links } = r.args.preferences || {};
					if (s && manual !== undefined) s.manual = manual;
					if (s && links !== undefined) s.links = links;
				}
				// The helper decodes requests strictly. A routing choice is no preference: it comes
				// with the refresh read with it, and is saved with the update that applies.
				if (r.action === 'preferences' && 'rules' in (r.args.preferences || {})) {
					const refused = job({});
					tasks.set(refused.task, {stage:'failed', error:'invalid_request'});
					return refused;
				}
				if (r.action === 'edit_node' || r.action === 'restore_node') {
					const key = r.args.source + ' ' + r.args.node;
					const own = manual.find((x) => r.args.source === 'local:manual' && x.id === r.args.node);
					if (own && r.action === 'edit_node') own.document = r.args.document;
					else if (r.action === 'edit_node') edits.set(key, r.args.document);
					else edits.delete(key);
					return job({ ok: true, data: null });
				}
				if (r.action === 'add_node') {
					const node = 'manual-' + ++manualSerial;
					manual.push({ id: node, document: r.args.document });
					let own = sources.find((x) => x.source === 'local:manual');
					if (!own) sources.push((own = { source: 'local:manual', name: r.args.name, kind: 'file', format: 'clash', ready: true, epoch: 1, generation: 1, group_count: 0, rule_count: 0 }));
					own.node_count = manual.length;
					return job({ ok: true, data: { source: 'local:manual', node } });
				}
				if (r.action === 'remove_node') {
					const at = manual.findIndex((x) => x.id === r.args.node);
					if (at >= 0) manual.splice(at, 1);
					const own = sources.find((x) => x.source === 'local:manual');
					if (own) own.node_count = manual.length;
					return job({ ok: true, data: null });
				}
				if (r.action === 'revoke') {
					const at = sources.findIndex((x) => x.source === r.args.source);
					if (at >= 0) sources.splice(at, 1);
					return job({ ok: true, data: null });
				}
				if (r.action === 'refresh') {
					refreshes.push(r.args);
					// controls.holdRefresh keeps the next refresh running until controls.release(code) fails it.
					if (controls.holdRefresh) {
						controls.holdRefresh = false;
						const held = job({});
						tasks.set(held.task, {stage:'running'});
						controls.release = (code) => { tasks.set(held.task, {stage:'failed', error:code}); };
						return held;
					}
					if(controls.failRefresh) {
						controls.failRefresh = false;
						const failed = job({});
						tasks.set(failed.task, {stage:'failed',error:'subscription_request_failed'});
						return failed;
					}
					// controls.blockConfirmed: the version confirmed is still one the router cannot use.
					if (controls.blockConfirmed && r.args.confirm) {
						controls.blockConfirmed = false;
						return job({ok:true,data:{decision:'blocked',notices:[{code:'routing_disappeared'}]}});
					}
					// The built-in rules lack the subscription's REJECT rule: switching to them asks first.
					const routed = sources.find(s => s.source === r.args.source);
					if (r.args.rules !== undefined && r.args.rules !== (routed?.rules || '') && r.args.confirm !== 'routing') {
						return job({ok:true,data:{decision:'confirmation_required',confirmation_id:'routing',notices:[{code:'rejection_removed',dangerous:true}]}});
					}
					// Refreshed by the administrator, a pending update opens its review, which clears it from
					// the record. A version the router cannot use is shown once; a change asks again at
					// every refresh until a confirmation applies it.
					const pendingRow = sources.find(s => s.source === r.args.source && s.pending_update);
					if (pendingRow && !r.args.confirm) {
						reviews.set(pendingRow.source, pendingRow.pending_update);
						delete pendingRow.pending_update;
					}
					const reviewed = !r.args.confirm && reviews.get(r.args.source);
					if (reviewed) {
						const notices = reviewed.notices.map(code => ({code, dangerous:code === 'rejection_removed'}));
						if (reviewed.code === 'update_blocked') {
							reviews.delete(r.args.source);
							return job({ok:true,data:{decision:'blocked',notices}});
						}
						// What the waiting version changes, compared with the one in use.
						const changes = {added:[{name:'日本 05'},{name:'韩国 01'}], removed:[{name:'美国 03'}], affected_groups:['group:watch'], missing_active_targets:[]};
						return job({ok:true,data:{decision:'confirmation_required',confirmation_id:'pending-update',notices,changes}});
					}
					if (r.args.confirm === 'pending-update') reviews.delete(r.args.source);
					if (controls.partialReview && !r.args.confirm) {
						return job({ok:true,data:{decision:'confirmation_required',retains_routing:true,confirmation_id:'keep-rest',notices:[
							{code:'mihomo_unsupported_rule_set',at:'Streaming',resource:'SRS'},
                            {code:'rule_provider_reference_unavailable',at:'rule 1 · Streaming',dangerous:true},
						]}});
					}
					if (r.args.confirm === 'keep-rest') controls.partialReview = false;
					if (controls.providerFailure) {
						const code = controls.providerFailure;
						controls.providerFailure = false;
						const failed = job({});
						const provider = {code, kind:'rule', file:'geosite-cn.mrs'};
						const row = sources.find(s => s.source === r.args.source);
						if (row) { row.last_provider = provider; row.last_failure = provider.code; }
						tasks.set(failed.task, {stage:'failed', error:provider.code, result:{ok:false,error:provider.code,provider}});
						return failed;
					}
					if (controls.longRefresh) {
						controls.longRefresh = false;
						return job({ ok: true, data: { decision: 'blocked', notices: Array.from({ length: 24 }, (_, i) => ({
							at: '测试节点 ' + (i+1), code: 'subconv_unsupported_rule',
						})) } });
					}
					const row = sources.find(s => s.source === r.args.source);
					if (row) {
						row.ready = true;delete row.last_failure;delete row.last_provider;
						if (r.args.rules !== undefined) row.rules = r.args.rules;
						if (!saved.source) saved.source = row.source;
						if (row.kind === 'platform') row.notices = [{code:'platform_routing_warnings', at:'STATIC_REJECT=2,NO_GROUP_NODES=3'}];
					}
					const accepted = job({ ok: true, data: { decision: 'ready', node_count: 1, notices:row?.notices } });
					refreshTasks.add(accepted.task);
					maxRefreshTasks = Math.max(maxRefreshTasks, refreshTasks.size);
					// controls.holdImport keeps the next good refresh running until controls.releaseImport().
					if (controls.holdImport) {
						controls.holdImport = false;
						const done = tasks.get(accepted.task);
						tasks.set(accepted.task, { stage: 'running' });
						controls.releaseImport = () => tasks.set(accepted.task, done);
					}
					return accepted;
				}
				return job({ ok: true, data: {} });
			case 'environment':
				return { firewall4: true, firewall_backend: 'fw4', firewall_engine: 'nftables', firewall_version: '1.1.1', firewall_tproxy: true, firewall_tun: true, free_bytes: 128e6, ...controls.environment };
			case 'network_preferences':
				return prefs;
			case 'save_network':
				// The router lays the fields sent over the ones it has.
				controls.network = r.args;
				const latency = { ...prefs.latency, ...r.args.latency };
				if (latency.method === 'url') latency.method = 'connect';
				if (!probes[latency.method] || ![latency.interval, latency.timeout, latency.tolerance].every(Number.isInteger) ||
					latency.interval < 30 || latency.interval > 86400 || latency.timeout < 1 || latency.timeout > 30 ||
					latency.tolerance < 0 || latency.tolerance > 5000 || !/^https?:\/\//i.test(latency.url) || !new URL(latency.url).hostname)
					throw Error('invalid network preferences');
				prefs = { ...prefs, ...r.args, latency };
				updateRegions();
				if (controls.holdSave) {
					// controls.releaseSave() lets a held save finish, as a router still applying it would.
					controls.holdSave = false;
					const { task } = job({});
					tasks.set(task, { stage: 'running' });
					controls.releaseSave = () => tasks.set(task, { stage: 'done', result: {} });
					return { task };
				}
				return job({});
			// Today's traffic counts from the viewer's midnight, which the page says how long ago was.
			case 'devices': {
				const day = (mac) => (r.today > 0 && r.today <= 864e5 ? { up: controls.deviceTraffic[mac][0], down: controls.deviceTraffic[mac][1] } : undefined);
				return {
					hardware_offload: controls.hardwareOffload || undefined,
					items: [
						{
							mac: '02:00:00:01:00:01',
							name: '客厅电视',
							addresses: ['192.168.1.23'],
							reachability: 'reachable',
							today: day('02:00:00:01:00:01'),
						},
						{
							mac: '02:00:00:01:00:02',
							name: '工作电脑',
							addresses: ['192.168.1.31'],
							reachability: 'reachable',
							today: day('02:00:00:01:00:02'),
						},
					],
				};
			}
			case 'device_traffic':
				if (!(r.today > 0 && r.today <= 864e5)) return { counted: false };
				return { counted: true, devices: Object.fromEntries(Object.entries(controls.deviceTraffic).map(([mac, [up, down]]) => [mac, { up, down }])) };
			case 'kernel_read':
				return r.action === 'status' ? kernel : job([
					{ tag: 'openweir-v0.1.4', prerelease: false, installable: true, asset: 'mihomo-0.1.4-linux-arm64.tar.gz' },
					{ tag: 'v0.0.0-alpha.2ca4a53', prerelease: true, installable: true, asset: 'mihomo-linux-arm64-alpha-2ca4a53.gz' },
					{ tag: 'v0.1.5-rc1', prerelease: true, installable: false },
				]);
			case 'kernel_write':
				if (controls.kernelInstallError) throw Error(controls.kernelInstallError);
				installs.push(r.args);
				kernel.mode = r.args.mode;
				kernel.selected = r.args.tag;
				return job({ selected: kernel.selected });
			case 'conflicts':
				if (controls.conflicts) return controls.conflicts;
				// A fresh router often still runs the plugin it replaces.
				return empty
					? { blocked: true, resources: [
						{ kind: 'nft', name: 'inet table openclash', service: 'openclash' },
						{ kind: 'service', name: 'openclash', service: 'openclash' },
					] }
					: { resources: [], blocked: false };
			case 'rule_sets':
				// How many rules each set holds as the core loaded it, the mainland list under its own name.
				return { sets: { Streaming: 1204, 'openweir-dns-cn': 86233 } };
			case 'traffic':
				return {
					available: true,
					up_bytes: 7e8,
					down_bytes: 17.9e9,
					up_bytes_per_second: 2.1e6,
					down_bytes_per_second: 38.2e6,
				};
			case 'health_check':
				return job({
					core: { ok: true, delay_ms: 1 },
					dns: { ok: true, delay_ms: 4 },
					baidu: { ok: true, delay_ms: 32 },
					netease: { ok: true, delay_ms: 41 },
					google: { ok: true, delay_ms: 138 },
					youtube: { ok: true, delay_ms: 152 },
					github: { ok: false, delay_ms: 5000 },
				});
			case 'groups':
				return choices;
			case 'latencies':
				return probes[methodOf(r)];
			case 'test_nodes': {
				const method = methodOf(r);
				if (!sources.some(s => s.source === r.source)) throw Error('subscription unavailable');
				const fallback = method === 'connect' && (r.source !== saved.source || phase() !== 'running');
				const ids = r.args.nodes.filter((id) => id !== 'exit:warp' || (method === 'connect' && !fallback && offered(planOf(currentPlan())).warp.ready));
				const record = (id, delay_ms) => {
					const node = id === 'exit:warp' ? { id } : nodes.find(n => n.id === id) || (manual.some(n => n.id === id) ? { id, tcp_probe: true } : null);
					if (!node) throw Error('Invalid fixture probe target');
					const measured_at = Math.floor(Date.now() / 1000);
					const result = { node: id, measured_at, ...(fallback ? { fallback: 'tcp' } : {}) };
					probes[method][id] = (fallback || method !== 'connect') && !node.tcp_probe
						? { ...result, error: 'not_applicable' }
						: { ...result, latency: { measured_at, delay_ms } };
				};
				if (controls.holdProbe) {
					controls.holdProbe = false;
					pendingProbe = job({}).task;
					tasks.set(pendingProbe, { stage: 'running' });
					// controls.answer() lets the held batch's next node answer, as results come in one by one.
					const waiting = [...ids];
					controls.answer = () => {
						const id = waiting.shift();
						if (!pendingProbe || !id) return;
						record(id, 64);
						if (!waiting.length) {
							tasks.set(pendingProbe, { stage: 'done' });
							pendingProbe = null;
							updateRegions();
						}
					};
					return {task: pendingProbe};
				}
				for (const id of ids) record(id, id === 'exit:warp' ? 240 : method === 'connect' && !fallback ? 87 : 12);
				updateRegions();
				return job({});
			}
			case 'cancel_tests':
				if (pendingProbe) {
					tasks.set(pendingProbe, { stage: 'failed', error: 'context canceled' });
					pendingProbe = null;
				}
				return { cancelled: true };
			case 'live_groups': {
				const { groups, global_auto: auto } = offered(planOf(currentPlan()));
				const items = groups.map((g) => {
					const pick = choices[g.id]?.saved;
					return { tag: g.id, selected: pick && (pick !== 'exit:warp' || g.members.includes(pick)) ? pick : g.members[0] };
				});
				// Global mode has an Auto where the plan lacks one (router config.go build).
				if (saved.mode === 'global' && auto && !groups.some((g) => g.id === auto)) items.push({ tag: auto, selected: allNodes[0].id });
				return { items };
			}
			case 'select_region': {
				if (r.source !== saved.source) throw Error('source has changed');
				const node = fastest(r.group, r.region);
				if (!node) throw Error('unknown selectable member');
				choose(r.group, node, r.region);
				break;
			}
			case 'select_node':
				choose(r.group, r.node);
				break;
			case 'start':
				if (r.revision !== undefined && r.revision !== saved.revision) throw Error('configuration revision changed');
				saved.enabled = true;
				starting = true;
				startSeen = false;
				confirmUntil = 0;
				break;
			case 'stop':
				// The router refuses a change made against a revision that is no longer current.
				if (r.revision !== saved.revision) throw Error('configuration revision changed');
				saved.enabled = false;
				starting = false;
				releasing = !!controls.holdStop;
				break;
			case 'policy':
				if (r.revision !== saved.revision) throw Error('configuration revision changed');
				saved.policy = r.policy;
				// The router's one-time move of an older release's WARP to the default 经由 (router upgrade.go).
				if (!saved.policy.defaults) {
					saved.policy.defaults = 1;
					const warp = saved.policy.exits?.warp;
					if (warp?.via && ['local:Proxy', planOf(currentPlan()).groups?.[0]?.id].includes(warp.via)) delete warp.via;
				}
				break;
			case 'save_rules': {
				if (r.revision !== saved.revision) throw Error('configuration revision changed');
				const id = currentPlan();
				if (id === 'subscription') throw Error('plan is read only');
				const plan = { ...planOf(id), rules: r.args };
				saved.policy = { ...saved.policy, plans: [...(saved.policy.plans || []).filter((p) => p.id !== id), plan] };
				break;
			}
			case 'source':
				if (r.revision !== saved.revision) throw Error('configuration revision changed');
				saved.source = r.source;
				break;
			case 'mode':
				if (r.revision !== saved.revision) throw Error('configuration revision changed');
				saved.mode = r.mode;
				break;
			case 'custom_rules':
				return { items: currentPlan() === 'subscription' ? [] : planOf(currentPlan()).rules };
			// Each list comes whole in one read, up to 512 records; logs take no filters.
			case 'logs':
				return { items: logs.slice(r.offset || 0, (r.offset || 0) + Math.min(r.limit || 100, 512)) };
			case 'connections':
				return { items: connections.slice(r.offset || 0, (r.offset || 0) + Math.min(r.limit || 100, 512)) };
			case 'clear':
				if (r.page === 'logs') logs = [];
				else connections = [];
				return { cleared: true };
			// The router's chained exits and networks: WARP's device, VPN Gate's list, whether each network's
			// key is kept and what the platform allows. controls.meshLive is what a core that reports its
			// networks says of each, by ID; a network that is on and missing from it is connecting.
			case 'exits':
				return {
					warp: controls.warp || { registered: false },
					vpngate: controls.vpngate || { in_use: [], servers: 0 },
					mesh: Object.fromEntries((saved.policy.mesh || []).map((m) => [m.id,
						{ has_secret: !!controls.meshSecrets?.includes(m.id), ...(m.kind === 'zerotier' ? { node_id: '8f2a91c3d0' } : {}),
							...(controls.meshLive && m.enabled !== false ? { state: 'connecting', ...controls.meshLive[m.id] } : {}) }])),
					platform: { tailscale: { supported: true }, zerotier: { supported: true }, easytier: controls.easytier || { supported: true } },
				};
			case 'exit_write':
				controls.exitWrites = [...(controls.exitWrites || []), r.action];
				// controls.warpFails refuses a registration, whose reason the router keeps;
				// controls.warpCheckFails fails a check, controls.holdWarpCheck keeps one running.
				if (r.action === 'warp_register') {
					const another = !controls.warp?.registered || !!r.args.again;
					if (controls.warpFails) {
						if (another || controls.warpLost) controls.warp = { registered: false, ...controls.warp, failure: { error: controls.warpFails, at: '2026-12-22T08:00:00Z' } };
						const task = 'job-' + ++serial;
						tasks.set(task, { stage: 'failed', error: controls.warpFails });
						return { task };
					}
					if (another) controls.warpDevices = (controls.warpDevices || 0) + 1;
					controls.warp = { registered: true, registered_at: '2026-12-03T08:00:00Z', short_id: controls.warpDevices > 1 ? '9b03de' : '4f2c91', protocol: r.args.protocol || 'masque' };
					return job({ warp: controls.warp });
				}
				if (r.action === 'warp_check') {
					if (phase() !== 'running') throw Error('core is not running');
					const accepted = job({ ip: '203.0.113.77', country: 'SG', city: '新加坡', delay_ms: 186 }), done = tasks.get(accepted.task);
					if (controls.warpCheckFails) tasks.set(accepted.task, { stage: 'failed', error: 'warp_check_failed' });
					if (controls.holdWarpCheck) {
						controls.holdWarpCheck = false;
						tasks.set(accepted.task, { stage: 'running' });
						controls.releaseWarpCheck = () => tasks.set(accepted.task, done);
					}
					return accepted;
				}
				if (r.action === 'mesh_secret') controls.meshSecrets = [...(controls.meshSecrets || []), r.args.id];
				if (r.action === 'mesh_login') {
					const m = (saved.policy.mesh || []).find((x) => x.id === r.args.id);
					if (!m || m.enabled === false || m.kind === 'easytier') throw Error('mesh_login_failed');
					return { url: 'https://login.tailscale.invalid/a/' + m.id };
				}
				if (r.action === 'mesh_remove') {
					if ((saved.policy.mesh || []).some((m) => m.id === r.args.id)) throw Error('network still in use');
					controls.meshSecrets = (controls.meshSecrets || []).filter((id) => id !== r.args.id);
					return { removed: true };
				}
				if (r.action === 'vpngate_refresh') {
					controls.vpngate = { fetched_at: new Date().toISOString(), countries: ['JP', 'KR', 'US', 'TH'], servers: 120,
						in_use: [{ name: 'vpn-jp-118', country: 'JP', ping: 42 }, { name: 'vpn-jp-204', country: 'JP', ping: 57 }, { name: 'vpn-kr-031', country: 'KR', ping: 88 }] };
					return job({ vpngate: controls.vpngate });
				}
				return { saved: true };
			// The core closes one connection, or all it relays; their records end there.
			case 'close_connections':
				if (phase() !== 'running') throw Error('core is not running');
				controls.closed = [...(controls.closed || []), r.id || '*'];
				connections = connections.map((c) => (!r.id || c.id === r.id) && !c.closed_at && c.result !== 'failed' && c.outbound !== '@reject' ? { ...c, closed_at: Date.now(), up_rate: 0, down_rate: 0 } : c);
				return { closed: true };
			// 更新插件 runs as a task; controls.away fails its next reads as rpcd does while the package
			// replaces the manager.
			case 'plugin_check':
				return { installed: '1.12.2', candidate: '1.12.3-1', available: true };
			case 'plugin_update':
				return job({ updated: true });
			case 'task':
				if (controls.away?.length) throw Error(controls.away.shift());
				refreshTasks.delete(r.task);
				return tasks.get(r.task);
			default:
				throw Error('Unexpected fixture operation ' + m);
		}
		updateRegions();
		return { task: 'intent-' + ++saved.revision, revision: saved.revision };
	}
	return { rpc, saved, kernel, choices, sources, trace, controls, reads, refreshes, probes, get maxRefreshTasks() { return maxRefreshTasks; }, installs };
}
