import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url)),
	root = path.resolve(here, '../../..');
const assets = path.resolve(process.env.OPENWEIR_UI_ASSETS || path.join(root, 'files/www/luci-static/resources/openweir'));
await fs.access(path.join(assets, 'app.js'));
const { chromium } = await import(process.env.OPENWEIR_PLAYWRIGHT || 'playwright');
const output = process.env.OPENWEIR_UI_OUTPUT || path.join(root, 'build/ui-check');
await fs.mkdir(output, { recursive: true });
// The host page stands in for LuCI's Bootstrap theme: its 48 px header and its footer, and the theme's flag on the
// root element, which follows the system unless ?light or ?dark fix it. ?plain leaves the flag out
// and paints the page dark, as a theme without the flag would.
const host =
	'<style>body{margin:0;background:#fff}html[data-darkmode=true] body,html.plain body{background:#1e1e1e}header{height:48px;background:#2f3a44}footer{padding:16px;font-size:12px;color:#888}dialog{margin:0;top:0;left:0}</style>' +
	'<script>const q=new URLSearchParams(location.search),m=matchMedia("(prefers-color-scheme: dark)");if(q.has("lang"))document.documentElement.lang=q.get("lang");if(q.has("narrow"))document.head.append(Object.assign(document.createElement("style"),{textContent:"body{overflow-y:scroll}#app{max-width:940px;margin:0 auto}"}));if(q.has("plain"))document.documentElement.className="plain";else{const set=()=>document.documentElement.setAttribute("data-darkmode",q.has("light")?"false":q.has("dark")?"true":String(m.matches));set();m.addEventListener("change",set)}</script><header></header>';
const html =
	'<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>OpenWeir · LuCI</title><link rel="stylesheet" href="/style.css">' + host + '<div id="app"></div><footer>Powered by LuCI</footer><script type="module">import {mount} from "/app.js";import {fixture} from "/fixture.js";const qs=new URLSearchParams(location.search);const f=fixture(qs.has("empty"),qs.has("bootstrap"));window.model=f;mount(document.querySelector("#app"),async(m,r)=>{if(window.slow)await new Promise((z)=>setTimeout(z,window.slow));return structuredClone(await f.rpc(m,r))});</script>';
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
		const file = url === '/fixture.js' ? path.join(here, 'fixture.js') : path.resolve(assets, '.' + url);
		if (url !== '/fixture.js' && !file.startsWith(assets + path.sep)) throw Error('path');
		const data = await fs.readFile(file);
		res.setHeader(
			'Content-Type',
			url.endsWith('css') ? 'text/css' : url.endsWith('svg') ? 'image/svg+xml' : 'text/javascript',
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
// The fixture's provider site publishes a logo; every page is served it, and nothing leaves the machine.
const providerLogo = 'https://platform.invalid/api/v1/app/logos/site/logo';
const openPage = browser.newPage.bind(browser);
browser.newPage = async (options) => {
	const page = await openPage(options);
	await page.route('https://platform.invalid/**', (route) =>
		route.request().url() === providerLogo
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
// A row's ⋯ and an item of the menu it opens.
async function choose(page, trigger, item) {
	await trigger.click();
	const menu = page.getByRole('menu');
	await menu.getByRole('menuitem', { name: item, exact: true }).or(menu.getByRole('menuitemradio', { name: item, exact: true })).click();
}
const sourceRow = (page, name) => page.locator('.ow-source-row').filter({ has: page.locator('.ow-source-title > strong', { hasText: new RegExp('^' + name + '$') }) });
const rowMore = (row) => row.getByRole('button', { name: /的操作$/ });
const rowAction = (row) => row.locator('.ow-actions > button').first();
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
async function checkAccountSelection(page, base, { existing = false, count = 1, retry = false } = {}) {
	const query = new URLSearchParams({ scenario: 'login-' + [existing, count, retry].join('-') });
	if (!existing) query.set('empty', '');
	await page.goto(base + '/?' + query + '#subscriptions');
	await page.keyboard.press('Escape');
	await choose(page, page.locator('.ow-page-head').getByRole('button', { name: '添加', exact: true }), '登录服务商…');
	const login = page.getByRole('dialog', { name: '登录服务商' });
	// The built-in providers come first, as cards: picked, 下一步 checks the provider and signs in.
	await login.getByRole('radio', { name: /^示例服务商，/ }).click();
	await login.getByRole('button', { name: '下一步', exact: true }).click();
	await login.getByText('第 2 步，共 3 步 · 登录').waitFor();
	await login.getByLabel('邮箱').fill('qa@example.invalid');
	await login.getByLabel('密码', { exact: true }).fill('fixture');
	await page.evaluate(({ count, retry }) => {
		window.model.controls.loginPlans = count;
		window.model.controls.failRefresh = retry;
	}, { count, retry });
	await login.getByRole('button', { name: '登录', exact: true }).click();
	await login.getByText('第 3 步，共 3 步 · 选择套餐').waitFor();
	const sourceWrites = () => page.evaluate(() => window.model.trace.filter((m) => m === 'source').length);
	// The plans not on the router yet are ticked; one press imports them all.
	assert.equal(await login.getByRole('checkbox', { checked: true }).count(), count);
	const go = login.getByRole('button', { name: '导入 ' + count + ' 个套餐', exact: true });
	await go.click();
	if (retry) {
		await login.getByText(/更新失败/).waitFor();
		// A different browser chooses a source while this import awaits a retry.
		await page.evaluate(() => { window.model.saved.source = 'newer-source'; });
		await go.click();
	}
	await login.waitFor({ state: 'detached' });
	await page.locator('.ow-toast').filter({ hasText: '已导入 ' + count + ' 个套餐' }).waitFor();
	// Imported plans are not made current: with none chosen, the router takes the first.
	assert.equal(await page.evaluate(() => window.model.saved.source), retry ? 'newer-source' : existing ? 'p0' : 'account-plan-1');
	assert.equal(await sourceWrites(), 0);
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
		// Without a kernel and without a download, the page asks the router at most every 30 seconds.
		await page.evaluate(() => {
			const kernel = window.model.kernel;
			kernel.selected = '';
			delete kernel.staged;
			delete kernel.bootstrap;
		});
		await go(page, '首页');
		await go(page, '设置');
		const kernelReads = () => page.evaluate(() => window.model.trace.filter((op) => op === 'kernel_read').length);
		const before = await kernelReads();
		await page.clock.runFor(12000);
		assert.ok(await kernelReads() <= before + 1, 'an idle router without a kernel is asked every 30 seconds');
		// Without a kernel, the storage chosen is where the download goes.
		const installs = await page.evaluate(() => window.model.installs.length);
		await page.getByRole('group', { name: '内核存储位置' }).getByRole('button', { name: '内存' }).click();
		await page.getByText(/下载内核时生效$/).waitFor();
		assert.equal(await page.evaluate(() => window.model.installs.length), installs, 'choosing storage without a kernel installs nothing');
		await kernelRow(page).getByRole('button', { name: '下载内核' }).click();
		await page.waitForFunction((n) => window.model.installs.length > n, installs);
		assert.equal(await page.evaluate(() => window.model.installs.at(-1).mode), 'tmp', 'the download goes where the storage row says');
	} finally { await page.close(); }
}
// Outcomes stay where they can be seen: a dialog shows a failure in its warning bar with 重试 and
// clears it on the next attempt, a toast outlives the page's next re-render, and a row's failure that
// ends after the page changed reaches the alert above the page.
async function checkNotices(browser, base, viewport) {
	const page = await browser.newPage({ viewport });
	const errors = [];
	page.on('pageerror', (e) => errors.push(e.message));
	try {
		await page.goto(base + '/?scenario=notice-dialog#subscriptions');
		// A list that cannot be read leaves the address to type, with a way to read it again.
		await page.evaluate(() => { window.model.controls.providersFail = true; });
		await choose(page, page.locator('.ow-page-head').getByRole('button', { name: '添加', exact: true }), '登录服务商…');
		const login = page.getByRole('dialog', { name: '登录服务商' });
		const status = login.locator('.ow-modal-status');
		await login.getByText('服务商列表暂时获取不到，可以重试，或直接填写服务商地址').waitFor();
		await page.evaluate(() => { window.model.controls.providersFail = false; });
		await login.getByRole('button', { name: '重试' }).click();
		await login.getByRole('radio', { name: /^示例服务商，/ }).waitFor();
		await login.getByRole('button', { name: '手动输入服务商地址' }).click();
		await login.getByLabel('服务商地址').fill('https://platform.example');
		await page.evaluate(() => { window.model.controls.fail = { subscription_write: 'context deadline exceeded' }; });
		await login.getByRole('button', { name: '下一步', exact: true }).click();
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
		await login.getByLabel('邮箱').waitFor();
		assert.ok(await status.isHidden(), 'the next attempt clears the dialog status');
		await login.getByLabel('邮箱').fill('qa@example.invalid');
		await login.getByLabel('密码', { exact: true }).fill('fixture');
		await login.getByRole('button', { name: '登录', exact: true }).click();
		await login.getByText('第 3 步，共 3 步 · 选择套餐').waitFor();
		await page.evaluate(() => { window.model.controls.failRefresh = true; });
		await login.getByRole('button', { name: '导入 1 个套餐', exact: true }).click();
		await login.getByText(/更新失败/).waitFor();
		await page.waitForFunction(() => !document.querySelector('dialog[open] button[aria-busy]'));
		assert.ok(await status.isHidden(), 'the import failure shows once, under the plans');
		// 返回 goes back a step in the same dialog.
		await login.getByRole('button', { name: '返回' }).click();
		await login.getByText('第 2 步，共 3 步 · 登录').waitFor();
		await page.keyboard.press('Escape');
		await login.waitFor({ state: 'detached' });

		await page.goto(base + '/?scenario=notice-settings#settings');
		await page.getByRole('button', { name: '恢复默认…', exact: true }).click();
		const restore = page.getByRole('dialog', { name: '恢复默认设置？' });
		await placed(restore, viewport, 400);
		// A question has no ×: 取消 or Esc answer it.
		assert.equal(await restore.getByRole('button', { name: '关闭' }).count(), 0);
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
		assert.ok(await page.locator('.ow-alert').isHidden(), 'no alert above the page');

		await page.goto(base + '/?scenario=notice-row#subscriptions');
		await page.evaluate(() => { window.model.controls.holdRefresh = true; });
		await rowAction(sourceRow(page, '外部订阅')).click();
		await page.waitForFunction(() => !!window.model.controls.release);
		await go(page, '设置');
		await page.getByRole('heading', { name: '故障与恢复', exact: true }).waitFor();
		await page.evaluate(() => { window.model.controls.release('subscription_empty'); });
		await page.locator('.ow-alert').filter({ hasText: '订阅内容为空' }).waitFor();
		assert.deepEqual(errors, []);
	} finally { await page.close(); }
}
const overflows = (page) => page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
// The narrowest phone, 320 px: all six pills in view, and subscription names whole beside their state.
async function checkNarrowPhone(browser, base) {
	const width = 320,
		page = await browser.newPage({ viewport: { width, height: 700 }, colorScheme: 'light' });
	const errors = [];
	page.on('pageerror', (e) => errors.push(e.message));
	try {
		await page.goto(base + '/#subscriptions');
		await page.locator('.ow-source-row').first().waitFor();
		const pills = await rail(page).getByRole('link').evaluateAll((links) => links.map((a) => a.getBoundingClientRect().right));
		assert.ok(pills.length === 6 && pills.every((right) => right <= 320), 'all six pills in view');
		assert.ok(await page.locator('.ow-source-title > strong').evaluateAll((names) => names.every((el) => el.scrollWidth <= el.clientWidth + 1)), 'subscription names are whole');
		assert.equal(await overflows(page), false, 'horizontal overflow at 320 px');
		await page.screenshot({ path: path.join(output, '订阅-' + width + '.png'), fullPage: true });
		assert.deepEqual(errors, []);
	} finally { await page.close(); }
}
// Between a phone and a wide page, at 800 px: the rail and the pages fit, subscriptions are rows
// under their kinds, and the rule columns stack.
async function checkMiddleWidth(browser, base) {
	const width = 800,
		page = await browser.newPage({ viewport: { width, height: 900 }, colorScheme: 'light' });
	const errors = [];
	page.on('pageerror', (e) => errors.push(e.message));
	try {
		await page.goto(base + '/');
		await stateTitle(page, '全屋已保护').waitFor();
		assert.ok(await rail(page).evaluate((el) => el.getBoundingClientRect().width === 76), 'the rail keeps its width');
		assert.equal(await overflows(page), false, 'horizontal overflow on 首页');
		assert.ok(await page.locator('.ow-check-item').evaluateAll((els) => els.every((el) => el.scrollWidth <= el.clientWidth + 1)), 'connectivity values fit their cells');
		await page.screenshot({ path: path.join(output, '首页-' + width + '.png') });
		await go(page, '订阅');
		const groups = await page.locator('.ow-source-group').evaluateAll((els) => els.map((el) => el.getBoundingClientRect().toJSON()));
		assert.ok(groups.every((box, i) => !i || groups[i - 1].bottom <= box.top), 'the kinds of subscriptions stack');
		assert.equal(await overflows(page), false, 'horizontal overflow in 订阅');
		await page.screenshot({ path: path.join(output, '订阅-' + width + '.png'), fullPage: true });
		await go(page, '规则');
		const [sets, custom] = await page.locator('.ow-rules > .ow-set-group').evaluateAll((els) => els.map((el) => el.getBoundingClientRect().toJSON()));
		assert.ok(sets.bottom <= custom.top && Math.abs(sets.width - custom.width) < 1, 'rule columns stack across the page');
		assert.equal(await overflows(page), false, 'horizontal overflow in 规则');
		await page.screenshot({ path: path.join(output, '规则-' + width + '.png'), fullPage: true });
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
// In the 940 px LuCI's Bootstrap theme leaves the plugin, the home page keeps its panel beside the map
// and fits the window, which loses the scrollbar the theme keeps; leaving it, its content holds still
// until the next page takes its place.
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
					pane = document.querySelector('.ow-page');
				return {
					width: document.querySelector('.ow').getBoundingClientRect().width,
					beside: panel.right <= map.left && panel.top < map.bottom,
					inside: pane.scrollHeight - pane.clientHeight,
					window: document.documentElement.scrollHeight - innerHeight,
					scrollbar: getComputedStyle(document.body).overflowY,
				};
			});
			const size = viewport.width + '×' + viewport.height;
			assert.ok(home.width === 940 && home.beside && home.inside <= 0 && home.window <= 0 && home.scrollbar === 'auto', size + ' home in 940 px: ' + JSON.stringify(home));
			await page.screenshot({ path: path.join(output, '首页-940-' + viewport.height + '.png') });
			// The state and its line keep clear of the session's traffic, in either language.
			for (const lang of ['zh-CN', 'en']) {
				await page.goto(base + '/?narrow&lang=' + lang);
				await page.locator('.ow-map-stats').waitFor();
				const clear = await page.evaluate(() => {
					const line = document.querySelector('.ow-map-line'), stats = document.querySelector('.ow-map-stats').getBoundingClientRect();
					return line.getBoundingClientRect().left + line.scrollWidth <= stats.left;
				});
				assert.ok(clear, size + ' ' + lang + ' the state line keeps clear of the session traffic');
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
			for (const name of ['规则', '设备', '活动', '设置', '首页']) {
				await go(page, name);
				assert.ok(await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight), size + ' the window does not scroll on ' + name);
			}
			assert.deepEqual(errors, []);
		} finally { await page.close(); }
	}
}
// The map follows a drag that starts on it, not one on the panels over it, and a few seconds later
// goes back to the place; a place names itself under the pointer, with its nodes.
async function checkMapMoves(browser, base) {
	const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, colorScheme: 'dark' });
	const errors = [];
	page.on('pageerror', (e) => errors.push(e.message));
	try {
		await page.goto(base);
		await stateTitle(page, '全屋已保护').waitFor();
		const land = () => page.locator('.ow-map-svg > g').first().getAttribute('transform');
		const home = await land();
		const panel = await page.locator('.ow-map-panel').boundingBox();
		await page.mouse.move(panel.x + 12, panel.y + 12);
		await page.mouse.down();
		await page.mouse.move(panel.x + 160, panel.y + 12, { steps: 5 });
		await page.mouse.up();
		assert.equal(await land(), home, 'a drag on the frosted panel leaves the map');
		const map = await page.locator('.ow-map').boundingBox();
		const x = map.x + map.width * 0.15, y = map.y + map.height * 0.5;
		await page.mouse.move(x, y);
		await page.mouse.down();
		await page.mouse.move(x + 120, y + 40, { steps: 8 });
		await page.mouse.up();
		assert.notEqual(await land(), home, 'the map follows a drag');
		const japan = page.locator('.ow-map-hit[data-label="日本 · 1 个节点"]');
		const dot = await japan.boundingBox();
		await page.mouse.move(dot.x + dot.width / 2, dot.y + dot.height / 2);
		await page.locator('.ow-map-tip').getByText('日本 · 1 个节点', { exact: true }).waitFor();
		assert.equal(await page.locator('.ow-map-hit[data-label="香港 · 1 个节点 · 当前出口"]').count(), 1, 'the marked place names itself as the way out');
		await page.mouse.move(map.x + 4, map.y + map.height - 4);
		await page.locator('.ow-map-tip').waitFor({ state: 'hidden' });
		await page.waitForFunction((at) => document.querySelector('.ow-map-svg > g').getAttribute('transform') === at, home, { timeout: 8000 });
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
			for (const route of ['overview', 'subscriptions', 'rules', 'devices', 'connections', 'logs', 'settings']) {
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
				await page.screenshot({ path: path.join(output, 'en-' + route + '-' + viewport.width + '.png'), fullPage: viewport.width < 650 });
			}
			assert.deepEqual(await rail(page).getByRole('link').allInnerTexts().then((all) => all.map((x) => x.replace(/\d+$/, '').trim())), ['Home', 'Subscriptions', 'Rules', 'Devices', 'Activity', 'Settings']);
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
// A wide screen adds columns rather than stretching a row: the home page's summaries take a row with
// updates among them, subscriptions sit side by side, rule sets are tiles beside a 560 column of custom
// rules, devices are cards, and a connection's details sit beside the table instead of over it.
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
		const summaries = await boxes('.ow-summary > *');
		assert.equal(summaries.length, 4);
		assert.ok(summaries.every((box) => Math.abs(box.top - summaries[0].top) < 1 && box.width >= 280), 'the summaries share one row');
		await page.locator('.ow-summary-card').filter({ hasText: '更新' }).getByText('内核 v0.1.3').waitFor();
		const [map] = await boxes('.ow-map-card');
		assert.ok(summaries[0].bottom <= viewport.height && map.height > 900, 'the home page fills one screen');
		await page.screenshot({ path: path.join(output, '首页-2560.png') });
		await go(page, '订阅');
		const kinds = await boxes('.ow-source-group');
		assert.ok(kinds.length === 3 && kinds.every((box) => Math.abs(box.top - kinds[0].top) < 1 && box.width >= 560), 'the kinds of subscriptions sit side by side');
		await page.screenshot({ path: path.join(output, '订阅-2560.png') });
		await go(page, '规则');
		const [, custom] = await boxes('.ow-rules > .ow-set-group');
		assert.equal(Math.round(custom.width), 560, 'custom rules keep a 560 column');
		const tiles = await boxes('.ow-set-row');
		assert.ok(tiles.length === 4 && tiles.every((box) => box.width >= 320) && Math.abs(tiles[1].top - tiles[0].top) < 1, 'rule sets lay out as tiles');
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
		assert.deepEqual(head, ['时间', '设备', '目标', '策略组', '出口', '命中规则', '流量', '时长', '结果']);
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
		assert.ok(Math.abs(settingGroups[1].top - settingGroups[0].top) < 1 && settingGroups.every((box) => box.width >= 520), 'settings groups sit side by side');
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
		assert.equal(await page.locator('.ow-summary-card').first().evaluate((el) => getComputedStyle(el).backgroundColor), 'rgba(255, 255, 255, 0.04)');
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
// A provider's own logo heads its plans: on 首页 as tall as the two lines beside it, on 订阅 in its
// account's head. Its initial stands in while its site has none.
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
		await page.locator('.ow-source-group-head .ow-provider-logo img').waitFor();
		assert.equal(await page.locator('.ow-source-group-head .ow-provider-logo img').getAttribute('src'), logo);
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
		for (const [name, file] of [['订阅', 'subscriptions'], ['规则', 'rules'], ['设备', 'devices'], ['活动', 'activity'], ['设置', 'settings']]) {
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
	assert.ok(await page.locator('.ow-alert').isHidden(), 'no banner above the home page');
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
// test, the speed test's progress, a paused follow, the takeover's repair, local groups with their
// in-place deletion, the providers already added, and the setup's connect.
// What holds still and what follows: the map drawn once, the node cap by region, menus that go with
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
		for (const name of ['首页', '订阅', '规则', '设备', '活动', '设置']) {
			await go(page, name);
			assert.doesNotMatch(await page.locator('.ow-main').innerText(), /\b(false|null|undefined|NaN)\b/, 'literal value on ' + name);
			const fit = await page.evaluate(() => ({
				page: document.documentElement.scrollHeight,
				frame: document.querySelector('.ow-frame').getBoundingClientRect().bottom,
				footer: document.querySelector('footer').getBoundingClientRect().top,
			}));
			assert.ok(fit.page <= viewport.height && Math.abs(fit.frame - fit.footer) <= 1, name + ' fills the space between header and footer: ' + JSON.stringify(fit));
		}
		// Past the cap a region shows its first nodes and the chosen one, with 显示更多 under it; no open
		// region is left empty.
		await page.evaluate(() => {
			const m = window.model;
			m.controls.addNodes(14);
			m.choices['group:watch'] = { state: 'applied', saved: 'node:' + '113'.padStart(32, '0'), applied: 'node:' + '113'.padStart(32, '0') };
		});
		await go(page, '首页');
		await panel.getByRole('button', { name: /^香港 15/ }).waitFor();
		assert.equal(await panel.getByRole('button', { name: /^香港 15/ }).getAttribute('aria-pressed'), 'true', 'the chosen node shows past the cap');
		const more = panel.getByRole('button', { name: /^显示更多节点（\d+）$/ });
		assert.equal(await more.count(), 1);
		const layout = await panel.locator('.ow-group.is-open').first().evaluate((g) => [...g.children].map((el) =>
			el.classList.contains('ow-region-row') ? 'region:' + el.getAttribute('aria-expanded') : el.classList.contains('ow-node-more') ? 'more' : el.classList.contains('ow-node-row') ? 'node' : 'other'));
		layout.forEach((item, i) => {
			if (item === 'region:true') assert.equal(layout[i + 1], 'node', 'an open region shows nodes');
		});
		const at = layout.indexOf('more');
		assert.ok(at > 0 && layout[at - 1] === 'node' && layout.slice(0, at).filter((x) => x.startsWith('region')).length === 1, '显示更多 sits under the region it shortens');
		await more.click();
		await panel.getByRole('button', { name: /^香港 10/ }).waitFor();
		// A local group's menu goes when the panel redraws under it.
		await page.evaluate(() => {
			const m = window.model;
			m.saved.policy = { ...m.saved.policy, groups: [{ id: 'local:t', name: '测试组', members: [{ source: m.saved.source, node: 'node:' + '1'.padStart(32, '0') }] }] };
			m.saved.revision++;
		});
		await panel.getByRole('button', { name: '测试组 的操作' }).click();
		await page.getByRole('menu').waitFor();
		await panel.getByRole('searchbox', { name: '搜索节点或策略组' }).fill('测试');
		await page.getByRole('menu').waitFor({ state: 'detached' });
		await panel.getByRole('searchbox', { name: '搜索节点或策略组' }).fill('');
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
		await go(page, '订阅');
		const plan = sourceRow(page, '标准套餐');
		await plan.getByText('已到期', { exact: true }).waitFor();
		await plan.getByText(/套餐已于 .+ 到期，续费后点「更新」恢复/).waitFor();
		assert.notEqual(await rowAction(plan).textContent(), '重试');
		await go(page, '首页');
		await page.locator('.ow-summary-card').getByText('套餐已到期', { exact: true }).waitFor();
		// The node search redraws once the typing pauses, not at every key.
		await page.evaluate(() => {
			window.__redraws = 0;
			new MutationObserver(() => window.__redraws++).observe(document.querySelector('.ow-group-list'), { childList: true });
		});
		await panel.getByRole('searchbox', { name: '搜索节点或策略组' }).pressSequentially('香港 0', { delay: 30 });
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
async function checkInPlace(browser, base) {
	const errors = [];
	// On a phone a redraw keeps the scroll position.
	const phone = await browser.newPage({ viewport: { width: 390, height: 844 }, colorScheme: 'light' });
	phone.on('pageerror', (e) => errors.push(e.message));
	try {
		await phone.goto(base + '/#settings');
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
		// The connectivity check says how long ago it ran.
		const checks = page.locator('.ow-checks-card');
		await checks.getByRole('button', { name: '检测' }).click();
		await checks.getByText('连通性 · 刚刚', { exact: true }).waitFor();
		await page.clock.runFor(3 * 60000);
		await checks.getByText(/^连通性 · [3-9] 分钟前$/).waitFor();
		// Keyboard: 测速 hands the focus to 取消; Tab out of a menu goes on from its button.
		await page.evaluate(() => { window.model.controls.holdProbe = true; });
		await panel.getByRole('button', { name: '测速', exact: true }).focus();
		await page.keyboard.press('Enter');
		await panel.getByRole('button', { name: '取消', exact: true }).waitFor();
		assert.equal(await page.evaluate(() => document.activeElement.textContent), '取消', '测速 hands the focus to 取消');
		await page.keyboard.press('Enter');
		await panel.getByRole('button', { name: '测速', exact: true }).waitFor();
		await panel.getByRole('button', { name: '节点排序' }).focus();
		await page.keyboard.press('Enter');
		await page.getByRole('menu').waitFor();
		await page.keyboard.press('Tab');
		await page.getByRole('menu').waitFor({ state: 'detached' });
		assert.equal(await page.evaluate(() => document.activeElement.getAttribute('aria-label')), '新建本地策略组', 'Tab leaves a menu for what follows its button');
		// An error in the background stays off an open dialog.
		await page.keyboard.press('Enter');
		const fresh = page.getByRole('dialog', { name: '新建本地策略组' });
		await fresh.waitFor();
		await page.evaluate(() => { window.model.controls.fail = { traffic: 'core credential unavailable' }; });
		await page.clock.runFor(6000);
		await page.locator('.ow-alert').filter({ hasText: '内核控制凭据不可用' }).waitFor({ state: 'attached' });
		assert.ok(await fresh.locator('.ow-modal-status').isHidden(), 'a poll\'s error does not reach an unrelated dialog');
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
		await page.evaluate(() => { window.model.saved.revision += 1; });
		await page.getByRole('button', { name: '添加规则' }).click();
		const adding = page.getByRole('dialog', { name: '添加规则' });
		await adding.getByLabel('匹配内容').fill('example.org');
		await adding.getByRole('button', { name: '添加', exact: true }).click();
		await adding.waitFor({ state: 'detached' });
		await page.waitForFunction(() => window.model.saved.policy.rules.some((r) => [r.match?.domain_suffix].flat().includes('example.org')));
		assert.deepEqual(errors, []);
	} finally { await page.close(); }
	// A question says what it will do; a flow's next step takes the focus; provider cards answer the
	// arrow keys.
	const setup = await browser.newPage({ viewport, colorScheme: 'light' });
	setup.on('pageerror', (e) => errors.push(e.message));
	try {
		await setup.goto(base + '/#rules');
		await setup.locator('.ow-rule-row').first().waitFor();
		await choose(setup, setup.locator('.ow-rule-row').first().getByRole('button', { name: /的操作$/ }), '删除…');
		const asked = setup.locator('dialog[open]');
		const described = await asked.getAttribute('aria-describedby');
		assert.ok(described && /无法找回/.test(await setup.locator('#' + described).textContent()), 'a question is described by what it does');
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
		// The rail: six pages, each an icon over its name, 设置 at the foot.
		assert.deepEqual(await rail(page).getByRole('link').allTextContents(), ['首页', '订阅1', '规则', '设备', '活动', '设置']);
		const [top, foot] = await Promise.all(['首页', '设置'].map((name) => rail(page).getByRole('link', { name, exact: true }).boundingBox()));
		assert.ok(foot.y > viewport.height - 120 && Math.abs(top.x - foot.x) < 1, '设置 sits at the foot of the rail');
		// 订阅 counts the subscriptions whose update waits for a confirmation.
		assert.equal(await rail(page).locator('a[href="#subscriptions"] .ow-count').textContent(), '1');
		assert.equal(await rail(page).getByRole('link', { name: '订阅', exact: true }).count(), 1, 'the count leaves the link\'s name');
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
		// A connection's details add a rule for its target, first among the custom rules; 代理 asks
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
		await drawer.getByText(/已加在自定义规则第 1 条/).waitFor();
		const added = await page.evaluate(() => window.model.saved.policy.rules[0]);
		assert.deepEqual([added.match, added.target, (await page.evaluate(() => window.model.saved.policy.rules.length))],
			[{ domain: ['www.baidu.com'], source_ip_cidr: ['192.168.1.31/32'] }, '@reject', 4]);
		await page.keyboard.press('Escape');
		await drawer.waitFor({ state: 'hidden' });
		// The hit test shows the checks in order, the rule that matched and where it leads.
		await go(page, '规则');
		const test = page.getByRole('searchbox', { name: '命中测试' });
		await test.fill('www.baidu.com');
		await test.press('Enter');
		const chain = page.locator('.ow-hit-chain');
		await chain.getByText('自定义规则 4 条 · 未命中', { exact: true }).waitFor();
		await chain.getByText('大陆域名 · 命中', { exact: true }).waitFor();
		assert.equal(await chain.locator('strong').textContent(), '直连');
		await test.fill('stream.example');
		await page.getByRole('button', { name: '测试', exact: true }).click();
		await chain.getByText('Streaming · 命中', { exact: true }).waitFor();
		assert.equal(await chain.locator('strong').textContent(), '流媒体');
		await page.screenshot({ path: path.join(output, 'hit-test-1280.png') });
		// Adding a rule: what it matches is checked as it is typed, the preview shows the rules it
		// writes, and the new rule goes first.
		await page.locator('.ow-page-head').getByRole('button', { name: '添加规则' }).click();
		const adding = page.getByRole('dialog', { name: '添加规则' });
		await placed(adding, viewport, 480);
		await adding.getByLabel('匹配内容').fill('a b.com');
		await adding.getByText('「a b.com」不是有效的域名；多个值用逗号分开').waitFor();
		assert.ok(await adding.getByRole('button', { name: '添加', exact: true }).isDisabled());
		// A comma for a dot makes a bare top-level domain, which would match every site under it.
		await adding.getByLabel('匹配内容').fill('openai,com');
		await adding.getByText(/^「openai」不是完整的域名/).waitFor();
		assert.ok(await adding.getByRole('button', { name: '添加', exact: true }).isDisabled());
		await adding.getByLabel('匹配内容').fill('openai.com, chatgpt.com');
		await adding.getByRole('combobox', { name: '去向' }).selectOption({ label: '流媒体' });
		await adding.locator('.ow-preview').getByText('DOMAIN-SUFFIX openai.com → 流媒体\nDOMAIN-SUFFIX chatgpt.com → 流媒体').waitFor();
		await adding.getByRole('button', { name: '添加', exact: true }).click();
		await adding.waitFor({ state: 'detached' });
		assert.deepEqual(await page.evaluate(() => window.model.saved.policy.rules[0].match), { domain_suffix: ['openai.com', 'chatgpt.com'] });
		// A custom rule's ⋯ turns it off, and deleting asks, in red, as it cannot be had back.
		const first = page.locator('.ow-custom .ow-rule-row').first();
		await choose(page, rowMore(first), '停用');
		await page.waitForFunction(() => window.model.saved.policy.rules[0].enabled === false);
		await page.locator('.ow-custom .ow-rule-row').first().getByText('已停用').waitFor();
		await choose(page, rowMore(page.locator('.ow-custom .ow-rule-row').first()), '删除…');
		const sure = page.getByRole('dialog', { name: '删除规则「openai.com、chatgpt.com」？' });
		assert.ok(await sure.getByRole('button', { name: '删除', exact: true }).evaluate((el) => el.classList.contains('ow-danger')), 'deleting is red');
		await sure.getByRole('button', { name: '删除', exact: true }).click();
		await page.waitForFunction(() => window.model.saved.policy.rules.length === 4);
		// A batch of tests counts up in the panel's head, over a bar, and can be cancelled.
		await go(page, '首页');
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
		await panel.locator('.ow-panel-notice').filter({ hasText: '测速完成' }).filter({ hasText: /最快 .+ \d+ ms/ }).waitFor();
		assert.equal(await page.locator('.ow-toast').count(), 0, 'the result stays in the panel, off the summaries');
		// Looking back down the log pauses 实时跟随; what arrives is counted until 回到最新.
		await page.evaluate(() => { for (let i = 0; i < 40; i++) window.model.controls.log({ time: Date.now() - 60000 - i, source: 'service', level: 'info', message: 'running' }); });
		await go(page, '活动');
		await tab(page, '日志');
		const followSwitch = page.getByRole('switch', { name: '实时跟随' });
		await page.waitForFunction(() => document.querySelectorAll('.ow-log').length > 30);
		await page.locator('.ow-records-scroll').evaluate((el) => { el.scrollTop = 300; el.dispatchEvent(new Event('scroll')); });
		await page.getByRole('switch', { name: '实时跟随', checked: false }).waitFor();
		await page.getByText('已暂停', { exact: true }).waitFor();
		await page.evaluate(() => { for (const t of [1, 2]) window.model.controls.log({ time: Date.now() + t, source: 'service', level: 'warn', message: 'running' }); });
		const back = page.getByRole('button', { name: '回到最新 · 2 条新记录' });
		await back.waitFor({ timeout: 10000 });
		await page.screenshot({ path: path.join(output, 'logs-paused-1280.png') });
		await back.click();
		await page.getByRole('switch', { name: '实时跟随', checked: true }).waitFor();
		assert.equal(await page.locator('.ow-records-scroll').evaluate((el) => el.scrollTop), 0);
		assert.ok(await followSwitch.isVisible());
		// 活动 reopens the tab last shown.
		await go(page, '规则');
		await go(page, '活动');
		await page.getByRole('navigation', { name: '活动' }).locator('a[aria-current="page"]').filter({ hasText: /^日志$/ }).waitFor();
		// A menu open when the page redraws goes with it.
		await go(page, '首页');
		await panel.getByRole('button', { name: '节点排序' }).click();
		await page.getByRole('menu').waitFor();
		await page.evaluate(() => window.model.controls.saveElsewhere());
		await page.getByRole('menu').waitFor({ state: 'detached', timeout: 6000 });
		// A broken takeover offers to write the rules again or restart the proxy.
		await page.evaluate(() => Object.assign(window.model.controls, { phase: 'fail_open', problem: 'network ownership lost', repair: ['rules', 'restart'] }));
		const rewrite = page.getByRole('button', { name: '重新写入' });
		await rewrite.waitFor();
		await page.getByRole('button', { name: '重启代理' }).waitFor();
		await page.screenshot({ path: path.join(output, 'repair-1280.png') });
		await rewrite.click();
		await stateTitle(page, '全屋已保护').waitFor();
		assert.deepEqual(await page.evaluate(() => window.model.controls.repairs), ['rules']);
		// A local group: the panel's + makes one in a 600px form: a name, its type, and nodes by region.
		await panel.getByRole('button', { name: '新建本地策略组' }).click();
		const fresh = page.getByRole('dialog', { name: '新建本地策略组' });
		await placed(fresh, viewport, 600);
		await fresh.getByLabel('名称').fill('LAN QA');
		await fresh.getByRole('combobox', { name: '类型' }).selectOption('fallback');
		await fresh.getByText('按列表顺序使用第一个可用的节点').waitFor();
		await fresh.locator('.ow-region-head').filter({ hasText: '香港' }).getByText(/^已选 0 \/ \d+$/).waitFor();
		await fresh.getByRole('searchbox', { name: '搜索节点或地区' }).fill('JP');
		// The search filters once the typing pauses; a region code keeps its nodes.
		await page.waitForFunction(() => {
			const rows = [...document.querySelectorAll('dialog[open] label.ow-pick')];
			return rows.length > 0 && rows.every((r) => r.textContent.includes('日本'));
		});
		await fresh.getByRole('searchbox', { name: '搜索节点或地区' }).fill('');
		await fresh.locator('.ow-region-head').filter({ hasText: '香港' }).waitFor();
		await fresh.getByRole('checkbox').first().check();
		await fresh.getByText('已选 1 个 · 按顺序转移').waitFor();
		await page.screenshot({ path: path.join(output, 'local-group-1280.png') });
		await fresh.getByRole('button', { name: '创建' }).click();
		await fresh.waitFor({ state: 'detached' });
		assert.equal(await page.evaluate(() => window.model.saved.policy.groups[0].kind), 'fallback');
		// Its row in the panel carries ⋯: 编辑… opens the same form, whose 删除 asks in its place; 取消
		// goes back to the form.
		const local = panel.locator('.ow-group').filter({ hasText: 'LAN QA' });
		await choose(page, local.getByRole('button', { name: 'LAN QA 的操作' }), '编辑…');
		const editing = page.getByRole('dialog', { name: '编辑本地策略组' });
		await editing.getByText('LAN QA · 故障转移').waitFor();
		const before = await editing.boundingBox();
		await editing.getByRole('button', { name: '删除', exact: true }).click();
		const asked = page.getByRole('dialog', { name: '删除本地策略组「LAN QA」？' });
		await asked.getByText('删除后无法找回。').waitFor();
		assert.equal(await page.locator('dialog[open]').count(), 1, 'the question takes the dialog\'s place');
		assert.equal(Math.round((await asked.boundingBox()).width), Math.round(before.width), 'the question keeps the dialog\'s width');
		await asked.getByRole('button', { name: '取消' }).click();
		await editing.getByRole('button', { name: '保存' }).waitFor();
		await editing.getByRole('button', { name: '删除', exact: true }).click();
		await asked.getByRole('button', { name: '删除', exact: true }).click();
		await page.waitForFunction(() => !(window.model.saved.policy.groups || []).length);
		await asked.waitFor({ state: 'detached' });
		// A provider already signed in shows 已添加 and cannot be picked again.
		await page.evaluate(() => { window.model.sources[0].origin = 'https://platform.example'; });
		await go(page, '订阅');
		await choose(page, page.locator('.ow-page-head').getByRole('button', { name: '添加', exact: true }), '登录服务商…');
		const signing = page.getByRole('dialog', { name: '登录服务商' });
		await placed(signing, viewport, 600);
		assert.ok(await signing.getByRole('radio', { name: '示例服务商（已添加）' }).isDisabled());
		assert.ok(await signing.getByRole('radio', { name: /^OpenWeir 演示，/ }).isEnabled());
		assert.ok(await signing.getByRole('button', { name: '下一步' }).isDisabled(), '下一步 waits for a provider');
		await signing.getByRole('button', { name: '关闭' }).click();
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
const base = 'http://127.0.0.1:' + server.address().port;
try {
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
		await actionShows(page, '添加订阅');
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
		// Back on the home page the subscription is named in its summary, and the card offers 快速连接.
		await page.locator('.ow-summary-card').getByText('订阅 · router-fixture').waitFor();
		await actionShows(page, '快速连接');
		assert.equal(await page.evaluate(() => window.model.trace.includes('source')), false, 'first file uses backend default');
		await checkAccountSelection(page, base);
		await checkAccountSelection(page, base, { retry: true });
		await checkAccountSelection(page, base, { count: 2 });
		await checkAccountSelection(page, base, { existing: true });
		await page.goto(base + '/#settings');
		await page.getByRole('heading', { name: '设置', exact: true }).waitFor();
		// The environment is checked as its dialog opens, row by row; 完成 closes it.
		const inspect = page.getByRole('button', { name: '检查运行环境' });
		const firewall = page.getByRole('dialog', { name: '运行环境' });
		await inspect.click();
		await firewall.getByText('上次检查 刚刚').waitFor();
		// TProxy, TUN and DNS takeover each read 可用 as a badge.
		assert.equal(await firewall.getByText('可用', { exact: true }).count(), 3);
		assert.doesNotMatch(await firewall.innerText(), /需要处理|软件包/);
		await firewall.getByRole('button', { name: '完成' }).click();
		await firewall.waitFor({ state: 'detached' });
		await page.evaluate(() => {
			window.model.controls.environment = {
				firewall_tproxy: false,
				dns_issue: 'dns_default_upstream lan',
				network_requirements: ['fw4 TProxy target', 'DNS lookup command', 'numeric policy routing and marked route lookup'],
				firewall_packages: ['kmod-nft-tproxy', 'nslookup', 'ip-tiny / ip-full'],
			};
		});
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
		await page.keyboard.press('Escape');
		assert.equal(await page.locator('dialog[open]').count(), 0);
		// Without TProxy or TUN the environment is not ready, the same test the setup uses.
		await page.evaluate(() => { window.model.controls.environment = { firewall_tproxy: false, firewall_tun: false }; });
		await go(page, '首页');
		await go(page, '设置');
		await page.locator('.ow-kv').filter({ hasText: '防火墙' }).getByText(/需要处理$/).waitFor();
		await page.evaluate(() => delete window.model.controls.environment);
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
		// A setting that fails to save says so on the line under its row, not above the page,
		// and the next attempt clears it.
		await page.evaluate(() => { window.model.controls.fail = { save_network: 'could not save network preferences' }; });
		const region = page.getByRole('group', { name: '区域绕过' });
		await region.getByRole('button', { name: '关闭', pressed: true }).waitFor();
		const bypass = region.getByRole('button', { name: '绕过大陆' });
		await bypass.click();
		await page.waitForFunction(() => document.querySelector('[role=group][aria-label="区域绕过"] [data-focus-key="region:绕过大陆"]').hasAttribute('aria-describedby'));
		const bypassLine = page.locator('#' + await bypass.getAttribute('aria-describedby'));
		await bypassLine.filter({ hasText: '无法保存网络设置' }).waitFor();
		assert.equal(await bypassLine.getAttribute('role'), 'status');
		assert.ok(await bypassLine.evaluate((el) => el.previousElementSibling.contains(document.querySelector('[role=group][aria-label="区域绕过"]'))), 'the line follows the row');
		assert.ok(await page.locator('.ow-alert').isHidden(), 'no alert above the page');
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
		await page.getByRole('switch', { name: '订阅自动更新', checked: false }).click();
		await page.getByRole('spinbutton', { name: '更新间隔（小时）' }).waitFor();
		assert.equal((await page.evaluate(() => window.model.rpc('network_preferences'))).update_hours, 8);
		await hours.fill('6');
		await hours.blur();
		await page.waitForFunction(async () => (await window.model.rpc('network_preferences')).update_hours === 6);
		// The connectivity summary checks once a press, each probe in its place.
		await go(page, '首页');
		await stateTitle(page, '全屋已保护').waitFor();
		const checks = page.locator('.ow-checks-card');
		await checks.getByRole('button', { name: '检测', exact: true }).click();
		for (const [probe, value] of [['baidu', '32 ms'], ['google', '138 ms'], ['youtube', '152 ms'], ['github', '超时']])
			await checks.locator('[data-probe="' + probe + '"] em').filter({ hasText: new RegExp('^' + value + '$') }).waitFor();
		await checks.getByText('连通性 · 刚刚').waitFor();
		// The running core supports URL probes. Exercise cancellation before completing another batch.
		const panel = page.getByRole('complementary', { name: '策略组与节点' });
		const runningBatch = panel.getByRole('button', { name: '测速', exact: true });
		await page.evaluate(() => { window.model.controls.holdProbe = true; });
		await runningBatch.click();
		await panel.getByRole('button', { name: /香港 01/ }).first().getByText('测速中').waitFor();
		await panel.getByRole('button', { name: '取消', exact: true }).click();
		await page.waitForFunction(() => window.model.trace.includes('cancel_tests'));
		await runningBatch.click();
		await panel.getByRole('button', { name: /香港 01/ }).first().getByText('87 ms').waitFor();
		assert.equal(await page.getByText('context canceled', { exact: true }).count(), 0);
		// Connected, the card's button is the red 断开; 直连 mode keeps it so.
		const power = page.locator('.ow-map-action');
		const hero = page.locator('.ow-map-card'),
			fixed = (await hero.boundingBox()).height;
		await page.screenshot({ path: path.join(output, 'home-' + width + '.png'), fullPage: true });
		await actionShows(page, '断开', { danger: true });
		const modes = page.getByRole('group', { name: '代理模式' });
		await modes.getByRole('button', { name: '直连', exact: true }).click();
		await stateTitle(page, '直连模式').waitFor();
		// Over the switch, the whole house's traffic today, whatever the mode.
		const day = page.locator('.ow-map-today');
		assert.equal(await day.locator('strong').textContent(), '今日 6.8 GB');
		assert.equal(await day.locator('small').textContent(), '↓ 6.5 GB · ↑ 307.2 MB · 在线 2 台');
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
		// Disconnected, the card names the router's own address.
		await page.locator('.ow-map-line').filter({ hasText: '本机 IP 198.51.100.23 · 全屋流量直连' }).waitFor();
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
		await power.click();
		const startLine = page.locator('.ow-map-status [role=alert]');
		await startLine.filter({ hasText: '没有可用的主订阅' }).waitFor();
		await actionShows(page, '快速连接');
		assert.equal(await power.getAttribute('aria-describedby'), await startLine.getAttribute('id'));
		assert.ok(await page.locator('.ow-alert').isHidden(), 'no alert above the page');
		await page.screenshot({ path: path.join(output, 'start-failure-' + width + '.png') });
		await page.evaluate(() => { delete window.model.controls.fail; });
		// In global mode the panel lists every node under 全局; URL tests need a running core, and
		// the test method lives in 设置.
		await modes.getByRole('button', { name: '全局', exact: true }).click();
		const all = panel.locator('.ow-group').filter({ hasText: '全局模式下所有流量走这里选的节点' });
		await all.waitFor();
		assert.equal(await panel.locator('.ow-group').count(), 1, 'groups wait while global mode is on');
		assert.equal(await panel.getByRole('button', { name: '测速', exact: true }).isDisabled(), true, 'URL tests need a running core');
		await go(page, '设置');
		await page.getByRole('group', { name: '测速方式' }).getByRole('button', { name: 'TCP' }).click();
		await page.getByText('TCP 只测握手，更快').waitFor();
		await go(page, '首页');
		// A region of nodes opens from its row; a search opens them all.
		const search = panel.getByRole('searchbox', { name: '搜索节点或策略组' });
		await search.fill('新加坡');
		await panel.getByRole('button', { name: /新加坡 01/ }).getByText('不支持').waitFor();
		await search.fill('');
		await panel.getByRole('button', { name: '测速', exact: true }).click();
		await panel.getByRole('button', { name: /香港 01/ }).getByText('12 ms').waitFor();
		await go(page, '设置');
		await page.getByRole('group', { name: '测速方式' }).getByRole('button', { name: 'URL' }).click();
		await go(page, '首页');
		assert.equal(await panel.getByText('12 ms', { exact: true }).count(), 0);
		await go(page, '设置');
		await page.getByRole('group', { name: '测速方式' }).getByRole('button', { name: 'TCP' }).click();
		await go(page, '首页');
		await panel.getByRole('button', { name: /香港 01/ }).getByText('12 ms').waitFor();
		await panel.getByRole('button', { name: /日本 02/ }).click();
		await page.waitForFunction(() => window.model.choices['@global']?.saved.endsWith('2'));
		await panel.getByRole('button', { name: /日本 02/, pressed: true }).waitFor();
		await go(page, '设置');
		await page.getByRole('group', { name: '测速方式' }).getByRole('button', { name: 'URL' }).click();
		await go(page, '首页');
		await modes.getByRole('button', { name: '智能', exact: true }).click();
		await panel.locator('.ow-group').nth(1).waitFor();
		// Searching opens the groups that hold a match.
		await search.fill('日本');
		await panel.locator('.ow-group.is-open').first().waitFor();
		await search.fill('');
		await page.screenshot({ path: path.join(output, 'panel-' + width + '.png'), fullPage: true });
		// Using another subscription asks first, saying what changes; it can be switched back, so blue.
		await go(page, '订阅');
		await choose(page, rowMore(sourceRow(page, '外部订阅')), '设为当前订阅…');
		const use = page.getByRole('dialog', { name: '改用「外部订阅」？' });
		await placed(use, viewport, 400);
		await use.getByText('正在进行的连接断开重连，约 2 秒').waitFor();
		assert.ok(await use.getByRole('button', { name: '设为当前' }).evaluate((el) => el.classList.contains('ow-primary')));
		await use.getByRole('button', { name: '设为当前' }).click();
		await page.waitForFunction(() => window.model.saved.source === 'p1');
		await page.locator('.ow-toast').filter({ hasText: '已设为当前订阅' }).waitFor();
		await choose(page, rowMore(sourceRow(page, '标准套餐')), '设为当前订阅…');
		await page.getByRole('dialog', { name: '改用「示例服务商 · 标准套餐」？' }).getByRole('button', { name: '设为当前' }).click();
		await page.waitForFunction(() => window.model.saved.source === 'p0');
		for (const name of ['订阅', '规则', '活动', '日志']) {
			if (name === '日志') await tab(page, '日志');
			else await go(page, name);
			if (name === '订阅') {
				// Subscriptions sit under their kinds: the provider's account, links, then files.
				const kinds = await page.locator('.ow-source-group').evaluateAll((groups) => groups.map((group) =>
					[group.querySelector('.ow-source-group-head > strong').textContent, [...group.querySelectorAll('.ow-source-row')].map((row) => row.dataset.kind)]));
				assert.deepEqual(kinds, [
					['示例服务商', ['platform']],
					['链接订阅', ['external', 'external', 'external']],
					['本地文件', ['file']],
				], 'subscription kinds');
				// A row has one button for the next step and ⋯ for the rest; a file imports again.
				const fileRow = sourceRow(page, '离线配置');
				assert.equal(await rowAction(fileRow).textContent(), '重新导入…');
				assert.deepEqual(await page.locator('.ow-source-row').evaluateAll((rows) => rows.map((row) => row.querySelectorAll('.ow-actions > button').length)), [2, 2, 2, 2, 2]);
				// The row in use cannot be removed: its menu says so.
				await rowMore(sourceRow(page, '标准套餐')).click();
				const inUse = page.getByRole('menu').getByRole('menuitem', { name: /^移除此套餐…/ });
				assert.equal(await inUse.getAttribute('aria-disabled'), 'true');
				await inUse.getByText('使用中').waitFor();
				await page.keyboard.press('Escape');
				// Every row's buttons are described by its subscription's name.
				const described = await page.locator('.ow-source-row').evaluateAll((rows) => rows.slice(0, 2).map((row) => {
					const button = row.querySelector('.ow-actions > button');
					return (button.getAttribute('aria-describedby') || '').split(/\s+/).map((id) => document.getElementById(id)?.textContent).join(' ');
				}));
				assert.deepEqual(described, ['标准套餐', '外部订阅'], 'row buttons are described by their subscription');
				const clockProblem = sourceRow(page, '备用订阅');
				await clockProblem.getByText(/证书尚未生效.*1970-01-02.*2026-01-01.*2027-01-01.*UTC/).waitFor();
				await clockProblem.getByText('更新失败', { exact: true }).waitFor();
				assert.equal(await rowAction(clockProblem).textContent(), '重试');
				const savedProblem = sourceRow(page, '家庭套餐');
				await savedProblem.locator('details summary').filter({ hasText: '1 条导入提醒' }).click();
				await savedProblem.locator('details p').filter({ hasText: /Media.*SRS.*该规则集无法被内核直接使用/ }).waitFor();
				// An update an automatic refresh could not apply waits on its row, named by its badge; the
				// row's button runs its update to review it, and the line under it reports the update.
				await savedProblem.getByText('变更待确认', { exact: true }).waitFor();
				await savedProblem.getByText(/自动更新发现变更待确认，确认前节点和规则保持不变 · 会移除原有的拦截规则/).waitFor();
				const pendingButton = rowAction(savedProblem);
				assert.equal(await pendingButton.textContent(), '查看并确认');
				// While it runs, neither it nor its ⋯ starts another.
				await page.evaluate(() => { window.model.controls.holdRefresh = true; delete window.model.controls.release; });
				await pendingButton.click();
				await page.waitForFunction(() => !!window.model.controls.release);
				assert.equal(await rowMore(savedProblem).getAttribute('aria-busy'), 'true', 'the row\'s ⋯ waits too');
				const refreshCount = () => page.evaluate(() => window.model.refreshes.length);
				const started = await refreshCount();
				await pendingButton.dispatchEvent('click');
				assert.equal(await refreshCount(), started, 'a second press starts no second update');
				await page.evaluate(() => { window.model.controls.release('subscription_empty'); });
				await savedProblem.getByText('更新失败 · 订阅内容为空 · 已保留上次配置', { exact: true }).waitFor();
				await page.waitForFunction(() => !document.querySelector('.ow-source-row button[aria-busy]'));
				// Put off, its review keeps the subscription as it is and returns to the button.
				await pendingButton.click();
				const pendingReview = page.getByRole('dialog', { name: '确认订阅变更' });
				await pendingReview.getByText('会移除原有的拦截规则', { exact: true }).waitFor();
				await pendingReview.getByRole('button', { name: '稍后', exact: true }).click();
				await pendingReview.waitFor({ state: 'detached' });
				await savedProblem.getByText('已保留现有配置', { exact: true }).waitFor();
				assert.ok(await pendingButton.evaluate((el) => el === document.activeElement), 'a put-off review returns to its button');
				// Applied, it replaces the row, and focus moves on to the new row's 更新.
				const pendingRow = await savedProblem.elementHandle();
				await pendingButton.click();
				await pendingReview.getByRole('button', { name: '应用此版本', exact: true }).click();
				await pendingReview.waitFor({ state: 'detached' });
				await page.waitForFunction((row) => !row.isConnected, pendingRow);
				assert.equal(await savedProblem.getByText(/自动更新发现变更待确认/).count(), 0, 'an applied update is no longer pending');
				assert.equal(await rowAction(savedProblem).textContent(), '更新');
				assert.ok(await rowAction(savedProblem).evaluate((el) => el === document.activeElement), 'focus moves to the new row');
				// A version the router cannot use: 查看原因 shows why on the row, and focus stays on it.
				const blocked = sourceRow(page, '外部订阅');
				await blocked.getByText(/自动更新取到的新版本无法使用，已保留上次配置 · 新版本没有分流规则和策略组/).waitFor();
				const why = rowAction(blocked);
				assert.equal(await why.textContent(), '查看原因');
				await why.click();
				const whySummary = blocked.locator('.ow-source-status details summary').filter({ hasText: '已保留上次配置' });
				await whySummary.waitFor();
				await page.waitForFunction(() => !document.querySelector('.ow-source-row button[aria-busy]'));
				assert.ok(await why.evaluate((el) => el === document.activeElement), 'the reason opens beside its button');
				assert.equal(await page.locator('dialog[open]').count(), 0, 'the reason stays on the row');
				await whySummary.click();
				await blocked.locator('.ow-source-status details p').filter({ hasText: '新版本没有分流规则和策略组' }).waitFor();
				const account = sourceRow(page, '标准套餐');
				await account.getByText('1 条导入提醒', { exact: true }).click();
				const aggregate = account.locator('details[open] p');
				await aggregate.getByText(/服务商报告了 1 条模板提醒，仅提供了总数/).waitFor();
				assert.doesNotMatch(await aggregate.innerText(), /^1\s*·/);
				const startReads = await page.evaluate(() => window.model.reads.length);
				await rowAction(account).click();
				await page.waitForFunction((start) => window.model.reads.length > start, startReads);
				assert.deepEqual(await page.evaluate((start) => window.model.reads.slice(start), startReads), ['status']);
				await account.getByText('5 条导入提醒', { exact: true }).click();
				await account.getByText('策略组已按默认设置固定为拦截（2 条）', { exact: true }).waitFor();
				assert.doesNotMatch(await account.innerText(), /STATIC_REJECT|1\s*·\s*策略组/);
				await account.getByText('策略组没有可用节点，服务商已将出口设为直连（3 条）', { exact: true }).waitFor();
				await page.evaluate(() => { window.model.controls.providerFailure = 'provider_http_404'; });
				await rowAction(account).click();
				await account.getByText('更新失败 · 规则提供方 · geosite-cn.mrs · 返回 HTTP 404 · 已保留上次配置', { exact: true }).waitFor();
				await page.waitForFunction(() => !document.querySelector('.ow-source-row button[aria-busy]'));
				assert.ok(await page.locator('.ow-alert').isHidden(), 'the row failure is not repeated above the page');
				await go(page, '首页');
				await go(page, '订阅');
				await account.getByText(/规则提供方 · geosite-cn\.mrs · 返回 HTTP 404，已保留上次配置/).waitFor();
				assert.equal(await rowAction(account).textContent(), '重试');
				await page.evaluate(() => { window.model.controls.providerFailure = 'invalid_rule_provider'; });
				await rowAction(account).click();
				await account.getByText(/更新失败 · 规则提供方 · geosite-cn\.mrs · 规则文件格式无效.*已保留上次配置/).waitFor();
				await page.evaluate(() => { window.model.controls.partialReview = true; });
				await rowAction(account).click();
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

				// 全部更新 counts what it has updated, two at a time.
				const everything = page.locator('.ow-page-head').getByRole('button', { name: /^(全部更新|更新中 \d+ \/ \d+)$/ });
				const before = await page.evaluate(() => window.model.trace.filter((m) => m === 'subscription_write').length);
				await everything.click();
				await page.waitForFunction((n) => window.model.trace.filter((m) => m === 'subscription_write').length === n + 4, before);
				await page.waitForFunction(() => document.querySelector('.ow-main[aria-busy=false]') && ![...document.querySelectorAll('.ow-page-head button')].some((el) => el.hasAttribute('aria-busy')));
				assert.equal(await page.evaluate(() => window.model.maxRefreshTasks), 2);
				// What failed ends in a warning under the head, with the reasons and 重试 for those alone.
				await page.evaluate(() => { window.model.controls.failRefresh = true; });
				await everything.click();
				const summary = page.locator('.ow-sources-page > .ow-banner[data-tone="warning"]');
				await summary.filter({ hasText: /^已更新 3 个订阅，1 个没有更新：标准套餐（.+）/ }).waitFor();
				assert.ok(await page.locator('.ow-alert').isHidden(), 'no alert above the page');
				const writes = () => page.evaluate(() => window.model.trace.filter((m) => m === 'subscription_write').length);
				const retried = await writes();
				await summary.getByRole('button', { name: '重试' }).click();
				await summary.waitFor({ state: 'detached' });
				assert.equal(await writes(), retried + 1, '重试 updates only what failed');

				await account.getByText(/4 个节点 · 已用 42 GB \/ 200 GB/).waitFor();
				assert.equal(await account.getAttribute('data-kind'), 'platform');
				await choose(page, rowMore(account), '编辑…');
				const edit = page.getByRole('dialog', { name: '编辑订阅' });
				assert.equal(await edit.getByRole('combobox', { name: '订阅请求 UA' }).count(), 0);
				await edit.getByRole('button', { name: '保存', exact: true }).click();
				await edit.waitFor({ state: 'hidden' });
				// Signing out sits on the account, outside its plans.
				const leave = page.locator('.ow-source-group').filter({ hasText: '服务商账户' }).locator('.ow-source-group-head').getByRole('button', { name: '示例服务商 账户的操作' });
				await leave.focus();
				await page.keyboard.press('Enter');
				await page.getByRole('menuitem', { name: '退出账户…' }).click();
				const confirm = page.getByRole('dialog', { name: '退出「示例服务商」账户？' });
				await placed(confirm, viewport, 400);
				assert.ok(await confirm.getByRole('button', { name: '退出账户' }).evaluate((el) => el.classList.contains('ow-danger')), 'what cannot be had back is red');
				await page.keyboard.press('Escape');
				await confirm.waitFor({ state: 'detached' });
				assert.ok(await leave.evaluate((el) => el === document.activeElement), 'escape returns to the account\'s ⋯');
				await page.evaluate(() => { window.model.controls.longRefresh = true; });
				const external = sourceRow(page, '外部订阅');
				assert.equal(await external.getAttribute('data-kind'), 'external');
				await choose(page, rowMore(external), '编辑…');
				// The editor shows the current link; a changed link is verified before it replaces the old one.
				const address = edit.getByLabel('订阅链接');
				assert.equal(await address.inputValue(), 'https://fixture.invalid/current');
				await address.fill('https://fixture.invalid/replacement');
				await edit.getByRole('button', { name: '保存', exact: true }).click();
				const failure = page.getByRole('dialog', { name: '已保留上次配置' });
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
				// A routing choice is saved with the update read with it. Switched and then put off at
				// its confirmation, the subscription keeps the routing it uses, and the editor shows that.
				await choose(page, rowMore(external), '编辑…');
				const routing = edit.getByRole('group', { name: '分流规则', exact: true });
				const routingValue = () => routing.locator('[aria-pressed="true"]').getAttribute('data-value');
				assert.equal(await routingValue(), '');
				await routing.getByRole('button', { name: '内置规则' }).click();
				await edit.getByRole('button', { name: '保存', exact: true }).click();
				const routingReview = page.getByRole('dialog', { name: '确认订阅变更' });
				await routingReview.getByText('会移除原有的拦截规则', { exact: true }).waitFor();
				assert.equal(await page.locator('dialog[open]').count(), 1, 'the review takes the editor\'s place');
				await routingReview.getByRole('button', { name: '稍后', exact: true }).click();
				await routingReview.waitFor({ state: 'detached' });
				await edit.locator('button[type="submit"]:not([aria-busy])').waitFor();
				assert.equal(await routingValue(), '', 'a cancelled switch leaves the editor on the routing in use');
				await page.keyboard.press('Escape');
				await edit.waitFor({ state: 'detached' });
				const keptRow = await external.elementHandle();
				await go(page, '首页');
				await page.waitForFunction((row) => !row.isConnected, keptRow);
				await go(page, '订阅');
				await choose(page, rowMore(external), '编辑…');
				assert.equal(await routingValue(), '', 'a cancelled switch is not saved');
				// Confirmed but still refused, the update leaves the editor open.
				await page.evaluate(() => { window.model.controls.blockConfirmed = true; });
				await routing.getByRole('button', { name: '内置规则' }).click();
				await edit.getByRole('button', { name: '保存', exact: true }).click();
				await routingReview.getByRole('button', { name: '应用此版本', exact: true }).click();
				const refused = page.getByRole('dialog', { name: '已保留上次配置' });
				await refused.getByRole('button', { name: '返回' }).click();
				await edit.locator('button[type="submit"]:not([aria-busy])').waitFor();
				assert.equal(await page.locator('dialog[open]').count(), 1, 'a refused version keeps the editor open');
				// Applied, the switch is saved with its update.
				await routing.getByRole('button', { name: '内置规则' }).click();
				const switchedRow = await external.elementHandle();
				await edit.getByRole('button', { name: '保存', exact: true }).click();
				await routingReview.getByRole('button', { name: '应用此版本', exact: true }).click();
				await edit.waitFor({ state: 'detached' });
				await page.waitForFunction((row) => !row.isConnected, switchedRow);
				await choose(page, rowMore(external), '编辑…');
				assert.equal(await routingValue(), 'template', 'an applied switch is saved');
				await page.keyboard.press('Escape');
				await edit.waitFor({ state: 'detached' });
				// Updated from its row, a version the router keeps back opens its review on the row.
				await page.evaluate(() => { window.model.controls.longRefresh = true; });
				await choose(page, rowMore(external), '立即更新');
				await external.locator('.ow-source-status details summary').filter({ hasText: '已保留上次配置' }).click();
				await external.getByText('测试节点 24 · 这条规则无法转换为内核规则').waitFor();
				assert.equal(await page.locator('dialog[open]').count(), 0, 'the review stays on the row');
				// A file is not downloaded again: a new routing choice asks for the file, which is imported
				// again with it.
				const offline = sourceRow(page, '离线配置');
				await choose(page, rowMore(offline), '编辑…');
				const offlineFile = edit.getByLabel('选择配置文件');
				await routing.waitFor();
				assert.ok(await offlineFile.isHidden(), 'the routing in use needs no file');
				await routing.getByRole('button', { name: '内置规则' }).click();
				await offlineFile.waitFor();
				assert.ok(await offlineFile.evaluate((el) => el.required && !el.disabled), 'a new routing choice requires the file');
				await offlineFile.setInputFiles({ name: 'offline.yaml', mimeType: 'text/plain', buffer: Buffer.from('proxies: []\n') });
				const offlineRow = await offline.elementHandle();
				await edit.getByRole('button', { name: '保存', exact: true }).click();
				await routingReview.getByRole('button', { name: '应用此版本', exact: true }).click();
				await edit.waitFor({ state: 'detached' });
				await page.waitForFunction((row) => !row.isConnected, offlineRow);
				assert.deepEqual(await page.evaluate(() => window.model.refreshes.filter((r) => r.source === 'p4')), [
					{ source: 'p4', content: 'proxies: []\n', rules: 'template' },
					{ source: 'p4', content: 'proxies: []\n', confirm: 'routing', rules: 'template' },
				], 'the file goes with the routing choice');
				// 添加 is a menu of the ways in; each opens its own dialog.
				await choose(page, page.locator('.ow-page-head').getByRole('button', { name: '添加', exact: true }), '添加订阅链接…');
				const linkDialog = page.getByRole('dialog', { name: '添加订阅链接' });
				await placed(linkDialog, viewport, 480);
				const ua = linkDialog.getByRole('combobox', { name: '订阅请求 UA' });
				assert.deepEqual(await ua.locator('option').evaluateAll((items) => items.map((item) => item.value)), [
					'clash', 'sing-box', 'OpenWeir',
				]);
				assert.equal(await ua.inputValue(), 'clash');
				assert.equal(await linkDialog.getByPlaceholder('留空则用订阅名或域名').getAttribute('required'), null);
				await page.screenshot({ path: path.join(output, 'add-link-' + width + '.png') });
				await page.keyboard.press('Escape');
				await choose(page, page.locator('.ow-page-head').getByRole('button', { name: '添加', exact: true }), '导入配置文件…');
				const fileDialog = page.getByRole('dialog', { name: '导入配置文件' });
				assert.ok(await fileDialog.getByRole('button', { name: '导入', exact: true }).isDisabled(), '导入 waits for a file');
				await fileDialog.getByLabel('选择配置文件').setInputFiles({ name: 'home.yaml', mimeType: 'text/plain', buffer: Buffer.from('proxies: []\n') });
				await fileDialog.getByText('home.yaml', { exact: true }).waitFor();
				assert.ok(await fileDialog.getByRole('button', { name: '导入', exact: true }).isEnabled());
				await page.keyboard.press('Escape');
			}
			if (name === '规则') {
				// Rule sets and custom rules show together: side by side when wide, stacked on a phone.
				await page.getByRole('heading', { name: '规则集', exact: true }).waitFor();
				const [sets, custom] = await page.locator('.ow-rules > .ow-set-group').evaluateAll((els) => els.map((el) => el.getBoundingClientRect().toJSON()));
				if (width > 900) assert.ok(sets.right <= custom.left && Math.abs(sets.width - custom.width) < 1, 'rule sets sit left of custom rules');
				else assert.ok(sets.bottom <= custom.top, 'rule columns stack on a phone');
				// One row per rule set: its name and origin, entries and hits, then where it goes.
				const setRow = (name) => page.locator('.ow-set-row').filter({ has: page.locator('.ow-set-title > strong', { hasText: new RegExp('^' + name + '$') }) });
				// Custom rules fill the right column, or follow the rule sets on a phone: a long match ends
				// in an ellipsis with the whole of it as its title, and each rule's ⋯ stays beside it.
				const ruleRows = await page.locator('.ow-custom .ow-rule-row').evaluateAll((rows) => rows.map((row) => {
					const match = row.querySelector('.ow-rule-match'),
						name = match.querySelector('strong'),
						box = row.getBoundingClientRect(),
						more = row.querySelector(':scope > button.ow-more').getBoundingClientRect();
					return {
						left: box.left,
						right: box.right,
						cut: name.scrollWidth > name.clientWidth && name.title === name.textContent,
						overflow: match.scrollWidth > match.clientWidth,
						beside: more.left >= match.getBoundingClientRect().right && more.top < match.getBoundingClientRect().bottom,
						buttons: row.querySelectorAll('button').length,
					};
				}));
				assert.equal(ruleRows.length, 3, 'one row per custom rule');
				assert.ok(ruleRows.every((row) => custom.left <= row.left && row.right <= custom.right), 'custom rules sit in their column');
				assert.ok(ruleRows[1].cut && ruleRows.every((row) => !row.overflow), 'a long match ends in an ellipsis inside the column');
				assert.ok(ruleRows.every((row) => row.beside && row.buttons === 1), 'only ⋯ sits beside the match');
				// A move that fails to save says so on the line under its rule, which describes the ⋯.
				await page.evaluate(() => { window.model.controls.fail = { save_rules: 'configuration revision changed' }; });
				const more = rowMore(page.locator('.ow-custom .ow-rule-row').first());
				await choose(page, more, '下移');
				const moveLine = page.locator('.ow-custom .ow-rule-row').first().locator('.ow-feedback');
				await moveLine.filter({ hasText: '配置已被其他操作修改，请刷新后重试' }).waitFor();
				assert.equal(await moveLine.getAttribute('role'), 'status');
				assert.equal(await more.getAttribute('aria-describedby'), await moveLine.getAttribute('id'));
				assert.ok(await page.locator('.ow-alert').isHidden(), 'no alert above the page');
				await page.evaluate(() => { delete window.model.controls.fail; });
				// The menu's 上移 is off for the first rule.
				await more.click();
				assert.equal(await page.getByRole('menuitem', { name: '上移' }).getAttribute('aria-disabled'), 'true');
				await page.keyboard.press('Escape');
				await setRow('Streaming').getByText('订阅', { exact: true }).waitFor();
				await setRow('Streaming').getByText('二进制', { exact: true }).waitFor();
				assert.match(await setRow('Streaming').innerText(), /1 条 · 命中 3 次[\s\S]*→ 直连/);
				assert.match(await setRow('Domestic').innerText(), /命中 —/);
				// GEOSITE,CN uses the plugin's mainland domain list: a built-in row under its Chinese
				// name, with the hits the core counts for that list.
				const china = setRow('大陆域名');
				await china.getByText('内置', { exact: true }).waitFor();
				assert.match(await china.innerText(), /每周自动更新 · 命中 2 次[\s\S]*→ 直连/);
				assert.equal(await page.locator('.ow-set-row').filter({ hasText: 'openweir' }).count(), 0, 'no rule set shows by an internal name');
				// GEOIP,CN uses the mainland IP list, the other built-in row.
				const chinaIP = setRow('大陆 IP');
				await chinaIP.getByText('内置', { exact: true }).waitFor();
				assert.match(await chinaIP.innerText(), /每周自动更新 · 命中 —[\s\S]*→ 直连/);
				// A mainland list's details look a name up in the list by its tag, list the rules that
				// use it by its Chinese name, and lead to the connections the core reports for it.
				await china.click();
				const chinaDetail = page.getByRole('dialog', { name: '大陆域名' });
				await chinaDetail.getByText('内置 · 智能模式下生效').waitFor();
				assert.match(await chinaDetail.locator('.ow-set-facts').innerText(), /来源\s*内置\s*条目\s*每周自动更新/);
				await chinaDetail.getByRole('searchbox', { name: '检查是否命中' }).fill('www.baidu.com');
				await chinaDetail.getByRole('button', { name: '检查', exact: true }).click();
				await chinaDetail.locator('.ow-set-answer').filter({ hasText: 'www.baidu.com 命中这个规则集' }).waitFor();
				await chinaDetail.locator('.ow-rule-row').filter({ hasText: '规则集 大陆域名' }).filter({ hasText: '→ 直连' }).waitFor();
				assert.doesNotMatch(await chinaDetail.innerText(), /openweir/);
				await chinaDetail.getByRole('button', { name: '查看命中的连接' }).click();
				await page.locator('.ow-connections').getByText('www.baidu.com:443').waitFor();
				// The filter it opened with shows as a chip, and in the set filter where the page is wide.
				const ruleSets = page.locator('select[aria-label="命中规则集"]');
				await page.locator('.ow-filter-chip').filter({ hasText: '规则集：大陆域名' }).waitFor();
				assert.equal(await ruleSets.inputValue(), 'openweir-dns-cn');
				assert.equal(await ruleSets.locator('option:checked').textContent(), '大陆域名');
				assert.equal(await page.locator('.ow-connections tbody tr').count(), 1, 'only the mainland list\'s connections');
				await go(page, '规则');
				await page.getByRole('heading', { name: '规则集', exact: true }).waitFor();
				await setRow('Streaming').click();
				const detail = page.getByRole('dialog', { name: 'Streaming' });
				await detail.getByText('引用这个规则集的规则').waitFor();
				await detail.getByRole('button', { name: '查看命中的连接' }).click();
				await page.locator('.ow-filter-chip').filter({ hasText: '规则集：Streaming' }).waitFor();
				assert.equal(await page.locator('select[aria-label="命中规则集"]').inputValue(), 'Streaming');
				// Back to the page this view's screenshot is named after.
				await go(page, '规则');
				await page.getByRole('heading', { name: '规则集', exact: true }).waitFor();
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
				if (width < 650) await page.getByRole('button', { name: '清除规则集筛选' }).click();
				else await ruleSets.selectOption({ label: '全部规则集' });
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
		await clearing.getByText(/清空活动里的 4 条连接记录，规则集的命中次数同时归零，无法找回。/).waitFor();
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
			width + '×' + height + ' six pages, the setup, fail-open preference and four status transitions, 10 minutes of stable home polling, dialogs, URL/TCP probes, kernel install, notices that outlive their page and isolated clear passed',
		);
		await page.close();
	}
	await checkMiddleWidth(browser, base);
	console.log('800×900 the rail beside every page, stacked subscription kinds and rule columns passed');
	await checkNarrowPhone(browser, base);
	console.log('320×700 six pills in view and whole subscription names passed');
	await checkBootstrapWidth(browser, base);
	console.log('1440×800 and 1280×720 in 940 px: the panel beside the map, nothing scrolls, no window scrollbar, and the home page still until the next one shows passed');
	await checkWide(browser, base);
	console.log('2560×1440 summaries in one row, kinds side by side, rule tiles beside a 560 column, device cards and details beside the table passed');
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
	console.log('1280×900 rail, pending count, device ways and records, rule from a connection, hit test, rule editor, test progress, paused follow, repair, local groups, providers and setup connect passed');
	await checkSteadiness(browser, base);
	console.log('1280×900 the map drawn once, the node cap by region, menus that go with their rows, quick changes kept, refused choices put back, filters kept and the DNS order passed');
	await checkInPlace(browser, base);
	console.log('390 and 1280 scroll and focus kept through redraws, node picks and device traffic in place, current revisions, dialog errors, ages, menus and steps by keyboard passed');
} finally {
	await browser.close();
	await new Promise((resolve) => server.close(resolve));
}
