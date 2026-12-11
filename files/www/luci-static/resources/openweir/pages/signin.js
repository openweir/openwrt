import { icon, bytes, providerMark, diagnosticMessage, segment } from '../dom.js';
import { t } from '../i18n.js';
import { write, input, field, form, importSource, date, ids, hostOf, importLater } from './sources.js';

// Signing in to a provider in three steps: choose the provider, sign in (by password or by an email
// code, then a two-factor code when the account asks for one), and choose the subscription to use.
// The steps draw into mount and name themselves through head({ title, at, name, back, description });
// d is the dialog or card they live in (close(), open). done({ chosen, sources }) ends them;
// start = { origin, name, logo } begins at the sign-in, as 重新登录 does.
export function login(u, d, mount, { head, done = null, extra = null, start = null, first = false } = {}) {
	let providers = null, failed = false, query = '', picked = null;
	const added = new Set((u.sources || []).filter((s) => s.kind === 'platform' && !s.revoked && s.origin).map((s) => s.origin));
	const cancel = () => (first ? null : u.button(t('取消'), () => d.close()));
	const listTitle = first ? t('登录服务商') : t('添加服务商');
	async function fetchList(again = false) {
		if (again) d.providers = null;
		providers = null;
		failed = false;
		choose();
		const loading = mount.querySelector('.ow-providers-loading');
		try {
			providers = await (d.providers ||= u.run('providers', {}).then((r) => r?.providers || []));
		} catch (_) {
			failed = true;
			d.providers = null;
		}
		if (d.open && loading?.isConnected) choose();
	}
	// Step 1: the built-in list with a search; those already added are dimmed. A failed list leaves
	// the address to type, with 重试.
	function choose() {
		head({ title: listTitle, at: 1, name: t('选择服务商') });
		if (failed || (providers && !providers.length)) return manual(failed);
		const manualLink = u.button(t('手动输入服务商地址'), () => manual(false), 'ow-link');
		const next = u.button(t('下一步'), () => picked && verify(new URL(picked.url).origin, picked), 'ow-primary');
		next.disabled = !picked;
		const searchBox = (disabled) => u.h('label', { class: 'ow-search ow-search-lg' }, icon('search', 14),
			u.h('input', { type: 'search', placeholder: t('搜索服务商名称或地址'), 'aria-label': t('搜索服务商名称或地址'), value: query, disabled }));
		const ways = extra ? [extra()] : first ? [u.h('div', { class: 'ow-or' }, t('没有账号也能用')), u.h('div', { class: 'ow-center' }, u.button(t('在订阅页从链接导入'), () => u.go('subscriptions/link'), 'ow-link'))] : [];
		if (!providers) {
			next.disabled = true;
			mount.replaceChildren(
				searchBox(true),
				u.h('div', { class: 'ow-providers ow-skeleton-cards', 'aria-hidden': 'true' }, u.h('i'), u.h('i'), u.h('i'), u.h('i')),
				u.h('div', { class: 'ow-row ow-providers-loading' }, u.h('span', { class: 'ow-loading' }, u.h('span', { class: 'ow-spinner ow-sm' }), t('正在获取服务商列表…')), manualLink),
				...ways,
				u.foot(cancel(), next),
			);
			return;
		}
		const grid = u.h('div', { class: 'ow-providers', role: 'radiogroup', 'aria-label': t('服务商') });
		const fillGrid = () => grid.replaceChildren(...providers
			.filter((p) => !query || (p.name + ' ' + p.url).toLowerCase().includes(query))
			.map((p) => {
				const origin = new URL(p.url).origin, done = added.has(origin);
				const card = u.h('button', { type: 'button', class: 'ow-provider', role: 'radio', 'aria-checked': String(picked === p) });
				card.append(providerMark(p, 32), u.h('strong', {}, p.name), u.h('small', { class: done ? '' : 'ow-mono' }, done ? t('已添加') : hostOf(p.url)));
				card.disabled = done;
				card.setAttribute('aria-label', done ? t('{name}（已添加）', { name: p.name }) : t('{name}，{host}', { name: p.name, host: hostOf(p.url) }));
				card.addEventListener('click', () => {
					picked = p;
					next.disabled = false;
					draw();
					grid.querySelector('[aria-checked="true"]')?.focus();
				});
				card.addEventListener('dblclick', () => next.click());
				return card;
			}));
		// One stop in the tab order, the chosen card or the first; the arrow keys pick another.
		const enabled = () => [...grid.querySelectorAll('[role="radio"]:not(:disabled)')];
		const roving = () => {
			const cards = enabled(), on = cards.find((c) => c.getAttribute('aria-checked') === 'true') || cards[0];
			for (const c of grid.querySelectorAll('[role="radio"]')) c.tabIndex = c === on ? 0 : -1;
		};
		grid.addEventListener('keydown', (e) => {
			const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
			if (!step) return;
			const cards = enabled(), at = cards.indexOf(document.activeElement);
			if (at < 0 || !cards.length) return;
			e.preventDefault();
			cards[(at + step + cards.length) % cards.length].click();
		});
		const draw = () => {
			fillGrid();
			roving();
		};
		draw();
		const search = !extra && providers.length > 4 ? searchBox(false) : null;
		search?.querySelector('input').addEventListener('input', (e) => { query = e.target.value.trim().toLowerCase(); draw(); });
		mount.replaceChildren(
			...(search ? [search] : []),
			...(extra ? [u.h('div', { class: 'ow-section-head' }, u.h('strong', {}, t('登录服务商')), u.h('small', {}, t('推荐，节点和到期时间自动同步')))] : []),
			grid,
			u.h('div', { class: 'ow-row' }, u.h('span', { class: 'ow-hint' }, extra ? '' : t('列表里没有？')), manualLink),
			...ways,
			u.foot(cancel(), next),
		);
	}
	// An address the list does not have: checked to be an OpenWeir provider before signing in.
	function manual(failure) {
		head({ title: listTitle, at: 1, name: t('服务商地址') });
		const origin = input(u, { type: 'url', required: true, placeholder: 'https://panel.example.com', autocomplete: 'url' });
		const retry = u.button(t('重试'), () => fetchList(true), 'ow-sm');
		mount.replaceChildren(
			...(failure ? [u.h('div', { class: 'ow-banner ow-sm', 'data-tone': 'warning' }, u.h('span', { class: 'ow-banner-text' }, u.h('strong', {}, t('服务商列表暂时获取不到')), u.h('br'), t('可以直接填写服务商地址')), retry)] : []),
			form(u, [field(u, t('服务商地址'), origin, t('服务商的网站或面板地址'))], t('验证服务商'), async () => {
				const url = new URL(origin.value.trim());
				if (url.protocol !== 'https:' || url.pathname !== '/' || url.search || url.hash || url.username || url.password)
					throw Error(t('请填写服务商 HTTPS 站点地址'));
				await verify(url.origin, null);
			}, { secondary: providers?.length ? u.button(t('从列表选择'), choose, 'ow-text') : null, cancel: cancel() }),
			...(extra ? [extra()] : []),
		);
		if (!extra) origin.focus();
	}
	async function verify(origin, provider) {
		const [site, methods] = await Promise.all([write(u, 'site', { origin }), write(u, 'methods', { origin }).catch(() => null)]);
		signIn(origin, { name: site.name || provider?.name || hostOf(origin), url: origin, logo: provider?.logo }, methods);
	}
	// Step 2: 密码 or 邮箱验证码, as the provider allows. A wrong password reads under it; the code is
	// sent once a minute at most.
	function signIn(origin, provider, methods, mode) {
		const back = start ? null : () => (providers?.length ? choose() : manual(failed));
		const usable = { password: methods?.password !== false, code: !!methods?.code };
		mode ||= usable.password ? 'password' : 'code';
		head({ title: t('登录「{name}」', { name: provider.name }), at: 2, name: t('登录'), back });
		const email = input(u, { type: mode === 'password' && methods?.username ? 'text' : 'email', required: true, autocomplete: 'username' });
		email.value = d.email || '';
		email.addEventListener('input', () => (d.email = email.value));
		const problem = u.h('small', { class: 'ow-field-error', role: 'alert' });
		const change = start ? null : u.button(t('更换'), back, 'ow-link');
		const picked = u.h('div', { class: 'ow-option ow-provider-picked' }, providerMark(provider, 32),
			u.h('span', {}, u.h('strong', {}, provider.name), u.h('small', { class: 'ow-mono' }, hostOf(origin))), change);
		const tabs = usable.password && usable.code
			? segment(u, t('登录方式'), [['password', t('密码')], ['code', t('邮箱验证码')]], mode, (v) => signIn(origin, provider, methods, v), { full: true })
			: null;
		const finish = async (data) => {
			if (data?.two_factor) return twoFactor(origin, provider, methods, mode);
			await plans(origin, data, email.value.trim(), () => signIn(origin, provider, methods, mode));
		};
		let controls;
		if (mode === 'password') {
			const password = input(u, { type: 'password', required: true, autocomplete: 'current-password' });
			const eye = u.button('', () => {
				const shown = password.type === 'text';
				password.type = shown ? 'password' : 'text';
				eye.setAttribute('aria-pressed', String(!shown));
			}, 'ow-eye');
			eye.append(icon('eye', 16));
			eye.setAttribute('aria-label', t('显示密码'));
			eye.setAttribute('aria-pressed', 'false');
			password.setAttribute('aria-describedby', (problem.id = 'ow-login-' + ids()));
			const forgot = u.h('a', { class: 'ow-link', href: origin + '/forgot-password', target: '_blank', rel: 'noopener' }, t('忘记密码？在服务商网站找回 ›'));
			controls = [
				field(u, methods?.username ? t('邮箱或用户名') : t('邮箱'), email),
				u.h('label', { class: 'ow-field' }, u.h('span', {}, t('密码')), u.h('span', { class: 'ow-password' }, password, eye), problem),
				u.h('div', {}, forgot),
			];
			mount.replaceChildren(picked, ...(tabs ? [tabs] : []), form(u, controls, t('登录'), async () => {
				problem.textContent = '';
				password.removeAttribute('aria-invalid');
				let data;
				try {
					data = await write(u, 'login', { origin, email: email.value.trim(), password: password.value });
				} catch (error) {
					if (error.name === 'AbortError') throw error;
					problem.textContent = diagnosticMessage(error.message);
					password.setAttribute('aria-invalid', 'true');
					return;
				}
				password.value = '';
				await finish(data);
			}, { cancel: cancel() }));
		} else {
			const code = input(u, { type: 'text', required: true, inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: methods?.otp_length || 6, placeholder: t('邮件里的 {n} 位数字', { n: methods?.otp_length || 6 }), class: 'ow-mono' });
			code.setAttribute('aria-describedby', (problem.id = 'ow-login-' + ids()));
			const sent = u.h('small', { class: 'ow-hint', role: 'status' });
			email.setAttribute('aria-label', t('邮箱'));
			const send = u.button(t('发送验证码'), async () => {
				if (!email.reportValidity()) return;
				await write(u, 'send_code', { origin, email: email.value.trim() });
				d.resendAt = Date.now() + 60000;
				sent.textContent = t('验证码已发送，60 秒后可以重新发送');
				tick();
				code.focus();
			}, 'ow-send-code');
			// 重新发送（42）: the minute after a code went out counts down on the button.
			const tick = () => {
				const left = Math.ceil(((d.resendAt || 0) - Date.now()) / 1000);
				if (!send.isConnected && left < 60) return;
				send.disabled = left > 0;
				send.textContent = left > 0 ? t('重新发送（{n}）', { n: left }) : d.resendAt ? t('重新发送') : t('发送验证码');
				if (left > 0) setTimeout(tick, 1000);
			};
			tick();
			controls = [
				u.h('div', { class: 'ow-field' }, u.h('span', {}, t('邮箱')), u.h('span', { class: 'ow-row ow-code-row' }, email, send), sent),
				u.h('label', { class: 'ow-field' }, u.h('span', {}, t('验证码')), code, problem),
			];
			mount.replaceChildren(picked, ...(tabs ? [tabs] : []), form(u, controls, t('登录'), async () => {
				problem.textContent = '';
				code.removeAttribute('aria-invalid');
				let data;
				try {
					data = await write(u, 'login', { origin, email: email.value.trim(), code: code.value.trim() });
				} catch (error) {
					if (error.name === 'AbortError') throw error;
					problem.textContent = diagnosticMessage(error.message);
					code.setAttribute('aria-invalid', 'true');
					return;
				}
				await finish(data);
			}, { cancel: cancel() }));
		}
		email.focus();
	}
	// Step 2 again when the account has two-factor sign-in: the authenticator's six digits.
	function twoFactor(origin, provider, methods, mode) {
		head({ title: t('两步验证'), at: 2, name: t('两步验证'), back: () => signIn(origin, provider, methods, mode) });
		const code = input(u, { type: 'text', required: true, inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: 6, pattern: '[0-9]{6}', class: 'ow-mono' });
		const problem = u.h('small', { class: 'ow-field-error', role: 'alert' });
		code.setAttribute('aria-describedby', (problem.id = 'ow-login-' + ids()));
		mount.replaceChildren(
			u.h('p', {}, t('这个账户开了两步验证。输入身份验证器里的 6 位验证码。')),
			form(u, [u.h('label', { class: 'ow-field' }, u.h('span', {}, t('验证码')), code, problem)], t('验证'), async () => {
				problem.textContent = '';
				code.removeAttribute('aria-invalid');
				let data;
				try {
					data = await write(u, 'verify_two_factor', { origin, code: code.value.trim() });
				} catch (error) {
					if (error.name === 'AbortError') throw error;
					problem.textContent = diagnosticMessage(error.message);
					code.setAttribute('aria-invalid', 'true');
					return;
				}
				await plans(origin, data, d.email || '', () => signIn(origin, provider, methods, mode));
			}, { cancel: cancel() }),
		);
		code.focus();
	}
	// Step 3: which of the account's subscriptions the router uses. Every one is added; one that has
	// ended has no choice and offers its renewal. 稍后 keeps the subscription in use as it is.
	async function plans(origin, data, account, back) {
		const list = data.plans || [];
		const usable = list.map((p, i) => ({ p, i })).filter(({ p }) => p.usable);
		const current = u.status.intent?.source;
		const finish = async (chosen) => {
			const sources = usable.map(({ i }) => data.sources[i]).filter((id) => id !== chosen);
			if (done) return done({ chosen, sources: [chosen, ...sources].filter(Boolean) });
			d.close();
			importLater(u, sources);
			await u.refresh();
		};
		if (!list.length) {
			head({ title: t('这个账户还没有订阅'), at: 3, name: t('选择订阅') });
			mount.replaceChildren(
				u.h('p', { class: 'ow-muted' }, account),
				u.h('p', {}, t('在服务商网站购买套餐后，账号页会自动同步；也可以在账号页手动刷新。')),
				u.foot(u.h('a', { class: 'ow-button', href: origin + '/plans', target: '_blank', rel: 'noopener' }, t('选购套餐'), icon('external', 14)), u.button(t('完成'), () => finish(null), 'ow-primary')),
			);
			return;
		}
		head({ title: t('选择要使用的订阅'), at: 3, name: t('选择订阅'), back });
		const progress = u.h('p', { role: 'status', class: 'ow-hint', hidden: true });
		const use = async (i) => {
			const id = data.sources[i];
			progress.hidden = false;
			if (!(await importSource(u, id, '', progress, undefined, undefined, undefined, d instanceof HTMLElement ? d : null))) return;
			if (id !== current) await u.write((saved) => u.run('source', { source: id, revision: saved.revision }));
			await finish(id);
		};
		// One usable and none in use yet: it is the one, used at once; a failed import leaves 使用 to try again.
		const auto = usable.length === 1 && !current;
		let picked = usable.find(({ i }) => data.sources[i] === current)?.i ?? usable[0]?.i;
		const name = 'ow-plan-' + ids();
		const rows = list.map((p, i) => {
			const used = (Number(p.upload) || 0) + (Number(p.download) || 0);
			const facts = [
				p.trial ? t('试用') : !p.usable ? (p.status === 'expired' ? t('已到期') : t('暂不可用')) : t('有效'),
				p.total > 0 ? t('已用 {used} / {total}', { used: bytes(used), total: bytes(p.total) }) : null,
				p.expireAt ? (p.usable ? t('{date} 到期', { date: date(p.expireAt).slice(0, 10) }) : date(p.expireAt).slice(0, 10)) : t('长期有效'),
			].filter(Boolean).join(' · ');
			if (!p.usable) {
				const renew = u.h('a', { class: 'ow-button ow-sm', href: origin + '/subscription?id=' + p.id, target: '_blank', rel: 'noopener' }, t('续费'), icon('external', 12));
				return u.h('div', { class: 'ow-option ow-plan-option is-off' }, u.h('span', {}, u.h('strong', {}, p.planName || t('套餐')), u.h('small', {}, facts)), renew);
			}
			const radio = input(u, { type: 'radio', name, value: String(i) });
			radio.checked = i === picked;
			radio.addEventListener('change', () => (picked = i));
			return u.h('label', { class: 'ow-option ow-plan-option' }, radio, u.h('span', {}, u.h('strong', {}, p.planName || t('套餐')), u.h('small', {}, facts)));
		});
		const later = u.button(t('稍后'), () => finish(null));
		const go = u.button(t('使用'), async () => {
			if (picked == null) return;
			go.textContent = t('导入中…');
			go.setAttribute('aria-busy', 'true');
			later.disabled = true;
			try {
				await use(picked);
			} finally {
				if (go.isConnected) {
					go.textContent = t('使用');
					go.removeAttribute('aria-busy');
					later.disabled = false;
				}
			}
		}, 'ow-primary');
		go.disabled = picked == null;
		mount.replaceChildren(
			u.h('p', { class: 'ow-muted' }, account),
			u.h('div', { class: 'ow-options', role: 'radiogroup', 'aria-label': t('选择要使用的订阅') }, ...rows),
			u.h('p', { class: 'ow-hint' }, t('账户里的订阅都会列在账号页「此账户的订阅」里，这里选现在用哪一个')),
			progress,
			u.foot(later, go),
		);
		mount.querySelector('input[type=radio]:checked')?.focus();
		if (auto) go.click();
	}
	if (start) {
		Promise.all([write(u, 'methods', { origin: start.origin }).catch(() => null)]).then(([methods]) => d.open && signIn(start.origin, start, methods));
		head({ title: t('登录「{name}」', { name: start.name }), at: 2, name: t('登录') });
		mount.replaceChildren(u.h('p', { class: 'ow-loading' }, u.h('span', { class: 'ow-spinner ow-sm' }), t('正在连接服务商…')));
		return;
	}
	fetchList();
}

