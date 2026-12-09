import { h, icon, kv, segment, day, say, hush, diagnosticMessage, probeMethod, setProbeMethod } from '../dom.js';
import { kernelStorage, kernelSummary } from './versions.js';
import { firewallName, firewallDetails, environmentNeeds, environmentRows } from './environment.js';

// A redraw gives the focus back to the control drawn under the same key (app.js render).
export function focusKeys(group, prefix) {
	for (const b of group.querySelectorAll('button')) b.dataset.focusKey = prefix + ':' + b.textContent;
	return group;
}
export function toggle(ui, label, value, fn) {
	const b = ui.button('', () => fn(!value), 'ow-switch');
	b.dataset.focusKey = 'switch:' + label;
	b.setAttribute('role', 'switch');
	b.setAttribute('aria-label', label);
	b.setAttribute('aria-checked', String(value));
	return b;
}
// A setting that links on, such as 管理 ›.
const onward = (ui, text, fn) => {
	const b = ui.button(text, fn, 'ow-link');
	b.append(icon('right', 12, 2.4));
	return b;
};
// The settings, in groups: proxy, DNS, faults, updates and the way back to the defaults.
export async function settings(ui) {
	const intent = ui.status.intent,
		running = ui.status.phase === 'running';
	const [prefs, env, kernel] = await Promise.all([
		ui.rpc('network_preferences'),
		ui.rpc('environment').catch(() => null),
		ui.kernelStatus(),
	]);
	const kernelUpdates = new EventTarget();
	// A kernel the router is still downloading reports its progress; once it is installed the row
	// stops asking.
	let kernelNow = kernel;
	kernelUpdates.addEventListener('change', (event) => { kernelNow = event.detail; }, { signal: ui.signal });
	ui.poll(async () => {
		if (kernelNow.selected && kernelNow.bootstrap?.stage !== 'running') return;
		const next = await ui.rpc('kernel_read', { action: 'status' });
		if (!ui.signal.aborted) kernelUpdates.dispatchEvent(new CustomEvent('change', { detail: next }));
	}, 3500);
	// A setting saved elsewhere, in another browser or by the router, redraws the page, unless a
	// dialog is open over it.
	ui.poll(async () => {
		const st = await ui.rpc('status');
		if (ui.signal.aborted || st.saved.revision === intent.revision) return;
		if (document.querySelector('.ow dialog[open]')) return;
		await ui.refresh();
	}, 2500);
	const policy = intent.policy || {};
	// bypass_cn is the mainland switch of pages from before region_bypass; this page sends the region.
	const { bypass_cn: _, ...current } = prefs;
	const saveP = async (changes) => {
		await ui.run('save_network', { args: { ...current, ...changes } });
		await ui.refresh();
	};
	const savePolicy = async (changes) => {
		await ui.run('policy', { revision: intent.revision, policy: { ...policy, ...changes } });
		await ui.refresh();
	};
	// A setting that fails to save says so on the line under its row.
	const lined = (row, key) => [row, ui.feedback(row, key)];
	const group = (title, ...rows) => h('section', { class: 'ow-set-group', 'aria-label': title }, h('h2', {}, title), h('div', { class: 'ow-list' }, ...rows.flat()));
	const regionRow = kv('区域绕过', '绕过的地区直连，不经内核；在海外选「绕过海外」；全局模式下不生效',
		focusKeys(segment(ui, '区域绕过', [['off', '关闭'], ['mainland', '绕过大陆'], ['overseas', '绕过海外']],
			prefs.region_bypass || 'off', (v) => saveP({ region_bypass: v }), { size: 'sm' }), 'region'));
	const method = probeMethod();
	const methodRow = kv('测速方式', method === 'tcp' ? 'TCP 只测握手，更快' : 'URL 测速更接近真实访问',
		focusKeys(segment(ui, '测速方式', [['url', 'URL'], ['tcp', 'TCP']], method, (v) => {
			setProbeMethod(v);
			return ui.refresh();
		}, { size: 'sm' }), 'probe'));
	const proxyGroup = group('代理',
		lined(kv('新设备默认', '新接入的设备先按这个走', focusKeys(segment(ui, '新设备默认', [['proxy', '代理'], ['direct', '直连']],
			policy.default_direct ? 'direct' : 'proxy', (v) => savePolicy({ default_direct: v === 'direct' }), { size: 'sm' }), 'default'))),
		lined(regionRow),
		methodRow,
		lined(kv('开机启动', '路由器重启后自动连接', toggle(ui, '开机启动', prefs.enabled, (v) => saveP({ enabled: v })))),
	);
	// With the overseas bypass, mainland names resolve through the proxy and the rest directly.
	const overseas = intent.mode === 'smart' && prefs.region_bypass === 'overseas';
	const dnsGroup = group('DNS',
		lined(kv('DNS 保护', '由内核解析，防污染', toggle(ui, 'DNS 保护', prefs.dns, (v) => saveP({ dns: v })))),
		upstreamRow(ui, '国内域名', overseas ? '经代理解析' : '直连解析', 'domestic', prefs.dns_domestic, (v) => saveP({ dns_domestic: v })),
		upstreamRow(ui, '其他域名', overseas ? '直连加密解析' : '经代理加密解析', 'foreign', prefs.dns_foreign, (v) => saveP({ dns_foreign: v })),
	);
	const failOpen = prefs.fail_open !== false;
	const failOpenLabel = '代理无响应时回退直连';
	const fallback = toggle(ui, failOpenLabel, failOpen, (v) => saveP({ fail_open: v }));
	fallback.setAttribute('aria-describedby', 'ow-fail-open-help');
	const inspect = ui.button('检查运行环境', () => environmentDialog(ui), 'ow-sm');
	const ok = env && !env.network_requirements?.length && !env.dns_issue;
	const faultGroup = group('故障与恢复',
		lined(kv('防火墙', h('small', { class: 'ow-mono' }, [firewallName(env), prefs.method === 'tun' ? 'TUN' : 'TProxy', env && (ok ? '运行环境正常' : '需要处理')].filter(Boolean).join(' · ')), inspect)),
		lined(kv(failOpenLabel, h('small', { id: 'ow-fail-open-help' }, failOpen ? '连续 3 次检查失败后恢复直连' : '内核故障时代理流量中断'), fallback)),
		lined(kv('节点失联时自动切换', '切到同组可用节点',
			toggle(ui, '节点失联时自动切换', policy.auto_failover !== false, (v) => savePolicy({ auto_failover: v })))),
		lined(kv('记录连接', '在活动里保留每条连接的去向',
			toggle(ui, '记录连接', policy.record_connections !== false, (v) => savePolicy({ record_connections: v })))),
		kv('日志', '服务、内核和后台任务的记录', onward(ui, '查看日志', () => ui.go('logs'))),
	);
	const updateGroup = group('更新',
		lined(kv('订阅自动更新', prefs.update_hours > 0 ? updateInterval(ui, prefs.update_hours, saveP) : '只在手动更新时获取',
			toggle(ui, '订阅自动更新', prefs.update_hours > 0, (on) => saveP({ update_hours: on ? ui.memory.updateHours || 6 : 0 })))),
		kvOf('OpenWeir 插件', ...pluginUpdate(ui)),
		kvOf(...kernelSummary(ui, kernel, kernelUpdates)),
		kvOf('内核存储位置', ...kernelStorage(ui, kernel, kernelUpdates, segment)),
		// The router checks these lists itself once a week; there is nothing to press.
		kv('大陆域名与 IP 列表', '每周自动更新',
			h('span', { class: 'ow-kv-value ow-num' }, ui.status.china_lists ? '更新于 ' + day(ui.status.china_lists) : '插件内置版本')),
	);
	// Recommended settings; the LAN networks, start at boot and the update period are kept.
	const restore = ui.button('恢复默认…', () => ui.confirm(
		'恢复默认设置？',
		'DNS、区域绕过、故障回退和节点自动切换恢复默认，代理重启一次，约 5 秒；改过的这些设置无法找回。订阅、规则和设备设置不变。',
		'恢复默认',
		async () => {
			await ui.run('policy', { revision: intent.revision, policy: { ...policy, auto_failover: undefined } });
			await ui.refresh();
			await ui.run('save_network', { args: {
				...current, dns: true, fail_open: true, region_bypass: 'off',
				dns_domestic: builtinDNS.domestic, dns_foreign: builtinDNS.foreign,
			} });
			await ui.refresh();
			ui.toast('已恢复默认设置', running ? '代理已重启' : '');
		},
	), 'ow-sm ow-quiet-danger');
	restore.dataset.focusKey = 'restore-defaults';
	const restoreGroup = group('恢复',
		lined(kv('恢复默认设置', 'DNS、区域绕过、故障回退和自动切换恢复默认，代理重启一次；订阅、规则和设备设置不变', restore), 'repair'));
	return h('div', { class: 'ow-stack ow-settings-page' },
		h('div', { class: 'ow-page-head' }, h('div', { class: 'ow-page-title' }, h('h1', {}, '设置'))),
		h('div', { class: 'ow-settings' }, proxyGroup, dnsGroup, faultGroup, updateGroup, restoreGroup));
}
// A row from the [title, action, note] the update helpers return.
function kvOf(title, action, note) {
	return h('div', { class: 'ow-kv' }, h('span', { class: 'ow-label' }, typeof title === 'string' ? h('span', {}, title) : title, note), action);
}
// The environment check: it runs when the dialog opens, row by row, then 完成 closes it.
export async function environmentDialog(ui) {
	const body = h('div', { class: 'ow-stack' });
	const again = ui.button('重新检查', () => draw());
	const done = ui.button('完成', () => d.close(), 'ow-primary');
	const list = h('div');
	const needs = h('div');
	body.append(list, needs, ui.foot(again, done));
	const d = ui.dialog('运行环境', body, { description: '正在检查…' });
	const waiting = () => {
		d.head({ description: '正在检查…' });
		list.replaceChildren(environmentRows(['防火墙', 'TProxy', 'TUN', 'DNS 接管'].map((key, i) =>
			[key, i ? h('span', { class: 'ow-muted' }, '等待') : h('span', { class: 'ow-checking' }, h('span', { class: 'ow-spinner', 'aria-hidden': 'true' }), '检查中')])));
		needs.replaceChildren();
		done.textContent = '检查中…';
		done.setAttribute('aria-disabled', 'true');
		again.setAttribute('aria-disabled', 'true');
	};
	async function draw() {
		waiting();
		try {
			const env = await ui.rpc('environment');
			if (!d.open) return;
			d.head({ description: '上次检查 刚刚' });
			list.replaceChildren(environmentRows(firewallDetails(env)));
			needs.replaceChildren(environmentNeeds(env) || '');
		} finally {
			done.textContent = '完成';
			done.removeAttribute('aria-disabled');
			again.removeAttribute('aria-disabled');
		}
	}
	await draw();
}
// The plugin row: 检查更新, then 更新到 vX…, which says how long the house is offline before it starts.
function pluginUpdate(ui) {
	const action = ui.button('检查更新', () => {}, 'ow-sm'),
		note = h('small', { role: 'status' });
	let candidate = '', latest = false;
	const installed = ui.status.version && ui.status.version !== 'dev' ? ui.status.version : '';
	note.textContent = installed ? '当前 v' + installed : '';
	function show(text) {
		action.textContent = text || (candidate ? '更新到 ' + candidate + '…' : latest ? '已是最新' : '检查更新');
		action.disabled = !!text || (latest && !candidate);
		action.classList.toggle('ow-primary', !text && !!candidate);
	}
	const update = () => ui.confirm(
		'更新插件到 ' + candidate + '？',
		'安装时代理重启，全屋断网约 10 秒，完成后自动重连。',
		'更新并重启',
		async () => {
			await ui.run('plugin_update', {});
			ui.toast('已更新到 ' + candidate, '刷新页面后使用新版');
			note.textContent = '已安装 ' + candidate + '，刷新页面后生效';
			candidate = '';
			latest = true;
			show();
		},
		{ tone: 'primary', detail: h('dl', { class: 'ow-facts' }, h('div', {}, h('dt', {}, '当前'), h('dd', {}, installed ? 'v' + installed : '—')), h('div', {}, h('dt', {}, '新版'), h('dd', {}, candidate))) },
	);
	action.addEventListener('click', async () => {
		if (candidate) return update();
		note.textContent = '';
		delete note.dataset.tone;
		try {
			show('正在检查…');
			const info = await ui.run('plugin_check', {});
			candidate = info.available ? info.candidate : '';
			latest = !candidate;
			note.textContent = '当前 v' + info.installed.replace(/^v/, '') + (candidate ? ' · 新版 ' + candidate : '');
		} catch (error) {
			if (error.name !== 'AbortError') {
				note.textContent = diagnosticMessage(error.message);
				note.dataset.tone = 'error';
			}
		} finally {
			show();
		}
	});
	return [action, note];
}

// Hours between automatic subscription refreshes, typed by the user (1–720), in the row's note. A
// value out of range or a failed save is reported on the line under it.
function updateInterval(ui, hours, saveP) {
	ui.memory.updateHours = hours;
	const line = ui.feedback();
	const input = h('input', {
		type: 'number', min: 1, max: 720, step: 1, inputmode: 'numeric', value: hours,
		'aria-label': '更新间隔（小时）', class: 'ow-hours', 'aria-describedby': line.id, 'data-focus-key': 'update-hours',
	});
	input.addEventListener('change', async () => {
		hush(line);
		const value = Number(input.value);
		if (!Number.isInteger(value) || value < 1 || value > 720) {
			say(line, '请输入 1 到 720 之间的整数小时');
			input.value = hours;
			return;
		}
		if (value === hours) return;
		try {
			ui.memory.updateHours = value;
			await saveP({ update_hours: value });
		} catch (e) {
			if (e.name !== 'AbortError') say(line, diagnosticMessage(e.message));
			input.value = hours;
		}
	});
	return h('span', { class: 'ow-interval' }, h('small', {}, '每'), input, h('small', {}, '小时'), line);
}

// Upstreams show a short summary; a dialog edits the ordered list and restores the built-in servers.
const presetDNS = {
	domestic: [
		['阿里 DoH', 'https://223.5.5.5/dns-query'], ['阿里 DoH 备用', 'https://223.6.6.6/dns-query'],
		['腾讯 DoH', 'https://120.53.53.53/dns-query'], ['腾讯 DoH 备用', 'https://1.12.12.12/dns-query'],
		['阿里 DoT', 'tls://223.5.5.5'], ['腾讯 DoT', 'tls://1.12.12.12'],
	],
	foreign: [
		['Cloudflare DoH', 'https://1.1.1.1/dns-query'], ['Cloudflare DoH 备用', 'https://1.0.0.1/dns-query'],
		['Google DoH', 'https://8.8.8.8/dns-query'], ['Google DoH 备用', 'https://8.8.4.4/dns-query'],
		['Quad9 DoH', 'https://9.9.9.9/dns-query'], ['Cloudflare DoT', 'tls://1.1.1.1'], ['Google DoT', 'tls://8.8.8.8'],
	],
};
const builtinDNS = {
	domestic: ['https://223.5.5.5/dns-query', 'https://120.53.53.53/dns-query'],
	foreign: ['https://1.1.1.1/dns-query', 'https://8.8.8.8/dns-query'],
};
function upstreamRow(ui, title, note, kind, list, save) {
	const builtin = builtinDNS[kind];
	const current = list?.length ? list : builtin;
	const named = new Map(presetDNS[kind].map(([name, v]) => [v, name]));
	const host = (v) => named.get(v) || v.replace(/^[a-z]+:\/\//, '').replace(/\/.*$/, '');
	const same = current.join(' ') === builtin.join(' ');
	const summary = (same ? '内置 · ' : '') + current.map(host).join('、');
	const open = () => {
		let items = [...current];
		const rows = h('div', { class: 'ow-upstreams' });
		const presets = h('div', { class: 'ow-dns-presets' });
		// The dialog reports beside its own controls: the list limit and a failed save.
		const body = h('div', { class: 'ow-stack' });
		const line = ui.feedback(body);
		const add = (v) => {
			if (!v || items.includes(v)) return false;
			if (items.length >= 4) {
				say(line, '最多 4 个服务器', { control: input });
				return false;
			}
			items.push(v);
			render();
			return true;
		};
		const input = h('input', { type: 'text', class: 'ow-mono', placeholder: '输入 https://、tls:// 或 IP', 'aria-label': '添加 DNS 服务器', spellcheck: 'false' });
		input.addEventListener('keydown', (e) => {
			if (e.key === 'Enter' && add(input.value.trim())) input.value = '';
		});
		const render = () => {
			presets.replaceChildren(...presetDNS[kind].map(([name, v]) => {
				const on = items.includes(v);
				const b = ui.button(name, () => {
					if (on) items.splice(items.indexOf(v), 1);
					else if (!add(v)) return;
					render();
				}, 'ow-chip');
				if (on) b.prepend(icon('check', 14, 2));
				b.setAttribute('aria-pressed', String(on));
				b.title = v;
				return b;
			}));
			rows.replaceChildren(...items.map((v, i) => {
				const remove = ui.button('', () => { items.splice(i, 1); render(); }, 'ow-icon-button ow-ghost');
				remove.append(icon('x', 14, 2));
				remove.setAttribute('aria-label', '移除 ' + (named.get(v) || v));
				return h('div', { class: 'ow-upstream' },
					h('span', { class: 'ow-muted ow-num' }, String(i + 1)),
					h('span', {}, h('code', {}, v), named.has(v) && h('small', {}, named.get(v))),
					remove);
			}));
			if (!items.length) rows.append(h('p', { class: 'ow-muted' }, '还没有服务器'));
		};
		const addButton = ui.button('添加', () => {
			if (add(input.value.trim())) input.value = '';
		});
		body.append(
			h('div', { class: 'ow-field' }, h('span', { class: 'ow-row' }, '服务器', h('small', {}, '按顺序使用')), rows),
			h('div', { class: 'ow-field' }, h('span', {}, '常用服务器'), presets),
			h('div', { class: 'ow-field' }, h('span', {}, '添加服务器'), h('div', { class: 'ow-inline-field' }, input, addButton),
				h('small', {}, '最多 4 个，至少保留 1 个')),
			line,
			ui.foot(
				ui.button('恢复内置', () => { items = [...builtin]; render(); }, 'ow-text'),
				ui.button('取消', () => d.close()),
				ui.button('保存', async (ev) => {
					if (!items.length) return say(line, '至少保留 1 个服务器', { control: ev.currentTarget });
					await save(items);
					d.close();
				}, 'ow-primary')),
		);
		const d = ui.dialog(title + ' DNS', body, { description: kind === 'domestic' ? '直连解析大陆域名，按顺序使用' : '解析其他域名，按顺序使用' });
		render();
	};
	const manage = onward(ui, '管理', open);
	manage.dataset.focusKey = 'dns:' + kind;
	return h('div', { class: 'ow-kv' }, h('span', { class: 'ow-label' }, h('span', {}, title), h('small', {}, note + ' · ' + summary)), manage);
}
