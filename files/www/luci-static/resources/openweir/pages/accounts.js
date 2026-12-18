import { h, icon, bytes, day, providerMark, siteLogo, planExpired } from '../dom.js';
import { t } from '../i18n.js';
import { login } from './signin.js';
import { write, logout, hostOf, refreshButton, contextMenu } from './sources.js';

export function accountsOf(sources) {
	const byAccount = new Map();
	for (const s of sources) {
		const key = (s.origin || '') + '\n' + (s.account || '');
		if (!byAccount.has(key)) byAccount.set(key, []);
		byAccount.get(key).push(s);
	}
	return [...byAccount.values()];
}
const about = (plans) => {
	const first = plans[0];
	const origin = first.origin || '';
	return {
		first, origin,
		site: first.name?.split(' · ')[0] || hostOf(origin),
		signedOut: plans.some((s) => s.login_required),
		synced: Math.max(0, ...plans.map((s) => Date.parse(s.updated_at || '') || 0)),
	};
};
export const accountLink = (plans) => '#subscriptions/account:' + encodeURIComponent(plans[0].source);
// The name 订阅 lists an account under: its provider's.
export const accountTitle = (plans) => about(plans).site;
const accountNote = ({ first, origin, signedOut }) => signedOut
	? h('span', { class: 'ow-warn-text' }, [first.account, t('需要重新登录')].filter(Boolean).join(' · '))
	: h('small', {}, [hostOf(origin), first.account].filter(Boolean).join(' · '));
const refreshAccount = async (u, a) => {
	await write(u, 'account', { source: a.first.source });
	await u.refresh();
};
function accountMenu(u, a, plans) {
	return u.menu(t('{name} 账户的操作', { name: a.site }), [
		[t('刷新'), () => refreshAccount(u, a)],
		[t('在用户中心打开'), () => window.open(a.origin + '/', '_blank', 'noopener')],
		'-',
		[t('退出登录…'), () => logout(u, a.site, plans), { danger: true }],
	]);
}

export function accountSection(u, kit, plans) {
	const a = about(plans);
	const p = plans.find((s) => s.plan?.onlineDevices != null)?.plan;
	const note = a.signedOut ? t('登录已失效，请重新登录')
		: p ? (p.deviceLimit > 0 ? t('{online} / {limit} 台设备在线', { online: p.onlineDevices, limit: p.deviceLimit }) : t('{online} 台设备在线', { online: p.onlineDevices }))
		: a.synced ? ago(a.synced) : '';
	const line = h('small', { class: 'ow-sub-line', 'data-tone': a.signedOut ? 'warn' : null, hidden: !note }, note);
	const open = h('button', { type: 'button', class: 'ow-sub-main ow-account-open' }, providerMark({ name: a.site, logo: siteLogo(a.origin) }, 28),
		h('span', { class: 'ow-sub-text' }, h('span', { class: 'ow-sub-title' }, h('strong', {}, a.first.account || a.site)), line));
	open.addEventListener('click', () => (a.signedOut ? u.go('subscriptions', 'login:' + a.first.source) : u.go('subscriptions', 'account:' + a.first.source)));
	const menu = accountMenu(u, a, plans);
	menu.hidden = true;
	const refresh = !a.signedOut && refreshButton(u, t('刷新 {name}', { name: a.site }), () => refreshAccount(u, a));
	const row = h('div', { class: 'ow-sub-row ow-account-row' }, open, h('div', { class: 'ow-actions' }, refresh, menu));
	contextMenu(row, menu);
	if (refresh) kit.accountRows.set(a.first.source, {
		name: a.site,
		busy() {
			refresh.setAttribute('aria-busy', 'true');
			line.textContent = t('刷新中…');
			line.hidden = false;
		},
		done() {
			refresh.removeAttribute('aria-busy');
			line.textContent = note;
			line.hidden = !note;
		},
	});
	return h('div', { class: 'ow-sub-cards ow-account-list', 'aria-label': a.site }, h('div', { class: 'ow-sub' }, row), ...plans.map(kit.sourceRow));
}
// With no account, 服务商 is one row to sign in: a few providers' logos stacked, their names under it.
export function signInRow(u, open) {
	const marks = h('span', { class: 'ow-provider-stack', 'aria-hidden': 'true' }, providerMark({}, 24));
	const names = h('small', { class: 'ow-sub-line' });
	const b = h('button', { type: 'button', class: 'ow-sub-main ow-signin-open' }, marks,
		h('span', { class: 'ow-sub-text' }, h('span', { class: 'ow-sub-title' }, h('strong', {}, t('登录服务商'))), names), icon('right', 14, 2));
	b.dataset.focusKey = 'sign-in';
	b.addEventListener('click', open);
	const list = (u.memory.providers ||= u.run('providers', {}).then((r) => r?.providers || []).catch(() => {
		u.memory.providers = null;
		return [];
	}));
	list.then((providers) => {
		const some = providers.slice(0, 3);
		if (!some.length) return;
		marks.replaceChildren(...some.map((p) => providerMark(p, 24)));
		names.textContent = some.map((p) => p.name).join(t('、'));
	});
	return h('div', { class: 'ow-sub-cards' }, h('div', { class: 'ow-sub' }, h('div', { class: 'ow-sub-row ow-account-row' }, b)));
}

export function accountPage(u, kit, plans) {
	const a = about(plans);
	const current = u.status.intent?.source;
	const usable = plans.filter((s) => !planExpired(s) && !s.suspended);
	const left = (s) => {
		const p = s.plan || {};
		return p.total > 0 ? p.total - (Number(p.upload) || 0) - (Number(p.download) || 0) : Infinity;
	};
	const shown = plans.find((s) => s.source === current) ||
		usable.sort((x, y) => left(y) - left(x) || (Date.parse(y.plan?.expireAt || '') || Infinity) - (Date.parse(x.plan?.expireAt || '') || Infinity))[0] ||
		[...plans].sort((x, y) => (Date.parse(y.plan?.expireAt || '') || 0) - (Date.parse(x.plan?.expireAt || '') || 0))[0];
	const relogin = () => u.go('subscriptions/login:' + a.first.source);
	const back = h('a', { class: 'ow-button ow-sm ow-back-link', href: '#subscriptions' }, icon('back', 14, 2), t('订阅'));
	const head = h('div', { class: 'ow-page-head' },
		h('div', { class: 'ow-page-title' }, back, h('div', { class: 'ow-account-head' },
			providerMark({ name: a.site, logo: siteLogo(a.origin) }, 28), h('h1', {}, a.site), accountNote(a), h('span', { class: 'ow-spacer' }), accountMenu(u, a, plans))));
	return h('div', { class: 'ow-stack ow-accounts-page' }, head,
		h('section', { class: 'ow-account', 'aria-label': a.site },
			h('div', { class: 'ow-account-body' },
				h('div', { class: 'ow-stack ow-account-col' },
					h('h3', { class: 'ow-account-label' }, t('当前订阅')),
					currentCard(u, shown, a.origin, a.signedOut && relogin, a.synced)),
				h('div', { class: 'ow-stack ow-account-col' },
					h('h3', { class: 'ow-account-label' }, t('此账户的订阅（{n}）', { n: plans.length })),
					h('div', { class: 'ow-sub-cards' }, ...plans.map(kit.sourceRow)),
					!a.signedOut && h('h3', { class: 'ow-account-label' }, t('账户与安全')),
					!a.signedOut && securityCard(u, a.site, plans)))));
}

export function signInCard(u, slot, { first = false, start = null, hide = [] } = {}) {
	const title = h('h2', { tabindex: '-1' });
	const steps = h('div', { class: 'ow-steps' });
	const backSlot = h('span');
	const mount = h('div', { class: 'ow-stack' });
	const card = h('section', { class: 'ow-signin', 'aria-label': t('登录服务商') }, h('div', { class: 'ow-modal-head' }, backSlot, h('div', {}, title, steps)), mount);
	const state = (u.memory.signin ||= {});
	state.open = true;
	const d = {
		open: true,
		providers: state.providers,
		close() {
			d.open = false;
			state.open = false;
			slot.replaceChildren();
			for (const el of hide) el.hidden = false;
		},
	};
	login(u, d, mount, {
		first,
		start,
		head: ({ title: text, at, name, back }) => {
			title.textContent = text;
			steps.replaceChildren(h('span', { 'aria-hidden': 'true' }, ...[1, 2, 3].map((i) => h('i', { class: i <= at ? 'on' : null }))),
				h('span', {}, t('第 {at} 步，共 {total} 步', { at, total: 3 }) + ' · ' + name));
			backSlot.replaceChildren();
			if (back) {
				const b = u.button('', back, 'ow-back');
				b.append(icon('back', 16, 2));
				b.setAttribute('aria-label', t('返回'));
				backSlot.append(b);
			}
			if (card.contains(document.activeElement) || !document.activeElement || document.activeElement === document.body) requestAnimationFrame(() => card.contains(document.activeElement) || title.focus({ preventScroll: true }));
		},
	});
	state.providers = undefined;
	for (const el of hide) el.hidden = true;
	slot.replaceChildren(card);
	requestAnimationFrame(() => card.scrollIntoView({ block: 'nearest' }));
}
export const signInAgain = (s) => ({ origin: s.origin, name: s.name?.split(' · ')[0] || hostOf(s.origin), logo: siteLogo(s.origin) });

function currentCard(u, s, origin, relogin, synced) {
	const p = s?.plan || {};
	const usage = s?.usage || p;
	const used = (Number(usage.upload) || 0) + (Number(usage.download) || 0);
	const total = Number(usage.total) || 0;
	const share = total > 0 ? Math.min(1, used / total) : 0;
	const expired = s && planExpired(s);
	const state = !s ? null : expired ? h('span', { class: 'ow-warn-text' }, t('已到期，续费后恢复')) : s.suspended ? h('span', { class: 'ow-warn-text' }, t('暂不可用，请到服务商处查看')) : p.trial ? h('small', {}, t('试用')) : null;
	const row = (label, value, hint) => h('div', { class: 'ow-kv' }, h('span', { class: 'ow-label' }, h('span', {}, label), hint && h('small', {}, hint)), h('span', { class: 'ow-kv-value' }, value));
	const rows = [];
	if (relogin) {
		const again = u.button(t('重新登录…'), relogin, 'ow-sm');
		rows.push(h('div', { class: 'ow-kv' }, h('span', { class: 'ow-label' }, h('span', { class: 'ow-warn-text' }, t('需要重新登录')), synced && h('small', {}, t('下面是 {time} 同步的数据', { time: day(synced) + ' ' + new Date(synced).toTimeString().slice(0, 5) }))), again));
	}
	rows.push(h('div', { class: 'ow-kv ow-plan-head' }, h('span', { class: 'ow-plan-name' }, h('strong', {}, s ? (s.name?.includes(' · ') ? s.name.slice(s.name.indexOf(' · ') + 3) : s.name) : '—'), state)));
	rows.push(row(t('本期流量'), h('span', { class: 'ow-usage' }, h('strong', { class: 'ow-num' }, total > 0 ? bytes(used) + ' / ' + bytes(total) : t('{used} · 不限流量', { used: bytes(used) })),
		total > 0 && h('span', { class: 'ow-meter' + (share >= 0.9 ? ' bad' : share >= 0.8 ? ' warn' : ''), role: 'img', 'aria-label': t('已用 {percent}%', { percent: Math.round(share * 100) }) }, h('i', { style: { width: (share * 100).toFixed(1) + '%' } })))));
	if (!relogin && p.resetMode !== undefined) rows.push(row(t('下次重置'), h('span', { class: 'ow-num' }, p.nextResetAt ? dateOf(p.nextResetAt) : t('不重置'))));
	rows.push(row(t('到期'), h('span', { class: 'ow-num' }, p.expireAt ? dateOf(p.expireAt) : t('长期有效'))));
	if (!relogin && p.onlineDevices != null)
		rows.push(row(t('设备'), h('span', { class: 'ow-num' }, p.deviceLimit > 0 ? t('{online} / {limit} 台在线', { online: p.onlineDevices, limit: p.deviceLimit }) : t('{online} 台在线 · 不限台数', { online: p.onlineDevices }))));
	if (!relogin && s && p.autoRenew != null) {
		const toggle = u.button('', async () => {
			const on = toggle.getAttribute('aria-checked') !== 'true';
			toggle.setAttribute('aria-checked', String(on));
			try {
				await write(u, 'auto_renew', { source: s.source, on });
			} catch (e) {
				toggle.setAttribute('aria-checked', String(!on));
				throw e;
			}
			await u.refresh();
		}, 'ow-switch');
		toggle.setAttribute('role', 'switch');
		toggle.setAttribute('aria-checked', String(!!p.autoRenew));
		toggle.setAttribute('aria-label', t('自动续费'));
		rows.push(row(t('自动续费'), toggle, t('到期前从服务商账户余额续费')));
	}
	if (!relogin && s) {
		const link = (text, path) => h('a', { class: 'ow-button ow-sm', href: origin + path, target: '_blank', rel: 'noopener' }, text, icon('external', 12));
		rows.push(h('div', { class: 'ow-kv ow-kv-actions' }, link(t('续费'), '/subscription?id=' + (p.id || '')), link(t('更换套餐'), '/plans')));
	}
	return h('div', { class: 'ow-card ow-kv-card' }, ...rows);
}

function securityCard(u, site, plans) {
	const link = (text, path) => h('a', { class: 'ow-button ow-sm', href: plans[0].origin + path, target: '_blank', rel: 'noopener' }, text, icon('external', 12));
	return h('div', { class: 'ow-card ow-kv-card' },
		h('div', { class: 'ow-kv' }, h('span', { class: 'ow-label' }, h('span', {}, t('用户中心')), h('small', {}, t('购买套餐、充值和订单都在服务商的用户中心'))), link(t('打开'), '/')),
		h('div', { class: 'ow-kv ow-kv-actions' }, link(t('密码与两步验证'), '/settings/security'), link(t('登录设备'), '/settings/devices')),
		h('div', { class: 'ow-kv' }, h('span', { class: 'ow-label' }, h('span', {}, t('退出登录')), h('small', {}, t('这个账户的 {n} 份订阅从路由器上移除', { n: plans.length }))),
			u.button(t('退出登录…'), () => logout(u, site, plans), 'ow-sm ow-danger-outline')));
}

function ago(at) {
	const minutes = Math.floor((Date.now() - at) / 60000);
	if (minutes < 1) return t('刚刚同步');
	if (minutes < 60) return t('{n} 分钟前同步', { n: minutes });
	if (minutes < 1440) return t('{n} 小时前同步', { n: Math.floor(minutes / 60) });
	return t('{date} 同步', { date: day(at) });
}

const dateOf = (s) => (/^\d{4}-\d{2}-\d{2}$/.test(s) ? s : day(s));
