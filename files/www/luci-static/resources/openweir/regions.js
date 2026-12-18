import { locale, t } from './i18n.js';

let table = [],
	byCode = new Map(),
	read = new Map(),
	flagHosts = [],
	exits = {};
export let places = [];
export async function loadRegions(rpc) {
	const r = await rpc('regions', { lang: locale });
	table = Array.isArray(r.regions) ? r.regions : [];
	byCode = new Map(table.map((x) => [x.code, x]));
	read = new Map();
	flagHosts = r.flags || [];
	exits = r.nodes && typeof r.nodes === 'object' ? r.nodes : {};
	places = table.filter((x) => x.codes?.length).map(place);
}
export const flagSources = () => flagHosts;
export const exitPlace = (id) => (id && Object.hasOwn(exits, id) && byCode.has(exits[id]?.country) ? exits[id] : null);
const nameKey = () => (locale.startsWith('zh') ? locale : locale.split('-')[0]);
const place = (r) => ({ code: r.code, name: r.names?.[nameKey()] || r.names?.en || r.code, lon: r.lon, lat: r.lat });
export const OTHER = 'ZZ';
export function region(code) {
	const r = byCode.get(code);
	return r ? place(r) : code === OTHER ? { code, name: t('其他') } : null;
}

const letter = (c, digits) => (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || (digits && c >= 48 && c <= 57);
function standsAlone(text, code, strict) {
	if (!code) return false;
	for (let from = 0; ; ) {
		const at = text.indexOf(code, from);
		if (at < 0) return false;
		const end = at + code.length;
		if ((at === 0 || !letter(text.charCodeAt(at - 1), false)) && (end === text.length || !letter(text.charCodeAt(end), strict))) return true;
		from = at + 1;
	}
}
const lower = (s) => [...s].map((c) => (c === '\u0130' ? 'i' : c.toLowerCase())).join('');
const says = (text, word) => {
	const joined = word.replace(/\s+/g, '');
	return /^[A-Za-z ]*$/.test(word) ? standsAlone(text, word, false) || standsAlone(text, joined, false) : text.includes(word) || text.includes(joined);
};
function longest(text, last) {
	let best = '',
		size = 0;
	for (const r of table) {
		if (Boolean(r.last) !== last) continue;
		for (const word of r.words || []) {
			const n = [...word].length;
			if (n > size && says(text, word)) [best, size] = [r.code, n];
		}
	}
	return best;
}
const indicator = (c) => c >= 0x1f1e6 && c <= 0x1f1ff;
function flag(name, last) {
	const chars = [...name].map((c) => c.codePointAt(0));
	for (let i = 0; i + 1 < chars.length; i++) {
		if (indicator(chars[i]) && indicator(chars[i + 1])) {
			const code = String.fromCharCode(chars[i] - 0x1f1e6 + 65, chars[i + 1] - 0x1f1e6 + 65);
			const r = table.find((x) => x.codes?.includes(code)) || byCode.get(code);
			if (r && Boolean(r.last) === last) return r.code;
			i++;
		}
	}
	return '';
}
export function regionOf(name, id) {
	const seen = exitPlace(id);
	if (seen) return region(seen.country);
	const raw = String(name || '');
	if (!read.has(raw)) {
		const text = lower(raw).split(/\s+/).filter(Boolean).join(' ');
		read.set(raw, flag(raw, false) || longest(text, false) || table.find((r) => r.codes?.some((c) => standsAlone(raw, c, Boolean(r.last))))?.code || longest(text, true) || flag(raw, true));
	}
	return region(read.get(raw));
}
