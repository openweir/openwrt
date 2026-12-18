import { h, attach, diagnosticMessage, mainlandName, setLabel, setRefs, icon, tag, segment, select } from '../dom.js';
import { DEFAULT, SUBSCRIPTION, PROXY, loadView, planTitle, planOrder, planMenu, planIcon, savePlan, usePlan, nameDialog, groupsTab, groupDialog, groupDetail, targetHeads, sortable } from './plans.js';
import { liveGroups, latencyText, kindName } from './proxy.js';
import { t } from '../i18n.js';
import { ids, field, input, choice } from './sources.js';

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
const typeNames = { ...Object.fromEntries(editorTypes), rule_set: t('规则集'), source_mac_address: t('来源 MAC'), protocol: t('流量协议'), ip_is_private: t('私有地址') };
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
export async function ruleTargets(u) {
    const flat = targetHeads(await loadView(u)).flatMap(([, list]) => list);
    return [...flat.filter(([id]) => id === '@direct' || id === '@reject'), ...flat.filter(([id]) => id !== '@direct' && id !== '@reject')];
}
const knownSets = (v) => [...new Set([...(v.plan.rules || []).map(setOf).filter(Boolean), '@openweir-geosite-cn', '@openweir-geoip-cn'])];

function appended(rules, rule) {
    const at = rules.findIndex((r) => coreOf(r)?.kind === 'MATCH');
    return at < 0 ? [...rules, rule] : [...rules.slice(0, at), rule, ...rules.slice(at)];
}
function targetList(u, v, current, live, pick) {
    const groups = new Map([...(v.plan.groups || []), ...(v.groups || [])].map((g) => [g.id, g]));
    const line = (id) => {
        if (id === '@direct') return 'DIRECT';
        if (id === '@reject') return 'REJECT';
        const g = groups.get(id);
        const kind = g && (kindName[g.kind || (id.startsWith('region:') ? 'urltest' : 'selector')] || g.kind);
        return [kind, live?.now(id)?.name].filter(Boolean).join(' · ');
    };
    return h('div', { class: 'ow-target-list', role: 'radiogroup', 'aria-label': t('去往') },
        ...targetHeads(v, current).map(([head, list]) => h('div', { class: 'ow-target-group' }, head ? h('h3', {}, head) : null,
            ...list.map(([id, name]) => {
                const radio = h('input', { type: 'radio', name: 'ow-target', value: id, checked: id === current, 'data-focus-key': 'target:' + id });
                radio.addEventListener('change', () => pick(id));
                const note = line(id);
                return h('label', { class: 'ow-target' }, radio, h('span', { class: 'ow-target-text' }, h('span', {}, name), note ? h('small', {}, note) : null),
                    live?.has(id) ? latencyText(live.now(id)?.sample) : null);
            }))));
}
const paneHead = (title, note, ...actions) => h('div', { class: 'ow-pane-head' },
    h('a', { class: 'ow-button ow-sm ow-back-link', href: '#rules/rules' }, icon('back', 14, 2), t('规则')), h('h2', {}, title),
    note ? h('small', { class: 'ow-muted' }, note) : null, h('span', { class: 'ow-spacer' }), ...actions);
function newRule(u, v, live) {
    const draft = (u.memory.ruleDraft ||= { key: 'domain_suffix', value: '', set: '', target: PROXY });
    const kinds = [...editorTypes, ['rule_set', t('规则集')]];
    const kind = choice(u, kinds, draft.key, t('类型'));
    const val = input(u, { required: true, placeholder: 'example.com', value: draft.value });
    const sets = choice(u, knownSets(v).map((s) => [s, setLabel(s)]), draft.set || knownSets(v)[0], t('规则集'));
    const problem = h('small', { class: 'ow-field-error', role: 'alert' });
    val.setAttribute('aria-describedby', (problem.id = 'ow-rule-' + ids()));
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
        const bare = ['domain', 'domain_suffix'].includes(kind.value) && val.value.split(/[,，\n]/).map((x) => x.trim().replace(/^\.+/, '')).find((x) => x && !x.includes('.'));
        if (bare) return fail(t('「{value}」不是完整的域名，会匹配所有以它结尾的网站；请写成 example.com 这样的形式', { value: bare }));
        if (kind.value.startsWith('domain') && val.value.split(/[,，\n]/).some((x) => x.trim() && !/^[^\s/:@?#]+$/u.test(x.trim())))
            return fail(kind.value === 'domain_keyword'
                ? t('「{value}」不是有效的域名关键词；多个值用逗号分开', { value: val.value.trim() })
                : t('「{value}」不是有效的域名；多个值用逗号分开', { value: val.value.trim() }));
        return true;
    }
    const leave = () => {
        u.memory.ruleDraft = undefined;
        return u.go('rules', 'rules');
    };
    const save = u.button(t('保存'), async () => {
        if (!check() || !matchForm.reportValidity()) return;
        const match = kind.value === 'rule_set' ? { match: { clash: 'RULE-SET,' + sets.value }, rule_set: sets.value } : { match: { [kind.value]: matchValue(kind.value, val.value) } };
        await savePlan(u, v, (p) => {
            p.rules = appended(p.rules || [], { id: 'rule-' + ids(), ...match, target: draft.target });
        });
        await leave();
    }, 'ow-primary');
    function draw() {
        Object.assign(draft, { key: kind.value, value: val.value, set: sets.value });
        const ok = check();
        const set = kind.value === 'rule_set';
        valueField.hidden = set;
        val.required = !set;
        setField.hidden = !set;
        save.disabled = !ok;
    }
    const matchForm = h('form', { class: 'ow-card ow-stack ow-rule-form' }, field(u, t('类型'), kind), valueField, setField);
    matchForm.addEventListener('submit', (e) => {
        e.preventDefault();
        save.click();
    });
    for (const el of [kind, val, sets]) {
        el.addEventListener('input', draw);
        el.addEventListener('change', draw);
    }
    const pane = h('section', { class: 'ow-stack ow-rule-pane', 'aria-label': t('新建规则') },
        paneHead(t('新建规则'), '', u.button(t('取消'), leave), save),
        h('div', { class: 'ow-rule-detail' },
            h('section', { class: 'ow-field ow-stacked' }, h('span', {}, t('匹配')), matchForm),
            h('section', { class: 'ow-field ow-stacked' }, h('span', {}, t('去往')), targetList(u, v, draft.target, live, (id) => {
                draft.target = id;
            }))));
    pane.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && !e.defaultPrevented) leave();
    });
    draw();
    u.afterRender = () => pane.contains(document.activeElement) || val.focus({ preventScroll: true });
    return pane;
}

async function deleteRule(u, v, i) {
    const gone = (v.plan.rules || [])[i];
    const id = await savePlan(u, v, (p) => {
        p.rules = (p.rules || []).filter((_, j) => j !== i);
    });
    await u.refresh();
    u.toast(t('已删除「{name}」', { name: ruleTitle(gone) }), '', { seconds: 5, undo: async () => {
        const now = await loadView(u, id);
        await savePlan(u, now, (p) => {
            const next = (p.rules || []).slice();
            next.splice(Math.min(i, next.length), 0, gone);
            p.rules = next;
        });
        await u.refresh();
    } });
}

function setSize(sizes, set) {
    const n = sizes[mainlandName(set)] ?? sizes[set];
    return n == null ? '' : t('{n} 条', { n: Number(n).toLocaleString('en-US') });
}
function ruleDetail(u, v, i, sizes, live) {
    const rules = v.plan.rules || [];
    const fallback = i >= rules.length;
    const r = rules[i];
    const set = !fallback && setOf(r);
    const size = set && setSize(sizes, set);
    const facts = fallback ? [[t('匹配'), t('以上规则都不匹配时')]]
        : [[t('类型'), ruleKind(r)],
            [set ? t('规则集') : t('匹配内容'), [ruleTitle(r), size].filter(Boolean).join(' · ')],
            r.note && [t('说明'), r.note], r.enabled === false && [t('状态'), t('已停用')]].filter(Boolean);
    const status = h('small', { class: 'ow-field-error', role: 'alert' });
    const current = fallback ? v.plan.final || PROXY : r.target;
    const choices = targetList(u, v, current, live, async (id) => {
        status.textContent = '';
        try {
            await savePlan(u, v, (p) => {
                if (fallback) p.final = id;
                else p.rules = (p.rules || []).map((x, j) => (j === i ? { ...x, target: id } : x));
            });
            await u.refresh();
        } catch (e) {
            if (e.name === 'AbortError') return;
            status.textContent = diagnosticMessage(e.message);
            for (const x of choices.querySelectorAll('input')) x.checked = x.value === current;
        }
    });
    const remove = !fallback && u.button(t('删除'), () => {
        history.replaceState(history.state, '', '#rules/rules');
        return deleteRule(u, v, i);
    }, 'ow-quiet-danger');
    const title = fallback ? t('其他流量') : ruleTitle(r);
    if (u.memory.ruleFocus === 'target') {
        u.memory.ruleFocus = undefined;
        u.afterRender = () => (choices.querySelector('input:checked') || choices.querySelector('input'))?.focus({ preventScroll: true });
    }
    return h('section', { class: 'ow-stack ow-rule-pane', 'aria-label': title },
        paneHead(title, fallback ? t('固定在最后') : t('第 {n} 条', { n: i + 1 }), remove || null),
        h('div', { class: 'ow-rule-detail' },
            h('section', { class: 'ow-field ow-stacked' }, h('span', {}, t('匹配')), h('dl', { class: 'ow-set-facts' }, ...facts.map(([k, x]) => h('div', {}, h('dt', {}, k), h('dd', {}, x))))),
            h('section', { class: 'ow-field ow-stacked' }, h('span', {}, t('去往')), choices, status)));
}
// A rule's copy goes just under it.
const copyRule = (u, v, i) => savePlan(u, v, (p) => {
    const next = (p.rules || []).slice();
    next.splice(i + 1, 0, { ...structuredClone(next[i]), id: 'rule-' + ids() });
    p.rules = next;
}).then(() => u.refresh());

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
function rulesTab(u, v, sizes) {
    const rules = v.plan.rules || [];
    const final = v.plan.final || PROXY;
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
        const size = set && setSize(sizes, set);
        const what = set ? size || t('规则集') : ruleKind(r);
        const kind = i === hit ? t('命中') + ' · ' + what : what;
        const open = h('button', { type: 'button', class: 'ow-rule-open', 'aria-keyshortcuts': !still ? 'Alt+ArrowUp Alt+ArrowDown' : null },
            h('span', { class: 'ow-rule-name' }, h('strong', { title: ruleTitle(r) }, ruleTitle(r)), off ? tag(t('已停用')) : null),
            h('small', { class: i === hit ? 'ow-rule-hit-line' : null }, kind));
        open.addEventListener('click', () => u.go('rules', 'rule:' + (i + 1)));
        const line = u.feedback();
        open.addEventListener('keydown', (e) => {
            const by = e.altKey && { ArrowUp: -1, ArrowDown: 1 }[e.key];
            if (!by || still || i + by < 0 || i + by >= rules.length) return;
            e.preventDefault();
            move(i, i + by).catch((err) => err.name !== 'AbortError' && u.report(open, err));
        });
        const more = u.menu(t('「{name}」的更多操作', { name: ruleTitle(r) }), () => [
            [t('编辑…'), () => u.go('rules', 'rule:' + (i + 1))],
            [t('去往…'), () => {
                u.memory.ruleFocus = 'target';
                return u.go('rules', 'rule:' + (i + 1));
            }],
            [t('复制规则'), () => copyRule(u, v, i)],
            '-',
            [t('删除'), () => deleteRule(u, v, i), { danger: true }],
        ]);
        if (more) more.dataset.focusKey = 'rule:' + (r.id || i);
        const row = h('div', { class: 'ow-rule-row' + (off ? ' is-off' : ''), 'data-index': String(i), draggable: !still ? 'true' : null },
            open, h('span', { class: 'ow-rule-target' }, targetName(v, r.target)), chevron(), more || h('span'), line);
        if (more) row.addEventListener('contextmenu', (e) => {
            e.preventDefault();
            more.openAt(e.clientX, e.clientY);
        });
        attach(row, line);
        return row;
    }
    function finalRow() {
        const open = h('button', { type: 'button', class: 'ow-rule-open' },
            h('span', { class: 'ow-rule-name' }, h('strong', {}, t('其他流量'))), h('small', {}, t('以上规则都不匹配时')));
        open.addEventListener('click', () => u.go('rules', 'rule:final'));
        return h('div', { class: 'ow-rule-row ow-rule-final', 'data-index': String(rules.length), 'data-fixed': 'true' },
            open, h('span', { class: 'ow-rule-target' }, targetName(v, final)), chevron(), h('span'));
    }
    async function test(probe) {
        const ask = ++asked;
        try {
            const r = await u.rpc('rule_test', { query: probe.query, id: v.id });
            if (ask !== asked) return;
            const step = r.steps?.[r.matched];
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
            found.addEventListener('click', () => u.go(...(at >= 0 ? ['rules', 'rule:' + (at + 1)] : missed ? ['rules', 'rule:final'] : ['connections', probe.query])));
            const create = missed && !probe.ip && h('button', { type: 'button', class: 'ow-rule-open ow-rule-hit' }, icon('plus', 16),
                h('span', { class: 'ow-rule-name' }, h('strong', {}, t('为 {host} 新建规则', { host: probe.host })), h('small', {}, t('{kind} · 预先填好', { kind: t('域名后缀') }))), chevron());
            if (create) create.addEventListener('click', () => {
                u.memory.ruleDraft = { key: 'domain_suffix', value: probe.host, set: '', target: PROXY };
                u.go('rules', 'new');
            });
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
        note.textContent = words ? t('筛选时不能拖动排序') : '';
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
    sortable(u, table, move);
    draw();
    const probe = probeOf(search.value);
    if (probe && testable) test(probe);
    return h('div', { class: 'ow-stack ow-rules-tab' },
        h('label', { class: 'ow-search ow-rule-search' }, icon('search', 14), search),
        result, empty, table, other, note);
}

function planList(u, v) {
    const rows = planOrder(v.plans).map((p) => {
        const line = p.id === SUBSCRIPTION ? t('来自订阅') : p.id === DEFAULT ? t('内置模板') : t('自定义');
        const current = v.current === p.id;
        const b = h('button', { type: 'button', class: 'ow-plan-row', 'aria-current': current ? 'true' : null, 'data-focus-key': 'plan:' + p.id,
            'aria-label': [planTitle(u, p.id, p), line, current ? t('正在使用') : ''].filter(Boolean).join(t('，')) },
            planIcon(p.id, p), h('span', { class: 'ow-plan-text' }, h('strong', {}, planTitle(u, p.id, p))),
            h('span', { class: 'ow-plan-check' }, current ? icon('check', 16, 2.2) : null));
        b.addEventListener('click', async () => {
            try {
                if (!['rules', 'groups'].includes(u.detail)) history.replaceState(history.state, '', '#rules/' + u.memory.rulesTab);
                if (!current) await usePlan(u, p.id);
                else {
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
            more.openAt(e.clientX, e.clientY);
        });
        return item;
    });
    const add = h('button', { type: 'button', class: 'ow-icon-button ow-sm ow-plan-add', 'aria-label': t('新建方案'), 'data-focus-key': 'plan-new' }, icon('plus', 16, 2.2));
    add.addEventListener('click', () => nameDialog(u, v, 'new'));
    return h('aside', { class: 'ow-plan-side', 'aria-label': t('方案') },
        h('div', { class: 'ow-list-head' }, h('h2', {}, t('方案')), h('span', { class: 'ow-spacer' }), add),
        h('div', { class: 'ow-card ow-plan-list' }, ...rows));
}

// #rules/rules and #rules/groups show a tab of the plan; rule:<n>, rule:final, new and group:<id> show
// a detail in its place, the plans staying beside it.
export async function rules(u) {
    let v;
    try {
        v = await loadView(u, u.memory.plan);
    } catch (e) {
        if (!u.memory.plan || e.message !== 'plan unavailable') throw e;
        u.memory.plan = undefined;
        v = await loadView(u);
    }
    const detail = u.detail;
    const grouped = detail === 'groups' || detail.startsWith('group:');
    const tab = grouped ? 'groups' : detail === 'rules' || detail.startsWith('rule:') || detail === 'new' ? 'rules' : u.memory.rulesTab || 'rules';
    u.memory.rulesTab = tab;
    const current = v.current === v.id;
    const paned = detail.startsWith('rule:') || detail === 'new' || detail.startsWith('group:');
    const [sizes, exits, live] = await Promise.all([u.rpc('rule_sets').then((r) => r.sets || {}).catch(() => ({})),
        tab === 'groups' && !paned ? u.rpc('exits').catch(() => ({})) : null, current && (tab === 'groups' || paned) ? liveGroups(u).catch(() => null) : null]);
    const policy = u.status.intent?.policy || {};
    const rules = v.plan.rules || [];
    const at = detail === 'rule:final' ? rules.length : detail.startsWith('rule:') ? Number(detail.slice(5)) - 1 : -1;
    const group = detail.startsWith('group:') && (v.plan.groups || []).find((g) => g.id === detail.slice(6));
    const pane = detail === 'new' ? newRule(u, v, live)
        : Number.isInteger(at) && at >= 0 && at <= rules.length ? ruleDetail(u, v, at, sizes, live)
        : group ? groupDetail(u, v, group, live) : null;
    if (paned && !pane) history.replaceState(history.state, '', '#rules/' + tab);
    const action = tab === 'groups' ? u.button(t('新建策略组'), () => groupDialog(u, v), 'ow-primary') : u.button(t('新建规则'), () => {
        u.memory.ruleDraft = undefined;
        return u.go('rules', 'new');
    }, 'ow-primary');
    action.prepend(icon('plus', 16));
    action.dataset.focusKey = tab === 'groups' ? 'add-group' : 'add-rule';
    const inUse = planTitle(u, v.current, v.plans.find((p) => p.id === v.current));
    const upgraded = policy.upgraded && h('div', { class: 'ow-banner', 'data-tone': 'info', role: 'status' },
        h('span', { class: 'ow-banner-text' }, h('strong', {}, t('原来的规则已经放进方案「{plan}」', { plan: inUse })), h('br'),
            t('升级后每套方案都有完整的规则和策略组：「默认」跟随内置分流模板，订阅自带的分流在列表里可以查看和复制。')),
        u.button(t('知道了'), async () => {
            await u.savePolicy((p) => ({ ...p, upgraded: undefined }));
            await u.refresh();
        }, 'ow-sm'));
    const pick = select(t('方案'), planOrder(v.plans).map((p) => [p.id, planTitle(u, p.id, p)]), v.id, (id) => usePlan(u, id));
    pick.classList.add('ow-plan-pick');
    const newPlan = h('button', { type: 'button', class: 'ow-icon-button ow-sm', 'aria-label': t('新建方案') }, icon('plus', 16, 2.2));
    newPlan.addEventListener('click', () => nameDialog(u, v, 'new'));
    const pickTools = h('span', { class: 'ow-plan-pick-tools' }, newPlan, planMenu(u, v, v.entry));
    const counts = v.plans.find((p) => p.id === v.id) || {};
    const header = h('div', { class: 'ow-plan-head' },
        h('div', { class: 'ow-plan-title' }, pick, pickTools, planIcon(v.id, v.entry), h('h2', {}, planTitle(u, v.id, v.entry))));
    const tabs = segment(u, t('规则或策略组'), [['rules', t('规则 · {n}', { n: counts.rules ?? 0 })], ['groups', t('策略组 · {n}', { n: counts.groups ?? 0 })]], tab, (x) => {
        u.memory.rulesTab = x;
        history.replaceState(history.state, '', '#rules/' + x);
        return u.refresh();
    });
    const head = h('div', { class: 'ow-page-head ow-head-center' },
        h('div', { class: 'ow-page-title' }, h('h1', {}, t('规则'))),
        tabs, h('div', { class: 'ow-actions' }, action));
    const bare = !u.status.intent?.source && h('div', { class: 'ow-banner ow-sm', 'data-tone': 'info', role: 'status' },
        h('span', { class: 'ow-banner-text' }, t('还没有订阅：方案照样可以编辑，导入订阅后按选中的方案分流。')));
    return h('div', { class: 'ow-stack ow-rules-page' }, head, upgraded,
        h('div', { class: 'ow-plans' }, planList(u, v),
            h('div', { class: 'ow-plan-main' }, ...(pane ? [pane] : [header, bare, tab === 'groups' ? groupsTab(u, v, exits, live) : rulesTab(u, v, sizes)]))));
}
