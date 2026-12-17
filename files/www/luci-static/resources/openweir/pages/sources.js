import { fill, kv, planExpired, bytes, tlsMessage, datetime, day, attach, diagnosticMessage, providerErrors, icon, providerMark, siteLogo, emptyState, badge as statusBadge, modeNames } from '../dom.js';
import { installLatest, kernelVersion } from './versions.js';
import { environmentRows, environmentReady, firewallName } from './environment.js';
import { t, tc } from '../i18n.js';
import { login } from './signin.js';
import { accountsOf, accountSection, accountPage, signInCard, signInAgain } from './accounts.js';
// Subscription secrets are submitted directly to rpcd and never enter a route, storage key or
// display label.
const formats = {
    openweir: 'OpenWeir YAML',
    'sing-box': 'sing-box JSON',
    clash: 'Clash YAML',
    uri: t('节点链接'),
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
const kinds = { platform: t('服务商账户'), file: t('本地文件'), external: t('链接订阅') };
const untitled = tc('name', '订阅');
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
// Why a subscription routes by the built-in rules (the profile's template.reason).
const templateReasons = {
    requested: () => t('已选择内置规则'),
    no_rules: () => t('订阅未附带分流规则'),
    no_match: () => t('订阅规则缺少最终规则'),
    dropped_rules: (x) => t('{dropped} / {n} 条订阅规则无法使用', { dropped: x.dropped, n: x.total }),
};
function templateLine(template) {
    const reason = templateReasons[template.reason]?.(template);
    return [t('内置分流规则'), reason, t('规则版本 {version}', { version: day(template.version) }), template.cached ? t('暂用本机副本') : '']
        .filter(Boolean)
        .join(' · ');
}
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
    const label = provider.kind === 'rule' ? t('规则提供方') : t('节点提供方');
    const issue = [label, provider.file, http ? t('返回 HTTP {status}', { status: http[1] }) : cert || providerErrors[code] || t('引用文件读取失败')].filter(Boolean).join(' · ');
    const rows = provider.template_warnings ? noticeRows([{code:'platform_routing_warnings', at:provider.template_warnings}]) : [];
    return rows.length ? t('{issue}。模板提醒：{warnings}', { issue, warnings: rows.map(row => row.text).join(t('；')) }) : issue;
}
// An update that an automatic refresh downloaded but did not apply (the source's pending_update),
// and the button on its card that runs the card's update to review it.
const pendingUpdates = {
    confirmation_required: { text: t('自动更新发现变更待确认，确认前节点和规则保持不变'), action: t('查看并确认') },
    update_blocked: { text: t('自动更新取到的新版本无法使用，已保留上次配置'), action: t('查看原因') },
};
function pendingMessage(pending) {
    const details = (pending.notices || []).map((code) => notices[code] || diagnosticMessage(code)).filter(Boolean).slice(0, 2);
    return [pendingUpdates[pending.code]?.text || t('自动更新取到的新版本尚未应用'), ...details].join(' · ');
}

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
        if (u.signal.aborted) return false;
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
function agentField(u, agents, existing) {
    // Only the presets; a custom UA saved earlier stays selectable on that source.
    const choices = [...agents.map((x) => [x, x]), ...(existing?.custom_agent ? [['custom', t('自定义 UA')]] : [])];
    const selected = existing?.custom_agent ? 'custom' : existing?.agent || agents[0];
    const sel = choice(u, choices, selected, t('订阅请求 UA'));
    const custom = input(u, {
        type: 'text',
        maxlength: 256,
        placeholder: existing?.custom_agent ? t('留空保留当前自定义 UA') : 'User-Agent',
        autocomplete: 'off',
        'aria-label': t('自定义 UA'),
    });
    const update = () => {
        custom.hidden = sel.value !== 'custom';
        custom.disabled = custom.hidden;
        custom.required = !custom.hidden && !existing?.custom_agent;
    };
    sel.addEventListener('change', update);
    update();
    return {
        node: u.h('div', { class: 'ow-stack' }, field(u, t('订阅请求 UA'), sel, t('部分订阅按 UA 返回不同格式')), custom),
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
            if (failure) u.tell(['source:' + config.id, 'sources'], [config.name, t('导入失败'), failure].filter(Boolean).join(' · '));
            else if (done) {
                const s = await read(background, 'status', { source: config.id }).catch(() => null);
                u.notify(t('已添加订阅「{name}」，节点和规则已导入', { name: s?.name || config.name || untitled }), 'info');
            }
        });
    return true;
}
// 添加 › 添加订阅链接…: the link, a name, and the request UA.
async function linkDialog(u) {
    const agents = await read(u, 'agents');
    const link = input(u, { type: 'url', required: true, placeholder: 'https://', autocomplete: 'off', class: 'ow-mono' });
    const name = input(u, { type: 'text', maxlength: 128, placeholder: t('留空则用订阅名或域名') });
    const a = agentField(u, agents);
    const configured = { id: '' };
    const d = u.dialog(t('从链接导入'), form(u, [field(u, t('订阅链接'), link), field(u, t('名称'), name), a.node], t('添加并导入'), async () => {
        if (!configured.id) configured.id = 'src-' + ids();
        await saveNewSource(u, { id: configured.id, name: name.value.trim(), kind: 'external', url: link.value.trim(), user_agent: a.values().user_agent }, '', () => d.close());
    }, { cancel: u.button(t('取消'), () => d.close()) }));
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
// 添加 › 导入配置文件…: the file, then a name.
function fileDialog(u) {
    const name = input(u, { type: 'text', maxlength: 128, placeholder: t('留空则用文件名') });
    let submit;
    const f = filePicker(u, (item) => { if (submit) submit.disabled = !item; });
    const configured = { id: '' };
    const body = form(u, [f.node, field(u, t('名称'), name), u.h('small', { class: 'ow-hint' }, t('本地文件不会自动更新；要换内容时在订阅行的 ⋯ 里「重新导入…」'))], t('导入'), async () => {
        const content = await f.text();
        if (!configured.id) configured.id = 'src-' + ids();
        const named = name.value.trim() || (f.input.files[0]?.name || '').replace(/\.[^.]*$/, '') || t('本地文件');
        await saveNewSource(u, { id: configured.id, name: named, kind: 'file' }, content, () => d.close());
    }, { cancel: u.button(t('取消'), () => d.close()) });
    submit = body.querySelector('.ow-primary');
    submit.disabled = true;
    const d = u.dialog(t('导入文件'), body);
    return d;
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
    const dialog = u.dialog(t('编辑订阅'), form(u, controls, t('保存'), async () => {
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
    }, { secondary: rollback || null, cancel: u.button(t('取消'), () => dialog.close()) }), { description: (s.name || untitled) + ' · ' + kinds[s.kind] });
}
// Removing a plan, a link or a file, and signing out of an account, ask first: they cannot be had back.
function removeSource(u, s) {
    return u.confirm(t('移除「{name}」？', { name: s.name || untitled }),
        t('它的 {n} 个节点、规则和历史快照会一起删掉，无法找回；需要时可以重新添加。', { n: s.node_count || 0 }),
        t('移除'),
        async () => {
            await write(u, 'revoke', { source: s.source });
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
            await u.refresh();
        });
}
// Using another subscription replaces the house's nodes and rules; it says what changes, and it
// can be switched back, so the button is blue.
function useSource(u, s, current) {
    const facts = u.h('dl', { class: 'ow-facts' },
        u.h('div', {}, u.h('dt', {}, t('节点')), u.h('dd', { class: 'ow-num' }, (current?.node_count ?? 0) + ' → ' + (s.node_count ?? 0))),
        u.h('div', {}, u.h('dt', {}, t('分流方案'), u.h('small', {}, t('不变，策略组按名称重新匹配节点'))), u.h('dd')),
        u.h('div', {}, u.h('dt', {}, t('设备'), u.h('small', {}, t('正在进行的连接断开重连，约 2 秒'))), u.h('dd')));
    return u.confirm(t('改用「{name}」？', { name: s.name || untitled }),
        current ? t('全屋改用它的节点，替换现在的「{current}」；可以随时换回。', { current: current.name || untitled }) : t('全屋改用它的节点；可以随时换回。'),
        t('设为当前'),
        async () => {
            if (!s.ready && !(await importSource(u, s.source))) return false;
            await u.write((saved) => u.run('source', { source: s.source, revision: saved.revision }));
            await u.refresh();
            u.toast(t('已设为当前订阅'), t('{name} · 设备已重新连接', { name: s.name || untitled }));
        },
        { tone: 'primary', detail: facts });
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
    const next = used.includes(s.source) ? used.filter((x) => x !== s.source) : [...used, s.source];
    return next.length ? useTogether(u, next) : null;
}
function combineSwitch(u) {
    const on = combined(u);
    const b = u.button('', async () => {
        if (!on) {
            u.memory.combine = true;
            return u.refresh();
        }
        u.memory.combine = false;
        if ((u.status.intent?.pool || []).length) await useTogether(u, usedSources(u).slice(0, 1));
        else await u.refresh();
    }, 'ow-switch');
    b.setAttribute('role', 'switch');
    b.setAttribute('aria-checked', String(on));
    b.setAttribute('aria-label', t('同时使用多个订阅'));
    b.dataset.focusKey = 'combine';
    return kv(t('同时使用多个订阅'), on ? t('在订阅上启用或停用，至少保留一个') : t('同时启用多个订阅，节点按地区合并'), b);
}
// 订阅自动更新, as in 设置: every subscription on the router's one interval.
export const autoUpdate = (prefs, on) => (on && !(prefs.update_hours > 0) ? { auto_update: true, update_hours: 6 } : { auto_update: on });
function autoSwitch(u, prefs) {
    const on = prefs.auto_update === true;
    const b = u.button('', async () => {
        await u.run('save_network', { args: autoUpdate(prefs, !on) });
        await u.refresh();
    }, 'ow-switch');
    b.setAttribute('role', 'switch');
    b.setAttribute('aria-checked', String(on));
    b.setAttribute('aria-label', t('订阅自动更新'));
    b.dataset.focusKey = 'auto-update';
    const row = kv(t('订阅自动更新'), on ? t('每 {n} 小时自动更新', { n: prefs.update_hours }) : t('只在手动更新时获取'), b);
    return [row, u.feedback(row, 'auto-update')];
}
// 节点按延迟排序: a region's nodes on the home page, fastest first and unmeasured last, as the apps list them.
function sortSwitch(u, prefs) {
    const on = prefs.sort_by_latency !== false;
    const b = u.button('', async () => {
        await u.run('save_network', { args: { sort_by_latency: !on } });
        await u.refresh();
    }, 'ow-switch');
    b.setAttribute('role', 'switch');
    b.setAttribute('aria-checked', String(on));
    b.setAttribute('aria-label', t('节点按延迟排序'));
    b.dataset.focusKey = 'sort-latency';
    const row = kv(t('节点按延迟排序'), t('延迟低的在前'), b);
    return [row, u.feedback(row, 'sort-latency')];
}
// The rows of subscriptions the 订阅 and 账号 pages share: each row's state, line and actions, and
// 全部更新 over the rows given.
export async function rowKit(u, sources) {
    // The catalog names the groups an update's review lists.
    const [agents, prefs] = await Promise.all([read(u, 'agents'), u.rpc('network_preferences').catch(() => ({})), u.catalog().catch(() => null)]);
    const current = u.status.intent?.source;
    const combine = combined(u);
    const currentSource = (u.sources || []).find((s) => s.source === current);
    const overrides = u.status.intent?.policy?.overrides || {};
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
            line.textContent = t('排队等待更新');
            delete line.dataset.tone;
        }
        const label = () => { updateAll.lastChild.textContent = t('更新中 {done} / {total}', { done, total }); };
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
            updateAll.lastChild.textContent = t('全部更新');
        }
        if (errors.length) u.memory.updateAll = { total, errors, at: Date.now() };
        if (!u.signal.aborted) await u.refresh();
    };
    const updateAll = u.button(t('全部更新'), () => updateMany(sources.filter(canRefresh)));
    const lastAll = u.memory.updateAll && Date.now() - u.memory.updateAll.at < 300000 ? u.memory.updateAll : null;
    const allBanner = lastAll && u.h('div', { class: 'ow-banner', 'data-tone': 'warning', role: 'status' },
        u.h('span', { class: 'ow-banner-text' }, t('已更新 {n} 个订阅，{failed} 个没有更新：{list}', {
            n: lastAll.total - lastAll.errors.length,
            failed: lastAll.errors.length,
            list: lastAll.errors.map((x) => (x.reason ? t('{name}（{reason}）', { name: x.name, reason: x.reason }) : x.name)).join(t('；')),
        })),
        u.button(t('重试'), () => updateMany(sources.filter((x) => canRefresh(x) && lastAll.errors.some((e) => e.source === x.source)))));
    updateAll.replaceChildren(icon('refresh', 16), u.h('span', {}, t('全部更新')));
    updateAll.disabled = !sources.some(canRefresh);
    function sourceRow(s) {
        const warning = noticeSummary(s.notices);
        const pending = !s.last_failure && canRefresh(s) ? s.pending_update : null;
        const importing = !!u.memory.importing?.has(s.source);
        const isCurrent = current === s.source;
        const together = !isCurrent && (u.status.intent.pool || []).includes(s.source);
        const using = isCurrent || together;
        // A plan that ran out fails its updates until it is renewed on the provider's site.
        const expired = planExpired(s);
        // The row's state: in use, waiting, failing, fetching.
        const state = importing ? u.h('span', { class: 'ow-loading' }, u.h('span', { class: 'ow-spinner ow-sm' }), s.kind === 'file' ? t('正在导入…') : t('正在获取…'))
            : s.login_required ? badge(u, t('登录已失效'), 'error')
            : expired ? badge(u, t('已到期'), 'error')
            : s.last_failure ? badge(u, t('更新失败'), 'error')
            : pending?.code === 'confirmation_required' ? badge(u, t('变更待确认'), 'warning')
            : pending ? badge(u, t('新版本无法使用'), 'warning')
            : s.suspended ? badge(u, t('套餐暂不可用'), 'warning')
            : using && combine ? badge(u, t('已启用'), 'success')
            : isCurrent ? badge(u, t('使用中'), 'info')
            : s.kind === 'file' ? badge(u, t('文件')) : null;
        // Its line: what it holds, its plan, when it was updated and what that changed, or why it failed.
        const message = u.h('div', { class: 'ow-source-status', role: 'status', hidden: true, 'data-tone': null, 'data-state': null });
        feedback.set(s.source, message);
        const plan = s.usage || s.plan,
            used = plan ? (Number(plan.upload) || 0) + (Number(plan.download) || 0) : 0,
            share = plan?.total > 0 ? Math.min(1, used / plan.total) : 0;
        const updated = when(s.updated_at);
        const interval = s.kind === 'file' || prefs.auto_update !== true ? '' : Number.isInteger(prefs.update_hours) && prefs.update_hours > 0 ? t('每 {n} 小时自动更新', { n: prefs.update_hours }) : '';
        const failure = s.last_failure && failureMessage(s.last_failure, s.last_provider, s.last_tls);
        const agentLabel = s.kind === 'external' && (s.custom_agent ? t('自定义 UA') : '');
        const facts = [
            t('{n} 个节点', { n: s.node_count || 0 }),
            plan && (plan.total > 0 ? t('已用 {used} / {total}', { used: bytes(used), total: bytes(plan.total) }) : t('已用 {used}', { used: bytes(used) })),
            plan && !expired && (plan.expireAt ? t('{date} 到期', { date: day(plan.expireAt) }) : !s.usage || s.usage.no_expiry ? t('长期有效') : ''),
            !plan && (formats[s.format] || s.format),
            overrides[s.source] && t('已覆写'),
            agentLabel,
            s.login_required ? t('重新登录后恢复更新')
                : expired ? (plan.expireAt ? t('套餐已于 {date} 到期，续费后点「更新」恢复', { date: day(plan.expireAt) }) : t('套餐已到期，续费后点「更新」恢复'))
                : s.last_failure ? (s.ready && updated ? t('{reason}，正在用 {time} 的版本', { reason: failure, time: updated }) : s.ready ? t('{reason}，已保留上次配置', { reason: failure }) : failure)
                : pending ? pendingMessage(pending)
                : s.needs_refresh ? (s.kind === 'file' ? t('内核已切换，请重新导入原文件以生成配置') : t('内核已切换，等待重新获取订阅'))
                : updated && [(s.kind === 'file' ? t('{time} 导入', { time: updated }) : t('{time} 更新', { time: updated })), s.last_change && t('新增 {added}、移除 {removed}', { added: s.last_change.added, removed: s.last_change.removed })].filter(Boolean).join(t('，')),
            (!updated || s.kind !== 'file' && !s.last_failure && !pending) && interval,
        ].filter(Boolean);
        const line = u.h('small', { class: 'ow-source-line' + (s.last_failure || s.login_required || expired ? ' is-bad' : '') }, facts.join(' · '));
        if (warning && !s.last_failure) line.append(' · ', u.h('details', { class: 'ow-notices' }, u.h('summary', {}, warning.split(' · ')[0]), review(u, s)));
        const meter = plan?.total > 0 && u.h('div', { class: 'ow-meter' + (s.login_required || s.last_failure && share >= 1 ? ' bad' : s.suspended ? ' off' : share >= 0.8 ? ' warn' : ''), role: 'img', 'aria-label': t('已用套餐流量 {percent}%', { percent: Math.round(share * 100) }) },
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
            if (s.login_required) return u.go('subscriptions/login:' + s.source);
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
        const word = importing ? t('更新') : s.pasted ? t('导入更多…') : s.kind === 'file' ? t('重新导入…') : s.login_required ? t('重新登录…') : renewal ? t('续费') : expired ? t('更新') : s.last_failure ? t('重试')
            : pending ? pendingUpdates[pending.code]?.action || t('查看') : t('更新');
        const main = u.button(word, renewal ? () => window.open(renewal + '/subscription?id=' + (s.plan?.id || ''), '_blank', 'noopener') : s.pasted ? () => nodesDialog(u, s) : runUpdate, 'ow-sm');
        if (renewal) main.append(icon('external', 12));
        main.disabled = importing;
        main.dataset.action = pending ? 'pending' : 'update';
        const removable = !isCurrent;
        const more = u.menu(t('{name} 的操作', { name: s.name || untitled }), () => [
            !isCurrent && [t('设为当前订阅…'), () => useSource(u, s, currentSource), { disabled: !!s.login_required || !!s.suspended || (!s.ready && s.kind === 'file') || importing }],
            !isCurrent && current && [t('和当前订阅一起用'), () => toggleUsed(u, s), { on: together, disabled: !together && (!s.ready || !!s.login_required || !!s.suspended || importing) }],
            s.kind !== 'platform' && [t('编辑…'), () => editSource(u, s), { disabled: importing }],
            s.kind !== 'file' && !pending && (!s.last_failure || renewal) && !s.login_required && [t('立即更新'), runUpdate, { disabled: importing }],
            s.kind === 'external' && [t('复制订阅链接'), () => copyLink(u, s, rowLine)],
            [t('编辑覆写…'), () => overrideDialog(u, s)],
            s.kind !== 'platform' && '-',
            s.kind !== 'platform' && [t('移除…'), () => removeSource(u, s), { danger: removable, disabled: !removable, note: removable ? '' : t('使用中') }],
        ]);
        more.dataset.action = 'more';
        more.disabled = importing;
        // The row's other actions report under it; a failed background import is told here too,
        // unless the line above already shows the failure the router recorded.
        const rowLine = u.feedback(null, 'source:' + s.source, { covered: !!s.last_failure });
        const heading = 'ow-source-' + ids();
        // Using several, each subscription has its own switch; the last one in use keeps its place.
        let use = null;
        if (combine && (using || (s.ready && !s.login_required && !s.suspended))) {
            use = u.button('', () => toggleUsed(u, s), 'ow-switch');
            use.setAttribute('role', 'switch');
            use.setAttribute('aria-checked', String(using));
            use.setAttribute('aria-label', t('启用'));
            use.dataset.action = 'use';
            if (using && usedSources(u).length === 1) {
                use.setAttribute('aria-disabled', 'true');
                use.title = t('至少保留一个');
            }
        }
        const row = u.h('div', { class: 'ow-source-row' + (using ? ' is-current' : ''), 'data-kind': s.kind, 'data-source': s.source },
            u.h('div', { class: 'ow-source-main' },
                u.h('div', { class: 'ow-source-title' }, u.h('strong', { id: heading, title: s.name || untitled }, planName(s)), state),
                meter, line, message),
            u.h('div', { class: 'ow-actions' }, main, more, use),
            rowLine);
        // Every row has the same buttons; the subscription's name tells them apart.
        for (const b of row.querySelectorAll('button')) b.setAttribute('aria-describedby', heading);
        attach(row, rowLine);
        return row;
    }
    // A provider's plans sit under the account; the plan's own name is what follows the provider's.
    const planName = (s) => (s.kind === 'platform' && s.name?.includes(' · ') ? s.name.slice(s.name.indexOf(' · ') + 3) : s.name || untitled);
    return { sourceRow, updateMany, updateAll, allBanner, planName, canRefresh, prefs };
}
// 订阅: each provider account with its subscriptions, then links, files and pasted nodes, each under
// its head, and the overrides.
export async function subscriptions(u) {
    const live = (u.sources || []).filter((s) => !s.revoked);
    const sources = live.filter((s) => s.kind !== 'platform');
    const accounts = accountsOf(live.filter((s) => s.kind === 'platform'));
    const kit = await rowKit(u, live);
    // #subscriptions/account:<a subscription of it> is the account; one signed out since goes back.
    if (u.detail.startsWith('account:')) {
        const plans = accounts.find((list) => list.some((s) => s.source === u.detail.slice(8)));
        if (plans) return accountPage(u, kit, plans);
        history.replaceState(history.state, '', '#subscriptions');
    }
    const section = (mark, title, note, rows) => u.h('section', { class: 'ow-source-group', 'aria-label': title },
        u.h('div', { class: 'ow-source-group-head' }, u.h('span', { class: 'ow-source-mark' }, icon(mark, 14)), u.h('strong', {}, title), u.h('small', {}, note)),
        u.h('div', { class: 'ow-list' }, ...rows));
    const groups = accounts.map((plans) => accountSection(u, kit, plans));
    const links = sources.filter((s) => s.kind === 'external');
    if (links.length) groups.push(section('link', tc('section', '链接订阅'), t('无需账号'), links.map(kit.sourceRow)));
    const files = sources.filter((s) => s.kind === 'file' && !s.pasted);
    if (files.length) groups.push(section('file', tc('section', '本地文件'), t('不会自动更新'), files.map(kit.sourceRow)));
    const pasted = sources.filter((s) => s.kind === 'file' && s.pasted);
    if (pasted.length) groups.push(section('layers', t('导入的节点'), t('粘贴的分享链接，不会自动更新'), pasted.map(kit.sourceRow)));
    // 全局覆写: one YAML merged into every subscription, before each one's own.
    const global = u.status.intent?.policy?.override || '';
    const lines = global.split('\n').filter((l) => l.trim() && !l.trim().startsWith('#')).length;
    const globalRow = u.h('div', { class: 'ow-source-row' },
        u.h('div', { class: 'ow-source-main' },
            u.h('div', { class: 'ow-source-title' }, u.h('strong', {}, t('全局覆写'))),
            u.h('small', { class: 'ow-source-line' }, [t('对所有订阅生效，在各订阅自己的覆写之前合并'), lines ? t('已设置 {n} 行', { n: lines }) : t('未设置')].join(' · '))),
        u.h('div', { class: 'ow-actions' }, u.button(t('编辑…'), () => overrideDialog(u, null), 'ow-sm')));
    if (live.length || global) groups.push(section('pencil', t('覆写'), t('订阅运行前合并的一段 YAML'), [globalRow]));
    // Signing in to a provider opens its steps at the top of the page.
    const slot = u.h('div', { class: 'ow-signin-slot' });
    const empty = !live.length && emptyState({ icon: 'inbox', title: t('还没有订阅'), text: t('登录服务商账户，或者从链接导入、导入文件、粘贴节点。'),
        action: u.h('div', { class: 'ow-actions' }, u.button(t('登录服务商'), () => signIn(), 'ow-primary'), u.button(t('从链接导入…'), () => linkDialog(u))) });
    const signIn = (start = null) => signInCard(u, slot, { first: !live.length, start, hide: [empty].filter(Boolean) });
    const add = u.menu(t('添加订阅'), [
        [[icon('user', 16), t('添加服务商')], () => signIn()],
        '-',
        [[icon('link', 16), t('从链接导入…')], () => linkDialog(u)],
        [[icon('file', 16), t('导入文件…')], () => fileDialog(u)],
        [[icon('layers', 16), t('导入节点…')], () => nodesDialog(u)],
    ], { trigger: u.h('button', { type: 'button', class: 'ow-primary', 'data-focus-key': 'add-source' }, icon('plus', 16), t('添加'), icon('chevron', 14, 2)) });
    const toolbar = u.h('div', { class: 'ow-page-head' },
        u.h('div', { class: 'ow-page-title' }, u.h('h1', {}, t('订阅')), u.h('span', { class: 'ow-page-note' }, t('订阅提供节点，分流按规则页的方案'))),
        actions(u, kit.updateAll, add));
    const body = u.h(
        'div',
        { class: 'ow-stack ow-sources-page' },
        toolbar,
        kit.allBanner,
        u.feedback(toolbar, 'update-all'),
        slot,
        live.length > 0 && u.h('div', { class: 'ow-list ow-combine' }, live.length > 1 && combineSwitch(u), ...autoSwitch(u, kit.prefs), ...sortSwitch(u, kit.prefs)),
        empty || u.h('div', { class: 'ow-source-groups' }, ...groups),
    );
    // #subscriptions/link opens the link import, as the sign-in's 「从链接导入…」 does;
    // #subscriptions/login:<subscription> signs its account in again.
    const relogin = u.detail.startsWith('login:') && live.find((s) => s.source === u.detail.slice(6));
    if (u.detail === 'link' || u.detail === 'add' || relogin) u.afterRender = () => {
        history.replaceState(history.state, '', '#subscriptions');
        if (relogin) signIn(signInAgain(relogin));
        else linkDialog(u);
    };
    else if (u.memory.signin?.open) u.afterRender = () => signIn();
    return body;
}
// 复制订阅链接: the link carries the provider's credential, so it is read only when asked for.
async function copyLink(u, s, line) {
    const { url } = await sourceURL(u, s.source);
    try {
        await navigator.clipboard.writeText(url);
        u.notify(t('已复制订阅链接'), 'info');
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
        u.h('p', { class: 'ow-hint' }, s ? t('新的链接加在「{name}」原有的节点后面', { name: s.name || untitled }) : t('导入后成为一份「节点」订阅，不会自动更新；之后可以在它的 ⋯ 里再导入')),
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
        await saveNewSource(u, { id: 'src-' + ids(), name: name.value.trim() || t('我的节点'), kind: 'file', pasted: true, links }, links, () => d.close());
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
