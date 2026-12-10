import { fill, planExpired, bytes, tlsMessage, datetime, day, attach, diagnosticMessage, providerErrors, icon, logo, emptyState, badge as statusBadge, modeNames } from '../dom.js';
import { installLatest } from './versions.js';
import { environmentRows, environmentReady, firewallName } from './environment.js';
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
export const ids = () =>
    Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('');
const actions = (u, ...children) => u.h('div', { class: 'ow-actions' }, ...children);
const badge = (u, text, kind) => statusBadge(text, kind);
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
// Asked from a dialog (within), the review and what the update found take that dialog's place.
export async function importSource(u, source, content, feedback, confirmation, change, present, within = null) {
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
            // From inside a dialog the review takes its place and 稍后 goes back to it.
            const ask = () => u.confirm(
                '确认订阅变更',
                r.retains_routing
                    ? '以下规则无法用于本次配置。确认后将跳过这些条目，保留其余分流规则和策略组。'
                    : (name ? name + ' · ' : '') + '自动更新取到了新版本。确认前，节点和规则保持现在的版本。',
                r.retains_routing ? '保留其余分流并应用' : '应用此版本',
                () => importSource(u, source, content, feedback, r.confirmation_id, change, undefined, within),
                {
                    tone: 'primary',
                    later: '稍后',
                    size: '',
                    question: false,
                    stay: true,
                    within: present ? null : within,
                    detail: u.h('div', { class: 'ow-stack' },
                        r.notices?.some(missingRejectRule)
                            ? u.h('div', { class: 'ow-banner ow-sm', 'data-tone': 'warning' }, u.h('span', { class: 'ow-banner-text' }, '此次变更会跳过拦截规则，原本由它拦截的流量会继续匹配其余规则和兜底出口'))
                            : null,
                        review(u, r),
                    ),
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
            // From inside a dialog, what the update found takes its place until 返回.
            if (!present && within?.open) {
                const view = u.swap(within, { title: message, content: (back) => [review(u, r), u.foot(u.button('返回', () => back()))] });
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
// A provider's mark: its site logo without a frame, or the first character of its name on a square.
function providerLogo(u, p, size = 32) {
    const fallback = Array.from(p.name || '服')[0];
    const mark = u.h('span', { class: 'ow-avatar ow-provider-logo', 'aria-hidden': 'true', style: { width: size + 'px', height: size + 'px' } }, fallback);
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
// A row to tick: a box, the name over a line, and what sits at its right.
function option(u, box, title, line, right) {
    return u.h('label', { class: 'ow-option' }, box, u.h('span', {}, u.h('strong', {}, ...[title].flat()), line && u.h('small', {}, line)), right);
}
// Signing in to a provider, in three steps inside one dialog: pick a provider from the list (or
// type its address), sign in, then tick the plans to import. head(name, back) names the step in
// the dialog's head; done(imported) takes over once plans are imported, else the dialog closes.
// In the setup the list leaves room for the other two ways in (extra).
function login(u, d, mount, { head, done = null, extra = null } = {}) {
    let providers = null, failed = false, query = '', picked = null;
    const added = new Set((u.sources || []).filter((s) => s.kind === 'platform' && !s.revoked && s.origin).map((s) => s.origin));
    const cancel = () => u.button('取消', () => d.close());
    // The list is read once a dialog; when it arrives it replaces only its own loading view, never
    // a step the person moved on to meanwhile.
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
    function choose() {
        head('选择服务商', null);
        if (failed || (providers && !providers.length)) return manual(failed);
        const manualLink = u.button('手动输入服务商地址', () => manual(false), 'ow-link');
        const next = u.button('下一步', () => picked && verify(new URL(picked.url).origin, picked), 'ow-primary');
        next.disabled = !picked;
        if (!providers) {
            next.disabled = true;
            mount.replaceChildren(
                ...(extra ? [] : [u.h('label', { class: 'ow-search ow-search-lg' }, icon('search', 14), u.h('input', { type: 'search', placeholder: '搜索服务商', 'aria-label': '搜索服务商', disabled: true }))]),
                u.h('div', { class: 'ow-providers ow-skeleton-cards', 'aria-hidden': 'true' }, u.h('i'), u.h('i'), u.h('i'), u.h('i')),
                u.h('div', { class: 'ow-row ow-providers-loading' }, u.h('span', { class: 'ow-loading' }, u.h('span', { class: 'ow-spinner ow-sm' }), '正在获取服务商列表…'), manualLink),
                ...(extra ? [extra()] : []),
                u.foot(cancel(), next),
            );
            return;
        }
        const grid = u.h('div', { class: 'ow-providers', role: 'radiogroup', 'aria-label': '服务商' });
        const fillGrid = () => grid.replaceChildren(...providers
            .filter((p) => !query || (p.name + ' ' + p.url).toLowerCase().includes(query))
            .map((p) => {
                const origin = new URL(p.url).origin, done = added.has(origin);
                const card = u.h('button', { type: 'button', class: 'ow-provider', role: 'radio', 'aria-checked': String(picked === p) });
                card.append(providerLogo(u, p), u.h('strong', {}, p.name), u.h('small', { class: done ? '' : 'ow-mono' }, done ? '已添加' : host(p.url)));
                card.disabled = done;
                card.setAttribute('aria-label', p.name + (done ? '（已添加）' : '，' + host(p.url)));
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
        const search = !extra && providers.length > 4
            ? u.h('input', { type: 'search', placeholder: '搜索服务商', 'aria-label': '搜索服务商', value: query })
            : null;
        search?.addEventListener('input', () => { query = search.value.trim().toLowerCase(); draw(); });
        mount.replaceChildren(
            ...(search ? [u.h('label', { class: 'ow-search ow-search-lg' }, icon('search', 14), search)] : []),
            ...(extra ? [u.h('div', { class: 'ow-section-head' }, u.h('strong', {}, '登录服务商'), u.h('small', {}, '推荐，节点和到期时间自动同步'))] : []),
            grid,
            u.h('div', { class: 'ow-row' }, u.h('span', { class: 'ow-hint' }, extra ? '' : '列表里没有？'), manualLink),
            ...(extra ? [extra()] : []),
            u.foot(cancel(), next),
        );
    }
    // An address the list does not have: checked to be an OpenWeir provider before signing in.
    function manual(failure) {
        head('选择服务商', null);
        const origin = input(u, { type: 'url', required: true, placeholder: 'https://panel.example.com', autocomplete: 'url' });
        const retry = u.button('重试', () => fetchList(true));
        mount.replaceChildren(
            ...(failure ? [u.h('div', { class: 'ow-banner ow-sm', 'data-tone': 'warning' }, u.h('span', { class: 'ow-banner-text' }, '服务商列表暂时获取不到，可以重试，或直接填写服务商地址'), retry)] : []),
            form(u, [field(u, '服务商地址', origin, '服务商的网站或面板地址')], '下一步', async () => {
                const url = new URL(origin.value.trim());
                if (url.protocol !== 'https:' || url.pathname !== '/' || url.search || url.hash || url.username || url.password)
                    throw Error('请填写服务商 HTTPS 站点地址');
                await verify(url.origin, null);
            }, { secondary: providers?.length ? u.button('从列表选择', choose, 'ow-text') : null, cancel: cancel() }),
            ...(extra ? [extra()] : []),
        );
        if (!extra) origin.focus();
    }
    async function verify(origin, provider) {
        const site = await write(u, 'site', { origin });
        signIn(origin, { name: site.name || provider?.name || host(origin), url: origin, logo: provider?.logo });
    }
    function signIn(origin, provider) {
        const back = () => (providers?.length ? choose() : manual(failed));
        head('登录', back);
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
        const change = u.button('更换', back, 'ow-link');
        mount.replaceChildren(
            u.h('div', { class: 'ow-option ow-provider-picked' }, providerLogo(u, provider),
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
                await plans(data, email.value.trim(), () => signIn(origin, provider));
            }, { cancel: cancel() }),
        );
        email.focus();
    }
    // The plans to import, ticked: those not on the router yet are ticked for you; one already
    // imported is downloaded again if ticked; one that has ended cannot be ticked and says why.
    async function plans(data, account, back) {
        head('选择套餐', back, account);
        const list = data.plans || [];
        const imported = new Set((u.sources || []).filter((s) => s.ready).map((s) => s.source));
        const progress = u.h('p', { role: 'status', class: 'ow-hint', hidden: true });
        const rows = list.map((p, i) => {
            const box = input(u, { type: 'checkbox' });
            const again = imported.has(data.sources[i]);
            box.checked = p.usable && !again;
            box.disabled = !p.usable;
            box.addEventListener('change', count);
            const line = !p.usable
                ? (p.expireAt ? '已于 ' + date(p.expireAt).slice(0, 10) + ' 到期，续费后可以导入' : '暂不可用')
                : again ? '已在这台路由器上；勾选后重新下载，替换现有节点和规则'
                : [p.expireAt ? '到期 ' + date(p.expireAt).slice(0, 10) : '长期有效'].join(' · ');
            const row = option(u, box, [p.planName || '套餐', again ? badge(u, '已导入', 'neutral') : null], line);
            if (!p.usable) row.classList.add('is-off');
            return { box, row, i };
        });
        const go = u.button('', async () => {
            const chosen = rows.filter((r) => r.box.checked);
            if (!chosen.length) return;
            for (const r of rows) r.box.disabled = true;
            options.setAttribute('aria-busy', 'true');
            go.textContent = '导入中…';
            const ok = [];
            try {
                for (const r of chosen) {
                    progress.hidden = false;
                    if (await importSource(u, data.sources[r.i], '', progress, undefined, undefined, undefined, d)) ok.push(data.sources[r.i]);
                    else return;
                }
            } finally {
                for (const r of rows) r.box.disabled = !list[r.i].usable;
                options.removeAttribute('aria-busy');
                count();
            }
            if (done) return done(ok);
            d.close();
            await u.refresh();
            u.toast('已导入 ' + ok.length + ' 个套餐', '在订阅页选择当前用哪一个');
        }, 'ow-primary');
        function count() {
            const n = rows.filter((r) => r.box.checked).length;
            go.textContent = n ? '导入 ' + n + ' 个套餐' : '导入';
            go.disabled = !n;
        }
        const options = u.h('div', { class: 'ow-options' }, ...rows.map((r) => r.row));
        count();
        if (!rows.length) {
            mount.replaceChildren(
                emptyState({ icon: 'box', title: '账户里还没有套餐', text: '在服务商购买套餐后，回到这里重新获取', flat: true }),
                u.foot(cancel(), u.button('重新获取', back, 'ow-primary')),
            );
            return;
        }
        mount.replaceChildren(
            options,
            u.h('p', { class: 'ow-hint' }, '导入后在订阅页选择当前用哪一个'),
            progress,
            u.foot(cancel(), go),
        );
    }
    fetchList();
}
// 添加 › 登录服务商…: the three steps in a 600px dialog.
function loginDialog(u) {
    const mount = u.h('div', { class: 'ow-stack' });
    const steps = { 选择服务商: 1, 登录: 2, 选择套餐: 3 };
    const d = u.dialog('登录服务商', mount, { size: 'l', steps: { at: 1, of: 3, name: '选择服务商' } });
    login(u, d, mount, { head: (name, back, description) => d.head({ steps: { at: steps[name], of: 3, name }, back, description }) });
    return d;
}
// Save the subscription first so its row shows at once, then import in the background;
// the row reads 正在获取… until the download and conversion finish. A failure is told on the
// new row, unless the row already shows the failure the router recorded; on any other page it
// goes to the alert at the top.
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
// 添加 › 添加订阅链接…: the link, a name, and the request UA.
function linkDialog(u, agents) {
    const link = input(u, { type: 'url', required: true, placeholder: 'https://', autocomplete: 'off', class: 'ow-mono' });
    const name = input(u, { type: 'text', maxlength: 128, placeholder: '留空则用订阅名或域名' });
    const a = agentField(u, agents);
    const configured = { id: '' };
    const d = u.dialog('添加订阅链接', form(u, [field(u, '订阅链接', link), field(u, '名称', name), a.node], '添加并导入', async () => {
        if (!configured.id) configured.id = 'src-' + ids();
        await saveNewSource(u, { id: configured.id, name: name.value.trim(), kind: 'external', url: link.value.trim(), user_agent: a.values().user_agent }, '', () => d.close());
    }, { cancel: u.button('取消', () => d.close()) }));
    link.focus();
    return d;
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
            const drop = u.h('button', { type: 'button', class: 'ow-drop' }, icon('upload', 20), u.h('strong', {}, '选择或拖入配置文件'), u.h('small', {}, 'YAML 或 JSON，不超过 8 MiB'));
            drop.addEventListener('click', pick);
            box.replaceChildren(drop, f.input);
        } else {
            box.replaceChildren(u.h('div', { class: 'ow-option' }, u.h('span', { class: 'ow-avatar' }, icon('file', 16)),
                u.h('span', {}, u.h('strong', {}, item.name), u.h('small', {}, bytes(item.size))), u.button('更换', pick, 'ow-link')), f.input);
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
// 添加 › 导入配置文件…: the file, then a name.
function fileDialog(u) {
    const name = input(u, { type: 'text', maxlength: 128, placeholder: '留空则用文件名' });
    let submit;
    const f = filePicker(u, (item) => { if (submit) submit.disabled = !item; });
    const configured = { id: '' };
    const body = form(u, [f.node, field(u, '名称', name), u.h('small', { class: 'ow-hint' }, '本地文件不会自动更新；要换内容时在订阅行的 ⋯ 里「重新导入…」')], '导入', async () => {
        const content = await f.text();
        if (!configured.id) configured.id = 'src-' + ids();
        const named = name.value.trim() || (f.input.files[0]?.name || '').replace(/\.[^.]*$/, '') || '本地文件';
        await saveNewSource(u, { id: configured.id, name: named, kind: 'file' }, content, () => d.close());
    }, { cancel: u.button('取消', () => d.close()) });
    submit = body.querySelector('.ow-primary');
    submit.disabled = true;
    const d = u.dialog('导入配置文件', body);
    return d;
}
export function reimport(u, source, feedback) {
    let submit;
    const f = filePicker(u, (item) => { if (submit) submit.disabled = !item; });
    const body = form(u, [f.node], '导入', async () => {
        const ok = await importSource(u, source, await f.text(), feedback, undefined, undefined, undefined, dialog);
        dialog.close();
        if (ok) await u.refresh();
    }, { cancel: u.button('取消', () => dialog.close()) });
    submit = body.querySelector('.ow-primary');
    submit.disabled = true;
    const name = (u.sources || []).find((s) => s.source === source)?.name;
    const dialog = u.dialog('重新导入', body, { description: name ? '用新文件替换「' + name + '」的节点和规则' : '' });
}
const probeNames = [['baidu', '百度'], ['google', 'Google'], ['youtube', 'YouTube']];
// The setup in three steps: check the environment, add a subscription, connect. The check runs as
// it opens and says in one line whether all is well; 详情 lists it, the plugins it stops first.
export function onboarding(u, checks) {
    const body = u.h('div', { class: 'ow-stack ow-onboarding' });
    const d = u.dialog('启用全屋代理', body, { size: 'l', steps: { at: 1, of: 3, name: '检查运行环境' } });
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
        step(1, '检查运行环境');
        const ok = environmentReady(checks.env);
        const { plugins = [], manual = [] } = checks.rows.find(([key]) => key === '其他代理插件')?.[2] || {};
        const kernel = checks.kernel?.selected;
        const summary = [kernel ? '内核 ' + kernel : '连接时下载内核', firewallName(checks.env),
            ...(checks.env?.firewall_tproxy ? ['TProxy 可用'] : checks.env?.firewall_tun ? ['TUN 可用'] : []), checks.env && !checks.env.dns_issue && 'DNS 可以接管'].filter(Boolean).join(' · ');
        const rows = environmentRows(checks.rows);
        rows.hidden = true;
        const more = u.button('详情', () => {
            rows.hidden = !rows.hidden;
            more.replaceChildren(rows.hidden ? '详情' : '收起', icon(rows.hidden ? 'chevron' : 'up', 12, 2));
            more.setAttribute('aria-expanded', String(!rows.hidden));
        }, 'ow-link');
        more.append(icon('chevron', 12, 2));
        more.setAttribute('aria-expanded', 'false');
        fill(body,
            u.h('div', { class: 'ow-option ow-setup-verdict' }, u.h('span', { class: 'ow-verdict' + (ok ? '' : ' is-warn') }, icon(ok ? 'check' : 'alert', 18, 2)),
                u.h('span', {}, u.h('strong', {}, ok ? '运行环境正常' : '运行环境需要处理'), u.h('small', {}, summary)), more),
            rows,
            plugins.length > 0 && u.h('div', { class: 'ow-banner', 'data-tone': 'warning' }, u.h('span', { class: 'ow-banner-text' }, '启动时会自动停用其他代理插件（' + plugins.join('、') + '），避免两个插件同时接管流量；它们的设置不变。')),
            manual.length > 0 && u.h('div', { class: 'ow-banner', 'data-tone': 'warning' }, u.h('span', { class: 'ow-banner-text' }, '启动前需要手动处理其他代理留下的设置：' + manual.join('、'))),
            u.h('p', { class: 'ow-hint' }, '下一步添加订阅：登录服务商、粘贴订阅链接或导入配置文件'),
            u.foot(u.button('取消', () => d.close()), u.button('下一步', subscription, 'ow-primary')),
        );
    }
    // Step 2: signing in to a provider comes first; a link and a file sit under it.
    function subscription() {
        const others = () => u.h('div', { class: 'ow-stack ow-other-ways' },
            u.h('div', { class: 'ow-or' }, '或者'),
            way('link', '粘贴订阅链接', 'Clash、sing-box 或 v2ray 分享链接', linkStep),
            way('file', '导入配置文件', 'YAML 或 JSON，不超过 8 MiB', fileStep));
        login(lasting, d, body, {
            head: (name, back, description) => step(2, name === '选择服务商' ? '添加订阅' : '添加订阅 · ' + name, back || (name === '选择服务商' ? environment : null), description),
            done: (sources) => imported(sources[0]),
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
        step(2, '添加订阅 · 订阅链接', subscription);
        const link = input(u, { type: 'url', required: true, placeholder: 'https://… 或分享链接', autocomplete: 'off', class: 'ow-mono' });
        const name = input(u, { type: 'text', maxlength: 128, placeholder: '留空则用订阅名或域名' });
        body.replaceChildren(form(u, [field(u, '订阅链接', link), field(u, '名称', name)], '导入', async () => {
            const address = new URL(link.value.trim());
            await add({ id: linkID, kind: 'external', name: name.value.trim(), url: address.href }, '');
        }, { cancel: u.button('取消', () => d.close()) }));
        link.focus();
    }
    function fileStep() {
        step(2, '添加订阅 · 配置文件', subscription);
        const name = input(u, { type: 'text', maxlength: 128, placeholder: '留空则用文件名' });
        let submit;
        const f = filePicker(u, (item) => { if (submit) submit.disabled = !item; });
        const body2 = form(u, [f.node, field(u, '名称', name)], '导入', async () => {
            const content = await f.text();
            const named = name.value.trim() || (f.input.files[0]?.name || '本地配置').replace(/\.[^.]*$/, '');
            await add({ id: fileID, kind: 'file', name: named.slice(0, 128) }, content);
        }, { cancel: u.button('取消', () => d.close()) });
        submit = body2.querySelector('.ow-primary');
        submit.disabled = true;
        body.replaceChildren(body2);
    }
    // Step 3, imported: say what connecting does, then let the person decide.
    async function imported(source) {
        changed = true;
        step(3, '连接');
        const [s, kernel, devices] = await Promise.all([
            read(lasting, 'status', { source }).catch(() => null),
            u.rpc('kernel_read', { action: 'status' }).catch(() => ({})),
            u.rpc('devices').catch(() => ({ items: [] })),
        ]);
        const { saved } = await u.rpc('status');
        const mode = modeNames.find(([id]) => id === saved.mode)?.[1] || '智能';
        body.replaceChildren(
            u.h('div', { class: 'ow-setup-result' },
                u.h('span', { class: 'ow-success-mark' }, icon('check', 22, 2)),
                u.h('strong', {}, '已导入 ' + (s?.name || '订阅')),
                u.h('small', { class: 'ow-num' }, [(s?.node_count ?? 0) + ' 个节点', '规则已就绪', kernel.selected ? '内核 ' + kernel.selected : '连接时下载内核'].join(' · '))),
            u.h('div', { class: 'ow-list ow-kv-list' },
                u.h('div', { class: 'ow-kv' }, u.h('span', { class: 'ow-label' }, u.h('span', {}, '代理模式'), u.h('small', {}, saved.mode === 'global' ? '全部流量走代理' : '大陆网站直连，其余走代理')), u.h('span', { class: 'ow-kv-value' }, mode)),
                u.h('div', { class: 'ow-kv' }, u.h('span', { class: 'ow-label' }, u.h('span', {}, '局域网设备'), u.h('small', {}, saved.policy?.default_direct ? '新设备默认直连' : '新设备默认走代理')), u.h('span', { class: 'ow-kv-value ow-num' }, (devices.items?.length ?? 0) + ' 台'))),
            u.foot(u.button('稍后', () => d.close()), u.button('现在连接', () => connect(), 'ow-primary')),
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
        const kernelStep = row('内核已就绪'), configStep = row('配置已生成'), takeover = row('接管流量');
        const heading = u.h('strong', {}, '正在连接');
        const foot = u.foot(u.button('在后台继续', () => d.close()));
        body.replaceChildren(
            u.h('div', { class: 'ow-setup-result' }, u.h('span', { class: 'ow-setup-power' }, icon('power', 24, 1.8)), heading),
            u.h('div', { class: 'ow-list ow-step-list' }, kernelStep.row, configStep.row, takeover.row),
            foot,
        );
        try {
            let kernel = await u.rpc('kernel_read', { action: 'status' });
            if (!kernel.selected) {
                kernelStep.row.children[1].textContent = '正在下载内核';
                kernel = await installLatest(lasting, new EventTarget());
            }
            kernelStep.done('内核已就绪');
            await u.write((saved) => u.run('start', { revision: saved.revision }));
            configStep.done();
            let st = null;
            for (let tries = 0; d.open && tries < 180; tries++) {
                st = await u.rpc('status');
                if (st.phase === 'running') break;
                if ((st.error && st.phase !== 'starting') || ['fail_open', 'protected', 'release_failed'].includes(st.phase))
                    throw new Error(st.error || '代理没有接管流量');
                takeover.note.textContent = st.confirmation_seconds > 0 ? '确认中 ' + st.confirmation_seconds + ' 秒' : '';
                await new Promise((resolve) => setTimeout(resolve, 1000));
            }
            if (!d.open) return;
            if (st?.phase !== 'running') throw new Error('代理还没有接管流量，可以稍后在首页查看');
            takeover.done();
        } catch (e) {
            if (!d.open || e.name === 'AbortError') return;
            const steps = [kernelStep, configStep, takeover].filter((x) => !x.finished);
            steps[0]?.fail();
            for (const x of steps.slice(1)) x.stop();
            heading.textContent = '没有连上';
            foot.replaceChildren(u.button('关闭', () => d.close()), u.button('重试', () => connect(), 'ow-primary'));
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
        const finish = u.button('完成', () => d.close(), 'ow-primary');
        body.replaceChildren(
            u.h('div', { class: 'ow-setup-result' }, badge(u, '已连接', 'success'), u.h('strong', {}, '全屋设备已经通过 OpenWeir 上网')),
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
                value.replaceChildren(v?.ok ? v.delay_ms + ' ms' : '超时');
            }
        } catch (_) {
            for (const [, [, value]] of rows) value.replaceChildren('—');
        }
    }
    environment();
}
// The subscription's editor: its name, link and UA, its routing; 恢复上一份快照 waits at the left
// and asks in the dialog's place.
async function editSource(u, s, agents) {
    const a = s.kind === 'external' ? agentField(u, agents, s) : null;
    const name = input(u, { type: 'text', value: s.name || '', required: true, maxlength: 128 });
    const previousURL = s.kind === 'external' ? (await sourceURL(u, s.source)).url || '' : '';
    const url = input(u, { type: 'url', value: previousURL, required: true, placeholder: 'https://', autocomplete: 'off', class: 'ow-mono' });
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
    const rollback = s.has_history && u.button('恢复上一份快照', () => u.confirm(
        '恢复上一份快照？',
        '「' + (s.name || '订阅') + '」回到上次更新前的节点和规则；当前这一版另存为快照，可以再换回来。',
        '恢复',
        async () => {
            await write(u, 'rollback', { source: s.source });
            await u.refresh();
        },
        { tone: 'primary', within: dialog },
    ), 'ow-text');
    const dialog = u.dialog('编辑订阅', form(u, controls, '保存', async () => {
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
        if (Object.keys(change).length && !(await importSource(u, s.source, content, undefined, undefined, change, undefined, dialog))) {
            // Cancelled or not applied: the editor shows the routing still in use.
            pick(s.rules || '');
            return;
        }
        dialog.close();
        await u.refresh();
    }, { secondary: rollback || null, cancel: u.button('取消', () => dialog.close()) }), { description: (s.name || '订阅') + ' · ' + kinds[s.kind] });
}
// Removing a plan, a link or a file, and signing out of an account, ask first: they cannot be had back.
function removeSource(u, s) {
    return u.confirm('移除「' + (s.name || '订阅') + '」？',
        '它的 ' + (s.node_count || 0) + ' 个节点、规则和历史快照会一起删掉，无法找回；需要时可以重新添加。',
        '移除',
        async () => {
            await write(u, 'revoke', { source: s.source });
            await u.refresh();
        });
}
function logout(u, account, plans) {
    return u.confirm('退出「' + account + '」账户？',
        '这个账户下 ' + plans.length + ' 个套餐的登录凭据、节点和快照都会删掉，无法找回；重新登录可以再导入。',
        '退出账户',
        async () => {
            await write(u, 'logout', { source: plans[0].source });
            await u.refresh();
        });
}
// Using another subscription replaces the house's nodes and rules; it says what changes, and it
// can be switched back, so the button is blue.
function useSource(u, s, current) {
    const facts = u.h('dl', { class: 'ow-facts' },
        u.h('div', {}, u.h('dt', {}, '节点'), u.h('dd', { class: 'ow-num' }, (current?.node_count ?? 0) + ' → ' + (s.node_count ?? 0))),
        ...((u.status.intent.policy?.groups || []).length ? [u.h('div', {}, u.h('dt', {}, '本地策略组', u.h('small', {}, (u.status.intent.policy.groups.map((g) => g.name).join('、')) + ' 保留，节点重新匹配')), u.h('dd'))] : []),
        u.h('div', {}, u.h('dt', {}, '设备', u.h('small', {}, '正在进行的连接断开重连，约 2 秒')), u.h('dd')));
    return u.confirm('改用「' + (s.name || '订阅') + '」？',
        '全屋改用它的节点和规则' + (current ? '，替换现在的「' + (current.name || '订阅') + '」' : '') + '；可以随时换回。',
        '设为当前',
        async () => {
            if (!s.ready && !(await importSource(u, s.source))) return false;
            await u.write((saved) => u.run('source', { source: s.source, revision: saved.revision }));
            await u.refresh();
            u.toast('已设为当前订阅', (s.name || '订阅') + ' · 设备已重新连接');
        },
        { tone: 'primary', detail: facts });
}
// The kinds of subscriptions, each under its head: a provider's account (one head an account), links,
// then files.
export async function subscriptions(u) {
    // The catalog names the groups an update's review lists.
    const [agents, prefs] = await Promise.all([read(u, 'agents'), u.rpc('network_preferences').catch(() => ({})), u.catalog().catch(() => null)]),
        sources = (u.sources || []).filter((s) => !s.revoked);
    const current = u.status.intent?.source;
    const currentSource = sources.find((s) => s.source === current);
    const feedback = new Map();
    const canRefresh = (s) => s.kind !== 'file' && !s.login_required;
    // 全部更新, or 重试 for the ones that failed: queued rows say they wait, and what failed ends in a
    // banner under the head with the reasons and 重试.
    const updateMany = async (list) => {
        const errors = [];
        const queue = list[Symbol.iterator]();
        const total = list.length;
        let done = 0;
        delete u.memory.updateAll;
        for (const s of list) {
            const line = feedback.get(s.source);
            if (!line) continue;
            line.hidden = false;
            line.textContent = '排队等待更新';
            delete line.dataset.tone;
        }
        const label = () => { updateAll.lastChild.textContent = '更新中 ' + done + ' / ' + total; };
        label();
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
                } catch (e) {
                    errors.push({ source: s.source, name: planName(s), reason: diagnosticMessage(e.message) });
                }
                done++;
                label();
            }
        };
        try {
            await Promise.all([worker(), worker()]);
        } finally {
            updateAll.lastChild.textContent = '全部更新';
        }
        if (errors.length) u.memory.updateAll = { total, errors, at: Date.now() };
        if (!u.signal.aborted) await u.refresh();
    };
    const updateAll = u.button('全部更新', () => updateMany(sources.filter(canRefresh)));
    const lastAll = u.memory.updateAll && Date.now() - u.memory.updateAll.at < 300000 ? u.memory.updateAll : null;
    const allBanner = lastAll && u.h('div', { class: 'ow-banner', 'data-tone': 'warning', role: 'status' },
        u.h('span', { class: 'ow-banner-text' }, '已更新 ' + (lastAll.total - lastAll.errors.length) + ' 个订阅，' + lastAll.errors.length + ' 个没有更新：'
            + lastAll.errors.map((x) => x.name + (x.reason ? '（' + x.reason + '）' : '')).join('；')),
        u.button('重试', () => updateMany(sources.filter((x) => canRefresh(x) && lastAll.errors.some((e) => e.source === x.source)))));
    updateAll.replaceChildren(icon('refresh', 16), u.h('span', {}, '全部更新'));
    updateAll.disabled = !sources.some(canRefresh);
    function sourceRow(s) {
        const warning = noticeSummary(s.notices);
        const pending = !s.last_failure && canRefresh(s) ? s.pending_update : null;
        const importing = !!u.memory.importing?.has(s.source);
        const isCurrent = current === s.source;
        // A plan that ran out fails its updates until it is renewed on the provider's site.
        const expired = planExpired(s);
        // The row's state: in use, waiting, failing, fetching.
        const state = importing ? u.h('span', { class: 'ow-loading' }, u.h('span', { class: 'ow-spinner ow-sm' }), s.kind === 'file' ? '正在导入…' : '正在获取…')
            : s.login_required ? badge(u, '登录已失效', 'error')
            : expired ? badge(u, '已到期', 'error')
            : s.last_failure ? badge(u, '更新失败', 'error')
            : pending?.code === 'confirmation_required' ? badge(u, '变更待确认', 'warning')
            : pending ? badge(u, '新版本无法使用', 'warning')
            : s.suspended ? badge(u, '套餐暂不可用', 'warning')
            : isCurrent ? badge(u, '使用中', 'info')
            : s.kind === 'file' ? badge(u, '文件') : null;
        // Its line: what it holds, its plan, when it was updated and what that changed, or why it failed.
        const message = u.h('div', { class: 'ow-source-status', role: 'status', hidden: true, 'data-tone': null, 'data-state': null });
        feedback.set(s.source, message);
        const plan = s.usage || s.plan,
            used = plan ? (Number(plan.upload) || 0) + (Number(plan.download) || 0) : 0,
            share = plan?.total > 0 ? Math.min(1, used / plan.total) : 0;
        const updated = when(s.updated_at);
        const interval = s.kind !== 'file' && Number.isInteger(prefs.update_hours) && prefs.update_hours > 0 ? '每 ' + prefs.update_hours + ' 小时自动更新' : '';
        const agentLabel = s.kind === 'external' && (s.custom_agent ? '自定义 UA' : '');
        const facts = [
            (s.node_count || 0) + ' 个节点',
            plan && (plan.total > 0 ? '已用 ' + bytes(used) + ' / ' + bytes(plan.total) : '已用 ' + bytes(used)),
            plan && !expired && (plan.expireAt ? day(plan.expireAt) + ' 到期' : !s.usage || s.usage.no_expiry ? '长期有效' : ''),
            !plan && (formats[s.format] || s.format),
            agentLabel,
            s.login_required ? '重新登录后恢复更新'
                : expired ? '套餐' + (plan.expireAt ? '已于 ' + day(plan.expireAt) + ' ' : '已') + '到期，续费后点「更新」恢复'
                : s.last_failure ? failureMessage(s.last_failure, s.last_provider, s.last_tls) + (s.ready && updated ? '，正在用 ' + updated + ' 的版本' : s.ready ? '，已保留上次配置' : '')
                : pending ? pendingMessage(pending)
                : s.needs_refresh ? (s.kind === 'file' ? '内核已切换，请重新导入原文件以生成配置' : '内核已切换，等待重新获取订阅')
                : updated && [(s.kind === 'file' ? updated + ' 导入' : updated + ' 更新'), s.last_change && '新增 ' + s.last_change.added + '、移除 ' + s.last_change.removed].filter(Boolean).join('，'),
            !updated && interval,
        ].filter(Boolean);
        const line = u.h('small', { class: 'ow-source-line' + (s.last_failure || s.login_required || expired ? ' is-bad' : '') }, facts.join(' · '));
        if (warning && !s.last_failure) line.append(' · ', u.h('details', { class: 'ow-notices' }, u.h('summary', {}, warning.split(' · ')[0]), review(u, s)));
        const meter = plan?.total > 0 && u.h('div', { class: 'ow-meter' + (s.login_required || s.last_failure && share >= 1 ? ' bad' : s.suspended ? ' off' : share >= 0.8 ? ' warn' : ''), role: 'img', 'aria-label': '已用套餐流量 ' + Math.round(share * 100) + '%' },
            u.h('i', { style: { width: (share * 100).toFixed(1) + '%' } }));
        const refresh = () => importSource(u, s.source, '', message).then(async ok => {
            if (!ok || u.signal.aborted) return;
            const next = await read(u, 'status', { source: s.source });
            if (u.signal.aborted) return;
            if (next.revoked || !next.source) return u.refresh();
            const index = sources.indexOf(s);
            if (index < 0) return;
            sources[index] = next;
            const original = u.sources.indexOf(s);
            if (original >= 0) u.sources[original] = next;
            const replacement = sourceRow(next);
            // Focus in the row moves to the same button on the new one, or to its 更新 where that
            // button is gone, as a pending update's is once the update applied.
            const focused = row.contains(document.activeElement) && (document.activeElement.dataset.action || 'update');
            row.replaceWith(replacement);
            if (focused)
                (replacement.querySelector('[data-action="' + focused + '"]') || replacement.querySelector('[data-action="update"]'))
                    ?.focus({ preventScroll: true });
            updateAll.disabled = !sources.some(canRefresh);
        });
        // The row's update. A pending update's button runs it too, to open the update's review: the
        // two share one run, and both read busy until it ends, so a second review cannot stack on it.
        let running = null;
        const runUpdate = () => {
            if (s.kind === 'file') return reimport(u, s.source, message);
            if (s.login_required) return loginDialog(u);
            if (!running) {
                const busy = (on) => {
                    for (const b of [main, more].filter(Boolean))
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
        // One button at the right says the next step; the rest wait in ⋯.
        const renewal = expired && /^https:\/\//.test(s.origin || '') ? s.origin : '';
        const word = importing ? '更新' : s.kind === 'file' ? '重新导入…' : s.login_required ? '重新登录' : renewal ? '去续费' : expired ? '更新' : s.last_failure ? '重试'
            : pending ? pendingUpdates[pending.code]?.action || '查看' : '更新';
        const main = u.button(word, renewal ? () => window.open(renewal, '_blank', 'noopener') : runUpdate, 'ow-sm');
        main.disabled = importing;
        main.dataset.action = pending ? 'pending' : 'update';
        const removable = !isCurrent;
        const more = u.menu((s.name || '订阅') + ' 的操作', () => [
            !isCurrent && ['设为当前订阅…', () => useSource(u, s, currentSource), { disabled: !!s.login_required || !!s.suspended || (!s.ready && s.kind === 'file') || importing }],
            ['编辑…', () => editSource(u, s, agents), { disabled: importing }],
            s.kind !== 'file' && !pending && (!s.last_failure || renewal) && !s.login_required && ['立即更新', runUpdate, { disabled: importing }],
            '-',
            [s.kind === 'platform' ? '移除此套餐…' : '移除…', () => removeSource(u, s), { danger: removable, disabled: !removable, note: removable ? '' : '使用中' }],
        ]);
        more.dataset.action = 'more';
        more.disabled = importing;
        // The row's other actions report under it; a failed background import is told here too,
        // unless the line above already shows the failure the router recorded.
        const rowLine = u.feedback(null, 'source:' + s.source, { covered: !!s.last_failure });
        const heading = 'ow-source-' + ids();
        const row = u.h('div', { class: 'ow-source-row' + (isCurrent ? ' is-current' : ''), 'data-kind': s.kind, 'data-source': s.source },
            u.h('div', { class: 'ow-source-main' },
                u.h('div', { class: 'ow-source-title' }, u.h('strong', { id: heading, title: s.name || '订阅' }, planName(s)), state),
                meter, line, message),
            u.h('div', { class: 'ow-actions' }, main, more),
            rowLine);
        // Every row has the same buttons; the subscription's name tells them apart.
        for (const b of row.querySelectorAll('button')) b.setAttribute('aria-describedby', heading);
        attach(row, rowLine);
        return row;
    }
    // A provider's plans sit under the account; the plan's own name is what follows the provider's.
    const planName = (s) => (s.kind === 'platform' && s.name?.includes(' · ') ? s.name.slice(s.name.indexOf(' · ') + 3) : s.name || '订阅');
    const accounts = new Map();
    for (const s of sources.filter((x) => x.kind === 'platform')) {
        const key = s.origin || s.name?.split(' · ')[0] || s.source;
        if (!accounts.has(key)) accounts.set(key, []);
        accounts.get(key).push(s);
    }
    const section = (mark, title, note, more, rows) => u.h('section', { class: 'ow-source-group', 'aria-label': title },
        u.h('div', { class: 'ow-source-group-head' }, mark, u.h('strong', {}, title), u.h('small', {}, note), u.h('span', { class: 'ow-spacer' }), more),
        u.h('div', { class: 'ow-list' }, ...rows.map(sourceRow)));
    const groups = [];
    for (const [key, plans] of accounts) {
        const name = plans[0].name?.split(' · ')[0] || host(key);
        const more = u.menu(name + ' 账户的操作', [['退出账户…', () => logout(u, name, plans), { danger: true }]]);
        groups.push(section(u.h('span', { class: 'ow-source-mark ow-plain' }, logo(18)), name, ['服务商账户', host(key)].filter(Boolean).join(' · '), more, plans));
    }
    const links = sources.filter((s) => s.kind === 'external');
    if (links.length) groups.push(section(u.h('span', { class: 'ow-source-mark' }, icon('link', 14)), '链接订阅', '无需账号', null, links));
    const files = sources.filter((s) => s.kind === 'file');
    if (files.length) groups.push(section(u.h('span', { class: 'ow-source-mark' }, icon('file', 14)), '本地文件', '不会自动更新', null, files));
    const add = u.menu('添加订阅', [
        [[icon('user', 16), '登录服务商…'], () => loginDialog(u)],
        [[icon('link', 16), '添加订阅链接…'], () => linkDialog(u, agents)],
        [[icon('file', 16), '导入配置文件…'], () => fileDialog(u)],
    ], { trigger: u.h('button', { type: 'button', class: 'ow-primary', 'data-focus-key': 'add-source' }, icon('plus', 16), '添加', icon('chevron', 14, 2)) });
    const toolbar = u.h('div', { class: 'ow-page-head' },
        u.h('div', { class: 'ow-page-title' }, u.h('h1', {}, '订阅'), u.h('span', { class: 'ow-page-note' }, '当前订阅决定首页的节点和规则')),
        actions(u, updateAll, add));
    const body = u.h(
        'div',
        { class: 'ow-stack ow-sources-page' },
        toolbar,
        allBanner,
        u.feedback(toolbar, 'update-all'),
        sources.length
            ? u.h('div', { class: 'ow-source-groups' }, ...groups)
            : emptyState({ icon: 'inbox', title: '尚未添加订阅', text: '登录服务商、粘贴订阅链接或从文件导入节点。', action: u.button('添加订阅', () => loginDialog(u), 'ow-primary') }),
        sources.length > 1 && u.h('p', { class: 'ow-muted ow-page-foot' }, '同一时间只用一个订阅；在 ⋯ 菜单里「设为当前订阅」，确认后全屋改用它的节点和规则'),
    );
    if (u.detail === 'add') u.afterRender = () => {
        history.replaceState(history.state, '', '#subscriptions');
        loginDialog(u);
    };
    return body;
}
