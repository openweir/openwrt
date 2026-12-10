// The rules page: a hit test, the rule sets of the active subscription and the custom rules.
import { attach, hush, diagnosticMessage, day, mainlandSets, isMainland, mainlandName, setLabel, setRefs, icon, tag, emptyState } from '../dom.js';
import { ids, field, input, choice, read, date, form, importSource, reimport } from './sources.js';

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
// A rule's preview: one core rule a value, as the router writes them.
function preview(u, key, typed, target) {
    let values;
    try {
        values = [matchValue(key, typed)].flat();
    } catch {
        return [];
    }
    return values.map((v) => (matchType[key] || key) + ' ' + v + ' → ' + routeName(u, target));
}
// Adding or editing a custom rule: the type and where it goes side by side, what it matches, a note,
// then the rules it writes. A new rule goes first, so it is matched before the rest.
async function editRule(u, custom, index, source, isLocal) {
    const old = custom[index],
        key = Object.keys(old?.match || { domain_suffix: '' })[0];
    const complex = old && (Object.keys(old.match).length !== 1 || !editorTypes.some(([k]) => k === key));
    const kind = choice(u, editorTypes, key, '类型');
    const val = input(u, {
        required: true,
        placeholder: 'example.com',
        value: old ? [old.match[key]].flat().join(', ') : '',
    });
    const problem = u.h('small', { class: 'ow-field-error', role: 'alert' });
    val.setAttribute('aria-describedby', (problem.id = 'ow-rule-' + ids()));
    const target = choice(u, await ruleTargets(u, source, isLocal, old?.target), old?.target || (u.ruleGroups?.[0]?.id ?? '@direct'), '去向');
    const note = input(u, { value: old?.note || '', maxlength: 256, placeholder: '可选' });
    const raw = u.h('textarea', { rows: 5, required: true, spellcheck: false, 'aria-label': '匹配条件 JSON' });
    if (complex) raw.value = JSON.stringify(old.match, null, 2);
    const lines = u.h('pre', { class: 'ow-preview' });
    const previewBox = u.h('div', { class: 'ow-field' }, u.h('span', {}, '规则预览'), lines, u.h('small', {}, old ? '保存后立即生效' : '加在自定义规则最前面，立即生效'));
    const hint = u.h('small', {}, '多个值用逗号分开');
    function check() {
        problem.textContent = '';
        val.removeAttribute('aria-invalid');
        hint.hidden = false;
        if (complex) return true;
        try {
            if (val.value.trim()) matchValue(kind.value, val.value);
        } catch (e) {
            problem.textContent = '「' + val.value.trim() + '」' + e.message.replace(/^无效的/, '不是有效的') + '；多个值用逗号分开';
            val.setAttribute('aria-invalid', 'true');
            hint.hidden = true;
            return false;
        }
        // A bare top-level domain, such as com from 「openai,com」, would match every site under it.
        const bare = ['domain', 'domain_suffix'].includes(kind.value) && val.value.split(/[,，\n]/).map((v) => v.trim().replace(/^\.+/, '')).find((v) => v && !v.includes('.'));
        if (bare) {
            problem.textContent = '「' + bare + '」不是完整的域名，会匹配所有以它结尾的网站；请写成 example.com 这样的形式';
            val.setAttribute('aria-invalid', 'true');
            hint.hidden = true;
            return false;
        }
        if (kind.value.startsWith('domain') && val.value.split(/[,，\n]/).some((v) => v.trim() && !/^[^\s/:@?#]+$/u.test(v.trim()))) {
            problem.textContent = '「' + val.value.trim() + '」不是有效的' + (kind.value === 'domain_keyword' ? '域名关键词' : '域名') + '；多个值用逗号分开';
            val.setAttribute('aria-invalid', 'true');
            hint.hidden = true;
            return false;
        }
        return true;
    }
    function draw() {
        const ok = check();
        const rows = complex ? [] : preview(u, kind.value, val.value, target.value);
        lines.textContent = rows.join('\n');
        previewBox.hidden = complex || !rows.length;
        save.disabled = !ok;
    }
    const controls = complex
        ? [field(u, '匹配条件 JSON', raw), field(u, '去向', target)]
        : [u.h('div', { class: 'ow-field-pair' }, field(u, '类型', kind), field(u, '去向', target)),
            u.h('label', { class: 'ow-field' }, u.h('span', {}, '匹配内容'), val, hint, problem)];
    const body = form(
        u,
        [...controls, field(u, '说明', note), previewBox],
        old ? '保存' : '添加',
        async () => {
            if (!check()) return;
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
            };
            const next = custom.slice();
            if (old) next[index] = rule;
            else next.unshift(rule);
            await saveRules(u, next);
            dialog.close();
            await u.refresh();
        },
        { cancel: u.button('取消', () => dialog.close()) },
    );
    const save = body.querySelector('.ow-primary');
    for (const el of [kind, val, target]) el.addEventListener('input', draw);
    kind.addEventListener('change', draw);
    target.addEventListener('change', draw);
    const dialog = u.dialog(old ? '编辑规则' : '添加规则', body);
    draw();
    (complex ? raw : val).focus();
}
const limitRules = 50;
// A rule set's details: where it comes from and how big it is, a check of one name or address, the
// rules that use it, and the way to its connections. The rules and lookups of the subscription name
// a mainland list by its tag.
async function setDetail(u, source, name, info) {
    const tagName = isMainland(name) ? mainlandSets[name].tag : name;
    const list = u.h('div', { class: 'ow-list ow-set-rules' }, u.h('p', { class: 'ow-muted' }, '正在读取…'));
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
            answer.replaceChildren(icon(r.matched ? 'check' : 'x', 16, 2), u.h('span', { class: 'ow-mono' }, value), r.matched ? ' 命中这个规则集' : ' 不在这个规则集中');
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
        ['来源', info.builtIn ? '内置' : '订阅'],
        ['条目', info.builtIn ? '每周自动更新' : info.count != null ? Number(info.count).toLocaleString('en-US') + (info.binary ? '（二进制）' : '') : '—'],
        ['更新于', info.builtIn ? (china ? day(china) : '插件内置版本') : date(info.primary?.updated_at)],
    ];
    const smart = !info.mode || info.mode === 'smart';
    const body = u.h(
        'div',
        { class: 'ow-stack' },
        u.h('dl', { class: 'ow-set-facts' }, facts.map(([k, v]) => u.h('div', {}, u.h('dt', {}, k), u.h('dd', { class: 'ow-num' }, v)))),
        u.h('div', { class: 'ow-field' }, u.h('span', {}, '检查是否命中'), u.h('div', { class: 'ow-inline-field' }, query, check), answer),
        u.h('div', { class: 'ow-field' }, u.h('span', {}, '引用这个规则集的规则'), list),
        u.foot(u.button('查看命中的连接', () => u.go('connections', 'rule:' + name), 'ow-text'), u.button('完成', () => d.close())),
    );
    const d = u.dialog(setLabel(name), body, { size: 'l', description: (info.builtIn ? '内置' : '订阅') + ' · ' + (smart ? '智能模式下生效' : '不在智能模式，暂未生效') });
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
                      return u.h('div', { class: 'ow-rule-row' },
                          u.h('strong', {}, [r.position ? '#' + r.position : '', detail.map((x) => x.key === 'clash' ? x.value.replace(/^RULE-SET,/i, '规则集 ') : (typeNames[x.key] || x.type) + ' ' + x.value).join(' · ')].filter(Boolean).join(' ')),
                          u.h('small', {}, '→ ' + routeName(u, r.target)));
                  })
                : [u.h('p', { class: 'ow-empty' }, '没有规则引用这个规则集')]),
        );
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
// One rule set: its name and origin, its entries and hits, where it goes; the row opens its details.
function setRow(u, name, info, hits, routes, open) {
    const hit = hits?.[name]?.count;
    const count = info.builtIn ? '每周自动更新' : info.count != null ? Number(info.count).toLocaleString('en-US') + ' 条' : '';
    const row = u.h('button', { type: 'button', class: 'ow-set-row', 'data-origin': info.builtIn ? 'builtin' : 'subscription', 'data-focus-key': 'set:' + name },
        u.h('span', { class: 'ow-set-text' },
            u.h('span', { class: 'ow-set-title' }, u.h('strong', {}, setLabel(name)), tag(info.builtIn ? '内置' : '订阅', !info.builtIn), info.binary ? tag('二进制') : null),
            u.h('small', { class: 'ow-num' }, [count, '命中 ' + (hit ? Number(hit).toLocaleString('en-US') + ' 次' : '—')].filter(Boolean).join(' · '))),
        u.h('span', { class: 'ow-set-route' }, u.h('small', {}, '去向'), routes?.length ? '→ ' + setRoute(u, routes) : '—'),
        icon('right', 14, 2));
    row.setAttribute('aria-label', setLabel(name) + '，' + (info.builtIn ? '内置' : '订阅') + '，' + [count, '命中 ' + (hit || 0) + ' 次', '去向 ' + (routes?.length ? setRoute(u, routes) : '未知')].filter(Boolean).join('，'));
    row.addEventListener('click', open);
    return row;
}
// What the subscription or the plugin provides: its rule sets, one row each, and how often each was hit.
// A subscription's GEOSITE,CN and GEOIP,CN rules and a local profile's mainland routes use the
// plugin's mainland lists, which the core loads once each: one built-in row per list, under the
// name its connections and hits report.
function ruleSetList(u, source, primary, initial, hits) {
    const mode = u.status.intent?.mode;
    const names = [
        ...new Set([...Object.keys(initial.sets || {}).map(mainlandName), ...(initial.local ? Object.keys(mainlandSets) : [])]),
    ];
    const routes = setRoutes(initial.items);
    const feedback = u.h('div', { class: 'ow-muted', role: 'status', hidden: true });
    // ↻ spins while the subscription updates, then says how many of its rule sets came with it.
    const btn = u.button('', async () => {
        const ok = await (primary?.kind === 'file' ? reimport(u, source, feedback) : importSource(u, source, '', feedback));
        if (ok && feedback.isConnected) {
            const own = names.filter((name) => !isMainland(name)).length;
            feedback.replaceChildren('规则集已更新 · ' + own + ' 个订阅规则集');
        }
    }, 'ow-icon-button ow-sm');
    btn.append(icon('refresh', 14));
    btn.setAttribute('aria-label', '更新订阅规则集');
    btn.title = '更新订阅规则集';
    btn.disabled = !primary?.ready || initial.local || names.every(isMainland);
    const rows = names.map((name) => {
        const builtIn = isMainland(name),
            binary = !builtIn && !!initial.binary?.[name],
            count = binary ? initial.entries?.[name] : initial.sets[name];
        // A local profile sends the mainland lists direct, as their details say.
        const route = routes.get(name) || (builtIn && initial.local ? ['@direct'] : null);
        return setRow(u, name, { builtIn, binary, count }, hits, route, () =>
            setDetail(u, source, name, { builtIn, binary, count, primary, mode, local: initial.local }),
        );
    });
    const updated = !initial.local && primary?.updated_at ? '更新于 ' + date(primary.updated_at).slice(0, 10) : '';
    return u.h(
        'section',
        { class: 'ow-set-group ow-sets', 'aria-label': '规则集' },
        u.h('div', { class: 'ow-list-head' }, u.h('h2', {}, '规则集'), names.length ? tag(names.length + ' 个') : null, u.h('span', { class: 'ow-spacer' }),
            updated ? u.h('small', { class: 'ow-num' }, updated) : null, btn),
        feedback,
        names.length
            ? u.h('div', { class: 'ow-list ow-set-list' }, rows)
            : u.h('div', { class: 'ow-list' }, u.h('p', { class: 'ow-empty' }, '当前订阅没有规则集')),
        u.h('p', { class: 'ow-muted ow-page-foot' }, '命中次数从本次启动算起，清空连接记录时归零'),
    );
}
// A change to the custom rules names the revision now current, so a node picked meanwhile does not
// stop it; rules changed elsewhere since this page read them still do.
function saveRules(u, list) {
    const shown = JSON.stringify(u.status.intent.policy?.rules || []);
    return u.write((saved) => {
        if (JSON.stringify(saved.policy?.rules || []) !== shown) throw new Error('configuration revision changed');
        return u.run('save_rules', { args: list, revision: saved.revision });
    });
}
// What the user adds: custom rules, kept in their own order. A row is its handle, what it matches and
// where it goes; moving, editing, turning off and deleting wait in ⋯.
function customList(u, custom, source, local) {
    const save = async (list) => {
        await saveRules(u, list);
        await u.refresh();
    };
    const move = async (from, to) => {
        if (from === to || to < 0 || to >= custom.length) return;
        const list = custom.slice();
        list.splice(to, 0, list.splice(from, 1)[0]);
        await save(list);
    };
    const rows = u.h('div', { class: 'ow-list ow-rule-list' });
    let dragging = -1;
    for (const [i, r] of custom.entries()) {
        const detail = describeRule(r.match);
        const values = detail.map((x) => x.value).join(' · ');
        const off = r.enabled === false;
        // A change to a rule that fails to save says so under the rule.
        const line = u.feedback();
        const more = u.menu('第 ' + (i + 1) + ' 条规则的操作', () => [
            ['上移', () => move(i, i - 1), { disabled: i === 0 }],
            ['下移', () => move(i, i + 1), { disabled: i === custom.length - 1 }],
            ['编辑…', () => editRule(u, custom, i, source, local)],
            [off ? '启用' : '停用', () => save(custom.map((x, j) => (j === i ? { ...x, enabled: off } : x)))],
            '-',
            ['删除…', () => u.confirm('删除规则「' + values + '」？',
                '删除自定义规则 #' + (i + 1) + '（' + values + ' → ' + routeName(u, r.target) + '），这些连接改按后面的规则匹配；删除后无法找回。',
                '删除', () => save(custom.filter((_, j) => j !== i))), { danger: true }],
        ]);
        more.dataset.focusKey = 'rule:' + (r.id || i);
        const row = u.h(
            'div',
            { class: 'ow-rule-row' + (off ? ' is-off' : ''), draggable: 'true' },
            u.h('span', { class: 'ow-rule-grip', 'aria-hidden': 'true' }, icon('grip', 16)),
            u.h(
                'div',
                { class: 'ow-rule-match' },
                u.h('span', { class: 'ow-rule-name' },
                    u.h('strong', { title: values, class: detail.some((x) => /ip|port/.test(x.key)) ? 'ow-mono' : null }, values),
                    off ? tag('已停用') : null),
                u.h('small', {}, [detail.map((x) => typeNames[x.key] || x.type).join(' + '), '→ ' + routeName(u, r.target), r.note].filter(Boolean).join(' · ')),
            ),
            more,
            line,
        );
        attach(row, line);
        row.addEventListener('dragstart', (e) => {
            dragging = i;
            row.classList.add('is-dragging');
            e.dataTransfer.effectAllowed = 'move';
            e.dataTransfer.setData('text/plain', String(i));
        });
        row.addEventListener('dragend', () => {
            dragging = -1;
            row.classList.remove('is-dragging');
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
    return u.h(
        'section',
        { class: 'ow-set-group ow-custom', 'aria-label': '自定义规则' },
        u.h('div', { class: 'ow-list-head' }, u.h('h2', {}, '自定义规则'), custom.length ? tag(custom.length + ' 条') : null, u.h('span', { class: 'ow-spacer' }),
            custom.length ? u.h('small', {}, '从上到下依次匹配，拖动把手调整顺序') : null),
        custom.length
            ? rows
            : u.h('div', { class: 'ow-list' }, emptyState({ icon: 'file', title: '暂无自定义规则', text: '自定义规则按顺序从上到下匹配', flat: true, action: u.button('添加规则', () => editRule(u, custom, -1, source, local), 'ow-primary') })),
    );
}
// The hit test: where a domain or an IP goes, through each check in the router's own order.
function hitTest(u, primary) {
    const query = u.h('input', { type: 'search', class: 'ow-mono', placeholder: '输入域名或 IP，如 music.163.com', 'aria-label': '命中测试', value: u.memory.hitQuery || '' });
    const result = u.h('div', { class: 'ow-hit-result', role: 'status' });
    const card = u.h('section', { class: 'ow-card ow-hit', 'aria-label': '命中测试' },
        u.h('div', { class: 'ow-hit-head' }, u.h('h2', {}, '命中测试'), u.h('small', {}, '输入域名或 IP，看它走哪条规则、从哪里出去')));
    const run = u.button('测试', async () => {
        const value = query.value.trim();
        if (!value) return query.focus();
        u.memory.hitQuery = value;
        hush(line);
        result.replaceChildren(u.h('span', { class: 'ow-loading' }, u.h('span', { class: 'ow-spinner ow-sm' }), '正在测试…'));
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
            u.h('div', { class: 'ow-hit-chain' }, ...nodes, arrow(), u.h('strong', {}, routeName(u, target)),
                u.button('相关连接', () => u.go('connections', value), 'ow-link')),
        );
    }
    card.append(u.h('div', { class: 'ow-hit-row' }, u.h('label', { class: 'ow-search ow-search-lg' }, icon('search', 14), query), run, result), line);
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
    const custom = customResponse.items || [];
    const add = u.button('添加规则', () => editRule(u, custom, -1, source, initial.local), 'ow-primary');
    add.prepend(icon('plus', 16));
    add.dataset.focusKey = 'add-rule';
    // The hit test across the page; then the rule sets and, beside them, the user's own rules.
    return u.h(
        'div',
        { class: 'ow-stack ow-rules-page' },
        u.h('div', { class: 'ow-page-head' }, u.h('div', { class: 'ow-page-title' }, u.h('h1', {}, '规则')), u.h('div', { class: 'ow-actions' }, add)),
        hitTest(u, primary),
        u.h('div', { class: 'ow-rules' }, ruleSetList(u, source, primary, initial, hits), customList(u, custom, source, initial.local)),
    );
}
