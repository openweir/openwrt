import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url)),
	root = path.resolve(here, '../../..');
const assets = path.resolve(process.env.OPENWEIR_UI_ASSETS || path.join(root, 'files/www/luci-static/resources/openweir'));
await fs.access(path.join(assets, 'app.js'));
// The router's region table: subconv's, at go.mod's version.
const regionTable = path.join(execFileSync('go', ['list', '-m', '-f', '{{.Dir}}', 'github.com/openweir/subconv'], { cwd: root }).toString().trim(), 'regions', 'regions.json');
const { chromium } = await import(process.env.OPENWEIR_PLAYWRIGHT || 'playwright');
const output = process.env.OPENWEIR_UI_OUTPUT || path.join(root, 'build/ui-check');
await fs.mkdir(output, { recursive: true });
// The host page stands in for LuCI's Bootstrap theme: its 48 px header and its footer, and the theme's flag on the
// root element, which follows the system unless ?light or ?dark fix it. ?plain leaves the flag out
// and paints the page dark, as a theme without the flag would. ?theme=bootstrap lays the page out as
// LuCI's Bootstrap does (cascade.css: a column of the body's padding, the 940 px container, and the
// footer pushed to the bottom by an automatic margin); ?theme=argon as Argon does (a 260 px menu
// beside the page, its header above and the footer inside the main part); with either, the plugin's
// stylesheet arrives as LuCI's view adds it, after the page is drawn.
const host =
	'<style>body{margin:0;background:#fff}html[data-darkmode=true] body,html.plain body{background:#1e1e1e}header{height:48px;background:#2f3a44}footer{padding:16px;font-size:12px;color:#888}dialog{margin:0;top:0;left:0}</style>' +
	'<script>const q=new URLSearchParams(location.search),m=matchMedia("(prefers-color-scheme: dark)");if(q.has("lang"))document.documentElement.lang=q.get("lang");if(q.has("narrow"))document.head.append(Object.assign(document.createElement("style"),{textContent:"body{overflow-y:scroll}#app{max-width:940px;margin:0 auto}"}));if(q.get("theme")==="bootstrap")document.head.append(Object.assign(document.createElement("style"),{textContent:"html{height:100%}body{box-sizing:border-box;padding:5px;min-height:100%;display:flex;flex-direction:column;overflow-y:scroll}header{height:40px}#app{width:100%;max-width:940px;margin:0 auto}footer{margin-top:auto;padding:17px calc((100% - 940px)/2) 0;border-top:1px solid #444}"}));if(q.get("theme")==="argon"){document.head.append(Object.assign(document.createElement("style"),{textContent:"body{display:flex;min-height:100vh}body>.argon-left{flex:none;width:260px;background:#5e72e4}.argon-right{flex:1;min-width:0;display:flex;flex-direction:column}header{height:66px}#app{padding:0 20px}footer{padding:12px 20px 20px;text-align:right}"}));addEventListener("DOMContentLoaded",()=>{const right=document.createElement("div");right.className="argon-right";right.append(document.querySelector("header"),document.querySelector("#app"),document.querySelector("footer"));const left=document.createElement("nav");left.className="argon-left";document.body.prepend(left,right)})}if(q.has("plain"))document.documentElement.className="plain";else{const set=()=>document.documentElement.setAttribute("data-darkmode",q.has("light")?"false":q.has("dark")?"true":String(m.matches));set();m.addEventListener("change",set)}</script><header></header>';
const html =
	'<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>OpenWeir · LuCI</title><link rel="stylesheet" href="/style.css">' + host + '<div id="app"></div><footer>Powered by LuCI</footer><script type="module">import {mount} from "/app.js";import {fixture} from "/fixture.js";const qs=new URLSearchParams(location.search);if(qs.get("theme")){document.querySelector("link[rel=stylesheet]").remove();document.head.append(Object.assign(document.createElement("link"),{rel:"stylesheet",href:"/style.css?view"}))}const f=fixture(qs.has("empty"),qs.has("bootstrap"),qs.get("state")||"");window.model=f;mount(document.querySelector("#app"),async(m,r)=>{if(window.slow)await new Promise((z)=>setTimeout(z,window.slow));return structuredClone(await f.rpc(m,r))});</script>';
const server = http.createServer(async (req, res) => {
	try {
		let url = new URL(req.url, 'http://127.0.0.1').pathname;
		if (url === '/') {
			res.setHeader('Content-Type', 'text/html;charset=utf-8');
			res.end(html);
			return;
		}
		if (url === '/favicon.ico') {
			res.writeHead(204);
			res.end();
			return;
		}
		const own = { '/fixture.js': path.join(here, 'fixture.js'), '/regions.json': regionTable }[url];
		const file = own || path.resolve(assets, '.' + url);
		if (!own && !file.startsWith(assets + path.sep)) throw Error('path');
		const data = await fs.readFile(file);
		res.setHeader(
			'Content-Type',
			url.endsWith('css') ? 'text/css' : url.endsWith('svg') ? 'image/svg+xml' : url.endsWith('json') ? 'application/json' : 'text/javascript',
		);
		res.end(data);
	} catch {
		res.writeHead(404);
		res.end();
	}
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const browser = await chromium.launch({
	executablePath: process.env.OPENWEIR_CHROME || undefined,
	headless: true,
});
// The fixture's provider sites, the account's and the one signed in to on the page, publish a logo;
// every page is served it, and nothing leaves the machine.
const providerLogo = 'https://platform.invalid/api/v1/app/logos/site/logo';
const openPage = browser.newPage.bind(browser);
browser.newPage = async (options) => {
	const page = await openPage(options);
	await page.route(/^https:\/\/[a-z0-9.-]+\.(invalid|example)\//, (route) =>
		new URL(route.request().url()).pathname === new URL(providerLogo).pathname
			? route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="#365ff5"/></svg>' })
			: route.fulfill({ status: 404, body: '' }));
	return page;
};
// The rail's pages, and the two tabs of 活动.
const rail = (page) => page.getByRole('navigation', { name: 'OpenWeir' });
async function go(page, name) {
	const link = rail(page).getByRole('link', { name, exact: true });
	await link.click();
	await rail(page).locator('a[aria-current="page"]').filter({ hasText: new RegExp('^' + name) }).waitFor();
	await page.locator('.ow-main[aria-busy=false]').waitFor();
}
// A provider account opens from its row on 订阅.
async function openAccount(page) {
	await go(page, '订阅');
	await page.locator('button.ow-account-open').first().click();
	await page.locator('.ow-accounts-page').waitFor();
	await page.locator('.ow-main[aria-busy=false]').waitFor();
}
async function tab(page, name) {
	await page.getByRole('navigation', { name: '活动' }).getByRole('link', { name, exact: true }).click();
	await page.getByRole('navigation', { name: '活动' }).locator('a[aria-current="page"]').filter({ hasText: new RegExp('^' + name + '$') }).waitFor();
	await page.locator('.ow-main[aria-busy=false]').waitFor();
}
// The settings page's kernel row: the title 内核, with the installed version or state underneath.
function kernelRow(page) {
	return page.locator('.ow-kv').filter({ has: page.locator('.ow-label > span', { hasText: /^内核$/ }) });
}
// The home page's state: the title of the map card.
function stateTitle(page, text) {
	return page.locator('.ow-map-title').filter({ hasText: new RegExp('^' + text + '$') });
}
// Waits for the map card's button to read a word; danger is the red 断开.
async function actionShows(page, text, { danger = false } = {}) {
	await page.locator('.ow-map-action' + (danger ? '.ow-map-danger' : ':not(.ow-map-danger)'))
		.filter({ hasText: new RegExp('^' + text + '$') })
		.waitFor();
}
// 快速连接, 添加订阅 and 下载内核并连接 are the map card's blue button; its picture is file's.
async function primaryAction(page, text, file) {
	await actionShows(page, text);
	await page.mouse.move(0, 0);
	await page.waitForFunction(() => {
		const button = document.querySelector('.ow-map-action.ow-map-primary');
		if (!button) return false;
		const probe = document.createElement('i');
		probe.style.color = 'var(--ow-brand)';
		button.append(probe);
		const brand = getComputedStyle(probe).color;
		probe.remove();
		return getComputedStyle(button).backgroundColor === brand && getComputedStyle(button).color === 'rgb(255, 255, 255)';
	}, null, { timeout: 5000 }).catch(() => assert.fail(text + ' is not the blue primary button'));
	await page.locator('.ow-map-card').screenshot({ path: path.join(output, file) });
}
// A row's ⋯ and an item of the menu it opens.
async function choose(page, trigger, item) {
	await trigger.click();
	const menu = page.getByRole('menu');
	await menu.getByRole('menuitem', { name: item, exact: true }).or(menu.getByRole('menuitemradio', { name: item, exact: true })).click();
}
// A subscription's row on 订阅 by its name: a tap uses it, its arrow opens its nodes, its ⋯ the rest.
const sourceRow = (page, name) => page.locator('.ow-sub').filter({ has: page.locator('.ow-sub-row .ow-sub-title > strong', { hasText: new RegExp('^' + name + '$') }) });
const rowMore = (row) => row.getByRole('button', { name: /的(更多)?操作$/ });
const rowMain = (row) => row.locator('.ow-sub-row > .ow-sub-main');
const rowLine = (row) => row.locator('.ow-sub-row .ow-sub-line');
const rowRefresh = (row) => row.locator('.ow-sub-row .ow-refresh');
// A provider's account on 订阅, its row over its subscriptions.
const accountList = (page, site) => page.locator('.ow-account-list[aria-label="' + site + '"]');
// The add page's ways in: signing in, a file, share links, then a node by hand.
async function addWay(page, name) {
	await page.locator('.ow-page-head').getByRole('button', { name: '添加', exact: true }).click();
	const add = page.locator('.ow-add-page');
	await add.waitFor();
	await add.getByRole('button', { name, exact: true }).click();
}
// The rules of the plan in use, as the router keeps them.
const planRules = (page) => page.evaluate(() => {
	const p = window.model.saved.policy;
	return p.plans.find((x) => x.id === p.plan_id).rules;
});
// A dialog sits in the middle of a wide page at 400, 480 or 600 px; on a phone it is a sheet along
// the bottom of the screen.
async function placed(dialog, viewport, width) {
	const box = await dialog.boundingBox();
	assert.ok(box, 'visible modal');
	if (viewport.width <= 650) {
		assert.ok(Math.abs(box.y + box.height - viewport.height) <= 1, 'a phone dialog sits on the bottom edge');
		assert.ok(Math.abs(box.width - viewport.width) <= 1, 'a phone dialog spans the screen');
		assert.ok(box.height <= viewport.height * 0.85 + 1, 'a sheet leaves the top of the screen');
		return;
	}
	assert.ok(Math.abs(box.x + box.width / 2 - viewport.width / 2) <= 1, 'horizontal center');
	assert.ok(Math.abs(box.y + box.height / 2 - viewport.height / 2) <= 1, 'vertical center');
	if (width) assert.equal(Math.round(box.width), width, 'dialog width');
}
// Signing in on 订阅, in place, from 添加's 登录服务商: the provider, the sign-in, then the subscription
// to use. With none in use, the account's only subscription is used at once; 稍后 keeps the one in use.
async function checkAccountSelection(page, base, { existing = false, count = 1, retry = false } = {}) {
	const query = new URLSearchParams({ scenario: 'login-' + [existing, count, retry].join('-') });
	if (!existing) query.set('empty', '');
	await page.goto(base + '/?' + query + '#subscriptions');
	await page.locator('.ow-main[aria-busy=false]').waitFor();
	await addWay(page, '登录服务商');
	const login = page.getByRole('region', { name: '登录服务商' });
	await login.getByRole('heading', { name: existing ? '添加服务商' : '登录服务商', exact: true }).waitFor();
	assert.equal(await page.locator('dialog[open]').count(), 0, 'the steps sit on the page, not in a dialog');
	// The built-in providers come first, as cards: picked, 下一步 checks the provider and signs in.
	await login.getByRole('radio', { name: /^示例服务商，/ }).click();
	await login.getByRole('button', { name: '下一步', exact: true }).click();
	await login.getByText('第 2 步，共 3 步 · 登录').waitFor();
	await login.getByLabel('邮箱', { exact: true }).fill('qa@example.invalid');
	await login.getByLabel('密码', { exact: true }).fill('fixture');
	const auto = !existing && count === 1;
	await page.evaluate(({ count, retry, hold }) => {
		window.model.controls.loginPlans = count;
		window.model.controls.failRefresh = retry;
		window.model.controls.holdImport = hold;
	}, { count, retry, hold: auto && !retry });
	const sourceWrites = () => page.evaluate(() => window.model.trace.filter((m) => m === 'source').length);
	await login.getByRole('button', { name: '登录', exact: true }).click();
	await login.getByText('第 3 步，共 3 步 · 选择订阅').waitFor();
	const radios = login.getByRole('radio');
	if (auto) {
		// The only subscription, with none in use: used at once. A failed import leaves 使用 to try again.
		if (!retry) await page.evaluate(() => window.model.controls.releaseImport());
		if (retry) {
			await login.getByText(/更新失败/).waitFor();
			await page.waitForFunction(() => !document.querySelector('.ow-signin button[aria-busy]'));
			await login.getByRole('button', { name: '使用', exact: true }).click();
		}
	} else {
		assert.equal(await radios.count(), count, 'one choice each usable subscription');
		assert.equal(await radios.first().isChecked(), true, 'the first is chosen');
		await login.getByRole('button', { name: existing ? '稍后' : '使用', exact: true }).click();
	}
	await login.waitFor({ state: 'detached' });
	await accountList(page, '本地服务商').waitFor();
	assert.equal(await page.evaluate(() => window.model.saved.source), existing ? 'p0' : 'account-plan-1', 'the subscription chosen is in use');
	assert.equal(await sourceWrites(), existing ? 0 : 1, existing ? '稍后 keeps the subscription in use' : '使用 sets the subscription');
	// The account's other subscriptions import after the page moved on.
	if (count > 1 || existing) await page.waitForFunction((id) => window.model.refreshes.some((r) => r.source === id), existing ? 'account-plan-1' : 'account-plan-2');
}
async function checkKernelPreparation(browser, base, viewport) {
	const page = await browser.newPage({ viewport });
	try {
		await page.clock.install();
		await page.goto(base + '/?empty&bootstrap');
		const setup = page.getByRole('dialog', { name: '启用全屋代理' });
		await setup.getByRole('button', { name: '详情' }).click();
		await setup.getByText('正在下载', { exact: true }).waitFor();
		await page.evaluate(() => {
			window.model.controls.saveElsewhere();
			Object.assign(window.model.kernel.bootstrap, { stage: 'failed', error: 'latest stable release unreachable' });
		});
		await page.clock.runFor(4000);
		await setup.getByText('下载失败', { exact: true }).waitFor();
		// The setup stays open through the home page's redraws.
		assert.equal(await page.locator('dialog[open]').count(), 1);
		// One button downloads the newest stable kernel; no dialog, no choices.
		await page.evaluate(() => { window.model.controls.kernelInstallError = 'GitHub release API rate limit reached'; });
		await setup.getByRole('button', { name: '重新下载' }).click();
		await setup.getByText('GitHub 查询次数已达上限，请稍后重试').waitFor();
		await page.evaluate(() => { window.model.controls.kernelInstallError = ''; });
		await setup.getByRole('button', { name: '重新下载' }).click();
		await setup.getByText('v0.1.4', { exact: true }).waitFor();
		assert.deepEqual(await page.evaluate(() => window.model.installs), [{ tag: 'openweir-v0.1.4', mode: 'double' }]);
		await page.keyboard.press('Escape');
		await page.clock.runFor(4000); // let the home page finish re-rendering after the setup closes
		const reads = () => page.evaluate(() => window.model.trace.filter((op) => op === 'kernel_read').length);
		const count = await reads();
		await page.clock.runFor(12000);
		assert.equal(await reads(), count, 'installed kernels do not poll the release status');
		await go(page, '设置');
		await kernelRow(page).getByText('当前 v0.1.4', { exact: true }).waitFor();
		await page.goto(base + '/?bootstrap#settings');
		await kernelRow(page).getByText('正在下载', { exact: true }).waitFor();
		await page.evaluate(() => {
			const kernel = window.model.kernel;
			kernel.staged = 'openweir-v0.1.5';
			kernel.bootstrap = { id: 'initial', action: 'kernel/bootstrap', stage: 'done',
				result: { staged: kernel.staged, reason: 'preflight_failed' } };
		});
		await page.clock.runFor(4000);
		await page.getByRole('button', { name: '使用 v0.1.5' }).click();
		await kernelRow(page).getByText('当前 v0.1.5', { exact: true }).waitFor();
		// Without a kernel and without a download, the page asks the router at most every 30 seconds;
		// on the home page an idle router offers 下载内核并连接.
		await page.evaluate(() => {
			const kernel = window.model.kernel;
			kernel.selected = '';
			delete kernel.staged;
			delete kernel.bootstrap;
			window.model.saved.enabled = false;
		});
		await go(page, '首页');
		await primaryAction(page, '下载内核并连接', 'map-kernel-' + viewport.width + '.png');
		await go(page, '设置');
		const kernelReads = () => page.evaluate(() => window.model.trace.filter((op) => op === 'kernel_read').length);
		const before = await kernelReads();
		await page.clock.runFor(12000);
		assert.ok(await kernelReads() <= before + 1, 'an idle router without a kernel is asked every 30 seconds');
		// Without a kernel, the storage chosen is where the download goes.
		const installs = await page.evaluate(() => window.model.installs.length);
		await page.getByRole('group', { name: '内核存储位置' }).getByRole('button', { name: '内存' }).click();
		await page.getByRole('group', { name: '内核存储位置' }).getByRole('button', { name: '内存', pressed: true }).waitFor();
		assert.equal(await page.evaluate(() => window.model.installs.length), installs, 'choosing storage without a kernel installs nothing');
		await kernelRow(page).getByRole('button', { name: '下载内核' }).click();
		await page.waitForFunction((n) => window.model.installs.length > n, installs);
		assert.equal(await page.evaluate(() => window.model.installs.at(-1).mode), 'tmp', 'the download goes where the storage row says');
	} finally { await page.close(); }
}
// Outcomes stay where they can be seen: a dialog shows a failure in its warning bar with 重试 and
// clears it on the next attempt, a toast outlives the page's next re-render, and a row's failure that
// ends after the page changed reaches a toast.
async function checkNotices(browser, base, viewport) {
	const page = await browser.newPage({ viewport });
	const errors = [];
	page.on('pageerror', (e) => errors.push(e.message));
	try {
		await page.goto(base + '/?empty&scenario=notice-dialog');
		// A list that cannot be read leaves the address to type, with a way to read it again.
		const login = page.getByRole('dialog', { name: '启用全屋代理' });
		await page.evaluate(() => { window.model.controls.providersFail = true; });
		await login.getByRole('button', { name: '下一步' }).click();
		const status = login.locator('.ow-modal-status');
		await login.locator('.ow-banner').filter({ hasText: '服务商列表暂时获取不到' }).filter({ hasText: '可以直接填写服务商地址' }).waitFor();
		await page.evaluate(() => { window.model.controls.providersFail = false; });
		await login.locator('.ow-banner').getByRole('button', { name: '重试' }).click();
		await login.getByRole('radio', { name: /^示例服务商，/ }).waitFor();
		await login.getByRole('button', { name: '手动输入服务商地址' }).click();
		await login.getByLabel('服务商地址').fill('https://platform.example');
		await page.evaluate(() => { window.model.controls.fail = { subscription_write: 'context deadline exceeded' }; });
		await login.getByRole('button', { name: '验证服务商', exact: true }).click();
		// The router's failure is a warning at the dialog's top, with 重试 running the same step.
		await status.filter({ hasText: '操作超时' }).waitFor();
		assert.equal(await status.evaluate((el) => getComputedStyle(el).color), await page.evaluate(() => {
			const probe = document.createElement('i');
			probe.style.color = 'var(--ow-warning-text)';
			document.querySelector('dialog[open]').append(probe);
			const color = getComputedStyle(probe).color;
			probe.remove();
			return color;
		}), 'a network failure reads as a warning, not in red');
		await page.evaluate(() => { delete window.model.controls.fail; });
		await status.getByRole('button', { name: '重试' }).click();
		await login.getByLabel('邮箱', { exact: true }).waitFor();
		assert.ok(await status.isHidden(), 'the next attempt clears the dialog status');
		await login.getByLabel('邮箱', { exact: true }).fill('qa@example.invalid');
		await login.getByLabel('密码', { exact: true }).fill('fixture');
		await page.evaluate(() => { window.model.controls.failRefresh = true; });
		await login.getByRole('button', { name: '登录', exact: true }).click();
		await login.getByText('第 2 步，共 3 步 · 添加订阅 · 选择订阅').waitFor();
		await login.getByText(/更新失败/).waitFor();
		await page.waitForFunction(() => !document.querySelector('dialog[open] button[aria-busy]'));
		assert.ok(await status.isHidden(), 'the import failure shows once, under the subscriptions');
		// 返回 goes back a step in the same dialog.
		await login.getByRole('button', { name: '返回' }).click();
		await login.getByText('第 2 步，共 3 步 · 添加订阅 · 登录').waitFor();
		await page.keyboard.press('Escape');
		await login.waitFor({ state: 'detached' });

		await page.goto(base + '/?scenario=notice-settings#settings');
		await page.getByRole('button', { name: '恢复默认…', exact: true }).click();
		const restore = page.getByRole('dialog', { name: '恢复默认设置？' });
		await placed(restore, viewport, 400);
		// A question has no ×: 取消 or Esc answer it.
		assert.equal(await restore.getByRole('button', { name: '关闭' }).count(), 0);
		await page.evaluate(() => document.querySelectorAll('.ow-toast').forEach((el) => (el.dataset.seen = '')));
		await restore.getByRole('button', { name: '恢复默认', exact: true }).click();
		await restore.waitFor({ state: 'detached' });
		// The outcome is a light toast, which outlives the page's next re-render.
		const restored = page.locator('.ow-toast').filter({ hasText: '已恢复默认设置' });
		await restored.waitFor();
		const settings = await page.locator('.ow-settings').elementHandle();
		await page.evaluate(() => window.dispatchEvent(new HashChangeEvent('hashchange')));
		await page.waitForFunction((el) => !el.isConnected, settings);
		assert.ok(await restored.isVisible(), 'the toast outlives the re-render');
		await restored.waitFor({ state: 'detached', timeout: 4000 });
		assert.equal(await page.locator('.ow-toast[data-tone="error"]:not([data-seen])').count(), 0, 'no failure told');

		// An update that fails after its page was left says so in a toast on the page shown.
		await page.goto(base + '/?scenario=notice-row#subscriptions');
		await page.evaluate(() => { window.model.controls.holdRefresh = true; });
		await rowRefresh(sourceRow(page, '外部订阅')).click();
		await page.waitForFunction(() => !!window.model.controls.release);
		await go(page, '设置');
		await page.getByRole('heading', { name: '故障与恢复', exact: true }).waitFor();
		await page.evaluate(() => { window.model.controls.release('subscription_empty'); });
		await page.locator('.ow-toast').filter({ hasText: '「外部订阅」没有更新' }).filter({ hasText: '订阅内容为空' }).waitFor();
		assert.deepEqual(errors, []);
	} finally { await page.close(); }
}
const overflows = (page) => page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
// Phones: at 390 px all six pills in view; at 320 the pills scroll in their strip with the page's own
// in view, and subscription names stay whole beside their node counts.
async function checkNarrowPhone(browser, base) {
	const width = 320,
		page = await browser.newPage({ viewport: { width, height: 700 }, colorScheme: 'light' });
	const errors = [];
	page.on('pageerror', (e) => errors.push(e.message));
	try {
		await page.setViewportSize({ width: 390, height: 700 });
		await page.goto(base + '/#subscriptions');
		await page.locator('.ow-sub').first().waitFor();
		const at390 = await rail(page).getByRole('link').evaluateAll((links) => links.map((a) => a.getBoundingClientRect().toJSON()));
		assert.ok(at390.length === 6 && at390.every((box) => box.left >= 0 && box.right <= 390), 'all six pills in view at 390: ' + JSON.stringify(at390.map((b) => Math.round(b.right))));
		await page.setViewportSize({ width, height: 700 });
		await page.goto(base + '/#subscriptions');
		await page.locator('.ow-sub').first().waitFor();
		const current = await rail(page).locator('a[aria-current="page"]').boundingBox();
		assert.ok(current.x >= 0 && current.x + current.width <= 320, 'the page\'s own pill is in view');
		const names = page.locator('.ow-sub-row:not(.ow-account-row) .ow-sub-title > strong');
		assert.equal(await names.count(), 5);
		assert.ok(await names.evaluateAll((els) => els.every((el) => el.scrollWidth <= el.clientWidth + 1)), 'subscription names are whole');
		// Its node list opens under a row and stays inside the screen.
		await sourceRow(page, '外部订阅').getByRole('button', { name: '展开「外部订阅」的节点' }).click();
		await sourceRow(page, '外部订阅').locator('.ow-node-row').first().waitFor();
		assert.equal(await overflows(page), false, 'horizontal overflow at 320 px');
		await page.screenshot({ path: path.join(output, '订阅-' + width + '.png'), fullPage: true });
		assert.deepEqual(errors, []);
	} finally { await page.close(); }
}
// Between a phone and a wide page, at 800 px: the rail and the pages fit, subscriptions are rows
// under their kinds, and the plan is picked from a list above it.
async function checkMiddleWidth(browser, base) {
	const width = 800,
		page = await browser.newPage({ viewport: { width, height: 900 }, colorScheme: 'light' });
	const errors = [];
	page.on('pageerror', (e) => errors.push(e.message));
	try {
		await page.goto(base + '/');
		await stateTitle(page, '全屋已保护').waitFor();
		assert.ok(await rail(page).evaluate((el) => el.getBoundingClientRect().width === 80), 'the rail keeps its width');
		assert.equal(await overflows(page), false, 'horizontal overflow on 首页');
		await page.screenshot({ path: path.join(output, '首页-' + width + '.png') });
		await go(page, '订阅');
		const groups = await page.locator('.ow-source-group').evaluateAll((els) => els.map((el) => el.getBoundingClientRect().toJSON()));
		assert.ok(groups.every((box, i) => !i || groups[i - 1].bottom <= box.top), 'the kinds of subscriptions stack');
		assert.equal(await overflows(page), false, 'horizontal overflow in 订阅');
		await page.screenshot({ path: path.join(output, '订阅-' + width + '.png'), fullPage: true });
		await go(page, '规则');
		assert.ok(await page.locator('.ow-plan-side').isHidden() && await page.getByRole('combobox', { name: '方案' }).isVisible(), 'a narrow page picks the plan from a list');
		// 新建方案 and the plan's ⋯ sit beside the list.
		const tools = page.locator('.ow-plan-pick-tools');
		assert.equal(await tools.getByRole('button', { name: /^「日常」的更多操作$/ }).count(), 1, 'the plan\'s menu sits beside the list');
		await tools.getByRole('button', { name: '新建方案' }).click();
		const naming = page.getByRole('dialog', { name: '新建方案' });
		await naming.waitFor();
		await page.keyboard.press('Escape');
		await naming.waitFor({ state: 'detached' });
		assert.equal(await overflows(page), false, 'horizontal overflow in 规则');
		await page.screenshot({ path: path.join(output, '规则-' + width + '.png'), fullPage: true });
		await openAccount(page);
		assert.equal(await overflows(page), false, 'horizontal overflow in the account');
		await page.screenshot({ path: path.join(output, '账户-' + width + '.png'), fullPage: true });
		for (const name of ['设备', '活动', '设置']) {
			await go(page, name);
			assert.equal(await overflows(page), false, 'horizontal overflow in ' + name);
			// Too narrow for the columns, each connection is a card.
			if (name === '活动')
				assert.ok(await page.locator('.ow-connections tbody tr').evaluateAll((rows) => rows.length > 0 && rows.every((r) => getComputedStyle(r).display === 'grid' && r.getBoundingClientRect().height < 220)), 'connections are cards below 1000 px');
			await page.screenshot({ path: path.join(output, name + '-' + width + '.png'), fullPage: true });
		}
		assert.deepEqual(errors, []);
	} finally { await page.close(); }
}
// In the 940 px LuCI's Bootstrap theme leaves the plugin, the home page's panel floats on the map, as
// on macOS, and the page fits the window, which loses the scrollbar the theme keeps; leaving it, its
// content holds still until the next page takes its place.
async function checkBootstrapWidth(browser, base) {
	for (const viewport of [{ width: 1440, height: 800 }, { width: 1280, height: 720 }]) {
		const page = await browser.newPage({ viewport, colorScheme: 'dark' });
		const errors = [];
		page.on('pageerror', (e) => errors.push(e.message));
		try {
			await page.goto(base + '/?narrow');
			await stateTitle(page, '全屋已保护').waitFor();
			const home = await page.evaluate(() => {
				const panel = document.querySelector('.ow-panel').getBoundingClientRect(),
					map = document.querySelector('.ow-map-card').getBoundingClientRect(),
					rail = document.querySelector('.ow-rail').getBoundingClientRect(),
					status = document.querySelector('.ow-map-status').getBoundingClientRect(),
					pane = document.querySelector('.ow-page');
				return {
					width: document.querySelector('.ow').getBoundingClientRect().width,
					beside: map.left <= rail.left && rail.right < panel.left && panel.right < status.left && panel.right < map.right,
					inside: pane.scrollHeight - pane.clientHeight,
					window: document.documentElement.scrollHeight - innerHeight,
					scrollbar: getComputedStyle(document.body).overflowY,
				};
			});
			const size = viewport.width + '×' + viewport.height;
			assert.ok(home.width === 940 && home.beside && home.inside <= 0 && home.window <= 0 && home.scrollbar === 'auto', size + ' home in 940 px: ' + JSON.stringify(home));
			await page.screenshot({ path: path.join(output, '首页-940-' + viewport.height + '.png') });
			// The state's lines stay on the map, in either language.
			for (const lang of ['zh-CN', 'en']) {
				await page.goto(base + '/?narrow&lang=' + lang);
				await page.locator('.ow-map-line').waitFor();
				const clear = await page.evaluate(() => {
					const line = document.querySelector('.ow-map-line'), map = document.querySelector('.ow-map-card').getBoundingClientRect();
					return line.getBoundingClientRect().left + line.scrollWidth <= map.right;
				});
				assert.ok(clear, size + ' ' + lang + ' the state line stays on the map');
			}
			await page.goto(base + '/?narrow');
			await stateTitle(page, '全屋已保护').waitFor();
			await page.evaluate(() => { window.slow = 300; });
			const before = await page.locator('.ow-home').boundingBox();
			await rail(page).getByRole('link', { name: '订阅', exact: true }).click();
			await page.waitForTimeout(150);
			assert.deepEqual(await page.locator('.ow-home').boundingBox(), before, size + ' the home page holds still until the next page shows');
			await page.locator('.ow-main[aria-busy=false]').waitFor();
			await page.evaluate(() => { window.slow = 0; });
			for (const name of ['规则', '活动', '订阅', '设备', '设置', '首页']) {
				await go(page, name);
				assert.ok(await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight), size + ' the window does not scroll on ' + name);
			}
			assert.deepEqual(errors, []);
		} finally { await page.close(); }
	}
}
// The map follows a drag that starts on it, not one on the panels over it, and a few seconds later
// goes back to the place. Ctrl and the wheel (a trackpad's pinch) zoom it and it springs back when let
// go; the wheel alone leaves it to the page. Each exit in use is named beside its place with its
// latency, clear of the cards over the map and of each other; two exits are framed together. A place
// names itself under the pointer.
async function checkMapMoves(browser, base) {
	const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, colorScheme: 'dark' });
	const errors = [];
	page.on('pageerror', (e) => errors.push(e.message));
	try {
		await page.goto(base);
		await stateTitle(page, '全屋已保护').waitFor();
		const land = () => page.locator('.ow-map-svg > g').first().getAttribute('transform');
		const zoom = async () => Number((await land()).match(/scale\(([\d.]+)\)/)[1]);
		const tag = page.locator('.ow-map-tag:not([hidden]):not([data-out])');
		await tag.first().waitFor();
		await page.waitForTimeout(800);
		const home = await land();
		// Every place on the map sits at its table longitude and latitude in the land's own frame, on
		// whichever copy of the world is in view.
		const table = new Map(JSON.parse(await fs.readFile(regionTable, 'utf8')).map((r) => [r.names['zh-CN'], r]));
		const drawn = await page.evaluate(() => {
			const [, cx, cy, s] = document.querySelector('.ow-map-svg > g').getAttribute('transform')
				.match(/translate\(([-\d.]+) ([-\d.]+)\) scale\(([\d.]+)\)/).map(Number);
			return { cx, cy, scale: s * 10, hits: [...document.querySelectorAll('.ow-map-hit')].map((h) => [h.dataset.label.split(' · ')[0], +h.getAttribute('cx'), +h.getAttribute('cy')]) };
		});
		const mercator = (lat) => (Math.log(Math.tan(Math.PI / 4 + (Math.max(-80, Math.min(84, lat)) * Math.PI) / 360)) * 180) / Math.PI;
		const turn = 360 * drawn.scale;
		const misplaced = drawn.hits.filter(([name, x, y]) => {
			const r = table.get(name);
			if (!r) return true;
			const across = x - drawn.cx - r.lon * drawn.scale;
			return Math.abs(across - Math.round(across / turn) * turn) > 0.3 || Math.abs(y - (drawn.cy - mercator(r.lat) * drawn.scale)) > 0.3;
		});
		assert.ok(drawn.hits.length >= 20, 'the map shows the places around the exit');
		assert.deepEqual(misplaced, [], 'each place sits where the region table puts it');
		assert.equal(await tag.count(), 1, 'one exit in use, one label');
		assert.match(await tag.textContent(), /^香港 01( · (\d+ ms|超时))?$/, 'the way out names the node in use and its latency, not a count');
		const clear = () => page.evaluate(() => {
			const box = (el) => el.getBoundingClientRect();
			const apart = (a, b) => a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top;
			const tags = [...document.querySelectorAll('.ow-map-tag:not([hidden]):not([data-out])')].map(box);
			const cards = [...document.querySelectorAll('.ow-map-status, .ow-map-panel')].map(box);
			return tags.every((t, i) => cards.every((c) => apart(t, c)) && tags.slice(i + 1).every((o) => apart(t, o)));
		});
		assert.ok(await clear(), 'the label keeps clear of the state and the switch');
		const wheel = (ctrlKey, deltaY) => page.evaluate(([ctrlKey, deltaY]) => {
			const map = document.querySelector('.ow-map'), r = map.getBoundingClientRect();
			return map.dispatchEvent(new WheelEvent('wheel', { deltaY, ctrlKey, bubbles: true, cancelable: true, clientX: r.left + r.width * 0.7, clientY: r.top + r.height / 2 }));
		}, [ctrlKey, deltaY]);
		assert.equal(await wheel(false, 120), true, 'the wheel alone is left to scroll the page');
		assert.equal(await land(), home, 'the wheel alone does not zoom the map');
		assert.equal(await wheel(true, -40), false, 'ctrl and the wheel zoom the map, not the page');
		assert.ok((await zoom()) > Number(home.match(/scale\(([\d.]+)\)/)[1]), 'the map zooms in');
		await page.waitForFunction((at) => document.querySelector('.ow-map-svg > g').getAttribute('transform') === at, home, { timeout: 3000 });
		const panel = await page.locator('.ow-map-panel').boundingBox();
		await page.mouse.move(panel.x + 12, panel.y + 12);
		await page.mouse.down();
		await page.mouse.move(panel.x + 160, panel.y + 12, { steps: 5 });
		await page.mouse.up();
		assert.equal(await land(), home, 'a drag on the frosted panel leaves the map');
		const map = await page.locator('.ow-map').boundingBox();
		const x = map.x + map.width * 0.72, y = map.y + map.height * 0.3;
		await page.mouse.move(x, y);
		await page.mouse.down();
		await page.mouse.move(x + 120, y + 40, { steps: 8 });
		await page.mouse.up();
		assert.notEqual(await land(), home, 'the map follows a drag');
		const japan = page.locator('.ow-map-hit[data-label="日本"]');
		const dot = await japan.boundingBox();
		await page.mouse.move(dot.x + dot.width / 2, dot.y + dot.height / 2);
		await page.locator('.ow-map-tip').getByText('日本', { exact: true }).waitFor();
		assert.equal(await page.locator('.ow-map-hit[data-label="香港 · 当前出口"]').count(), 1, 'the marked place names itself as the way out');
		await page.mouse.move(map.x + 4, map.y + map.height - 4);
		await page.locator('.ow-map-tip').waitFor({ state: 'hidden' });
		await page.waitForFunction((at) => document.querySelector('.ow-map-svg > g').getAttribute('transform') === at, home, { timeout: 8000 });
		await tag.first().waitFor();
		assert.ok(await clear(), 'back at its place the label is placed again, clear of the cards');
		// Another group going out through Japan lights a second exit, framed with the first.
		const groups = page.getByRole('complementary', { name: '策略组与节点' }).locator('.ow-group');
		let picked = false;
		for (let i = 1; i < (await groups.count()) && !picked; i++) {
			const group = groups.nth(i);
			const head = group.locator('.ow-group-head');
			if ((await head.getAttribute('aria-expanded')) !== 'true') await head.click();
			const choice = group.getByRole('button', { name: /^日本/ }).first();
			if (!(await choice.count())) continue;
			await choice.click();
			picked = true;
		}
		assert.ok(picked, 'a second group can go out through Japan');
		// At once, not at the next poll of the groups.
		await page.waitForFunction(() => document.querySelectorAll('.ow-map-mark').length === 2, null, { timeout: 2500 });
		await page.waitForTimeout(800);
		assert.equal(await page.locator('.ow-map-hit[data-label="日本"]').count(), 1, 'the second exit is marked, not a grey place');
		const texts = await tag.allTextContents();
		assert.equal(texts.length, 2, 'each exit is named');
		assert.match(texts[0], /^香港 01/, 'the first group\'s exit comes first');
		assert.match(texts[1], /^日本( 02)?( · (\d+ ms|超时))?$/, 'the second exit names its region or node and its latency');
		assert.ok(await clear(), 'the labels keep clear of the cards and of each other');
		const framed = await page.evaluate(() => {
			const map = document.querySelector('.ow-map').getBoundingClientRect();
			const cards = [...document.querySelectorAll('.ow-map-status, .ow-map-panel, aside.ow-panel')].map((el) => el.getBoundingClientRect());
			return [...document.querySelectorAll('.ow-map-mark')].map((el) => el.getBoundingClientRect()).every((m) =>
				m.left >= map.left && m.right <= map.right && m.top >= map.top && m.bottom <= map.bottom &&
				cards.every((c) => m.right <= c.left || c.right <= m.left || m.bottom <= c.top || c.bottom <= m.top));
		});
		assert.ok(framed, 'both exits are in view, clear of the cards and of the groups beside the map');
		assert.ok((await zoom()) <= Number(home.match(/scale\(([\d.]+)\)/)[1]), 'framing never zooms in past the default');
		assert.deepEqual(errors, []);
	} finally { await page.close(); }
}
// With LuCI in English every page reads in English: what Chinese is left is the fixture's own names of
// nodes, plans and devices. LuCI's zh_Hans reads in Chinese, as zh-CN does everywhere else.
async function checkEnglish(browser, base) {
	const fixtureText = await fs.readFile(path.join(here, 'fixture.js'), 'utf8');
	const code = fixtureText.replace(/(^|\s)\/\/.*$/gm, '$1');
	const names = [...new Set([...code.matchAll(/'((?:[^'\\\n]|\\.)*)'/g)].map((m) => m[1]).filter((s) => /[\u3400-\u9fff]/.test(s)))];
	const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
	// A name the fixture builds on, as 香港 + a number, counts only with what follows it; a provider's
	// name before its plan (示例服务商 · ) also stands alone.
	const patterns = names.flatMap((s) => (s.endsWith(' · ') ? [escape(s) + '\\S+', escape(s.slice(0, -3))] : s.endsWith(' ') ? [escape(s) + '\\S+'] : [escape(s)]));
	const data = new RegExp(patterns.sort((a, b) => b.length - a.length).join('|'), 'g');
	for (const viewport of [{ width: 1280, height: 900 }, { width: 390, height: 844 }]) {
		const page = await browser.newPage({ viewport, colorScheme: 'light' });
		const errors = [];
		page.on('pageerror', (e) => errors.push(e.message));
		try {
			for (const route of ['overview', 'rules', 'rules/groups', 'connections', 'logs', 'subscriptions', 'subscriptions/account:p0', 'devices', 'settings', 'privacy']) {
				await page.goto(base + '/?lang=en#' + route);
				await page.locator('.ow-main[aria-busy=false]').waitFor();
				// A provider's mark without its logo is the first letter of its name.
				const text = await page.evaluate(() => {
					const root = document.querySelector('.ow');
					const named = [...root.querySelectorAll('[aria-label], [title], [placeholder]')];
					const marks = [...root.querySelectorAll('.ow-provider-logo')].map((el) => el.textContent);
					const all = [root.innerText, ...named.flatMap((el) => ['aria-label', 'title', 'placeholder'].map((a) => el.getAttribute(a) || ''))].join('\n');
					return marks.reduce((left, mark) => left.replace(mark, ''), all);
				});
				const left = text.replace(data, '').match(/.*[\u3400-\u9fff\u3000-\u303f\uff00-\uffef].*/g);
				assert.equal(left, null, viewport.width + ' ' + route + ' keeps Chinese of its own: ' + JSON.stringify(left));
				await page.screenshot({ path: path.join(output, 'en-' + route.replace('/', '-') + '-' + viewport.width + '.png'), fullPage: viewport.width < 650 });
			}
			assert.deepEqual(await rail(page).getByRole('link').allInnerTexts().then((all) => all.map((x) => x.replace(/\d+$/, '').trim())), ['Home', 'Rules', 'Activity', 'Subscriptions', 'Devices', 'Settings']);
			const crowded = await rail(page).getByRole('link').evaluateAll((links, pills) => links.filter((a, i) => {
				const box = a.getBoundingClientRect(), next = links[i + 1]?.getBoundingClientRect();
				const count = a.querySelector('.ow-count')?.getBoundingClientRect();
				return a.scrollWidth > a.clientWidth || (count && count.right > box.right + 1) || (pills && next && box.right > next.left);
			}).map((a) => a.textContent.trim()), viewport.width <= 650);
			assert.deepEqual(crowded, [], viewport.width + ' the English names and counts fit their tabs');
			await page.goto(base + '/?lang=zh_Hans#overview');
			await rail(page).getByRole('link', { name: '首页', exact: true }).waitFor();
			assert.deepEqual(errors, []);
		} finally { await page.close(); }
	}
}
// A wide screen adds columns rather than stretching a row: the home page's map fills the screen,
// subscriptions sit side by side, rule sets are tiles beside a 560 column of custom rules, devices are
// cards, connections show their rate, traffic and duration, which sort, and a connection's details sit
// beside the table instead of over it.
async function checkWide(browser, base) {
	const viewport = { width: 2560, height: 1440 };
	const page = await browser.newPage({ viewport, colorScheme: 'dark' });
	const errors = [];
	page.on('pageerror', (e) => errors.push(e.message));
	const boxes = (selector) => page.locator(selector).evaluateAll((els) => els.map((el) => el.getBoundingClientRect().toJSON()));
	try {
		await page.goto(base + '/');
		await stateTitle(page, '全屋已保护').waitFor();
		const [panel] = await boxes('.ow-panel');
		assert.equal(Math.round(panel.width), 400, 'the policy panel widens on a wide screen');
		const [map] = await boxes('.ow-map-card');
		assert.ok(map.bottom <= viewport.height && map.height > 1200, 'the map fills the screen');
		assert.ok(map.left < panel.left && panel.right < map.right, 'the panel floats on the map');
		await page.screenshot({ path: path.join(output, '首页-2560.png') });
		await go(page, '订阅');
		const kinds = await boxes('.ow-source-group');
		const [pane] = await boxes('.ow-page');
		assert.ok(kinds.length === 3 && kinds.every((box) => Math.round(box.width) === 720 && Math.abs(box.left + box.width / 2 - (pane.left + pane.width / 2)) < 40), 'the subscriptions are one column in the middle');
		await page.screenshot({ path: path.join(output, '订阅-2560.png') });
		await go(page, '规则');
		const [plansColumn] = await boxes('.ow-plan-side');
		const [planColumn] = await boxes('.ow-plan-main');
		assert.ok(Math.round(plansColumn.width) === 280 && plansColumn.right <= planColumn.left && Math.abs(plansColumn.top - planColumn.top) < 1, 'the plans sit in a 280 column beside the plan');
		await page.screenshot({ path: path.join(output, '规则-2560.png') });
		await go(page, '设备');
		const cards = await boxes('.ow-device');
		assert.ok(cards.length === 2 && Math.abs(cards[0].top - cards[1].top) < 1 && cards.every((box) => box.width >= 320), 'devices are cards side by side');
		assert.deepEqual(await page.locator('.ow-device-seen').allTextContents(), ['今日 6.8 GB', '今日 0 B'], 'each device shows its traffic since midnight');
		const card = page.locator('.ow-device').first();
		const [edge, arrow, way] = [await card.boundingBox(), await card.locator('.ow-device-row > button').boundingBox(), await card.locator('.ow-device-way').boundingBox()];
		assert.ok(Math.abs(arrow.x + arrow.width - (way.x + way.width)) <= 1 && Math.abs(edge.x + edge.width - 16 - (arrow.x + arrow.width)) <= 1, 'a card\'s arrow and way end at its right edge');
		await page.screenshot({ path: path.join(output, '设备-2560.png') });
		await go(page, '活动');
		const head = await page.locator('.ow-connections thead th').allTextContents();
		assert.deepEqual(head, ['时间', '设备', '目标', '策略组', '出口', '命中规则', '速率', '流量', '时长', '结果', '关闭']);
		assert.equal(await page.locator('.ow-connections tbody tr').filter({ hasText: 'media.example:443' }).locator('td[data-column="rate"]').textContent(), '↓ 2.1 MB/s');
		// The rate, traffic and duration heads sort, the largest first; the list beside them waits.
		assert.ok(await page.getByRole('combobox', { name: '排序' }).isHidden(), 'the heads sort where they show');
		const order = () => page.locator('.ow-connections tbody tr td:nth-child(3)').allInnerTexts().then((all) => all.map((x) => x.split(/\s/)[0]));
		await page.locator('.ow-connections thead').getByRole('button', { name: '流量' }).click();
		await page.locator('.ow-connections thead th[aria-sort="descending"]').filter({ hasText: '流量' }).waitFor();
		assert.deepEqual((await order()).slice(0, 3), ['media.example:443', 'www.baidu.com:443', 'play.googleapis.cn:443'], 'the most traffic first');
		await page.evaluate(() => window.model.controls.rate('c-cn', 9 * 2 ** 20));
		await page.locator('.ow-connections thead').getByRole('button', { name: '速率' }).click();
		await page.waitForFunction(() => document.querySelector('.ow-connections tbody tr td:nth-child(3)')?.textContent.startsWith('www.baidu.com'), null, { timeout: 12000 });
		await page.locator('.ow-connections thead').getByRole('button', { name: '速率' }).click();
		await page.waitForFunction(() => !document.querySelector('.ow-connections thead th[aria-sort]'));
		const cell = page.locator('.ow-connections tbody tr').filter({ hasText: 'media.example:443' });
		assert.equal(await cell.locator('td[data-column="traffic"]').textContent(), '↓ 412 MB');
		const trafficOf = (target) => page.locator('.ow-connections tbody tr').filter({ hasText: target }).locator('td[data-column="traffic"]').textContent();
		assert.equal(await trafficOf('www.baidu.com:443'), '↑ 2 MB', 'an upload-heavy connection shows what it sent');
		assert.equal(await trafficOf('video.example:443'), '—', 'a refused connection carried nothing');
		// The traffic follows the core's counters through the polls, and the focus stays on its row.
		await cell.focus();
		await page.evaluate(() => window.model.controls.grow(100 * 2 ** 20));
		await cell.locator('td[data-column="traffic"]').filter({ hasText: '↓ 512 MB' }).waitFor({ timeout: 6000 });
		assert.ok(await cell.evaluate((row) => row === document.activeElement), 'a poll keeps the focus on its row');
		await cell.click();
		const drawer = page.getByRole('dialog', { name: '连接详情' });
		await drawer.getByText('为这个目标添加规则').waitFor();
		const [table] = await boxes('.ow-records');
		const [side] = await boxes('.ow-drawer');
		assert.ok(table.right <= side.left && Math.round(side.width) === 440, 'details sit beside the table at 440');
		await page.screenshot({ path: path.join(output, '活动-2560.png') });
		await go(page, '设置');
		const settingGroups = await boxes('.ow-set-group');
		const [settingsPane] = await boxes('.ow-page');
		assert.ok(settingGroups[1].top > settingGroups[0].bottom && settingGroups.every((box) => Math.round(box.width) === 720 && Math.abs(box.left + box.width / 2 - (settingsPane.left + settingsPane.width / 2)) < 40), 'settings are one column in the middle');
		await page.screenshot({ path: path.join(output, '设置-2560.png') });
		assert.equal(await overflows(page), false);
		assert.deepEqual(errors, []);
	} finally { await page.close(); }
}
// The plugin draws no page of its own, and takes light or dark from LuCI's theme: the theme's flag
// first, else the colour the theme paints behind it, else the system.
async function checkTheme(browser, base) {
	const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, colorScheme: 'dark' });
	try {
		const scheme = () => page.locator('.ow').getAttribute('data-scheme');
		await page.goto(base + '/?light');
		await stateTitle(page, '全屋已保护').waitFor();
		assert.equal(await scheme(), 'light', 'the theme\'s flag wins over the system');
		assert.equal(await page.locator('.ow').evaluate((el) => getComputedStyle(el).backgroundColor), 'rgba(0, 0, 0, 0)', 'the plugin has no background of its own');
		await page.emulateMedia({ colorScheme: 'light' });
		await page.goto(base + '/?dark');
		await stateTitle(page, '全屋已保护').waitFor();
		assert.equal(await scheme(), 'dark');
		await page.goto(base + '/?plain');
		await stateTitle(page, '全屋已保护').waitFor();
		assert.equal(await scheme(), 'dark', 'a theme without the flag is read by its colour');
		await page.goto(base + '/');
		await stateTitle(page, '全屋已保护').waitFor();
		assert.equal(await scheme(), 'light');
		await page.emulateMedia({ colorScheme: 'dark' });
		await page.waitForFunction(() => document.querySelector('.ow').dataset.scheme === 'dark');
		// Cards are a translucent neutral over the theme in the dark.
		await openAccount(page);
		assert.equal(await page.locator('.ow-kv-card').first().evaluate((el) => getComputedStyle(el).backgroundColor), 'rgba(255, 255, 255, 0.04)');
		// The accents are the web apps' blues, as Kumo draws them: the current page a neutral highlight
		// with its icon in the link blue.
		const current = page.locator('.ow-rail a[aria-current="page"]');
		assert.equal(await current.locator('.ow-icon').evaluate((el) => getComputedStyle(el).color), 'rgb(81, 162, 255)');
		assert.match(await current.evaluate((el) => getComputedStyle(el).backgroundColor), /^(rgba\(228, 229, 233, 0\.1\)|color\(srgb 0\.894118 0\.898039 0\.913725 \/ 0\.1\))$/);
		await page.emulateMedia({ colorScheme: 'light' });
		await page.waitForFunction(() => document.querySelector('.ow').dataset.scheme === 'light');
		assert.equal(await current.locator('.ow-icon').evaluate((el) => getComputedStyle(el).color), 'rgb(54, 95, 245)');
	} finally { await page.close(); }
}
// A provider's own logo heads its plans: on 首页 as tall as the two lines beside it, on 订阅 on its
// account's row. Its initial stands in while its site has none.
async function checkProviderLogo(browser, base) {
	const logo = providerLogo;
	const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, colorScheme: 'light' });
	try {
		await page.goto(base);
		await stateTitle(page, '全屋已保护').waitFor();
		const head = page.locator('.ow-panel-head');
		await page.waitForFunction((src) => document.querySelector('.ow-panel-head .ow-provider-logo img')?.src === src && document.querySelector('.ow-panel-head .ow-provider-logo img').naturalWidth > 0, logo);
		const mark = await head.locator('.ow-provider-logo').boundingBox(), lines = await head.locator('.ow-panel-title').boundingBox();
		assert.ok(Math.abs(mark.height - lines.height) <= 2 && Math.abs(mark.y - lines.y) <= 2, 'the logo is as tall as the lines beside it: ' + JSON.stringify([mark, lines]));
		assert.equal(await head.locator('.ow-provider-logo').evaluate((el) => getComputedStyle(el).backgroundColor), 'rgba(0, 0, 0, 0)', 'a logo has no square behind it');
		await go(page, '订阅');
		const group = accountList(page, '示例服务商').locator('.ow-account-open .ow-provider-logo img');
		await group.waitFor();
		assert.equal(await group.getAttribute('src'), logo);
	} finally { await page.close(); }
	const bare = await browser.newPage({ viewport: { width: 1280, height: 900 }, colorScheme: 'light' });
	try {
		await bare.route(logo, (route) => route.fulfill({ status: 404, contentType: 'application/json', body: '{}' }));
		await bare.goto(base);
		await stateTitle(bare, '全屋已保护').waitFor();
		await bare.locator('.ow-panel-head .ow-provider-logo').filter({ hasText: /^示$/ }).waitFor();
	} finally { await bare.close(); }
}
// The home page in the dark scheme, connected: 断开 is the neutral button with the dark scheme's red
// text, and no text in the map card is drawn in the colour behind it.
async function checkDarkOverview(browser, base) {
	const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
	const errors = [];
	page.on('pageerror', (e) => errors.push(e.message));
	try {
		await page.emulateMedia({ colorScheme: 'dark' });
		await page.goto(base);
		await stateTitle(page, '全屋已保护').waitFor();
		await actionShows(page, '断开', { danger: true });
		const fill = await page.locator('.ow-map-action').evaluate((el) => {
			// A custom property computes to its text; a probe inside the button resolves it as a colour.
			const resolve = (value) => {
				const probe = document.createElement('i');
				probe.style.color = value;
				el.append(probe);
				const color = getComputedStyle(probe).color;
				probe.remove();
				return color;
			};
			const style = getComputedStyle(el);
			return {
				dark: el.closest('.ow').dataset.scheme === 'dark',
				background: style.backgroundColor,
				color: style.color,
				base: resolve('var(--ow-frost-button)'),
				red: resolve('var(--ow-danger-text)'),
				blur: getComputedStyle(el.closest('.ow-map-panel')).backdropFilter,
			};
		});
		assert.ok(fill.dark, 'the page renders in the dark scheme');
		assert.equal(fill.background, fill.base, 'the connected button keeps the neutral fill');
		assert.equal(fill.color, fill.red, 'the connected button reads in the dark scheme\'s red text');
		assert.match(fill.blur, /blur/, 'the panel over the map is frosted');
		const clashes = await page.locator('.ow-map-card').evaluate((hero) => {
			const behind = (el) => {
				for (let node = el; node; node = node.parentElement) {
					const color = getComputedStyle(node).backgroundColor;
					if (color !== 'rgba(0, 0, 0, 0)' && color !== 'transparent') return color;
				}
				return '';
			};
			return [...hero.querySelectorAll('*')]
				.filter((el) => el.getClientRects().length && [...el.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && n.textContent.trim()))
				.map((el) => [el.textContent.trim(), getComputedStyle(el).color, behind(el)])
				.filter(([, color, background]) => color === background);
		});
		assert.deepEqual(clashes, [], 'map card text drawn in the colour behind it');
		await page.screenshot({ path: path.join(output, 'overview-dark-1280.png') });
		for (const [name, file] of [['规则', 'rules'], ['活动', 'activity'], ['订阅', 'subscriptions'], ['设备', 'devices'], ['设置', 'settings']]) {
			await go(page, name);
			await page.screenshot({ path: path.join(output, file + '-dark-1280.png'), fullPage: true });
		}
		assert.deepEqual(errors, []);
	} finally { await page.close(); }
}
// Advance the browser clock through ten minutes of normal home page polling.
// Measuring the document and the map card catches cumulative layout growth that
// a screenshot taken immediately after mount does not show.
async function checkOverviewPolling(page, base, width) {
	await page.clock.install();
	await page.goto(base);
	await stateTitle(page, '全屋已保护').waitFor();
	const metrics = () => page.evaluate(() => ({
		document: document.documentElement.scrollHeight,
		scrollY: window.scrollY,
		paneY: document.querySelector('.ow-page').scrollTop,
		hero: document.querySelector('.ow-map-card').getBoundingClientRect().height,
		panel: document.querySelector('.ow-panel').getBoundingClientRect().height,
		maps: document.querySelectorAll('.ow-map-svg').length,
		polls: window.model.trace.filter((x) => x === 'traffic').length,
		groups: window.model.trace.filter((x) => x === 'groups').length,
	}));
	await page.clock.runFor(5000);
	await page.evaluate(() => {
		window.scrollTo(0, document.documentElement.scrollHeight / 2);
		const pane = document.querySelector('.ow-page');
		pane.scrollTop = pane.scrollHeight / 2;
	});
	const first = await metrics();
	for (let i = 0; i < 10; i++) {
		await page.clock.runFor(60000);
		const state = await metrics();
		assert.equal(state.document, first.document, 'LuCI document grows across polls');
		assert.equal(state.scrollY, first.scrollY, 'polling moves the scroll position');
		assert.equal(state.paneY, first.paneY, 'polling moves the page in its frame');
		assert.equal(state.hero, first.hero, 'the map card changes height across polls');
		assert.equal(state.panel, first.panel, 'the policy panel changes height across polls');
		assert.equal(state.maps, 1, 'the map accumulates SVG elements');
		assert.ok(state.polls >= first.polls + 20 * (i + 1), 'live data was actually refreshed');
		assert.ok(state.groups >= first.groups + 10 * (i + 1), 'the groups were actually refreshed');
	}
	for (const [phase, heading] of [['protected', '故障保护中'], ['fail_open', '已回退直连'], ['direct', '连接中…'], ['running', '全屋已保护']]) {
		await page.evaluate((phase) => { window.model.controls.phase = phase; }, phase);
		await page.clock.runFor(3500);
		await stateTitle(page, heading).waitFor();
		// A fault keeps the proxy on: the red 断开. Asked to proxy, a router still reporting direct has
		// yet to take up the start, so the card reads 连接中… and its button 取消.
		if (phase === 'direct') await actionShows(page, '取消');
		else await actionShows(page, '断开', { danger: true });
		assert.equal((await metrics()).hero, first.hero, 'fault and stop states keep the card height');
		if (phase === 'protected') {
			await page.getByText('代理流量已暂停，等待内核恢复').waitFor();
			await page.screenshot({ path: path.join(output, 'fault-protection-' + width + '.png') });
		}
	}
	// The service's problem reads under the status line, with a way to the log, not above the page.
	await page.evaluate(() => document.querySelectorAll('.ow-toast').forEach((el) => (el.dataset.seen = '')));
	await page.evaluate(() => {
		window.model.controls.phase = 'fail_open';
		window.model.controls.problem = 'network takeover blocked by: service openclash';
	});
	await page.clock.runFor(3500);
	await stateTitle(page, '已回退直连').waitFor();
	const problem = page.locator('.ow-map-status [role=alert]');
	await problem.filter({ hasText: '仍有无法自动处理的冲突：服务 OpenClash' }).waitFor();
	await page.locator('.ow-map-status').getByRole('button', { name: '查看日志' }).waitFor();
	await actionShows(page, '断开', { danger: true });
	assert.equal(await page.locator('.ow-map-action').getAttribute('aria-describedby'), await problem.getAttribute('id'));
	assert.equal(await page.locator('.ow-toast[data-tone="error"]:not([data-seen])').count(), 0, 'the problem is not repeated in a toast');
	await page.screenshot({ path: path.join(output, 'service-problem-' + width + '.png') });
	// The router's retries clear the problem while they start again and set it when they fail: the
	// same problem back in a new line shows without being read out again.
	const announced = await problem.elementHandle();
	await page.evaluate(() => {
		window.model.controls.phase = 'starting';
		delete window.model.controls.problem;
	});
	await page.clock.runFor(3500);
	await stateTitle(page, '连接中…').waitFor();
	await page.evaluate(() => document.querySelectorAll('.ow-toast').forEach((el) => (el.dataset.seen = '')));
	await page.evaluate(() => {
		window.model.controls.phase = 'fail_open';
		window.model.controls.problem = 'network takeover blocked by: service openclash';
	});
	await page.clock.runFor(3500);
	await stateTitle(page, '已回退直连').waitFor();
	const retold = page.locator('.ow-map-status > .ow-map-problem');
	await retold.filter({ hasText: '仍有无法自动处理的冲突：服务 OpenClash' }).waitFor();
	assert.ok(await announced.evaluate((line) => !line.isConnected), 'the problem is in a new line');
	assert.equal(await retold.getAttribute('role'), 'status', 'an unchanged problem is not announced again');
	await page.evaluate(() => {
		window.model.controls.phase = null;
		delete window.model.controls.problem;
	});
	await page.clock.runFor(3500);
	await stateTitle(page, '全屋已保护').waitFor();
	assert.equal(await problem.textContent(), '');
}
// The pending count on 订阅, a device's way and its records, a rule added from a connection, the hit
// test, the speed test's progress, paused logs, the takeover's repair, custom groups with their
// in-place deletion, the providers already added, and the setup's connect.
// What holds still and what follows: the map drawn once, whole regions, menus that go with
// their rows, two quick changes both kept, a failed choice put back, filters kept through polls, the
// DNS list in order, and no false or null on any page.
async function checkSteadiness(browser, base) {
	const viewport = { width: 1280, height: 900 };
	const page = await browser.newPage({ viewport, colorScheme: 'light' });
	const errors = [];
	page.on('pageerror', (e) => errors.push(e.message));
	try {
		await page.goto(base);
		await stateTitle(page, '全屋已保护').waitFor();
		const panel = page.getByRole('complementary', { name: '策略组与节点' });
		// The land is built once; a new size only moves it.
		const land = await page.locator('.ow-map-land').first().elementHandle();
		await page.setViewportSize({ width: 1180, height: 900 });
		await page.waitForTimeout(400);
		await page.setViewportSize(viewport);
		await page.waitForTimeout(400);
		assert.ok(await land.evaluate((el) => el.isConnected), 'the map keeps its land through a resize');
		// No page prints a value that is not there. Each fills the screen between LuCI's header and
		// footer and scrolls inside it, without a scrollbar of the page's own.
		for (const name of ['首页', '规则', '活动', '订阅', '设备', '设置']) {
			await go(page, name);
			assert.doesNotMatch(await page.locator('.ow-main').innerText(), /\b(false|null|undefined|NaN)\b/, 'literal value on ' + name);
			const fit = await page.evaluate(() => ({
				page: document.documentElement.scrollHeight,
				frame: document.querySelector('.ow-frame').getBoundingClientRect().bottom,
				footer: document.querySelector('footer').getBoundingClientRect().top,
			}));
			assert.ok(fit.page <= viewport.height && Math.abs(fit.frame - fit.footer) <= 1, name + ' fills the space between header and footer: ' + JSON.stringify(fit));
		}
		// An open region lists all its nodes, the chosen one among them, with no 显示更多; no open region is
		// left empty and a closed one shows none. A region of one node is that node's row.
		await page.evaluate(() => {
			const m = window.model;
			m.controls.addNodes(14);
			m.choices['local:watch'] = { state: 'applied', saved: 'node:' + '113'.padStart(32, '0'), applied: 'node:' + '113'.padStart(32, '0') };
		});
		await go(page, '首页');
		await panel.getByRole('button', { name: /^香港 15 [^个]/ }).waitFor();
		assert.equal(await panel.getByRole('button', { name: /^香港 15 [^个]/ }).getAttribute('aria-pressed'), 'true', 'the chosen node shows');
		assert.equal(await panel.getByRole('button', { name: /^显示更多/ }).count(), 0, 'no 显示更多 under a region');
		await panel.getByRole('button', { name: /^香港 10 [^个]/ }).waitFor();
		const layout = await panel.locator('.ow-group.is-open').first().evaluate((g) => [...g.children].map((el) =>
			el.classList.contains('ow-region-row') ? 'region:' + el.querySelector('.ow-disclose').getAttribute('aria-expanded')
				: el.classList.contains('ow-lone') ? 'lone' : el.classList.contains('ow-node-row') ? 'node' : 'other'));
		layout.forEach((item, i) => {
			if (item === 'region:true') assert.equal(layout[i + 1], 'node', 'an open region shows nodes');
			if (item === 'region:false') assert.notEqual(layout[i + 1], 'node', 'a closed region shows none');
		});
		assert.ok(layout.includes('region:true') && layout.filter((item) => item === 'lone').length === 3, 'a region of many nodes has its row, one of one node is that node: ' + layout);
		assert.equal(await panel.getByText('1 个节点', { exact: true }).count(), 0, 'no region row of one node');
		// Its row chooses the whole region; its chevron only opens and closes it.
		await panel.getByRole('button', { name: '收起香港的节点' }).first().click();
		await panel.getByRole('button', { name: /^香港 15 [^个]/ }).waitFor({ state: 'detached' });
		await panel.getByRole('button', { name: /^香港 15 个节点/ }).first().click();
		await page.waitForFunction(() => Object.values(window.model.choices).some((c) => c.follow === 'HK' || c.saved === 'region:HK'));
		await panel.getByRole('button', { name: /^香港 15 个节点/, pressed: true }).first().waitFor();
		// The panel has no sort, no + and no group menus: groups are made and edited on 规则.
		for (const name of ['节点排序', '新建本地策略组', /的(更多)?操作$/, /^测速 /])
			assert.equal(await panel.getByRole('button', { name }).count(), 0, 'no ' + name + ' on the panel');
		// Two changes made one after another are both kept, the second on the revision the first made.
		await go(page, '设备');
		const tv = page.locator('.ow-device').filter({ hasText: '客厅电视' });
		const pc = page.locator('.ow-device').filter({ hasText: '工作电脑' });
		await choose(page, tv.getByRole('button', { name: '客厅电视 的去向：默认（代理）' }), '只让这台设备直连');
		await choose(page, pc.getByRole('button', { name: '工作电脑 的去向：默认（代理）' }), '只让这台设备直连');
		await page.waitForFunction(() => window.model.saved.policy.devices?.length === 2, null, { timeout: 8000 });
		await page.evaluate(() => { window.model.saved.policy = { ...window.model.saved.policy, devices: [] }; window.model.saved.revision++; });
		// A choice the router refuses goes back to the one in use.
		await go(page, '设置');
		const bypass = page.getByRole('group', { name: '区域绕过' });
		const chosen = () => bypass.locator('[aria-pressed="true"]').textContent();
		const before = await chosen();
		await page.evaluate(() => { window.model.controls.fail = { save_network: 'permission denied' }; });
		await bypass.getByRole('button', { name: before === '绕过大陆' ? '关闭' : '绕过大陆' }).click();
		await page.locator('.ow-feedback').filter({ hasText: /./ }).first().waitFor();
		assert.equal(await chosen(), before, 'a refused choice goes back');
		await page.evaluate(() => { delete window.model.controls.fail; });
		// Only the field that changed is sent.
		await page.getByRole('switch', { name: 'DNS 保护' }).click();
		await page.waitForFunction(() => window.model.controls.network);
		assert.deepEqual(Object.keys(await page.evaluate(() => window.model.controls.network)), ['dns']);
		// The DNS list in order: the combobox adds a common server, the grip moves it up.
		await page.locator('.ow-kv').filter({ hasText: '国内域名' }).getByRole('button', { name: '管理' }).click();
		const dns = page.getByRole('dialog', { name: '国内域名 DNS' });
		const field = dns.getByRole('combobox', { name: '添加 DNS 服务器' });
		await field.click();
		await dns.getByRole('option', { name: /^阿里 DoT/ }).click();
		const order = () => dns.locator('.ow-upstream code').allTextContents();
		assert.equal((await order()).at(-1), 'tls://223.5.5.5');
		await dns.getByRole('button', { name: /^调整 阿里 DoT 的顺序/ }).press('ArrowUp');
		assert.equal((await order()).at(-2), 'tls://223.5.5.5', 'the arrow key moves a server up');
		await field.fill('tls://dns.example.net');
		await dns.getByRole('option', { name: /^使用输入的地址/ }).waitFor();
		await field.press('Escape');
		assert.equal(await dns.isVisible(), true, 'Esc closes the list, not the dialog');
		const saving = await order();
		await dns.getByRole('button', { name: '保存' }).click();
		await dns.waitFor({ state: 'detached' });
		assert.deepEqual(await page.evaluate(() => window.model.controls.network), { dns_domestic: saving });
		// A plan that ran out says so, and points to renewing instead of a retry that must fail.
		await page.evaluate(() => {
			const s = window.model.sources[0];
			Object.assign(s, { last_failure: 'update_failed', plan: { ...s.plan, status: 'expired', expireAt: '2026-11-01T00:00:00Z' } });
			s.generation++;
		});
		await openAccount(page);
		const plan = sourceRow(page, '标准套餐');
		await rowLine(plan).filter({ hasText: '套餐已到期，续费后再更新' }).waitFor();
		await rowMore(plan).click();
		assert.deepEqual((await page.getByRole('menu').getByRole('menuitem').allTextContents()).slice(0, 2), ['测速', '续费'], 'an expired plan offers 续费 in place of 更新');
		await page.keyboard.press('Escape');
		await page.locator('.ow-kv-card').first().locator('.ow-plan-name').getByText('已到期，续费后恢复', { exact: true }).waitFor();
		await go(page, '首页');
		// The node search redraws once the typing pauses, not at every key.
		await page.evaluate(() => {
			window.__redraws = 0;
			new MutationObserver(() => window.__redraws++).observe(document.querySelector('.ow-group-list'), { childList: true });
		});
		await panel.getByRole('searchbox', { name: '搜索国家、城市或节点' }).pressSequentially('香港 0', { delay: 30 });
		await page.waitForTimeout(500);
		assert.ok(await page.evaluate(() => window.__redraws) <= 2, 'typing redraws the panel once it pauses');
		// The activity filters keep their options through the polls.
		await go(page, '活动');
		const option = await page.getByRole('combobox', { name: '设备' }).locator('option').nth(1).elementHandle();
		await page.evaluate(() => window.model.controls.grow(2 ** 20));
		await page.waitForTimeout(4500);
		assert.ok(await option.evaluate((el) => el.isConnected), 'a poll keeps the filter options');
		assert.deepEqual(errors, []);
	} finally { await page.close(); }
}
// Round 3: the page keeps its place and focus through redraws, a node picked redraws nothing, saves
// name the revision now current, background errors stay off dialogs, and times age.
// A router in the states real ones are in: an account without plan data, an unlimited plan, usage
// without a quota, only a link or a file, the proxy off. Under the Bootstrap and Argon layouts the home
// fills the space between the theme's header and footer, and neither the window nor the page scrolls;
// no page writes a value that is missing.
const missing = () => {
	const found = [];
	const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
	for (let n; (n = walk.nextNode()); )
		if (/(^|[^A-Za-z_])(null|undefined|NaN)([^A-Za-z_]|$)/.test(n.data) && !n.parentElement.closest('script, style, textarea, code, pre'))
			found.push((n.parentElement.className || n.parentElement.tagName) + ': ' + n.data.trim().slice(0, 60));
	return found;
};
async function checkRealStates(browser, base) {
	const states = ['', 'noplan', 'unlimited', 'usageonly', 'external', 'noaccount', 'stopped', 'unchosen'];
	for (const theme of ['bootstrap', 'argon'])
		for (const [width, height] of [[1280, 720], [1366, 768], [1440, 900], [1920, 1080]])
			for (const state of states) {
				const page = await browser.newPage({ viewport: { width, height } });
				const errors = [];
				page.on('pageerror', (e) => errors.push(e.message));
				await page.goto(base + '/?dark&theme=' + theme + '&state=' + state + '#overview');
				await page.locator('.ow-main[aria-busy=false]').waitFor();
				await page.locator('.ow-map-card').waitFor();
				await page.waitForTimeout(400);
				const at = theme + ' ' + width + '×' + height + ' ' + (state || 'signed in');
				const r = await page.evaluate(() => {
					const doc = document.scrollingElement, scroller = document.querySelector('.ow-page');
					const frame = document.querySelector('.ow-frame').getBoundingClientRect(), main = document.querySelector('.ow-home-main').getBoundingClientRect();
					return {
						window: doc.scrollHeight - doc.clientHeight,
						page: scroller.scrollHeight - scroller.clientHeight,
						frame: Math.round(frame.height),
						main: Math.round(main.height),
						footer: Math.round(document.querySelector('footer').getBoundingClientRect().top - frame.bottom),
					};
				});
				assert.deepEqual(await page.evaluate(missing), [], 'no missing value written on the home: ' + at);
				assert.ok(r.window <= 0 && r.page <= 0, 'the home scrolls: ' + at + ' ' + JSON.stringify(r));
				assert.ok(r.main >= r.frame - 1, 'the home fills its frame: ' + at + ' ' + JSON.stringify(r));
				// What is left between the frame and the footer is the theme's own spacing, not free space.
				assert.ok(r.footer >= 0 && r.footer <= 24, 'the frame reaches the footer: ' + at + ' ' + JSON.stringify(r));
				assert.deepEqual(errors, [], at);
				await page.close();
			}
	// Every page, on a phone and wide, in the states that leave values out.
	for (const [width, height] of [[390, 844], [1280, 900]])
		for (const state of ['noplan', 'external', 'noaccount', 'stopped']) {
			const page = await browser.newPage({ viewport: { width, height } });
			await page.goto(base + '/?light&theme=bootstrap&state=' + state + '#overview');
			for (const hash of ['overview', 'rules', 'rules/groups', 'connections', 'logs', 'subscriptions', 'subscriptions/account:p0', 'devices', 'settings', 'privacy']) {
				await page.evaluate((h) => (location.hash = h), hash);
				await page.locator('.ow-main[aria-busy=false]').waitFor();
				await page.waitForTimeout(250);
				assert.deepEqual(await page.evaluate(missing), [], 'no missing value written: ' + state + ' #' + hash + ' at ' + width);
			}
			await page.close();
		}
}
async function checkInPlace(browser, base) {
	const errors = [];
	// On a phone a redraw keeps the scroll position.
	const phone = await browser.newPage({ viewport: { width: 390, height: 844 }, colorScheme: 'light' });
	phone.on('pageerror', (e) => errors.push(e.message));
	try {
		await phone.goto(base + '/#settings');
		// The health check that opens with the page changes its rows' heights when it ends, which moves the switch.
		await phone.getByRole('region', { name: '检查' }).getByText('刚刚').waitFor();
		const record = phone.getByRole('switch', { name: '记录连接' });
		await record.scrollIntoViewIfNeeded();
		await phone.evaluate(() => scrollBy(0, 200));
		const y = await phone.evaluate(() => scrollY);
		assert.ok(y > 300, 'the page scrolled down');
		const page = await phone.locator('.ow-settings').elementHandle();
		await record.click();
		await phone.waitForFunction((el) => !el.isConnected, page);
		await phone.waitForTimeout(200);
		assert.ok(Math.abs(await phone.evaluate(() => scrollY) - y) < 40, 'a redraw keeps the phone where it was');
		// Nor does a node picked further down the home page move it.
		await go(phone, '首页');
		const node = phone.getByRole('complementary', { name: '策略组与节点' }).getByRole('button', { name: /^日本 02/ });
		await node.scrollIntoViewIfNeeded();
		const at = await phone.evaluate(() => scrollY);
		await node.click();
		await phone.waitForTimeout(3500);
		assert.ok(Math.abs(await phone.evaluate(() => scrollY) - at) < 40, 'a node picked keeps the phone where it was');
		// VPN 与隐私 opens at its top from low on 设置, which the rail keeps as the page in use.
		await go(phone, '设置');
		const inspect = phone.locator('.ow-kv').filter({ hasText: 'VPN 与隐私' }).getByRole('button', { name: '查看', exact: true });
		await inspect.scrollIntoViewIfNeeded();
		assert.ok(await phone.evaluate(() => scrollY) > 300, '设置 scrolled down to VPN 与隐私');
		await inspect.click();
		await phone.getByRole('heading', { level: 1, name: 'VPN 与隐私', exact: true }).waitFor();
		await phone.locator('.ow-main[aria-busy=false]').waitFor();
		assert.equal(await phone.evaluate(() => scrollY), 0, 'another page opens at its top');
		assert.equal(await rail(phone).getByRole('link', { name: '设置', exact: true }).getAttribute('aria-current'), 'page', '设置 stays the page in use on VPN 与隐私');
		// Its switch shows what 设置 saved, saves too, and keeps the phone where it was.
		const recording = phone.getByRole('switch', { name: '记录连接' });
		assert.equal(await recording.getAttribute('aria-checked'), 'false', 'VPN 与隐私 shows the switch as 设置 left it');
		await recording.scrollIntoViewIfNeeded();
		const low = await phone.evaluate(() => scrollY);
		assert.ok(low > 300, 'VPN 与隐私 scrolled down to its switch');
		for (const on of [true, false]) {
			const text = await phone.locator('.ow-settings').elementHandle();
			await recording.click();
			await phone.waitForFunction((el) => !el.isConnected, text);
			await phone.waitForTimeout(200);
			assert.equal(await recording.getAttribute('aria-checked'), String(on));
			assert.equal(await phone.evaluate(() => window.model.saved.policy.record_connections), on, 'the switch on VPN 与隐私 saves');
			assert.ok(Math.abs(await phone.evaluate(() => scrollY) - low) < 40, 'the switch keeps the phone where it was');
		}
		await phone.locator('.ow-back-link').click();
		await phone.getByRole('heading', { level: 1, name: '设置', exact: true }).waitFor();
		assert.equal(await phone.evaluate(() => location.hash), '#settings', 'VPN 与隐私 goes back to 设置');
	} finally { await phone.close(); }
	const viewport = { width: 1280, height: 900 };
	const page = await browser.newPage({ viewport, colorScheme: 'light' });
	page.on('pageerror', (e) => errors.push(e.message));
	try {
		await page.clock.install();
		await page.goto(base);
		await stateTitle(page, '全屋已保护').waitFor();
		const panel = page.getByRole('complementary', { name: '策略组与节点' });
		// A node picked changes the revision but redraws nothing; the panel and the map follow it.
		const land = await page.locator('.ow-map-land').first().elementHandle();
		const reads = () => page.evaluate(() => window.model.trace.filter((m) => m === 'subscription_read').length);
		const before = await reads();
		await panel.getByRole('button', { name: /^日本 02/ }).click();
		await panel.getByRole('button', { name: /^日本 02/, pressed: true }).waitFor();
		await page.clock.runFor(6000);
		assert.ok(await land.evaluate((el) => el.isConnected), 'a node picked does not redraw the page');
		assert.equal(await reads(), before, 'a node picked reads no subscription again');
		await page.locator('.ow-map-status').filter({ hasText: '日本 02 · 出口 IP' }).waitFor();
		// A node switch the core answers with another member reads in Chinese.
		await page.evaluate(() => { window.model.controls.fail = { select_node: 'core returned another member' }; });
		await panel.getByRole('button', { name: /^香港 01/ }).click();
		await panel.locator('.ow-banner').filter({ hasText: '切换到 香港 01 失败：内核选中了组里的另一个节点' }).waitFor();
		await page.evaluate(() => { delete window.model.controls.fail; });
		// The time since the last measurement shows, and ages.
		await panel.getByRole('button', { name: '测速', exact: true }).click();
		await panel.locator('.ow-panel-title small').filter({ hasText: /刚刚测速$/ }).waitFor();
		await page.clock.runFor(5 * 60000);
		await panel.locator('.ow-panel-title small').filter({ hasText: /5 分钟前测速$/ }).waitFor();
		// 设置's 检查 says how long ago it ran.
		await go(page, '设置');
		const checking = page.getByRole('region', { name: '检查' });
		await checking.getByText('刚刚', { exact: true }).waitFor();
		// The age is written every 30 seconds: one more of them past the third minute.
		await page.clock.runFor(3 * 60000 + 30000);
		await checking.getByText(/^[3-9] 分钟前$/).waitFor();
		await go(page, '首页');
		// Keyboard: 测速 hands the focus to 取消.
		await page.evaluate(() => { window.model.controls.holdProbe = true; });
		await panel.getByRole('button', { name: '测速', exact: true }).focus();
		await page.keyboard.press('Enter');
		await panel.getByRole('button', { name: '取消', exact: true }).waitFor();
		assert.equal(await page.evaluate(() => document.activeElement.textContent), '取消', '测速 hands the focus to 取消');
		await page.keyboard.press('Enter');
		await panel.getByRole('button', { name: '测速', exact: true }).waitFor();
		// An error in the background stays off an open dialog: a connections poll failing while 全部关闭 asks.
		await go(page, '活动');
		await page.getByRole('button', { name: '全部关闭', exact: true }).click();
		const asking = page.getByRole('dialog', { name: '关闭全部连接？' });
		await asking.waitFor();
		await page.evaluate(() => { window.model.controls.fail = { connections: 'core credential unavailable' }; });
		await page.clock.runFor(6000);
		await page.locator('.ow-toast[data-tone="error"]').filter({ hasText: '内核控制凭据不可用' }).waitFor({ state: 'attached' });
		assert.equal(await page.locator('.ow-toast').filter({ hasText: '内核控制凭据不可用' }).count(), 1, 'a failing poll tells it once');
		assert.ok(await asking.locator('.ow-modal-status').isHidden(), 'a poll\'s error does not reach an unrelated dialog');
		await page.evaluate(() => { delete window.model.controls.fail; });
		await page.keyboard.press('Escape');
		// Today's traffic follows in place, from a read that runs no command on the router; with
		// hardware offloading the page says direct traffic may be missing.
		await page.evaluate(() => { window.model.controls.hardwareOffload = true; });
		await go(page, '设备');
		const seen = page.locator('.ow-device').filter({ hasText: '客厅电视' }).locator('.ow-device-seen');
		assert.equal(await seen.textContent(), '今日 6.8 GB');
		await page.getByText('防火墙开启了硬件流量分载，部分路由器上直连流量统计不全').waitFor();
		const row = await seen.elementHandle();
		const listed = () => page.evaluate(() => window.model.trace.filter((m) => m === 'devices').length);
		const lists = await listed();
		await page.evaluate(() => { window.model.controls.deviceTraffic['02:00:00:01:00:01'][1] += 2 ** 30; });
		await page.clock.runFor(11000);
		await seen.filter({ hasText: '今日 7.8 GB' }).waitFor();
		assert.ok(await row.evaluate((el) => el.isConnected), 'the traffic changes in its row');
		assert.equal(await listed(), lists, 'the traffic is read without listing the devices again');
		await page.evaluate(() => { window.model.controls.hardwareOffload = false; });
		// A rule saved after a node was picked elsewhere names the revision now current.
		await page.evaluate(() => { window.model.saved.revision += 3; });
		await go(page, '规则');
		// Tab out of a menu goes on from its button: the default plan's ⋯ to the plan after it.
		await page.locator('.ow-plan-side').getByRole('button', { name: '「默认」的更多操作' }).focus();
		await page.keyboard.press('Enter');
		await page.getByRole('menu').waitFor();
		await page.keyboard.press('Tab');
		await page.getByRole('menu').waitFor({ state: 'detached' });
		assert.ok(await page.evaluate(() => document.activeElement.classList.contains('ow-plan-row')), 'Tab leaves a menu for what follows its button');
		await page.evaluate(() => { window.model.saved.revision += 1; });
		await page.locator('.ow-page-head').getByRole('button', { name: '新建规则' }).click();
		const adding = page.getByRole('region', { name: '新建规则' });
		await adding.getByLabel('匹配内容').fill('example.org');
		await adding.getByRole('button', { name: '保存', exact: true }).click();
		await adding.waitFor({ state: 'detached' });
		await page.waitForFunction(() => window.model.saved.policy.plans.find((x) => x.id === window.model.saved.policy.plan_id).rules.some((r) => [r.match?.domain_suffix].flat().includes('example.org')));
		assert.deepEqual(errors, []);
	} finally { await page.close(); }
	// A question says what it will do; a flow's next step takes the focus; provider cards answer the
	// arrow keys.
	const setup = await browser.newPage({ viewport, colorScheme: 'light' });
	setup.on('pageerror', (e) => errors.push(e.message));
	try {
		await setup.goto(base + '/#rules');
		await setup.locator('.ow-rule-row').first().waitFor();
		await choose(setup, setup.locator('.ow-plan-side').getByRole('button', { name: '「日常」的更多操作' }), '删除方案…');
		const asked = setup.locator('dialog[open]');
		const described = await asked.getAttribute('aria-describedby');
		assert.ok(described && /无法恢复/.test(await setup.locator('#' + described).textContent()), 'a question is described by what it does');
		await setup.keyboard.press('Escape');
		await setup.goto(base + '/?empty');
		const flow = setup.getByRole('dialog', { name: '启用全屋代理' });
		await flow.getByRole('button', { name: '下一步' }).focus();
		await setup.keyboard.press('Enter');
		await flow.getByText('第 2 步，共 3 步 · 添加订阅').waitFor();
		await setup.waitForFunction(() => document.querySelector('dialog[open]')?.contains(document.activeElement));
		const cards = flow.getByRole('radio');
		await cards.first().waitFor();
		await cards.first().focus();
		await setup.keyboard.press('ArrowRight');
		assert.equal(await cards.nth(1).getAttribute('aria-checked'), 'true', 'an arrow key picks the next provider');
		assert.equal(await setup.evaluate(() => document.activeElement.getAttribute('aria-checked')), 'true');
		assert.deepEqual(errors, []);
	} finally { await setup.close(); }
}
async function checkRedesign(browser, base) {
	const viewport = { width: 1280, height: 900 };
	const page = await browser.newPage({ viewport, colorScheme: 'light' });
	const errors = [];
	page.on('pageerror', (e) => errors.push(e.message));
	try {
		await page.goto(base);
		await stateTitle(page, '全屋已保护').waitFor();
		// The rail: the desktop app's pages with 设备 before 设置, each an icon over its name, 设置 at the
		// foot. The provider accounts are on 订阅.
		assert.deepEqual(await rail(page).getByRole('link').allTextContents(), ['首页', '规则', '活动', '订阅1', '设备', '设置']);
		const [top, foot] = await Promise.all(['首页', '设置'].map((name) => rail(page).getByRole('link', { name, exact: true }).boundingBox()));
		assert.ok(foot.y > viewport.height - 120 && Math.abs(top.x - foot.x) < 1, '设置 sits at the foot of the rail');
		// 订阅 counts the subscriptions whose update waits for a confirmation.
		assert.equal(await rail(page).locator('a[href="#subscriptions"] .ow-count').textContent(), '1');
		assert.equal(await rail(page).getByRole('link', { name: '订阅', exact: true }).count(), 1, 'the count leaves the link\'s name');
		// So does a provider's.
		await page.evaluate(() => {
			const s = window.model.sources[0];
			s.pending_update = { code: 'confirmation_required', notices: [] };
			s.generation++;
			window.model.controls.saveElsewhere();
		});
		await rail(page).locator('a[href="#subscriptions"] .ow-count').filter({ hasText: /^2$/ }).waitFor({ timeout: 8000 });
		await page.evaluate(() => {
			const s = window.model.sources[0];
			delete s.pending_update;
			s.generation++;
			window.model.controls.saveElsewhere();
		});
		await rail(page).locator('a[href="#subscriptions"] .ow-count').filter({ hasText: /^1$/ }).waitFor({ timeout: 8000 });
		// A device without a way of its own follows 新设备默认; its menu sets one, and picking the
		// default again drops it.
		await go(page, '设备');
		const tv = page.locator('.ow-device').filter({ hasText: '客厅电视' });
		await choose(page, tv.getByRole('button', { name: '客厅电视 的去向：默认（代理）' }), '只让这台设备直连');
		await page.waitForFunction(() => window.model.saved.policy.devices?.[0]?.target === '@direct');
		await tv.getByRole('group', { name: '客厅电视 的去向' }).getByRole('button', { name: '代理' }).click();
		await page.waitForFunction(() => !window.model.saved.policy.devices?.length);
		await tv.getByRole('button', { name: '客厅电视 的去向：默认（代理）' }).waitFor();
		await page.screenshot({ path: path.join(output, 'devices-1280.png') });
		// A device's arrow opens its connection records, filtered to it; the filter clears with ×.
		await page.getByRole('button', { name: '查看 客厅电视 的连接' }).click();
		await page.locator('.ow-filter-chip').filter({ hasText: '设备：客厅电视' }).waitFor();
		assert.equal(await rail(page).getByRole('link', { name: '活动', exact: true }).getAttribute('aria-current'), 'page');
		const rows = page.locator('.ow-connections tbody tr');
		assert.equal(await rows.count(), 2, 'only the device\'s connections');
		await page.getByRole('button', { name: '清除设备筛选' }).click();
		await page.waitForFunction(() => document.querySelectorAll('.ow-connections tbody tr').length === 4);
		// A connection's details add a rule for its target, first in the plan in use; 代理 asks
		// which group, and the preview shows the rule.
		await rows.filter({ hasText: 'www.baidu.com:443' }).click();
		const drawer = page.getByRole('dialog', { name: '连接详情' });
		await drawer.getByText('为这个目标添加规则').waitFor();
		const to = drawer.getByRole('group', { name: '去向' });
		await to.getByRole('button', { name: '代理' }).click();
		await drawer.getByRole('combobox', { name: '代理策略组' }).waitFor();
		await drawer.locator('.ow-rule-preview').getByText('DOMAIN www.baidu.com → 流媒体').waitFor();
		await to.getByRole('button', { name: '拦截' }).click();
		assert.ok(await drawer.getByRole('combobox', { name: '代理策略组' }).isHidden());
		await drawer.getByLabel('只对工作电脑生效').check();
		await drawer.locator('.ow-rule-preview').getByText('DOMAIN www.baidu.com · SRC-IP 192.168.1.31/32 → 拦截').waitFor();
		await page.screenshot({ path: path.join(output, 'connection-detail-1280.png') });
		await drawer.getByRole('button', { name: '添加规则' }).click();
		await drawer.getByText(/已加在方案的第 1 条/).waitFor();
		const added = (await planRules(page))[0];
		assert.deepEqual([added.match, added.target, (await planRules(page)).length],
			[{ domain: ['www.baidu.com'], source_ip_cidr: ['192.168.1.31/32'] }, '@reject', 8]);
		await page.keyboard.press('Escape');
		await drawer.waitFor({ state: 'hidden' });
		// The search tests a website: it names the rule that matched and where it leads, and the rule's
		// second line in the list says 命中. A rule for one device is passed over, as a lookup has no device.
		await go(page, '规则');
		const search = page.getByRole('searchbox', { name: '搜索规则，或输入网址测试分流' });
		await search.fill('www.baidu.com');
		const hit = page.locator('.ow-rule-result');
		await hit.getByText('www.baidu.com 命中第 7 条「大陆域名」', { exact: true }).waitFor();
		await hit.locator('.ow-rule-target').getByText('直连', { exact: true }).waitFor();
		await search.fill('stream.example');
		await hit.getByText('stream.example 命中第 5 条「Streaming」', { exact: true }).waitFor();
		const streaming = page.locator('.ow-rule-row').filter({ has: page.locator('.ow-rule-name > strong', { hasText: /^Streaming$/ }) });
		await streaming.locator('.ow-rule-hit-line').filter({ hasText: /^命中 · 1,204 条$/ }).waitFor();
		assert.equal(await page.locator('.ow-rule-hit-line').count(), 1, 'one rule is hit');
		await page.screenshot({ path: path.join(output, 'hit-test-1280.png') });
		// A website no rule matches goes to 其他流量; a rule for it, filled in, goes last, as any new rule.
		await search.fill('unlisted.example');
		await hit.getByText('unlisted.example 走「其他流量」', { exact: true }).waitFor();
		await hit.getByRole('button', { name: /^为 unlisted\.example 新建规则/ }).click();
		const prefilled = page.getByRole('region', { name: '新建规则' });
		assert.equal(await prefilled.getByLabel('匹配内容').inputValue(), 'unlisted.example');
		await prefilled.getByRole('button', { name: '保存', exact: true }).click();
		await prefilled.waitFor({ state: 'detached' });
		assert.deepEqual((await planRules(page)).at(-1).match, { domain_suffix: ['unlisted.example'] });
		await search.fill('');
		// A new rule beside the plans, laid out as a rule's details: its type and what it matches,
		// labelled in line and checked as it is typed, on the left; where it goes, a choice of one, on
		// the right. It goes last, just before 其他流量.
		await page.locator('.ow-page-head').getByRole('button', { name: '新建规则' }).click();
		const adding = page.getByRole('region', { name: '新建规则' });
		await adding.waitFor();
		assert.equal(await page.locator('dialog[open]').count(), 0, 'a new rule is not a dialog');
		assert.ok(await page.locator('.ow-plan-side').isVisible(), 'the plans stay beside it');
		await adding.getByLabel('匹配内容').fill('a b.com');
		await adding.getByText('「a b.com」不是有效的域名；多个值用逗号分开').waitFor();
		assert.ok(await adding.getByRole('button', { name: '保存', exact: true }).isDisabled());
		// A comma for a dot makes a bare top-level domain, which would match every site under it.
		await adding.getByLabel('匹配内容').fill('openai,com');
		await adding.getByText(/^「openai」不是完整的域名/).waitFor();
		assert.ok(await adding.getByRole('button', { name: '保存', exact: true }).isDisabled());
		await adding.getByLabel('匹配内容').fill('openai.com, chatgpt.com');
		assert.deepEqual(await adding.locator('.ow-rule-detail > section > span:first-child').allTextContents(), ['匹配', '去往']);
		assert.deepEqual(await adding.locator('.ow-rule-form .ow-field > span:first-child').evaluateAll((els) => els.filter((el) => el.offsetParent).map((el) => el.textContent)),
			['类型', '匹配内容'], 'the labels in line');
		assert.equal(await adding.locator('.ow-preview').count(), 0, 'no preview of the rule');
		await adding.getByRole('radio', { name: /^流媒体/ }).check();
		await adding.getByRole('button', { name: '保存', exact: true }).click();
		await adding.waitFor({ state: 'detached' });
		assert.deepEqual((await planRules(page)).at(-1).match, { domain_suffix: ['openai.com', 'chatgpt.com'] });
		// A plan that ends in a subscription's MATCH line takes a new rule before it.
		await page.evaluate(() => {
			const p = window.model.saved.policy.plans.find((x) => x.id === window.model.saved.policy.plan_id);
			p.rules.push({ id: 'rule-match', match: { clash: 'MATCH,local:watch' }, target: 'local:watch' });
			window.model.saved.revision++;
		});
		await go(page, '首页');
		await go(page, '规则');
		await page.locator('.ow-page-head').getByRole('button', { name: '新建规则' }).click();
		await adding.getByLabel('匹配内容').fill('before-match.example');
		await adding.getByRole('button', { name: '保存', exact: true }).click();
		await adding.waitFor({ state: 'detached' });
		assert.deepEqual((await planRules(page)).slice(-2).map((r) => r.id === 'rule-match' ? 'MATCH' : r.match.domain_suffix?.[0]), ['before-match.example', 'MATCH'], 'a new rule goes before MATCH');
		await page.evaluate(() => {
			const p = window.model.saved.policy.plans.find((x) => x.id === window.model.saved.policy.plan_id);
			p.rules = p.rules.filter((r) => r.id !== 'rule-match' && r.match.domain_suffix?.[0] !== 'before-match.example');
			window.model.saved.revision++;
		});
		await go(page, '首页');
		await go(page, '规则');
		// A rule's ⋯ edits it, says where it goes, copies it, or deletes it at once with 撤销 for five seconds.
		const lastRule = () => page.locator('.ow-rule-table:not(.ow-rule-other) .ow-rule-row').last();
		const count = (await planRules(page)).length;
		const ruleCount = (n) => page.waitForFunction((n) => window.model.saved.policy.plans.find((x) => x.id === window.model.saved.policy.plan_id).rules.length === n, n);
		await rowMore(lastRule()).click();
		assert.deepEqual(await page.getByRole('menu').getByRole('menuitem').allTextContents(), ['编辑…', '去往…', '复制规则', '删除']);
		await page.keyboard.press('Escape');
		// 复制规则 puts a copy just under it.
		await choose(page, rowMore(lastRule()), '复制规则');
		await ruleCount(count + 1);
		assert.deepEqual((await planRules(page)).slice(-2).map((r) => r.match), [{ domain_suffix: ['openai.com', 'chatgpt.com'] }, { domain_suffix: ['openai.com', 'chatgpt.com'] }]);
		await choose(page, rowMore(lastRule()), '删除');
		await ruleCount(count);
		const copyGone = page.locator('.ow-toast').filter({ hasText: '已删除「openai.com、chatgpt.com」' });
		await copyGone.getByRole('button', { name: '关闭' }).click();
		await copyGone.waitFor({ state: 'detached' });
		await choose(page, rowMore(lastRule()), '删除');
		await ruleCount(count - 1);
		await page.locator('.ow-toast').filter({ hasText: '已删除「openai.com、chatgpt.com」' }).getByRole('button', { name: '撤销' }).click();
		await ruleCount(count);
		await choose(page, rowMore(lastRule()), '删除');
		await ruleCount(count - 1);
		const undo = page.locator('.ow-toast').filter({ has: page.getByRole('button', { name: '撤销' }) });
		await undo.waitFor();
		// A rule's details say where it is, what it matches and where it goes, which changes at once;
		// 删除 at the head.
		await page.locator('.ow-rule-table .ow-rule-row').first().locator('.ow-rule-open').click();
		const detail = page.locator('section.ow-rule-pane');
		await detail.getByText('第 1 条', { exact: true }).waitFor();
		await detail.getByRole('button', { name: '删除', exact: true }).waitFor();
		await detail.getByRole('radio', { name: /^流媒体/ }).check();
		await page.waitForFunction(() => window.model.saved.policy.plans.find((x) => x.id === window.model.saved.policy.plan_id).rules[0].target === 'local:watch');
		assert.ok(await detail.getByRole('radio', { name: /^流媒体/ }).isChecked(), 'the choice stays after the page redraws');
		await detail.locator('.ow-back-link').click();
		await detail.waitFor({ state: 'detached' });
		// The undo stays with the rules page.
		await go(page, '首页');
		assert.equal(await undo.count(), 0, 'leaving the page closes its undo');
		// A batch of tests counts up in the panel's head, over a bar, and can be cancelled.
		const panel = page.getByRole('complementary', { name: '策略组与节点' });
		await page.evaluate(() => { window.model.controls.holdProbe = true; });
		await panel.getByRole('button', { name: '测速', exact: true }).click();
		const counted = panel.locator('.ow-panel-title small');
		await counted.filter({ hasText: /^正在测速 0 \/ \d+$/ }).waitFor();
		assert.ok(await panel.locator('.ow-probe-progress').isVisible(), 'the batch shows its progress');
		// Results count up as they come in, while the batch still runs.
		await page.evaluate(() => window.model.controls.answer());
		await counted.filter({ hasText: /^正在测速 1 \/ \d+$/ }).waitFor({ timeout: 3000 });
		await page.screenshot({ path: path.join(output, 'speed-test-1280.png') });
		await panel.getByRole('button', { name: '取消', exact: true }).click();
		await panel.getByRole('button', { name: '测速', exact: true }).waitFor();
		assert.ok(await panel.locator('.ow-probe-progress').isHidden());
		// A finished batch says how it went in a toast.
		await panel.getByRole('button', { name: '测速', exact: true }).click();
		await page.locator('.ow-toast').filter({ hasText: '测速完成' }).filter({ hasText: /最快 .+ \d+ ms/ }).waitFor();
		// Looking back down the log pauses it; what arrives is counted at the head until 继续.
		await page.evaluate(() => { for (let i = 0; i < 40; i++) window.model.controls.log({ time: Date.now() - 60000 - i, source: 'service', level: 'info', message: 'running' }); });
		await go(page, '活动');
		await tab(page, '日志');
		const records = page.locator('.ow-records-page');
		assert.equal(await page.getByRole('switch', { name: '实时跟随' }).count(), 0, 'the log pauses with a button');
		await page.waitForFunction(() => document.querySelectorAll('.ow-log').length > 30);
		await page.locator('.ow-records-scroll').evaluate((el) => { el.scrollTop = 300; el.dispatchEvent(new Event('scroll')); });
		await records.getByRole('button', { name: '继续' }).waitFor();
		await records.getByText('已暂停', { exact: true }).waitFor();
		await page.evaluate(() => { for (const t of [1, 2]) window.model.controls.log({ time: Date.now() + t, source: 'service', level: 'warn', message: 'running' }); });
		await records.getByText('已暂停 · 2 条新日志', { exact: true }).waitFor({ timeout: 10000 });
		await page.screenshot({ path: path.join(output, 'logs-paused-1280.png') });
		await records.getByRole('button', { name: '继续' }).click();
		await records.getByRole('button', { name: '暂停' }).waitFor();
		assert.equal(await page.locator('.ow-records-scroll').evaluate((el) => el.scrollTop), 0, '继续 goes back to the newest');
		// 暂停 holds the list as it is; 继续 shows what came meanwhile.
		await records.getByRole('button', { name: '暂停' }).click();
		await page.evaluate(() => window.model.controls.log({ time: Date.now() + 10, source: 'service', level: 'error', message: 'running' }));
		await records.getByText('已暂停 · 1 条新日志', { exact: true }).waitFor({ timeout: 10000 });
		const errorsShown = () => page.locator('.ow-log[data-level="error"]').count();
		const heldErrors = await errorsShown();
		await records.getByRole('button', { name: '继续' }).click();
		await page.waitForFunction((n) => document.querySelectorAll('.ow-log[data-level="error"]').length > n, heldErrors, { timeout: 8000 });
		// 连接 keeps 实时跟随.
		await tab(page, '连接');
		await page.getByRole('switch', { name: '实时跟随' }).waitFor();
		await tab(page, '日志');
		// 活动 reopens the tab last shown.
		await go(page, '规则');
		await go(page, '活动');
		await page.getByRole('navigation', { name: '活动' }).locator('a[aria-current="page"]').filter({ hasText: /^日志$/ }).waitFor();
		// A menu open when the page redraws goes with it.
		await go(page, '订阅');
		await rowMore(sourceRow(page, '外部订阅')).click();
		await page.getByRole('menu').waitFor();
		await page.evaluate(() => window.dispatchEvent(new HashChangeEvent('hashchange')));
		await page.getByRole('menu').waitFor({ state: 'detached', timeout: 6000 });
		await go(page, '首页');
		// A broken takeover offers to write the rules again or restart the proxy.
		await page.evaluate(() => Object.assign(window.model.controls, { phase: 'fail_open', problem: 'network ownership lost', repair: ['rules', 'restart'] }));
		const rewrite = page.getByRole('button', { name: '重新写入' });
		await rewrite.waitFor();
		await page.getByRole('button', { name: '重启代理' }).waitFor();
		await page.screenshot({ path: path.join(output, 'repair-1280.png') });
		await rewrite.click();
		await stateTitle(page, '全屋已保护').waitFor();
		assert.deepEqual(await page.evaluate(() => window.model.controls.repairs), ['rules']);
		// A group: 规则 › 策略组 › 新建策略组 makes one in a 600px form: a name, its type, a name filter and
		// nodes by region.
		await go(page, '规则');
		await page.getByRole('group', { name: '规则或策略组' }).getByRole('button', { name: /^策略组/ }).click();
		await page.locator('.ow-groups-tab').waitFor();
		await page.locator('.ow-page-head').getByRole('button', { name: '新建策略组' }).click();
		const fresh = page.getByRole('dialog', { name: '新建策略组' });
		await placed(fresh, viewport, 600);
		await fresh.getByText('加进方案「日常」').waitFor();
		await fresh.getByLabel('名称', { exact: true }).fill('LAN QA');
		await fresh.getByRole('combobox', { name: '类型' }).selectOption('fallback');
		await fresh.getByLabel('测试地址').waitFor();
		await fresh.locator('.ow-region-head').filter({ hasText: '香港' }).getByText(/^已选 0 \/ \d+$/).waitFor();
		assert.equal(await fresh.locator('.ow-region-head .ow-flag').count() > 0, true, 'regions show their flags');
		await fresh.getByRole('searchbox', { name: '搜索节点或地区' }).fill('JP');
		// The search filters once the typing pauses; a region code keeps its nodes.
		await page.waitForFunction(() => {
			const rows = [...document.querySelectorAll('dialog[open] label.ow-pick')];
			return rows.length > 0 && rows.every((r) => r.textContent.includes('日本'));
		});
		await fresh.getByRole('searchbox', { name: '搜索节点或地区' }).fill('');
		await fresh.locator('.ow-region-head').filter({ hasText: '香港' }).waitFor();
		await fresh.locator('label.ow-pick').first().getByRole('checkbox').check();
		await fresh.getByText('已选 1 个', { exact: true }).waitFor();
		await page.screenshot({ path: path.join(output, 'local-group-1280.png') });
		await fresh.getByRole('button', { name: '创建' }).click();
		await fresh.waitFor({ state: 'detached' });
		const planGroups = () => page.evaluate(() => window.model.saved.policy.plans.find((x) => x.id === window.model.saved.policy.plan_id).groups);
		assert.equal((await planGroups()).find((g) => g.name === 'LAN QA').kind, 'fallback');
		// Its row under 服务 carries ⋯: 编辑… opens the same form; 删除 deletes it at once, with 撤销
		// for five seconds.
		const groupMore = page.getByRole('button', { name: '「LAN QA」的更多操作' });
		const hasGroup = (on) => page.waitForFunction((on) => window.model.saved.policy.plans.find((x) => x.id === window.model.saved.policy.plan_id).groups.some((g) => g.name === 'LAN QA') === on, on);
		await choose(page, groupMore, '编辑…');
		const editing = page.getByRole('dialog', { name: '编辑策略组' });
		await editing.getByText('LAN QA · 故障转移').waitFor();
		await editing.getByRole('button', { name: '取消' }).click();
		await choose(page, groupMore, '删除');
		await hasGroup(false);
		await page.locator('.ow-toast').filter({ hasText: '已删除「LAN QA」' }).getByRole('button', { name: '撤销' }).click();
		await hasGroup(true);
		await choose(page, groupMore, '删除');
		await hasGroup(false);
		// A provider already signed in shows 已添加 and cannot be picked again.
		await page.evaluate(() => { window.model.sources[0].origin = 'https://platform.example'; });
		await go(page, '订阅');
		await addWay(page, '登录服务商');
		const signing = page.getByRole('region', { name: '登录服务商' });
		await signing.getByRole('radio', { name: '示例服务商（已添加）' }).waitFor();
		assert.ok(await signing.getByRole('radio', { name: '示例服务商（已添加）' }).isDisabled());
		assert.ok(await signing.getByRole('radio', { name: /^OpenWeir 演示，/ }).isEnabled());
		assert.ok(await signing.getByRole('button', { name: '下一步' }).isDisabled(), '下一步 waits for a provider');
		await signing.getByRole('button', { name: '取消' }).click();
		await signing.waitFor({ state: 'detached' });
		await page.evaluate(() => { delete window.model.sources[0].origin; });
		// The setup: the environment, a subscription, then connecting in place and checking what the
		// house reaches.
		await page.goto(base + '/?empty');
		const setup = page.getByRole('dialog', { name: '启用全屋代理' });
		await setup.getByText('第 1 步，共 3 步 · 检查运行环境').waitFor();
		assert.doesNotMatch(await setup.innerText(), /\b(false|null|undefined)\b/, 'no literal false or null in the setup');
		// Conflicts the router leaves to the person are named apart from the plugins it stops.
		await page.keyboard.press('Escape');
		await page.evaluate(() => { window.model.controls.conflicts = { blocked: true, resources: [{ kind: 'nft', name: 'inet table fw4_extra' }] }; });
		await go(page, '设置');
		await go(page, '首页');
		await page.locator('.ow-map-action').click();
		await setup.locator('.ow-banner').filter({ hasText: /^启动前需要手动处理其他代理留下的设置：/ }).waitFor();
		assert.equal(await setup.locator('.ow-banner').filter({ hasText: '启动时会自动停用' }).count(), 0);
		await page.evaluate(() => { delete window.model.controls.conflicts; window.model.controls.holdProviders = true; });
		await setup.getByRole('button', { name: '下一步' }).click();
		await setup.getByText('第 2 步，共 3 步 · 添加订阅').waitFor();
		await setup.getByText('正在获取服务商列表…').waitFor();
		// The provider list arriving late leaves the step the person moved on to as it is.
		await setup.getByRole('button', { name: /^粘贴订阅链接/ }).click();
		await setup.getByLabel('订阅链接', { exact: true }).fill('https://sub.example/feed');
		await page.evaluate(() => window.model.controls.releaseProviders());
		await page.waitForTimeout(1500);
		assert.equal(await setup.getByLabel('订阅链接', { exact: true }).inputValue(), 'https://sub.example/feed', 'the list does not replace the link step');
		// Back on step 2 the list is there, read once for the dialog.
		const providerReads = () => page.evaluate(() => window.model.trace.filter((m) => m === 'providers').length);
		const reads = await providerReads();
		await setup.getByRole('button', { name: '返回' }).click();
		await setup.getByRole('radio', { name: /^示例服务商，/ }).waitFor();
		assert.equal(await providerReads(), reads, 'the list is read once a dialog');
		await setup.getByRole('button', { name: /^粘贴订阅链接/ }).click();
		await setup.getByLabel('订阅链接', { exact: true }).fill('https://sub.example/feed');
		await setup.getByRole('button', { name: '导入', exact: true }).click();
		await setup.getByText('已导入 sub.example', { exact: true }).waitFor();
		// Left empty, the name is the router's to choose: the subscription's own title, else its host.
		assert.equal(await page.evaluate(() => window.model.controls.configured.name), '');
		await setup.getByText('第 3 步，共 3 步 · 连接').waitFor();
		// A start the router refuses stops the steps, says why at the top and offers 重试; it never
		// says connected.
		await page.evaluate(() => { window.model.controls.fail = { start: 'cannot launch core' }; });
		await setup.getByRole('button', { name: '现在连接' }).click();
		await setup.getByText('没有连上', { exact: true }).waitFor();
		await setup.locator('.ow-modal-status').filter({ hasText: '无法启动内核' }).waitFor();
		assert.equal(await setup.locator('.ow-step-list .ow-spinner').count(), 0, 'no step keeps spinning after a failure');
		assert.equal(await setup.getByText('全屋设备已经通过 OpenWeir 上网').count(), 0);
		await page.evaluate(() => { delete window.model.controls.fail; });
		await setup.getByRole('button', { name: '重试', exact: true }).click();
		await setup.getByText('全屋设备已经通过 OpenWeir 上网').waitFor({ timeout: 20000 });
		await setup.locator('.ow-kv').filter({ hasText: '百度' }).getByText('32 ms').waitFor();
		await page.screenshot({ path: path.join(output, 'onboarding-connected-1280.png') });
		await setup.getByRole('button', { name: '完成' }).click();
		await setup.waitFor({ state: 'detached' });
		await stateTitle(page, '全屋已保护').waitFor();
		assert.deepEqual(errors, []);
	} finally { await page.close(); }
}
// The home panel's regions: no chips, every group with all its nodes; a region of one node is that
// node's row, round flags on node rows from the bundle, with the two letters while one cannot load.
async function checkRegions(browser, base) {
	const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, colorScheme: 'light' });
	const errors = [];
	page.on('pageerror', (e) => errors.push(e.message));
	try {
		await page.goto(base);
		await stateTitle(page, '全屋已保护').waitFor();
		const panel = page.getByRole('complementary', { name: '策略组与节点' });
		assert.equal(await panel.getByRole('radiogroup', { name: '地区' }).count(), 0, 'no region chips');
		// The plan's groups are boxes; its region groups are rows inside them, not boxes of their own.
		assert.deepEqual(await panel.locator('.ow-group').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label'))), ['流媒体', 'Domestic', 'Proxy', 'Auto']);
		const open = panel.locator('.ow-group.is-open').first();
		assert.equal(await open.locator('.ow-region-row').count(), 0, 'a region of one node has no row of its own');
		assert.deepEqual(await open.locator('.ow-lone strong').allTextContents(), ['香港 01', '日本 02', '美国 03', '新加坡 01'], 'each region of one node is its node');
		assert.equal(await open.locator('.ow-node-row:disabled').count(), 0, 'every node a group lists can be picked');
		await page.waitForFunction(() => [...document.querySelectorAll('.ow-panel .ow-node-row .ow-flag')].some((f) => f.classList.contains('is-loaded') && f.querySelector('img').naturalWidth > 0));
		// The pages read a node's name as the router does (internal/router TestRegionOf).
		const read = await page.evaluate(async (names) => {
			const { regionOf } = await import('/regions.js');
			return names.map((n) => regionOf(n)?.code || '');
		}, ['香港 01', '深港专线 02', '🇯🇵 Tokyo', '🇩🇪 Node', 'UK-03', 'USA 01', '印度尼西亚', '印度 孟买', '回国专线', 'Node 7', 'HKT 01', '索马里 01', 'Oman 02', 'Romania 03', '中国香港 IPLC', 'CN2 GIA 洛杉矶', '🇺🇲 美西 02', '🇨🇳 TW 01', '上海 地区']);
		assert.deepEqual(read, ['HK', 'HK', 'JP', 'DE', 'GB', 'US', 'ID', 'IN', 'CN', '', '', 'SO', 'OM', 'RO', 'HK', 'US', 'US', 'TW', '']);
	} finally { await page.close(); }
	const bare = await browser.newPage({ viewport: { width: 1280, height: 900 }, colorScheme: 'light' });
	try {
		// The first host fails: flags come from the next; Hong Kong's from none, which leaves its letters.
		await bare.route('https://cdn.jsdelivr.net/**', (route) => route.fulfill({ status: 404, body: '' }));
		await bare.route('**/flags/hk.svg', (route) => route.fulfill({ status: 404, body: '' }));
		await bare.goto(base);
		await stateTitle(bare, '全屋已保护').waitFor();
		const hk = bare.locator('.ow-panel .ow-node-row').filter({ hasText: '香港' }).first().locator('.ow-flag');
		await bare.waitForFunction(() => {
			const flag = [...document.querySelectorAll('.ow-panel .ow-node-row')].find((r) => r.textContent.includes('香港'))?.querySelector('.ow-flag');
			return flag && !flag.querySelector('img');
		});
		assert.equal(await hk.textContent(), 'HK', 'a flag that cannot load leaves its letters');
		assert.equal(await hk.evaluate((el) => el.classList.contains('is-loaded')), false);
		await bare.waitForFunction(() => [...document.querySelectorAll('.ow-panel .ow-node-row .ow-flag')].some((f) => f.classList.contains('is-loaded') && f.querySelector('img').src.startsWith('https://fastly.jsdelivr.net/')));
	} finally { await bare.close(); }
	assert.deepEqual(errors, []);
}
// A provider account on 订阅: its row under the provider, then its page with the subscription in
// use, its usage, reset, expiry, devices and auto-renewal; refresh and sign-out in the account's ⋯;
// the provider's site for the rest; signing in by email code and a two-factor code. #accounts was
// the account page and leads to 订阅.
async function checkAccounts(browser, base) {
	const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, colorScheme: 'light' });
	const errors = [];
	page.on('pageerror', (e) => errors.push(e.message));
	try {
		await page.goto(base + '/#accounts');
		await rail(page).locator('a[aria-current="page"]').filter({ hasText: /^订阅/ }).waitFor();
		// Under the provider's name the account's row: the provider's mark, the account over how many
		// devices are online, and its refresh; its subscriptions under it.
		const row = accountList(page, '示例服务商').locator('.ow-account-row');
		assert.equal(await row.locator('.ow-sub-title > strong').textContent(), 'lin@example.com');
		await row.locator('.ow-sub-line').filter({ hasText: /^2 \/ 3 台设备在线$/ }).waitFor();
		await row.getByRole('button', { name: '刷新 示例服务商' }).waitFor();
		await accountList(page, '示例服务商').locator('.ow-sub[data-kind="platform"]').waitFor();
		await row.locator('.ow-account-open').click();
		await page.waitForFunction(() => decodeURIComponent(location.hash) === '#subscriptions/account:p0');
		const account = page.getByRole('region', { name: '示例服务商' });
		const head = page.locator('.ow-account-head');
		await head.getByText('platform.invalid · lin@example.com', { exact: true }).waitFor();
		const card = account.locator('.ow-kv-card').first();
		const value = (label) => card.locator('.ow-kv').filter({ has: page.locator('.ow-label > span', { hasText: new RegExp('^' + label + '$') }) }).locator('.ow-kv-value');
		await card.locator('.ow-plan-name').getByText('标准套餐', { exact: true }).waitFor();
		assert.equal(await card.locator('.ow-plan-name').textContent(), '标准套餐', 'a plan in order shows no state');
		assert.equal(await value('本期流量').locator('strong').textContent(), '42 GB / 200 GB');
		assert.equal(await value('下次重置').textContent(), '2026-12-28');
		assert.equal(await value('到期').textContent(), '2030-12-19');
		assert.equal(await value('设备').textContent(), '2 / 3 台在线');
		assert.equal(await account.getByRole('link', { name: '续费' }).getAttribute('href'), 'https://platform.invalid/subscription?id=1');
		assert.equal(await account.getByRole('link', { name: '更换套餐' }).getAttribute('href'), 'https://platform.invalid/plans');
		assert.equal(await account.getByRole('link', { name: '密码与两步验证' }).getAttribute('href'), 'https://platform.invalid/settings/security');
		assert.equal(await account.getByRole('link', { name: '登录设备' }).getAttribute('href'), 'https://platform.invalid/settings/devices');
		await account.getByRole('heading', { name: '此账户的订阅（1）' }).waitFor();
		await sourceRow(page, '标准套餐').waitFor();
		// 自动续费 is the one thing the page changes on the provider.
		const renew = account.getByRole('switch', { name: '自动续费' });
		assert.equal(await renew.getAttribute('aria-checked'), 'false');
		await renew.click();
		await account.getByRole('switch', { name: '自动续费', checked: true }).waitFor();
		assert.equal(await page.evaluate(() => window.model.sources[0].plan.autoRenew), true, 'auto-renewal is switched on the provider');
		await page.locator('.ow-main[aria-busy=false]').waitFor();
		// A menu open as its page redraws, here once 刷新 is done, opens again on the button drawn anew.
		await page.evaluate(() => { window.model.controls.holdAccount = true; });
		const actions = head.getByRole('button', { name: '示例服务商 账户的操作' });
		await choose(page, actions, '刷新');
		await page.waitForFunction(() => window.model.controls.accountRefreshes === 1);
		await actions.click();
		const actionMenu = page.getByRole('menu', { name: '示例服务商 账户的操作' });
		await actionMenu.waitFor();
		await page.evaluate(() => {
			document.querySelector('.ow-accounts-page').dataset.before = '';
			window.model.controls.releaseAccount();
		});
		await page.waitForFunction(() => document.querySelector('.ow-accounts-page:not([data-before])'));
		await actionMenu.getByRole('menuitem', { name: '在用户中心打开' }).waitFor();
		assert.equal(await actions.getAttribute('aria-expanded'), 'true', 'the redrawn button\'s menu is open');
		await page.keyboard.press('Escape');
		await actionMenu.waitFor({ state: 'detached' });
		await account.getByRole('button', { name: '退出登录…' }).click();
		await page.getByRole('dialog', { name: '退出「示例服务商」？' }).getByRole('button', { name: '取消' }).click();
		await page.screenshot({ path: path.join(output, 'accounts-1280.png'), fullPage: true });
		// The account goes back to 订阅.
		await page.locator('.ow-back-link').click();
		await page.waitForFunction(() => location.hash === '#subscriptions');
		await row.waitFor();
		// Signing in by email code: the code goes out once a minute; the account asks for two-factor.
		await addWay(page, '登录服务商');
		const login = page.getByRole('region', { name: '登录服务商' });
		await login.getByRole('radio', { name: /^示例服务商，/ }).click();
		await login.getByRole('button', { name: '下一步', exact: true }).click();
		await login.getByText('第 2 步，共 3 步 · 登录').waitFor();
		assert.equal(await login.getByRole('link', { name: /^忘记密码？/ }).getAttribute('href'), 'https://platform.example/forgot-password');
		await login.getByRole('group', { name: '登录方式' }).getByRole('button', { name: '邮箱验证码' }).click();
		await login.getByLabel('邮箱', { exact: true }).fill('qa@example.invalid');
		await login.getByRole('button', { name: '发送验证码' }).click();
		await login.getByText('验证码已发送，60 秒后可以重新发送').waitFor();
		const resend = login.getByRole('button', { name: /^重新发送（\d+）$/ });
		await resend.waitFor();
		assert.ok(await resend.isDisabled(), 'the code waits a minute before it goes out again');
		assert.deepEqual(await page.evaluate(() => window.model.controls.codes), ['qa@example.invalid']);
		await login.getByLabel('验证码', { exact: true }).fill('482913');
		await page.evaluate(() => { window.model.controls.twoFactor = true; });
		await login.getByRole('button', { name: '登录', exact: true }).click();
		await login.getByText('第 2 步，共 3 步 · 两步验证').waitFor();
		assert.equal(await page.evaluate(() => window.model.controls.signIn.code), '482913', 'the email code signs in');
		const totp = login.locator('input[autocomplete="one-time-code"]');
		await totp.fill('000000');
		await login.getByRole('button', { name: '验证', exact: true }).click();
		await login.locator('.ow-field-error').filter({ hasText: '两步验证码错误' }).waitFor();
		assert.equal(await totp.getAttribute('aria-invalid'), 'true');
		await totp.fill('123456');
		await login.getByRole('button', { name: '验证', exact: true }).click();
		await login.getByText('第 3 步，共 3 步 · 选择订阅').waitFor();
		await login.getByRole('radio', { name: /测试套餐 1/ }).check();
		await login.getByRole('button', { name: '使用', exact: true }).click();
		await login.waitFor({ state: 'detached' });
		await page.waitForFunction(() => window.model.saved.source === 'account-plan-1');
		assert.deepEqual(errors, []);
	} finally { await page.close(); }
}
// 订阅: the providers' accounts and the other subscriptions in two groups, then 覆写. A tap uses a
// subscription and its arrow opens its nodes; ⋯ holds 测速 first, then the rest; a double tap opens
// its page. 添加 is a page of its own. A node opens its settings: a subscription's keeps a change
// through updates until 还原, one added by hand can be deleted, with 撤销 for five seconds.
async function checkSubscriptions(browser, base) {
	const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, colorScheme: 'light', permissions: ['clipboard-read', 'clipboard-write'] });
	const errors = [];
	page.on('pageerror', (e) => errors.push(e.message));
	const toast = (text) => page.locator('.ow-toast').filter({ hasText: text });
	const menuItems = () => page.getByRole('menu').locator('button').allTextContents();
	try {
		await page.goto(base + '/#subscriptions');
		await page.locator('.ow-sub').first().waitFor();
		assert.deepEqual(await page.locator('.ow-source-group-head > strong').allTextContents(), ['示例服务商', '订阅', '覆写']);
		assert.equal(await page.locator('.ow-source-group-head > small').count(), 0, 'no note under a group');
		// Each subscription is a card of its own, a pill while it is one row.
		assert.equal(await sourceRow(page, '外部订阅').evaluate((el) => getComputedStyle(el).borderTopLeftRadius), '999px');
		// A tap uses a subscription: the check moves to it.
		const external = sourceRow(page, '外部订阅');
		await rowMain(external).click();
		await page.waitForFunction(() => window.model.saved.source === 'p1');
		await external.getByRole('img', { name: '正在使用' }).waitFor();
		assert.equal(await page.getByRole('img', { name: '正在使用' }).count(), 1, 'one subscription in use');
		await rowMain(sourceRow(page, '标准套餐')).click();
		await page.waitForFunction(() => window.model.saved.source === 'p0');
		await sourceRow(page, '标准套餐').getByRole('img', { name: '正在使用' }).waitFor();
		// Its arrow opens its nodes: the flag, the name over the protocol, the latency.
		await external.getByRole('button', { name: '展开「外部订阅」的节点' }).click();
		const nodeNames = external.locator('.ow-sub-nodes .ow-node-text > strong');
		await nodeNames.nth(3).waitFor();
		assert.deepEqual(await nodeNames.allTextContents(), ['香港 01', '日本 02', '美国 03', '新加坡 01']);
		await external.getByRole('button', { name: '收起「外部订阅」的节点' }).waitFor();
		// ⋯: 测速 first, then its update, details and link; editing; the node pool; 删除.
		await rowMore(external).click();
		assert.deepEqual(await menuItems(), ['测速', '更新', '详细信息', '复制订阅链接', '编辑名称和地址…', '编辑覆写…', '使用它的规则', '加入节点池', '删除…']);
		// 测速 measures every node of it, in use or not, and says how it went.
		await page.getByRole('menu').getByRole('menuitem', { name: '测速', exact: true }).click();
		await toast('「外部订阅」测速完成').filter({ hasText: /最快 \d+ ms/ }).waitFor();
		await external.locator('.ow-sub-nodes .ow-latency').filter({ hasText: /^\d+ ms$/ }).first().waitFor();
		// 复制订阅链接 copies the link, read only when asked for.
		await choose(page, rowMore(external), '复制订阅链接');
		await page.waitForFunction(async () => (await navigator.clipboard.readText()) === 'https://fixture.invalid/current');
		await toast('已复制订阅链接').waitFor();
		// 编辑覆写…: an override the router refuses keeps the editor open and marks the line.
		await choose(page, rowMore(external), '编辑覆写…');
		const override = page.getByRole('dialog', { name: '编辑「外部订阅」的覆写' });
		const yaml = override.getByLabel('覆写');
		await yaml.fill('prepend-rules:\n  - DOMAIN,a.example,DIRECT\n');
		await page.evaluate(() => { window.model.controls.fail = { policy: 'override_yaml line 2' }; });
		await override.getByRole('button', { name: '保存', exact: true }).click();
		await override.getByText('第 2 行：YAML 写法不对', { exact: true }).waitFor();
		assert.equal(await yaml.getAttribute('aria-invalid'), 'true');
		await page.evaluate(() => { delete window.model.controls.fail; });
		await override.getByRole('button', { name: '保存', exact: true }).click();
		await override.waitFor({ state: 'detached' });
		assert.equal(await page.evaluate(() => window.model.saved.policy.overrides?.p1), 'prepend-rules:\n  - DOMAIN,a.example,DIRECT\n');
		// 全局覆写 has a row of its own under 覆写.
		const global = page.getByRole('region', { name: '覆写' }).locator('.ow-kv').filter({ hasText: '全局覆写' });
		await global.getByText('未设置', { exact: true }).waitFor();
		await global.getByRole('button', { name: '编辑…', exact: true }).click();
		const globalEditor = page.getByRole('dialog', { name: '编辑全局覆写' });
		await globalEditor.getByLabel('覆写').fill('dns:\n  nameserver:\n    - https://dns.example/dns-query\n');
		await globalEditor.getByRole('button', { name: '保存', exact: true }).click();
		await globalEditor.waitFor({ state: 'detached' });
		await global.getByText('已设置 3 行', { exact: true }).waitFor();
		assert.match(await page.evaluate(() => window.model.saved.policy.override), /^dns:/);
		// A double tap opens its page without using it: what it is on the left, its nodes on the
		// right, 更新 and ⋯ above.
		await rowMain(external).dblclick();
		const detail = page.locator('.ow-source-page');
		await detail.getByRole('heading', { name: '外部订阅', level: 1 }).waitFor();
		assert.equal(await page.evaluate(() => decodeURIComponent(location.hash)), '#subscriptions/source:p1');
		assert.equal(await page.evaluate(() => window.model.saved.source), 'p0', 'a double tap opens, it does not use');
		await detail.locator('.ow-page-note').filter({ hasText: /^4 个节点$/ }).waitFor();
		await detail.locator('.ow-source-problem').filter({ hasText: '新版本无法使用，点更新查看原因' }).getByRole('button', { name: '重试', exact: true }).waitFor();
		await detail.locator('.ow-banner').filter({ hasText: '上次更新后，订阅里不再有 1 个改过的节点，这些修改已移除。' }).waitFor();
		await detail.locator('.ow-source-info .ow-kv').filter({ hasText: '来源' }).getByText('fixture.invalid', { exact: true }).waitFor();
		assert.equal(await detail.locator('.ow-source-nodes').getByRole('button', { name: '测速', exact: true }).count(), 0, '测速 is in the ⋯');
		await detail.getByRole('button', { name: /^编辑覆写/ }).getByText('已设置', { exact: true }).waitFor();
		assert.equal(await detail.getByRole('switch', { name: '加入节点池' }).getAttribute('aria-checked'), 'false');
		await detail.locator('.ow-page-head').getByRole('button', { name: '「外部订阅」的更多操作' }).click();
		assert.ok(!(await menuItems()).includes('详细信息'), 'its page\'s menu leaves out 详细信息');
		await page.keyboard.press('Escape');
		const search = detail.getByRole('searchbox', { name: '搜索这个订阅里的节点' });
		const listed = detail.locator('.ow-node-list .ow-node-row');
		await listed.nth(3).waitFor();
		await search.fill('日本');
		await page.waitForFunction(() => document.querySelectorAll('.ow-source-page .ow-node-list .ow-node-row').length === 1);
		await search.fill('');
		await listed.nth(3).waitFor();
		// A subscription's node keeps its name and protocol; a change stays, marked, until 还原.
		await detail.locator('.ow-node-list').getByRole('button', { name: /^美国 03/ }).click();
		const node = page.locator('.ow-node-page');
		await node.getByRole('heading', { name: '美国 03', level: 1 }).waitFor();
		assert.equal(await node.getByLabel('名称', { exact: true }).getAttribute('readonly'), '', 'a subscription\'s node keeps its name');
		assert.ok(await node.getByRole('combobox', { name: '协议' }).isDisabled());
		assert.deepEqual(await node.locator('.ow-node-section > h3').allTextContents(), ['认证', '传输', 'TLS', '高级']);
		await node.getByLabel('服务器地址', { exact: true }).fill('us-edge.example.com');
		await node.locator('.ow-page-head').getByRole('button', { name: '保存', exact: true }).click();
		await toast('已保存节点').filter({ hasText: '美国 03' }).waitFor();
		await detail.locator('.ow-node-list').getByRole('button', { name: /^美国 03/ }).getByText(/已修改/).waitFor();
		await detail.locator('.ow-node-list').getByRole('button', { name: /^美国 03/ }).click();
		await node.getByText('已修改，订阅更新后保留', { exact: true }).waitFor();
		assert.equal(await node.getByLabel('服务器地址', { exact: true }).inputValue(), 'us-edge.example.com');
		await node.locator('.ow-node-foot').getByRole('button', { name: '还原为订阅中的设置' }).click();
		const restoring = page.getByRole('dialog', { name: '还原「美国 03」？' });
		await restoring.getByRole('button', { name: '还原', exact: true }).click();
		await toast('已还原节点').waitFor();
		await node.getByText('已修改，订阅更新后保留', { exact: true }).waitFor({ state: 'detached' });
		assert.equal(await node.getByLabel('服务器地址', { exact: true }).inputValue(), 'node03.example.com');
		await node.locator('.ow-back-link').click();
		await detail.getByRole('heading', { name: '外部订阅', level: 1 }).waitFor();
		// 添加 is a page: the link and an optional name, labelled where they are typed; the other ways
		// in beside them, and a node by hand by its protocol.
		await go(page, '订阅');
		await page.locator('.ow-page-head').getByRole('button', { name: '添加', exact: true }).click();
		const add = page.locator('.ow-add-page');
		await add.getByRole('heading', { name: '添加订阅', level: 1 }).waitFor();
		assert.equal(await page.locator('dialog[open]').count(), 0, '添加 is a page, not a dialog');
		assert.deepEqual(await add.locator('.ow-form-card .ow-field > span:first-child').allTextContents(), ['订阅链接', '名称']);
		assert.equal(await add.getByLabel('名称', { exact: true }).getAttribute('placeholder'), '可选');
		assert.deepEqual(await add.locator('.ow-kv-list:not(.ow-protocols) .ow-label > span').allTextContents(), ['登录服务商', '导入文件…', '导入节点…']);
		assert.ok(await add.locator('.ow-protocols .ow-kv-link').count() > 10, 'a node by hand, by any protocol');
		await page.waitForFunction(() => document.activeElement?.closest('.ow-add-page input[type="url"]'));
		await add.getByLabel('订阅链接', { exact: true }).fill('https://sub.example/feed');
		await add.locator('.ow-page-head').getByRole('button', { name: '导入', exact: true }).click();
		await toast('已添加订阅').filter({ hasText: 'sub.example' }).waitFor();
		const added = sourceRow(page, 'sub.example');
		await added.waitFor();
		// 删除 asks first: what goes cannot be had back.
		await choose(page, rowMore(added), '删除…');
		const removing = page.getByRole('dialog', { name: '删除「sub.example」？' });
		await removing.getByText(/无法找回/).waitFor();
		await removing.getByRole('button', { name: '删除', exact: true }).click();
		await added.waitFor({ state: 'detached' });
		assert.equal(await page.evaluate(() => window.model.sources.some((s) => s.name === 'sub.example')), false);
		// A provider's subscription leaves with its account: its menu has no 删除.
		await rowMore(sourceRow(page, '标准套餐')).click();
		assert.equal(await page.getByRole('menu').getByRole('menuitem', { name: /^删除/ }).count(), 0, 'a provider\'s subscription leaves with its account');
		await page.keyboard.press('Escape');
		// 导入文件… picks a file at once and imports it under its name.
		const chooser = page.waitForEvent('filechooser');
		await addWay(page, '导入文件…');
		await (await chooser).setFiles({ name: 'home.yaml', mimeType: 'text/plain', buffer: Buffer.from('proxies: []\n') });
		await toast('已添加订阅').filter({ hasText: 'home' }).waitFor();
		assert.equal(await page.evaluate(() => window.model.sources.find((s) => s.name === 'home')?.kind), 'file');
		// 导入节点: share links, one a line, recognised as they are typed.
		await addWay(page, '导入节点…');
		const nodes = page.getByRole('dialog', { name: '导入节点' });
		await placed(nodes, { width: 1280, height: 900 }, 600);
		assert.equal(await nodes.getByLabel('名称').inputValue(), '我的节点');
		const links = nodes.getByLabel('分享链接');
		await links.fill('vless://a@hk4.example.com:443#香港 04\nnot a link');
		await nodes.getByText('第 2 行无效：不是支持的分享链接').waitFor();
		assert.ok(await nodes.getByRole('button', { name: '导入', exact: true }).isDisabled(), 'an invalid line holds the import');
		await links.fill('vless://a@hk4.example.com:443#香港 04\ntrojan://b@sg3.example.com:443#新加坡 03');
		await nodes.getByText('识别出 2 个节点').waitFor();
		await nodes.getByRole('button', { name: '导入 2 个节点' }).click();
		await nodes.waitFor({ state: 'detached' });
		const mine = sourceRow(page, '我的节点');
		await mine.waitFor();
		const made = await page.evaluate(() => window.model.sources.find((s) => s.pasted));
		assert.deepEqual([made.kind, made.links], ['file', 'vless://a@hk4.example.com:443#香港 04\ntrojan://b@sg3.example.com:443#新加坡 03']);
		await page.waitForFunction(() => window.model.sources.find((s) => s.pasted)?.ready);
		assert.equal(await rowRefresh(mine).count(), 0, 'pasted nodes have nothing to update from');
		await choose(page, rowMore(mine), '导入更多节点…');
		const more = page.getByRole('dialog', { name: '导入更多节点' });
		await more.getByLabel('分享链接').fill('ss://c@jp5.example.com:8388#日本 05');
		await more.getByRole('button', { name: '导入 1 个节点' }).click();
		await more.waitFor({ state: 'detached' });
		await page.waitForFunction(() => window.model.sources.find((s) => s.pasted).links.split('\n').length === 3);
		// A node by hand: its protocol on 添加 opens its form; added, it goes with the other nodes
		// added by hand, which no update touches.
		await addWay(page, 'Shadowsocks');
		await node.getByRole('heading', { name: '添加 Shadowsocks 节点', level: 1 }).waitFor();
		await node.getByLabel('名称', { exact: true }).fill('家里 01');
		await node.getByLabel('服务器地址', { exact: true }).fill('home.example.com');
		await node.getByLabel('端口', { exact: true }).fill('8388');
		await node.locator('.ow-password input').first().fill('fixture');
		assert.equal(await node.getByLabel('端口', { exact: true }).evaluate((el) => getComputedStyle(el).textAlign), 'right', 'a port on the right, like the values');
		assert.doesNotMatch(await node.locator('.ow-node-form').innerText(), /\bnull\b|undefined/, 'a section without fields leaves nothing behind');
		for (const scheme of ['dark', 'light']) {
			await page.emulateMedia({ colorScheme: scheme });
			await page.screenshot({ path: path.join(output, 'node-form' + (scheme === 'dark' ? '-dark' : '') + '-1280.png') });
		}
		await node.locator('.ow-page-head').getByRole('button', { name: '添加', exact: true }).click();
		await toast('已添加节点').filter({ hasText: '家里 01' }).waitFor();
		await detail.getByRole('heading', { name: '手动添加的节点', level: 1 }).waitFor();
		await detail.locator('.ow-source-info .ow-kv').filter({ hasText: '来源' }).getByText('手动添加', { exact: true }).waitFor();
		await go(page, '订阅');
		const own = sourceRow(page, '手动添加的节点');
		assert.equal(await rowRefresh(own).count(), 0, 'nodes added by hand have nothing to update from');
		await rowMore(own).click();
		assert.deepEqual(await menuItems(), ['测速', '详细信息', '编辑名称…', '编辑覆写…', '加入节点池', '删除…']);
		await page.keyboard.press('Escape');
		// Its node keeps its name editable and can be deleted, with 撤销 for five seconds.
		await own.getByRole('button', { name: '展开「手动添加的节点」的节点' }).click();
		await own.locator('.ow-sub-nodes').getByRole('button', { name: /^家里 01/ }).click();
		await node.getByRole('heading', { name: '家里 01', level: 1 }).waitFor();
		assert.equal(await node.getByLabel('名称', { exact: true }).getAttribute('readonly'), null, 'a node added by hand keeps its name editable');
		assert.equal(await node.locator('.ow-password input').first().inputValue(), 'fixture');
		const nodeCount = (n) => page.waitForFunction((n) => (window.model.sources.find((s) => s.source === 'local:manual')?.node_count || 0) === n, n);
		await choose(page, node.getByRole('button', { name: '「家里 01」的更多操作' }), '删除');
		const gone = toast('已删除「家里 01」');
		await nodeCount(0);
		await gone.getByRole('button', { name: '撤销' }).click();
		await nodeCount(1);
		await gone.waitFor({ state: 'detached' });
		await own.locator('.ow-sub-nodes').getByRole('button', { name: /^家里 01/ }).click();
		await choose(page, node.getByRole('button', { name: '「家里 01」的更多操作' }), '删除');
		await nodeCount(0);
		await gone.waitFor();
		await page.waitForTimeout(4000);
		assert.ok(await gone.isVisible(), 'the undo stays for five seconds');
		await gone.waitFor({ state: 'detached', timeout: 3000 });
		await nodeCount(0);
		// Each choice offers its list: VLESS's 流控 is none or Vision; UDP 封装 is XUDP, the core's
		// default, or packetaddr.
		await go(page, '订阅');
		await addWay(page, 'VLESS');
		await node.getByRole('heading', { name: '添加 VLESS 节点', level: 1 }).waitFor();
		const choice = (label) => node.locator('label.ow-field').filter({ has: page.getByText(label, { exact: true }) }).locator('select');
		await choice('流控').waitFor();
		assert.deepEqual(await choice('流控').locator('option').allTextContents(), ['默认', 'xtls-rprx-vision']);
		assert.deepEqual(await choice('UDP 封装').locator('option').allTextContents(), ['xudp', 'packetaddr']);
		await choice('流控').selectOption('xtls-rprx-vision');
		await choice('UDP 封装').selectOption('packetaddr');
		assert.deepEqual([await choice('流控').inputValue(), await choice('UDP 封装').inputValue()], ['xtls-rprx-vision', 'packetaddr']);
		await page.screenshot({ path: path.join(output, 'vless-form-1280.png') });
		await node.locator('section[aria-label="高级"]').screenshot({ path: path.join(output, 'vless-advanced-1280.png') });
		assert.deepEqual(errors, []);
	} finally { await page.close(); }
}
// 活动: a row's × closes its connection at once; 全部关闭 asks; the list sorts by rate.
async function checkActivity(browser, base) {
	const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, colorScheme: 'light' });
	const errors = [];
	page.on('pageerror', (e) => errors.push(e.message));
	try {
		await page.goto(base + '/#connections');
		const rows = page.locator('.ow-connections tbody tr');
		await rows.first().waitFor();
		await page.getByRole('button', { name: '关闭连接 media.example:443' }).click();
		assert.equal(await page.locator('dialog[open]').count(), 0, 'one connection closes without a question');
		await page.waitForFunction(() => JSON.stringify(window.model.controls.closed) === '["c"]');
		await page.getByRole('button', { name: '关闭连接 media.example:443' }).waitFor({ state: 'detached' });
		await page.getByRole('button', { name: '全部关闭', exact: true }).click();
		const all = page.getByRole('dialog', { name: '关闭全部连接？' });
		await all.getByText('正在进行的 2 条连接会断开，下载和通话会中断；应用通常会自己重连。').waitFor();
		await all.getByRole('button', { name: '全部关闭', exact: true }).click();
		await page.waitForFunction(() => window.model.controls.closed.at(-1) === '*');
		await page.getByRole('button', { name: /^关闭连接 / }).first().waitFor({ state: 'detached' });
		// The list beside the filters sorts where the rate, traffic and duration columns do not show.
		await page.goto(base + '/?scenario=sort#connections');
		await rows.first().waitFor();
		await page.evaluate(() => window.model.controls.rate('c-cn', 9 * 2 ** 20));
		const sort = page.getByRole('combobox', { name: '排序' });
		await sort.selectOption({ label: '按速率排序' });
		await page.waitForFunction(() => document.querySelector('.ow-connections tbody tr')?.textContent.includes('www.baidu.com'), null, { timeout: 12000 });
		await sort.selectOption({ label: '按时间排序' });
		await page.waitForFunction(() => document.querySelector('.ow-connections tbody tr')?.textContent.includes('media.example'));
		assert.deepEqual(errors, []);
	} finally { await page.close(); }
}
// 规则: the plans beside the plan shown: the default one on the routing template, the subscription's
// own to look at and copy, the user's; the groups tab with the groups and the regions; and the
// one-time note about the upgrade.
async function checkPlans(browser, base) {
	const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, colorScheme: 'light' });
	const errors = [];
	page.on('pageerror', (e) => errors.push(e.message));
	const policy = () => page.evaluate(() => window.model.saved.policy);
	const daily = () => page.evaluate(() => window.model.saved.policy.plans.find((p) => p.id === 'daily'));
	try {
		await page.goto(base + '/#rules');
		const side = page.getByRole('complementary', { name: '方案' });
		const head = page.locator('.ow-plan-head');
		const planItem = (name) => side.locator('.ow-plan-item').filter({ has: page.locator('.ow-plan-text > strong', { hasText: new RegExp('^' + name + '$') }) });
		const planMore = (name) => planItem(name).getByRole('button', { name: '「' + name + '」的更多操作' });
		const inUse = () => side.locator('.ow-plan-row[aria-current="true"] .ow-plan-text > strong').textContent();
		await head.getByRole('heading', { name: '日常' }).waitFor();
		assert.deepEqual(await side.locator('.ow-plan-row strong').allTextContents(), ['默认', '示例服务商 · 标准套餐', '日常'], 'the default, the subscription\'s, then the user\'s');
		assert.equal(await inUse(), '日常', 'the plan in use is checked');
		assert.deepEqual(await side.locator('.ow-plan-icon').evaluateAll((els) => els.map((el) => el.dataset.tint)), ['indigo', 'blue', 'gray'],
			'the default plan\'s shield, the subscription\'s link, a list for a plan with no icon');
		assert.equal(await side.locator('.ow-plan-note').count(), 0, 'the template\'s date is no line of the list');
		// The plan's title is its name alone.
		assert.equal(await head.locator('.ow-plan-title > h2').textContent(), '日常');
		assert.equal(await head.locator('small, .ow-tag').count(), 0, 'no count, note or tag beside it');
		// Once after the upgrade: the old rules became a plan, which is in use.
		const note = page.locator('.ow-banner').filter({ hasText: '原来的规则已经放进方案「日常」' });
		await note.getByRole('button', { name: '知道了' }).click();
		await note.waitFor({ state: 'detached' });
		assert.equal((await policy()).upgraded, undefined, 'the note shows once');
		// The new rule's ways out sit under their heads.
		await page.locator('.ow-page-head').getByRole('button', { name: '新建规则' }).click();
		const adding = page.getByRole('region', { name: '新建规则' });
		await adding.locator('.ow-target-group > h3').first().waitFor();
		const heads = await adding.locator('.ow-target-group > h3').allTextContents();
		assert.deepEqual(heads, ['策略组', '地区'], 'targets under their heads, no exit while none is on');
		await adding.getByRole('button', { name: '取消', exact: true }).click();
		await adding.waitFor({ state: 'detached' });
		// 检查模板更新, in the default plan's menu, says in a toast when the template is the newest.
		await choose(page, planMore('默认'), '检查模板更新');
		await page.locator('.ow-toast').filter({ hasText: '分流模板已是最新' }).waitFor();
		// Choosing a plan uses it. The default plan follows the template and is never changed: a change
		// to it is made on a copy, 默认 - 1, which takes its place.
		await planItem('默认').locator('.ow-plan-row').click();
		await page.waitForFunction(() => window.model.saved.policy.plan_id === 'default');
		await head.getByRole('heading', { name: '默认' }).waitFor();
		assert.equal(await inUse(), '默认');
		await page.locator('.ow-rule-table').first().getByRole('button', { name: /^OpenAI 规则集/ }).waitFor();
		assert.equal(await page.locator('.ow-rule-final .ow-rule-name svg').count(), 0, '其他流量 has no lock');
		await page.locator('.ow-rule-final .ow-rule-open').click();
		const fallback = page.getByRole('region', { name: '其他流量' });
		await fallback.getByRole('radio', { name: /^Proxy(?![A-Za-z0-9])/ }).check();
		await page.waitForFunction(() => {
			const { plans, plan_id } = window.model.saved.policy;
			const copy = plans.find((p) => p.id === plan_id);
			return copy?.name === '默认 - 1' && copy.final === 'local:Proxy' && copy.rules.length === 8 && !plans.find((p) => p.id === 'default')?.edited;
		});
		await fallback.locator('.ow-back-link').click();
		await head.getByRole('heading', { name: '默认 - 1' }).waitFor();
		assert.equal(await inUse(), '默认 - 1', 'the copy takes the default plan\'s place');
		// The subscription's own routing follows the subscription; a copy of it is named after it
		// unless a name is typed.
		await planItem('示例服务商 · 标准套餐').locator('.ow-plan-row').click();
		await page.waitForFunction(() => window.model.saved.policy.plan_id === 'subscription');
		await head.getByRole('heading', { name: '示例服务商 · 标准套餐' }).waitFor();
		await page.locator('.ow-rule-table').first().getByText('Streaming', { exact: true }).waitFor();
		assert.equal(await page.locator('.ow-page-head').getByRole('button', { name: '新建规则' }).count(), 1, 'a rule can be added, to a copy');
		await choose(page, planMore('示例服务商 · 标准套餐'), '复制方案…');
		const copying = page.getByRole('dialog', { name: '复制方案' });
		assert.equal(await copying.getByLabel('名称').inputValue(), '');
		assert.equal(await copying.getByLabel('名称').getAttribute('placeholder'), '示例服务商 · 标准套餐 - 1');
		await copying.getByRole('radio', { name: '飞机' }).click();
		await copying.getByRole('checkbox', { name: '创建后改用这套方案' }).uncheck();
		await copying.getByRole('button', { name: '复制', exact: true }).click();
		await copying.waitFor({ state: 'detached' });
		let saved = await policy();
		const copy = saved.plans.find((p) => p.name === '示例服务商 · 标准套餐 - 1');
		assert.deepEqual([saved.plan_id, copy.rules.length, copy.final, copy.icon], ['subscription', 4, 'local:watch', 'plane'], 'the copy waits, with the subscription\'s rules and its icon');
		await head.getByRole('heading', { name: '示例服务商 · 标准套餐 - 1' }).waitFor();
		assert.equal(await planItem('示例服务商 · 标准套餐 - 1').locator('.ow-plan-icon').getAttribute('data-tint'), 'cyan');
		// A new plan from the template, used at once, with an icon no plan has; renamed with another
		// icon; deleted, which goes back to the default.
		await side.getByRole('button', { name: '新建方案' }).click();
		const naming = page.getByRole('dialog', { name: '新建方案' });
		assert.equal(await naming.getByLabel('名称').inputValue(), '');
		assert.equal(await naming.getByLabel('名称').getAttribute('placeholder'), '默认 - 2');
		assert.equal(await naming.locator('[role="radio"][aria-checked="true"]').getAttribute('aria-label'), '公文包');
		assert.ok(await naming.getByRole('checkbox', { name: '创建后改用这套方案' }).isChecked());
		await naming.getByRole('button', { name: '创建' }).click();
		await naming.waitFor({ state: 'detached' });
		saved = await policy();
		const fresh = saved.plans.find((p) => p.id === saved.plan_id);
		assert.ok(fresh.id.startsWith('plan-') && fresh.name === '默认 - 2' && fresh.icon === 'briefcase' && fresh.rules.length === 8, 'the new plan starts from the template, named after it, and is in use');
		await choose(page, planMore('默认 - 2'), '重命名和图标…');
		const renaming = page.getByRole('dialog', { name: '重命名和图标' });
		await renaming.getByLabel('名称').fill('游戏');
		await renaming.getByRole('radio', { name: '手柄' }).click();
		await renaming.getByRole('button', { name: '重命名' }).click();
		await head.getByRole('heading', { name: '游戏' }).waitFor();
		assert.equal((await policy()).plans.find((p) => p.name === '游戏').icon, 'game');
		await choose(page, planMore('游戏'), '删除方案…');
		const removing = page.getByRole('dialog', { name: '删除「游戏」？' });
		await removing.getByText(/这是正在使用的方案，删除后改用「默认」/).waitFor();
		await removing.getByRole('button', { name: '删除', exact: true }).click();
		await page.waitForFunction(() => window.model.saved.policy.plan_id === 'default' && !window.model.saved.policy.plans.some((p) => p.name === '游戏'));
		await planItem('日常').locator('.ow-plan-row').click();
		await page.waitForFunction(() => window.model.saved.policy.plan_id === 'daily');
		// 策略组: the basics and the services, then the regions; the networks and exits are the router's, on 设置.
		await page.getByRole('group', { name: '规则或策略组' }).getByRole('button', { name: /^策略组/ }).click();
		const tab = page.locator('.ow-groups-tab');
		await tab.waitFor();
		assert.deepEqual(await tab.locator('.ow-group-section-head > strong').allTextContents(), ['基础', '服务', '地区']);
		assert.equal(await tab.locator('.ow-group-section-head > small').count(), 0, 'no notes under the heads');
		assert.deepEqual(await tab.locator('section[aria-label="基础"] .ow-group-open-text > strong').allTextContents(), ['Proxy', 'Auto'], 'Proxy and Auto are there in every plan');
		// In the plan in use a group's row says how it picks and the node it uses now, with that node's
		// latency; it opens to its nodes, as the home panel shows them.
		await page.evaluate(() => {
			const { probes } = window.model;
			const measured_at = Math.floor(Date.now() / 1000);
			for (const method of Object.keys(probes))
				for (const n of ['01', '02', '03', '04']) {
					const node = 'node:' + n.padStart(32, '0');
					probes[method][node] = { node, measured_at, latency: { measured_at, delay_ms: 40 + Number(n) } };
				}
		});
		await go(page, '首页');
		await go(page, '规则');
		await tab.waitFor();
		const watch = tab.locator('.ow-group-row').filter({ has: page.locator('.ow-group-open-text > strong', { hasText: /^流媒体$/ }) });
		await watch.locator('.ow-group-open-text > small').filter({ hasText: /^手选 · \S/ }).waitFor();
		await watch.locator('.ow-latency').filter({ hasText: /^\d+ ms$/ }).waitFor();
		await watch.locator('.ow-group-open-text').click();
		// Its details beside the plans: its members as the node panel shows them, then its settings.
		const live = page.locator('.ow-rule-pane').and(page.getByRole('region', { name: '流媒体' }));
		await live.locator('.ow-group-detail').getByRole('button', { name: /^香港 01/ }).waitFor();
		await live.getByRole('button', { name: '编辑策略组' }).waitFor();
		assert.deepEqual(await live.locator('.ow-rule-detail > section > span:first-child').allTextContents(), ['成员', '设置']);
		assert.deepEqual(await live.locator('.ow-kv .ow-label > span').allTextContents(), ['类型', '成员', '被规则使用']);
		await live.locator('.ow-kv').filter({ hasText: '类型' }).getByText('手选', { exact: true }).waitFor();
		await live.locator('.ow-back-link').click();
		await live.waitFor({ state: 'detached' });
		await page.screenshot({ path: path.join(output, 'plan-groups-1280.png'), fullPage: true });
		await choose(page, page.getByRole('button', { name: '「香港」的更多操作' }), '隐藏');
		await page.waitForFunction(() => JSON.stringify(window.model.saved.policy.plans.find((p) => p.id === 'daily').hidden_regions) === '["HK"]');
		await tab.locator('.ow-group-item.is-off').getByText('已隐藏').waitFor();
		// A group by its nodes' names.
		await page.locator('.ow-page-head').getByRole('button', { name: '新建策略组' }).click();
		const group = page.getByRole('dialog', { name: '新建策略组' });
		await group.getByLabel('名称', { exact: true }).fill('香港节点');
		await group.getByLabel('按名称匹配（可选）').fill('(?i)香港');
		await group.getByText('现在匹配 1 个节点').waitFor();
		await group.getByRole('button', { name: '创建' }).click();
		await group.waitFor({ state: 'detached' });
		const made = (await daily()).groups.find((g) => g.name === '香港节点');
		assert.deepEqual([made.filter, made.members.length], ['(?i)香港', 0]);
		assert.deepEqual(errors, []);
	} finally { await page.close(); }
}
// 设置 › 组网 and 链式出口: the router's networks and exits, shared by every plan, among the other
// settings as the apps order them. A row opens its item, 启用 first: without a network of its kind the
// row's dialog is the form, and 启用 adds the network once the form is complete; 删除网络 empties it
// again. Rules of every plan can go to the networks and to VPN Gate while it is on.
async function checkNetworks(browser, base) {
	const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, colorScheme: 'light' });
	const errors = [];
	page.on('pageerror', (e) => errors.push(e.message));
	const policy = () => page.evaluate(() => window.model.saved.policy);
	const writes = () => page.evaluate(() => window.model.controls.exitWrites || []);
	const row = (name) => page.locator('button.ow-kv-link').filter({ has: page.locator('.ow-label > span', { hasText: new RegExp('^' + name + '$') }) });
	const value = (name, text) => row(name).locator('.ow-kv-value').filter({ hasText: new RegExp('^' + text + '$') });
	const status = (dialog) => dialog.locator('.ow-kv').filter({ has: page.locator('.ow-label', { hasText: /^状态$/ }) }).locator('.ow-kv-value');
	const open = async (name) => {
		await row(name).click();
		const dialog = page.getByRole('dialog', { name });
		await dialog.getByRole('switch', { name: '启用' }).waitFor();
		return dialog;
	};
	const shut = async (dialog) => {
		await page.keyboard.press('Escape');
		await dialog.waitFor({ state: 'detached' });
	};
	try {
		await page.goto(base + '/#settings');
		await page.getByRole('heading', { name: '设置', exact: true }).waitFor();
		assert.deepEqual(await page.locator('.ow-set-group').evaluateAll((els) => els.map((el) => el.getAttribute('aria-label'))),
			['代理', '测速', '更新', 'DNS', '组网', '链式出口', '故障与恢复', '检查', '备份与恢复'], 'the groups in the apps\' order');
		const hours = page.getByRole('spinbutton', { name: '更新间隔（小时）' });
		assert.deepEqual(await hours.evaluate((el) => [getComputedStyle(el).backgroundColor, getComputedStyle(el).boxShadow]), ['rgba(0, 0, 0, 0)', 'none'], 'a settings row\'s input draws no box');
		assert.equal(await page.getByRole('textbox', { name: '测试 URL' }).evaluate((el) => getComputedStyle(el).textAlign), 'right', 'its text on the right');
		const meshGroup = page.getByRole('region', { name: '组网' });
		const exitGroup = page.getByRole('region', { name: '链式出口' });
		for (const g of [meshGroup, exitGroup]) assert.equal(await g.locator('.ow-set-head, :scope > small').count(), 0, 'a group without a note');
		assert.deepEqual(await meshGroup.locator('.ow-label > span').allTextContents(), ['Tailscale', 'ZeroTier', 'EasyTier']);
		assert.deepEqual(await meshGroup.locator('.ow-kv-value').allTextContents(), ['关闭', '关闭', '关闭']);
		assert.deepEqual(await exitGroup.locator('.ow-label > span').allTextContents(), ['WARP', 'VPN Gate']);
		assert.deepEqual(await exitGroup.locator('.ow-kv-value').allTextContents(), ['未启用', '未启用']);
		// A row says what it is set to, not what it does: of 代理 and 测速, only 区域绕过 has a line
		// under it, that global mode ignores it.
		assert.deepEqual(await page.getByRole('region', { name: '代理' }).locator('.ow-label > small').allTextContents(), ['全局模式下不生效']);
		assert.deepEqual(await page.getByRole('region', { name: '测速' }).locator('.ow-label > small').allTextContents(), []);
		for (const scheme of ['light', 'dark']) {
			await page.emulateMedia({ colorScheme: scheme });
			for (const [part, at, block] of [['top', page.getByRole('heading', { name: '设置', exact: true }), 'start'], ['middle', meshGroup, 'center'], ['bottom', page.getByRole('region', { name: '备份与恢复' }), 'end']]) {
				await at.evaluate((el, b) => el.scrollIntoView({ block: b }), block);
				await page.screenshot({ path: path.join(output, 'settings-' + part + (scheme === 'dark' ? '-dark' : '') + '-1280.png') });
			}
		}
		await page.emulateMedia({ colorScheme: 'light' });
		for (const scheme of ['dark', 'light']) {
			await page.emulateMedia({ colorScheme: scheme });
			for (const name of ['Tailscale', 'ZeroTier']) {
				const dialog = await open(name);
				await page.screenshot({ path: path.join(output, 'network-' + name.toLowerCase() + '-form' + (scheme === 'dark' ? '-dark' : '') + '-1280.png') });
				await shut(dialog);
			}
		}
		// Tailscale: the form, named after its kind, 启用 first, no kind to pick and no hints.
		const tailscale = await open('Tailscale');
		const on = tailscale.getByRole('switch', { name: '启用' });
		assert.equal(await tailscale.locator('form > :first-child [role=switch]').count(), 1, '启用 comes first');
		assert.equal(await tailscale.getByRole('group', { name: '网络类型' }).count(), 0, 'no kind to pick');
		assert.equal(await tailscale.getByLabel('名称', { exact: true }).inputValue(), 'Tailscale');
		const fields = await tailscale.locator('form .ow-field').evaluateAll((els) => els.map((el) => {
			const [label, input] = [el.firstElementChild, el.querySelector('input, select, textarea')];
			const a = label.getBoundingClientRect(), b = input.getBoundingClientRect(), form = el.closest('form').getBoundingClientRect();
			return { label: label.textContent, beside: b.left >= a.right && Math.abs(b.top - a.top) < 12, fills: Math.abs(b.right - form.right) < 1 };
		}));
		assert.deepEqual(fields.filter((f) => !f.beside || !f.fills), [], 'each input fills the space right of its label');
		// A one-line input after its label draws no box and puts its text on the right; in a dialog the
		// label and the input share one card row, which the keyboard's focus rings.
		const looks = (input) => input.evaluate((el) => {
			const style = getComputedStyle(el), row = getComputedStyle(el.closest('.ow-field'), '::before');
			return { background: style.backgroundColor, box: style.boxShadow, align: style.textAlign, card: row.content, ring: row.boxShadow, tall: row.height === style.height };
		});
		const host = await looks(tailscale.getByLabel('设备名'));
		assert.deepEqual([host.background, host.box, host.align, host.card, host.tall], ['rgba(0, 0, 0, 0)', 'none', 'right', '""', true]);
		const via = await looks(tailscale.getByRole('combobox', { name: '经由' }));
		assert.ok(via.box !== 'none' && via.card === 'none', 'a select keeps its box, without a card row');
		await tailscale.getByLabel('名称', { exact: true }).focus();
		await page.keyboard.press('Tab');
		assert.match((await looks(tailscale.getByLabel('设备名'))).ring, / 0px 0px 0px 1.5px inset$/, 'the focus rings the row');
		assert.equal(await tailscale.locator('.ow-field > small, .ow-hint, .ow-modal-head p').count(), 0, 'no explanatory text');
		// Incomplete, 启用 says what is missing and stays off.
		await on.click();
		await page.waitForFunction(() => document.activeElement?.matches('dialog input[type=password]:invalid'));
		assert.equal(await on.getAttribute('aria-checked'), 'false');
		assert.equal((await policy()).mesh, undefined);
		// Complete, it adds the network to the router, its key apart.
		await tailscale.getByLabel('授权密钥').fill('tskey-auth-abc');
		await on.click();
		await tailscale.getByRole('button', { name: '删除网络' }).waitFor();
		let saved = await policy();
		assert.deepEqual([saved.mesh.length, saved.mesh[0].name, saved.mesh[0].kind, saved.mesh[0].hostname], [1, 'Tailscale', 'tailscale', 'openwrt']);
		assert.equal(JSON.stringify(saved).includes('tskey'), false, 'the key stays out of the settings');
		assert.ok(saved.plans.every((p) => !('mesh' in p) && !('exits' in p)), 'no plan holds it');
		assert.ok((await writes()).includes('mesh_secret'));
		assert.equal(await status(tailscale).textContent(), '已就绪');
		assert.doesNotMatch(await tailscale.innerText(), /undefined|null|NaN|false/);
		assert.equal(await tailscale.getByRole('switch', { name: '启用' }).getAttribute('aria-checked'), 'true');
		await page.screenshot({ path: path.join(output, 'network-tailscale-1280.png') });
		// Off, the network stays and its rules wait.
		await tailscale.getByRole('switch', { name: '启用' }).click();
		await page.waitForFunction(() => window.model.saved.policy.mesh?.[0]?.enabled === false);
		await status(tailscale).filter({ hasText: /^已停用$/ }).waitFor();
		await tailscale.getByRole('button', { name: '完成' }).click();
		await tailscale.waitFor({ state: 'detached' });
		await value('Tailscale', '已停用').waitFor();
		// 删除网络 asks first, then the form is there again, off.
		await open('Tailscale');
		await tailscale.getByRole('button', { name: '删除网络' }).click();
		await page.getByRole('dialog', { name: '删除网络「Tailscale」？' }).getByRole('button', { name: '删除', exact: true }).click();
		await tailscale.getByLabel('授权密钥').waitFor();
		assert.equal(await tailscale.getByRole('switch', { name: '启用' }).getAttribute('aria-checked'), 'false');
		assert.equal(await tailscale.getByLabel('名称', { exact: true }).inputValue(), 'Tailscale');
		assert.equal((await policy()).mesh, undefined);
		assert.ok((await writes()).includes('mesh_remove'));
		// Enter in the form turns it on as 启用 does.
		await tailscale.getByLabel('授权密钥').fill('tskey-auth-abc');
		await tailscale.getByLabel('授权密钥').press('Enter');
		await tailscale.getByRole('button', { name: '删除网络' }).waitFor();
		await tailscale.getByRole('button', { name: '完成' }).click();
		await value('Tailscale', '已就绪').waitFor();
		// ZeroTier needs no key; its node ID shows once the network has started.
		const zerotier = await open('ZeroTier');
		await zerotier.getByLabel('网络 ID').fill('8056c2e21c000001');
		await zerotier.getByRole('switch', { name: '启用' }).click();
		await zerotier.getByText('8f2a91c3d0', { exact: true }).waitFor();
		assert.equal(await status(zerotier).textContent(), '已就绪');
		await page.screenshot({ path: path.join(output, 'network-zerotier-1280.png') });
		await zerotier.getByRole('button', { name: '完成' }).click();
		await value('ZeroTier', '已就绪').waitFor();
		// A network restored from a backup comes without its key: it waits for it, given again in its dialog.
		await page.evaluate(() => {
			const p = window.model.saved.policy;
			p.mesh = [...p.mesh, { id: 'mrestored', name: '家里', kind: 'easytier', network: 'home', peers: ['tcp://public.easytier.top:11010'] }];
		});
		await go(page, '首页');
		await go(page, '设置');
		await value('EasyTier', '等待登录').waitFor();
		assert.equal(await row('EasyTier').locator('.ow-label > small').textContent(), '家里', 'a name other than its kind shows under it');
		const easytier = await open('EasyTier');
		await easytier.getByLabel('网络密码').fill('secret');
		await easytier.getByRole('button', { name: '保存' }).click();
		await status(easytier).filter({ hasText: /^已就绪$/ }).waitFor();
		assert.equal(await easytier.getByLabel('网络密码').count(), 0);
		await easytier.getByRole('button', { name: '完成' }).click();
		await value('EasyTier', '已就绪').waitFor();
		// WARP: switched on, the router registers a device; each change acts at once.
		const warp = await open('WARP');
		assert.equal(await warp.locator('.ow-modal-body > .ow-stack > :first-child [role=switch]').count(), 1, '启用 comes first');
		await warp.getByText('还没有注册').waitFor();
		await warp.getByRole('switch', { name: '启用' }).click();
		await warp.getByText('已注册', { exact: true }).waitFor();
		await page.waitForFunction(() => window.model.saved.policy.exits?.warp?.enabled === true);
		assert.ok((await writes()).includes('warp_register'));
		assert.equal((await policy()).exits.warp.via, undefined, 'the default 经由 is not stored');
		await warp.getByRole('button', { name: '完成' }).click();
		await value('WARP', '已就绪').waitFor();
		// VPN Gate: its public list, the servers in use.
		const gate = await open('VPN Gate');
		await gate.getByText(/不保护隐私/).waitFor();
		await gate.getByRole('button', { name: '立即刷新' }).click();
		await gate.getByText('vpn-jp-118', { exact: true }).waitFor();
		await gate.getByText('在用 3 台', { exact: true }).waitFor();
		await gate.getByRole('button', { name: '完成' }).click();
		await gate.waitFor({ state: 'detached' });
		await value('VPN Gate', '未启用').waitFor();
		await page.screenshot({ path: path.join(output, 'settings-networks-1280.png'), fullPage: true });
		assert.equal(await overflows(page), false);
		// Every plan's rules can go to the networks; WARP is chosen in the groups, and VPN Gate is off.
		await go(page, '规则');
		await page.getByRole('group', { name: '规则或策略组' }).getByRole('button', { name: /^规则/ }).click();
		await page.locator('.ow-page-head').getByRole('button', { name: '新建规则' }).click();
		const adding = page.getByRole('region', { name: '新建规则' });
		await adding.locator('.ow-target-group > h3').first().waitFor();
		assert.deepEqual(await adding.locator('.ow-target-group > h3').allTextContents(), ['策略组', '地区', '组网']);
		const under = (head) => adding.locator('.ow-target-group').filter({ has: page.locator('h3', { hasText: new RegExp('^' + head + '$') }) }).locator('.ow-target-text > span').allTextContents();
		assert.deepEqual(await under('组网'), ['Tailscale', 'ZeroTier', '家里']);
		await adding.getByRole('button', { name: '取消', exact: true }).click();
		// The same in the dark.
		await page.emulateMedia({ colorScheme: 'dark' });
		await go(page, '设置');
		await page.screenshot({ path: path.join(output, 'settings-networks-dark-1280.png'), fullPage: true });
		for (const [name, file] of [['Tailscale', 'network-tailscale'], ['ZeroTier', 'network-zerotier']]) {
			const dialog = await open(name);
			await page.screenshot({ path: path.join(output, file + '-dark-1280.png') });
			await shut(dialog);
		}
		assert.deepEqual(errors, []);
	} finally { await page.close(); }
}
// WARP, on and registered, stands after the nodes of every manual group and of global mode, and of nothing
// that picks by itself; a group its own connection passes through shows it greyed with the reason.
async function checkWARP(browser, base) {
	for (const width of [1280, 390]) {
		const page = await browser.newPage({ viewport: { width, height: 900 }, colorScheme: 'light' });
		const errors = [];
		page.on('pageerror', (e) => errors.push(e.message));
		const shot = (name) => page.screenshot({ path: path.join(output, name + '-' + width + '.png') });
		const model = (change, value) => page.evaluate(([f, v]) => new Function('m', 'v', f)(window.model, v), [change, value]);
		const reload = async (hash) => {
			await page.evaluate((to) => { location.hash = to; }, hash === '#overview' ? '#settings' : '#overview');
			await page.locator('.ow-main[aria-busy=false]').waitFor();
			await page.evaluate((to) => { location.hash = to; }, hash);
			await page.locator('.ow-main[aria-busy=false]').waitFor();
		};
		const group = (name) => page.locator('.ow-panel section.ow-group[aria-label="' + name + '"]');
		const open = async (name) => {
			const head = group(name).locator('.ow-group-head');
			if (await head.getAttribute('aria-expanded') !== 'true') await head.click();
			await group(name).locator('.ow-choice').nth(1).waitFor();
		};
		const row = (name) => group(name).locator('.ow-choice:not(.ow-group-head)').filter({ hasText: 'WARP 出口' });
		const textOf = async (row) => [await row.locator('strong').textContent(), await row.locator('small').textContent()];
		const warp = page.getByRole('dialog', { name: 'WARP' });
		const openDialog = async () => {
			await page.locator('button.ow-kv-link').filter({ has: page.locator('.ow-label > span', { hasText: /^WARP$/ }) }).click();
			await warp.getByRole('switch', { name: '启用' }).waitFor();
		};
		const value = (text) => page.locator('button.ow-kv-link').filter({ has: page.locator('.ow-label > span', { hasText: /^WARP$/ }) }).locator('.ow-kv-value').filter({ hasText: new RegExp('^' + text + '$') });
		try {
			await page.goto(base + '/#overview');
			await group('Proxy').waitFor();
			await open('Proxy');
			assert.equal(await page.locator('.ow-panel').getByText('WARP 出口').count(), 0, 'no row while WARP is off');
			await model('m.controls.warp = { registered: true, registered_at: "2026-12-03T08:00:00Z", short_id: "4f2c91" }; m.saved.policy.exits = { warp: { enabled: true } }; m.saved.revision++;');
			await reload('#overview');
			for (const name of ['Proxy', '流媒体', 'Domestic']) {
				await open(name);
				await row(name).locator('small').filter({ hasText: /^经由 自动选择$/ }).waitFor();
				assert.equal(await group(name).getByText('WARP 出口', { exact: true }).count(), 1, 'once in ' + name);
				const names = await group(name).locator('.ow-choice strong').allTextContents();
				assert.deepEqual(names.slice(names.indexOf('WARP 出口') + 1).filter((x) => x !== '直连' && x !== '拦截'), [], 'after the nodes in ' + name);
			}
			await open('Auto');
			assert.equal(await group('Auto').getByText('WARP 出口').count(), 0, 'a group that picks by itself does not take it');
			// Chosen, it is the group's end, and the home names it.
			await row('流媒体').click();
			await page.waitForFunction(() => window.model.choices['local:watch']?.applied === 'exit:warp');
			await group('流媒体').locator('.ow-choice[aria-pressed="true"]').filter({ hasText: 'WARP 出口' }).waitFor();
			assert.equal(await group('流媒体').locator('.ow-group-head small').textContent(), '手选 · WARP 出口');
			// The latency test takes it in, and the group on it shows it.
			await page.getByRole('button', { name: '测速', exact: true }).click();
			await row('流媒体').locator('.ow-latency').filter({ hasText: /^240 ms$/ }).waitFor();
			await group('流媒体').locator('.ow-group-head .ow-latency').filter({ hasText: /^240 ms$/ }).waitFor();
			await row('流媒体').scrollIntoViewIfNeeded();
			await shot('warp-chosen');
			await reload('#overview');
			await page.locator('.ow-map-line').filter({ hasText: /^WARP 出口 · 出口 IP/ }).waitFor();
			// The map marks where WARP leaves once the router knows it.
			const tag = page.locator('.ow-map-tag:not([hidden])').filter({ hasText: /^WARP 出口 · 240 ms$/ });
			assert.equal(await tag.count(), 0);
			await model('m.controls.places = { at: 1, nodes: { "exit:warp": { country: "JP", city: "Tokyo", lat: 35.69, lon: 139.69 } } };');
			await tag.waitFor();
			assert.ok(await page.locator('.ow-map .ow-map-hit').evaluateAll((els) => els.some((el) => el.dataset.label === '日本 · 当前出口')), 'the mark stands where WARP leaves');
			await shot('warp-map');
			await model('m.controls.places = { at: 2, nodes: {} };');
			await tag.waitFor({ state: 'detached' });
			// The groups its connection passes through say why it cannot be chosen there.
			await model('m.saved.policy.exits.warp.via = "local:Proxy"; m.saved.revision++;');
			await reload('#overview');
			await open('Proxy');
			assert.deepEqual(await textOf(row('Proxy')), ['WARP 出口', 'WARP 经由这个策略组连接，不能在这里选']);
			assert.ok(await row('Proxy').isDisabled());
			assert.equal(await row('Proxy').locator('small').evaluate((el) => el.scrollWidth <= el.clientWidth), true, 'the reason shows whole');
			await open('流媒体');
			await row('流媒体').locator('small').filter({ hasText: /^经由 Proxy$/ }).waitFor();
			await row('Proxy').scrollIntoViewIfNeeded();
			await shot('warp-greyed');
			// Without a node to go through it is greyed everywhere.
			await model('delete m.saved.policy.exits.warp.via; m.controls.warpRoute = { ready: false, via: "local:Auto", error: "warp_no_node" }; m.saved.revision++;');
			await reload('#overview');
			await open('流媒体');
			assert.deepEqual(await textOf(row('流媒体')), ['WARP 出口', 'WARP 经由的策略组里没有可用节点']);
			assert.equal(await group('流媒体').locator('.ow-group-head small').textContent(), '手选 · 香港 01', 'the group is on its first member');
			// Turned off, it leaves the groups; the choice waits for it.
			await model('delete m.controls.warpRoute; m.saved.policy.exits.warp.enabled = false; m.saved.revision++;');
			await reload('#overview');
			await open('流媒体');
			assert.equal(await page.locator('.ow-panel').getByText('WARP 出口').count(), 0);
			assert.equal(await group('流媒体').locator('.ow-group-head small').textContent(), '手选 · 香港 01');
			await page.locator('.ow-map-line').filter({ hasText: /^香港 01 · 出口 IP/ }).waitFor();
			await model('m.saved.policy.exits.warp.enabled = true; m.saved.revision++;');
			await reload('#overview');
			await group('流媒体').locator('.ow-group-head small').filter({ hasText: /^手选 · WARP 出口$/ }).waitFor();
			// Global mode starts on Auto, first; WARP is last, after the nodes.
			await page.getByRole('group', { name: '代理模式' }).getByRole('button', { name: '全局', exact: true }).click();
			const all = page.locator('.ow-panel .ow-group.ow-global');
			await all.waitFor();
			assert.deepEqual(await all.locator('.ow-choice strong').allTextContents(), ['Auto', '香港 01', '日本 02', '美国 03', '新加坡 01', 'WARP 出口']);
			assert.deepEqual(await all.locator('.ow-choice[aria-pressed="true"] strong').allTextContents(), ['Auto']);
			// The subscription's own plan has no Auto: the router adds one.
			await model('m.plan = m.saved.policy.plan_id; m.saved.policy.plan_id = "subscription"; m.saved.revision++;');
			await reload('#overview');
			await all.waitFor();
			assert.deepEqual(await all.locator('.ow-choice strong').allTextContents(), ['自动选择', '香港 01', '日本 02', '美国 03', '新加坡 01', 'WARP 出口']);
			assert.deepEqual(await textOf(all.locator('.ow-choice[aria-pressed="true"]')), ['自动选择', '香港 01']);
			await page.locator('.ow-map-line').filter({ hasText: /^香港 01 · 出口 IP/ }).waitFor();
			await shot('warp-global-own');
			await model('m.saved.policy.plan_id = m.plan; m.saved.revision++;');
			await reload('#overview');
			await all.getByText('Auto', { exact: true }).waitFor();
			await all.locator('.ow-choice').last().click();
			await page.waitForFunction(() => window.model.choices['@global']?.applied === 'exit:warp');
			await all.locator('.ow-choice[aria-pressed="true"]').filter({ hasText: 'WARP 出口' }).waitFor();
			await shot('warp-global');
			const search = page.getByRole('searchbox', { name: '搜索国家、城市或节点' });
			await search.fill('warp');
			await page.waitForFunction(() => document.querySelectorAll('.ow-panel .ow-global .ow-choice').length === 1);
			await search.fill('');
			// Its dialog names who uses it: 全局 alone in global mode.
			const users = warp.locator('.ow-field').filter({ has: page.locator(':scope > span', { hasText: /^正在使用$/ }) }).locator('.ow-list');
			await reload('#settings');
			await openDialog();
			assert.deepEqual(await users.locator('.ow-label > span').allTextContents(), ['全局']);
			await users.getByRole('button', { name: '全局' }).click();
			await all.waitFor();
			await page.getByRole('group', { name: '代理模式' }).getByRole('button', { name: '智能', exact: true }).click();
			await group('流媒体').waitFor();
			await reload('#settings');
			await openDialog();
			assert.deepEqual(await users.locator('.ow-label > span').allTextContents(), ['流媒体']);
			const via = warp.getByRole('combobox', { name: '经由' });
			assert.equal(await via.inputValue(), '');
			assert.deepEqual((await via.locator('option').allTextContents()).slice(0, 4), ['自动选择', '流媒体', 'Domestic', 'Proxy']);
			assert.equal((await via.locator('option').allTextContents()).includes('Auto'), false, 'Auto is there once, as the default');
			// 检测连接: where traffic through WARP leaves, and how long it takes.
			const check = warp.getByRole('button', { name: /^检测连接/ });
			assert.deepEqual(await warp.locator('.ow-field > span:first-child, .ow-switch-row strong, .ow-option strong, .ow-kv .ow-label > span:first-child').allTextContents(),
				['启用', '经由', '协议', '已注册', '检测连接', '正在使用', '流媒体'], 'in the order of every OpenWeir app');
			await model('m.controls.holdWarpCheck = true;');
			await check.click();
			await check.getByText('正在检测…', { exact: true }).waitFor();
			await model('m.controls.releaseWarpCheck();');
			await check.getByText('203.0.113.77', { exact: true }).waitFor();
			await check.getByText('186 ms', { exact: true }).waitFor();
			assert.equal(await check.locator('small').textContent(), '新加坡');
			await shot('exit-warp');
			await model('m.controls.warpCheckFails = true;');
			await check.click();
			await check.getByText('连不上，换一个经由的策略组或协议再试', { exact: true }).waitFor();
			// 重新注册 replaces the device once the new one is there; refused, the reason stays with a way
			// to try again, and the device too.
			await model('m.controls.warpFails = "warp_rate_limited";');
			await choose(page, warp.getByRole('button', { name: 'WARP 账户的操作' }), '重新注册');
			const refused = warp.locator('.ow-banner').filter({ hasText: '注册未成功：Cloudflare 限制了注册频率' });
			await refused.waitFor();
			await warp.getByText(/设备 4f2c91/).waitFor();
			await shot('exit-warp-failed');
			await warp.getByRole('button', { name: '完成' }).click();
			await openDialog();
			await refused.waitFor();
			await model('delete m.controls.warpFails; m.controls.warpDevices = 1;');
			await refused.getByRole('button', { name: '重试' }).click();
			await refused.waitFor({ state: 'detached' });
			await warp.getByText(/设备 9b03de/).waitFor();
			// A change of protocol that got no answer offers to register again, until one goes through.
			const protocol = warp.getByRole('combobox', { name: '协议' }), lost = warp.locator('.ow-banner').filter({ hasText: '注册未成功：连不上 Cloudflare' });
			const chosen = await protocol.inputValue();
			await model('m.controls.warpFails = "warp_unreachable"; m.controls.warpLost = true;');
			await protocol.selectOption('wireguard');
			await lost.waitFor();
			assert.equal(await protocol.inputValue(), chosen);
			await model('delete m.controls.warpFails; delete m.controls.warpLost;');
			await protocol.selectOption('wireguard');
			await lost.waitFor({ state: 'detached' });
			await warp.getByText(/设备 9b03de/).waitFor();
			await page.waitForFunction(() => window.model.saved.policy.exits.warp.protocol === 'wireguard');
			await protocol.selectOption(chosen);
			await page.waitForFunction((x) => window.model.saved.policy.exits.warp.protocol === x, chosen);
			// A group chosen as 经由 is stored, 自动选择 is not.
			await via.selectOption({ label: 'Domestic' });
			await page.waitForFunction(() => window.model.saved.policy.exits.warp.via === 'local:Domestic');
			await via.selectOption({ label: '自动选择' });
			await page.waitForFunction(() => window.model.saved.policy.exits.warp.via === undefined);
			await page.emulateMedia({ colorScheme: 'dark' });
			await shot('exit-warp-dark');
			await page.emulateMedia({ colorScheme: 'light' });
			// A group of the list opens where the pages show it.
			await users.getByRole('button', { name: '流媒体' }).click();
			await page.getByRole('region', { name: '流媒体' }).first().waitFor();
			assert.equal(await page.evaluate(() => decodeURIComponent(location.hash)), '#rules/group:local:watch');
			// Nothing goes through it in direct mode.
			await model('m.saved.mode = "direct"; m.saved.revision++;');
			await reload('#settings');
			await openDialog();
			await users.getByText('在策略组或全局模式里选 WARP 后显示在这里', { exact: true }).waitFor();
			await model('m.saved.mode = "smart"; m.saved.revision++;');
			// Nodes without groups have 默认代理 alone, which the list names while stopped too.
			await model('m.controls.nodesOnly = true; m.plan = m.saved.policy.plan_id; m.saved.policy.plan_id = "subscription"; m.choices["@default"] = { saved: "exit:warp", state: "saved" }; m.saved.enabled = false; m.saved.revision++;');
			await reload('#settings');
			await openDialog();
			await users.getByRole('button', { name: '默认代理' }).waitFor();
			await model('delete m.controls.nodesOnly; delete m.choices["@default"]; m.saved.policy.plan_id = m.plan; m.saved.enabled = true; m.saved.revision++;');
			// Nothing uses it once it is off, and the account and a stopped router say what is missing.
			await model('m.saved.policy.exits.warp.enabled = false; m.controls.warp = undefined; m.saved.enabled = false; m.saved.revision++;');
			await reload('#settings');
			await openDialog();
			await users.getByText('在策略组或全局模式里选 WARP 后显示在这里', { exact: true }).waitFor();
			await warp.getByText('还没有注册', { exact: true }).waitFor();
			assert.equal(await check.isVisible(), false, 'nothing to check before a registration');
			await model('m.controls.warpFails = "warp_unreachable";');
			await warp.getByRole('switch', { name: '启用' }).click();
			await warp.locator('.ow-banner').filter({ hasText: '注册未成功：连不上 Cloudflare' }).waitFor();
			assert.equal(await warp.getByRole('switch', { name: '启用' }).getAttribute('aria-checked'), 'false');
			assert.equal(await page.evaluate(() => window.model.saved.policy.exits.warp.enabled), false, 'WARP stays off without a device');
			await model('delete m.controls.warpFails;');
			await warp.getByRole('switch', { name: '启用' }).click();
			await check.getByText('代理运行时才能检测', { exact: true }).waitFor();
			assert.ok(await check.isDisabled());
			await warp.getByRole('button', { name: '完成' }).click();
			await value('已就绪').waitFor();
			// The subscription's own plan offers its groups under the ids the router knows.
			await model('m.saved.policy.plan_id = "subscription"; m.saved.revision++;');
			await reload('#settings');
			await openDialog();
			assert.deepEqual(await via.locator('option').evaluateAll((els) => els.map((el) => el.value)), ['', 'group:watch', 'group:domestic']);
			await warp.getByRole('button', { name: '完成' }).click();
			await warp.waitFor({ state: 'detached' });
			// A rule that goes to WARP keeps its name and can go elsewhere; a new one does not offer it.
			await model('m.saved.policy.plan_id = "daily"; m.saved.policy.plans[0].rules[0].target = "exit:warp"; m.saved.policy.plans[0].groups[1].others = ["@direct", "exit:warp"]; m.saved.revision++;');
			await reload('#rules/rule:1');
			const heads = page.locator('.ow-target-group > h3');
			await heads.first().waitFor();
			assert.deepEqual(await heads.allTextContents(), ['策略组', '地区', '链式出口']);
			assert.ok(await page.getByRole('radio', { name: 'WARP 出口', exact: true }).isChecked());
			await page.getByRole('radio', { name: /^直连/ }).check();
			await page.waitForFunction(() => window.model.saved.policy.plans[0].rules[0].target === '@direct');
			await reload('#rules/new');
			await heads.first().waitFor();
			assert.deepEqual(await heads.allTextContents(), ['策略组', '地区']);
			await model('m.saved.policy.plans[0].rules[0].target = "exit:warp"; m.saved.policy.exits.warp.enabled = false; m.saved.revision++;');
			await reload('#rules/rule:1');
			assert.ok(await page.getByRole('radio', { name: '不可用 · WARP 出口' }).isChecked());
			// The group editor offers it no more, and drops one that was ticked.
			await model('m.saved.policy.exits.warp.enabled = true; m.saved.revision++;');
			await reload('#rules/group:local:Domestic');
			await page.getByRole('button', { name: '编辑策略组' }).click();
			const editor = page.getByRole('dialog', { name: '编辑策略组' });
			await editor.locator('[data-member="@direct"]').waitFor();
			assert.equal(await editor.locator('[data-member="exit:warp"]').count(), 0);
			await editor.getByRole('button', { name: '保存', exact: true }).click();
			await editor.waitFor({ state: 'detached' });
			assert.deepEqual(await page.evaluate(() => window.model.saved.policy.plans[0].groups[1].others), ['@direct']);
			assert.equal(await overflows(page), false);
			assert.deepEqual(errors, []);
		} finally { await page.close(); }
	}
}
// A core that reports its networks: each row and dialog follows it, as on the other clients. Online
// shows the address and the devices, a ZeroTier node waiting for approval its ID to copy, a Tailscale
// one waiting for its sign-in 登录…, which opens the page the core gives in a new tab.
async function checkNetworkStates(browser, base) {
	const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, colorScheme: 'light', permissions: ['clipboard-read', 'clipboard-write'] });
	const errors = [];
	page.on('pageerror', (e) => errors.push(e.message));
	await page.context().route('https://login.tailscale.invalid/**', (r) => r.fulfill({ contentType: 'text/html', body: '<title>Tailscale</title>' }));
	const live = (states) => page.evaluate((x) => { window.model.controls.meshLive = x; }, states);
	const row = (name) => page.locator('button.ow-kv-link').filter({ has: page.locator('.ow-label > span', { hasText: new RegExp('^' + name + '$') }) });
	const value = (name, text) => row(name).locator('.ow-kv-value').filter({ hasText: new RegExp('^' + text + '$') });
	const fact = (dialog, label) => dialog.locator('.ow-kv').filter({ has: page.locator('.ow-label', { hasText: new RegExp('^' + label + '$') }) }).locator('.ow-kv-value');
	const open = async (name) => {
		await row(name).click();
		const dialog = page.getByRole('dialog', { name });
		await dialog.getByRole('switch', { name: '启用' }).waitFor();
		return dialog;
	};
	const shut = async (dialog) => {
		await page.keyboard.press('Escape');
		await dialog.waitFor({ state: 'detached' });
	};
	const shots = async (name, at) => {
		for (const scheme of ['light', 'dark']) {
			await page.emulateMedia({ colorScheme: scheme });
			await at?.evaluate((el) => el.scrollIntoView({ block: 'center' }));
			await page.screenshot({ path: path.join(output, name + (scheme === 'dark' ? '-dark' : '') + '-1280.png') });
		}
		await page.emulateMedia({ colorScheme: 'light' });
	};
	try {
		await page.goto(base + '/#settings');
		await page.getByRole('heading', { name: '设置', exact: true }).waitFor();
		await page.evaluate(() => {
			const m = window.model;
			m.saved.policy.mesh = [{ id: 'mts', name: 'Tailscale', kind: 'tailscale', hostname: 'openwrt' },
				{ id: 'mzt', name: 'ZeroTier', kind: 'zerotier', network: '8056c2e21c000001' },
				{ id: 'met', name: 'EasyTier', kind: 'easytier', hostname: 'openwrt', network: 'home', peers: ['tcp://public.easytier.top:11010'] }];
			m.controls.meshSecrets = ['met'];
		});
		await live({ mts: { state: 'online', address: '100.101.12.4/32', devices: 4 }, mzt: { state: 'waiting', address: '8f2a91c3d0' } });
		await go(page, '首页');
		await go(page, '设置');
		const meshGroup = page.getByRole('region', { name: '组网' });
		await value('EasyTier', '正在连接').waitFor();
		assert.deepEqual(await meshGroup.locator('.ow-kv-value').allTextContents(), ['在线', '等待授权', '正在连接']);
		assert.deepEqual(await meshGroup.locator('.ow-kv-value .ow-dot').evaluateAll((els) => els.map((el) => el.className.replace('ow-dot ', ''))), ['good', 'warn', 'info']);
		await shots('settings-networks-live', meshGroup);
		// Online: where it is and how many devices it sees.
		const tailscale = await open('Tailscale');
		assert.equal(await fact(tailscale, '状态').textContent(), '在线');
		assert.equal(await fact(tailscale, '地址').textContent(), '100.101.12.4/32');
		assert.equal(await fact(tailscale, '设备').textContent(), '4 台');
		assert.equal(await tailscale.getByRole('button', { name: '登录…' }).count(), 0);
		assert.equal(await tailscale.locator('.ow-hint:not([hidden])').count(), 0);
		await shots('network-tailscale-online');
		await shut(tailscale);
		// ZeroTier waiting for the network's admin: its node ID to copy, and what it waits for.
		const zerotier = await open('ZeroTier');
		assert.equal(await fact(zerotier, '状态').textContent(), '等待授权');
		await fact(zerotier, '本机节点 ID').getByText('8f2a91c3d0', { exact: true }).waitFor();
		await zerotier.getByText('在 ZeroTier 的管理页里授权这台设备后连上。', { exact: true }).waitFor();
		assert.equal(await fact(zerotier, '地址').count(), 0, 'no address before it joins');
		await shots('network-zerotier-waiting');
		await fact(zerotier, '本机节点 ID').getByRole('button', { name: '复制' }).click();
		const copied = page.locator('.ow-toast').filter({ hasText: '已复制本机 ID，请网络管理员授权这台设备' });
		await copied.waitFor();
		assert.equal(await page.evaluate(() => navigator.clipboard.readText()), '8f2a91c3d0');
		await copied.waitFor({ state: 'detached' });
		await shut(zerotier);
		// EasyTier while the core starts it.
		const easytier = await open('EasyTier');
		assert.equal(await fact(easytier, '状态').textContent(), '正在连接');
		await shots('network-easytier-connecting');
		await shut(easytier);
		// Tailscale without a key waits for its sign-in: 登录… opens the core's page, without a way back.
		await live({ mts: { state: 'waiting' }, mzt: { state: 'waiting', address: '8f2a91c3d0' } });
		const signing = await open('Tailscale');
		assert.equal(await fact(signing, '状态').innerText(), '登录…\n等待登录');
		await signing.getByText('在浏览器里登录 Tailscale 后连上。', { exact: true }).waitFor();
		await shots('network-tailscale-signin');
		const [tab] = await Promise.all([page.waitForEvent('popup'), signing.getByRole('button', { name: '登录…' }).click()]);
		await page.locator('.ow-toast').filter({ hasText: '已在浏览器里打开登录页，登录后连上' }).waitFor();
		await tab.waitForURL('https://login.tailscale.invalid/a/mts');
		assert.equal(await tab.evaluate(() => window.opener), null, 'the page cannot reach back');
		await tab.close();
		assert.ok((await page.evaluate(() => window.model.controls.exitWrites)).includes('mesh_login'));
		// Signed in, the dialog and the row follow the core on their own.
		await live({ mts: { state: 'online', address: '100.101.12.4/32', devices: 1 }, mzt: { state: 'online', address: '8f2a91c3d0' }, met: { state: 'online', address: '10.144.0.2/32' } });
		await fact(signing, '状态').filter({ hasText: /^在线$/ }).waitFor({ timeout: 8000 });
		assert.equal(await fact(signing, '设备').textContent(), '1 台');
		assert.equal(await signing.locator('.ow-hint:not([hidden])').count(), 0);
		await shut(signing);
		await value('ZeroTier', '在线').waitFor({ timeout: 8000 });
		await value('EasyTier', '在线').waitFor({ timeout: 8000 });
		// Off is off whatever the core said last.
		const off = await open('EasyTier');
		await off.getByRole('switch', { name: '启用' }).click();
		await fact(off, '状态').filter({ hasText: /^已停用$/ }).waitFor();
		assert.equal(await fact(off, '地址').count(), 0);
		await shut(off);
		// The form offers a browser sign-in in place of a key.
		await page.evaluate(() => { window.model.saved.policy.mesh = window.model.saved.policy.mesh.filter((m) => m.kind !== 'tailscale'); });
		await go(page, '首页');
		await go(page, '设置');
		const form = await open('Tailscale');
		await form.getByRole('combobox', { name: '登录方式' }).selectOption('browser');
		assert.equal(await form.getByLabel('授权密钥').isVisible(), false);
		await form.getByRole('switch', { name: '启用' }).click();
		await form.getByRole('button', { name: '删除网络' }).waitFor();
		assert.equal((await page.evaluate(() => window.model.controls.exitWrites)).filter((x) => x === 'mesh_secret').length, 0, 'no key to keep');
		await fact(form, '状态').filter({ hasText: /^正在连接$/ }).waitFor();
		await shut(form);
		assert.doesNotMatch(await page.locator('.ow-settings').innerText(), /undefined|null|NaN/);
		assert.deepEqual(errors, []);
	} finally { await page.close(); }
}
// 订阅 › 同时使用多个订阅: on, a tap on a subscription adds it to the ones in use or takes it out, each
// in use checked; one always stays; off, only the first stays in use. 节点按延迟排序 beside it saves on
// its own.
async function checkCombine(browser, base) {
	const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, colorScheme: 'light' });
	const errors = [];
	page.on('pageerror', (e) => errors.push(e.message));
	const used = () => page.evaluate(() => [window.model.saved.source, ...(window.model.saved.pool || [])]);
	try {
		await page.goto(base + '/#subscriptions');
		const combine = page.getByRole('switch', { name: '同时使用多个订阅' });
		assert.equal(await combine.getAttribute('aria-checked'), 'false');
		await combine.click();
		await page.waitForFunction(() => document.querySelector('[role="switch"][aria-label="同时使用多个订阅"]')?.getAttribute('aria-checked') === 'true');
		const offline = sourceRow(page, '离线配置');
		await rowMain(offline).click();
		await page.waitForFunction(() => window.model.saved.pool?.length === 1);
		const first = (await used())[0];
		await offline.getByRole('img', { name: '正在使用' }).waitFor();
		assert.equal(await page.getByRole('img', { name: '正在使用' }).count(), 2, 'both in use are checked');
		// The leading one, a provider's, can leave: the other leads alone.
		await rowMain(page.locator('.ow-sub[data-source="' + first + '"]')).click();
		await page.waitForFunction(() => !window.model.saved.pool?.length);
		assert.deepEqual(await used(), ['p4']);
		await offline.getByRole('img', { name: '正在使用' }).waitFor();
		// The last one in use stays.
		await rowMain(offline).click();
		await page.locator('.ow-toast').filter({ hasText: '至少保留一个订阅' }).waitFor();
		assert.deepEqual(await used(), ['p4']);
		await page.getByRole('switch', { name: '同时使用多个订阅' }).click();
		await page.waitForFunction(() => document.querySelector('[role="switch"][aria-label="同时使用多个订阅"]')?.getAttribute('aria-checked') === 'false');
		// Off, a tap uses one subscription in place of the other.
		await rowMain(sourceRow(page, '标准套餐')).click();
		await page.waitForFunction(() => window.model.saved.source === 'p0' && !window.model.saved.pool?.length);
		// 节点按延迟排序 sits beside it, on by default, and is saved on the router alone.
		const sorted = page.getByRole('switch', { name: '节点按延迟排序' });
		assert.equal(await sorted.getAttribute('aria-checked'), 'true');
		await sorted.click();
		await page.waitForFunction(() => window.model.controls.network?.sort_by_latency === false);
		assert.deepEqual(Object.keys(await page.evaluate(() => window.model.controls.network)), ['sort_by_latency']);
		await page.waitForFunction(() => document.querySelector('[role="switch"][aria-label="节点按延迟排序"]')?.getAttribute('aria-checked') === 'false');
		await page.getByRole('switch', { name: '节点按延迟排序' }).click();
		await page.waitForFunction(() => window.model.controls.network?.sort_by_latency === true);
		assert.deepEqual(errors, []);
	} finally { await page.close(); }
}
// 设置 › 故障与恢复 exports the diagnostics; 备份与恢复 exports a file and restores one, merging or
// replacing.
// A subscription list the router cannot read leaves 活动 and 设置 usable, with the failure said on them
// and backups held back; the pages that show subscriptions still stop. A node read that fails is said too.
async function checkUnreadableList(browser, base) {
	const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, colorScheme: 'light' });
	const errors = [];
	page.on('pageerror', (e) => errors.push(e.message));
	try {
		await page.goto(base + '/#settings');
		await page.getByRole('heading', { name: '设置', exact: true }).waitFor();
		await page.evaluate(() => { window.model.controls.failList = true; });
		await go(page, '活动');
		const banner = page.locator('.ow-main [role=alert]').filter({ hasText: '订阅列表读取失败' });
		await banner.waitFor();
		await go(page, '设置');
		await page.getByRole('heading', { name: '设置', exact: true }).waitFor();
		await banner.waitFor();
		for (const name of ['导出到文件', '从文件恢复'])
			assert.equal(await page.locator('.ow-kv').filter({ hasText: name }).getByRole('button').isDisabled(), true, name + ' waits for the list');
		assert.equal(await page.locator('.ow-kv').filter({ hasText: '诊断信息' }).getByRole('button', { name: '导出…' }).isDisabled(), false, 'diagnostics still export');
		await page.screenshot({ path: path.join(output, 'settings-unreadable-list-1280.png') });
		await go(page, '订阅');
		await page.getByText('无法加载页面', { exact: true }).waitFor();
		// A node the session may not read says so; only a node the router no longer has goes back to its subscription.
		await page.evaluate(() => { window.model.controls.failList = false; });
		const { source, nodes } = (await page.evaluate(() => window.model.rpc('subscription_read', { action: 'profile', args: {} }))).data;
		const nodeHash = (id) => '#subscriptions/' + encodeURIComponent('node:' + source + ':' + id);
		await page.evaluate(() => { window.model.controls.denyNode = true; });
		await page.evaluate((hash) => { location.hash = hash; }, nodeHash(nodes[0].id));
		await page.getByText('无法加载页面', { exact: true }).waitFor();
		await page.getByText('没有权限，请重新登录 LuCI 后重试').waitFor();
		await page.evaluate(() => { window.model.controls.denyNode = false; });
		await page.getByRole('button', { name: '重试' }).click();
		await page.locator('.ow-node-page').waitFor();
		await page.evaluate((hash) => { location.hash = hash; }, nodeHash('gone'));
		await page.waitForFunction((to) => decodeURIComponent(location.hash) === to, '#subscriptions/source:' + source);
		await go(page, '设置');
		await page.locator('.ow-kv').filter({ hasText: '导出到文件' }).getByRole('button', { disabled: false }).waitFor();
		assert.equal(await banner.count(), 0);
		assert.deepEqual(errors, []);
	} finally { await page.close(); }
}
async function checkReadOnly(browser, base) {
	const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, colorScheme: 'light' });
	const errors = [];
	page.on('pageerror', (e) => errors.push(e.message));
	const row = (name) => page.locator('.ow-kv').filter({ hasText: name });
	const reload = async () => {
		await page.waitForTimeout(3000);
		await go(page, '活动');
		await go(page, '设置');
		await page.getByRole('heading', { name: '设置', exact: true }).waitFor();
	};
	try {
		await page.goto(base + '/#settings');
		await page.getByRole('heading', { name: '设置', exact: true }).waitFor();
		await page.evaluate(() => { window.model.controls.readOnly = true; });
		await reload();
		await row('导出到文件').getByText('当前账号没有管理权限，无法导出完整的备份').waitFor();
		for (const name of ['导出到文件', '从文件恢复'])
			assert.equal(await row(name).getByRole('button').isDisabled(), true, name + ' needs admin rights');
		await row('从文件恢复').scrollIntoViewIfNeeded();
		await page.screenshot({ path: path.join(output, 'settings-read-only-1280.png') });
		await page.evaluate(() => { window.model.controls.readOnly = false; });
		await reload();
		await row('导出到文件').getByRole('button', { disabled: false }).waitFor();
		// A link the session may not read stops the export with the reason, not a half backup.
		await page.evaluate(() => { window.model.controls.fail = { source_url: 'Access denied' }; });
		await row('导出到文件').getByRole('button').click();
		const dialog = page.getByRole('dialog', { name: '导出到文件' });
		await dialog.getByRole('button', { name: '导出', exact: true }).click();
		await dialog.locator('.ow-modal-status').filter({ hasText: '当前账号没有管理权限，无法导出完整的备份' }).waitFor();
		await page.evaluate(() => { window.model.controls.fail = null; });
		await dialog.getByRole('button', { name: '取消' }).click();
		assert.deepEqual(errors, []);
	} finally {
		await page.evaluate(() => { window.model.controls.readOnly = false; window.model.controls.fail = null; }).catch(() => {});
		await page.close();
	}
}
// 更新插件: while the package replaces the manager rpcd answers the task's reads with failures of
// its own; the page keeps asking until the update reports, then says it is done.
async function checkPluginUpdate(browser, base) {
	const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, colorScheme: 'light' });
	const errors = [];
	page.on('pageerror', (e) => errors.push(e.message));
	try {
		await page.goto(base + '/#settings');
		const plugin = page.locator('.ow-kv').filter({ has: page.locator('.ow-label > span', { hasText: /^OpenWeir 插件$/ }) });
		await plugin.getByRole('button', { name: '检查更新' }).click();
		await plugin.getByRole('button', { name: '更新到 1.12.3-1…' }).click();
		const confirm = page.getByRole('dialog', { name: '更新插件到 1.12.3-1？' });
		// Away for longer than the page's status poll, so the poll fails too.
		await page.evaluate(() => {
			window.toasts = [];
			new MutationObserver(() => {
				for (const x of document.querySelectorAll('.ow-toast')) if (!window.toasts.includes(x.innerText)) window.toasts.push(x.innerText);
			}).observe(document.documentElement, { childList: true, subtree: true });
			window.model.controls.away = [
				'RPC call to openweir/task failed with ubus code 5: No data received',
				'RPC call to openweir/task failed with error -32000: Object not found',
				...Array(8).fill('RPC call to openweir/task failed with ubus code 5: No data received'),
			];
		});
		await confirm.getByRole('button', { name: '更新并重启' }).click();
		await page.locator('.ow-toast').filter({ hasText: '已更新到 1.12.3-1' }).waitFor();
		assert.equal(await page.evaluate(() => window.model.controls.away.length), 0, 'the page asked through each failure');
		assert.deepEqual(await page.evaluate(() => window.toasts.filter((x) => !x.startsWith('已更新到'))), [], 'no read failed aloud while the manager was away');
		await plugin.getByText('已安装 1.12.3-1，刷新页面后生效', { exact: true }).waitFor();
		await page.screenshot({ path: path.join(output, 'plugin-updated-1280.png') });
		assert.deepEqual(errors, []);
	} finally { await page.close(); }
}
// The home without a subscription says so and offers 添加订阅; with subscriptions but none chosen it
// says that instead and offers 选择订阅, which opens 订阅. Either way the router stays direct.
async function checkHomeWithoutSubscription(browser, base) {
	const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, colorScheme: 'light' });
	const errors = [];
	page.on('pageerror', (e) => errors.push(e.message));
	try {
		const direct = /^全屋流量直连 · \d+ 台局域网设备$/;
		await page.goto(base + '/?empty#overview');
		const setup = page.getByRole('dialog', { name: '启用全屋代理' });
		await setup.waitFor();
		await page.keyboard.press('Escape');
		await setup.waitFor({ state: 'detached' });
		await stateTitle(page, '还没有订阅').waitFor();
		assert.match(await page.locator('.ow-map-line').innerText(), direct);
		await page.locator('.ow-panel-title').getByText('还没有订阅', { exact: true }).waitFor();
		await primaryAction(page, '添加订阅', 'home-empty-1280.png');
		await page.screenshot({ path: path.join(output, 'home-empty-page-1280.png') });

		await page.goto(base + '/?state=unchosen#overview');
		await stateTitle(page, '还没选订阅').waitFor();
		assert.match(await page.locator('.ow-map-line').innerText(), direct);
		await page.locator('.ow-panel').getByText('选择订阅后可查看节点', { exact: true }).waitFor();
		assert.equal(await page.locator('dialog[open]').count(), 0, 'with subscriptions the setup does not open');
		await primaryAction(page, '选择订阅', 'home-unchosen-1280.png');
		await page.screenshot({ path: path.join(output, 'home-unchosen-page-1280.png') });
		await page.locator('.ow-map-action').click();
		await rail(page).locator('a[aria-current="page"]').filter({ hasText: /^订阅/ }).waitFor();
		assert.deepEqual(errors, []);
	} finally { await page.close(); }
}
async function checkBackup(browser, base) {
	const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, colorScheme: 'light' });
	const errors = [];
	page.on('pageerror', (e) => errors.push(e.message));
	try {
		await page.goto(base + '/#settings');
		await page.getByRole('heading', { name: '设置', exact: true }).waitFor();
		const diagnostics = page.locator('.ow-kv').filter({ hasText: '诊断信息' });
		const [report] = await Promise.all([page.waitForEvent('download'), diagnostics.getByRole('button', { name: '导出…' }).click()]);
		assert.equal(report.suggestedFilename(), 'openweir-diagnostics.json');
		assert.equal(await page.getByRole('button', { name: '导出诊断' }).count(), 0);
		const backupRow = page.locator('.ow-kv').filter({ hasText: '导出到文件' });
		await backupRow.getByRole('button', { name: '导出…' }).click();
		const exporting = page.getByRole('dialog', { name: '导出到文件' });
		await exporting.getByText('不含服务商的登录凭据、组网密钥和 WARP 账户', { exact: false }).waitFor();
		await exporting.getByText('DNS、区域绕过、故障与恢复、设备的去向、组网和链式出口', { exact: true }).waitFor();
		await exporting.getByText(/^\d+ 套：规则和策略组$/).waitFor();
		const [file] = await Promise.all([page.waitForEvent('download'), exporting.getByRole('button', { name: '导出', exact: true }).click()]);
		assert.match(file.suggestedFilename(), /^openweir-backup-\d{4}-\d{2}-\d{2}\.json$/);
		const backup = JSON.parse(await fs.readFile(await file.path(), 'utf8'));
		assert.equal(backup.format, 'openweir-backup');
		assert.equal(backup.settings.auto_update, true);
		assert.ok(backup.subscriptions.every((x) => !('manual' in x)), 'no switch of a subscription\'s own');
		assert.equal(backup.policy.plans.find((p) => p.id === 'daily').rules.length, 7);
		assert.ok(backup.subscriptions.every((x) => x.kind === 'external' && !('token' in x)), 'no sign-in in the backup');
		// A file that is not a backup is named so, and 恢复 waits.
		const restoreRow = page.locator('.ow-kv').filter({ hasText: '从文件恢复' });
		const [chooser] = await Promise.all([page.waitForEvent('filechooser'), restoreRow.getByRole('button', { name: '恢复…' }).click()]);
		await chooser.setFiles({ name: 'notes.json', mimeType: 'application/json', buffer: Buffer.from('{"notes":1}') });
		const restoring = page.getByRole('dialog', { name: '从文件恢复' });
		await restoring.getByText('这不是 OpenWeir 的备份文件', { exact: true }).waitFor();
		assert.ok(await restoring.getByRole('button', { name: '恢复', exact: true }).isDisabled());
		// A backup merges: what the router lacks is added, the newer change wins.
		backup.subscriptions.push({ id: 'src-old', kind: 'external', name: '新订阅', url: 'https://sub.example.org/new' });
		// One from before the networks and exits were the router's own keeps them in its plan.
		backup.policy.plan_id = 'plan-b';
		backup.policy.plans = [{ id: 'plan-b', name: '备份方案', groups: [{ id: 'local:front', name: '前置', kind: 'selector', all: true, members: [] }], mesh: [{ id: 'mold', name: '办公室', kind: 'zerotier', network: '8056c2e21c000001' }], exits: { warp: { enabled: true, via: 'local:front' } } }];
		delete backup.policy.defaults;
		// A backup from before 订阅自动更新 was one switch: off, as each subscription's own was.
		delete backup.settings.auto_update;
		for (const x of backup.subscriptions) x.manual = true;
		const [again] = await Promise.all([page.waitForEvent('filechooser'), restoring.getByRole('button', { name: '更换' }).click()]);
		await again.setFiles({ name: 'openweir-backup.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(backup)) });
		await restoring.getByText(/4 份订阅、2 套方案/).waitFor();
		assert.ok(await restoring.getByRole('radio', { name: /^合并/ }).isChecked());
		await restoring.getByRole('radio', { name: /^替换/ }).check();
		await restoring.getByRole('button', { name: '恢复', exact: true }).click();
		const replacing = page.getByRole('dialog', { name: '替换现在的内容？' });
		await replacing.getByText(/无法找回；服务商账户要重新登录/).waitFor();
		assert.ok(await replacing.getByRole('button', { name: '替换', exact: true }).evaluate((el) => el.classList.contains('ow-danger')), 'replacing is red');
		await replacing.getByRole('button', { name: '取消' }).click();
		await restoring.getByRole('radio', { name: /^合并/ }).check();
		await restoring.getByRole('button', { name: '恢复', exact: true }).click();
		await restoring.waitFor({ state: 'detached' });
		await page.locator('.ow-toast').filter({ hasText: '已从文件恢复' }).waitFor();
		assert.equal(await page.evaluate(() => window.model.sources.find((s) => s.name === '新订阅')?.kind), 'external', 'a subscription the router lacked is added');
		const merged = await page.evaluate(() => window.model.saved.policy);
		assert.ok((merged.plans || []).some((x) => x.id === 'plan-b'), 'a plan the router lacked is added');
		assert.deepEqual([merged.mesh?.map((m) => m.id), merged.exits?.warp?.enabled, merged.plans.some((x) => 'mesh' in x || 'exits' in x)], [['mold'], true, false],
			'its networks and exits join the router\'s own');
		assert.deepEqual([merged.exits.warp.via, merged.defaults], [undefined, 1], 'an older release\'s WARP moves to the default 经由');
		assert.equal((await page.evaluate(() => window.model.rpc('network_preferences'))).auto_update, false, 'an older backup keeps its subscriptions still');
		// On 订阅自带, 经由 was saved with the first group of its copy.
		backup.policy.plan_id = 'subscription';
		const [third] = await Promise.all([page.waitForEvent('filechooser'), restoreRow.getByRole('button', { name: '恢复…' }).click()]);
		await third.setFiles({ name: 'openweir-backup.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(backup)) });
		await restoring.getByRole('button', { name: '恢复', exact: true }).click();
		await restoring.waitFor({ state: 'detached' });
		assert.equal(await page.evaluate(() => window.model.saved.policy.exits.warp.via), undefined);
		assert.deepEqual(errors, []);
	} finally { await page.close(); }
}
// Opt in with the API repository's resources/captcha/pow.wasm.
async function checkCaptcha(browser, base, file) {
	const solver = (await fs.readFile(file)).toString('base64');
	for (const widget of [true, false]) {
		const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
		try {
			await page.goto(base + '/?empty#subscriptions');
			await page.locator('.ow-main[aria-busy=false]').waitFor();
			await page.evaluate(({ widget, solver }) => {
				const exp = Date.now() + 120000;
				const payload = { seed: 'AAECAwQFBgcICQoLDA0ODw', count: 32, bits: 14, exp };
				const token = btoa(JSON.stringify(payload)).replace(/=+$/, '') + '.signature';
				window.model.controls.methods = { password: true, code: true, captcha: { widget, sign_in: widget, send_code: !widget } };
				window.model.controls.captcha = { solver, challenge: { token, count: 32, bits: 14, expiresAt: new Date(exp).toISOString() } };
				window.model.controls.twoFactor = true;
			}, { solver, widget });
			await addWay(page, '登录服务商');
			const login = page.getByRole('region', { name: '登录服务商' });
			await login.getByRole('radio', { name: /^示例服务商，/ }).click();
			await login.getByRole('button', { name: '下一步', exact: true }).click();
			await login.getByLabel('邮箱', { exact: true }).fill('qa@example.invalid');
			const verify = login.getByRole('button', { name: '人机验证' });
			if (widget) {
				await login.getByLabel('密码', { exact: true }).fill('fixture');
				assert.equal(await page.evaluate(() => window.model.controls.verifications || 0), 0);
				await verify.click();
				await login.getByRole('button', { name: '验证已就绪' }).waitFor();
			} else {
				await login.getByRole('button', { name: '邮箱验证码' }).click();
				assert.equal(await verify.count(), 0);
				await page.waitForFunction(() => window.model.controls.verifications === 1);
				await login.getByRole('button', { name: '发送验证码' }).click();
				await login.getByText('验证码已发送，60 秒后可以重新发送').waitFor();
				await login.getByLabel('验证码', { exact: true }).fill('482913');
			}
			await login.getByRole('button', { name: '登录', exact: true }).click();
			await login.getByText('第 2 步，共 3 步 · 两步验证').waitFor();
			const result = await page.evaluate(() => {
				const c = window.model.controls;
				return [c.verifications, c.signIn.captcha?.nonces.length, c.sendProof?.nonces.length];
			});
			assert.deepEqual(result, widget ? [1, 32, undefined] : [1, undefined, 32]);
		} finally { await page.close(); }
	}
	console.log('Captcha file, widget sign-in, invisible code delivery and two-factor handoff passed');
}
const base = 'http://127.0.0.1:' + server.address().port;
try {
	if (process.env.OPENWEIR_TEST_WASM) await checkCaptcha(browser, base, process.env.OPENWEIR_TEST_WASM);
	for (const [width, height] of [
		[1280, 900],
		[390, 844],
	]) {
		const viewport = { width, height };
		const page = await browser.newPage({ viewport, colorScheme: 'light' });
		const errors = [];
		page.on('pageerror', (e) => errors.push(e.message));
		page.on('console', (m) => {
			if (['error', 'warning'].includes(m.type())) errors.push(m.text());
		});
		await page.goto(base + '/?empty');
		assert.equal(new URL(page.url()).origin, base);
		assert.equal(await page.title(), 'OpenWeir · LuCI');
		// Without a subscription the setup opens by itself at its first step: the environment in one
		// line, its rows under 详情, and the plugin it stops first named in a warning.
		const setup = page.getByRole('dialog', { name: '启用全屋代理' });
		await setup.waitFor();
		await setup.getByText('运行环境正常', { exact: true }).waitFor();
		await setup.locator('.ow-banner').filter({ hasText: '启动时会自动停用其他代理插件（OpenClash）' }).waitFor();
		await setup.getByRole('button', { name: '详情' }).click();
		const plugins = setup.locator('.ow-environment > div').filter({ hasText: '其他代理插件' });
		assert.equal(await plugins.locator('span > small').textContent(), 'OpenClash · 启动时自动停用');
		assert.equal(await plugins.locator('strong').textContent(), '将停用 1 个');
		await placed(setup, viewport, 600);
		await page.screenshot({ path: path.join(output, 'onboarding-' + width + '.png') });
		await page.keyboard.press('Escape');
		await page.locator('dialog[aria-label="启用全屋代理"]').waitFor({ state: 'detached' });
		// The map card offers it again, once a reload no longer opens it by itself.
		await stateTitle(page, '还没有订阅').waitFor();
		await page.reload();
		await primaryAction(page, '添加订阅', 'map-empty-' + width + '.png');
		assert.equal(await page.locator('dialog[open]').count(), 0);
		await page.locator('.ow-map-action').click();
		await setup.getByRole('button', { name: '下一步' }).click();
		await setup.getByRole('button', { name: /^导入配置文件/ }).click();
		await setup.getByText('第 2 步，共 3 步 · 添加订阅 · 配置文件').waitFor();
		await setup.getByLabel('选择配置文件').setInputFiles({
			name: 'router-fixture.txt', mimeType: 'text/plain', buffer: Buffer.from('socks5://192.0.2.1:1080#fixture'),
		});
		await setup.getByText('router-fixture.txt', { exact: true }).waitFor();
		await setup.getByRole('button', { name: '导入', exact: true }).click();
		// Imported, the setup asks whether to connect now; 稍后 goes back to the home page.
		await setup.getByText('已导入 router-fixture', { exact: true }).waitFor();
		await setup.getByRole('button', { name: '现在连接' }).waitFor();
		await page.screenshot({ path: path.join(output, 'onboarding-imported-' + width + '.png') });
		await setup.getByRole('button', { name: '稍后' }).click();
		await setup.waitFor({ state: 'hidden' });
		// Back on the home page the subscription heads the panel, and the card offers 快速连接.
		await page.locator('.ow-panel-title').getByText('router-fixture', { exact: true }).waitFor();
		await primaryAction(page, '快速连接', 'map-off-' + width + '.png');
		assert.equal(await page.evaluate(() => window.model.trace.includes('source')), false, 'first file uses backend default');
		await checkAccountSelection(page, base);
		await checkAccountSelection(page, base, { retry: true });
		await checkAccountSelection(page, base, { count: 2 });
		await checkAccountSelection(page, base, { existing: true });
		await page.goto(base + '/#settings');
		await page.getByRole('heading', { name: '设置', exact: true }).waitFor();
		// 检查 runs as the page opens: the environment, the core, DNS and the sites, each with its result.
		const checking = page.getByRole('region', { name: '检查' });
		const checkRow = (title) => checking.locator('.ow-kv').filter({ has: page.locator('.ow-label > span', { hasText: new RegExp('^' + title + '$') }) });
		await checkRow('访问网站').getByText('百度 32 ms · Google 138 ms · YouTube 152 ms · GitHub 超时', { exact: true }).waitFor();
		await checkRow('访问网站').getByText('1 个超时', { exact: true }).waitFor();
		await checkRow('运行环境').getByText('正常', { exact: true }).waitFor();
		await checkRow('内核').getByText('运行中', { exact: true }).waitFor();
		await checkRow('DNS').getByText('解析 4 ms', { exact: true }).waitFor();
		await checking.getByText('刚刚', { exact: true }).waitFor();
		const healthChecks = () => page.evaluate(() => window.model.trace.filter((m) => m === 'health_check').length);
		const ran = await healthChecks();
		assert.ok(ran >= 1, 'the check runs as the page opens');
		// An environment that needs work says so; 查看 opens its details, checked as the dialog opens.
		await page.evaluate(() => {
			window.model.controls.environment = {
				firewall_tproxy: false,
				dns_issue: 'dns_default_upstream lan',
				network_requirements: ['fw4 TProxy target', 'DNS lookup command', 'numeric policy routing and marked route lookup'],
				firewall_packages: ['kmod-nft-tproxy', 'nslookup', 'ip-tiny / ip-full'],
			};
		});
		await checking.getByRole('button', { name: '重新检查' }).click();
		await page.waitForFunction((n) => window.model.trace.filter((m) => m === 'health_check').length > n, ran);
		await checkRow('运行环境').getByText('需要处理', { exact: true }).waitFor();
		const inspect = checkRow('运行环境').getByRole('button', { name: '查看' });
		const firewall = page.getByRole('dialog', { name: '运行环境' });
		await inspect.click();
		await firewall.getByText('需要处理', { exact: true }).waitFor();
		assert.match(await firewall.innerText(), /dnsmasq 实例 lan · 存在 OpenWeir 无法自动接管的默认上游/);
		assert.match(await firewall.innerText(), /fw4 缺少 TProxy 透明代理支持[\s\S]+缺少用于检查 DNS 解析的命令[\s\S]+按流量标记查询路由[\s\S]+ip-tiny 也可换成 ip-full[\s\S]+apk add kmod-nft-tproxy nslookup ip-tiny; else opkg update && opkg install kmod-nft-tproxy nslookup ip-tiny; fi/);
		await page.keyboard.press('Escape');
		// A check that fails says so at the dialog's top, with 重试.
		await page.evaluate(() => { window.model.controls.fail = { environment: 'context deadline exceeded' }; });
		await inspect.click();
		await firewall.getByText('没有检查完').waitFor();
		const envStatus = firewall.locator('.ow-modal-status');
		await envStatus.filter({ hasText: '操作超时' }).waitFor();
		await page.evaluate(() => { delete window.model.controls.fail; delete window.model.controls.environment; });
		await envStatus.getByRole('button', { name: '重试' }).click();
		await firewall.getByText('上次检查 刚刚').waitFor();
		// TProxy, TUN and DNS takeover each read 可用 as a badge.
		assert.equal(await firewall.getByText('可用', { exact: true }).count(), 3);
		assert.doesNotMatch(await firewall.innerText(), /需要处理|软件包/);
		await firewall.getByRole('button', { name: '完成' }).click();
		await firewall.waitFor({ state: 'detached' });
		assert.equal(await page.locator('dialog[open]').count(), 0);
		await go(page, '首页');
		await go(page, '设置');
		const fallbackLabel = '代理无响应时回退直连';
		const fallback = page.getByRole('switch', { name: fallbackLabel });
		assert.equal(await fallback.getAttribute('aria-checked'), 'true', 'legacy preferences default to fail-open');
		await fallback.click();
		await page.getByRole('switch', { name: fallbackLabel, checked: false }).waitFor();
		assert.equal((await page.evaluate(() => window.model.rpc('network_preferences'))).fail_open, false);
		await page.getByText('内核故障时代理流量中断').waitFor();
		await go(page, '首页');
		await go(page, '设置');
		await page.getByRole('switch', { name: fallbackLabel, checked: false }).waitFor();
		await fallback.click();
		await page.getByRole('switch', { name: fallbackLabel, checked: true }).waitFor();
		assert.equal((await page.evaluate(() => window.model.rpc('network_preferences'))).fail_open, true);
		await page.getByText('内核故障时代理流量中断').waitFor({ state: 'detached' });
		// A setting that fails to save says so on the line under its row, not above the page,
		// and the next attempt clears it.
		await page.evaluate(() => { window.model.controls.fail = { save_network: 'could not save network preferences' }; });
		await page.evaluate(() => document.querySelectorAll('.ow-toast').forEach((el) => (el.dataset.seen = '')));
		const region = page.getByRole('group', { name: '区域绕过' });
		await region.getByRole('button', { name: '关闭', pressed: true }).waitFor();
		const bypass = region.getByRole('button', { name: '绕过大陆' });
		await bypass.click();
		await page.waitForFunction(() => document.querySelector('[role=group][aria-label="区域绕过"] [data-focus-key="region:绕过大陆"]').hasAttribute('aria-describedby'));
		const bypassLine = page.locator('#' + await bypass.getAttribute('aria-describedby'));
		await bypassLine.filter({ hasText: '无法保存网络设置' }).waitFor();
		assert.equal(await bypassLine.getAttribute('role'), 'status');
		assert.ok(await bypassLine.evaluate((el) => el.previousElementSibling.contains(document.querySelector('[role=group][aria-label="区域绕过"]'))), 'the line follows the row');
		assert.equal(await page.locator('.ow-toast[data-tone="error"]:not([data-seen])').count(), 0, 'the failure is not repeated in a toast');
		await page.evaluate(() => { delete window.model.controls.fail; });
		await region.getByRole('button', { name: '绕过大陆' }).click();
		await region.getByRole('button', { name: '绕过大陆', pressed: true }).waitFor();
		assert.equal(await page.locator('.ow-feedback', { hasText: '无法保存网络设置' }).count(), 0);
		// The page saves the region itself, never the mainland switch of earlier pages.
		let saved = await page.evaluate(() => window.model.rpc('network_preferences'));
		assert.equal(saved.region_bypass, 'mainland');
		assert.deepEqual(await page.evaluate(() => window.model.controls.network), { region_bypass: 'mainland' }, 'only the changed field is sent');
		await page.locator('.ow-kv', { hasText: '国内域名' }).getByText(/^直连解析 · /).waitFor();
		// Abroad, mainland names resolve through the proxy and the rest directly.
		await region.getByRole('button', { name: '绕过海外' }).click();
		await region.getByRole('button', { name: '绕过海外', pressed: true }).waitFor();
		assert.equal((await page.evaluate(() => window.model.rpc('network_preferences'))).region_bypass, 'overseas');
		await page.locator('.ow-kv', { hasText: '国内域名' }).getByText(/^经代理解析 · /).waitFor();
		await page.locator('.ow-kv', { hasText: '其他域名' }).getByText(/^直连加密解析 · /).waitFor();
		await region.getByRole('button', { name: '关闭' }).click();
		await region.getByRole('button', { name: '关闭', pressed: true }).waitFor();
		await page.locator('.ow-kv', { hasText: '其他域名' }).getByText(/^经代理加密解析 · /).waitFor();
		await page.screenshot({ path: path.join(output, 'settings-' + width + '.png'), fullPage: true });
		// DNS servers: an ordered list, the common ones to pick, 恢复内置 as text at the left.
		await page.locator('.ow-kv', { hasText: '国内域名' }).getByRole('button', { name: '管理' }).click();
		const dnsDialog = page.getByRole('dialog', { name: '国内域名 DNS' });
		await placed(dnsDialog, viewport, 480);
		await dnsDialog.getByRole('combobox', { name: '添加 DNS 服务器' }).click();
		await dnsDialog.getByRole('option', { name: /^阿里 DoT/ }).click();
		await dnsDialog.getByRole('combobox', { name: '添加 DNS 服务器' }).click();
		assert.equal(await dnsDialog.getByRole('option', { name: /^阿里 DoT/ }).getAttribute('aria-selected'), 'true');
		await dnsDialog.getByRole('combobox', { name: '添加 DNS 服务器' }).press('Escape');
		await dnsDialog.getByRole('button', { name: '恢复内置' }).waitFor();
		await page.screenshot({ path: path.join(output, 'dns-dialog-' + width + '.png') });
		await dnsDialog.getByRole('button', { name: '取消' }).click();
		// 检查更新 offers 更新到 vX only when a newer stable kernel exists.
		const kernel = kernelRow(page);
		await kernel.getByText('当前 v0.1.3', { exact: true }).waitFor();
		await kernel.getByRole('button', { name: '检查更新' }).click();
		const upgrade = kernel.getByRole('button', { name: '更新到 v0.1.4' });
		await upgrade.waitFor();
		await page.screenshot({ path: path.join(output, 'kernel-' + width + '.png') });
		await upgrade.click();
		await kernel.getByRole('button', { name: '已是最新' }).waitFor();
		assert.deepEqual(await page.evaluate(() => window.model.installs), [{ tag: 'openweir-v0.1.4', mode: 'double' }]);
		const storage = page.getByRole('group', { name: '内核存储位置' });
		await storage.getByRole('button', { name: '内存' }).click();
		await page.waitForFunction(() => window.model.installs.length === 2);
		assert.deepEqual(await page.evaluate(() => window.model.installs[1]), { tag: 'openweir-v0.1.4', mode: 'tmp' });
		await storage.getByRole('button', { name: '闪存' }).click();
		await page.waitForFunction(() => window.model.installs.length === 3);
		await page.evaluate(() => window.model.installs.splice(1));
		await kernel.getByText('当前 v0.1.4', { exact: true }).waitFor();
		// Automatic subscription refresh: a switch, then the hours the user types.
		const hours = page.getByRole('spinbutton', { name: '更新间隔（小时）' });
		await hours.fill('8');
		await hours.press('Enter');
		await hours.blur();
		await page.waitForFunction(async () => (await window.model.rpc('network_preferences')).update_hours === 8);
		await page.getByRole('switch', { name: '订阅自动更新', checked: true }).click();
		await page.getByRole('switch', { name: '订阅自动更新', checked: false }).waitFor();
		assert.equal(await hours.count(), 0);
		assert.equal((await page.evaluate(() => window.model.rpc('network_preferences'))).auto_update, false);
		await page.getByRole('switch', { name: '订阅自动更新', checked: false }).click();
		await page.getByRole('spinbutton', { name: '更新间隔（小时）' }).waitFor();
		assert.equal((await page.evaluate(() => window.model.rpc('network_preferences'))).auto_update, true);
		assert.equal((await page.evaluate(() => window.model.rpc('network_preferences'))).update_hours, 8);
		// A save the router is still applying finishes after 设置 is left; it must not redraw 首页.
		await page.evaluate(() => { window.model.controls.holdSave = true; });
		await hours.fill('6');
		await hours.blur();
		await page.waitForFunction(() => window.model.controls.releaseSave);
		await go(page, '首页');
		await stateTitle(page, '全屋已保护').waitFor();
		const home = await page.locator('.ow-main > *').first().elementHandle();
		await page.evaluate(() => window.model.controls.releaseSave());
		await page.waitForFunction(() => !JSON.parse(sessionStorage.getItem('openweir.pending.' + location.pathname) || '[]').length);
		assert.equal(await page.locator('.ow-main').getAttribute('aria-busy'), 'false');
		assert.equal(await home.evaluate((e) => e.isConnected), true);
		assert.equal((await page.evaluate(() => window.model.rpc('network_preferences'))).update_hours, 6);
		// The running core supports URL probes. Exercise cancellation before completing another batch.
		const panel = page.getByRole('complementary', { name: '策略组与节点' });
		const runningBatch = panel.getByRole('button', { name: '测速', exact: true });
		await page.evaluate(() => { window.model.controls.holdProbe = true; });
		await runningBatch.click();
		await panel.getByRole('button', { name: /^香港 01/ }).first().getByText('测速中').waitFor();
		await panel.getByRole('button', { name: '取消', exact: true }).click();
		await page.waitForFunction(() => window.model.trace.includes('cancel_tests'));
		await runningBatch.click();
		await panel.getByRole('button', { name: /^香港 01/ }).first().getByText('87 ms').waitFor();
		assert.equal(await page.getByText('context canceled', { exact: true }).count(), 0);
		// Connected, the card's button is the red 断开; 直连 mode keeps it so.
		const power = page.locator('.ow-map-action');
		const hero = page.locator('.ow-map-card'),
			fixed = (await hero.boundingBox()).height;
		await page.screenshot({ path: path.join(output, 'home-' + width + '.png'), fullPage: true });
		await actionShows(page, '断开', { danger: true });
		// Under the state, how long it has run and how fast it moves now; as on macOS, no traffic cards.
		const note = page.locator('.ow-map-note');
		assert.equal(await note.textContent(), '已运行 1 天 · ↓ 36.4 MB/s ↑ 2 MB/s');
		assert.equal(await page.locator('.ow-summary, .ow-map-stats, .ow-map-usage, .ow-map-today').count(), 0, 'no summary cards or traffic figures');
		assert.doesNotMatch(await page.locator('.ow-map-status').innerText(), /智能模式|台设备经过代理/, 'no second status line');
		const modes = page.getByRole('group', { name: '代理模式' });
		await modes.getByRole('button', { name: '直连', exact: true }).click();
		await stateTitle(page, '直连模式').waitFor();
		assert.doesNotMatch(await note.textContent(), /↓/, 'no rates while the proxy carries nothing');
		await actionShows(page, '断开', { danger: true });
		await modes.getByRole('button', { name: '智能', exact: true }).click();
		await stateTitle(page, '全屋已保护').waitFor();
		// The option already chosen asks nothing of the router.
		const modeWrites = () => page.evaluate(() => window.model.trace.filter((m) => m === 'mode').length);
		const writes = await modeWrites();
		await modes.getByRole('button', { name: '智能', exact: true }).click();
		await page.waitForTimeout(300);
		assert.equal(await modeWrites(), writes, 'pressing the chosen mode sends nothing');
		const focused = () => power.evaluate((el) => el === document.activeElement);
		// 断开 acts at once: the card's change is the answer. A stop the router refuses says why under
		// the status line, and the button is the red 断开 again.
		await page.evaluate(() => { window.model.controls.fail = { stop: 'configuration revision changed' }; });
		await power.click();
		assert.equal(await page.locator('dialog[open]').count(), 0, '断开 asks nothing');
		await page.locator('.ow-map-status [role=alert]').filter({ hasText: '配置已被其他操作修改，请刷新后重试' }).waitFor();
		await actionShows(page, '断开', { danger: true });
		assert.equal(await power.getAttribute('aria-disabled'), null, 'a refused stop leaves 断开 usable');
		await page.evaluate(() => { delete window.model.controls.fail; });
		// The stop names the revision current when it is pressed. While the router lets go the button
		// reads 断开中… and is marked unavailable: a press does nothing, and a double click stops once.
		// The focus stays on it through the redraws.
		await page.evaluate(() => {
			window.model.saved.revision++;
			window.model.controls.holdStop = true;
		});
		const stops = () => page.evaluate(() => window.model.trace.filter((m) => m === 'stop').length);
		const stopped = await stops();
		await power.focus();
		await power.dblclick();
		await stateTitle(page, '正在断开…').waitFor();
		await actionShows(page, '断开中…');
		assert.equal(await power.getAttribute('aria-disabled'), 'true', '断开中 is marked unavailable');
		assert.equal(await stops(), stopped + 1, 'a double click stops once');
		assert.ok(await focused(), 'the focus stays on the button');
		await page.keyboard.press('Enter');
		assert.equal(await stops(), stopped + 1, 'a press while disconnecting does nothing');
		await page.evaluate(() => { window.model.controls.holdStop = false; });
		await stateTitle(page, '全屋未保护').waitFor();
		await actionShows(page, '快速连接');
		assert.equal(await power.getAttribute('aria-disabled'), null);
		assert.ok(await focused(), 'the focus stays on the button once disconnected');
		assert.equal((await hero.boundingBox()).height, fixed);
		// Disconnected, the card names the router's own address and, with no city known, its region.
		await page.locator('.ow-map-line').filter({ hasText: '本机 IP 198.51.100.23 · 中国 · 全屋流量直连' }).waitFor();
		// Connecting reads 连接中… with 取消 until the core runs. Pressed from the keyboard, the button
		// keeps the focus through every redraw.
		await page.evaluate(() => { window.model.controls.holdStart = true; });
		await power.focus();
		await page.keyboard.press('Enter');
		// The router's confirmation counts down every second, between its status reads (every 2.5 s).
		const confirmation = page.locator('.ow-map-line'),
			statusReads = () => page.evaluate(() => window.model.trace.filter((m) => m === 'status').length);
		await confirmation.filter({ hasText: /^已接管流量，确认中 3 秒$/ }).waitFor();
		const reads = await statusReads();
		await confirmation.filter({ hasText: /^已接管流量，确认中 [12] 秒$/ }).waitFor();
		assert.equal(await statusReads(), reads, 'the countdown ticks between status reads');
		await stateTitle(page, '连接中…').waitFor();
		await actionShows(page, '取消');
		assert.ok(await focused(), 'the focus follows the button into the redraw');
		const connecting = await power.elementHandle();
		await page.evaluate(() => window.model.controls.saveElsewhere());
		await page.waitForFunction((el) => !el.isConnected, connecting);
		await actionShows(page, '取消');
		assert.ok(await focused(), 'a redraw keeps the focus on the button');
		await page.evaluate(() => { window.model.controls.holdStart = false; });
		await stateTitle(page, '全屋已保护').waitFor();
		await actionShows(page, '断开', { danger: true });
		await page.locator('.ow-map-line').filter({ hasText: /^香港 01 · 出口 IP 203\.0\.113\.8/ }).waitFor();
		assert.ok(await focused(), 'a connect pressed from the keyboard keeps the focus on the button');
		// 取消 stops a start, also without a question.
		await power.click();
		await stateTitle(page, '全屋未保护').waitFor();
		await page.evaluate(() => { window.model.controls.holdStart = true; });
		await power.click();
		await actionShows(page, '取消');
		await power.click();
		await stateTitle(page, '全屋未保护').waitFor();
		assert.equal(await page.locator('dialog[open]').count(), 0, '取消 asks nothing');
		await page.evaluate(() => { window.model.controls.holdStart = false; });
		// A start the router refuses says why under the status line, and the button reads 快速连接 again.
		await page.evaluate(() => { window.model.controls.fail = { start: 'no authorized primary source' }; });
		await page.evaluate(() => document.querySelectorAll('.ow-toast').forEach((el) => (el.dataset.seen = '')));
		await power.click();
		const startLine = page.locator('.ow-map-status [role=alert]');
		await startLine.filter({ hasText: '没有可用的主订阅' }).waitFor();
		await actionShows(page, '快速连接');
		assert.equal(await power.getAttribute('aria-describedby'), await startLine.getAttribute('id'));
		assert.equal(await page.locator('.ow-toast[data-tone="error"]:not([data-seen])').count(), 0, 'the failure is not repeated in a toast');
		await page.screenshot({ path: path.join(output, 'start-failure-' + width + '.png') });
		await page.evaluate(() => { delete window.model.controls.fail; });
		// In global mode the panel lists every node under 全局; with the core stopped a URL test
		// reaches the servers over TCP instead, and the test method lives in 设置.
		await modes.getByRole('button', { name: '全局', exact: true }).click();
		const all = panel.locator('.ow-group.ow-global');
		await all.waitFor();
		assert.equal(await panel.locator('.ow-group').count(), 1, 'groups wait while global mode is on');
		assert.equal(await panel.getByRole('button', { name: '测速', exact: true }).isDisabled(), false, 'a stopped core still tests, over TCP');
		await go(page, '设置');
		await page.getByRole('group', { name: '连通性测试' }).getByRole('button', { name: 'TCP' }).click();
		await page.getByRole('group', { name: '连通性测试' }).getByRole('button', { name: 'TCP', pressed: true }).waitFor();
		await go(page, '首页');
		// A region of nodes opens from its row; a search opens them all.
		const search = panel.getByRole('searchbox', { name: '搜索国家、城市或节点' });
		await search.fill('新加坡');
		await panel.getByRole('button', { name: /新加坡 01/ }).getByText('不支持').waitFor();
		await search.fill('');
		await panel.getByRole('button', { name: '测速', exact: true }).click();
		await panel.getByRole('button', { name: /香港 01/ }).getByText('12 ms').waitFor();
		await go(page, '设置');
		await page.getByRole('group', { name: '连通性测试' }).getByRole('button', { name: 'CONNECT' }).click();
		await go(page, '首页');
		// The core is stopped, so CONNECT reaches the servers over TCP, by itself as a region opens or
		// from 测速.
		await panel.getByRole('button', { name: '测速', exact: true }).click();
		await panel.getByRole('button', { name: /香港 01/ }).getByText('12 ms').waitFor();
		await go(page, '设置');
		await page.getByRole('group', { name: '连通性测试' }).getByRole('button', { name: 'TCP' }).click();
		await go(page, '首页');
		await panel.getByRole('button', { name: /香港 01/ }).getByText('12 ms').waitFor();
		await panel.getByRole('button', { name: /日本 02/ }).click();
		await page.waitForFunction(() => window.model.choices['@global']?.saved.endsWith('2'));
		await panel.getByRole('button', { name: /日本 02/, pressed: true }).waitFor();
		await go(page, '设置');
		await page.getByRole('group', { name: '连通性测试' }).getByRole('button', { name: 'CONNECT' }).click();
		await go(page, '首页');
		await modes.getByRole('button', { name: '智能', exact: true }).click();
		await panel.locator('.ow-group').nth(1).waitFor();
		// Searching opens the groups that hold a match.
		await search.fill('日本');
		await panel.locator('.ow-group.is-open').first().waitFor();
		// A group's name is not searched, as on the apps: only a node's region, name and protocol.
		await search.fill(await panel.locator('.ow-group-head strong').first().textContent());
		await panel.locator('.ow-empty').filter({ hasText: /^没有匹配的节点$/ }).waitFor();
		await search.fill('');
		await page.screenshot({ path: path.join(output, 'panel-' + width + '.png'), fullPage: true });
		// A tap uses another subscription at once. The one in use cannot be deleted: its menu says so.
		await go(page, '订阅');
		await rowMain(sourceRow(page, '外部订阅')).click();
		await page.waitForFunction(() => window.model.saved.source === 'p1');
		await sourceRow(page, '外部订阅').getByRole('img', { name: '正在使用' }).waitFor();
		await rowMore(sourceRow(page, '外部订阅')).click();
		const inUse = page.getByRole('menu').getByRole('menuitem', { name: /^删除…/ });
		assert.equal(await inUse.getAttribute('aria-disabled'), 'true');
		await inUse.getByText('正在使用').waitFor();
		assert.equal(await page.getByRole('menu').getByRole('menuitemradio', { name: /^加入节点池/ }).count(), 0, 'the one in use is in the pool already');
		await page.keyboard.press('Escape');
		await rowMain(sourceRow(page, '标准套餐')).click();
		await page.waitForFunction(() => window.model.saved.source === 'p0');
		for (const name of ['订阅', '规则', '活动', '日志']) {
			if (name === '日志') await tab(page, '日志');
			else await go(page, name);
			if (name === '订阅') {
				// Each provider's account under the provider's name, its row over its subscriptions; then
				// every other subscription; then the overrides.
				const kinds = await page.locator('.ow-source-group').evaluateAll((groups) => groups.map((group) =>
					[group.querySelector('.ow-source-group-head > strong').textContent, [...group.querySelectorAll('.ow-sub')].map((row) => row.dataset.kind || '')]));
				assert.deepEqual(kinds, [
					['示例服务商', ['', 'platform']],
					['订阅', ['external', 'external', 'external', 'file']],
					['覆写', []],
				], 'subscription groups');
				// A row ends in its refresh, where it has something to update from, and ⋯, each named
				// by its subscription.
				const buttons = await page.locator('.ow-sub[data-kind]').evaluateAll((rows) => rows.map((row) =>
					[...row.querySelectorAll('.ow-sub-row .ow-actions > button')].map((b) => b.getAttribute('aria-label'))));
				assert.deepEqual(buttons, [
					['更新「标准套餐」', '「标准套餐」的更多操作'],
					['更新「外部订阅」', '「外部订阅」的更多操作'],
					['更新「家庭套餐」', '「家庭套餐」的更多操作'],
					['更新「备用订阅」', '「备用订阅」的更多操作'],
					['「离线配置」的更多操作'],
				]);
				// The line under a name says that the last update failed; its page's first card says why,
				// in words that say what to do, with 重试 at its end.
				const clockProblem = sourceRow(page, '备用订阅');
				await rowLine(clockProblem).filter({ hasText: /^上次更新失败$/ }).waitFor();
				assert.equal(await rowLine(clockProblem).getAttribute('data-tone'), 'warn');
				await rowMain(clockProblem).dblclick();
				const why1 = page.locator('.ow-source-info > .ow-source-problem:first-child');
				await why1.filter({ hasText: /证书尚未生效.*1970-01-02.*2026-01-01.*2027-01-01.*UTC/ }).getByRole('button', { name: '重试', exact: true }).waitFor();
				await page.locator('.ow-source-page .ow-back-link').click();
				await page.locator('.ow-sources-page').waitFor();
				// An update an automatic refresh could not apply waits on its row; the refresh runs it to
				// review it. While it runs, a second press starts no second update.
				const savedProblem = sourceRow(page, '家庭套餐');
				await rowLine(savedProblem).filter({ hasText: '有变更待确认，点更新查看' }).waitFor();
				const pendingButton = rowRefresh(savedProblem);
				await page.evaluate(() => { window.model.controls.holdRefresh = true; delete window.model.controls.release; });
				await pendingButton.click();
				await page.waitForFunction(() => !!window.model.controls.release);
				await rowLine(savedProblem).filter({ hasText: '更新中…' }).waitFor();
				assert.equal(await pendingButton.getAttribute('aria-busy'), 'true');
				const refreshCount = () => page.evaluate(() => window.model.refreshes.length);
				const started = await refreshCount();
				await pendingButton.dispatchEvent('click');
				assert.equal(await refreshCount(), started, 'a second press starts no second update');
				await page.evaluate(() => { window.model.controls.release('subscription_empty'); });
				await page.locator('.ow-toast').filter({ hasText: '「家庭套餐」没有更新' }).filter({ hasText: '订阅内容为空' }).waitFor();
				await page.waitForFunction(() => !document.querySelector('.ow-sub button[aria-busy]'));
				// Put off, its review keeps the subscription as it is; applied, the line no longer waits.
				await rowRefresh(savedProblem).click();
				const pendingReview = page.getByRole('dialog', { name: '确认订阅变更' });
				await pendingReview.getByText('会移除原有的拦截规则', { exact: true }).waitFor();
				await pendingReview.getByRole('button', { name: '稍后', exact: true }).click();
				await pendingReview.waitFor({ state: 'detached' });
				await page.waitForFunction(() => !document.querySelector('.ow-sub button[aria-busy]'));
				await rowRefresh(savedProblem).click();
				await pendingReview.getByRole('button', { name: '应用此版本', exact: true }).click();
				await pendingReview.waitFor({ state: 'detached' });
				await page.waitForFunction(() => !document.querySelector('.ow-sub button[aria-busy]'));
				assert.equal(await rowLine(savedProblem).filter({ hasText: /待确认/ }).count(), 0, 'an applied update is no longer pending');
				// A version the router cannot use: its refresh shows why, and the last one stays.
				const blocked = sourceRow(page, '外部订阅');
				await rowLine(blocked).filter({ hasText: '新版本无法使用，点更新查看原因' }).waitFor();
				await rowRefresh(blocked).click();
				const why = page.getByRole('dialog', { name: '新版本无法使用' });
				await why.getByText(/新版本没有分流规则和策略组/).waitFor();
				await page.keyboard.press('Escape');
				await why.waitFor({ state: 'detached' });
				await page.waitForFunction(() => !document.querySelector('.ow-sub button[aria-busy]'));
				// A provider's subscription: an update reads back only its own state.
				const account = sourceRow(page, '标准套餐');
				const startReads = await page.evaluate(() => window.model.reads.length);
				await rowRefresh(account).click();
				await page.waitForFunction((start) => window.model.reads.length > start, startReads);
				await page.waitForFunction(() => !document.querySelector('.ow-sub button[aria-busy]'));
				assert.deepEqual(await page.evaluate((start) => window.model.reads.slice(start), startReads), ['status']);
				// Its notices are on its page, in words, with no code.
				await rowMain(account).dblclick();
				const notes = page.locator('.ow-source-page details.ow-notices');
				await notes.locator('summary').filter({ hasText: '5 条导入提醒' }).click();
				await notes.getByText('策略组已按默认设置固定为拦截（2 条）', { exact: true }).waitFor();
				await notes.getByText('策略组没有可用节点，服务商已将出口设为直连（3 条）', { exact: true }).waitFor();
				assert.doesNotMatch(await notes.innerText(), /STATIC_REJECT|NO_GROUP_NODES|1\s*·\s*策略组/);
				await page.locator('.ow-source-page .ow-back-link').click();
				await page.locator('.ow-sources-page').waitFor();
				// A failure names what failed, in a toast and on the line, which keeps it.
				await page.evaluate(() => { window.model.controls.providerFailure = 'provider_http_404'; });
				await page.evaluate(() => document.querySelectorAll('.ow-toast').forEach((el) => (el.dataset.seen = '')));
				await rowRefresh(account).click();
				const missing = '找不到订阅引用的节点或规则文件，请稍后再更新，一直这样请联系服务商';
				await page.locator('.ow-toast').filter({ hasText: '「标准套餐」没有更新' }).filter({ hasText: missing }).waitFor();
				await rowLine(account).filter({ hasText: /^上次更新失败$/ }).waitFor();
				await page.waitForFunction(() => !document.querySelector('.ow-sub button[aria-busy]'));
				assert.equal(await page.locator('.ow-toast[data-tone="error"]:not([data-seen])').count(), 1, 'the failure is told once');
				await go(page, '首页');
				await go(page, '订阅');
				await rowLine(account).filter({ hasText: /^上次更新失败$/ }).waitFor();
				await page.evaluate(() => { window.model.controls.providerFailure = 'invalid_rule_provider'; });
				await rowRefresh(account).click();
				await page.locator('.ow-toast').filter({ hasText: '「标准套餐」没有更新' }).filter({ hasText: /规则提供方 · geosite-cn\.mrs · 规则文件格式无效/ }).waitFor();
				await rowLine(account).filter({ hasText: /^上次更新失败$/ }).waitFor();
				await page.waitForFunction(() => !document.querySelector('.ow-sub button[aria-busy]'));
				// A review that keeps the rest of the routing says what it skips, in dark colours too.
				await page.evaluate(() => { window.model.controls.partialReview = true; });
				await rowRefresh(account).click();
				const partial = page.getByRole('dialog', { name: '确认订阅变更' });
				await partial.getByText(/跳过这些条目，保留其余分流/).waitFor();
				await partial.getByText(/此次变更会跳过拦截规则.*继续匹配其余规则和兜底出口/).waitFor();
				const warningTint = () => partial.locator('.ow-banner').evaluate((el) => getComputedStyle(el).backgroundColor);
				const lightTint = await warningTint();
				await page.emulateMedia({ colorScheme: 'dark' });
				await page.waitForFunction(() => document.querySelector('.ow').dataset.scheme === 'dark');
				assert.notEqual(await warningTint(), lightTint, 'the review warning takes dark colours');
				await page.emulateMedia({ colorScheme: 'light' });
				await page.waitForFunction(() => document.querySelector('.ow').dataset.scheme === 'light');
				await partial.getByText(/Streaming · SRS.*无法被内核直接使用/).waitFor();
				await partial.getByText(/rule 1 · Streaming.*此拦截规则引用的规则集未载入/).waitFor();
				assert.equal(await partial.getByRole('checkbox').count(), 0);
				await partial.getByRole('button', { name: '保留其余分流并应用' }).click();
				await partial.waitFor({ state: 'detached' });
				await page.waitForFunction(() => window.model.controls.partialReview === false);
				await rowLine(account).filter({ hasText: /^↑:5\.00G,↓:37\.00G,总量:200\.00G,到期:2030-12-19$/ }).waitFor();
				assert.equal(await account.locator('.ow-sub-title .ow-num').textContent(), '4 个节点');
				assert.equal(await account.getAttribute('data-kind'), 'platform');
				// A provider's subscription keeps its own name and link, and leaves with its account.
				await rowMore(account).click();
				assert.equal(await page.getByRole('menu').getByRole('menuitem', { name: /^(编辑名称|删除)/ }).count(), 0);
				await page.keyboard.press('Escape');
				// Signing out sits in the account's ⋯ on its page, says what goes and what is used
				// instead, and Esc returns to the ⋯.
				await accountList(page, '示例服务商').locator('.ow-account-open').click();
				const leave = page.locator('.ow-account-head').getByRole('button', { name: '示例服务商 账户的操作' });
				await leave.focus();
				await page.keyboard.press('Enter');
				await page.getByRole('menuitem', { name: '退出登录…' }).click();
				const confirm = page.getByRole('dialog', { name: '退出「示例服务商」？' });
				await placed(confirm, viewport, 400);
				const said = await confirm.locator('#' + await confirm.getAttribute('aria-describedby')).textContent();
				assert.match(said, /^这个账户的 1 份订阅和登录凭据会从路由器上移除，无法找回；现在用的「标准套餐」(会换成「.+」|移除后没有可用的订阅)。重新登录可以再取回。$/, said);
				assert.ok(await confirm.getByRole('button', { name: '退出登录' }).evaluate((el) => el.classList.contains('ow-danger')), 'what cannot be had back is red');
				await page.keyboard.press('Escape');
				await confirm.waitFor({ state: 'detached' });
				assert.ok(await leave.evaluate((el) => el === document.activeElement), 'escape returns to the account\'s ⋯');
				await go(page, '订阅');

				// 全部更新 counts what it has updated, two at a time, a provider's subscriptions with the
				// rest, refreshes the account beside them, and says how it went in a toast.
				const everything = page.locator('.ow-page-head').getByRole('button', { name: /^(全部更新|正在更新 \d+ \/ \d+)$/ });
				const before = await page.evaluate(() => window.model.trace.filter((m) => m === 'subscription_write').length);
				const accountsBefore = await page.evaluate(() => window.model.controls.accountRefreshes || 0);
				await page.evaluate(() => { window.model.controls.holdAccount = true; });
				await everything.click();
				const accountRow = accountList(page, '示例服务商').locator('.ow-account-row');
				await accountRow.locator('.ow-sub-line').filter({ hasText: /^刷新中…$/ }).waitFor();
				assert.equal(await accountRow.getByRole('button', { name: '刷新 示例服务商' }).getAttribute('aria-busy'), 'true');
				await rowLine(sourceRow(page, '离线配置')).filter({ hasText: /^本地文件 · 不需要更新$/ }).waitFor();
				await page.evaluate(() => window.model.controls.releaseAccount());
				await page.locator('.ow-toast').filter({ hasText: '已全部更新' }).filter({ hasText: '4 份订阅' }).waitFor();
				assert.equal(await page.evaluate((n) => window.model.trace.filter((m) => m === 'subscription_write').length - n, before), 5, 'four updates and the account');
				assert.equal(await page.evaluate((n) => window.model.controls.accountRefreshes - n, accountsBefore), 1);
				await page.waitForFunction(() => document.querySelector('.ow-main[aria-busy=false]') && ![...document.querySelectorAll('.ow-page-head button')].some((el) => el.hasAttribute('aria-busy')));
				assert.equal(await page.evaluate(() => window.model.maxRefreshTasks), 2);
				// What failed ends in a toast with the reasons.
				await page.evaluate(() => { window.model.controls.failRefresh = true; });
				await page.evaluate(() => document.querySelectorAll('.ow-toast').forEach((el) => (el.dataset.seen = '')));
				await everything.click();
				await page.locator('.ow-toast').filter({ hasText: '1 份订阅没有更新' }).waitFor();
				await page.waitForFunction(() => ![...document.querySelectorAll('.ow-page-head button')].some((el) => el.hasAttribute('aria-busy')));
				assert.equal(await page.locator('.ow-toast[data-tone="error"]:not([data-seen])').count(), 1, 'the failures are told once');

				const edit = page.getByRole('dialog', { name: '编辑名称和地址' });
				await page.evaluate(() => { window.model.controls.longRefresh = true; });
				const external = sourceRow(page, '外部订阅');
				assert.equal(await external.getAttribute('data-kind'), 'external');
				await choose(page, rowMore(external), '编辑名称和地址…');
				// The editor shows the current link; a changed link is verified before it replaces the old one.
				const address = edit.getByLabel('订阅地址');
				assert.equal(await address.inputValue(), 'https://fixture.invalid/current');
				await address.fill('https://fixture.invalid/replacement');
				await edit.getByRole('button', { name: '保存', exact: true }).click();
				const failure = page.getByRole('dialog', { name: '新版本无法使用' });
				await failure.getByText('测试节点 24 · 这条规则无法转换为内核规则').waitFor();
				const reviewBody = failure.locator('.ow-modal-body');
				assert.equal(await reviewBody.evaluate((el) => getComputedStyle(el).overflowY), 'auto', 'a long review scrolls inside the dialog');
				await reviewBody.evaluate((el) => { el.scrollTop = el.scrollHeight; });
				const header = await failure.locator('.ow-modal-head').boundingBox(), frame = await failure.boundingBox();
				assert.ok(header.y >= frame.y && header.y - frame.y <= 24, 'long content keeps dialog controls visible');
				await page.screenshot({ path: path.join(output, 'subscription-review-' + width + '.png') });
				// What the update found took the editor's place; 返回 brings the editor back as it was.
				assert.equal(await page.locator('dialog[open]').count(), 1, 'no dialog over a dialog');
				await failure.getByRole('button', { name: '返回' }).click();
				await edit.getByRole('button', { name: '保存', exact: true }).waitFor();
				assert.equal(await address.inputValue(), 'https://fixture.invalid/replacement');
				await page.keyboard.press('Escape');
				await edit.waitFor({ state: 'detached' });
				// Which rules route is chosen on 规则, not per subscription: the editor has no routing choice.
				await choose(page, rowMore(external), '编辑名称和地址…');
				assert.equal(await edit.getByRole('group', { name: '分流规则' }).count(), 0, 'no routing choice in the editor');
				await page.keyboard.press('Escape');
				await edit.waitFor({ state: 'detached' });
				// Updated from its ⋯, a version the router keeps back says why in a dialog.
				await page.evaluate(() => { window.model.controls.longRefresh = true; });
				await choose(page, rowMore(external), '更新');
				const kept = page.getByRole('dialog', { name: '新版本无法使用' });
				await kept.getByText('测试节点 24 · 这条规则无法转换为内核规则').waitFor();
				await page.keyboard.press('Escape');
				await kept.waitFor({ state: 'detached' });
				// 添加 is a page of its own, at every width.
				await page.locator('.ow-page-head').getByRole('button', { name: '添加', exact: true }).click();
				await page.locator('.ow-add-page').getByLabel('订阅链接', { exact: true }).waitFor();
				assert.equal(await overflows(page), false, 'horizontal overflow on 添加');
				await page.screenshot({ path: path.join(output, 'add-' + width + '.png'), fullPage: true });
				await page.locator('.ow-add-page .ow-page-head').getByRole('button', { name: '取消', exact: true }).click();
				await page.locator('.ow-sources-page').waitFor();
			}
			if (name === '规则') {
				// The plan's rules in order and 其他流量 last, on its own: a long match ends in an ellipsis
				// inside the list, with the whole of it as its title, and each rule's ⋯ ends its row.
				const table = page.locator('.ow-rules-tab');
				await table.locator('.ow-rule-table').first().waitFor();
				const ruleRows = await table.locator('.ow-rule-row').evaluateAll((rows) => rows.map((row) => {
					const open = row.querySelector('.ow-rule-open'),
						name = open.querySelector('strong'),
						edge = row.parentElement.getBoundingClientRect();
					return {
						cut: name.scrollWidth > name.clientWidth && name.title === name.textContent,
						overflow: open.scrollWidth > open.clientWidth + 1,
						inside: row.getBoundingClientRect().right <= edge.right + 1,
						more: !!row.querySelector('button.ow-more, button[aria-haspopup]'),
					};
				}));
				assert.equal(ruleRows.length, 8, 'the plan\'s seven rules, then 其他流量');
				assert.ok(ruleRows[1].cut && ruleRows.every((row) => !row.overflow && row.inside), 'a long match ends in an ellipsis inside the list');
				assert.ok(ruleRows.slice(0, 7).every((row) => row.more) && !ruleRows[7].more, 'each rule has its ⋯; 其他流量 has none');
				// A move, Alt and an arrow on the rule, that fails to save says so on the line under it,
				// which describes the rule's button.
				await page.evaluate(() => { window.model.controls.fail = { policy: 'configuration revision changed' }; });
				await page.evaluate(() => document.querySelectorAll('.ow-toast').forEach((el) => (el.dataset.seen = '')));
				const first = page.locator('.ow-rule-table .ow-rule-row').first();
				const more = rowMore(first);
				const opener = first.locator('.ow-rule-open');
				await opener.focus();
				await page.keyboard.press('Alt+ArrowDown');
				const moveLine = first.locator('.ow-feedback');
				await moveLine.filter({ hasText: '配置已被其他操作修改，请刷新后重试' }).waitFor();
				assert.equal(await moveLine.getAttribute('role'), 'status');
				assert.equal(await opener.getAttribute('aria-describedby'), await moveLine.getAttribute('id'));
				assert.equal(await page.locator('.ow-toast[data-tone="error"]:not([data-seen])').count(), 0, 'the failure is not repeated in a toast');
				await page.evaluate(() => { delete window.model.controls.fail; });
				// A rule's menu: 编辑, 去往, 复制规则 and 删除.
				await more.click();
				assert.deepEqual(await page.getByRole('menu').getByRole('menuitem').allTextContents(), ['编辑…', '去往…', '复制规则', '删除']);
				await page.keyboard.press('Escape');
				// A rule set's second line says how many rules it holds as the core loaded it; the
				// mainland lists show by their Chinese names.
				const setRule = (title) => page.locator('.ow-rule-table .ow-rule-row').filter({ has: page.locator('.ow-rule-name > strong', { hasText: new RegExp('^' + title + '$') }) });
				const kindLine = (title) => setRule(title).locator('.ow-rule-open > small').textContent();
				assert.equal(await kindLine('Streaming'), '1,204 条');
				assert.equal(await kindLine('大陆域名'), '86,233 条');
				assert.equal(await kindLine('大陆 IP'), '规则集', 'a set the core has not loaded is named as one');
				assert.equal(await setRule('Streaming').locator('.ow-rule-target').textContent(), '流媒体');
				assert.equal(await table.getByText(/openweir/).count(), 0, 'no rule set shows by an internal name');
				// A rule's details beside the plans: what it matches, a rule set with its entries, and where
				// it goes, each way out with how it picks and the node it uses now; 删除 at the head.
				await setRule('Streaming').locator('.ow-rule-open').click();
				const streamingDetail = page.getByRole('region', { name: 'Streaming' });
				await streamingDetail.locator('.ow-set-facts dd').filter({ hasText: /^Streaming · 1,204 条$/ }).waitFor();
				await streamingDetail.locator('.ow-back-link').click();
				await streamingDetail.waitFor({ state: 'detached' });
				await setRule('大陆域名').locator('.ow-rule-open').click();
				const ruleDetail = page.getByRole('region', { name: '大陆域名' });
				await ruleDetail.getByText('第 6 条', { exact: true }).waitFor();
				assert.equal(await page.locator('dialog[open]').count(), 0, 'a rule\'s details are not a dialog');
				assert.deepEqual(await ruleDetail.locator('.ow-rule-detail > section > span:first-child').allTextContents(), ['匹配', '去往']);
				assert.ok(await ruleDetail.getByRole('radio', { name: /^直连/ }).isChecked());
				await ruleDetail.getByRole('button', { name: '删除', exact: true }).waitFor();
				await ruleDetail.locator('.ow-back-link').click();
				await ruleDetail.waitFor({ state: 'detached' });
			}
			if (name === '日志') {
				const row = page.locator('.ow-log').filter({ has: page.getByText('内核发起连接时，系统报告网络不可达 ×3', { exact: true }) });
				await row.locator('summary').click();
				await row.getByText(/代理内核 · .*network_unreachable/).waitFor();
				const filter = page.getByRole('searchbox', { name: '搜索日志', exact: true });
				// The search filters the records the page holds, through the polls that follow.
				for (const query of ['network_unreachable', '网络不可达', '代理内核']) {
					await filter.fill(query);
					await page.waitForTimeout(4000);
					assert.equal(await page.locator('.ow-log').count(), query === '代理内核' ? 2 : 1, 'a search keeps its matches: ' + query);
					await row.waitFor();
				}
				await filter.fill('');
				await page.waitForFunction(() => document.querySelectorAll('.ow-log').length > 1);
				const stopped = page.locator('.ow-log').filter({ has: page.getByText('已停用冲突的代理插件：OpenClash、PassWall 2', { exact: true }) });
				await stopped.locator('summary').click();
				assert.equal(await stopped.locator('.ow-log-detail').textContent(), 'openclash, passwall2');
				// The core's own words show once, in the entry's sentence; a task's line reads by its
				// name and stage, and the code it was held for.
				const coreWords = page.locator('.ow-log').filter({ has: page.getByText('内核报告：tcp keepalive not supported on <addr>', { exact: true }) });
				await coreWords.locator('summary').click();
				await coreWords.getByText(/代理内核 · .*core_diagnostic/).waitFor();
				assert.equal(await coreWords.locator('.ow-log-detail').count(), 0, 'the core\'s words show once');
				await page.locator('.ow-log summary').getByText('更新订阅 · 未应用 · 订阅有变更待确认，请到订阅页查看并确认', { exact: true }).waitFor();
			}
			if (name === '活动') {
				// The router's own set and QUIC rule read in Chinese, in the table and the set filter.
				const ruleSets = page.locator('select[aria-label="命中规则集"]');
				const ruleCell = (target) => page.locator('.ow-connections tbody tr').filter({ hasText: target }).locator('td[data-label="命中规则"]');
				assert.equal(await ruleCell('play.googleapis.cn:443').textContent(), '规则集 需代理的大陆域名');
				assert.equal(await ruleCell('video.example:443').textContent(), '拦截境外 QUIC');
				assert.equal(await ruleCell('media.example:443').textContent(), '域名后缀 media.example', 'a mihomo rule type reads in Chinese');
				assert.deepEqual(await ruleSets.locator('option').allTextContents(), ['全部规则集', '需代理的大陆域名', '大陆域名']);
				assert.equal(await page.locator('.ow-connections').getByText(/openweir|RULE-SET/).count(), 0, 'no internal set or raw rule');
				// A connection's details: its traffic and how long it lasted.
				await page.locator('.ow-connections tbody tr').filter({ hasText: 'media.example:443' }).click();
				const drawer = page.getByRole('dialog', { name: '连接详情' });
				await drawer.locator('.ow-kv').filter({ hasText: '流量' }).getByText('↓ 412 MB · ↑ 3.1 MB', { exact: true }).waitFor();
				assert.equal(await drawer.locator('.ow-kv').filter({ hasText: '流量' }).locator('small').count(), 0, 'the traffic row shows traffic only');
				await page.keyboard.press('Escape');
				await drawer.waitFor({ state: 'hidden' });
			}
			await page.screenshot({ path: path.join(output, name + '-' + width + '.png'), fullPage: true });
			assert.equal(await overflows(page), false, 'horizontal overflow in ' + name);
		}
		// Clearing the connections asks, in red, and says what goes.
		await tab(page, '连接');
		await choose(page, page.getByRole('button', { name: '连接记录的操作' }), '清空连接记录…');
		const clearing = page.getByRole('dialog', { name: '清空连接记录？' });
		await clearing.getByText('清空活动里的 4 条连接记录，无法找回。', { exact: true }).waitFor();
		await clearing.getByRole('button', { name: '清空', exact: true }).click();
		await page.getByText('暂无连接记录', { exact: true }).waitFor();
		await page.getByRole('navigation', { name: '活动' }).getByRole('link', { name: '日志', exact: true }).focus();
		await page.keyboard.press('Enter');
		await page.getByText('local_core_unavailable', { exact: true }).waitFor();
		await page.goBack();
		await page.getByText('暂无连接记录', { exact: true }).waitFor();
		await page.reload();
		await page.getByRole('heading', { name: '活动', exact: true }).waitFor();
		assert.equal(await page.title(), 'OpenWeir · LuCI');
		assert.equal(await page.locator('vite-error-overlay, nextjs-portal, #webpack-dev-server-client-overlay').count(), 0);
		await checkOverviewPolling(page, base, width);
		await checkKernelPreparation(browser, base, viewport);
		await checkNotices(browser, base, viewport);
		assert.deepEqual(errors, []);
		console.log(
			width + '×' + height + ' six pages and an account, the setup, inline sign-in, 检查, fail-open preference and four status transitions, 10 minutes of stable home polling, dialogs, URL/TCP probes, kernel install, notices that outlive their page and isolated clear passed',
		);
		await page.close();
	}
	await checkMiddleWidth(browser, base);
	console.log('800×900 the rail beside every page, stacked subscription groups, rule columns and 新建方案 beside the plan list passed');
	await checkNarrowPhone(browser, base);
	console.log('390 and 320 six pills, the page\'s own in view, whole subscription names and a row\'s nodes passed');
	await checkBootstrapWidth(browser, base);
	console.log('1440×800 and 1280×720 in 940 px: the panel beside the map, nothing scrolls, no window scrollbar, and the home page still until the next one shows passed');
	await checkWide(browser, base);
	console.log('2560×1440 the map filling the screen under the panel, subscriptions in one middle column, plans beside the plan, device cards, connection columns that sort, details beside the table and settings in one middle column passed');
	await checkTheme(browser, base);
	console.log('the LuCI theme\'s flag, its colour and the system each set light or dark, in the web apps\' blues, passed');
	await checkProviderLogo(browser, base);
	console.log('1280×900 the provider\'s own logo on 首页 and 订阅, its initial without one, passed');
	await checkDarkOverview(browser, base);
	console.log('1280×900 dark home: the red 断开, the frosted panel and legible map card text passed');
	await checkEnglish(browser, base);
	console.log('1280 and 390 in English: every page without Chinese of its own, and zh_Hans in Chinese, passed');
	await checkMapMoves(browser, base);
	console.log('1280×900 the map follows a drag on it, names a place under the pointer and goes back to the place passed');
	await checkRedesign(browser, base);
	console.log('1280×900 rail, pending count, device ways and records, rule from a connection, hit test on the rule\'s line, new rules before MATCH, rule details, test progress, paused logs, repair, custom groups on 规则, providers already added and setup connect passed');
	await checkSteadiness(browser, base);
	console.log('1280×900 the map drawn once, whole regions without sort or group menus, menus that go with their rows, quick changes kept, refused choices put back, filters kept and the DNS order passed');
	await checkInPlace(browser, base);
	console.log('390 and 1280 scroll and focus kept through redraws, node picks and device traffic in place, VPN 与隐私 opened at its top with a switch that saves, current revisions, dialog errors, ages, menus and steps by keyboard passed');
	await checkRegions(browser, base);
	await checkAccounts(browser, base);
	await checkSubscriptions(browser, base);
	await checkActivity(browser, base);
	await checkPlans(browser, base);
	await checkNetworks(browser, base);
	await checkNetworkStates(browser, base);
	await checkWARP(browser, base);
	console.log('390 and 1280 WARP last in the manual groups and in global mode, greyed with the reason where it connects through, chosen, kept while off, its dialog with who uses it, a check and a failed registration, and the rules that go to it passed');
	await checkCombine(browser, base);
	await checkUnreadableList(browser, base);
	await checkReadOnly(browser, base);
	await checkBackup(browser, base);
	await checkPluginUpdate(browser, base);
	await checkHomeWithoutSubscription(browser, base);
	console.log('1280 regions of one node as their node and flags, provider accounts on 订阅 with email codes and two-factor, subscriptions used by a tap with their nodes, menus, pages, the add page, node settings with 还原 and undo, pasted nodes, overrides, closing and sorting connections, plans with live groups, networks and exits on 设置 with boxless inputs, the networks\' live states and Tailscale sign-in, several subscriptions together, sorting nodes by latency, 活动 and 设置 without the subscription list, a session without admin rights, backups and diagnostics, a plugin update while the manager restarts, the home with no subscription and with none chosen passed');
	await checkRealStates(browser, base);
	console.log('Bootstrap and Argon at 720, 768, 900 and 1080 and a phone, in eight router states: the home fits without scrolling, and no page shows null, undefined or NaN passed');
} finally {
	await browser.close();
	await new Promise((resolve) => server.close(resolve));
}
