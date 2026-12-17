// The rules page, as the desktop app lays it out: the plans on the left; the plan shown on the
// right with its rules or its groups.
import { h, attach, diagnosticMessage, mainlandName, isMainland, setLabel, setRefs, icon, tag, segment, select } from '../dom.js';
import { DEFAULT, SUBSCRIPTION, PROXY, loadView, planTitle, planOrder, planMenu, planIcon, savePlan, usePlan, templateNote, nameDialog, groupsTab, groupDialog, targetHeads, sortable } from './plans.js';
import { t, tn } from '../i18n.js';
import { ids, field, input, choice, read, form } from './sources.js';

const matchType = {
    domain: 'DOMAIN',
    domain_suffix: 'DOMAIN-SUFFIX',
    domain_keyword: 'DOMAIN-KEYWORD',
    ip_cidr: 'IP-CIDR',
    source_ip_cidr: 'SRC-IP',
    source_mac_address: 'SRC-MAC',
    network: 'NETWORK',
    port: 'PORT',
    port_range: 'PORT-RANGE',
    protocol: 'PROTOCOL',
    ip_version: 'IP-VERSION',
    ip_is_private: 'PRIVATE',
    rule_set: 'RULE-SET',
};
const editorTypes = [
    ['domain_suffix', t('域名后缀')],
    ['domain', t('完整域名')],
    ['domain_keyword', t('域名关键词')],
    ['ip_cidr', t('目标 IP 网段')],
    ['source_ip_cidr', t('来源 IP 网段')],
    ['network', 'TCP / UDP'],
    ['port', t('目标端口')],
    ['port_range', t('端口范围')],
    ['ip_version', t('IP 版本')],
];
// A condition's kind as the rule list names it.
const typeNames = { ...Object.fromEntries(editorTypes), rule_set: t('规则集'), source_mac_address: t('来源 MAC'), protocol: t('流量协议'), ip_is_private: t('私有地址') };
// The kinds of the core's own rule lines, as the template and subscriptions write them.
const coreKinds = {
    'RULE-SET': t('规则集'), DOMAIN: t('完整域名'), 'DOMAIN-SUFFIX': t('域名后缀'), 'DOMAIN-KEYWORD': t('域名关键词'), 'DOMAIN-REGEX': t('域名正则'),
    'IP-CIDR': t('IP 段'), 'IP-CIDR6': t('IP 段'), 'SRC-IP-CIDR': t('来源 IP 段'), GEOIP: t('国家或地区 IP'), GEOSITE: t('域名分类'),
    'DST-PORT': t('目标端口'), 'SRC-PORT': t('来源端口'), 'PROCESS-NAME': t('进程名'), NETWORK: t('网络类型'),
};
function describeRule(match) {
    return Object.entries(match || {}).map(([k, v]) => ({
        key: k,
        type: matchType[k] || k,
        value: k === 'ip_is_private' ? t('私有地址')
            : (Array.isArray(v) ? v : [v]).map((x) => (typeof x === 'object' ? JSON.stringify(x) : k === 'rule_set' ? setLabel(String(x)) : String(x))).join(t('、')),
    }));
}
// A rule the core's way, "KIND,VALUE", as the template, subscriptions and copies of them hold it.
function coreOf(r) {
    const line = r.match?.clash;
    if (typeof line !== 'string') return null;
    const at = line.indexOf(',');
    return { kind: line.slice(0, at).toUpperCase(), value: line.slice(at + 1) };
}
const setOf = (r) => r.rule_set || (coreOf(r)?.kind === 'RULE-SET' ? coreOf(r).value : [r.match?.rule_set].flat()[0]) || '';
export function ruleTitle(r) {
    const c = coreOf(r);
    if (c) return c.kind === 'RULE-SET' ? setLabel(c.value) : c.value;
    return describeRule(r.match).map((x) => x.value).join(' · ');
}
function ruleKind(r) {
    const c = coreOf(r);
    if (c) return coreKinds[c.kind] || c.kind;
    return describeRule(r.match).map((x) => typeNames[x.key] || x.type).join(' + ');
}
function ruleLine(r) {
    const c = coreOf(r);
    if (c) return c.kind + ' ' + (c.kind === 'RULE-SET' ? setLabel(c.value) : setRefs(c.value)) + (r.match.src ? ' · src' : '') + (r.match.no_resolve ? ' · no-resolve' : '');
    return describeRule(r.match).map((x) => x.type + ' ' + x.value).join(' · ');
}
const targetName = (v, id) => ({ DIRECT: t('直连'), REJECT: t('拦截'), '@global': t('全局'), '@default': t('默认代理') })[id] || v.name(id || '');

function matchValue(key, typed) {
    const values = typed
        .split(/[,，\n]/)
        .map((x) => x.trim())
        .filter(Boolean);
    if (!values.length) throw Error(t('请输入匹配内容'));
    if (key === 'port' || key === 'ip_version') {
        const nums = values.map((x) => (/^\d+$/.test(x) ? Number(x) : NaN));
        if (nums.some((n) => !Number.isInteger(n) || (key === 'port' ? n < 1 || n > 65535 : n !== 4 && n !== 6)))
            throw Object.assign(Error(t('无效的端口或 IP 版本')), { inline: t('不是有效的端口或 IP 版本') });
        if (key === 'ip_version') {
            if (nums.length !== 1) throw Error(t('请选择一个 IP 版本'));
            return nums[0];
        }
        return nums;
    }
    if (key === 'network' && values.some((x) => !['tcp', 'udp'].includes(x.toLowerCase())))
        throw Error(t('网络类型必须为 tcp 或 udp'));
    return key === 'network' ? values.map((x) => x.toLowerCase()) : values;
}
// Where a rule can send traffic in the plan in use, without the heads: 直连 and 拦截 first, as the
// connections' quick rule lists them.
export async function ruleTargets(u) {
    const flat = targetHeads(await loadView(u)).flatMap(([, list]) => list);
    return [...flat.filter(([id]) => id === '@direct' || id === '@reject'), ...flat.filter(([id]) => id !== '@direct' && id !== '@reject')];
}
// The rule sets a new rule can match: those the plan's rules already use, and the mainland lists.
const knownSets = (v) => [...new Set([...(v.plan.rules || []).map(setOf).filter(Boolean), '@openweir-geosite-cn', '@openweir-geoip-cn'])];

// A new rule: its type and where it goes side by side, what it matches, a note, then the line it
// writes. One made for a website the search found no rule for goes first, so it is matched before
// the rest; any other goes last, just before 其他流量.
function newRule(u, v, prefill = null) {
    const kinds = [...editorTypes, ['rule_set', t('规则集')]];
    const kind = choice(u, kinds, prefill?.key || 'domain_suffix', t('类型'));
    const val = input(u, { required: true, placeholder: 'example.com', value: prefill?.value || '' });
    const sets = choice(u, knownSets(v).map((s) => [s, setLabel(s)]), knownSets(v)[0], t('规则集'));
    const problem = h('small', { class: 'ow-field-error', role: 'alert' });
    val.setAttribute('aria-describedby', (problem.id = 'ow-rule-' + ids()));
    const target = choice(u, targetHeads(v), PROXY, t('去往'));
    const note = input(u, { value: '', maxlength: 256, placeholder: t('可选') });
    const lines = h('pre', { class: 'ow-preview' });
    const previewBox = h('div', { class: 'ow-field' }, h('span', {}, t('规则预览')), lines,
        h('small', {}, prefill ? t('加在方案「{plan}」的最前面', { plan: planTitle(u, v.id, v.entry) }) : t('加在「其他流量」之前')));
    const hint = h('small', {}, t('多个值用逗号分开'));
    const valueField = h('label', { class: 'ow-field' }, h('span', {}, t('匹配内容')), val, hint, problem);
    const setField = field(u, t('规则集'), sets);
    const fail = (text) => {
        problem.textContent = text;
        val.setAttribute('aria-invalid', 'true');
        hint.hidden = true;
        return false;
    };
    function check() {
        problem.textContent = '';
        val.removeAttribute('aria-invalid');
        hint.hidden = false;
        if (kind.value === 'rule_set') return true;
        try {
            if (val.value.trim()) matchValue(kind.value, val.value);
        } catch (e) {
            return fail(t('「{value}」{reason}；多个值用逗号分开', { value: val.value.trim(), reason: e.inline || e.message }));
        }
        // A bare top-level domain, such as com from 「openai,com」, would match every site under it.
        const bare = ['domain', 'domain_suffix'].includes(kind.value) && val.value.split(/[,，\n]/).map((x) => x.trim().replace(/^\.+/, '')).find((x) => x && !x.includes('.'));
        if (bare) return fail(t('「{value}」不是完整的域名，会匹配所有以它结尾的网站；请写成 example.com 这样的形式', { value: bare }));
        if (kind.value.startsWith('domain') && val.value.split(/[,，\n]/).some((x) => x.trim() && !/^[^\s/:@?#]+$/u.test(x.trim())))
            return fail(kind.value === 'domain_keyword'
                ? t('「{value}」不是有效的域名关键词；多个值用逗号分开', { value: val.value.trim() })
                : t('「{value}」不是有效的域名；多个值用逗号分开', { value: val.value.trim() }));
        return true;
    }
    function draw() {
        const ok = check();
        const set = kind.value === 'rule_set';
        valueField.hidden = set;
        val.required = !set;
        setField.hidden = !set;
        let rows = [];
        if (set) rows = ['RULE-SET ' + setLabel(sets.value)];
        else {
            try {
                rows = [matchValue(kind.value, val.value)].flat().map((x) => (matchType[kind.value] || kind.value) + ' ' + x);
            } catch {
                rows = [];
            }
        }
        lines.textContent = rows.map((x) => x + ' → ' + targetName(v, target.value)).join('\n');
        previewBox.hidden = !rows.length;
        save.disabled = !ok;
    }
    const controls = [h('div', { class: 'ow-field-pair' }, field(u, t('类型'), kind), field(u, t('去往'), target)), valueField, setField];
    const body = form(u, [...controls, field(u, t('说明'), note), previewBox], t('保存'), async () => {
        if (!check()) return;
        const match = kind.value === 'rule_set' ? { match: { clash: 'RULE-SET,' + sets.value }, rule_set: sets.value } : { match: { [kind.value]: matchValue(kind.value, val.value) } };
        const rule = { id: 'rule-' + ids(), ...match, target: target.value, note: note.value.trim() || undefined };
        await savePlan(u, v, (p) => {
            p.rules = prefill ? [rule, ...(p.rules || [])] : [...(p.rules || []), rule];
        });
        dialog.close();
        await u.refresh();
    }, { cancel: u.button(t('取消'), () => dialog.close()) });
    const save = body.querySelector('.ow-primary');
    for (const el of [kind, val, target, sets]) {
        el.addEventListener('input', draw);
        el.addEventListener('change', draw);
    }
    const dialog = u.dialog(t('新建规则'), body);
    draw();
    val.focus();
}

// A copy of a rule, just under it.
const copyRule = (u, v, i) => savePlan(u, v, (p) => {
    const next = (p.rules || []).slice();
    next.splice(i + 1, 0, { ...structuredClone(next[i]), id: 'rule-' + ids() });
    p.rules = next;
}).then(() => u.refresh());

// Deleting a rule takes effect at once; 撤销 puts it back where it was for five seconds.
async function deleteRule(u, v, i) {
    const gone = (v.plan.rules || [])[i];
    await savePlan(u, v, (p) => {
        p.rules = (p.rules || []).filter((_, j) => j !== i);
    });
    await u.refresh();
    u.toast(t('已删除「{name}」', { name: ruleTitle(gone) }), '', { seconds: 5, undo: async () => {
        const now = await loadView(u, v.id);
        await savePlan(u, now, (p) => {
            const next = (p.rules || []).slice();
            next.splice(Math.min(i, next.length), 0, gone);
            p.rules = next;
        });
        await u.refresh();
    } });
}

// A rule's details: what it matches, and where it goes, which a choice changes at once; at the
// rules' end, 其他流量 with where everything else goes. A read-only plan's are only shown.
function ruleDetail(u, v, i, hits, toTarget = false) {
    const rules = v.plan.rules || [];
    const fallback = i >= rules.length;
    const r = rules[i];
    const set = !fallback && setOf(r);
    let view = v;
    const current = () => (fallback ? view.plan.final || PROXY : (view.plan.rules || [])[i]?.target);
    const facts = fallback ? [[t('匹配'), t('以上规则都不匹配时')]]
        : [[t('类型'), ruleKind(r)], [set ? t('规则集') : t('匹配内容'), ruleTitle(r)], r.note && [t('说明'), r.note], r.enabled === false && [t('状态'), t('已停用')]].filter(Boolean);
    const status = h('small', { class: 'ow-field-error', role: 'alert' });
    const choices = h('div', { class: 'ow-target-list', role: 'radiogroup', 'aria-label': t('去往') },
        ...targetHeads(v, current()).map(([head, list]) => h('div', { class: 'ow-target-group' }, head ? h('h3', {}, head) : null,
            ...list.map(([id, name]) => {
                const radio = h('input', { type: 'radio', name: 'ow-target', value: id, checked: id === current(), disabled: v.readOnly });
                radio.addEventListener('change', async () => {
                    status.textContent = '';
                    try {
                        await savePlan(u, view, (p) => {
                            if (fallback) p.final = id;
                            else p.rules = (p.rules || []).map((x, j) => (j === i ? { ...x, target: id } : x));
                        });
                        view = await loadView(u, v.id);
                        await u.refresh();
                    } catch (e) {
                        if (e.name === 'AbortError') return;
                        status.textContent = diagnosticMessage(e.message);
                        for (const x of choices.querySelectorAll('input')) x.checked = x.value === current();
                    }
                });
                return h('label', { class: 'ow-target' }, radio, h('span', {}, name));
            }))));
    const close = u.button(t('完成'), () => d.close(), 'ow-primary');
    const actions = [
        set && u.button(t('规则集详情…'), () => {
            d.close();
            setDetail(u, view, set, hits);
        }),
        !fallback && !v.readOnly && u.button(t('复制规则'), async () => {
            d.close();
            await copyRule(u, view, i);
        }),
        !fallback && !v.readOnly && u.button(t('删除规则'), async () => {
            d.close();
            await deleteRule(u, view, i);
        }, 'ow-quiet-danger'),
    ].filter(Boolean);
    const body = h('div', { class: 'ow-stack ow-rule-detail' },
        h('section', { class: 'ow-field' }, h('span', {}, t('匹配')), h('dl', { class: 'ow-set-facts' }, ...facts.map(([k, x]) => h('div', {}, h('dt', {}, k), h('dd', {}, x))))),
        h('section', { class: 'ow-field' }, h('span', {}, t('去往')), choices, status),
        u.foot(...actions, h('span', { class: 'ow-spacer' }), close));
    const d = u.dialog(fallback ? t('其他流量') : ruleTitle(r), body, { description: fallback ? t('固定在最后') : t('第 {n} 条', { n: i + 1 }) });
    (toTarget ? choices.querySelector('input:checked') || choices.querySelector('input') : close).focus();
}

// A rule set's details: where it comes from and how often it was hit, a check of one name or
// address, and the plan's rules that use it.
function setDetail(u, v, name, hits) {
    const query = h('input', { type: 'search', class: 'ow-mono', placeholder: t('域名或 IP，如 example.com'), 'aria-label': t('检查是否命中') }),
        answer = h('p', { class: 'ow-set-answer', role: 'status' });
    const check = u.button(t('检查'), async () => {
        const value = query.value.trim();
        if (!value) return;
        answer.textContent = t('正在检查…');
        delete answer.dataset.result;
        try {
            const r = await read(u, 'set_match', { source: u.status.intent?.source || '', rule_set: name, query: value });
            answer.dataset.result = r.matched ? 'hit' : 'miss';
            const shown = h('span', { class: 'ow-mono' }, value);
            answer.replaceChildren(icon(r.matched ? 'check' : 'x', 16, 2), ...(r.matched ? tn('{value} 命中这个规则集', { value: shown }) : tn('{value} 不在这个规则集中', { value: shown })));
        } catch (e) {
            answer.dataset.result = 'error';
            answer.textContent = diagnosticMessage(e.message);
        }
    });
    query.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
            e.preventDefault();
            check.click();
        }
    });
    const hit = hits[mainlandName(name)]?.count || hits[name]?.count || 0;
    const users = (v.plan.rules || []).map((r, i) => [r, i]).filter(([r]) => setOf(r) === name);
    const body = h('div', { class: 'ow-stack' },
        h('dl', { class: 'ow-set-facts' },
            h('div', {}, h('dt', {}, t('来源')), h('dd', {}, isMainland(mainlandName(name)) ? t('内置，每周自动更新') : v.readOnly ? t('订阅') : t('分流模板或订阅'))),
            h('div', {}, h('dt', {}, t('命中')), h('dd', { class: 'ow-num' }, t('{n} 次', { n: Number(hit).toLocaleString('en-US') })))),
        h('div', { class: 'ow-field' }, h('span', {}, t('检查是否命中')), h('div', { class: 'ow-inline-field' }, query, check), answer),
        h('div', { class: 'ow-field' }, h('span', {}, t('引用这个规则集的规则')), h('div', { class: 'ow-list ow-set-rules' },
            ...(users.length ? users.map(([r, i]) => h('div', { class: 'ow-rule-ref' }, h('strong', {}, '#' + (i + 1) + ' ' + ruleTitle(r)), h('small', {}, '→ ' + targetName(v, r.target))))
                : [h('p', { class: 'ow-empty' }, t('没有规则引用这个规则集'))]))),
        u.foot(u.button(t('查看命中的连接'), () => u.go('connections', 'rule:' + mainlandName(name)), 'ow-text'), u.button(t('完成'), () => d.close())));
    const d = u.dialog(setLabel(name), body, { size: 'l', description: t('命中次数从本次启动算起，清空连接记录时归零') });
}

// What the search tests rather than looks for: a website or an address, as typed or as a link,
// with the host a new rule for it would match.
function probeOf(text) {
    let s = text.trim();
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) {
        try {
            s = new URL(s).host;
        } catch {
            return null;
        }
    }
    if (!/^[^\s/?#@,，]+$/.test(s)) return null;
    const v6 = /^\[?[0-9a-f]*:[0-9a-f:.]+\]?$/i.test(s);
    if (!v6 && !/\.[a-z0-9-]+(:\d+)?$/i.test(s)) return null;
    const host = v6 ? s.replace(/^\[|\]$/g, '') : s.replace(/:\d+$/, '');
    return { query: s, host, ip: v6 || /^\d+(\.\d+){3}$/.test(host) };
}

const pageSize = 200;
const moved = (list, from, to) => {
    const next = list.slice();
    next.splice(to, 0, next.splice(from, 1)[0]);
    return next;
};
// 规则: one search that looks for rules, or tests where a website goes by the plan shown, as the
// router compiles it; then the rules in order, and 其他流量 on its own, fixed last. A plan's rules
// move by dragging them, or Alt and an arrow; the subscription's are only listed.
function rulesTab(u, v, hits) {
    const rules = v.plan.rules || [];
    const final = v.plan.final || PROXY;
    const editable = !v.readOnly;
    const testable = !!u.status.intent?.source;
    const search = h('input', { type: 'search', placeholder: t('搜索规则，或输入网址测试分流'), 'aria-label': t('搜索规则，或输入网址测试分流'), value: u.memory.ruleQuery || '' });
    const result = h('div', { class: 'ow-stack ow-rule-result', role: 'status' });
    const table = h('div', { class: 'ow-card ow-rule-table' });
    const other = h('div', { class: 'ow-card ow-rule-table ow-rule-other' });
    const empty = h('p', { class: 'ow-empty' }, t('没有匹配的规则'));
    const note = h('small', { class: 'ow-muted' });
    let hit = -1, missed = false, limit = pageSize, asked = 0;
    const move = (from, to) => savePlan(u, v, (p) => {
        p.rules = moved(p.rules || [], from, to);
    }).then(() => u.refresh());
    const chevron = () => h('span', { class: 'ow-rule-chevron' }, icon('right', 14));
    function rowOf(r, i, still) {
        const set = setOf(r);
        const off = r.enabled === false;
        const count = set && (hits[mainlandName(set)]?.count || hits[set]?.count);
        const open = h('button', { type: 'button', class: 'ow-rule-open', 'aria-keyshortcuts': editable && !still ? 'Alt+ArrowUp Alt+ArrowDown' : null },
            h('span', { class: 'ow-rule-name' }, h('strong', { title: ruleTitle(r) }, ruleTitle(r)), off ? tag(t('已停用')) : null),
            h('small', {}, ruleKind(r)));
        open.addEventListener('click', () => ruleDetail(u, v, i, hits));
        const line = u.feedback();
        open.addEventListener('keydown', (e) => {
            const by = e.altKey && { ArrowUp: -1, ArrowDown: 1 }[e.key];
            if (!by || !editable || still || i + by < 0 || i + by >= rules.length) return;
            e.preventDefault();
            move(i, i + by).catch((err) => err.name !== 'AbortError' && u.report(open, err));
        });
        const more = editable && u.menu(t('「{name}」的更多操作', { name: ruleTitle(r) }), () => [
            [t('编辑…'), () => ruleDetail(u, v, i, hits)],
            [t('去往…'), () => ruleDetail(u, v, i, hits, true)],
            '-',
            [t('复制规则'), () => copyRule(u, v, i)],
            [t('删除'), () => deleteRule(u, v, i), { danger: true }],
        ]);
        if (more) more.dataset.focusKey = 'rule:' + (r.id || i);
        const row = h('div', { class: 'ow-rule-row' + (off ? ' is-off' : '') + (i === hit ? ' is-hit' : ''), 'data-index': String(i), draggable: editable && !still ? 'true' : null },
            open,
            h('span', { class: 'ow-rule-target' }, targetName(v, r.target), count ? h('small', { class: 'ow-num' }, t('命中 {n}', { n: Number(count).toLocaleString('en-US') })) : null),
            chevron(), more || h('span'), line);
        if (more) row.addEventListener('contextmenu', (e) => {
            e.preventDefault();
            more.click();
        });
        attach(row, line);
        return row;
    }
    function finalRow() {
        const open = h('button', { type: 'button', class: 'ow-rule-open' },
            h('span', { class: 'ow-rule-name' }, icon('lock', 14), h('strong', {}, t('其他流量'))), h('small', {}, t('以上规则都不匹配时')));
        open.addEventListener('click', () => ruleDetail(u, v, rules.length, hits));
        return h('div', { class: 'ow-rule-row ow-rule-final', 'data-index': String(rules.length), 'data-fixed': 'true' },
            open, h('span', { class: 'ow-rule-target' }, targetName(v, final)), chevron(), h('span'));
    }
    async function test(probe) {
        const ask = ++asked;
        try {
            const r = await u.rpc('rule_test', { query: probe.query, id: v.id });
            if (ask !== asked) return;
            const step = r.steps?.[r.matched];
            // A plan's rule by its ID; a subscription's by its place, as its copy numbers them.
            const id = step?.id || (step?.kind === 'rule' && step.index ? 's' + step.index : '');
            const at = id ? rules.findIndex((x) => x.id === id) : -1;
            const to = targetName(v, r.target || step?.target);
            hit = at;
            missed = step?.kind === 'final';
            const where = { lan: t('局域网地址'), device: t('设备规则'), builtin: t('路由器规则') }[step?.kind];
            const found = h('button', { type: 'button', class: 'ow-rule-open ow-rule-hit' }, icon('routes', 16),
                h('strong', {}, at >= 0 ? t('{host} 命中第 {n} 条「{rule}」', { host: probe.query, n: at + 1, rule: ruleTitle(rules[at]) })
                    : missed ? t('{host} 走「其他流量」', { host: probe.query })
                    : t('{host} 由{name}处理 → {target}', { host: probe.query, name: where || t('路由器规则'), target: to })),
                at >= 0 || missed ? h('span', { class: 'ow-rule-target' }, to) : null, chevron());
            found.addEventListener('click', () => (at >= 0 || missed ? ruleDetail(u, v, at >= 0 ? at : rules.length, hits) : u.go('connections', probe.query)));
            const create = missed && editable && !probe.ip && h('button', { type: 'button', class: 'ow-rule-open ow-rule-hit' }, icon('plus', 16),
                h('span', { class: 'ow-rule-name' }, h('strong', {}, t('为 {host} 新建规则', { host: probe.host })), h('small', {}, t('{kind} · 预先填好', { kind: t('域名后缀') }))), chevron());
            if (create) create.addEventListener('click', () => newRule(u, v, { key: 'domain_suffix', value: probe.host }));
            result.replaceChildren(h('div', { class: 'ow-card ow-rule-table' }, found), ...(create ? [h('div', { class: 'ow-card ow-rule-table' }, create)] : []));
            draw();
        } catch (e) {
            if (ask !== asked || e.name === 'AbortError') return;
            result.replaceChildren(h('p', { class: 'ow-field-error', role: 'alert' }, diagnosticMessage(e.message)));
        }
    }
    function draw() {
        u.memory.ruleQuery = search.value;
        const probe = probeOf(search.value);
        if (!probe) {
            asked++;
            hit = -1;
            missed = false;
            result.replaceChildren();
        }
        const words = probe ? '' : search.value.trim().toLowerCase();
        const shown = rules.map((r, i) => [r, i]).filter(([r]) => !words || [ruleTitle(r), ruleKind(r), ruleLine(r), targetName(v, r.target), r.note || ''].join(' ').toLowerCase().includes(words));
        const head = shown.slice(0, Math.max(limit, hit + 1));
        const rest = shown.length - head.length;
        table.replaceChildren(...head.map(([r, i]) => rowOf(r, i, !!words)),
            ...(rest > 0 ? [h('div', { class: 'ow-rule-more' }, u.button(t('显示其余 {n} 条', { n: rest }), () => {
                limit = Infinity;
                draw();
            }, 'ow-link'))] : []));
        other.replaceChildren(finalRow());
        table.hidden = missed || !shown.length;
        other.hidden = missed || !!words;
        empty.hidden = missed || !words || shown.length > 0;
        note.textContent = !editable ? t('{n} 条 · 只读', { n: rules.length }) : words ? t('筛选时不能拖动排序') : t('从上到下匹配，命中第一条就停止；「其他流量」固定在最后');
        if (hit >= 0) table.querySelector('[data-index="' + hit + '"]')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
    let typing;
    search.addEventListener('input', () => {
        clearTimeout(typing);
        typing = setTimeout(() => {
            draw();
            const probe = probeOf(search.value);
            if (probe && testable) test(probe);
        }, 300);
    });
    if (editable) sortable(u, table, move);
    draw();
    const probe = probeOf(search.value);
    if (probe && testable) test(probe);
    return h('div', { class: 'ow-stack ow-rules-tab' },
        h('label', { class: 'ow-search ow-rule-search' }, icon('search', 14), search),
        result, empty, table, other, note);
}

// The plans: the default, the subscription's own, then the user's, each with its icon and the one in
// use checked. Choosing one uses it; its menu, from ⋯ or a right-click, copies, renames or deletes it.
function planList(u, v) {
    const rows = planOrder(v.plans).map((p) => {
        const line = p.id === SUBSCRIPTION ? t('来自订阅 · 只读')
            : p.id === DEFAULT ? (p.edited ? t('内置模板 · 已修改 · {n} 条规则', { n: p.rules }) : t('内置模板 · {n} 条规则', { n: p.rules }))
            : t('自定义 · {n} 条规则', { n: p.rules });
        const current = v.current === p.id;
        const b = h('button', { type: 'button', class: 'ow-plan-row', 'aria-current': current ? 'true' : null, 'data-focus-key': 'plan:' + p.id,
            'aria-label': [planTitle(u, p.id, p), line, current ? t('正在使用') : ''].filter(Boolean).join(t('，')) },
            planIcon(p.id, p), h('span', { class: 'ow-plan-text' }, h('strong', {}, planTitle(u, p.id, p)), h('small', {}, line)),
            h('span', { class: 'ow-plan-check' }, current ? icon('check', 16, 2.2) : null));
        b.addEventListener('click', async () => {
            try {
                if (!current) await usePlan(u, p.id);
                else if (v.id !== p.id) {
                    u.memory.plan = undefined;
                    await u.refresh();
                }
            } catch (e) {
                if (e.name !== 'AbortError') u.report(b, e);
            }
        });
        const more = planMenu(u, v, p);
        const item = h('div', { class: 'ow-plan-item' }, b, more);
        item.addEventListener('contextmenu', (e) => {
            e.preventDefault();
            more.click();
        });
        return item;
    });
    const add = h('button', { type: 'button', class: 'ow-icon-button ow-sm ow-plan-add', 'aria-label': t('新建方案'), 'data-focus-key': 'plan-new' }, icon('plus', 16, 2.2));
    add.addEventListener('click', () => nameDialog(u, v, 'new'));
    return h('aside', { class: 'ow-plan-side', 'aria-label': t('方案') },
        h('div', { class: 'ow-list-head' }, h('h2', {}, t('方案')), h('span', { class: 'ow-spacer' }), add),
        h('div', { class: 'ow-card ow-plan-list' }, ...rows),
        h('p', { class: 'ow-muted ow-plan-note' }, templateNote(v, u.memory.template)));
}

export async function rules(u) {
    let v;
    try {
        v = await loadView(u, u.memory.plan);
    } catch (e) {
        if (!u.memory.plan || e.message !== 'plan unavailable') throw e;
        u.memory.plan = undefined;
        v = await loadView(u);
    }
    const tab = u.detail === 'groups' ? 'groups' : u.detail === 'rules' ? 'rules' : u.memory.rulesTab || 'rules';
    u.memory.rulesTab = tab;
    const [hits, exits] = await Promise.all([u.rpc('rule_hits').catch(() => ({})), tab === 'groups' && !v.readOnly ? u.rpc('exits').catch(() => ({})) : null]);
    const policy = u.status.intent?.policy || {};
    const inUse = planTitle(u, v.current, v.plans.find((p) => p.id === v.current));
    let action = null;
    if (!v.readOnly) {
        action = tab === 'groups' ? u.button(t('新建策略组'), () => groupDialog(u, v), 'ow-primary') : u.button(t('新建规则'), () => newRule(u, v), 'ow-primary');
        action.prepend(icon('plus', 16));
        action.dataset.focusKey = tab === 'groups' ? 'add-group' : 'add-rule';
    } else {
        action = u.button(t('复制'), () => nameDialog(u, v, 'duplicate'));
        action.dataset.focusKey = 'duplicate-plan';
    }
    // Once after the upgrade: where the old rules went.
    const upgraded = policy.upgraded && h('div', { class: 'ow-banner', 'data-tone': 'info', role: 'status' },
        h('span', { class: 'ow-banner-text' }, h('strong', {}, t('原来的规则已经放进方案「{plan}」', { plan: inUse })), h('br'),
            t('升级后每套方案都有完整的规则和策略组：默认方案跟随内置分流模板，订阅自带的分流在列表里可以查看和复制。')),
        u.button(t('知道了'), async () => {
            await u.savePolicy((p) => ({ ...p, upgraded: undefined }));
            await u.refresh();
        }, 'ow-sm'));
    const current = v.current === v.id;
    const pick = select(t('方案'), planOrder(v.plans).map((p) => [p.id, planTitle(u, p.id, p) + (p.read_only ? ' · ' + t('只读') : '')]), v.id, (id) => usePlan(u, id));
    pick.classList.add('ow-plan-pick');
    const counts = v.plans.find((p) => p.id === v.id) || {};
    const header = h('div', { class: 'ow-plan-head' },
        h('div', { class: 'ow-plan-title' }, pick, planIcon(v.id, v.entry), h('h2', {}, planTitle(u, v.id, v.entry)), v.readOnly ? tag(t('只读')) : null, current ? null : tag(t('未使用'))),
        h('small', { class: 'ow-muted' }, [t('{rules} 条规则 · {groups} 个策略组', { rules: counts.rules ?? 0, groups: counts.groups ?? 0 }),
            v.id === DEFAULT && (counts.edited ? t('已修改，不再跟随分流模板') : t('跟随分流模板')),
            v.readOnly && t('来自订阅「{name}」，随订阅更新。要修改，请复制一份。', { name: planTitle(u, v.id) })].filter(Boolean).join(' · ')));
    const tabs = segment(u, t('规则或策略组'), [['rules', t('规则 · {n}', { n: counts.rules ?? 0 })], ['groups', t('策略组 · {n}', { n: counts.groups ?? 0 })]], tab, (x) => {
        u.memory.rulesTab = x;
        history.replaceState(history.state, '', '#rules/' + x);
        return u.refresh();
    });
    // As on macOS, 规则 and 策略组 sit in the middle of the page's head.
    const head = h('div', { class: 'ow-page-head ow-head-center' },
        h('div', { class: 'ow-page-title' }, h('h1', {}, t('规则')), h('span', { class: 'ow-page-note' }, t('使用「{name}」', { name: inUse }))),
        tabs, h('div', { class: 'ow-actions' }, action));
    const bare = !u.status.intent?.source && h('div', { class: 'ow-banner ow-sm', 'data-tone': 'info', role: 'status' },
        h('span', { class: 'ow-banner-text' }, t('还没有订阅：方案照样可以编辑，导入订阅后按选中的方案分流。')));
    return h('div', { class: 'ow-stack ow-rules-page' }, head, upgraded,
        h('div', { class: 'ow-plans' }, planList(u, v),
            h('div', { class: 'ow-plan-main' }, header, bare, tab === 'groups' ? groupsTab(u, v, exits) : rulesTab(u, v, hits))));
}
