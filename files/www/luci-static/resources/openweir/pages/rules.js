// The rules page: a hit test, the rule sets of the active subscription and the custom rules.
import { attach, hush, diagnosticMessage, day, mainlandSets, isMainland, mainlandName, setLabel, setRefs, icon, tag, emptyState, cardHead } from '../dom.js';
import { ids, muted, field, input, choice, read, date, form, confirm, importSource, reimport } from './sources.js';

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
    ['domain', '域名'],
    ['domain_suffix', '域名后缀'],
    ['domain_keyword', '域名关键词'],
    ['ip_cidr', '目标 IP 网段'],
    ['source_ip_cidr', '来源 IP 网段'],
    ['network', 'TCP / UDP'],
    ['port', '目标端口'],
    ['port_range', '端口范围'],
    ['ip_version', 'IP 版本'],
];
// A condition's kind as the rule list names it.
const typeNames = { ...Object.fromEntries(editorTypes), rule_set: '规则集', source_mac_address: '来源 MAC', protocol: '流量协议', ip_is_private: '私有地址', clash: '内核规则' };
const routeName = (u, target) =>
    ({ '@direct': '直连', '@reject': '拦截', '@global': '全局', '@default': '默认代理' })[target] || u.name(target);
// A rule set a rule names reads as the pages show it: the plugin's mainland lists by their labels.
function setRef(key, value) {
    if (key === 'rule_set') return setLabel(value);
    if (key === 'clash') return setRefs(value);
    return value;
}
function describeRule(match) {
    return Object.entries(match || {}).map(([k, v]) => ({
        key: k,
        type: matchType[k] || k,
        value:
            k === 'ip_is_private'
                ? '私有地址'
                : (Array.isArray(v) ? v : [v])
                      .map((value) => (typeof value === 'object' ? JSON.stringify(value) : setRef(k, String(value))))
                      .join('、'),
    }));
}
async function allGroups(u, source) {
    const groups = [];
    for (let offset = 0; ; offset += 256) {
        if (u.signal?.aborted) throw new DOMException('页面已切换', 'AbortError');
        const page = await read(u, 'groups', { source, limit: 256, offset });
        groups.push(...page.items);
        if (groups.length >= page.total || page.items.length < 256) return groups;
    }
}
function matchValue(key, typed) {
    const values = typed
        .split(/[,，\n]/)
        .map((v) => v.trim())
        .filter(Boolean);
    if (!values.length) throw Error('请输入匹配内容');
    if (key === 'port' || key === 'ip_version') {
        const nums = values.map((v) => (/^\d+$/.test(v) ? Number(v) : NaN));
        if (nums.some((n) => !Number.isInteger(n) || (key === 'port' ? n < 1 || n > 65535 : n !== 4 && n !== 6)))
            throw Error('无效的端口或 IP 版本');
        if (key === 'ip_version') {
            if (nums.length !== 1) throw Error('请选择一个 IP 版本');
            return nums[0];
        }
        return nums;
    }
    if (key === 'network' && values.some((v) => !['tcp', 'udp'].includes(v.toLowerCase())))
        throw Error('网络类型必须为 tcp 或 udp');
    return key === 'network' ? values.map((v) => v.toLowerCase()) : values;
}
// Where a rule can send its matches: direct, reject, the subscription's groups and local groups.
export async function ruleTargets(u, source, isLocal, current) {
    const targets = [
        ['@direct', '直连'],
        ['@reject', '拦截'],
    ];
    if (isLocal) targets.push(['@default', '默认代理']);
    if (source && u.sources?.some((s) => s.source === source && s.ready))
        for (const g of u.ruleGroups || (await allGroups(u, source))) targets.push([g.id, g.name]);
    for (const g of u.status.intent?.policy?.groups || []) targets.push([g.id, g.name]);
    if (current && !targets.some(([id]) => id === current))
        targets.push([current, '不可用 · ' + routeName(u, current)]);
    return targets;
}
async function editRule(u, custom, index, source, isLocal) {
    const old = custom[index],
        key = Object.keys(old?.match || { domain_suffix: '' })[0];
    const complex = old && (Object.keys(old.match).length !== 1 || !editorTypes.some(([k]) => k === key));
    const kind = choice(u, editorTypes, key, '匹配类型');
    const val = input(u, {
        required: true,
        placeholder: 'example.com',
        value: old ? [old.match[key]].flat().join(', ') : '',
    });
    const target = choice(u, await ruleTargets(u, source, isLocal, old?.target), old?.target || '@direct', '去向');
    const note = input(u, { value: old?.note || '', maxlength: 256 }),
        enabled = input(u, { type: 'checkbox' });
    enabled.checked = old?.enabled !== false;
    const raw = u.h('textarea', { rows: 5, required: true, spellcheck: false, 'aria-label': '匹配条件 JSON' });
    if (complex) raw.value = JSON.stringify(old.match, null, 2);
    const controls = complex
        ? [field(u, '匹配条件 JSON', raw)]
        : [field(u, '类型', kind), field(u, '匹配内容', val, '多个值以逗号分隔；复杂规则改用 JSON')];
    const save = async (list) => {
        await u.run('save_rules', { args: list, revision: u.status.intent.revision });
        await u.refresh();
    };
    const body = u.h('div', { class: 'ow-stack' }),
        dialog = u.dialog(old ? '编辑规则' : '添加规则', body);
    // Editing, 删除规则 takes the place of 取消 at the foot and asks first.
    const secondary = old
        ? u.button('删除规则', () =>
            confirm(u, '删除规则', null, '删除', async () => {
                await save(custom.filter((_, i) => i !== index));
                dialog.close();
            }, { description: '删除自定义规则 #' + (index + 1) + '「' + describeRule(old.match).map((x) => x.value).join(' · ') + ' → ' + routeName(u, old.target) + '」。' }),
        'ow-quiet-danger')
        : u.button('取消', () => dialog.close());
    body.append(
        form(
            u,
            [...controls, field(u, '去向', target, '直连、拦截或任一策略组'), field(u, '说明', note), u.h('label', { class: 'ow-check' }, enabled, '启用规则')],
            '保存',
            async () => {
                let match;
                if (complex) {
                    try {
                        match = JSON.parse(raw.value);
                    } catch {
                        throw Error('匹配条件必须是有效的 JSON 对象');
                    }
                    if (
                        !match ||
                        Array.isArray(match) ||
                        typeof match !== 'object' ||
                        !Object.keys(match).length ||
                        Object.keys(match).some((k) => !editorTypes.some(([key]) => key === k))
                    )
                        throw Error('存在不支持的匹配条件');
                } else {
                    match = { [kind.value]: matchValue(kind.value, val.value) };
                }
                const rule = {
                    ...old,
                    id: old?.id || 'rule-' + ids(),
                    match,
                    target: target.value,
                    note: note.value.trim(),
                    enabled: enabled.checked,
                };
                const next = custom.slice();
                if (old) next[index] = rule;
                else next.push(rule);
                await save(next);
                dialog.close();
            },
            { secondary },
        ),
    );
}
const limitRules = 50;
// The rules and lookups of the subscription name a mainland list by its tag.
async function setDetail(u, source, name, info) {
    const tagName = isMainland(name) ? mainlandSets[name].tag : name;
    const list = u.h('div', { class: 'ow-rule-list' }, u.h('p', { class: 'ow-muted' }, '正在读取…'));
    const query = u.h('input', { type: 'search', class: 'ow-mono', placeholder: '域名或 IP，如 example.com', 'aria-label': '检查是否命中' }),
        answer = u.h('p', { class: 'ow-set-answer', role: 'status' });
    const check = u.button('检查', async () => {
        const value = query.value.trim();
        if (!value) return;
        check.disabled = true;
        answer.textContent = '正在检查…';
        delete answer.dataset.result;
        try {
            const r = await read(u, 'set_match', { source, rule_set: tagName, query: value });
            answer.dataset.result = r.matched ? 'hit' : 'miss';
            answer.replaceChildren(icon(r.matched ? 'check' : 'x', 16, 2), value + (r.matched ? ' 命中此规则集' : ' 不在此规则集中'));
        } catch (e) {
            answer.dataset.result = 'error';
            answer.textContent = diagnosticMessage(e.message);
        } finally {
            check.disabled = false;
        }
    });
    query.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
            e.preventDefault();
            check.click();
        }
    });
    // The router updates its mainland lists itself once a week.
    const china = u.status.china_lists;
    const facts = [
        ['来源', info.builtIn ? '内置，每周自动更新' : '订阅'],
        ['条目', info.builtIn ? '—' : (info.count ?? '—') + ' 条' + (info.binary ? '（二进制）' : '')],
        ['更新时间', info.builtIn ? (china ? day(china) : '插件内置版本') : date(info.primary?.updated_at)],
    ];
    const d = u.dialog(
        setLabel(name),
        u.h(
            'div',
            { class: 'ow-stack' },
            u.h('dl', { class: 'ow-facts' }, facts.map(([k, v]) => u.h('div', {}, u.h('dt', {}, k), u.h('dd', {}, v)))),
            u.h('div', { class: 'ow-field' }, u.h('span', {}, '检查是否命中'), u.h('div', { class: 'ow-inline-field' }, query, check), answer),
            u.h('div', { class: 'ow-field' }, u.h('span', {}, '引用此规则集的规则'), list),
            u.button('查看命中的连接 ›', () => u.go('connections', 'rule:' + name), 'ow-link ow-start'),
        ),
    );
    d.querySelector('.ow-modal-head h2').append(' ', tag(info.builtIn ? '内置' : '订阅', !info.builtIn));
    try {
        const rows = [];
        if (info.builtIn && info.local) rows.push({ match: { rule_set: name }, target: '@direct' });
        else if (source) {
            const data = await read(u, 'rules', { source, limit: limitRules, rule_set: tagName });
            data.items.forEach((r, i) => rows.push({ ...r, position: data.positions?.[i] }));
        }
        list.replaceChildren(
            ...(rows.length
                ? rows.map((r) => {
                      const detail = describeRule(r.match);
                      return u.h(
                          'div',
                          { class: 'ow-rule-row' },
                          r.position ? tag('#' + r.position) : null,
                          u.h('span', {}, detail.map((x) => x.key === 'clash' ? x.value.replace(/^RULE-SET,/i, '规则集 ') : (typeNames[x.key] || x.type) + ' ' + x.value).join(' · '), ' → ', routeName(u, r.target)),
                      );
                  })
                : [u.h('p', { class: 'ow-empty' }, '没有规则引用此规则集')]),
        );
        if (info.mode && info.mode !== 'smart')
            list.append(u.h('p', { class: 'ow-muted' }, '当前不是智能分流模式，规则集暂未生效'));
    } catch (e) {
        list.replaceChildren(u.h('p', { class: 'ow-muted' }, diagnosticMessage(e.message)));
    }
}
// Where the loaded rules send each rule set's matches. The page reads only the first rules, so a
// set referenced further down has no known route here; its details list every rule that uses it.
function setRoutes(items) {
    const routes = new Map();
    for (const rule of items || [])
        for (const name of new Set([rule.match?.rule_set, rule.rule_set].flat().filter(Boolean).map(mainlandName))) {
            if (!routes.has(name)) routes.set(name, []);
            if (rule.target && !routes.get(name).includes(rule.target)) routes.get(name).push(rule.target);
        }
    return routes;
}
// A route reads as the first target's name, with how many more there are.
function setRoute(u, routes) {
    return routeName(u, routes[0]) + (routes.length > 1 ? ' 等 ' + routes.length + ' 个' : '');
}
let setCards = 0;
// One rule set: its name and kind, then entries, hits and route, then where to look further.
function setCard(u, name, info, hits, routes, open) {
    const heading = 'ow-set-' + ++setCards;
    const hit = hits?.[name]?.count;
    const stat = (label, value, cls) =>
        u.h('div', { class: cls }, u.h('dt', {}, label), u.h('dd', {}, value));
    const link = (text, handler) => {
        // Every card has these two; the set's name tells them apart.
        const b = u.button(text, handler, 'ow-link');
        b.setAttribute('aria-describedby', heading);
        return b;
    };
    return u.h(
        'li',
        { class: 'ow-set-card', 'data-origin': info.builtIn ? 'builtin' : 'subscription' },
        u.h(
            'div',
            { class: 'ow-set-title' },
            u.h('h3', { id: heading }, setLabel(name)),
            tag(info.builtIn ? '内置' : '订阅', !info.builtIn),
            info.binary ? u.h('span', { class: 'ow-tag', title: '二进制格式，无法逐条列出' }, '二进制') : null,
        ),
        u.h(
            'dl',
            { class: 'ow-set-stats' },
            stat('条目', info.builtIn ? '每周自动更新' : info.count != null ? Number(info.count).toLocaleString('en-US') + ' 条' : '—', info.builtIn ? 'ow-set-text' : null),
            stat('命中连接', hit ? Number(hit).toLocaleString('en-US') + ' 次' : '—'),
            stat('去向', routes?.length ? setRoute(u, routes) : '—', 'ow-set-text'),
        ),
        u.h('div', { class: 'ow-actions' },
            link('连接记录', () => u.go('connections', 'rule:' + name)),
            link('详情', open),
        ),
    );
}
// What the subscription or the plugin provides: its rule sets, one card each, and how often each was hit.
// A subscription's GEOSITE,CN and GEOIP,CN rules and a local profile's mainland routes use the
// plugin's mainland lists, which the core loads once each: one built-in card per list, under the
// name its connections and hits report.
function ruleSetCard(u, source, primary, initial, hits) {
    const mode = u.status.intent?.mode;
    const names = [
        ...new Set([...Object.keys(initial.sets || {}).map(mainlandName), ...(initial.local ? Object.keys(mainlandSets) : [])]),
    ];
    const routes = setRoutes(initial.items);
    const feedback = u.h('div', { class: 'ow-muted', role: 'status', hidden: true });
    const btn = u.button('更新订阅规则集', () =>
        primary?.kind === 'file' ? reimport(u, source, feedback) : importSource(u, source, '', feedback),
    'ow-sm');
    btn.prepend(icon('refresh', 14));
    btn.disabled = !primary?.ready || initial.local || names.every(isMainland);
    const cards = names.map((name) => {
        const builtIn = isMainland(name),
            binary = !builtIn && !!initial.binary?.[name],
            count = binary ? initial.entries?.[name] : initial.sets[name];
        // A local profile sends the mainland lists direct, as their details say.
        const route = routes.get(name) || (builtIn && initial.local ? ['@direct'] : null);
        return setCard(u, name, { builtIn, binary, count }, hits, route, () =>
            setDetail(u, source, name, { builtIn, binary, count, primary, mode, local: initial.local }),
        );
    });
    const updated = !initial.local && primary?.updated_at ? '更新于 ' + date(primary.updated_at).slice(0, 10) : '';
    return u.h(
        'section',
        { class: 'ow-card ow-sets' },
        cardHead(u.h('div', { class: 'ow-card-title' }, u.h('h2', {}, '规则集'), names.length ? tag(names.length + ' 个') : null),
            updated ? u.h('small', { class: 'ow-num' }, updated) : null, btn),
        u.h('p', { class: 'ow-hint' }, '命中连接为本次启动以来的累计次数，清空连接记录时归零。'),
        feedback,
        names.length
            ? u.h('ul', { class: 'ow-set-grid', role: 'list' }, cards)
            : u.h('p', { class: 'ow-empty' }, '当前来源没有规则集'),
    );
}
// What the user adds: custom rules, kept in their own order.
function customCard(u, custom, source, local) {
    const move = async (from, to) => {
        if (from === to || to < 0 || to >= custom.length) return;
        const list = custom.slice();
        list.splice(to, 0, list.splice(from, 1)[0]);
        await u.run('save_rules', { args: list, revision: u.status.intent.revision });
        await u.refresh();
    };
    const rows = u.h('div', { class: 'ow-rule-list' });
    let dragging = -1;
    for (const [i, r] of custom.entries()) {
        const arrow = (name, label, to) => {
            const b = u.button('', () => move(i, to), 'ow-icon-button');
            b.append(icon(name, 14));
            b.setAttribute('aria-label', label);
            return b;
        };
        const up = arrow('up', '上移第 ' + (i + 1) + ' 条规则', i - 1),
            down = arrow('down', '下移第 ' + (i + 1) + ' 条规则', i + 1);
        up.disabled = i === 0;
        down.disabled = i === custom.length - 1;
        const detail = describeRule(r.match);
        const values = detail.map((x) => x.value).join(' · ');
        // Moving a rule that fails to save says so under the rule.
        const line = u.feedback();
        const row = u.h(
            'div',
            { class: 'ow-rule-row', draggable: 'true' },
            u.h('span', { class: 'ow-rule-grip', 'aria-hidden': 'true' }, icon('grip', 16)),
            u.h(
                'div',
                { class: 'ow-rule-match' },
                u.h('span', { class: 'ow-rule-name' },
                    u.h('strong', { title: values, class: detail.some((x) => /ip|port/.test(x.key)) ? 'ow-mono' : null }, values),
                    r.enabled === false ? tag('已停用') : null),
                u.h('small', {}, [detail.map((x) => typeNames[x.key] || x.type).join(' + '), '→ ' + routeName(u, r.target), r.note].filter(Boolean).join(' · ')),
            ),
            u.h('div', { class: 'ow-actions' }, up, down, u.button('编辑', () => editRule(u, custom, i, source, local), 'ow-link')),
            line,
        );
        attach(row, line);
        row.addEventListener('dragstart', (e) => {
            dragging = i;
            e.dataTransfer.effectAllowed = 'move';
            e.dataTransfer.setData('text/plain', String(i));
        });
        row.addEventListener('dragend', () => {
            dragging = -1;
        });
        row.addEventListener('dragover', (e) => {
            if (dragging >= 0) e.preventDefault();
        });
        row.addEventListener('drop', async (e) => {
            e.preventDefault();
            const old = dragging;
            dragging = -1;
            if (old >= 0) {
                hush(line);
                try {
                    await move(old, i);
                } catch (err) {
                    if (err.name !== 'AbortError') u.report(row, err);
                }
            }
        });
        rows.append(row);
    }
    const add = u.button('添加规则', () => editRule(u, custom, -1, source, local), 'ow-primary ow-sm');
    add.prepend(icon('plus', 14));
    return u.h(
        'section',
        { class: 'ow-card ow-custom' },
        cardHead(u.h('div', { class: 'ow-card-title' }, u.h('h2', {}, '自定义规则'), custom.length ? tag(custom.length + ' 条') : null), add),
        custom.length
            ? [u.h('p', { class: 'ow-hint' }, '从上到下依次匹配；拖动左侧把手或用箭头调整顺序'), rows]
            : emptyState({ icon: 'fileX', title: '暂无自定义规则', text: '自定义规则按顺序从上到下匹配', action: u.button('添加规则', () => editRule(u, custom, -1, source, local), 'ow-primary') }),
    );
}
// The hit test: where a domain or an IP goes, through each check in the router's own order.
function hitTest(u, primary) {
    const query = u.h('input', { type: 'search', class: 'ow-mono', placeholder: '输入域名或 IP，如 music.163.com', 'aria-label': '命中测试', value: u.memory.hitQuery || '' });
    const result = u.h('div', { class: 'ow-hit-result', role: 'status' });
    const card = u.h('section', { class: 'ow-card ow-hit' },
        cardHead('命中测试', u.h('small', {}, '输入域名或 IP，看它最终走哪条规则、从哪个出口出去')));
    const run = u.button('测试', async () => {
        const value = query.value.trim();
        if (!value) return query.focus();
        u.memory.hitQuery = value;
        hush(line);
        result.replaceChildren(u.h('span', { class: 'ow-loading' }, u.h('span', { class: 'ow-spinner' }), '正在测试…'));
        try {
            show(value, await u.rpc('rule_test', { query: value }));
        } catch (e) {
            result.replaceChildren();
            throw e;
        }
    });
    const line = u.feedback();
    attach(run, line);
    query.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
            e.preventDefault();
            run.click();
        }
    });
    function show(value, r) {
        const steps = r.steps || [];
        const chips = [];
        const arrow = () => u.h('span', { class: 'ow-hit-arrow', 'aria-hidden': 'true' }, icon('right', 14));
        const chip = (text, hit) => u.h('span', { class: 'ow-tag' + (hit ? ' ow-tag-blue' : '') }, hit ? icon('check', 12, 2) : null, text);
        const custom = steps.filter((s) => s.kind === 'custom');
        const hitStep = steps[r.matched];
        if (custom.length)
            chips.push(hitStep?.kind === 'custom'
                ? chip('自定义规则 #' + hitStep.index + ' · 命中', true)
                : chip('自定义规则 ' + custom.length + ' 条 · 未命中'));
        // The rule sets checked before the match, then what matched.
        const sets = steps.slice(0, r.matched).filter((s) => s.set && !s.skipped && s.kind !== 'custom');
        const shownSets = sets.slice(-6);
        if (sets.length > shownSets.length) chips.push(chip('其他 ' + (sets.length - shownSets.length) + ' 个规则集 · 未命中'));
        for (const s of shownSets) chips.push(chip(setLabel(s.set) + ' · 未命中'));
        if (hitStep && hitStep.kind !== 'custom') {
            const name = hitStep.set ? setLabel(hitStep.set)
                : hitStep.kind === 'final' ? '兜底'
                : hitStep.kind === 'lan' ? '局域网地址'
                : hitStep.kind === 'device' ? '设备规则'
                : hitStep.kind === 'builtin' ? '路由器规则'
                : '订阅规则' + (hitStep.index ? ' #' + hitStep.index : '');
            chips.push(chip(name + ' · 命中', true));
        }
        const target = r.target || hitStep?.target;
        const nodes = chips.flatMap((c, i) => (i ? [arrow(), c] : [c]));
        result.replaceChildren(
            u.h('div', { class: 'ow-hit-chain' }, ...nodes, arrow(), u.h('strong', {}, routeName(u, target))),
            u.h('div', { class: 'ow-actions' },
                hitStep?.set ? u.button('查看规则集', () => u.go('connections', 'rule:' + mainlandName(hitStep.set)), 'ow-link') : null,
                u.button('相关连接', () => u.go('connections', value), 'ow-link')),
        );
    }
    card.append(u.h('div', { class: 'ow-inline-field' }, query, run), line, result);
    if (!primary?.ready) {
        run.disabled = true;
        result.replaceChildren(u.h('span', { class: 'ow-muted' }, '添加并更新订阅后可以测试'));
    }
    return card;
}
export async function rules(u) {
    const source = u.status.intent?.source,
        primary = (u.sources || []).find((s) => s.source === source),
        ready = primary?.ready;
    const emptyPage = { items: [], positions: [], sets: {}, binary: {}, total: 0, local: false };
    const [customResponse, groups, initial, hits] = await Promise.all([
        u.rpc('custom_rules'),
        ready ? allGroups(u, source) : [],
        // As many rules as one read returns, so more of the rule sets show where they lead.
        ready ? read(u, 'rules', { source, limit: 256 }) : emptyPage,
        u.rpc('rule_hits').catch(() => ({})),
    ]);
    const name = u.name,
        labels = new Map([...groups, ...(u.status.intent?.policy?.groups || [])].map((g) => [g.id, g.name]));
    u = { ...u, ruleGroups: groups, name: (id) => labels.get(id) || name(id) };
    // The hit test across the page; then the rule sets in the wide column and the user's own rules
    // beside them.
    return u.h(
        'div',
        { class: 'ow-stack ow-rules-page' },
        u.h('h2', { class: 'ow-sr-only' }, '规则'),
        hitTest(u, primary),
        u.h(
            'div',
            { class: 'ow-dashboard ow-rules' },
            u.h('div', { class: 'ow-side-stack ow-rules-builtin' }, ruleSetCard(u, source, primary, initial, hits)),
            u.h('div', { class: 'ow-side-stack ow-rules-custom' }, customCard(u, customResponse.items || [], source, initial.local)),
        ),
    );
}
