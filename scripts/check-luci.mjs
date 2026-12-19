// Check the LuCI interface as the browser loads it: views (view/) are function bodies LuCI
// evaluates, the rest ES modules whose relative imports must exist; every class a stylesheet
// styles is one a script sets; every choice in the node forms offers a list.
// Usage: node scripts/check-luci.mjs [www root]
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import vm from 'node:vm';

const root = path.resolve(process.argv[2] || 'files/www/luci-static/resources');
const all = [];
(function walk(dir) {
	for (const name of readdirSync(dir)) {
		const file = path.join(dir, name);
		if (statSync(file).isDirectory()) walk(file);
		else all.push(file);
	}
})(root);
const files = all.filter((file) => file.endsWith('.js'));

const failures = [];
const work = mkdtempSync(path.join(tmpdir(), 'luci-check-'));
try {
	for (const file of files) {
		const rel = path.relative(root, file);
		const source = readFileSync(file, 'utf8');
		try {
			if (rel.startsWith('view' + path.sep)) {
				new vm.Script('(function(){' + source + '\n})', { filename: rel });
				continue;
			}
			const copy = path.join(work, rel.replaceAll(path.sep, '__') + '.mjs');
			copyFileSync(file, copy);
			execFileSync(process.execPath, ['--check', copy], { stdio: 'pipe' });
			for (const [, spec] of source.matchAll(/(?:\bfrom\s*|\bimport\s*\(\s*)'(\.\.?\/[^']+)'/g)) {
				if (!existsSync(path.resolve(path.dirname(file), spec)))
					throw new Error(`imports missing ${spec}`);
			}
		} catch (e) {
			failures.push(`${rel}: ${(e.stderr?.toString() || e.message).trim()}`);
		}
	}
} finally {
	rmSync(work, { recursive: true, force: true });
}

// A class is set when a script's string holds it, or when a script builds it at run time from a
// prefix ('ow-map-' + kind, `ow-${size}`) and a string elsewhere holds the rest ('primary').
const strings = [], prefixes = new Set();
for (const file of files) {
	const source = readFileSync(file, 'utf8');
	for (const m of source.matchAll(/'((?:[^'\\\n]|\\.)*)'|"((?:[^"\\\n]|\\.)*)"|`((?:[^`\\]|\\.)*)`/g)) {
		const [, single, double, template] = m;
		strings.push(template === undefined ? single ?? double : template.replace(/\$\{[^}]*\}/g, ' '));
		if (template !== undefined) for (const [, prefix] of template.matchAll(/(ow-[\w-]*?-?)\$\{/g)) prefixes.add(prefix);
		else if (/^\s*\+/.test(source.slice(m.index + m[0].length))) {
			const prefix = /ow-[\w-]*$/.exec(single ?? double)?.[0];
			if (prefix?.endsWith('-')) prefixes.add(prefix);
		}
	}
}
const words = new Set(strings.flatMap((text) => text.split(/[^\w-]+/)));
const whole = new Set(strings);
const set = (name) => words.has(name) || [...prefixes].some((prefix) => name.startsWith(prefix) && whole.has(name.slice(prefix.length)));
const styled = new Map();
for (const file of all.filter((file) => file.endsWith('.css'))) {
	const css = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
	for (const [, name] of css.matchAll(/\.(ow-[\w-]+)/g)) if (!styled.has(name)) styled.set(name, path.relative(root, file));
}
for (const [name, file] of styled) if (!set(name)) failures.push(`${file}: styles .${name}, which no script sets`);

const forms = path.join(root, 'openweir', 'protocols.js');
if (existsSync(forms)) {
	globalThis.document = { documentElement: { lang: 'zh-CN' } };
	const { protocols } = await import(pathToFileURL(forms));
	for (const protocol of protocols) {
		for (const field of protocol.fields) {
			if (field.kind === 'choice' && !(Array.isArray(field.options) && field.options.length))
				failures.push(`openweir/protocols.js: ${protocol.id} ${field.key} offers ${JSON.stringify(field.options)}, not a list`);
		}
	}
}

if (failures.length) {
	console.error(failures.join('\n'));
	process.exit(1);
}
console.log(`${files.length} LuCI scripts parse and their imports exist; ${styled.size} styled classes are set; the node forms' choices are lists`);
