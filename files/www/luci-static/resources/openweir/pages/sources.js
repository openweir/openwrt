import { bytes, tlsMessage, datetime, day, say, hush, attach, diagnosticMessage, providerErrors, icon, logo, emptyState, badge as statusBadge, modeNames } from '../dom.js';
import { installLatest } from './versions.js';
// Subscription secrets are submitted directly to rpcd and never enter a route, storage key or
// display label.
const formats = {
    openweir: 'OpenWeir YAML',
    'sing-box': 'sing-box JSON',
    clash: 'Clash YAML',
    uri: '节点链接',
    surge: 'Surge',
    loon: 'Loon',
    quantumultx: 'Quantumult X',
    shadowrocket: 'Shadowrocket',
    stash: 'Stash',
    surfboard: 'Surfboard',
    xray: 'Xray / V2Ray JSON',
    sip008: 'SIP008',
    ssd: 'SSD',
};
const kinds = { platform: '服务商账户', file: '本地文件', external: '链接订阅' };
const kindIcons = { platform: 'user', file: 'file', external: 'link' };
export const ids = () =>
    Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('');
export const actions = (u, ...children) => u.h('div', { class: 'ow-actions' }, ...children);
export const muted = (u, text) => u.h('span', { class: 'ow-muted' }, text);
export const badge = (u, text, kind) => statusBadge(text, kind);
export const field = (u, title, control, hint) =>
    u.h('label', { class: 'ow-field' }, u.h('span', {}, title), control, hint && u.h('small', {}, hint));
async function write(u, action, args) {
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
export const choice = (u, pairs, value, label) => {
    const select = u.h(
        'select',
        { 'aria-label': label },
        ...pairs.map(([v, name]) => u.h('option', { value: v }, name)),
    );
    select.value = value;
    return select;
};
export async function read(u, action, args = {}) {
    const result = await u.rpc('subscription_read', { action, args });
    if (result?.ok === false) throw new Error(result.error);
    return result?.data ?? result;
}
async function sourceURL(u, source) {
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
    if (text.slice(0, 10) === now.slice(0, 10)) return '今天 ' + text.slice(11, 16);
    return text.slice(0, 4) === now.slice(0, 4) ? text.slice(5, 16) : text.slice(0, 10);
}
// A form's controls, then its buttons at the foot: the submit, and before it another one when given.
export function form(u, controls, submitLabel, handler, { secondary = null } = {}) {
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
    body.append(secondary ? u.foot(secondary, submit) : u.foot(submit));
    body.addEventListener('submit', (event) => {
        event.preventDefault();
        if (!submit.disabled) submit.click();
    });
    return body;
}
// Asks before an action: 取消 on the left, the action on the right, red unless it can be undone.
export function confirm(u, title, content, label, handler, { tone = 'danger', description = '', size = '' } = {}) {
    const body = u.h('div', { class: 'ow-stack' }, content);
    const dialog = u.dialog(title, body, { description, size });
    let accepted = false;
    const finish = new Promise((resolve) => dialog.addEventListener('close', () => resolve(accepted), { once: true }));
    body.append(
        u.foot(
            u.button('取消', () => dialog.close()),
            u.button(
                label,
                async () => {
                    accepted = (await handler()) !== false;
                    dialog.close();
                },
                tone === 'danger' ? 'ow-danger' : 'ow-primary',
            ),
        ),
    );
    return finish;
}
const notices = {
    mihomo_protocol_unsupported: '当前内核无法使用该协议，请切换到支持它的版本',
    mihomo_capability_unknown: '选择内核后可确认此节点是否可用',
    mihomo_router_field_ignored: '路由器使用自身的监听、安全及网络设置，已忽略模板中的对应选项',
    mihomo_unsupported_rule: '这条规则无法转换为内核规则',
    mihomo_unsupported_rule_set: '该规则集无法被内核直接使用，请提供 YAML、text 或 MRS 格式',
    subconv_unsupported_proxy: '该节点的协议无法转换，已跳过',
    subconv_unsupported_option: '该节点有无法转换的选项，已跳过',
    subconv_unsupported_rule: '这条规则无法转换为内核规则，已跳过',
    subconv_unsupported_rule_set: '该规则集无法转换为内核规则集，已跳过',
    subconv_unknown_reference: '引用了不存在的节点或策略组，已跳过',
    subconv_empty_group: '策略组没有可用成员，已跳过',
    subconv_invalid_proxy: '节点配置无效（地址、端口或参数有误），已跳过',
    subconv_ignored_option: '已移除路由器不使用或内核不接受的选项，其余保留',
    subconv_renamed: '名称为空、重复或为保留名，已改名',
    subconv_unsupported_provider: '该节点提供方无法使用，已跳过',
    subconv_local_provider: '该提供方读取本机文件，只能使用已导入路由器的规则文件',
    subconv_unsupported_group: '该策略组类型无法使用，已跳过',
    subconv_template_unavailable: '暂时取不到内置分流规则，已按默认分流：大陆直连，其余走代理。订阅会在下次更新时重试；本地文件不会自动更新，请稍后重新导入',
    subconv_cyclic_reference: '策略组或前置代理形成循环，已移除其中一处引用',
    node_missing_credential: '节点缺少认证信息，已跳过',
    script: '订阅依赖脚本分流，路由器无法执行',
    provider_download_failed: '订阅模板已取得，但其中引用的节点文件或规则集下载失败。请检查路由器到规则提供方的网络，稍后重试',
    superseded: '已有更新的请求接手了此订阅，请查看最新任务的结果',
    unavailable_inventory: '模板未导出全部已授权节点',
    local_fallback_removes_rejection: '切换到本地分流会移除原拦截规则',
    unsupported_node: '节点或协议选项无法转换',
    invalid_credential: '节点的认证信息无效',
    nonstandard_snell_credential: 'Snell 缺少标准 psk 认证字段，此节点无法导入',
    provider_required: '订阅引用了尚未载入的节点提供方',
    provider_option_ignored: '路由器无法执行节点提供方的这一选项，已忽略',
    provider_option_unsafe: '节点提供方的这一选项会改动路由器自身的网络设置，已拒绝',
    dialer_proxy_unavailable: '该节点经由的前置代理不存在或已跳过，此节点也已跳过',
    dialer_proxy_cycle: '该节点的前置代理链会绕回自身，已跳过',
    rule_provider_custom_geo: '订阅使用自定义地理数据库，当前无法还原该条地理规则',
    rule_provider_reference_unavailable: '规则引用的提供方未载入，相关规则无法导入',
    unsupported_group: '策略组无法转换',
    source_mismatch: '来源与当前订阅不一致',
    rejection_removed: '会移除原有的拦截规则',
    routing_disappeared: '新版本没有分流规则和策略组',
    active_target_missing: '正在使用的节点或策略组在新版本中不存在',
};
// Why a subscription routes by the built-in rules (the profile's template.reason).
const templateReasons = {
    requested: () => '已选择内置规则',
    no_rules: () => '订阅未附带分流规则',
    no_match: () => '订阅规则缺少最终规则',
    dropped_rules: (t) => t.dropped + ' / ' + t.total + ' 条订阅规则无法使用',
};
function templateLine(t) {
    const reason = templateReasons[t.reason]?.(t);
    return ['内置分流规则', reason, '规则版本 ' + day(t.version), t.cached ? '暂用本机副本' : '']
        .filter(Boolean)
        .join(' · ');
}
function moreRows(u, body, rows, render, noun) {
    let offset = 0;
    const append = () => {
        for (const row of rows.slice(offset, offset + 24)) body.append(render(row));
        offset += 24;
        if (offset < rows.length) {
            const more = u.button('显示更多' + noun + '（剩余 ' + (rows.length - offset) + ' 项）', () => {
                more.remove();
                append();
            });
            body.append(more);
        }
    };
    append();
}
const templateWarnings = {
    OTHER: '服务商还报告了当前插件无法识别的模板提醒',
    NO_GROUP_NODES: '策略组没有可用节点，服务商已将出口设为直连',
    UNSUPPORTED_SOURCE_RULES: '规则集中的部分规则无法用此模板表达，服务商已跳过',
    GLOBAL_TEST_URL: '模板使用统一的测速地址',
    UNSUPPORTED_RULE: '服务商已跳过此模板无法表达的规则',
    NODE_SUBSCRIPTION_REQUIRED: '此模板引用独立的节点订阅，请确认所引用的节点已导入',
    UNSUPPORTED_GROUP: '故障转移组已导出为手动选择组',
    REJECT_CANDIDATE: '模板无法让用户选择拦截出口，服务商已从可选成员中移除该项',
    STATIC_REJECT: '策略组已按默认设置固定为拦截',
    NODE_LIST_ONLY: '模板只下发节点，未附带服务商的分流规则',
    CUSTOM_TEMPLATE: '自定义模板未引用服务商生成的策略组和分流规则',
    NATIVE_LINK_UNAVAILABLE: '部分节点缺少生成分享链接所需的信息',
    UNSUPPORTED_NODE_OPTIONS: '部分节点的协议选项无法用此模板表达',
    NAIVE_CERTIFICATE_TRUST: 'Naive 节点需要路由器信任服务端证书',
};
function failureMessage(code, provider, tls) {
    const cert = tlsMessage(tls);
    if (!provider || provider.code !== code || !['node', 'rule'].includes(provider.kind)) return cert || notices[code] || providerErrors[code] || diagnosticMessage(code);
    const http = /^provider_http_([1-5][0-9]{2})$/.exec(code);
    const label = provider.kind === 'rule' ? '规则提供方' : '节点提供方';
    const issue = [label, provider.file, http ? '返回 HTTP ' + http[1] : cert || providerErrors[code] || '引用文件读取失败'].filter(Boolean).join(' · ');
    const rows = provider.template_warnings ? noticeRows([{code:'platform_routing_warnings', at:provider.template_warnings}]) : [];
    return rows.length ? issue + '。模板提醒：' + rows.map(row => row.text).join('；') : issue;
}
// An update that an automatic refresh downloaded but did not apply (the source's pending_update),
// and the button on its card that runs the card's update to review it.
const pendingUpdates = {
    confirmation_required: { text: '自动更新发现变更待确认，确认前节点和规则保持不变', action: '查看并确认' },
    update_blocked: { text: '自动更新取到的新版本无法使用，已保留上次配置', action: '查看原因' },
};
function pendingMessage(pending) {
    const details = (pending.notices || []).map((code) => notices[code] || diagnosticMessage(code)).filter(Boolean).slice(0, 2);
    return [pendingUpdates[pending.code]?.text || '自动更新取到的新版本尚未应用', ...details].join(' · ');
}

function noticeRows(items) {
    // The service sends null rather than [] when there is nothing to report.
    return (items || []).flatMap((n) => {
        if (n.code !== 'platform_routing_warnings') {
            const detail = missingRejectRule(n) ? '此拦截规则引用的规则集未载入' : notices[n.code] || diagnosticMessage(n.code);
            return [{ count: 1, text: [n.at, n.resource, detail].filter(Boolean).join(' · ') }];
        }
        if (/^[0-9]+$/.test(n.at)) {
            return [{ count: Number(n.at), text: '服务商报告了 ' + n.at + ' 条模板提醒，仅提供了总数。' }];
        }
        return (n.at || '').split(',').map(item => {
            const [code, raw] = item.split('=');
            const count = Number(raw) || 1;
            return { count, text: (templateWarnings[code] || '服务商模板提醒') + (count > 1 ? '（' + count + ' 条）' : '') };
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
    return count + ' 条导入提醒' + (rows.length === 1 && !/^[0-9]+$/.test(warnings[0].at) ? ' · ' + rows[0].text : '');
}
// What an update changes: how many nodes it adds and removes, which groups it touches and which
// references it breaks, each opening to the names; then the notices it raised.
function review(u, result) {
    const changes = result?.changes;
    const body = u.h('div', { class: 'ow-review' });
    if (changes) {
        const lines = [
            ['新增节点', changes.added?.map((x) => x.name)],
            ['移除节点', changes.removed?.map((x) => x.name)],
            ['受影响的策略组', changes.affected_groups?.map((id) => u.name(id) || id)],
            ['引用已失效', changes.missing_active_targets?.map((id) => u.name(id) || id)],
        ];
        body.append(u.h('div', { class: 'ow-changes' }, ...lines.map(([key, values = []]) => {
            const head = [u.h('span', { class: 'ow-label' }, u.h('span', {}, key), values.length ? u.h('small', {}, values.slice(0, 3).join('、')) : null),
                u.h('span', { class: 'ow-num' }, String(values.length))];
            return values.length
                ? u.h('details', { class: 'ow-change' }, u.h('summary', {}, ...head, icon('right', 16)), u.h('p', {}, values.join('、')))
                : u.h('div', { class: 'ow-change' }, ...head);
        })));
    }
    const rows = noticeRows(result?.notices);
    if (rows.length) {
        const notes = u.h('div', { class: 'ow-review-notes' });
        moreRows(u, notes, rows, row => u.h('p', {}, row.text), '提醒');
        body.append(notes);
    }
    return body;
}
// With a feedback element the outcome is written there, beside the control that started it: a
// failure names it as shown so the page does not repeat it while it is on screen, and a blocked
// version opens its review in place. Without one, or while 全部更新 queues reviews (present), the
// review opens over the page. A change ({replacement_url, rules}) is a link or routing choice the
// update is read with: the router saves it with the update it applies, and only then.
export async function importSource(u, source, content, feedback, confirmation, change, present) {
    const previous = (u.sources || []).some((s) => s.source === source && s.ready);
    if (feedback) {
        feedback.hidden = false;
        feedback.textContent = content ? '正在导入…' : '正在更新…';
        delete feedback.dataset.tone;
    }
    try {
        const r = await write(u, 'refresh', {
            source,
            ...(content ? { content } : {}),
            ...(confirmation ? { confirm: confirmation } : {}),
            ...change,
        });
        if (u.signal.aborted) return false;
        if (r?.decision === 'confirmation_required') {
            if (feedback) feedback.textContent = '等待确认更改';
            // Applying can be undone from the snapshot, so it is the primary button, not a red one.
            const name = (u.sources || []).find((s) => s.source === source)?.name;
            const ask = () => confirm(
                u,
                '确认订阅变更',
                u.h('div', { class: 'ow-stack' },
                    r.notices?.some(missingRejectRule)
                        ? u.h('p', {class:'ow-warning'}, '此次变更会跳过拦截规则。原本由它拦截的流量会继续匹配其余规则和兜底出口。')
                        : null,
                    review(u, r),
                ),
                r.retains_routing ? '保留其余分流并应用' : '应用此版本',
                () => importSource(u, source, content, feedback, r.confirmation_id, change),
                {
                    tone: 'primary',
                    size: 'narrow',
                    description: r.retains_routing
                        ? '以下规则无法用于本次配置。确认后将跳过这些条目，保留其余分流规则和策略组。'
                        : (name ? name + ' 的' : '') + '新版本有变化，确认前节点和规则保持不变。',
                },
            );
            const ok = await (present ? present(ask) : ask());
            if (!ok && feedback) feedback.textContent = previous ? '已保留现有配置' : '已取消本次导入';
            return ok;
        }
        if (r?.decision !== 'ready') {
            const message = previous ? '已保留上次配置' : '此配置无法导入';
            if (feedback && !present) {
                feedback.replaceChildren(u.h('details', {}, u.h('summary', {}, message), review(u, r)));
                feedback.dataset.tone = 'error';
                return false;
            }
            if (feedback) feedback.textContent = message;
            const open = () => u.dialog(message, review(u, r));
            if (present) await present(() => new Promise(resolve => open().addEventListener('close', resolve, { once: true })));
            else open();
            return false;
        }
        if (feedback)
            feedback.replaceChildren(
                u.h('details', {}, u.h('summary', {}, ['更新完成', r.node_count + ' 个节点', noticeSummary(r.notices)].filter(Boolean).join(' · ')), review(u, r)),
            );
        return true;
    } catch (err) {
        const description = failureMessage(err.message, err.provider, err.tls);
        if (feedback) {
            feedback.textContent = '更新失败 · ' + description + (previous ? ' · 已保留上次配置' : '');
            feedback.dataset.tone = 'error';
        }
        const failure = description !== err.message ? new Error(description) : err;
        if (feedback) failure.shown = feedback;
        throw failure;
    }
}
async function chooseSource(u, s) {
    if (!s.ready && !(await importSource(u, s.source))) return;
    await u.run('source', { source: s.source });
    await u.refresh();
}
function agentField(u, agents, existing) {
    // Only the presets; a custom UA saved earlier stays selectable on that source.
    const choices = [...agents.map((x) => [x, x]), ...(existing?.custom_agent ? [['custom', '自定义 UA']] : [])];
    const selected = existing?.custom_agent ? 'custom' : existing?.agent || agents[0];
    const sel = choice(u, choices, selected, '订阅请求 UA');
    const custom = input(u, {
        type: 'text',
        maxlength: 256,
        placeholder: existing?.custom_agent ? '留空保留当前自定义 UA' : 'User-Agent',
        autocomplete: 'off',
        'aria-label': '自定义 UA',
    });
    const update = () => {
        custom.hidden = sel.value !== 'custom';
        custom.disabled = custom.hidden;
        custom.required = !custom.hidden && !existing?.custom_agent;
    };
    sel.addEventListener('change', update);
    update();
    return {
        node: u.h('div', { class: 'ow-stack' }, field(u, '订阅请求 UA', sel, '部分订阅按 UA 返回不同格式'), custom),
        values: () => ({
            user_agent: sel.value === 'custom' ? custom.value.trim() : sel.value,
            keep_user_agent: !!existing?.custom_agent && sel.value === 'custom' && !custom.value.trim(),
        }),
    };
}
function fileControl(u) {
    const f = input(u, {
        type: 'file',
        required: true,
        accept: '.json,.yml,.yaml,.txt,.conf,.ini,.list,.sub,text/plain',
        'aria-label': '选择配置文件',
    });
    return {
        input: f,
        node: field(u, '配置文件', f),
        text: async () => {
            const item = f.files[0];
            // rpcd/ubus can have a smaller transport limit than the importer.
            if (!item || item.size > 8 * 1024 * 1024) throw Error('请选择 8 MiB 以内的配置文件');
            return item.text();
        },
    };
}
export function reimport(u, source, feedback) {
    const f = fileControl(u);
    const dialog = u.dialog(
        '导入新文件',
        form(u, [f.node], '导入', async () => {
            const ok = await importSource(u, source, await f.text(), feedback);
            dialog.close();
            if (ok) await u.refresh();
        }),
    );
}
// A provider's mark: its site logo, or the first character of its name.
function providerLogo(u, p) {
    const fallback = Array.from(p.name || '服')[0];
    const mark = u.h('span', { class: 'ow-avatar ow-provider-logo', 'aria-hidden': 'true' }, fallback);
    if (p.logo && /^https:\/\//.test(p.logo)) {
        const img = u.h('img', { src: p.logo, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' });
        img.addEventListener('error', () => img.replaceWith(fallback), { once: true });
        mark.replaceChildren(img);
    }
    return mark;
}
const host = (url) => {
    try { return new URL(url).host; } catch { return url; }
};
// The provider login, in steps: pick a built-in provider (or type an address), sign in, then pick
// the plans to import. done(source), when given, takes over once a plan is imported; otherwise
// close() ends it. In the setup the list sits in its section (setup).
function login(u, mount, close, { done = null, setup = false } = {}) {
    let providers = null, failed = false, query = '';
    const added = new Set((u.sources || []).filter((s) => s.kind === 'platform' && !s.revoked && s.origin).map((s) => s.origin));
    const link = (text, fn) => u.button(text, fn, 'ow-link ow-center');
    async function fetchList() {
        providers = null;
        failed = false;
        choose();
        try {
            providers = (await u.run('providers', {}))?.providers || [];
        } catch (_) {
            failed = true;
        }
        choose();
    }
    function choose() {
        if (failed || (providers && !providers.length)) return manual(failed);
        if (!providers) {
            mount.replaceChildren(
                u.h('div', { class: 'ow-skeleton' }, u.h('i'), u.h('i'), u.h('i'), u.h('i')),
                u.h('p', { class: 'ow-loading' }, u.h('span', { class: 'ow-spinner' }), '正在获取服务商列表…'),
                link('手动输入服务商地址', () => manual(false)),
            );
            return;
        }
        const grid = u.h('div', { class: 'ow-providers' + (setup ? ' ow-providers-wide' : '') });
        const draw = () => grid.replaceChildren(...providers
            .filter((p) => !query || (p.name + ' ' + p.url).toLowerCase().includes(query))
            .map((p) => {
                const origin = new URL(p.url).origin, done = added.has(origin);
                const card = u.button('', () => verify(origin, p), 'ow-provider');
                card.append(providerLogo(u, p), u.h('strong', {}, p.name), u.h('small', { class: done ? '' : 'ow-mono' }, done ? '已添加' : host(p.url)));
                card.disabled = done;
                card.setAttribute('aria-label', p.name + (done ? '（已添加）' : '，' + host(p.url)));
                return card;
            }));
        draw();
        const search = !setup && providers.length > 4
            ? u.h('input', { type: 'search', placeholder: '搜索服务商', 'aria-label': '搜索服务商', value: query })
            : null;
        search?.addEventListener('input', () => { query = search.value.trim().toLowerCase(); draw(); });
        const manualLink = link('手动输入服务商地址', () => manual(false));
        mount.replaceChildren(
            ...(search ? [search] : []),
            grid,
            setup ? u.h('div', { class: 'ow-row' }, u.h('span', { class: 'ow-hint' }, '选中后用邮箱和密码登录，再选套餐'), manualLink) : manualLink,
        );
    }
    // An address the list does not have: checked to be an OpenWeir provider before signing in.
    function manual(failure) {
        const origin = input(u, { type: 'url', required: true, placeholder: 'https://panel.example.com', autocomplete: 'url' });
        const retry = u.button('重试', fetchList);
        mount.replaceChildren(
            ...(failure ? [u.h('div', { class: 'ow-banner ow-sm', 'data-tone': 'error' }, u.h('span', { class: 'ow-banner-text' }, '服务商列表暂时获取不到，可以手动填写地址'), retry)] : []),
            form(u, [field(u, '服务商地址', origin, failure ? '' : '服务商的网站或面板地址')], '验证服务商', async () => {
                const url = new URL(origin.value.trim());
                if (url.protocol !== 'https:' || url.pathname !== '/' || url.search || url.hash || url.username || url.password)
                    throw Error('请填写服务商 HTTPS 站点地址');
                await verify(url.origin, null);
            }),
            ...(providers?.length ? [link('从服务商列表选择', choose)] : []),
        );
        if (!setup) origin.focus();
    }
    async function verify(origin, provider) {
        const site = await write(u, 'site', { origin });
        signIn(origin, { name: site.name || provider?.name || host(origin), url: origin, logo: provider?.logo });
    }
    function signIn(origin, provider) {
        const email = input(u, { type: 'email', required: true, autocomplete: 'username' });
        const password = input(u, { type: 'password', required: true, autocomplete: 'current-password' });
        const eye = u.button('', () => {
            const shown = password.type === 'text';
            password.type = shown ? 'password' : 'text';
            eye.setAttribute('aria-pressed', String(!shown));
        }, 'ow-eye');
        eye.append(icon('eye', 16));
        eye.setAttribute('aria-label', '显示密码');
        eye.setAttribute('aria-pressed', 'false');
        const problem = u.h('small', { class: 'ow-field-error', role: 'alert' });
        password.setAttribute('aria-describedby', (problem.id = 'ow-login-' + ids()));
        const change = link('更换', () => (providers?.length ? choose() : manual(failed)));
        change.classList.remove('ow-center');
        mount.replaceChildren(
            u.h('div', { class: 'ow-provider-picked' }, providerLogo(u, provider),
                u.h('span', {}, u.h('strong', {}, provider.name), u.h('small', { class: 'ow-mono' }, host(origin))), change),
            form(u, [
                field(u, '邮箱', email),
                u.h('label', { class: 'ow-field' }, u.h('span', {}, '密码'), u.h('span', { class: 'ow-password' }, password, eye), problem),
            ], '登录', async () => {
                problem.textContent = '';
                password.removeAttribute('aria-invalid');
                let data;
                try {
                    data = await write(u, 'login', { origin, email: email.value.trim(), password: password.value });
                } catch (error) {
                    if (error.name === 'AbortError') throw error;
                    // The reason a login failed reads under the password.
                    problem.textContent = diagnosticMessage(error.message);
                    password.setAttribute('aria-invalid', 'true');
                    return;
                }
                password.value = '';
                await plans(data, email.value.trim());
            }),
        );
        email.focus();
    }
    async function plans(data, account) {
        const list = data.plans || [];
        const usable = list.filter(p => p.usable);
        const automatic = !u.status.saved?.source && usable.length === 1 ? usable[0] : null;
        const feedback = u.h('div', { role: 'status', class: 'ow-muted', hidden: true });
        const finish = async () => { close(); await u.refresh(); };
        async function load(i, choose) {
            if (await importSource(u, data.sources[i], '', feedback)) {
                if (choose) await u.run('source', {source: data.sources[i]});
                if (done) return done(data.sources[i]);
                await finish();
            }
        }
        let retry;
        const imported = new Set((u.sources || []).filter((s) => s.ready).map((s) => s.source));
        const rows = list.map((p, i) => {
            const auto = p === automatic;
            const label = !p.usable ? '暂不可用' : auto || imported.has(data.sources[i]) ? '重新下载' : '使用';
            const button = u.button(label, () => load(i, !auto), label === '使用' ? 'ow-primary ow-sm' : 'ow-sm');
            button.disabled = !p.usable;
            if (auto) {
                retry = button;
                retry.disabled = true;
            }
            const note = [p.expireAt ? '到期 ' + date(p.expireAt).slice(0, 10) : '长期有效', imported.has(data.sources[i]) && '已导入'].filter(Boolean).join(' · ');
            return u.h('div', { class: 'ow-plan' }, u.h('span', { class: 'ow-label' }, u.h('span', {}, p.planName || '套餐'), u.h('small', {}, note)), button);
        });
        mount.replaceChildren(
            u.h('div', { class: 'ow-plan-head' }, u.h('h3', {}, automatic ? '导入套餐' : '选择套餐'), u.h('small', {}, account)),
            rows.length
                ? u.h('div', { class: 'ow-plans' }, ...rows)
                : emptyState({ icon: 'box', title: '账户暂无套餐', text: '在服务商购买套餐后，回到这里重新登录' }),
            feedback,
            u.foot(u.button('完成', finish)),
        );
        if (automatic) {
            try { await load(list.indexOf(automatic), false); }
            finally { retry.disabled = false; }
        }
    }
    fetchList();
}
// Save the subscription first so its card shows at once, then import in the background;
// the card reads "正在导入…" until the download and conversion finish. A failure is told on the
// new card (or the overview's subscription card), unless the card already shows the failure the
// router recorded; on any other page it goes to the alert at the top.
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
            if (failure) u.tell(['source:' + config.id, 'sources'], [config.name, '导入失败', failure].filter(Boolean).join(' · '));
            else if (done) {
                const s = await read(background, 'status', { source: config.id }).catch(() => null);
                u.notify('已添加订阅「' + (s?.name || config.name || '订阅') + '」，节点和规则已导入', 'info');
            }
        });
    return true;
}
const probeNames = [['baidu', '百度'], ['google', 'Google'], ['youtube', 'YouTube']];
// The setup: sign in to a provider, or add a link or a file; once a subscription is imported it
// asks whether to connect now, connects in place and checks the result.
export function onboarding(u, environment, trigger) {
    const body = u.h('div', { class: 'ow-onboarding' });
    const dialog = u.dialog('启用全屋代理', body, { description: '登录 OpenWeir 服务商，或直接添加订阅链接、导入配置文件。', size: 'wide' });
    const close = () => dialog.close();
    // A page drawn behind the setup while it was open is drawn again once it closes.
    let changed = false;
    dialog.addEventListener('close', () => {
        if (changed) u.refresh();
        else if (trigger.isConnected && !document.querySelector('dialog[open]')) trigger.focus({ preventScroll: true });
    }, { once: true });
    // A background that outlives the page, which the setup redraws behind it.
    const lasting = { ...u, signal: new AbortController().signal };
    const loginPane = u.h('div', { class: 'ow-stack' });
    login(lasting, loginPane, close, { done: (source) => imported(source), setup: true });
    const link = input(u, { type: 'url', required: true, placeholder: 'https://… 或分享链接', autocomplete: 'off' });
    const f = fileControl(u);
    const linkID = 'src-' + ids(),
        fileID = 'src-' + ids();
    const picker = u.button('或导入配置文件', () => f.input.click(), 'ow-link');
    f.input.hidden = true;
    const progress = u.h('span', { role: 'status', class: 'ow-hint' }, '不超过 8 MiB');
    // A link or file that cannot be read or saved is reported under its section.
    const line = u.feedback();
    async function add(config, content) {
        progress.textContent = content ? '正在导入…' : '正在获取订阅…';
        hush(line);
        try {
            await write(u, 'configure', { config });
            changed = true;
            if (await importSource(lasting, config.id, content)) await imported(config.id);
        } finally {
            progress.textContent = '不超过 8 MiB';
        }
    }
    f.input.addEventListener('change', async () => {
        if (!f.input.files?.[0]) return;
        const name = f.input.files[0].name || '本地配置';
        picker.disabled = true;
        try {
            await add({ id: fileID, kind: 'file', name: name.slice(0, 128) }, await f.text());
        } catch (e) {
            if (e.name !== 'AbortError') say(line, diagnosticMessage(e.message), { control: picker });
        } finally {
            picker.disabled = false;
            f.input.value = '';
        }
    });
    const submit = u.button('添加订阅', async () => {
        if (!link.reportValidity()) return;
        const address = new URL(link.value.trim());
        await add({ id: linkID, kind: 'external', name: address.hostname, url: address.href }, '');
    });
    attach(submit, line);
    link.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
            e.preventDefault();
            submit.click();
        }
    });
    body.append(
        u.h('section', { class: 'ow-modal-section' }, u.h('h3', {}, '登录 OpenWeir 服务商'), loginPane),
        u.h('section', { class: 'ow-modal-section' }, u.h('h3', {}, '粘贴订阅链接'), field(u, '订阅链接', link),
            u.h('div', { class: 'ow-actions' }, submit, picker, f.input, progress), line),
        u.h('div', { class: 'ow-setup-check' }, u.h('h3', {}, '运行环境检查'), environment),
    );
    // Imported: say what connecting does, then let the person decide.
    async function imported(source) {
        changed = true;
        const [s, kernel, devices] = await Promise.all([
            read(lasting, 'status', { source }).catch(() => null),
            u.rpc('kernel_read', { action: 'status' }).catch(() => ({})),
            u.rpc('devices').catch(() => ({ items: [] })),
        ]);
        const { saved } = await u.rpc('status');
        dialog.classList.replace('ow-wide', 'ow-narrow');
        dialog.querySelector('.ow-modal-head p')?.remove();
        const mode = modeNames.find(([id]) => id === saved.mode)?.[1] || '智能';
        body.replaceChildren(
            u.h('div', { class: 'ow-setup-result' },
                u.h('span', { class: 'ow-success-mark' }, icon('check', 22, 2)),
                u.h('strong', {}, '已导入 ' + (s?.name || '订阅')),
                u.h('small', { class: 'ow-num' }, [(s?.node_count ?? 0) + ' 个节点', '规则已就绪', kernel.selected ? '内核 ' + kernel.selected : '连接时下载内核'].join(' · '))),
            u.h('div', { class: 'ow-kv-list' },
                u.h('div', { class: 'ow-kv' }, u.h('span', { class: 'ow-label' }, u.h('span', {}, '代理模式'), u.h('small', {}, saved.mode === 'global' ? '全部流量走代理' : '大陆网站直连，其余走代理')), u.h('span', { class: 'ow-kv-value' }, mode)),
                u.h('div', { class: 'ow-kv' }, u.h('span', { class: 'ow-label' }, u.h('span', {}, '局域网设备'), u.h('small', {}, saved.policy?.default_direct ? '新设备默认直连' : '新设备默认走代理')), u.h('span', { class: 'ow-kv-value ow-num' }, (devices.items?.length ?? 0) + ' 台'))),
            u.foot(u.button('稍后', close), u.button('现在连接', () => connect(), 'ow-primary')),
        );
        body.querySelector('.ow-primary')?.focus();
    }
    // Connecting: the same steps as the overview's status. Closing the setup leaves it connecting.
    async function connect() {
        const step = (text) => {
            const mark = u.h('span', { class: 'ow-step-mark' }, u.h('span', { class: 'ow-spinner' }));
            const note = u.h('small', { class: 'ow-num' });
            const row = u.h('div', { class: 'ow-step' }, mark, u.h('span', {}, text), note);
            return { row, note, done(label) { mark.replaceChildren(icon('check', 16, 2)); mark.dataset.done = ''; if (label) row.children[1].textContent = label; note.textContent = ''; } };
        };
        const kernelStep = step('内核已就绪'), configStep = step('配置已生成'), takeover = step('接管流量');
        const ring = u.h('span', { class: 'ow-setup-power' }, icon('power', 24, 1.8));
        const title = u.h('strong', {}, '正在连接');
        body.replaceChildren(
            u.h('div', { class: 'ow-setup-result' }, ring, title),
            u.h('div', { class: 'ow-steps' }, kernelStep.row, configStep.row, takeover.row),
            u.foot(u.button('在后台继续', close)),
        );
        let kernel = await u.rpc('kernel_read', { action: 'status' });
        if (!kernel.selected) {
            kernelStep.row.children[1].textContent = '正在下载内核';
            kernel = await installLatest(lasting, new EventTarget());
        }
        kernelStep.done('内核已就绪');
        const { saved } = await u.rpc('status');
        await u.run('start', { revision: saved.revision });
        configStep.done();
        for (let tries = 0; dialog.open && tries < 180; tries++) {
            const st = await u.rpc('status');
            if (st.phase === 'running') break;
            if (st.error && st.phase !== 'starting') throw new Error(st.error);
            takeover.note.textContent = st.confirmation_seconds > 0 ? '确认中 ' + st.confirmation_seconds + ' 秒' : '';
            await new Promise((resolve) => setTimeout(resolve, 1000));
        }
        if (!dialog.open) return;
        takeover.done();
        await checked();
    }
    // Connected: one check of what the house reaches, then back to the overview.
    async function checked() {
        const rows = new Map(probeNames.map(([key, name]) => {
            const value = u.h('span', { class: 'ow-latency ow-muted' }, u.h('span', { class: 'ow-spinner' }));
            return [key, [u.h('div', { class: 'ow-kv' }, u.h('span', { class: 'ow-label' }, u.h('span', {}, name)), value), value]];
        }));
        const finish = u.button('完成', close, 'ow-primary');
        body.replaceChildren(
            u.h('div', { class: 'ow-setup-result' }, badge(u, '已连接', 'success'), u.h('strong', {}, '全屋设备已经通过 OpenWeir 上网')),
            u.h('div', { class: 'ow-kv-list' }, ...[...rows.values()].map(([row]) => row)),
            u.foot(finish),
        );
        finish.focus();
        try {
            const result = await u.run('health_check', {});
            for (const [key, [, value]] of rows) {
                const v = result?.[key];
                value.className = 'ow-latency';
                value.replaceChildren(u.h('i', { class: 'ow-dot ' + (v?.ok ? (v.delay_ms < 150 ? 'good' : 'warn') : 'bad') }), v?.ok ? v.delay_ms + ' ms' : '超时');
            }
        } catch (_) {
            for (const [, [, value]] of rows) value.replaceChildren('—');
        }
    }
}
async function addSource(u, agents) {
    const host = u.h('div', { class: 'ow-stack' }),
        pane = u.h('div', { class: 'ow-stack' });
    const dialog = u.dialog('添加订阅', host, { size: 'narrow' });
    const tabs = u.h('div', { class: 'ow-segment ow-full', role: 'group', 'aria-label': '订阅类型' });
    host.append(tabs, pane);
    const cancel = () => u.button('取消', () => dialog.close());
    function select(kind) {
        [...tabs.children].forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.kind === kind)));
        if (kind === 'platform') {
            login(u, pane, () => dialog.close());
            return;
        }
        const filename = input(u, {
            type: 'text', maxlength: 128,
            placeholder: kind === 'file' ? '留空则用文件名' : '留空则用订阅名或域名',
        });
        const link = input(u, { type: 'url', required: true, placeholder: 'https://', autocomplete: 'off' });
        const f = fileControl(u),
            a = agentField(u, agents);
        const configured = { id: '' };
        pane.replaceChildren(
            form(
                u,
                [field(u, '名称', filename), ...(kind === 'file' ? [f.node] : [field(u, '订阅链接', link), a.node])],
                '添加并导入',
                async () => {
                    const content = kind === 'file' ? await f.text() : '';
                    if (!configured.id) configured.id = 'src-' + ids();
                    // Unnamed links are named by the router; unnamed files after the file.
                    let name = filename.value.trim();
                    if (!name && kind === 'file') name = (f.input.files[0]?.name || '').replace(/\.[^.]*$/, '') || '本地文件';
                    const config = { id: configured.id, name, kind };
                    if (kind === 'external') {
                        config.url = link.value.trim();
                        config.user_agent = a.values().user_agent;
                    }
                    await saveNewSource(u, config, content, () => dialog.close());
                },
                { secondary: cancel() },
            ),
        );
    }
    for (const [key, title] of [
        ['external', '订阅链接'],
        ['platform', '服务商登录'],
        ['file', '本地文件'],
    ]) {
        const b = u.button(title, () => select(key));
        b.dataset.kind = key;
        tabs.append(b);
    }
    select('external');
}
async function editSource(u, s, agents) {
    const a = s.kind === 'external' ? agentField(u, agents, s) : null;
    const name = input(u, { type: 'text', value: s.name || '', required: true, maxlength: 128 });
    const previousURL = s.kind === 'external' ? (await sourceURL(u, s.source)).url || '' : '';
    const url = input(u, { type: 'url', value: previousURL, required: true, placeholder: 'https://', autocomplete: 'off' });
    const fallback = input(u, { type: 'checkbox' });
    fallback.checked = !!s.local_fallback;
    // The routing choice in use (s.rules) changes only with an update read with the new one.
    let routingValue = s.rules || '';
    const switched = () => routingValue !== (s.rules || '');
    // A file is not downloaded again: a new routing choice comes with the file imported again.
    const file = s.kind === 'file' ? fileControl(u) : null;
    const toggle = () => {
        if (!file) return;
        file.node.hidden = !switched();
        file.input.disabled = !switched();
    };
    const routing = u.h('div', { class: 'ow-segment ow-full', role: 'group', 'aria-label': '分流规则' });
    const pick = (value) => {
        routingValue = value;
        for (const b of routing.children) b.setAttribute('aria-pressed', String(b.dataset.value === value));
        toggle();
    };
    for (const [value, title] of [['', '订阅自带'], ['template', '内置规则']]) {
        const b = u.button(title, () => pick(value));
        b.dataset.value = value;
        routing.append(b);
    }
    pick(routingValue);
    const controls = [];
    if (s.kind !== 'platform') controls.push(field(u, '名称', name));
    if (s.kind === 'external') controls.push(field(u, '订阅链接', url));
    if (a) controls.push(a.node);
    controls.push(
        u.h('div', { class: 'ow-field' }, u.h('span', {}, '分流规则'), routing,
            u.h('small', {}, s.template ? templateLine(s.template) : s.kind === 'file'
                ? '订阅自带：订阅没有可用的规则时改用内置规则。更改需重新导入配置文件，导入后生效。'
                : '订阅自带：订阅没有可用的规则时改用内置规则。')),
        ...(file ? [file.node] : []),
        u.h('label', { class: 'ow-check' }, fallback, '可转换时允许使用本地分流'),
    );
    const body = u.h('div', { class: 'ow-stack' });
    const dialog = u.dialog('编辑订阅', body, { size: 'narrow' });
    // Restoring the last snapshot asks first; it takes the place of 取消 at the foot.
    const rollback = s.has_history
        ? u.button('恢复上一份快照', () =>
            confirm(u, '恢复上一份快照', null, '恢复', async () => {
                await write(u, 'rollback', { source: s.source });
                dialog.close();
                await u.refresh();
            }, { description: '「' + (s.name || '订阅') + '」回到上次更新前的节点和规则，当前这一版会被替换。' }))
        : u.button('取消', () => dialog.close());
    body.append(
        form(u, controls, '保存', async () => {
            const content = file && switched() ? await file.text() : '';
            const preferences = {
                ...(a ? a.values() : {}),
                ...(s.kind === 'platform' ? {} : { name: name.value.trim() }),
                allow_local_fallback: fallback.checked,
            };
            await write(u, 'preferences', { source: s.source, preferences });
            const nextURL = url.value.trim();
            // A changed link is verified by downloading it before it replaces the old one, and a
            // changed routing choice by the update read with it: the router saves either only
            // with the update it applies.
            const change = {
                ...(s.kind === 'external' && nextURL !== previousURL ? { replacement_url: nextURL } : {}),
                ...(switched() ? { rules: routingValue } : {}),
            };
            if (Object.keys(change).length && !(await importSource(u, s.source, content, undefined, undefined, change))) {
                // Cancelled or not applied: the editor shows the routing still in use.
                pick(s.rules || '');
                return;
            }
            dialog.close();
            await u.refresh();
        }, { secondary: rollback }),
    );
}
// Signing out of a provider or removing a subscription sits on the card, not in its editor.
function removeButton(u, s) {
    const platform = s.kind === 'platform';
    return u.button(
        platform ? '退出账户' : '移除',
        () =>
            confirm(
                u,
                platform ? '退出服务商账户' : '移除订阅',
                null,
                platform ? '退出账户' : '移除',
                async () => {
                    await write(u, platform ? 'logout' : 'revoke', { source: s.source });
                    await u.refresh();
                },
                { description: platform ? '此账户下所有套餐的凭据和快照都将移除。' : '「' + (s.name || '订阅') + '」的节点、规则和历史快照都将移除。' },
            ),
        'ow-ghost ow-sm',
    );
}
export async function subscriptions(u) {
    // The catalog names the groups an update's review lists.
    const [agents, prefs] = await Promise.all([read(u, 'agents'), u.rpc('network_preferences').catch(() => ({})), u.catalog().catch(() => null)]),
        sources = (u.sources || []).filter((s) => !s.revoked);
    const current = u.status.intent?.source;
    const feedback = new Map(),
        grid = u.h('div', { class: 'ow-source-grid' });
    const canRefresh = (s) => s.kind !== 'file' && !s.login_required;
    const updateAll = u.button('全部更新', async () => {
        const errors = [];
        const queue = sources.filter(canRefresh)[Symbol.iterator]();
        // At most two transfers at once on the router. Review one plan at a time.
        let reviewDone = Promise.resolve();
        const present = show => {
            const next = reviewDone.then(() => !u.signal.aborted && show());
            reviewDone = next.catch(() => {});
            return next;
        };
        const worker = async () => {
            for (const s of queue) {
                if (u.signal.aborted) return;
                try {
                    await importSource(u, s.source, '', feedback.get(s.source), undefined, undefined, present);
                } catch {
                    errors.push(s.name);
                }
            }
        };
        await Promise.all([worker(), worker()]);
        if (!u.signal.aborted) {
            await u.refresh();
            // The cards say why; the line under 全部更新 names which ones failed.
            if (errors.length) u.tell('update-all', '更新失败 · ' + errors.join('、'));
        }
    });
    updateAll.prepend(icon('refresh', 16));
    updateAll.disabled = !sources.some(canRefresh);
    function sourceCard(s) {
        const warning = noticeSummary(s.notices);
        const pending = !s.last_failure && canRefresh(s) ? s.pending_update : null;
        const importing = !!u.memory.importing?.has(s.source);
        // The card's status line: what the last update did, what waits, or why it failed.
        const message = u.h(
            'div',
            {
                class: 'ow-muted ow-source-status', role: 'status', hidden: !s.last_failure && !pending && !s.last_change && !s.needs_refresh && !importing,
                'data-tone': s.last_failure ? 'error' : null,
                'data-state': importing ? 'busy' : pending ? 'pending' : null,
            },
            s.last_failure
                ? '上次更新失败 · ' + failureMessage(s.last_failure, s.last_provider, s.last_tls) + (s.ready ? ' · 已保留上次配置' : '')
                : pending ? pendingMessage(pending)
                : s.needs_refresh ? (s.kind === 'file' ? '内核已切换，请重新导入原文件以生成配置' : '内核已切换，等待重新获取订阅')
                : s.last_change
                  ? '上次更新 · 新增 ' + s.last_change.added + ' · 移除 ' + s.last_change.removed
                  : '',
        );
        if (s.login_required && !s.last_failure) {
            message.hidden = false;
            message.dataset.tone = 'error';
            message.textContent = '登录已失效，重新登录后恢复更新';
        }
        if (importing) message.textContent = s.kind === 'file' ? '正在导入…' : '正在获取订阅…';
        feedback.set(s.source, message);
        const isCurrent = current === s.source;
        const use = isCurrent
            ? badge(u, '正在使用', 'success')
            : s.suspended ? badge(u, '套餐暂不可用', 'warning') : u.button('设为当前', () => chooseSource(u, s), 'ow-sm');
        if (!isCurrent && !s.suspended) use.disabled = !!s.login_required || (!s.ready && s.kind === 'file') || importing;
        use.classList.add('ow-source-use');
        const avatar = u.h('span', { class: 'ow-avatar', 'aria-hidden': 'true' }, s.kind === 'platform' ? logo(16) : Array.from(s.name || '订阅')[0]);
        // The kind is named in words with its icon; the subscription in use is ringed in the brand colour.
        const kind = kinds[s.kind] ? u.h('span', { class: 'ow-tag ow-source-kind' }, icon(kindIcons[s.kind], 12), kinds[s.kind]) : null;
        const agentLabel = s.kind === 'external' && (s.custom_agent ? '自定义 UA' : s.agent && 'UA ' + s.agent);
        const interval = s.kind !== 'file' && Number.isInteger(prefs.update_hours)
            ? (prefs.update_hours > 0 ? '每 ' + prefs.update_hours + ' 小时自动更新' : '手动更新')
            : s.kind === 'file' ? '手动更新' : '';
        const meta = [formats[s.format] || s.format, agentLabel, interval]
            .filter(Boolean)
            .join(' · ');
        const plan = s.usage || s.plan,
            used = plan ? (Number(plan.upload) || 0) + (Number(plan.download) || 0) : 0,
            share = plan?.total > 0 ? Math.min(1, used / plan.total) : 0;
        const planInfo = plan
            ? [
                  ...(plan.total > 0
                      ? [u.h('div', { class: 'ow-meter' + (s.suspended ? ' off' : share >= 0.8 ? ' warn' : ''), role: 'img', 'aria-label': '已用套餐流量 ' + Math.round(share * 100) + '%' },
                          u.h('i', { style: { width: (share * 100).toFixed(1) + '%' } }))]
                      : []),
                  u.h(
                      'div',
                      { class: 'ow-source-plan' },
                      u.h('span', {}, '已用 ' + bytes(used) + (plan.total != null ? ' / ' + bytes(plan.total) : '')),
                      u.h('span', {}, plan.expireAt ? '到期 ' + day(plan.expireAt) : !s.usage || s.usage.no_expiry ? '长期有效' : ''),
                  ),
              ]
            : [];
        const updated = when(s.updated_at);
        const metadata = u.h(
            'div',
            { class: 'ow-source-count' },
            u.h('strong', {}, u.h('span', { class: 'ow-mono' }, String(s.node_count || 0)), ' 个节点'),
            u.h('span', {}, updated ? (s.kind === 'file' ? '上次导入 ' : '上次更新 ') + updated : '尚未更新'),
        );
        const refresh = () => importSource(u, s.source, '', message).then(async ok => {
            if (!ok || u.signal.aborted) return;
            const updated = await read(u, 'status', {source: s.source});
            if (u.signal.aborted) return;
            if (updated.revoked || !updated.source) return u.refresh();
            const index = sources.indexOf(s);
            if (index < 0) return;
            sources[index] = updated;
            const original = u.sources.indexOf(s);
            if (original >= 0) u.sources[original] = updated;
            const replacement = sourceCard(updated);
            // Focus in the card moves to the same button on the new one, or to its 更新 where that
            // button is gone, as a pending update's is once the update applied.
            const focused = card.contains(document.activeElement) && (document.activeElement.dataset.action || 'update');
            card.replaceWith(replacement);
            if (focused)
                (replacement.querySelector('[data-action="' + focused + '"]') || replacement.querySelector('[data-action="update"]'))
                    ?.focus({ preventScroll: true });
            updateAll.disabled = !sources.some(canRefresh);
        });
        // The card's update. A pending update's button runs it too, to open the update's review: the
        // two share one run, and both read busy until it ends, so a second review cannot stack on it.
        let running = null;
        const runUpdate = () => {
            if (s.kind === 'file') return reimport(u, s.source, message);
            if (s.login_required) {
                const pane = u.h('div', { class: 'ow-stack' }),
                    d = u.dialog('服务商登录', pane, { size: 'narrow' });
                return login(u, pane, () => d.close());
            }
            if (!running) {
                const busy = (on) => {
                    for (const b of [update, pendingButton].filter(Boolean))
                        for (const name of ['aria-busy', 'aria-disabled'])
                            if (on) b.setAttribute(name, 'true');
                            else b.removeAttribute(name);
                };
                busy(true);
                running = refresh().finally(() => {
                    running = null;
                    busy(false);
                });
            }
            return running;
        };
        const update = u.button(s.kind === 'file' ? '导入新文件' : s.login_required ? '重新登录' : '更新', runUpdate, 'ow-sm');
        update.disabled = importing;
        update.dataset.action = 'update';
        // It sits with the card's buttons: the line above reports the update's progress in its place.
        const pendingButton = pending && !importing ? u.button(pendingUpdates[pending.code]?.action || '查看', runUpdate, 'ow-sm ow-primary') : null;
        if (pendingButton) pendingButton.dataset.action = 'pending';
        const edit = u.button('编辑', () => editSource(u, s, agents), 'ow-sm');
        edit.dataset.action = 'edit';
        edit.disabled = importing;
        const remove = removeButton(u, s);
        remove.dataset.action = 'remove';
        // The card's other actions report under its buttons; a failed background import is told
        // here too, unless the message above already shows the failure the router recorded.
        const cardLine = u.feedback(null, 'source:' + s.source, { covered: !!s.last_failure });
        const heading = 'ow-source-' + ids();
        const card = u.h(
            'section',
            { class: 'ow-card ow-source-card' + (isCurrent ? ' is-current' : ''), 'data-kind': s.kind },
            u.h(
                'div',
                { class: 'ow-source-title' },
                u.h('div', { class: 'ow-source-top' }, avatar, kind, use),
                u.h('h3', { class: 'ow-source-name', id: heading, title: s.name || '订阅' }, s.name || '订阅'),
                u.h('div', { class: 'ow-source-meta', hidden: !meta }, meta),
            ),
            u.h('div', { class: 'ow-source-body' },
                ...(importing && !s.ready
                    ? [u.h('div', { class: 'ow-skeleton' }, u.h('i'), u.h('i'), u.h('i'), u.h('i'))]
                    : [
                          metadata,
                          ...(s.template ? [muted(u, templateLine(s.template))] : []),
                          ...planInfo,
                          ...(warning ? [u.h('details', { class: 'ow-notices' }, u.h('summary', {}, icon('right', 14, 2), warning), review(u, s))] : []),
                      ]),
            ),
            message,
            actions(u, pendingButton, update, edit, u.h('span', { class: 'ow-spacer' }), remove),
            cardLine,
        );
        // Every card has the same buttons; the subscription's name tells them apart.
        for (const b of card.querySelectorAll('button')) b.setAttribute('aria-describedby', heading);
        // A pending update's button is described by the line that says what waits.
        if (pendingButton) {
            message.id = heading + '-status';
            pendingButton.setAttribute('aria-describedby', heading + ' ' + message.id);
        }
        attach(card, cardLine);
        return card;
    }
    grid.append(...sources.map(sourceCard));
    const add = u.button('添加订阅', () => addSource(u, agents), 'ow-primary');
    add.prepend(icon('plus', 16));
    const toolbar = u.h('div', { class: 'ow-toolbar ow-page-head' },
        u.h('div', { class: 'ow-page-title' }, u.h('h2', {}, '订阅'), u.h('p', {}, '当前订阅决定代理页的节点和规则；其他订阅照常按间隔更新')),
        actions(u, updateAll, add));
    const body = u.h(
        'div',
        { class: 'ow-stack ow-sources-page' },
        toolbar,
        u.feedback(toolbar, 'update-all'),
        sources.length
            ? grid
            : emptyState({ icon: 'inbox', title: '尚未添加订阅', text: '登录服务商、粘贴订阅链接或从文件导入节点。', action: u.button('添加订阅', () => addSource(u, agents), 'ow-primary') }),
    );
    if (u.detail === 'add') u.afterRender = () => {
        history.replaceState(history.state, '', '#subscriptions');
        addSource(u, agents);
    };
    return body;
}
