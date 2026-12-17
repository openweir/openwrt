// The rules page, as the desktop app lays it out: the plans on the left; the plan shown on the
// right with its rules or its groups.
import { h, fill, attach, diagnosticMessage, mainlandName, isMainland, setLabel, setRefs, icon, tag, emptyState, segment, select } from '../dom.js';
import { DEFAULT, SUBSCRIPTION, PROXY, loadView, planTitle, planOrder, planMenu, savePlan, usePlan, templateNote, checkTemplate, nameDialog, groupsTab, groupDialog, targetHeads, sortable } from './plans.js';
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

// Adding a rule, or changing one: the type and where it goes side by side, what it matches, a note,
// then the rules it writes. A rule the core's way keeps what it matches and changes its target and
// note. A new rule goes first, so it is matched before the rest.
async function editRule(u, v, index) {
    const list = v.plan.rules || [];
    const old = list[index];
    const core = old && coreOf(old);
    const kinds = [...editorTypes, ['rule_set', t('规则集')]];
    const key = old && !core ? Object.keys(old.match || {})[0] : 'domain_suffix';
    const complex = old && !core && (Object.keys(old.match).length !== 1 || !kinds.some(([k]) => k === key));
    const kind = choice(u, kinds, key, t('类型'));
    const val = input(u, { required: true, placeholder: 'example.com', value: old && !core && !complex ? [old.match[key]].flat().join(', ') : '' });
    const sets = choice(u, knownSets(v).map((s) => [s, setLabel(s)]), old && !core && key === 'rule_set' ? [old.match.rule_set].flat()[0] : knownSets(v)[0], t('规则集'));
    const problem = h('small', { class: 'ow-field-error', role: 'alert' });
    val.setAttribute('aria-describedby', (problem.id = 'ow-rule-' + ids()));
    const target = choice(u, targetHeads(v, old?.target), old?.target || PROXY, t('去向'));
    const note = input(u, { value: old?.note || '', maxlength: 256, placeholder: t('可选') });
    const raw = h('textarea', { rows: 5, required: true, spellcheck: false, 'aria-label': t('匹配条件 JSON') });
    if (complex) raw.value = JSON.stringify(old.match, null, 2);
    const lines = h('pre', { class: 'ow-preview' });
    const previewBox = h('div', { class: 'ow-field' }, h('span', {}, t('规则预览')), lines,
        h('small', {}, old ? t('保存后立即生效') : t('加在方案「{plan}」的最前面', { plan: planTitle(u, v.id, v.entry) })));
    const hint = h('small', {}, t('多个值用逗号分开'));
    const valueField = h('label', { class: 'ow-field' }, h('span', {}, t('匹配内容')), val, hint, problem);
    const setField = field(u, t('规则集'), sets);
    function check() {
        problem.textContent = '';
        val.removeAttribute('aria-invalid');
        hint.hidden = false;
        if (core || complex || kind.value === 'rule_set') return true;
        try {
            if (val.value.trim()) matchValue(kind.value, val.value);
        } catch (e) {
            problem.textContent = t('「{value}」{reason}；多个值用逗号分开', { value: val.value.trim(), reason: e.inline || e.message });
            val.setAttribute('aria-invalid', 'true');
            hint.hidden = true;
            return false;
        }
        // A bare top-level domain, such as com from 「openai,com」, would match every site under it.
        const bare = ['domain', 'domain_suffix'].includes(kind.value) && val.value.split(/[,，\n]/).map((x) => x.trim().replace(/^\.+/, '')).find((x) => x && !x.includes('.'));
        if (bare) {
            problem.textContent = t('「{value}」不是完整的域名，会匹配所有以它结尾的网站；请写成 example.com 这样的形式', { value: bare });
            val.setAttribute('aria-invalid', 'true');
            hint.hidden = true;
            return false;
        }
        if (kind.value.startsWith('domain') && val.value.split(/[,，\n]/).some((x) => x.trim() && !/^[^\s/:@?#]+$/u.test(x.trim()))) {
            problem.textContent = kind.value === 'domain_keyword'
                ? t('「{value}」不是有效的域名关键词；多个值用逗号分开', { value: val.value.trim() })
                : t('「{value}」不是有效的域名；多个值用逗号分开', { value: val.value.trim() });
            val.setAttribute('aria-invalid', 'true');
            hint.hidden = true;
            return false;
        }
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
        else if (!core && !complex) {
            try {
                rows = [matchValue(kind.value, val.value)].flat().map((x) => (matchType[kind.value] || kind.value) + ' ' + x);
            } catch {
                rows = [];
            }
        }
        lines.textContent = rows.map((x) => x + ' → ' + targetName(v, target.value)).join('\n');
        previewBox.hidden = core || complex || !rows.length;
        save.disabled = !ok;
    }
    const controls = core
        ? [h('div', { class: 'ow-field' }, h('span', {}, ruleKind(old)), h('code', { class: 'ow-rule-code' }, ruleLine(old))), field(u, t('去向'), target)]
        : complex
            ? [field(u, t('匹配条件 JSON'), raw), field(u, t('去向'), target)]
            : [h('div', { class: 'ow-field-pair' }, field(u, t('类型'), kind), field(u, t('去向'), target)), valueField, setField];
    const body = form(u, [...controls, field(u, t('说明'), note), previewBox], old ? t('保存') : t('添加'), async () => {
        if (!check()) return;
        let rule;
        if (core) rule = { ...old };
        else if (complex) {
            let match;
            try {
                match = JSON.parse(raw.value);
            } catch {
                throw Error(t('匹配条件必须是有效的 JSON 对象'));
            }
            if (!match || Array.isArray(match) || typeof match !== 'object' || !Object.keys(match).length || Object.keys(match).some((k) => !matchType[k]))
                throw Error(t('存在不支持的匹配条件'));
            rule = { ...old, match };
        } else if (kind.value === 'rule_set') {
            rule = { ...old, match: { clash: 'RULE-SET,' + sets.value }, rule_set: sets.value };
        } else {
            rule = { ...old, match: { [kind.value]: matchValue(kind.value, val.value) } };
            delete rule.rule_set;
        }
        rule = { ...rule, id: old?.id || 'rule-' + ids(), target: target.value, note: note.value.trim() || undefined };
        await savePlan(u, v, (p) => {
            const next = (p.rules || []).slice();
            if (old) next[index] = rule;
            else next.unshift(rule);
            p.rules = next;
        });
        dialog.close();
        await u.refresh();
    }, { cancel: u.button(t('取消'), () => dialog.close()) });
    const save = body.querySelector('.ow-primary');
    for (const el of [kind, val, target, sets]) {
        el.addEventListener('input', draw);
        el.addEventListener('change', draw);
    }
    const dialog = u.dialog(old ? t('编辑规则') : t('添加规则'), body, { description: old ? t('第 {n} 条 · {rule}', { n: index + 1, rule: ruleTitle(old) }) : '' });
    draw();
    (core ? target : complex ? raw : val).focus();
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

// 测试分流: where a website or an address goes by the plan shown, as the router compiles it.
function tester(u, v, reveal) {
    const query = h('input', { type: 'search', class: 'ow-mono', placeholder: t('输入网址或 IP，测试分流'), 'aria-label': t('测试分流'), value: u.memory.hitQuery || '' });
    const result = h('div', { class: 'ow-banner ow-sm ow-hit-banner', 'data-tone': 'info', role: 'status', hidden: true });
    const run = u.button(t('测试'), async () => {
        const value = query.value.trim();
        if (!value) return query.focus();
        u.memory.hitQuery = value;
        const r = await u.rpc('rule_test', { query: value, id: v.id });
        const step = r.steps?.[r.matched];
        const to = targetName(v, r.target || step?.target);
        // A plan's rule by its ID; a subscription's by its place, as its copy numbers them.
        const id = step?.id || (step?.kind === 'rule' && step.index ? 's' + step.index : '');
        const at = id ? (v.plan.rules || []).findIndex((x) => x.id === id) : -1;
        const where = { lan: t('局域网地址'), device: t('设备规则'), builtin: t('路由器规则') }[step?.kind];
        const text = at >= 0 ? t('{host} 匹配第 {n} 条「{rule}」→ {target}', { host: value, n: at + 1, rule: ruleTitle(v.plan.rules[at]), target: to })
            : step?.kind === 'final' ? t('{host} 不匹配任何规则，走「其他流量」→ {target}', { host: value, target: to })
            : t('{host} 由{name}处理 → {target}', { host: value, name: where || t('路由器规则'), target: to });
        const show = at >= 0 && u.button(t('定位'), () => reveal(at), 'ow-sm');
        const close = u.button('', () => {
            result.hidden = true;
            reveal(-1);
        }, 'ow-icon-button ow-sm');
        close.append(icon('x', 14));
        close.setAttribute('aria-label', t('清除'));
        fill(result, h('span', { class: 'ow-banner-text' }, text), show, u.button(t('相关连接'), () => u.go('connections', value), 'ow-link'), close);
        result.hidden = false;
        reveal(at, true);
    });
    query.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
            e.preventDefault();
            run.click();
        }
    });
    if (!u.status.intent?.source) {
        run.disabled = true;
        query.disabled = true;
    }
    return { field: h('div', { class: 'ow-rule-tester' }, h('label', { class: 'ow-search' }, icon('routes', 14), query), run), result };
}

const pageSize = 200;
// 规则: the tester, a search and a target filter over the rules, then the rules in order with
// 其他流量 fixed last. A plan's rules move by their handles; the subscription's are only listed.
function rulesTab(u, v, hits) {
    const rules = v.plan.rules || [];
    const final = v.plan.final || PROXY;
    const editable = !v.readOnly;
    const search = h('input', { type: 'search', placeholder: t('搜索规则'), 'aria-label': t('搜索规则'), value: u.memory.ruleQuery || '' });
    const targets = [...new Set([...rules.map((r) => r.target), final])];
    const targetPick = select(t('目标'), [['*', t('全部目标')], ...targets.map((id) => [id, targetName(v, id)])], targets.includes(u.memory.ruleTarget) ? u.memory.ruleTarget : '*');
    const table = h('div', { class: 'ow-card ow-rule-table' });
    const note = h('small', { class: 'ow-muted' });
    let marked = -1, limit = pageSize;
    const saveRules = (next) => savePlan(u, v, (p) => { p.rules = next; }).then(() => u.refresh());
    const move = (from, to) => {
        const next = rules.slice();
        next.splice(to, 0, next.splice(from, 1)[0]);
        return saveRules(next);
    };
    function rowOf(r, i, fixed) {
        const set = setOf(r);
        const off = r.enabled === false;
        const count = set && (hits[mainlandName(set)]?.count || hits[set]?.count);
        const open = h('button', { type: 'button', class: 'ow-rule-open' },
            h('span', { class: 'ow-rule-name' }, h('strong', { title: ruleTitle(r) }, ruleTitle(r)), h('small', {}, ruleKind(r)), off ? tag(t('已停用')) : null, r.note ? h('small', { class: 'ow-rule-note' }, r.note) : null),
            h('small', { class: 'ow-mono' }, ruleLine(r)));
        open.addEventListener('click', () => (editable ? editRule(u, v, i) : set ? setDetail(u, v, set, hits) : null));
        const more = editable && u.menu(t('「{name}」的更多操作', { name: ruleTitle(r) }), () => [
            [t('编辑…'), () => editRule(u, v, i)],
            set && [t('规则集详情…'), () => setDetail(u, v, set, hits)],
            '-',
            [t('上移'), () => move(i, i - 1), { disabled: i === 0 }],
            [t('下移'), () => move(i, i + 1), { disabled: i === rules.length - 1 }],
            [t('移到最前'), () => move(i, 0), { disabled: i === 0 }],
            '-',
            [off ? t('启用') : t('停用'), () => saveRules(rules.map((x, j) => (j === i ? { ...x, enabled: off ? undefined : false } : x)))],
            [t('删除…'), () => u.confirm(t('删除规则「{rule}」？', { rule: ruleTitle(r) }), t('第 {n} 条规则（{rule} → {target}）删除后，这些连接改按后面的规则匹配；删除后无法找回。', { n: i + 1, rule: ruleLine(r), target: targetName(v, r.target) }),
                t('删除'), () => saveRules(rules.filter((_, j) => j !== i))), { danger: true }],
        ]);
        if (more) more.dataset.focusKey = 'rule:' + (r.id || i);
        // A change to a rule that fails to save says so under the rule.
        const line = u.feedback();
        const row = h('div', { class: 'ow-rule-row' + (off ? ' is-off' : '') + (i === marked ? ' is-hit' : ''), 'data-index': String(i), draggable: editable && !fixed ? 'true' : null },
            h('span', { class: 'ow-rule-grip', 'aria-hidden': 'true' }, editable && !fixed ? icon('grip', 16) : h('span', { class: 'ow-num' }, String(i + 1))),
            open,
            h('span', { class: 'ow-rule-target' }, targetName(v, r.target), count ? h('small', { class: 'ow-num' }, t('命中 {n}', { n: Number(count).toLocaleString('en-US') })) : null),
            more || h('span'), line);
        attach(row, line);
        return row;
    }
    function finalRow() {
        const to = editable
            ? select(t('其他流量的去向'), targetHeads(v, final).flatMap(([, list]) => list), final, (x) => savePlan(u, v, (p) => { p.final = x; }).then(() => u.refresh()).catch((e) => u.report(to, e)))
            : h('span', {}, targetName(v, final));
        return h('div', { class: 'ow-rule-row ow-rule-final', 'data-index': String(rules.length), 'data-fixed': 'true' },
            h('span', { class: 'ow-rule-grip', 'aria-hidden': 'true' }, icon('lock', 14)),
            h('span', { class: 'ow-rule-open' }, h('span', { class: 'ow-rule-name' }, h('strong', {}, t('其他流量')), h('small', {}, t('固定在最后'))), h('small', {}, t('以上规则都不匹配时'))),
            h('span', { class: 'ow-rule-target' }, to), h('span'));
    }
    function draw() {
        const words = search.value.trim().toLowerCase();
        const only = targetPick.value;
        u.memory.ruleQuery = search.value;
        u.memory.ruleTarget = only;
        const filtered = !!words || only !== '*';
        const shown = rules.map((r, i) => [r, i]).filter(([r]) => (only === '*' || r.target === only)
            && (!words || [ruleTitle(r), ruleKind(r), ruleLine(r), targetName(v, r.target), r.note || ''].join(' ').toLowerCase().includes(words)));
        const withFinal = (only === '*' || only === final) && (!words || [t('其他流量'), 'match', targetName(v, final)].join(' ').toLowerCase().includes(words));
        const head = shown.slice(0, Math.max(limit, marked + 1));
        const rest = shown.length - head.length;
        table.replaceChildren(...head.map(([r, i]) => rowOf(r, i, filtered)),
            ...(rest > 0 ? [h('div', { class: 'ow-rule-more' }, u.button(t('显示其余 {n} 条', { n: rest }), () => {
                limit = Infinity;
                draw();
            }, 'ow-link'))] : []),
            ...(withFinal && !rest ? [finalRow()] : []));
        if (!table.firstChild) table.append(emptyState({ icon: 'search', title: t('没有符合的规则'), text: t('换个关键词，或清除搜索和目标筛选'), flat: true,
            action: u.button(t('清除筛选'), () => {
                search.value = '';
                targetPick.value = '*';
                draw();
            }) }));
        table.classList.toggle('is-filtered', filtered);
        note.textContent = !editable ? t('{n} 条 · 只读', { n: rules.length }) : filtered ? t('筛选时不能拖动排序') : t('从上到下匹配，命中第一条就停止；「其他流量」固定在最后');
    }
    const reveal = (at, quiet) => {
        marked = at;
        if (at >= 0 && !quiet) {
            search.value = '';
            targetPick.value = '*';
        }
        draw();
        if (at >= 0 && !quiet) table.querySelector('[data-index="' + at + '"]')?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    };
    const test = tester(u, v, reveal);
    let typing;
    search.addEventListener('input', () => {
        clearTimeout(typing);
        typing = setTimeout(draw, 150);
    });
    targetPick.addEventListener('change', draw);
    if (editable) sortable(u, table, move);
    draw();
    return h('div', { class: 'ow-stack ow-rules-tab' },
        h('div', { class: 'ow-rule-tools' }, test.field, h('label', { class: 'ow-search' }, icon('search', 14), search), targetPick),
        test.result,
        h('div', { class: 'ow-list-head' }, h('h2', {}, t('规则')), tag(t('{n} 条', { n: rules.length })), h('span', { class: 'ow-spacer' }), note),
        table);
}

// The list of plans: the default, the subscription's own, then the user's; the one shown marked,
// the one in use tagged.
function planList(u, v) {
    const rows = planOrder(v.plans).map((p) => {
        const line = p.id === SUBSCRIPTION ? t('随订阅更新 · {n} 条规则', { n: p.rules })
            : p.id === DEFAULT && !p.edited ? t('跟随分流模板 · {n} 条规则', { n: p.rules })
            : t('{rules} 条规则 · {groups} 个策略组', { rules: p.rules, groups: p.groups });
        const b = h('button', { type: 'button', class: 'ow-plan-row', 'aria-current': p.id === v.id ? 'true' : null, 'data-focus-key': 'plan:' + p.id },
            h('span', { class: 'ow-plan-text' }, h('strong', {}, planTitle(u, p.id, p)), h('small', {}, line)),
            p.read_only ? tag(t('订阅')) : null, v.current === p.id ? tag(t('使用中'), true) : null);
        b.addEventListener('click', () => {
            u.memory.plan = p.id === v.current ? undefined : p.id;
            return u.refresh();
        });
        return b;
    });
    const add = u.button(t('新建方案…'), () => nameDialog(u, v, 'new'), 'ow-sm');
    add.prepend(icon('plus', 14));
    const check = u.button(u.memory.template === 'checking' ? t('正在检查…') : t('检查模板更新'), () => checkTemplate(u), 'ow-sm');
    check.prepend(icon('refresh', 14));
    if (u.memory.template === 'checking') check.setAttribute('aria-busy', 'true');
    return h('aside', { class: 'ow-plan-side', 'aria-label': t('分流方案') },
        h('div', { class: 'ow-list-head' }, h('h2', {}, t('分流方案'))),
        h('div', { class: 'ow-card ow-plan-list' }, ...rows),
        h('p', { class: 'ow-muted ow-plan-note' }, templateNote(v, u.memory.template)),
        h('div', { class: 'ow-actions' }, add, check));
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
        action = tab === 'groups' ? u.button(t('新建策略组'), () => groupDialog(u, v), 'ow-primary') : u.button(t('添加规则'), () => editRule(u, v, -1), 'ow-primary');
        action.prepend(icon('plus', 16));
        action.dataset.focusKey = tab === 'groups' ? 'add-group' : 'add-rule';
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
    const pick = select(t('方案'), planOrder(v.plans).map((p) => [p.id, planTitle(u, p.id, p) + (p.read_only ? ' · ' + t('订阅') : '')]), v.id, (id) => {
        u.memory.plan = id === v.current ? undefined : id;
        return u.refresh();
    });
    pick.classList.add('ow-plan-pick');
    const use = !current && u.button(t('使用'), () => usePlan(u, v.id), 'ow-primary ow-sm');
    if (use) use.setAttribute('aria-label', t('使用「{name}」', { name: planTitle(u, v.id, v.entry) }));
    const counts = v.plans.find((p) => p.id === v.id) || {};
    const header = h('div', { class: 'ow-plan-head' },
        h('div', { class: 'ow-plan-title' }, pick, h('h2', {}, planTitle(u, v.id, v.entry)), v.readOnly ? tag(t('只读')) : null, current ? tag(t('使用中'), true) : null,
            planMenu(u, v), h('span', { class: 'ow-spacer' }), use),
        h('small', { class: 'ow-muted' }, [t('{rules} 条规则 · {groups} 个策略组', { rules: counts.rules ?? 0, groups: counts.groups ?? 0 }),
            v.id === DEFAULT && (counts.edited ? t('已修改，不再跟随分流模板') : t('跟随分流模板')),
            v.readOnly && t('来自订阅「{name}」，随订阅更新。要修改，请复制一份。', { name: planTitle(u, v.id) })].filter(Boolean).join(' · ')));
    const tabs = segment(u, t('规则或策略组'), [['rules', t('规则 {n}', { n: counts.rules ?? 0 })], ['groups', t('策略组 {n}', { n: counts.groups ?? 0 })]], tab, (x) => {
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
