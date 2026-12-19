// Check the LuCI interface as the browser loads it: views (view/) are function bodies LuCI
// evaluates, the rest ES modules whose relative imports must exist; every choice in the node forms
// offers a list.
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
console.log(`${files.length} LuCI scripts parse and their imports exist; the node forms' choices are lists`);
