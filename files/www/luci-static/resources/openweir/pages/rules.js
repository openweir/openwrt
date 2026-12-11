// The rules page: a hit test, the rule sets of the active subscription and the custom rules.
import { attach, hush, diagnosticMessage, day, mainlandSets, isMainland, mainlandName, setLabel, setRefs, icon, tag, emptyState, segment, select } from '../dom.js';
import { planName, planMenu, usePlan, groupsTab, groupDialog, regionName, targetGroups } from './plans.js';
import { t, tc, tn } from '../i18n.js';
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
    ['domain', t('域名')],
    ['domain_suffix', t('域名后缀')],
    ['domain_keyword', t('域名关键词')],
    ['ip_cidr', t('目标 IP 网段')],
    ['source_ip_cidr', t('来源 IP 网段')],
    ['network', 'TCP / UDP'],
    ['port', t('目标端口')],
    ['port_range', t('端口范围')],
    ['ip_version', t('IP 版本')],
];
// A condition's kind as the rule list names it.
const typeNames = { ...Object.fromEntries(editorTypes), rule_set: t('规则集'), source_mac_address: t('来源 MAC'), protocol: t('流量协议'), ip_is_private: t('私有地址'), clash: t('内核规则') };
const routeName = (u, target) =>
    ({ '@direct': t('直连'), '@reject': t('拦截'), '@global': t('全局'), '@default': t('默认代理') })[target] || u.name(target);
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
                ? t('私有地址')
                : (Array.isArray(v) ? v : [v])
                      .map((value) => (typeof value === 'object' ? JSON.stringify(value) : setRef(k, String(value))))
                      .join(t('、')),
    }));
}
async function allGroups(u, source) {
    const groups = [];
    for (let offset = 0; ; offset += 256) {
        if (u.signal?.aborted) throw new DOMException(t('页面已切换'), 'AbortError');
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
    if (!values.length) throw Error(t('请输入匹配内容'));
    if (key === 'port' || key === 'ip_version') {
        const nums = values.map((v) => (/^\d+$/.test(v) ? Number(v) : NaN));
        if (nums.some((n) => !Number.isInteger(n) || (key === 'port' ? n < 1 || n > 65535 : n !== 4 && n !== 6)))
            throw Object.assign(Error(t('无效的端口或 IP 版本')), { inline: t('不是有效的端口或 IP 版本') });
        if (key === 'ip_version') {
            if (nums.length !== 1) throw Error(t('请选择一个 IP 版本'));
            return nums[0];
        }
        return nums;
    }
    if (key === 'network' && values.some((v) => !['tcp', 'udp'].includes(v.toLowerCase())))
        throw Error(t('网络类型必须为 tcp 或 udp'));
    return key === 'network' ? values.map((v) => v.toLowerCase()) : values;
}
// Where a rule can send its matches: direct, reject, the subscription's groups and local groups.
// Where a rule can send traffic, under their heads in a plan: the groups, the regions, the networks,
// the chained exits, then 直连 and 拦截. ruleTargets is the same list without the heads.
export async function ruleTargetHeads(u, source, isLocal, current) {
    const ready = source && u.sources?.some((s) => s.source === source && s.ready);
    const cat = ready ? u.catalogue || (await u.catalog().catch(() => null)) : null;
    const heads = cat ? targetGroups(u, cat) : [['', [['@direct', t('直连')], ['@reject', t('拦截')]]]];
    if (cat && u.ruleGroups) heads[0][1] = [...u.ruleGroups.filter((g) => !g.hidden).map((g) => [g.id, g.name]), ...heads[0][1].filter(([id]) => id.startsWith('local:'))];
    if (isLocal) heads.at(-1)[1].unshift(['@default', t('默认代理')]);
    if (current && !heads.some(([, list]) => list.some(([id]) => id === current)))
        heads.push(['', [[current, t('不可用 · {name}', { name: routeName(u, current) })]]]);
    return heads;
}
export async function ruleTargets(u, source, isLocal, current) {
    const flat = (await ruleTargetHeads(u, source, isLocal, current)).flatMap(([, list]) => list);
    // 直连 and 拦截 first, as the activity's quick rule lists them.
    return [...flat.filter(([id]) => id === '@direct' || id === '@reject'), ...flat.filter(([id]) => id !== '@direct' && id !== '@reject')];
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
    const kind = choice(u, editorTypes, key, t('类型'));
    const val = input(u, {
        required: true,
        placeholder: 'example.com',
        value: old ? [old.match[key]].flat().join(', ') : '',
    });
    const problem = u.h('small', { class: 'ow-field-error', role: 'alert' });
    val.setAttribute('aria-describedby', (problem.id = 'ow-rule-' + ids()));
    const target = choice(u, await ruleTargetHeads(u, source, isLocal, old?.target), old?.target || (u.ruleGroups?.[0]?.id ?? '@direct'), t('去向'));
    const note = input(u, { value: old?.note || '', maxlength: 256, placeholder: t('可选') });
    const raw = u.h('textarea', { rows: 5, required: true, spellcheck: false, 'aria-label': t('匹配条件 JSON') });
    if (complex) raw.value = JSON.stringify(old.match, null, 2);
    const lines = u.h('pre', { class: 'ow-preview' });
    const previewBox = u.h('div', { class: 'ow-field' }, u.h('span', {}, t('规则预览')), lines, u.h('small', {}, old ? t('保存后立即生效') : t('加在自定义规则最前面，立即生效')));
    const hint = u.h('small', {}, t('多个值用逗号分开'));
    function check() {
        problem.textContent = '';
        val.removeAttribute('aria-invalid');
        hint.hidden = false;
        if (complex) return true;
        try {
            if (val.value.trim()) matchValue(kind.value, val.value);
        } catch (e) {
            problem.textContent = t('「{value}」{reason}；多个值用逗号分开', { value: val.value.trim(), reason: e.inline || e.message });
            val.setAttribute('aria-invalid', 'true');
            hint.hidden = true;
            return false;
        }
        // A bare top-level domain, such as com from 「openai,com」, would match every site under it.
        const bare = ['domain', 'domain_suffix'].includes(kind.value) && val.value.split(/[,，\n]/).map((v) => v.trim().replace(/^\.+/, '')).find((v) => v && !v.includes('.'));
        if (bare) {
            problem.textContent = t('「{value}」不是完整的域名，会匹配所有以它结尾的网站；请写成 example.com 这样的形式', { value: bare });
            val.setAttribute('aria-invalid', 'true');
            hint.hidden = true;
            return false;
        }
        if (kind.value.startsWith('domain') && val.value.split(/[,，\n]/).some((v) => v.trim() && !/^[^\s/:@?#]+$/u.test(v.trim()))) {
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
        const rows = complex ? [] : preview(u, kind.value, val.value, target.value);
        lines.textContent = rows.join('\n');
        previewBox.hidden = complex || !rows.length;
        save.disabled = !ok;
    }
    const controls = complex
        ? [field(u, t('匹配条件 JSON'), raw), field(u, t('去向'), target)]
        : [u.h('div', { class: 'ow-field-pair' }, field(u, t('类型'), kind), field(u, t('去向'), target)),
            u.h('label', { class: 'ow-field' }, u.h('span', {}, t('匹配内容')), val, hint, problem)];
    const body = form(
        u,
        [...controls, field(u, t('说明'), note), previewBox],
        old ? t('保存') : t('添加'),
        async () => {
            if (!check()) return;
            let match;
            if (complex) {
                try {
                    match = JSON.parse(raw.value);
                } catch {
                    throw Error(t('匹配条件必须是有效的 JSON 对象'));
                }
                if (
                    !match ||
                    Array.isArray(match) ||
                    typeof match !== 'object' ||
                    !Object.keys(match).length ||
                    Object.keys(match).some((k) => !editorTypes.some(([key]) => key === k))
                )
                    throw Error(t('存在不支持的匹配条件'));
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
        { cancel: u.button(t('取消'), () => dialog.close()) },
    );
    const save = body.querySelector('.ow-primary');
    for (const el of [kind, val, target]) el.addEventListener('input', draw);
    kind.addEventListener('change', draw);
    target.addEventListener('change', draw);
    const dialog = u.dialog(old ? t('编辑规则') : t('添加规则'), body);
    draw();
    (complex ? raw : val).focus();
}
const limitRules = 50;
// A rule set's details: where it comes from and how big it is, a check of one name or address, the
// rules that use it, and the way to its connections. The rules and lookups of the subscription name
// a mainland list by its tag.
async function setDetail(u, source, name, info) {
    const tagName = isMainland(name) ? mainlandSets[name].tag : name;
    const list = u.h('div', { class: 'ow-list ow-set-rules' }, u.h('p', { class: 'ow-muted' }, t('正在读取…')));
    const query = u.h('input', { type: 'search', class: 'ow-mono', placeholder: t('域名或 IP，如 example.com'), 'aria-label': t('检查是否命中') }),
        answer = u.h('p', { class: 'ow-set-answer', role: 'status' });
    const check = u.button(t('检查'), async () => {
        const value = query.value.trim();
        if (!value) return;
        check.disabled = true;
        answer.textContent = t('正在检查…');
        delete answer.dataset.result;
        try {
            const r = await read(u, 'set_match', { source, rule_set: tagName, query: value });
            answer.dataset.result = r.matched ? 'hit' : 'miss';
            const shown = u.h('span', { class: 'ow-mono' }, value);
            answer.replaceChildren(icon(r.matched ? 'check' : 'x', 16, 2), ...(r.matched ? tn('{value} 命中这个规则集', { value: shown }) : tn('{value} 不在这个规则集中', { value: shown })));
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
        [t('来源'), info.builtIn ? t('内置') : tc('source', '订阅')],
        [t('条目'), info.builtIn ? t('每周自动更新') : info.count != null ? (info.binary ? t('{count}（二进制）', { count: Number(info.count).toLocaleString('en-US') }) : Number(info.count).toLocaleString('en-US')) : '—'],
        [t('更新于'), info.builtIn ? (china ? day(china) : t('插件内置版本')) : date(info.primary?.updated_at)],
    ];
    const smart = !info.mode || info.mode === 'smart';
    const body = u.h(
        'div',
        { class: 'ow-stack' },
        u.h('dl', { class: 'ow-set-facts' }, facts.map(([k, v]) => u.h('div', {}, u.h('dt', {}, k), u.h('dd', { class: 'ow-num' }, v)))),
        u.h('div', { class: 'ow-field' }, u.h('span', {}, t('检查是否命中')), u.h('div', { class: 'ow-inline-field' }, query, check), answer),
        u.h('div', { class: 'ow-field' }, u.h('span', {}, t('引用这个规则集的规则')), list),
        u.foot(u.button(t('查看命中的连接'), () => u.go('connections', 'rule:' + name), 'ow-text'), u.button(t('完成'), () => d.close())),
    );
    const d = u.dialog(setLabel(name), body, { size: 'l', description: (info.builtIn ? t('内置') : tc('source', '订阅')) + ' · ' + (smart ? t('智能模式下生效') : t('不在智能模式，暂未生效')) });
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
                          u.h('strong', {}, [r.position ? '#' + r.position : '', detail.map((x) => x.key === 'clash' ? x.value.replace(/^RULE-SET,([\s\S]*)/i, (_, set) => t('规则集 {name}', { name: set })) : (typeNames[x.key] || x.type) + ' ' + x.value).join(' · ')].filter(Boolean).join(' ')),
                          u.h('small', {}, '→ ' + routeName(u, r.target)));
                  })
                : [u.h('p', { class: 'ow-empty' }, t('没有规则引用这个规则集'))]),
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
    return routes.length > 1 ? t('{name} 等 {n} 个', { name: routeName(u, routes[0]), n: routes.length }) : routeName(u, routes[0]);
}
// One rule set: its name and origin, its entries and hits, where it goes; the row opens its details.
function setRow(u, name, info, hits, routes, open) {
    const hit = hits?.[name]?.count;
    const count = info.builtIn ? t('每周自动更新') : info.count != null ? tc('rule set entries', '{n} 条', { n: Number(info.count).toLocaleString('en-US') }) : '';
    const row = u.h('button', { type: 'button', class: 'ow-set-row', 'data-origin': info.builtIn ? 'builtin' : 'subscription', 'data-focus-key': 'set:' + name },
        u.h('span', { class: 'ow-set-text' },
            u.h('span', { class: 'ow-set-title' }, u.h('strong', {}, setLabel(name)), tag(info.builtIn ? t('内置') : tc('source', '订阅'), !info.builtIn), info.binary ? tag(t('二进制')) : null),
            u.h('small', { class: 'ow-num' }, [count, hit ? t('命中 {n} 次', { n: Number(hit).toLocaleString('en-US') }) : t('命中 —')].filter(Boolean).join(' · '))),
        u.h('span', { class: 'ow-set-route' }, u.h('small', {}, t('去向')), routes?.length ? '→ ' + setRoute(u, routes) : '—'),
        icon('right', 14, 2));
    row.setAttribute('aria-label', [setLabel(name), info.builtIn ? t('内置') : tc('source', '订阅'), count, t('命中 {n} 次', { n: hit || 0 }), t('去向 {route}', { route: routes?.length ? setRoute(u, routes) : t('未知') })].filter(Boolean).join(t('，')));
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
            feedback.replaceChildren(t('规则集已更新 · {n} 个订阅规则集', { n: own }));
        }
    }, 'ow-icon-button ow-sm');
    btn.append(icon('refresh', 14));
    btn.setAttribute('aria-label', t('更新订阅规则集'));
    btn.title = t('更新订阅规则集');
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
    const updated = !initial.local && primary?.updated_at ? t('更新于 {date}', { date: date(primary.updated_at).slice(0, 10) }) : '';
    return u.h(
        'section',
        { class: 'ow-set-group ow-sets', 'aria-label': tc('heading', '规则集') },
        u.h('div', { class: 'ow-list-head' }, u.h('h2', {}, tc('heading', '规则集')), names.length ? tag(tc('rule sets', '{n} 个', { n: names.length })) : null, u.h('span', { class: 'ow-spacer' }),
            updated ? u.h('small', { class: 'ow-num' }, updated) : null, btn),
        feedback,
        names.length
            ? u.h('div', { class: 'ow-list ow-set-list' }, rows)
            : u.h('div', { class: 'ow-list' }, u.h('p', { class: 'ow-empty' }, t('当前订阅没有规则集'))),
        u.h('p', { class: 'ow-muted ow-page-foot' }, t('命中次数从本次启动算起，清空连接记录时归零')),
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
        const more = u.menu(t('第 {position} 条规则的操作', { position: i + 1 }), () => [
            [t('上移'), () => move(i, i - 1), { disabled: i === 0 }],
            [t('下移'), () => move(i, i + 1), { disabled: i === custom.length - 1 }],
            [t('编辑…'), () => editRule(u, custom, i, source, local)],
            [off ? t('启用') : t('停用'), () => save(custom.map((x, j) => (j === i ? { ...x, enabled: off } : x)))],
            '-',
            [t('删除…'), () => u.confirm(t('删除规则「{rule}」？', { rule: values }),
                t('删除自定义规则 #{position}（{rule} → {route}），这些连接改按后面的规则匹配；删除后无法找回。', { position: i + 1, rule: values, route: routeName(u, r.target) }),
                t('删除'), () => save(custom.filter((_, j) => j !== i))), { danger: true }],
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
                    off ? tag(t('已停用')) : null),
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
        { class: 'ow-set-group ow-custom', 'aria-label': t('自定义规则') },
        u.h('div', { class: 'ow-list-head' }, u.h('h2', {}, t('自定义规则')), custom.length ? tag(tc('custom rules', '{n} 条', { n: custom.length })) : null, u.h('span', { class: 'ow-spacer' }),
            custom.length ? u.h('small', {}, t('从上到下依次匹配，拖动把手调整顺序')) : null),
        custom.length
            ? rows
            : u.h('div', { class: 'ow-list' }, emptyState({ icon: 'file', title: t('暂无自定义规则'), text: t('自定义规则按顺序从上到下匹配'), flat: true, action: u.button(t('添加规则'), () => editRule(u, custom, -1, source, local), 'ow-primary') })),
    );
}
// The hit test: where a domain or an IP goes, through each check in the router's own order.
function hitTest(u, primary) {
    const query = u.h('input', { type: 'search', class: 'ow-mono', placeholder: t('输入域名或 IP，如 music.163.com'), 'aria-label': t('命中测试'), value: u.memory.hitQuery || '' });
    const result = u.h('div', { class: 'ow-hit-result', role: 'status' });
    const card = u.h('section', { class: 'ow-card ow-hit', 'aria-label': t('命中测试') },
        u.h('div', { class: 'ow-hit-head' }, u.h('h2', {}, t('命中测试')), u.h('small', {}, t('输入域名或 IP，看它走哪条规则、从哪里出去'))));
    const run = u.button(t('测试'), async () => {
        const value = query.value.trim();
        if (!value) return query.focus();
        u.memory.hitQuery = value;
        hush(line);
        result.replaceChildren(u.h('span', { class: 'ow-loading' }, u.h('span', { class: 'ow-spinner ow-sm' }), t('正在测试…')));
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
                ? chip(t('自定义规则 #{position} · 命中', { position: hitStep.index }), true)
                : chip(t('自定义规则 {n} 条 · 未命中', { n: custom.length })));
        // The rule sets checked before the match, then what matched.
        const sets = steps.slice(0, r.matched).filter((s) => s.set && !s.skipped && s.kind !== 'custom');
        const shownSets = sets.slice(-6);
        if (sets.length > shownSets.length) chips.push(chip(t('其他 {n} 个规则集 · 未命中', { n: sets.length - shownSets.length })));
        for (const s of shownSets) chips.push(chip(t('{name} · 未命中', { name: setLabel(s.set) })));
        if (hitStep && hitStep.kind !== 'custom') {
            const name = hitStep.set ? setLabel(hitStep.set)
                : hitStep.kind === 'final' ? t('兜底')
                : hitStep.kind === 'lan' ? t('局域网地址')
                : hitStep.kind === 'device' ? t('设备规则')
                : hitStep.kind === 'builtin' ? t('路由器规则')
                : hitStep.index ? t('订阅规则 #{position}', { position: hitStep.index }) : t('订阅规则');
            chips.push(chip(t('{name} · 命中', { name }), true));
        }
        const target = r.target || hitStep?.target;
        const nodes = chips.flatMap((c, i) => (i ? [arrow(), c] : [c]));
        result.replaceChildren(
            u.h('div', { class: 'ow-hit-chain' }, ...nodes, arrow(), u.h('strong', {}, routeName(u, target)),
                u.button(t('相关连接'), () => u.go('connections', value), 'ow-link')),
        );
    }
    card.append(u.h('div', { class: 'ow-hit-row' }, u.h('label', { class: 'ow-search ow-search-lg' }, icon('search', 14), query), run, result), line);
    if (!primary?.ready) {
        run.disabled = true;
        result.replaceChildren(u.h('span', { class: 'ow-muted' }, t('添加并更新订阅后可以测试')));
    }
    return card;
}
export async function rules(u) {
    const source = u.status.intent?.source,
        primary = (u.sources || []).find((s) => s.source === source),
        ready = primary?.ready;
    const policy = u.status.intent?.policy || {};
    const own = policy.routing === 'subscription';
    const tab = own ? 'rules' : u.detail === 'groups' ? 'groups' : u.detail === 'rules' ? 'rules' : u.memory.rulesTab || 'rules';
    u.memory.rulesTab = tab;
    const emptyPage = { items: [], positions: [], sets: {}, binary: {}, total: 0, local: false };
    const [customResponse, groups, initial, hits, cat, exits] = await Promise.all([
        u.rpc('custom_rules'),
        ready ? allGroups(u, source) : [],
        // As many rules as one read returns, so more of the rule sets show where they lead.
        ready ? read(u, 'rules', { source, limit: 256 }) : emptyPage,
        u.rpc('rule_hits').catch(() => ({})),
        u.catalog().catch(() => ({ nodes: [], groups: [] })),
        tab === 'groups' ? u.rpc('exits').catch(() => ({})) : null,
    ]);
    const name = u.name,
        labels = new Map([...groups, ...(policy.groups || [])].map((g) => [g.id, g.name]));
    u = { ...u, ruleGroups: groups, catalogue: cat, name: (id) => labels.get(id) || (id.startsWith('region:') ? regionName(id) : id === 'exit:warp' ? t('WARP 出口') : id === 'exit:vpngate' ? t('VPN Gate 出口') : id.startsWith('mesh:') ? (policy.mesh || []).find((m) => 'mesh:' + m.id === id)?.name || id : name(id)) };
    const custom = customResponse.items || [];
    const subscriptionName = primary?.name || t('当前订阅');
    // 订阅自带 routes by the subscription's own groups and rules alone; 我的方案 adds the plan in use.
    const routing = segment(u, t('规则来源'), [['subscription', t('订阅自带')], ['plan', t('我的方案')]], own ? 'subscription' : 'plan', async (v) => {
        await u.savePolicy((p) => ({ ...p, routing: v === 'subscription' ? 'subscription' : undefined }));
        await u.refresh();
    });
    let action;
    if (own) {
        action = u.button(t('以此创建我的方案'), () => fromSubscription(u, subscriptionName));
        action.prepend(icon('copy', 16));
    } else if (tab === 'groups') {
        action = u.button(t('新建策略组'), () => groupDialog(u), 'ow-primary');
        action.prepend(icon('plus', 16));
    } else {
        action = u.button(t('添加规则'), () => editRule(u, custom, -1, source, initial.local), 'ow-primary');
        action.prepend(icon('plus', 16));
    }
    action.dataset.focusKey = own ? 'new-plan' : tab === 'groups' ? 'add-group' : 'add-rule';
    const head = u.h('div', { class: 'ow-page-head' },
        u.h('div', { class: 'ow-page-title' }, u.h('h1', {}, t('规则')),
            u.h('span', { class: 'ow-page-note' }, own ? t('使用「{name}」自带的规则', { name: subscriptionName }) : t('使用我的方案「{plan}」', { plan: planName(policy) }))),
        u.h('div', { class: 'ow-actions' }, routing, action));
    if (own) {
        return u.h('div', { class: 'ow-stack ow-rules-page' }, head,
            u.h('div', { class: 'ow-banner', 'data-tone': 'info' }, u.h('span', { class: 'ow-banner-text' }, t('订阅自带的规则只读，随订阅更新。想改规则、加策略组、用链式出口或组网，先「以此创建我的方案」复制一份。'))),
            hitTest(u, primary),
            subscriptionView(u, groups, initial, source));
    }
    // The plan bar: which plan, its ⋯, and the two tabs; where its nodes come from on the right.
    const plans = [[policy.plan_id || 'daily', planName(policy)], ...(policy.plans || []).map((x) => [x.id, x.name || t('日常')])];
    const pickPlan = select(t('方案'), plans, policy.plan_id || 'daily', async (id) => {
        await u.savePolicy((p) => usePlan(p, id));
        await u.refresh();
    });
    pickPlan.classList.add('ow-plan-pick');
    const tabs = segment(u, t('规则或策略组'), [['rules', t('规则')], ['groups', t('策略组')]], tab, (v) => {
        u.memory.rulesTab = v;
        history.replaceState(history.state, '', '#rules/' + v);
        return u.refresh();
    }, { size: 'sm' });
    const fromNames = [...new Set([source, ...(policy.groups || []).flatMap((g) => (g.members || []).map((m) => m.source))].filter(Boolean))]
        .map((id) => (u.sources || []).find((s) => s.source === id)?.name).filter(Boolean);
    const bar = u.h('div', { class: 'ow-plan-bar' },
        u.h('label', { class: 'ow-plan-label' }, u.h('span', {}, t('方案')), pickPlan), planMenu(u), tabs,
        u.h('span', { class: 'ow-spacer' }),
        fromNames.length ? u.h('small', { class: 'ow-muted' }, t('节点来自{list}', { list: fromNames.map((x) => t('「{name}」', { name: x })).join(t('和')) })) : null);
    // Once after the upgrade: the router's own rules and rule sets became this plan.
    const sets = Object.keys(initial.sets || {}).length;
    const note = policy.upgraded && u.h('div', { class: 'ow-banner', 'data-tone': 'info', role: 'status' },
        u.h('span', { class: 'ow-banner-text' }, u.h('strong', {}, t('原来的规则已经放进我的方案「{plan}」', { plan: planName(policy) })), u.h('br'),
            custom.length ? t('升级时，原来的 {n} 条自定义规则和 {sets} 个规则集变成了这套方案，现在就在用它，什么都没丢。订阅自带的规则只读；要改规则就在这里改。', { n: custom.length, sets })
                : t('升级时，原来的 {sets} 个规则集变成了这套方案，现在就在用它，什么都没丢。订阅自带的规则只读；要改规则就在这里改。', { sets })),
        u.button(t('知道了'), async () => {
            await u.savePolicy((p) => ({ ...p, upgraded: undefined }));
            await u.refresh();
        }, 'ow-sm'));
    // The hit test across the page; then the rule sets and, beside them, the user's own rules.
    return u.h(
        'div',
        { class: 'ow-stack ow-rules-page' },
        head,
        bar,
        note,
        ...(tab === 'groups'
            ? [await groupsTab(u, cat, exits)]
            : [hitTest(u, primary), u.h('div', { class: 'ow-rules' }, ruleSetList(u, source, primary, initial, hits), customList(u, custom, source, initial.local))]),
    );
}
// 订阅自带, read only: the subscription's groups, and its rules with a search.
function subscriptionView(u, groups, initial, source) {
    const shown = groups.filter((g) => !g.hidden);
    const kind = { selector: 'select', urltest: 'url-test', fallback: 'fallback', loadbalance: 'load-balance' };
    const groupList = u.h('section', { class: 'ow-set-group' },
        u.h('div', { class: 'ow-list-head' }, u.h('h2', {}, t('策略组')), tag(tc('groups', '{n} 个', { n: shown.length }))),
        u.h('div', { class: 'ow-list ow-card ow-group-card' }, ...shown.map((g) => u.h('div', { class: 'ow-group-item' },
            u.h('span', { class: 'ow-group-text' }, u.h('strong', {}, g.name), u.h('small', {}, (kind[g.kind] || g.kind) + ' · ' + t('{n} 个成员', { n: g.members.length })))))));
    const items = initial.items || [];
    const total = initial.total || items.length;
    const line = (r) => describeRule(r.match).map((x) => x.type + ',' + x.value).join(' ');
    const search = u.h('input', { type: 'search', placeholder: t('搜索规则'), 'aria-label': t('搜索规则') });
    const body = u.h('tbody');
    const draw = () => {
        const q = search.value.trim().toLowerCase();
        const rows = items.filter((r) => !q || (line(r) + ' ' + routeName(u, r.target)).toLowerCase().includes(q));
        const head = q ? rows : rows.slice(0, 11);
        body.replaceChildren(...head.map((r) => u.h('tr', {}, u.h('td', { class: 'ow-mono' }, line(r)), u.h('td', {}, routeName(u, r.target)))),
            ...(!q && total > head.length ? [u.h('tr', { class: 'ow-more-row' }, u.h('td', { colspan: 2 }, t('… 中间还有 {n} 条', { n: total - head.length })))] : []),
            ...(!q && initial.final ? [u.h('tr', {}, u.h('td', { class: 'ow-mono' }, 'MATCH'), u.h('td', {}, routeName(u, initial.final)))] : []));
    };
    let typing;
    search.addEventListener('input', () => {
        clearTimeout(typing);
        typing = setTimeout(draw, 150);
    });
    draw();
    const ruleList = u.h('section', { class: 'ow-set-group' },
        u.h('div', { class: 'ow-list-head' }, u.h('h2', {}, t('规则')), tag(tc('rules', '{n} 条', { n: total })), u.h('span', { class: 'ow-spacer' }), u.h('label', { class: 'ow-search' }, icon('search', 14), search)),
        u.h('div', { class: 'ow-card ow-table-card' }, u.h('table', { class: 'ow-table ow-own-rules' }, u.h('thead', {}, u.h('tr', {}, u.h('th', {}, t('匹配')), u.h('th', {}, t('去向')))), body)));
    void source;
    return u.h('div', { class: 'ow-rules ow-own' }, groupList, ruleList);
}
// 以此创建我的方案: a new plan over the subscription's rules, used at once.
function fromSubscription(u, subscriptionName) {
    const input = u.h('input', { required: true, maxlength: 64, value: t('{name} 方案', { name: subscriptionName }) });
    const d = u.dialog(t('以此创建我的方案'), form(u, [field(u, t('名称'), input), u.h('p', { class: 'ow-hint' }, t('订阅自带的规则集都在新方案里；之后可以加自己的规则、策略组、链式出口和组网。'))], t('创建并使用'), async () => {
        const id = 'plan-' + ids().slice(0, 12);
        await u.savePolicy((p) => usePlan({ ...p, routing: undefined, plans: [...(p.plans || []), { id, name: input.value.trim() }] }, id));
        d.close();
        await u.refresh();
    }, { cancel: u.button(t('取消'), () => d.close()) }));
    input.select();
}
