// The plugin reads in LuCI's language, one of ten: the Chinese of its source text (zh-CN), or a
// table in locales/ keyed by that Chinese. {name} marks a value filled in; a [one, other] pair
// agrees with {n}; tc() keys a text that reads differently by context.
export const locale = (() => {
	const [language, ...rest] = String(document.documentElement.lang || '').toLowerCase().split(/[-_]/);
	if (language === 'zh') return !rest.includes('hans') && rest.some((part) => ['hant', 'tw', 'hk', 'mo'].includes(part)) ? 'zh-TW' : 'zh-CN';
	return { pt: 'pt-BR', ja: 'ja-JP', ko: 'ko-KR', de: 'de-DE', fr: 'fr-FR', es: 'es-ES', it: 'it-IT' }[language] || 'en-US';
})();
const table = locale === 'zh-CN' ? null : (await import('./locales/' + locale + '.js')).default;
const plural = new Intl.PluralRules(locale);
const read = (key, text, values) => {
	const found = table?.[key] ?? text;
	return Array.isArray(found) ? found[plural.select(Number(values.n)) === 'one' ? 0 : 1] : found;
};
const fill = (text, values) => text.replace(/\{(\w+)\}/g, (hole, name) => (name in values ? String(values[name]) : hole));
export const t = (text, values = {}) => fill(read(text, text, values), values);
export const tc = (context, text, values = {}) => fill(read(context + '|' + text, text, values), values);
// A text with nodes among its values, as the parts to put in an element.
export function tn(text, values) {
	const source = read(text, text, values);
	return source.split(/(\{\w+\})/).filter(Boolean).map((part) => {
		const name = /^\{(\w+)\}$/.exec(part)?.[1];
		return name && name in values ? values[name] : part;
	});
}
