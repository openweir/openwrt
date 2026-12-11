import { h, icon, bytes, day, providerMark, siteLogo, badge, planExpired } from '../dom.js';
import { t } from '../i18n.js';
import { login } from './signin.js';
import { rowKit, write, logout, hostOf } from './sources.js';

// 账号: a section each provider account, its subscription in use and the account's others, and the
// links to the provider's site. Without an account the page is the sign-in's first step; with one,
// 添加服务商 opens the same steps under the last account.
export async function accounts(u) {
	const all = (u.sources || []).filter((s) => !s.revoked && s.kind === 'platform');
	const kit = await rowKit(u, all);
	const byAccount = new Map();
	for (const s of all) {
		const key = (s.origin || '') + '\n' + (s.account || '');
		if (!byAccount.has(key)) byAccount.set(key, []);
		byAccount.get(key).push(s);
	}
	const state = (u.memory.accounts ||= {});
	const relogin = u.detail.startsWith('login:') ? all.find((s) => s.source === u.detail.slice(6)) : null;
	const sections = [...byAccount.values()].map((plans) => accountSection(u, kit, plans));
	const head = h('div', { class: 'ow-page-head' },
		h('div', { class: 'ow-page-title' }, h('h1', {}, t('账号')),
			h('span', { class: 'ow-page-note' }, all.length ? t('服务商账户：在这里登录，看订阅的状态，续费和更换套餐在服务商网站完成') : t('还没有服务商账户'))));
	const slot = h('div', { class: 'ow-signin-slot' });
	const add = all.length && u.button(t('添加服务商'), () => open(), 'ow-add-provider');
	if (add) add.prepend(icon('plus', 16));
	// The steps, in a card of their own; closing them brings 添加服务商 back.
	function open(start = null) {
		state.adding = true;
		if (add) add.hidden = true;
		const title = h('h2', { tabindex: '-1' });
		const steps = h('div', { class: 'ow-steps' });
		const backSlot = h('span');
		const mount = h('div', { class: 'ow-stack' });
		const card = h('section', { class: 'ow-signin', 'aria-label': t('登录服务商') }, h('div', { class: 'ow-modal-head' }, backSlot, h('div', {}, title, steps)), mount);
		const d = {
			open: true,
			providers: state.providers,
			close() {
				d.open = false;
				state.adding = false;
				slot.replaceChildren();
				if (add) {
					add.hidden = false;
					add.focus();
				}
			},
		};
		login(u, d, mount, {
			first: !all.length,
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
		slot.replaceChildren(card);
		if (all.length) requestAnimationFrame(() => card.scrollIntoView({ block: 'nearest' }));
	}
	u.afterRender = () => {
		if (relogin) {
			history.replaceState(history.state, '', '#accounts');
			open({ origin: relogin.origin, name: relogin.name?.split(' · ')[0] || hostOf(relogin.origin), logo: siteLogo(relogin.origin) });
		} else if (!all.length || state.adding) open();
	};
	u.openSignIn = open;
	return h('div', { class: 'ow-stack ow-accounts-page' }, head, kit.allBanner, ...sections, add || null, slot);
}

// One account: its head and menu, the subscription in use with its usage and renewal, the account's
// subscriptions, and 账户与安全.
function accountSection(u, kit, plans) {
	const first = plans[0];
	const origin = first.origin || '';
	const site = first.name?.split(' · ')[0] || hostOf(origin);
	const signedOut = plans.some((s) => s.login_required);
	const synced = Math.max(0, ...plans.map((s) => Date.parse(s.updated_at || '') || 0));
	const current = u.status.intent?.source;
	// 当前订阅: the one in use when it is the account's, else the one with the most left.
	const usable = plans.filter((s) => !planExpired(s) && !s.suspended);
	const left = (s) => {
		const p = s.plan || {};
		return p.total > 0 ? p.total - (Number(p.upload) || 0) - (Number(p.download) || 0) : Infinity;
	};
	const shown = plans.find((s) => s.source === current) ||
		usable.sort((a, b) => left(b) - left(a) || (Date.parse(b.plan?.expireAt || '') || Infinity) - (Date.parse(a.plan?.expireAt || '') || Infinity))[0] ||
		[...plans].sort((a, b) => (Date.parse(b.plan?.expireAt || '') || 0) - (Date.parse(a.plan?.expireAt || '') || 0))[0];
	const open = (path) => window.open(origin + path, '_blank', 'noopener');
	const more = u.menu(t('{name} 账户的操作', { name: site }), [
		[t('刷新'), async () => {
			await write(u, 'account', { source: first.source });
			await u.refresh();
		}],
		[t('在用户中心打开'), () => open('/')],
		'-',
		[t('退出登录…'), () => logout(u, site, plans), { danger: true }],
	]);
	const note = signedOut
		? h('span', { class: 'ow-warn-text' }, [first.account, t('需要重新登录')].filter(Boolean).join(' · '))
		: h('small', {}, [first.account, synced && ago(synced)].filter(Boolean).join(' · '));
	const relogin = () => u.openSignIn?.({ origin, name: site, logo: siteLogo(origin) });
	return h('section', { class: 'ow-account', 'aria-label': site },
		h('div', { class: 'ow-account-head' }, providerMark({ name: site, logo: siteLogo(origin) }, 24), h('h2', {}, site), note, h('span', { class: 'ow-spacer' }), more),
		h('div', { class: 'ow-account-body' },
			h('div', { class: 'ow-stack ow-account-col' },
				h('h3', { class: 'ow-account-label' }, t('当前订阅')),
				currentCard(u, shown, origin, signedOut && relogin, synced)),
			h('div', { class: 'ow-stack ow-account-col' },
				h('h3', { class: 'ow-account-label' }, t('此账户的订阅（{n}）', { n: plans.length })),
				h('div', { class: 'ow-list' }, ...plans.map(kit.sourceRow)),
				!signedOut && h('h3', { class: 'ow-account-label' }, t('账户与安全')),
				!signedOut && securityCard(u, site, plans, open))));
}

function currentCard(u, s, origin, relogin, synced) {
	const p = s?.plan || {};
	const usage = s?.usage || p;
	const used = (Number(usage.upload) || 0) + (Number(usage.download) || 0);
	const total = Number(usage.total) || 0;
	const share = total > 0 ? Math.min(1, used / total) : 0;
	const expired = s && planExpired(s);
	const state = !s ? null : expired ? badge(t('已到期'), 'error') : s.suspended ? badge(t('暂不可用'), 'warning') : badge(p.trial ? t('试用') : t('有效'), 'success');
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

function securityCard(u, site, plans, open) {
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

// A date the provider gave: as it is when it has no time, else the day it falls on here.
const dateOf = (s) => (/^\d{4}-\d{2}-\d{2}$/.test(s) ? s : day(s));
