import { fill, kv, planExpired, bytes, tlsMessage, datetime, day, diagnosticMessage, providerErrors, icon, badge as statusBadge, modeNames, protocolNames, httpMessage } from '../dom.js';
import { regionOf } from '../regions.js';
import { protocols } from '../protocols.js';
import { installLatest, kernelVersion } from './versions.js';
import { environmentRows, environmentReady, firewallName } from './environment.js';
import { t, tc } from '../i18n.js';
import { login } from './signin.js';
import { accountsOf, accountSection, accountPage, accountLink, signInCard, signInAgain } from './accounts.js';
import { nodesOf, nodeRows, testSource, nodePage } from './nodes.js';
// Subscription secrets are submitted directly to rpcd and never enter a route, storage key or
// display label.
const untitled = tc('name', '订阅');
// The router's one source of nodes added by hand.
const handAdded = (s) => s?.source === 'local:manual';
export const ids = () =>
    Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('');
const actions = (u, ...children) => u.h('div', { class: 'ow-actions' }, ...children);
const badge = (u, text, kind) => statusBadge(text, kind);
export const field = (u, title, control, hint) =>
    u.h('label', { class: 'ow-field' }, u.h('span', {}, title), control, hint && u.h('small', {}, hint));
export async function write(u, action, args) {
    try {
        return await u.run('subscription_write', { action, args });
    } catch (err) {
        // A refresh describes its own failure (importSource); the other actions' codes are read here.
        if (action === 'refresh' || err?.name === 'AbortError') throw err;
        const message = failureMessage(err.message, null, err.tls);
        throw message === err.message ? err : new Error(message);
    }
}
export const input = (u, attrs = {}) => u.h('input', attrs);
// A list to choose from; a pair whose second part is a list is a heading over its choices.
export const choice = (u, pairs, value, label) => {
    const option = ([v, name]) => u.h('option', { value: v }, name);
    const select = u.h(
        'select',
        { 'aria-label': label },
        ...pairs.flatMap(([v, name]) => (Array.isArray(name) ? (v ? [u.h('optgroup', { label: v }, ...name.map(option))] : name.map(option)) : [option([v, name])])),
    );
    select.value = value;
    return select;
};
export async function read(u, action, args = {}) {
    const result = await u.rpc('subscription_read', { action, args });
    if (result?.ok === false) throw new Error(result.error);
    return result?.data ?? result;
}
export async function sourceURL(u, source) {
    const result = await u.rpc('source_url', { source });
    if (result?.ok === false) throw new Error(result.error);
    return result?.data ?? result;
}
export const date = (s) => (s && Number.isFinite(Date.parse(s)) ? datetime(s).slice(0, 16) : '—');
// When a subscription was updated, as short as the card has room for: today's time, this year's
// day and time, or the date.
function when(s) {
    if (!s || !Number.isFinite(Date.parse(s))) return '';
    const text = datetime(s), now = datetime(Date.now());
    if (text.slice(0, 10) === now.slice(0, 10)) return t('今天 {time}', { time: text.slice(11, 16) });
    return text.slice(0, 4) === now.slice(0, 4) ? text.slice(5, 16) : text.slice(0, 10);
}
// A form's controls, then its buttons at the foot: the submit, and before it another one when given.
export function form(u, controls, submitLabel, handler, { secondary = null, cancel = null } = {}) {
    const body = u.h('form', { class: 'ow-stack' }, ...controls);
    const submit = u.button(
        submitLabel,
        (event) => {
            event.preventDefault();
            return body.reportValidity() && handler();
        },
        'ow-primary',
    );
    submit.type = 'submit';
    body.append(u.foot(secondary, cancel, submit));
    body.addEventListener('submit', (event) => {
        event.preventDefault();
        if (!submit.disabled) submit.click();
    });
    return body;
}
const notices = {
    mihomo_protocol_unsupported: t('当前内核无法使用该协议，请切换到支持它的版本'),
    mihomo_capability_unknown: t('选择内核后可确认此节点是否可用'),
    mihomo_router_field_ignored: t('路由器使用自身的监听、安全及网络设置，已忽略模板中的对应选项'),
    mihomo_unsupported_rule: t('这条规则无法转换为内核规则'),
    mihomo_unsupported_rule_set: t('该规则集无法被内核直接使用，请提供 YAML、text 或 MRS 格式'),
    subconv_unsupported_proxy: t('该节点的协议无法转换，已跳过'),
    subconv_unsupported_option: t('该节点有无法转换的选项，已跳过'),
    subconv_unsupported_rule: t('这条规则无法转换为内核规则，已跳过'),
    subconv_unsupported_rule_set: t('该规则集无法转换为内核规则集，已跳过'),
    subconv_unknown_reference: t('引用了不存在的节点或策略组，已跳过'),
    subconv_empty_group: t('策略组没有可用成员，已跳过'),
    subconv_invalid_proxy: t('节点配置无效（地址、端口或参数有误），已跳过'),
    subconv_ignored_option: t('已移除路由器不使用或内核不接受的选项，其余保留'),
    subconv_renamed: t('名称为空、重复或为保留名，已改名'),
    subconv_unsupported_provider: t('该节点提供方无法使用，已跳过'),
    subconv_local_provider: t('该提供方读取本机文件，只能使用已导入路由器的规则文件'),
    subconv_unsupported_group: t('该策略组类型无法使用，已跳过'),
    subconv_template_unavailable: t('暂时取不到内置分流规则，已按默认分流：大陆直连，其余走代理。订阅会在下次更新时重试；本地文件不会自动更新，请稍后重新导入'),
    subconv_cyclic_reference: t('策略组或前置代理形成循环，已移除其中一处引用'),
    node_missing_credential: t('节点缺少认证信息，已跳过'),
    script: t('订阅依赖脚本分流，路由器无法执行'),
    provider_download_failed: t('订阅模板已取得，但其中引用的节点文件或规则集下载失败。请检查路由器到规则提供方的网络，稍后重试'),
    superseded: t('已有更新的请求接手了此订阅，请查看最新任务的结果'),
    unavailable_inventory: t('模板未导出全部已授权节点'),
    local_fallback_removes_rejection: t('切换到本地分流会移除原拦截规则'),
    unsupported_node: t('节点或协议选项无法转换'),
    invalid_credential: t('节点的认证信息无效'),
    nonstandard_snell_credential: t('Snell 缺少标准 psk 认证字段，此节点无法导入'),
    provider_required: t('订阅引用了尚未载入的节点提供方'),
    provider_option_ignored: t('路由器无法执行节点提供方的这一选项，已忽略'),
    provider_option_unsafe: t('节点提供方的这一选项会改动路由器自身的网络设置，已拒绝'),
    dialer_proxy_unavailable: t('该节点经由的前置代理不存在或已跳过，此节点也已跳过'),
    dialer_proxy_cycle: t('该节点的前置代理链会绕回自身，已跳过'),
    rule_provider_custom_geo: t('订阅使用自定义地理数据库，当前无法还原该条地理规则'),
    rule_provider_reference_unavailable: t('规则引用的提供方未载入，相关规则无法导入'),
    unsupported_group: t('策略组无法转换'),
    source_mismatch: t('来源与当前订阅不一致'),
    rejection_removed: t('会移除原有的拦截规则'),
    routing_disappeared: t('新版本没有分流规则和策略组'),
    active_target_missing: t('正在使用的节点或策略组在新版本中不存在'),
};
function moreRows(u, body, rows, render, label) {
    let offset = 0;
    const append = () => {
        for (const row of rows.slice(offset, offset + 24)) body.append(render(row));
        offset += 24;
        if (offset < rows.length) {
            const more = u.button(label(rows.length - offset), () => {
                more.remove();
                append();
            });
            body.append(more);
        }
    };
    append();
}
const templateWarnings = {
    OTHER: t('服务商还报告了当前插件无法识别的模板提醒'),
    NO_GROUP_NODES: t('策略组没有可用节点，服务商已将出口设为直连'),
    UNSUPPORTED_SOURCE_RULES: t('规则集中的部分规则无法用此模板表达，服务商已跳过'),
    GLOBAL_TEST_URL: t('模板使用统一的测速地址'),
    UNSUPPORTED_RULE: t('服务商已跳过此模板无法表达的规则'),
    NODE_SUBSCRIPTION_REQUIRED: t('此模板引用独立的节点订阅，请确认所引用的节点已导入'),
    UNSUPPORTED_GROUP: t('故障转移组已导出为手动选择组'),
    REJECT_CANDIDATE: t('模板无法让用户选择拦截出口，服务商已从可选成员中移除该项'),
    STATIC_REJECT: t('策略组已按默认设置固定为拦截'),
    NODE_LIST_ONLY: t('模板只下发节点，未附带服务商的分流规则'),
    CUSTOM_TEMPLATE: t('自定义模板未引用服务商生成的策略组和分流规则'),
    NATIVE_LINK_UNAVAILABLE: t('部分节点缺少生成分享链接所需的信息'),
    UNSUPPORTED_NODE_OPTIONS: t('部分节点的协议选项无法用此模板表达'),
    NAIVE_CERTIFICATE_TRUST: t('Naive 节点需要路由器信任服务端证书'),
};
function failureMessage(code, provider, tls) {
    const cert = tlsMessage(tls);
    if (!provider || provider.code !== code || !['node', 'rule'].includes(provider.kind)) return cert || notices[code] || providerErrors[code] || diagnosticMessage(code);
    const http = /^provider_http_([1-5][0-9]{2})$/.exec(code);
    const issue = http ? httpMessage(http[1], true) : [provider.kind === 'rule' ? t('规则提供方') : t('节点提供方'), provider.file, cert || providerErrors[code] || t('引用文件读取失败')].filter(Boolean).join(' · ');
    const rows = provider.template_warnings ? noticeRows([{code:'platform_routing_warnings', at:provider.template_warnings}]) : [];
    return rows.length ? t('{issue}。模板提醒：{warnings}', { issue, warnings: rows.map(row => row.text).join(t('；')) }) : issue;
}
// An update that an automatic refresh downloaded but did not apply (the source's pending_update),
// and the button on its card that runs the card's update to review it.
const pendingUpdates = {
    confirmation_required: { text: t('有变更待确认，点更新查看') },
    update_blocked: { text: t('新版本无法使用，已保留上次配置，点更新查看原因') },
};

function noticeRows(items) {
    // The service sends null rather than [] when there is nothing to report.
    return (items || []).flatMap((n) => {
        if (n.code !== 'platform_routing_warnings') {
            const detail = missingRejectRule(n) ? t('此拦截规则引用的规则集未载入') : notices[n.code] || diagnosticMessage(n.code);
            return [{ count: 1, text: [n.at, n.resource, detail].filter(Boolean).join(' · ') }];
        }
        if (/^[0-9]+$/.test(n.at)) {
            return [{ count: Number(n.at), text: t('服务商报告了 {n} 条模板提醒，仅提供了总数。', { n: n.at }) }];
        }
        return (n.at || '').split(',').map(item => {
            const [code, raw] = item.split('=');
            const count = Number(raw) || 1;
            const warning = templateWarnings[code] || t('服务商模板提醒');
            return { count, text: count > 1 ? t('{warning}（{n} 条）', { warning, n: count }) : warning };
        });
    });
}
function missingRejectRule(n) {
    return n.code === 'rule_provider_reference_unavailable' && n.dangerous === true;
}
function noticeSummary(items) {
    const warnings = items || [];
    const rows = noticeRows(warnings);
    if (!rows.length) return '';
    const count = rows.reduce((n, row) => n + row.count, 0);
    return t('{n} 条导入提醒', { n: count }) + (rows.length === 1 && !/^[0-9]+$/.test(warnings[0].at) ? ' · ' + rows[0].text : '');
}
// What an update changes: how many nodes it adds and removes, which groups it touches and which
// references it breaks, each opening to the names; then the notices it raised.
function review(u, result) {
    const changes = result?.changes;
    const body = u.h('div', { class: 'ow-review' });
    if (changes) {
        const lines = [
            [t('新增节点'), changes.added?.map((x) => x.name)],
            [t('移除节点'), changes.removed?.map((x) => x.name)],
            [t('受影响的策略组'), changes.affected_groups?.map((id) => u.name(id) || id)],
            [t('引用已失效'), changes.missing_active_targets?.map((id) => u.name(id) || id)],
        ];
        body.append(u.h('div', { class: 'ow-changes' }, ...lines.map(([key, values = []]) => {
            const head = [u.h('span', { class: 'ow-label' }, u.h('span', {}, key), values.length ? u.h('small', {}, values.slice(0, 3).join(t('、'))) : null),
                u.h('span', { class: 'ow-num' }, String(values.length))];
            return values.length
                ? u.h('details', { class: 'ow-change' }, u.h('summary', {}, ...head, icon('right', 16)), u.h('p', {}, values.join(t('、'))))
                : u.h('div', { class: 'ow-change' }, ...head);
        })));
    }
    const rows = noticeRows(result?.notices);
    if (rows.length) {
        const notes = u.h('div', { class: 'ow-review-notes' });
        moreRows(u, notes, rows, row => u.h('p', {}, row.text), (n) => t('显示更多提醒（剩余 {n} 项）', { n }));
        body.append(notes);
    }
    return body;
}
// With a feedback element the outcome is written there, beside the control that started it: a
// failure names it as shown so the page does not repeat it while it is on screen, and a blocked
// version opens its review in place. Without one, or while 全部更新 queues reviews (present), the
// review opens over the page. A change ({replacement_url, rules}) is a link or routing choice the
// update is read with: the router saves it with the update it applies, and only then.
// Asked from a dialog (within), the review and what the update found take that dialog's place.
export async function importSource(u, source, content, feedback, confirmation, change, present, within = null) {
    const previous = (u.sources || []).some((s) => s.source === source && s.ready);
    if (feedback) {
        feedback.hidden = false;
        feedback.textContent = content ? t('正在导入…') : t('正在更新…');
        delete feedback.dataset.tone;
    }
    try {
        const r = await write(u, 'refresh', {
            source,
            ...(content ? { content } : {}),
            ...(confirmation ? { confirm: confirmation } : {}),
            ...change,
        });
        // A redraw of the page under a dialog still open leaves the dialog's import to finish.
        if (u.signal.aborted && !within?.open) return false;
        if (r?.decision === 'confirmation_required') {
            if (feedback) feedback.textContent = t('等待确认更改');
            // Applying can be undone from the snapshot, so it is the primary button, not a red one.
            const name = (u.sources || []).find((s) => s.source === source)?.name;
            // From inside a dialog the review takes its place and 稍后 goes back to it.
            const ask = () => u.confirm(
                t('确认订阅变更'),
                r.retains_routing
                    ? t('以下规则无法用于本次配置。确认后将跳过这些条目，保留其余分流规则和策略组。')
                    : (name ? name + ' · ' : '') + t('自动更新取到了新版本。确认前，节点和规则保持现在的版本。'),
                r.retains_routing ? t('保留其余分流并应用') : t('应用此版本'),
                () => importSource(u, source, content, feedback, r.confirmation_id, change, undefined, within),
                {
                    tone: 'primary',
                    later: t('稍后'),
                    size: '',
                    question: false,
                    stay: true,
                    within: present ? null : within,
                    detail: u.h('div', { class: 'ow-stack' },
                        r.notices?.some(missingRejectRule)
                            ? u.h('div', { class: 'ow-banner ow-sm', 'data-tone': 'warning' }, u.h('span', { class: 'ow-banner-text' }, t('此次变更会跳过拦截规则，原本由它拦截的流量会继续匹配其余规则和兜底出口')))
                            : null,
                        review(u, r),
                    ),
                },
            );
            const ok = await (present ? present(ask) : ask());
            if (!ok && feedback) feedback.textContent = previous ? t('已保留现有配置') : t('已取消本次导入');
            return ok;
        }
        if (r?.decision !== 'ready') {
            const message = previous ? t('已保留上次配置') : t('此配置无法导入');
            if (feedback && !present) {
                feedback.replaceChildren(u.h('details', {}, u.h('summary', {}, message), review(u, r)));
                feedback.dataset.tone = 'error';
                return false;
            }
            if (feedback) feedback.textContent = message;
            // From inside a dialog, what the update found takes its place until 返回.
            if (!present && within?.open) {
                const view = u.swap(within, { title: message, content: (back) => [review(u, r), u.foot(u.button(t('返回'), () => back()))] });
                within.addEventListener('close', () => view.settle(false), { once: true });
                await view.ended;
                return false;
            }
            const open = () => u.dialog(message, review(u, r));
            if (present) await present(() => new Promise(resolve => open().addEventListener('close', resolve, { once: true })));
            else open();
            return false;
        }
        if (feedback)
            feedback.replaceChildren(
                u.h('details', {}, u.h('summary', {}, [t('更新完成'), t('{n} 个节点', { n: r.node_count }), noticeSummary(r.notices)].filter(Boolean).join(' · ')), review(u, r)),
            );
        return true;
    } catch (err) {
        const description = failureMessage(err.message, err.provider, err.tls);
        if (feedback) {
            feedback.textContent = t('更新失败 · {reason}', { reason: description }) + (previous ? ' · ' + t('已保留上次配置') : '');
            feedback.dataset.tone = 'error';
        }
        const failure = description !== err.message ? new Error(description) : err;
        if (feedback) failure.shown = feedback;
        throw failure;
    }
}
function fileControl(u) {
    const f = input(u, {
        type: 'file',
        required: true,
        accept: '.json,.yml,.yaml,.txt,.conf,.ini,.list,.sub,text/plain',
        'aria-label': t('选择配置文件'),
    });
    return {
        input: f,
        node: field(u, t('配置文件'), f),
        text: async () => {
            const item = f.files[0];
            // rpcd/ubus can have a smaller transport limit than the importer.
            if (!item || item.size > 8 * 1024 * 1024) throw Error(t('请选择 8 MiB 以内的配置文件'));
            return item.text();
        },
    };
}
export const hostOf = (url) => host(url);
const host = (url) => {
    try { return new URL(url).host; } catch { return url; }
};
// A row to tick: a box, the name over a line, and what sits at its right.
function option(u, box, title, line, right) {
    return u.h('label', { class: 'ow-option' }, box, u.h('span', {}, u.h('strong', {}, ...[title].flat()), line && u.h('small', {}, line)), right);
}
// Signing in to a provider, in three steps inside one dialog: pick a provider from the list (or
// type its address), sign in, then tick the plans to import. head(name, back) names the step in
// the dialog's head; done(imported) takes over once plans are imported, else the dialog closes.
// Save the subscription first so its row shows at once, then import in the background;
// the row reads 正在获取… until the download and conversion finish. A failure is told on the
// new row, unless the row already shows the failure the router recorded; on any other page it
// goes to the alert at the top.
// The account's other subscriptions import after the one chosen, beyond the page that asked.
export function importLater(u, list) {
    if (!list.length) return;
    const importing = (u.memory.importing ||= new Set());
    const background = { ...u, signal: new AbortController().signal };
    for (const id of list) importing.add(id);
    (async () => {
        for (const id of list) {
            await importSource(background, id, '').catch(() => {});
            importing.delete(id);
        }
        await u.refresh();
    })();
}
async function saveNewSource(u, config, content, close) {
    await write(u, 'configure', { config });
    const importing = (u.memory.importing ||= new Set());
    importing.add(config.id);
    if (close) close();
    await u.refresh();
    // u.refresh() aborts the page's signal; the import must outlive the page it started on.
    const background = { ...u, signal: new AbortController().signal };
    let failure = '', done = false;
    importSource(background, config.id, content)
        .then((ok) => { done = ok; })
        .catch((e) => { failure = e.message; })
        .finally(async () => {
            importing.delete(config.id);
            await u.refresh();
            if (failure) u.toast(t('「{name}」没有导入', { name: config.name || untitled }), failure, { tone: 'error' });
            else if (done) {
                const s = await read(background, 'status', { source: config.id }).catch(() => null);
                u.toast(t('已添加订阅'), [s?.name || config.name || untitled, t('{n} 个节点', { n: s?.node_count ?? 0 })].join(' · '));
            }
        });
    return true;
}
// A chosen file: its name and size; 更换 picks another. Without one, a drop area.
function filePicker(u, change) {
    const f = fileControl(u);
    f.input.hidden = true;
    const box = u.h('div', { class: 'ow-file-pick' });
    const pick = () => f.input.click();
    function draw() {
        const item = f.input.files?.[0];
        if (!item) {
            const drop = u.h('button', { type: 'button', class: 'ow-drop' }, icon('upload', 20), u.h('strong', {}, t('选择或拖入配置文件')), u.h('small', {}, t('YAML 或 JSON，不超过 8 MiB')));
            drop.addEventListener('click', pick);
            box.replaceChildren(drop, f.input);
        } else {
            box.replaceChildren(u.h('div', { class: 'ow-option' }, u.h('span', { class: 'ow-avatar' }, icon('file', 16)),
                u.h('span', {}, u.h('strong', {}, item.name), u.h('small', {}, bytes(item.size))), u.button(t('更换'), pick, 'ow-link')), f.input);
        }
        change?.(item);
    }
    box.addEventListener('dragover', (e) => e.preventDefault());
    box.addEventListener('drop', (e) => {
        e.preventDefault();
        if (!e.dataTransfer?.files?.length) return;
        f.input.files = e.dataTransfer.files;
        draw();
    });
    f.input.addEventListener('change', draw);
    draw();
    return { ...f, node: box };
}
export function reimport(u, source, feedback) {
    let submit;
    const f = filePicker(u, (item) => { if (submit) submit.disabled = !item; });
    const body = form(u, [f.node], t('导入'), async () => {
        const ok = await importSource(u, source, await f.text(), feedback, undefined, undefined, undefined, dialog);
        dialog.close();
        if (ok) await u.refresh();
    }, { cancel: u.button(t('取消'), () => dialog.close()) });
    submit = body.querySelector('.ow-primary');
    submit.disabled = true;
    const name = (u.sources || []).find((s) => s.source === source)?.name;
    const dialog = u.dialog(t('重新导入'), body, { description: name ? t('用新文件替换「{name}」的节点和规则', { name }) : '' });
}
const probeNames = [['baidu', t('百度')], ['google', 'Google'], ['youtube', 'YouTube']];
// The setup in three steps: check the environment, add a subscription, connect. The check runs as
// it opens and says in one line whether all is well; 详情 lists it, the plugins it stops first.
export function onboarding(u, checks) {
    const body = u.h('div', { class: 'ow-stack ow-onboarding' });
    const d = u.dialog(t('启用全屋代理'), body, { size: 'l', steps: { at: 1, of: 3, name: t('检查运行环境') } });
    const trigger = document.activeElement;
    // A page drawn behind the setup while it was open is drawn again once it closes.
    let changed = false;
    d.addEventListener('close', () => {
        if (changed) u.refresh();
        else if (trigger?.isConnected && !document.querySelector('dialog[open]')) trigger.focus({ preventScroll: true });
    }, { once: true });
    // A background that outlives the page, which the setup redraws behind it.
    const lasting = { ...u, signal: new AbortController().signal };
    const step = (at, name, back = null, description = '') => d.head({ steps: { at, of: 3, name }, back, description });
    function environment() {
        step(1, t('检查运行环境'));
        const ok = environmentReady(checks.env);
        const { plugins = [], manual = [] } = checks.rows.find(([key]) => key === t('其他代理插件'))?.[2] || {};
        const kernel = checks.kernel?.selected;
        const summary = [kernel ? t('内核 {version}', { version: kernelVersion(kernel) }) : t('连接时下载内核'), firewallName(checks.env),
            ...(checks.env?.firewall_tproxy ? [t('TProxy 可用')] : checks.env?.firewall_tun ? [t('TUN 可用')] : []), checks.env && !checks.env.dns_issue && t('DNS 可以接管')].filter(Boolean).join(' · ');
        const rows = environmentRows(checks.rows);
        rows.hidden = true;
        const more = u.button(t('详情'), () => {
            rows.hidden = !rows.hidden;
            more.replaceChildren(rows.hidden ? t('详情') : t('收起'), icon(rows.hidden ? 'chevron' : 'up', 12, 2));
            more.setAttribute('aria-expanded', String(!rows.hidden));
        }, 'ow-link');
        more.append(icon('chevron', 12, 2));
        more.setAttribute('aria-expanded', 'false');
        fill(body,
            u.h('div', { class: 'ow-option ow-setup-verdict' }, u.h('span', { class: 'ow-verdict' + (ok ? '' : ' is-warn') }, icon(ok ? 'check' : 'alert', 18, 2)),
                u.h('span', {}, u.h('strong', {}, ok ? t('运行环境正常') : t('运行环境需要处理')), u.h('small', {}, summary)), more),
            rows,
            plugins.length > 0 && u.h('div', { class: 'ow-banner', 'data-tone': 'warning' }, u.h('span', { class: 'ow-banner-text' }, t('启动时会自动停用其他代理插件（{plugins}），避免两个插件同时接管流量；它们的设置不变。', { plugins: plugins.join(t('、')) }))),
            manual.length > 0 && u.h('div', { class: 'ow-banner', 'data-tone': 'warning' }, u.h('span', { class: 'ow-banner-text' }, t('启动前需要手动处理其他代理留下的设置：{items}', { items: manual.join(t('、')) }))),
            u.h('p', { class: 'ow-hint' }, t('下一步添加订阅：登录服务商、粘贴订阅链接或导入配置文件')),
            u.foot(u.button(t('取消'), () => d.close()), u.button(t('下一步'), subscription, 'ow-primary')),
        );
    }
    // Step 2: signing in to a provider comes first; a link and a file sit under it.
    function subscription() {
        const others = () => u.h('div', { class: 'ow-stack ow-other-ways' },
            u.h('div', { class: 'ow-or' }, t('或者')),
            way('link', t('粘贴订阅链接'), t('Clash、sing-box 或 v2ray 分享链接'), linkStep),
            way('file', t('导入配置文件'), t('YAML 或 JSON，不超过 8 MiB'), fileStep));
        login(lasting, d, body, {
            head: ({ at, name, back, description }) => step(2, at === 1 ? t('添加订阅') : t('添加订阅 · {step}', { step: name }), back || (at === 1 ? environment : null), description),
            done: async ({ chosen, sources }) => {
                const id = chosen || sources[0];
                if (!id) return d.close();
                if (!chosen && !(await importSource(lasting, id, '', undefined, undefined, undefined, undefined, d))) return;
                importLater(u, sources.filter((x) => x !== id));
                return imported(id);
            },
            extra: others,
        });
    }
    function way(mark, title, line, open) {
        const b = u.h('button', { type: 'button', class: 'ow-option ow-way' }, u.h('span', { class: 'ow-avatar' }, icon(mark, 16)),
            u.h('span', {}, u.h('strong', {}, title), u.h('small', {}, line)), icon('right', 16, 2));
        b.addEventListener('click', open);
        return b;
    }
    async function add(config, content) {
        await write(u, 'configure', { config });
        changed = true;
        if (await importSource(lasting, config.id, content, undefined, undefined, undefined, undefined, d)) await imported(config.id);
    }
    const linkID = 'src-' + ids(), fileID = 'src-' + ids();
    function linkStep() {
        step(2, t('添加订阅 · 订阅链接'), subscription);
        const link = input(u, { type: 'url', required: true, placeholder: t('https://… 或分享链接'), autocomplete: 'off', class: 'ow-mono' });
        const name = input(u, { type: 'text', maxlength: 128, placeholder: t('留空则用订阅名或域名') });
        body.replaceChildren(form(u, [field(u, t('订阅链接'), link), field(u, t('名称'), name)], t('导入'), async () => {
            const address = new URL(link.value.trim());
            await add({ id: linkID, kind: 'external', name: name.value.trim(), url: address.href }, '');
        }, { cancel: u.button(t('取消'), () => d.close()) }));
        link.focus();
    }
    function fileStep() {
        step(2, t('添加订阅 · 配置文件'), subscription);
        const name = input(u, { type: 'text', maxlength: 128, placeholder: t('留空则用文件名') });
        let submit;
        const f = filePicker(u, (item) => { if (submit) submit.disabled = !item; });
        const body2 = form(u, [f.node, field(u, t('名称'), name)], t('导入'), async () => {
            const content = await f.text();
            const named = name.value.trim() || (f.input.files[0]?.name || t('本地配置')).replace(/\.[^.]*$/, '');
            await add({ id: fileID, kind: 'file', name: named.slice(0, 128) }, content);
        }, { cancel: u.button(t('取消'), () => d.close()) });
        submit = body2.querySelector('.ow-primary');
        submit.disabled = true;
        body.replaceChildren(body2);
    }
    // Step 3, imported: say what connecting does, then let the person decide.
    async function imported(source) {
        changed = true;
        step(3, tc('step', '连接'));
        const [s, kernel, devices] = await Promise.all([
            read(lasting, 'status', { source }).catch(() => null),
            u.rpc('kernel_read', { action: 'status' }).catch(() => ({})),
            u.rpc('devices').catch(() => ({ items: [] })),
        ]);
        const { saved } = await u.rpc('status');
        const mode = modeNames.find(([id]) => id === saved.mode)?.[1] || t('智能');
        body.replaceChildren(
            u.h('div', { class: 'ow-setup-result' },
                u.h('span', { class: 'ow-success-mark' }, icon('check', 22, 2)),
                u.h('strong', {}, t('已导入 {name}', { name: s?.name || untitled })),
                u.h('small', { class: 'ow-num' }, [t('{n} 个节点', { n: s?.node_count ?? 0 }), t('规则已就绪'), kernel.selected ? t('内核 {version}', { version: kernelVersion(kernel.selected) }) : t('连接时下载内核')].join(' · '))),
            u.h('div', { class: 'ow-list ow-kv-list' },
                u.h('div', { class: 'ow-kv' }, u.h('span', { class: 'ow-label' }, u.h('span', {}, t('代理模式')), u.h('small', {}, saved.mode === 'global' ? t('全部流量走代理') : t('大陆网站直连，其余走代理'))), u.h('span', { class: 'ow-kv-value' }, mode)),
                u.h('div', { class: 'ow-kv' }, u.h('span', { class: 'ow-label' }, u.h('span', {}, t('局域网设备')), u.h('small', {}, saved.policy?.default_direct ? t('新设备默认直连') : t('新设备默认走代理'))), u.h('span', { class: 'ow-kv-value ow-num' }, t('{n} 台', { n: devices.items?.length ?? 0 })))),
            u.foot(u.button(t('稍后'), () => d.close()), u.button(t('现在连接'), () => connect(), 'ow-primary')),
        );
        body.querySelector('.ow-primary')?.focus();
    }
    // Connecting: the same steps as the home page's status. Closing the setup leaves it connecting.
    // A step that fails stops the spinners and says why at the top, with 重试; the setup says it is
    // connected only once the proxy runs.
    async function connect() {
        const row = (text) => {
            const mark = u.h('span', { class: 'ow-step-mark' }, u.h('span', { class: 'ow-spinner ow-sm' }));
            const note = u.h('small', { class: 'ow-num' });
            const line = u.h('div', { class: 'ow-step' }, mark, u.h('span', {}, text), note);
            const step = {
                row: line, note, finished: false,
                done(label) {
                    mark.replaceChildren(icon('check', 16, 2));
                    mark.dataset.done = '';
                    if (label) line.children[1].textContent = label;
                    note.textContent = '';
                    step.finished = true;
                },
                fail() {
                    mark.replaceChildren(icon('alert', 16, 2));
                    mark.dataset.failed = '';
                    note.textContent = '';
                },
                stop() {
                    mark.replaceChildren(u.h('i', { class: 'ow-dot' }));
                    note.textContent = '';
                },
            };
            return step;
        };
        const kernelStep = row(t('内核已就绪')), configStep = row(t('配置已生成')), takeover = row(t('接管流量'));
        const heading = u.h('strong', {}, t('正在连接'));
        const foot = u.foot(u.button(t('在后台继续'), () => d.close()));
        body.replaceChildren(
            u.h('div', { class: 'ow-setup-result' }, u.h('span', { class: 'ow-setup-power' }, icon('power', 24, 1.8)), heading),
            u.h('div', { class: 'ow-list ow-step-list' }, kernelStep.row, configStep.row, takeover.row),
            foot,
        );
        try {
            let kernel = await u.rpc('kernel_read', { action: 'status' });
            if (!kernel.selected) {
                kernelStep.row.children[1].textContent = t('正在下载内核');
                kernel = await installLatest(lasting, new EventTarget());
            }
            kernelStep.done(t('内核已就绪'));
            await u.write((saved) => u.run('start', { revision: saved.revision }));
            configStep.done();
            let st = null;
            for (let tries = 0; d.open && tries < 180; tries++) {
                st = await u.rpc('status');
                if (st.phase === 'running') break;
                if ((st.error && st.phase !== 'starting') || ['fail_open', 'protected', 'release_failed'].includes(st.phase))
                    throw new Error(st.error || t('代理没有接管流量'));
                takeover.note.textContent = st.confirmation_seconds > 0 ? t('确认中 {n} 秒', { n: st.confirmation_seconds }) : '';
                await new Promise((resolve) => setTimeout(resolve, 1000));
            }
            if (!d.open) return;
            if (st?.phase !== 'running') throw new Error(t('代理还没有接管流量，可以稍后在首页查看'));
            takeover.done();
        } catch (e) {
            if (!d.open || e.name === 'AbortError') return;
            const steps = [kernelStep, configStep, takeover].filter((x) => !x.finished);
            steps[0]?.fail();
            for (const x of steps.slice(1)) x.stop();
            heading.textContent = t('没有连上');
            foot.replaceChildren(u.button(t('关闭'), () => d.close()), u.button(t('重试'), () => connect(), 'ow-primary'));
            u.notify(diagnosticMessage(e.message), 'error', null, d);
            return;
        }
        await checked();
    }
    // Connected: one check of what the house reaches, then back to the home page.
    async function checked() {
        const rows = new Map(probeNames.map(([key, name]) => {
            const value = u.h('span', { class: 'ow-latency ow-muted' }, u.h('span', { class: 'ow-spinner ow-sm' }));
            return [key, [u.h('div', { class: 'ow-kv' }, u.h('span', { class: 'ow-label' }, u.h('span', {}, name)), value), value]];
        }));
        const finish = u.button(t('完成'), () => d.close(), 'ow-primary');
        body.replaceChildren(
            u.h('div', { class: 'ow-setup-result' }, badge(u, t('已连接'), 'success'), u.h('strong', {}, t('全屋设备已经通过 OpenWeir 上网'))),
            u.h('div', { class: 'ow-list ow-kv-list' }, ...[...rows.values()].map(([line]) => line)),
            u.foot(finish),
        );
        finish.focus();
        try {
            const result = await u.run('health_check', {});
            for (const [key, [, value]] of rows) {
                const v = result?.[key];
                value.className = 'ow-badge';
                value.dataset.kind = v?.ok ? 'success' : 'error';
                value.replaceChildren(v?.ok ? v.delay_ms + ' ms' : t('超时'));
            }
        } catch (_) {
            for (const [, [, value]] of rows) value.replaceChildren('—');
        }
    }
    environment();
}
// The subscription's editor: its name and link; 恢复上一份快照 waits at the left and asks in the
// dialog's place. Which rules route, the subscription's own or a plan, is chosen on the rules page.
export async function editSource(u, s) {
    const name = input(u, { type: 'text', value: s.name || '', required: true, maxlength: 128 });
    const previousURL = s.kind === 'external' ? (await sourceURL(u, s.source)).url || '' : '';
    const url = input(u, { type: 'url', value: previousURL, required: true, placeholder: 'https://', autocomplete: 'off', class: 'ow-mono' });
    const fallback = input(u, { type: 'checkbox' });
    fallback.checked = !!s.local_fallback;
    const controls = [];
    if (s.kind !== 'platform') controls.push(field(u, t('名称'), name));
    if (s.kind === 'external') controls.push(field(u, t('订阅链接'), url));
    controls.push(u.h('label', { class: 'ow-check' }, fallback, t('可转换时允许使用本地分流')));
    const rollback = s.has_history && u.button(t('恢复上一份快照'), () => u.confirm(
        t('恢复上一份快照？'),
        t('「{name}」回到上次更新前的节点和规则；当前这一版另存为快照，可以再换回来。', { name: s.name || untitled }),
        t('恢复'),
        async () => {
            await write(u, 'rollback', { source: s.source });
            await u.refresh();
        },
        { tone: 'primary', within: dialog },
    ), 'ow-text');
    const dialog = u.dialog(s.kind === 'external' ? t('编辑名称和地址') : t('编辑名称'), form(u, controls, t('保存'), async () => {
        const preferences = {
            keep_user_agent: true,
            user_agent: '',
            ...(s.kind === 'platform' ? {} : { name: name.value.trim() }),
            allow_local_fallback: fallback.checked,
        };
        await write(u, 'preferences', { source: s.source, preferences });
        const nextURL = url.value.trim();
        // A changed link is verified by downloading it before it replaces the old one: the router
        // saves it only with the update it applies.
        if (s.kind === 'external' && nextURL !== previousURL && !(await importSource(u, s.source, '', undefined, undefined, { replacement_url: nextURL }, undefined, dialog))) return;
        dialog.close();
        await u.refresh();
    }, { secondary: rollback || null, cancel: u.button(t('取消'), () => dialog.close()) }));
}
// Deleting a subscription asks first: its nodes and history cannot be had back.
function removeSource(u, s) {
    return u.confirm(t('删除「{name}」？', { name: s.name || untitled }),
        t('它的 {n} 个节点、规则和历史快照会一起删掉，无法找回。', { n: s.node_count || 0 }),
        t('删除'),
        async () => {
            await write(u, 'revoke', { source: s.source });
            history.replaceState(history.state, '', '#subscriptions');
            await u.refresh();
        });
}
// 退出登录: the account's subscriptions and its sign-in leave the router; the one in use, if it was
// the account's, gives way to another.
export function logout(u, account, plans) {
    const current = u.status.intent?.source;
    const using = plans.find((p) => p.source === current);
    const next = using && (u.sources || []).find((s) => !s.revoked && s.ready && !plans.includes(s) && !s.login_required);
    const name = (s) => (s.name?.includes(' · ') ? s.name.slice(s.name.indexOf(' · ') + 3) : s.name || untitled);
    return u.confirm(t('退出「{account}」？', { account }),
        [t('这个账户的 {n} 份订阅和登录凭据会从路由器上移除，无法找回', { n: plans.length }),
            using && (next ? t('现在用的「{current}」会换成「{next}」', { current: name(using), next: next.name || untitled }) : t('现在用的「{current}」移除后没有可用的订阅', { current: name(using) })),
        ].filter(Boolean).join(t('；')) + t('。重新登录可以再取回。'),
        t('退出登录'),
        async () => {
            await write(u, 'logout', { source: plans[0].source });
            if (next) await u.write((saved) => u.run('source', { source: next.source, revision: saved.revision }));
            history.replaceState(history.state, '', '#subscriptions');
            await u.refresh();
        });
}
// 同时使用多个订阅: the subscriptions in use, the current one first, whose nodes join for the plans'
// groups and regions. A subscription joins or leaves; one always stays.
const usedSources = (u) => [u.status.intent?.source, ...(u.status.intent?.pool || [])].filter(Boolean);
export const combined = (u) => (u.status.intent?.pool || []).length > 0 || !!u.memory.combine;
async function useTogether(u, list) {
    await u.write((saved) => u.run('pool', { args: list, revision: saved.revision }));
    await u.refresh();
}
function toggleUsed(u, s) {
    const used = usedSources(u);
    if (used.length === 1 && used[0] === s.source) return u.toast(t('至少保留一个订阅'), '', { tone: 'error' });
    const next = used.includes(s.source) ? used.filter((x) => x !== s.source) : [...used, s.source];
    return useTogether(u, next);
}
const switchButton = (u, on, label, key, change) => {
    const b = u.button('', change, 'ow-switch');
    b.setAttribute('role', 'switch');
    b.setAttribute('aria-checked', String(on));
    b.setAttribute('aria-label', label);
    b.dataset.focusKey = key;
    return b;
};
function combineSwitch(u) {
    const on = combined(u);
    return kv(t('同时使用多个订阅'), on ? t('点订阅启用或停用，至少保留一个') : t('同时启用多个订阅，节点按地区合并'), switchButton(u, on, t('同时使用多个订阅'), 'combine', async () => {
        if (!on) {
            u.memory.combine = true;
            return u.refresh();
        }
        u.memory.combine = false;
        if ((u.status.intent?.pool || []).length) await useTogether(u, usedSources(u).slice(0, 1));
        else await u.refresh();
    }));
}
// 订阅自动更新, as in 设置: every subscription on the router's one interval.
export const autoUpdate = (prefs, on) => (on && !(prefs.update_hours > 0) ? { auto_update: true, update_hours: 6 } : { auto_update: on });
// 节点按延迟排序: a region's nodes on the home page and a subscription's here, fastest first.
function sortSwitch(u, prefs) {
    const on = prefs.sort_by_latency !== false;
    return kv(t('节点按延迟排序'), t('延迟低的在前'), switchButton(u, on, t('节点按延迟排序'), 'sort-latency', async () => {
        await u.run('save_network', { args: { sort_by_latency: !on } });
        await u.refresh();
    }));
}
// The refresh at a row's end: two arrows that turn while it updates.
export function refreshButton(u, label, run) {
    const b = u.button('', run, 'ow-icon-button ow-sm ow-refresh');
    b.append(icon('refresh', 15, 2));
    b.setAttribute('aria-label', label);
    b.dataset.action = 'update';
    return b;
}
// A row's menu also opens where the row is right-clicked.
export function contextMenu(row, trigger) {
    row.addEventListener('contextmenu', (e) => {
        if (e.target.closest('input, textarea, a')) return;
        e.preventDefault();
        trigger.openAt(e.clientX, e.clientY);
    });
}
// What a subscription is called: a provider's plan by its own name, a list of nodes added by hand
// as such.
const planName = (s) => (s.kind === 'platform' && s.name?.includes(' · ') ? s.name.slice(s.name.indexOf(' · ') + 3) : s.name || (handAdded(s) ? t('手动添加的节点') : untitled));
// A subscription's second line: what goes wrong, in words that say what to do, else its traffic and
// when it runs out, else when it was updated.
function sourceLine(u, s, canRefresh) {
    const expired = planExpired(s);
    const pending = !s.last_failure && canRefresh(s) ? s.pending_update : null;
    const plan = s.usage || s.plan;
    const used = plan ? (Number(plan.upload) || 0) + (Number(plan.download) || 0) : 0;
    const updated = when(s.updated_at);
    if (u.memory.importing?.has(s.source)) return [s.kind === 'file' ? t('正在导入…') : t('正在获取…')];
    if (s.login_required) return [t('登录已失效，重新登录后恢复更新'), 'warn'];
    if (expired) return [t('套餐已到期，续费后再更新'), 'warn'];
    if (s.last_failure) return [t('更新失败：{reason}', { reason: failureMessage(s.last_failure, s.last_provider, s.last_tls) }), 'warn'];
    if (pending) return [pendingUpdates[pending.code]?.text || t('自动更新取到了新版本，点更新查看'), 'warn'];
    if (s.suspended) return [t('套餐暂不可用，请到服务商处查看'), 'warn'];
    if (s.needs_refresh) return [s.kind === 'file' ? t('内核已切换，请重新导入原文件') : t('内核已切换，等待重新获取订阅'), 'warn'];
    if (plan) return [[plan.total > 0 ? t('已用 {used} / {total}', { used: bytes(used), total: bytes(plan.total) }) : t('已用 {used}', { used: bytes(used) }),
        plan.expireAt && t('{date} 到期', { date: day(plan.expireAt) })].filter(Boolean).join(' · ')];
    return [updated ? (s.kind === 'file' ? t('{time} 导入', { time: updated }) : t('{time} 更新', { time: updated })) : ''];
}
// The rows of subscriptions the 订阅 page and an account's page share, and 全部更新 over them.
export async function rowKit(u, sources) {
    // The catalog names the groups an update's review lists.
    const [prefs] = await Promise.all([u.rpc('network_preferences').catch(() => ({})), u.catalog().catch(() => null)]);
    const current = u.status.intent?.source;
    const combine = combined(u);
    const canRefresh = (s) => s.kind !== 'file' && !s.login_required && !handAdded(s);
    // Each row's way to show that it waits or updates, by subscription.
    const shown = new Map();
    const opened = (u.memory.opened ||= new Set());
    // The rows drawn again from what the router says of their subscriptions now.
    const redraw = async (s) => {
        const next = await read(u, 'status', { source: s.source }).catch(() => null);
        if (u.signal.aborted) return;
        if (!next || next.revoked || !next.source) return u.refresh();
        for (const list of [sources, u.sources]) {
            const at = list.findIndex((x) => x.source === s.source);
            if (at >= 0) list[at] = next;
        }
        u.memory.nodes?.delete(s.source);
        for (const el of document.querySelectorAll('.ow-sub[data-source="' + CSS.escape(s.source) + '"]')) el.replaceWith(sourceRow(next));
    };
    // An update that fails says so in a toast and on its row; one that needs a decision asks.
    const update = async (s, present) => {
        try {
            await importSource(u, s.source, '', null, undefined, undefined, present);
        } catch (e) {
            if (e.name === 'AbortError') throw e;
            if (!present) u.toast(t('「{name}」没有更新', { name: planName(s) }), e.message, { tone: 'error' });
            throw e;
        } finally {
            if (!u.signal.aborted) await redraw(s);
        }
    };
    // 全部更新: two at a time, the rows saying they wait or update and the button how far it got; what
    // failed ends in a toast with the reasons.
    const updateMany = async (list) => {
        const errors = [];
        const queue = list[Symbol.iterator]();
        const total = list.length;
        let done = 0;
        for (const s of list) shown.get(s.source)?.wait();
        const label = () => { updateAll.lastChild.textContent = t('正在更新 {done} / {total}', { done, total }); };
        label();
        let reviewDone = Promise.resolve();
        const present = (show) => {
            const next = reviewDone.then(() => !u.signal.aborted && show());
            reviewDone = next.catch(() => {});
            return next;
        };
        const worker = async () => {
            for (const s of queue) {
                if (u.signal.aborted) return;
                shown.get(s.source)?.busy();
                try {
                    await update(s, present);
                } catch (e) {
                    if (e.name === 'AbortError') return;
                    errors.push(t('{name}：{reason}', { name: planName(s), reason: e.message }));
                }
                done++;
                label();
            }
        };
        try {
            await Promise.all([worker(), worker()]);
        } finally {
            updateAll.lastChild.textContent = t('全部更新');
        }
        if (u.signal.aborted) return;
        if (errors.length) u.toast(t('{failed} 份订阅没有更新', { failed: errors.length }), errors.join(t('；')), { tone: 'error' });
        else u.toast(t('已全部更新'), t('{n} 份订阅', { n: total }));
    };
    const updateAll = u.button(t('全部更新'), () => updateMany(sources.filter(canRefresh)), 'ow-update-all');
    updateAll.replaceChildren(icon('refresh', 16), u.h('span', {}, t('全部更新')));
    updateAll.disabled = !sources.some(canRefresh);
    // Using a subscription: a click on its row. Several at once, the row joins or leaves them.
    const use = async (s) => {
        if (s.login_required) return u.go('subscriptions', 'login:' + s.source);
        if (combine) return toggleUsed(u, s);
        if (current === s.source) return;
        if (s.suspended || planExpired(s) || (!s.ready && s.kind === 'file')) return u.go('subscriptions', 'source:' + s.source);
        if (!s.ready && !(await importSource(u, s.source))) return;
        await u.write((saved) => u.run('source', { source: s.source, revision: saved.revision }));
        await u.refresh();
    };
    const usingOf = (s) => current === s.source || (u.status.intent.pool || []).includes(s.source);
    // 使用它的规则: the subscription in use, routed by its own rules.
    const ownRules = async (s) => {
        if (current !== s.source) await u.write((saved) => u.run('source', { source: s.source, revision: saved.revision }));
        await u.savePolicy((now) => ({ ...now, plan_id: 'subscription' }));
        u.go('rules');
    };
    const runUpdate = (s) => s.kind === 'file' ? reimport(u, s.source) : s.login_required ? u.go('subscriptions', 'login:' + s.source) : update(s).catch(() => {});
    // The menu a row and its details share, 测速 first.
    const items = (s, details) => {
        const renewal = planExpired(s) && /^https:\/\//.test(s.origin || '') ? s.origin : '';
        const isCurrent = current === s.source;
        const importing = !!u.memory.importing?.has(s.source);
        return [
            [t('测速'), () => testSource(u, s).then(() => redrawNodes(s)), { disabled: importing || !s.ready }],
            renewal ? [[t('续费'), icon('external', 12)], () => window.open(renewal + '/subscription?id=' + (s.plan?.id || ''), '_blank', 'noopener')]
                : s.pasted ? [t('导入更多节点…'), () => nodesDialog(u, s)]
                : s.kind === 'file' && !handAdded(s) ? [t('重新导入…'), () => reimport(u, s.source)]
                : s.login_required ? [t('重新登录…'), () => u.go('subscriptions', 'login:' + s.source)]
                : canRefresh(s) && [t('更新'), () => runUpdate(s), { disabled: importing }],
            !details && [t('详细信息'), () => u.go('subscriptions', 'source:' + s.source)],
            s.kind === 'external' && [t('复制订阅链接'), () => copyLink(u, s)],
            '-',
            s.kind !== 'platform' && [s.kind === 'external' ? t('编辑名称和地址…') : t('编辑名称…'), () => editSource(u, s), { disabled: importing }],
            [t('编辑覆写…'), () => overrideDialog(u, s)],
            !s.pasted && !handAdded(s) && [t('使用它的规则'), () => ownRules(s), { disabled: !s.ready || !!s.login_required }],
            !isCurrent && [t('加入节点池'), () => toggleUsed(u, s), { checked: usingOf(s), disabled: !usingOf(s) && (!s.ready || !!s.login_required || !!s.suspended || importing) }],
            s.kind !== 'platform' && '-',
            s.kind !== 'platform' && [t('删除…'), () => removeSource(u, s), { danger: !isCurrent, disabled: isCurrent, note: isCurrent ? t('使用中') : '' }],
        ];
    };
    // An open list of nodes drawn again after a test.
    const redrawNodes = async (s) => {
        for (const box of document.querySelectorAll('.ow-sub[data-source="' + CSS.escape(s.source) + '"] > .ow-sub-nodes:not([hidden])'))
            box.replaceChildren(nodeRows(u, s.source, await nodesOf(u, s.source), prefs.sort_by_latency !== false));
    };
    // A row: the arrow that opens its nodes, the name with how many nodes it has over its line, then
    // its refresh and ⋯, and a check while it is in use. A click uses it, a double click opens it.
    function sourceRow(s) {
        const title = planName(s);
        const [text, tone] = sourceLine(u, s, canRefresh);
        const line = u.h('small', { class: 'ow-sub-line', 'data-tone': tone || null }, text);
        const using = usingOf(s);
        const nodes = u.h('div', { class: 'ow-sub-nodes', hidden: !opened.has(s.source) });
        const fill = async () => {
            nodes.replaceChildren(u.h('p', { class: 'ow-muted ow-node-empty' }, u.h('span', { class: 'ow-spinner ow-sm' }), t('正在读取节点…')));
            try {
                nodes.replaceChildren(nodeRows(u, s.source, await nodesOf(u, s.source), prefs.sort_by_latency !== false));
            } catch (e) {
                if (e.name !== 'AbortError') nodes.replaceChildren(u.h('p', { class: 'ow-muted ow-node-empty' }, t('读不到节点：{reason}', { reason: diagnosticMessage(e.message) })));
            }
        };
        const disclose = u.h('button', { type: 'button', class: 'ow-disclose', 'aria-expanded': String(opened.has(s.source)), 'aria-label': opened.has(s.source) ? t('收起「{name}」的节点', { name: title }) : t('展开「{name}」的节点', { name: title }) }, icon('right', 14, 2));
        disclose.addEventListener('click', () => {
            const open = !opened.has(s.source);
            if (open) opened.add(s.source);
            else opened.delete(s.source);
            disclose.setAttribute('aria-expanded', String(open));
            disclose.setAttribute('aria-label', open ? t('收起「{name}」的节点', { name: title }) : t('展开「{name}」的节点', { name: title }));
            nodes.hidden = !open;
            if (open) fill();
        });
        if (opened.has(s.source)) fill();
        const main = u.h('button', { type: 'button', class: 'ow-sub-main', 'aria-pressed': String(using) },
            u.h('span', { class: 'ow-sub-title' }, u.h('strong', {}, title), u.h('small', { class: 'ow-num' }, t('{n} 个节点', { n: s.node_count || 0 }))), line);
        let pressed = null;
        main.addEventListener('click', (e) => {
            clearTimeout(pressed);
            if (e.detail > 1) return u.go('subscriptions', 'source:' + s.source);
            pressed = setTimeout(() => {
                if (!combine && current !== s.source && !s.login_required && s.ready && !s.suspended && !planExpired(s)) {
                    for (const mark of document.querySelectorAll('.ow-sub-check')) mark.replaceChildren();
                    check.replaceChildren(icon('check', 16, 2.4));
                }
                use(s).catch((err) => err.name !== 'AbortError' && u.toast(t('没有换成「{name}」', { name: title }), diagnosticMessage(err.message), { tone: 'error' }));
            }, 220);
        });
        const refresh = canRefresh(s) && refreshButton(u, t('更新「{name}」', { name: title }), () => {
            shown.get(s.source)?.busy();
            return update(s).catch(() => {});
        });
        const more = u.menu(t('「{name}」的更多操作', { name: title }), () => items(s, false));
        const check = u.h('span', { class: 'ow-sub-check', role: 'img', 'aria-label': using ? t('使用中') : null }, using ? icon('check', 16, 2.4) : null);
        const row = u.h('div', { class: 'ow-sub-row' + (tone ? ' is-warn' : '') }, disclose, main, u.h('div', { class: 'ow-actions' }, refresh, more, check));
        contextMenu(row, more);
        shown.set(s.source, {
            wait() {
                line.textContent = t('等待更新');
                delete line.dataset.tone;
            },
            busy() {
                line.textContent = t('更新中…');
                delete line.dataset.tone;
                if (refresh) refresh.setAttribute('aria-busy', 'true');
            },
        });
        return u.h('div', { class: 'ow-sub', 'data-source': s.source, 'data-kind': s.kind }, row, nodes);
    }
    return { sourceRow, updateMany, updateAll, planName, canRefresh, prefs, items, update, use, ownRules };
}
// #subscriptions/source:<id>: a subscription's details, what it is on the left and its nodes on the
// right; 更新 and its menu at the top.
function sourcePage(u, kit, s) {
    const title = kit.planName(s);
    const current = u.status.intent?.source;
    const pooled = (u.status.intent?.pool || []).includes(s.source);
    const using = current === s.source || pooled;
    const [text, tone] = sourceLine(u, s, kit.canRefresh);
    const plan = s.usage || s.plan;
    const used = plan ? (Number(plan.upload) || 0) + (Number(plan.download) || 0) : 0;
    const share = plan?.total > 0 ? Math.min(1, used / plan.total) : 0;
    const back = u.h('a', { class: 'ow-button ow-sm ow-back-link', href: '#subscriptions' }, icon('back', 14, 2), t('订阅'));
    const update = kit.canRefresh(s) && u.button(t('更新'), () => kit.update(s).catch(() => {}));
    if (update) update.prepend(icon('refresh', 16));
    const more = u.menu(t('「{name}」的更多操作', { name: title }), () => kit.items(s, true));
    const head = u.h('div', { class: 'ow-page-head' },
        u.h('div', { class: 'ow-page-title' }, back, u.h('h1', {}, title),
            u.h('span', { class: 'ow-page-note ow-num' }, [t('{n} 个节点', { n: s.node_count || 0 }), using && t('使用中')].filter(Boolean).join(' · '))),
        actions(u, update, more));
    const fix = tone && (s.login_required ? u.button(t('重新登录…'), () => u.go('subscriptions', 'login:' + s.source))
        : s.kind === 'file' && !handAdded(s) ? u.button(t('重新导入…'), () => reimport(u, s.source))
        : kit.canRefresh(s) && !planExpired(s) && u.button(t('立即重试'), () => kit.update(s).catch(() => {})));
    const facts = [];
    const fact = (label, value, ...controls) => facts.push(u.h('div', { class: 'ow-kv' }, u.h('span', { class: 'ow-label' }, u.h('span', {}, label), value ? u.h('small', {}, value) : null), ...controls));
    if (plan) {
        const meter = plan.total > 0 && u.h('span', { class: 'ow-meter' + (share >= 0.9 ? ' bad' : share >= 0.8 ? ' warn' : ''), role: 'img', 'aria-label': t('已用 {percent}%', { percent: Math.round(share * 100) }) },
            u.h('i', { style: { width: (share * 100).toFixed(1) + '%' } }));
        fact(t('本期流量'), [plan.total > 0 ? bytes(used) + ' / ' + bytes(plan.total) : bytes(used), plan.expireAt && t('{date} 到期', { date: day(plan.expireAt) })].filter(Boolean).join(' · '), meter);
    }
    const origin = s.kind === 'platform' ? s.name?.split(' · ')[0] || hostOf(s.origin || '') : s.kind === 'external' ? t('订阅链接') : handAdded(s) ? t('手动添加') : s.pasted ? t('粘贴的节点') : t('本地文件');
    const copy = s.kind === 'external' && u.button(t('复制'), () => copyLink(u, s), 'ow-sm');
    const edit = s.kind === 'external' && u.button(t('编辑'), () => editSource(u, s), 'ow-sm');
    fact(t('来源'), s.kind === 'platform' ? [origin, s.account].filter(Boolean).join(' · ') : origin, ...(tone && edit ? [edit] : copy ? [copy] : []));
    if (s.kind === 'platform') facts.at(-1).append(u.h('a', { class: 'ow-button ow-sm', href: accountLink([s]) }, t('账户')));
    fact(s.kind === 'file' ? t('导入于') : t('更新于'), s.updated_at ? date(s.updated_at) : '—');
    if (current !== s.source) {
        const pool = u.button('', () => toggleUsed(u, s), 'ow-switch');
        pool.setAttribute('role', 'switch');
        pool.setAttribute('aria-checked', String(pooled));
        pool.setAttribute('aria-label', t('加入节点池'));
        pool.disabled = !pooled && (!s.ready || !!s.login_required || !!s.suspended);
        fact(t('加入节点池'), t('方案里的策略组也能用它的节点'), pool);
    }
    const overridden = !!u.status.intent?.policy?.overrides?.[s.source];
    const link = (label, value, run) => {
        const b = u.h('button', { type: 'button', class: 'ow-kv ow-kv-link' }, u.h('span', { class: 'ow-label' }, u.h('span', {}, label)), value ? u.h('span', { class: 'ow-kv-value' }, value) : null, icon('right', 14, 2));
        b.addEventListener('click', run);
        return b;
    };
    const left = u.h('div', { class: 'ow-stack ow-source-info' },
        tone && u.h('div', { class: 'ow-banner', 'data-tone': 'warning', role: 'status' }, u.h('span', { class: 'ow-banner-text' }, text), fix || null),
        u.h('div', { class: 'ow-list ow-kv-list' }, ...facts),
        u.h('div', { class: 'ow-list ow-kv-list' },
            link(t('编辑覆写'), overridden ? t('已设置') : t('未设置'), () => overrideDialog(u, s)),
            !s.pasted && !handAdded(s) && s.ready && link(t('使用它的规则'), '', () => kit.ownRules(s).catch((e) => e.name !== 'AbortError' && u.toast(t('没有换成它的规则'), diagnosticMessage(e.message), { tone: 'error' })))),
        noticeSummary(s.notices) && u.h('details', { class: 'ow-notices' }, u.h('summary', {}, noticeSummary(s.notices).split(' · ')[0], icon('right', 14, 2)), review(u, s)));
    const search = u.h('input', { type: 'search', placeholder: t('搜索这个订阅里的节点'), 'aria-label': t('搜索这个订阅里的节点') });
    const list = u.h('div', { class: 'ow-list ow-node-list' });
    const test = u.button(t('测速'), async () => {
        await testSource(u, s);
        draw(await nodesOf(u, s.source));
    }, 'ow-sm');
    test.prepend(icon('gauge', 14));
    test.disabled = !s.ready;
    let data = null;
    const draw = (next) => {
        data = next;
        const q = search.value.trim().toLocaleLowerCase();
        const matched = q ? { ...data, list: data.list.filter((n) => [n.name, protocolNames[n.protocol] || n.protocol, regionOf(n.name, n.id)?.name || ''].some((x) => String(x).toLocaleLowerCase().includes(q))) } : data;
        list.replaceChildren(nodeRows(u, s.source, matched, kit.prefs.sort_by_latency !== false));
    };
    search.addEventListener('input', () => data && draw(data));
    list.replaceChildren(u.h('p', { class: 'ow-muted ow-node-empty' }, u.h('span', { class: 'ow-spinner ow-sm' }), t('正在读取节点…')));
    nodesOf(u, s.source, true).then(draw, (e) => e.name !== 'AbortError' && list.replaceChildren(u.h('p', { class: 'ow-muted ow-node-empty' }, t('读不到节点：{reason}', { reason: diagnosticMessage(e.message) }))));
    const right = u.h('div', { class: 'ow-stack ow-source-nodes' }, u.h('div', { class: 'ow-toolbar' }, u.h('label', { class: 'ow-search' }, icon('search', 15), search), test), list);
    return u.h('div', { class: 'ow-stack ow-source-page' }, head, u.h('div', { class: 'ow-source-body' }, left, right));
}
// 添加: a link and a name on the left; signing in, a file, share links and a node by hand on the right.
function addPage(u) {
    const link = input(u, { type: 'url', required: true, placeholder: 'https://', autocomplete: 'off', class: 'ow-mono' });
    const name = input(u, { type: 'text', maxlength: 128, placeholder: t('可选') });
    const id = 'src-' + ids();
    const back = u.h('a', { class: 'ow-button ow-sm ow-back-link', href: '#subscriptions' }, icon('back', 14, 2), t('订阅'));
    const head = u.h('div', { class: 'ow-page-head' }, u.h('div', { class: 'ow-page-title' }, back, u.h('h1', {}, t('添加订阅'))));
    const leave = () => history.replaceState(history.state, '', '#subscriptions');
    const linkForm = form(u, [field(u, t('订阅链接'), link), field(u, t('名称'), name)], t('添加'), async () => {
        await saveNewSource(u, { id, name: name.value.trim(), kind: 'external', url: link.value.trim() }, '', leave);
    });
    const way = (mark, label, run, chevron = false) => {
        const b = u.h('button', { type: 'button', class: 'ow-kv ow-kv-link' }, u.h('span', { class: 'ow-way-mark' }, icon(mark, 16)), u.h('span', { class: 'ow-label' }, u.h('span', {}, label)), chevron ? icon('right', 14, 2) : null);
        b.addEventListener('click', run);
        return b;
    };
    const body = u.h('div', { class: 'ow-source-body' },
        u.h('div', { class: 'ow-stack' }, u.h('div', { class: 'ow-card ow-form-card' }, linkForm)),
        u.h('div', { class: 'ow-stack' },
            u.h('div', { class: 'ow-list ow-kv-list' },
                way('user', t('登录服务商'), () => {
                    u.memory.signin = { ...u.memory.signin, open: true };
                    u.go('subscriptions');
                }, true),
                way('file', t('导入文件…'), () => importFile(u, leave)),
                way('layers', t('导入节点…'), () => nodesDialog(u))),
            u.h('h3', { class: 'ow-account-label' }, t('节点')),
            u.h('div', { class: 'ow-list ow-kv-list ow-protocols' }, ...protocols.map((p) => way('server', p.label, () => u.go('subscriptions', 'new:' + p.id), true)))));
    u.afterRender = () => link.focus({ preventScroll: true });
    return u.h('div', { class: 'ow-stack ow-add-page' }, head, body);
}
// 导入文件…: the file chooser, then the import under the file's name.
function importFile(u, leave) {
    const f = fileControl(u);
    f.input.addEventListener('change', async () => {
        const item = f.input.files[0];
        if (!item) return;
        try {
            const content = await f.text();
            const named = item.name.replace(/\.[^.]*$/, '') || t('本地文件');
            await saveNewSource(u, { id: 'src-' + ids(), name: named.slice(0, 128), kind: 'file' }, content, leave);
        } catch (e) {
            if (e.name !== 'AbortError') u.toast(t('没有导入「{name}」', { name: item.name }), e.message, { tone: 'error' });
        }
    });
    f.input.click();
}
// 订阅: the providers' accounts each with its subscriptions, then every other subscription, then
// the overrides. #subscriptions/<detail> opens an account, a subscription, a node or 添加.
export async function subscriptions(u) {
    const live = (u.sources || []).filter((s) => !s.revoked);
    const sources = live.filter((s) => s.kind !== 'platform');
    const accounts = accountsOf(live.filter((s) => s.kind === 'platform'));
    let detail = u.detail;
    if (detail.startsWith('node:') || detail.startsWith('new:')) {
        const page = await nodePage(u, detail);
        if (page) return page;
        detail = decodeURIComponent(location.hash.split('/')[1] || '');
    }
    const kit = await rowKit(u, live);
    if (detail.startsWith('account:')) {
        const plans = accounts.find((list) => list.some((s) => s.source === detail.slice(8)));
        if (plans) return accountPage(u, kit, plans);
    }
    if (detail.startsWith('source:')) {
        const s = live.find((x) => x.source === detail.slice(7));
        if (s) return sourcePage(u, kit, s);
    }
    if (detail === 'add' || detail === 'link') return addPage(u);
    if (detail && !detail.startsWith('login:')) history.replaceState(history.state, '', '#subscriptions');
    const section = (title, ...lists) => u.h('section', { class: 'ow-source-group', 'aria-label': title },
        u.h('div', { class: 'ow-source-group-head' }, u.h('strong', {}, title)), ...lists);
    const groups = [];
    if (accounts.length) groups.push(section(t('服务商'), ...accounts.map((plans) => accountSection(u, kit, plans))));
    if (sources.length) groups.push(section(t('订阅'), u.h('div', { class: 'ow-list' }, ...sources.map(kit.sourceRow))));
    // 全局覆写: one YAML merged into every subscription, before each one's own.
    const global = u.status.intent?.policy?.override || '';
    const lines = global.split('\n').filter((l) => l.trim() && !l.trim().startsWith('#')).length;
    const globalRow = kv(t('全局覆写'), lines ? t('已设置 {n} 行', { n: lines }) : t('未设置'), u.button(t('编辑'), () => overrideDialog(u, null), 'ow-sm'));
    if (live.length || global) groups.push(section(t('覆写'), u.h('div', { class: 'ow-list ow-kv-list' }, globalRow)));
    // Signing in to a provider opens its steps at the top of the page.
    const slot = u.h('div', { class: 'ow-signin-slot' });
    const add = u.button(t('添加'), () => u.go('subscriptions', 'add'), 'ow-primary');
    add.prepend(icon('plus', 16));
    add.dataset.focusKey = 'add-source';
    const empty = !live.length && u.h('p', { class: 'ow-empty-line' }, t('还没有订阅'), ' ', u.button(t('添加订阅'), () => u.go('subscriptions', 'add'), 'ow-link'));
    const signIn = (start = null) => signInCard(u, slot, { first: !live.length, start, hide: [empty].filter(Boolean) });
    const toolbar = u.h('div', { class: 'ow-page-head' },
        u.h('div', { class: 'ow-page-title' }, u.h('h1', {}, t('订阅'))),
        actions(u, live.length ? kit.updateAll : null, add));
    const body = u.h('div', { class: 'ow-stack ow-sources-page' },
        toolbar,
        slot,
        live.length > 0 && u.h('div', { class: 'ow-list ow-combine' }, live.length > 1 && combineSwitch(u), sortSwitch(u, kit.prefs)),
        empty || u.h('div', { class: 'ow-source-groups' }, ...groups));
    // #subscriptions/login:<subscription> signs its account in again.
    const relogin = detail.startsWith('login:') && live.find((s) => s.source === detail.slice(6));
    if (relogin) u.afterRender = () => {
        history.replaceState(history.state, '', '#subscriptions');
        signIn(signInAgain(relogin));
    };
    else if (u.memory.signin?.open) u.afterRender = () => signIn();
    return body;
}
// 复制订阅链接: the link carries the provider's credential, so it is read only when asked for.
async function copyLink(u, s) {
    const { url } = await sourceURL(u, s.source);
    try {
        await navigator.clipboard.writeText(url);
        u.toast(t('已复制订阅链接'));
    } catch (_) {
        const area = u.h('textarea', { 'aria-label': t('订阅链接'), readonly: true, class: 'ow-mono' }, url);
        u.dialog(t('复制订阅链接'), area);
        area.select();
    }
}
// 导入节点: share links, one a line, recognised as they are typed; the first line that is not one
// is marked, and 导入 waits until it is fixed. For a pasted source, the links add to those it has.
export function nodesDialog(u, s = null) {
    const name = input(u, { type: 'text', maxlength: 128, value: s?.name || t('我的节点') });
    const area = u.h('textarea', { class: 'ow-mono ow-links', rows: 6, spellcheck: false, 'aria-label': t('分享链接'), placeholder: 'vless://…' });
    const hint = u.h('small', { class: 'ow-hint' });
    const problem = u.h('small', { class: 'ow-field-error', role: 'alert' });
    const lines = () => [...new Set(area.value.split(/\r?\n/).map((l) => l.trim()).filter(Boolean))];
    // The schemes subconv reads; what follows them is checked when the router imports them.
    const valid = (l) => /^(vless|vmess|trojan|trojan-go|ss|ssr|hysteria2|hy2|hysteria|tuic|anytls|naive\+https|naive\+quic|socks|socks5|http|https|wireguard|wg|ssh|snell|mieru|nowhere):\/\/\S/i.test(l);
    let submit;
    const check = () => {
        const list = lines();
        const at = area.value.split(/\r?\n/).findIndex((l) => l.trim() && !valid(l.trim()));
        problem.textContent = at >= 0 ? t('第 {n} 行无效：不是支持的分享链接', { n: at + 1 }) : '';
        area.toggleAttribute('aria-invalid', at >= 0);
        hint.replaceChildren(t('每行一个；支持 vless、vmess、trojan、ss、hysteria2、tuic、anytls 等'), ...(list.length && at < 0 ? [' · ', u.h('strong', {}, t('识别出 {n} 个节点', { n: list.length }))] : []));
        if (submit) {
            submit.disabled = !list.length || at >= 0;
            submit.textContent = list.length && at < 0 ? t('导入 {n} 个节点', { n: list.length }) : t('导入');
        }
    };
    area.addEventListener('input', check);
    const controls = [
        ...(s ? [] : [field(u, t('名称'), name)]),
        u.h('label', { class: 'ow-field' }, u.h('span', {}, t('分享链接')), area, problem, hint),
    ];
    const body = form(u, controls, t('导入'), async () => {
        const added = lines();
        if (s) {
            const { url: before } = await sourceURL(u, s.source);
            const links = [...new Set([...(before || '').split('\n').map((l) => l.trim()).filter(Boolean), ...added])].join('\n');
            if (!(await importSource(u, s.source, links, undefined, undefined, undefined, undefined, d))) return;
            await write(u, 'preferences', { source: s.source, preferences: { keep_user_agent: true, user_agent: '', allow_local_fallback: !!s.local_fallback, links } });
            d.close();
            return u.refresh();
        }
        const links = added.join('\n');
        await saveNewSource(u, { id: 'src-' + ids(), name: name.value.trim() || t('我的节点'), kind: 'file', pasted: true, links }, links, () => {
            d.close();
            history.replaceState(history.state, '', '#subscriptions');
        });
    }, { cancel: u.button(t('取消'), () => d.close()) });
    submit = body.querySelector('.ow-primary');
    check();
    const d = u.dialog(s ? t('导入更多节点') : t('导入节点'), body, { size: 'l' });
    area.focus();
    return d;
}
// 编辑覆写…: one YAML, the subscription's own or the global one. The router checks it with the kernel
// before it is kept; an error leaves the editor open, the line marked.
export function overrideDialog(u, s) {
    const policy = u.status.intent?.policy || {};
    const before = s ? policy.overrides?.[s.source] || '' : policy.override || '';
    const sample = (s ? [t('# 合并进订阅后再运行'), '# prepend-rules:', '#   - DOMAIN-SUFFIX,intranet.example,DIRECT'] : [t('# 对所有订阅生效，在各订阅自己的覆写之前合并'), t('# 例如统一改 DNS：'), '# dns:', '#   nameserver:', '#     - https://dns.example/dns-query']).join('\n') + '\n';
    const area = u.h('textarea', { class: 'ow-mono ow-yaml', rows: 12, spellcheck: false, wrap: 'off', 'aria-label': t('覆写') }, before);
    if (!before) area.placeholder = sample;
    const problem = u.h('small', { class: 'ow-field-error', role: 'alert' });
    const hint = u.h('small', { class: 'ow-hint' }, s ? t('YAML：全局覆写先合并，再合并这一段。保存前由内核检查') : t('YAML：保存前由内核检查，用到每一份订阅上'));
    area.addEventListener('input', () => {
        problem.textContent = '';
        area.removeAttribute('aria-invalid');
    });
    const save = async (text) => {
        problem.textContent = '';
        area.removeAttribute('aria-invalid');
        try {
            await u.savePolicy((p) => {
                if (s) {
                    const next = { ...(p.overrides || {}) };
                    if (text.trim()) next[s.source] = text;
                    else delete next[s.source];
                    return { ...p, overrides: Object.keys(next).length ? next : undefined };
                }
                return { ...p, override: text.trim() ? text : undefined };
            });
        } catch (e) {
            if (e.name === 'AbortError') throw e;
            problem.textContent = overrideMessage(e.message);
            area.setAttribute('aria-invalid', 'true');
            return false;
        }
        d.close();
        await u.refresh();
    };
    const clear = s && before && u.button(t('清除覆写'), () => u.confirm(t('清除「{name}」的覆写？', { name: s.name || untitled }), t('这份订阅不再合并自己的覆写，全局覆写照常。'), t('清除'), () => save(''), { within: d }), 'ow-text ow-quiet-danger');
    const body = form(u, [u.h('label', { class: 'ow-field' }, area, problem, hint)], t('保存'), () => save(area.value), { secondary: clear || null, cancel: u.button(t('取消'), () => d.close()) });
    const d = u.dialog(s ? t('编辑「{name}」的覆写', { name: s.name || untitled }) : t('编辑全局覆写'), body, { size: 'l', description: s ? t('运行前合并进这份订阅') : t('对所有订阅生效') });
    area.focus();
    return d;
}
// What the router said of an override it could not use, with its line.
export function overrideMessage(message) {
    const m = /^(override_[a-z_]+)(?: line (\d+))?$/.exec(message || '');
    if (!m) return diagnosticMessage(message);
    const why = {
        override_yaml: t('YAML 写法不对'),
        override_not_mapping: t('这里要写成「键: 值」'),
        override_not_list: t('这里要写成列表，每项一行，以「- 」开头'),
        override_router_key: t('这一项由路由器接管流量时使用，覆写不能改'),
        override_replaces_routing: t('规则、节点和策略组只能用 prepend- 或 append- 添加，不能整个替换'),
    }[m[1]] || diagnosticMessage(m[1]);
    return m[2] ? t('第 {n} 行：{reason}', { n: m[2], reason: why }) : why;
}
