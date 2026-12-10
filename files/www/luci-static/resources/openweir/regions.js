// [code, name, longitude, latitude of the usual exit city, place names]. Read in order: a name inside
// another (印度尼西亚 in 印度, 中国香港 in 中国) comes first, and the mainland last.
const table = [
	['HK', '香港', 114.17, 22.32, '香港|深港|沪港|广港|Hong ?Kong'],
	['MO', '澳门', 113.54, 22.19, '澳门|澳門|Maca[ou]'],
	['TW', '台湾', 121.56, 25.03, '台湾|台灣|台北|新北|彰化|高雄|Taiwan|Taipei'],
	['JP', '日本', 139.69, 35.69, '日本|东京|東京|大阪|埼玉|名古屋|Japan|Tokyo|Osaka'],
	['KR', '韩国', 126.98, 37.57, '韩国|韓國|首尔|首爾|春川|Korea|Seoul'],
	['SG', '新加坡', 103.82, 1.35, '新加坡|狮城|獅城|Singapore'],
	['ID', '印度尼西亚', 106.85, -6.21, '印度尼西亚|印尼|雅加达|Indonesia|Jakarta'],
	['IN', '印度', 72.88, 19.08, '印度|孟买|Mumbai|India'],
	['MY', '马来西亚', 101.69, 3.14, '马来西亚|吉隆坡|Malaysia|Kuala Lumpur'],
	['TH', '泰国', 100.5, 13.76, '泰国|曼谷|Thailand|Bangkok'],
	['VN', '越南', 106.63, 10.82, '越南|胡志明|河内|Vietnam|Viet Nam'],
	['PH', '菲律宾', 120.98, 14.6, '菲律宾|马尼拉|Philippines|Manila'],
	['KH', '柬埔寨', 104.92, 11.56, '柬埔寨|金边|Cambodia'],
	['MN', '蒙古', 106.92, 47.92, '蒙古|Mongolia'],
	['KZ', '哈萨克斯坦', 76.95, 43.24, '哈萨克|Kazakhstan'],
	['PK', '巴基斯坦', 67.01, 24.86, '巴基斯坦|Pakistan'],
	['BD', '孟加拉', 90.41, 23.81, '孟加拉|Bangladesh'],
	['AE', '阿联酋', 55.27, 25.2, '阿联酋|迪拜|Dubai|United Arab Emirates|UAE'],
	['SA', '沙特', 46.68, 24.71, '沙特|Saudi'],
	['IL', '以色列', 34.78, 32.08, '以色列|Israel'],
	['TR', '土耳其', 28.98, 41.01, '土耳其|伊斯坦布尔|Turkey|Türkiye|Istanbul'],
	['RU', '俄罗斯', 37.62, 55.76, '俄罗斯|俄羅斯|莫斯科|伯力|Russia|Moscow'],
	['UA', '乌克兰', 30.52, 50.45, '乌克兰|Ukraine'],
	['GB', '英国', -0.13, 51.51, '英国|英國|伦敦|倫敦|United Kingdom|Britain|London'],
	['DE', '德国', 8.68, 50.11, '德国|德國|法兰克福|柏林|Germany|Frankfurt|Berlin'],
	['FR', '法国', 2.35, 48.86, '法国|法國|巴黎|France|Paris'],
	['NL', '荷兰', 4.9, 52.37, '荷兰|荷蘭|阿姆斯特丹|Netherlands|Amsterdam'],
	['IT', '意大利', 9.19, 45.46, '意大利|米兰|Italy|Milan'],
	['ES', '西班牙', -3.7, 40.42, '西班牙|马德里|Spain|Madrid'],
	['CH', '瑞士', 8.54, 47.37, '瑞士|苏黎世|Switzerland|Zurich'],
	['SE', '瑞典', 18.07, 59.33, '瑞典|斯德哥尔摩|Sweden|Stockholm'],
	['FI', '芬兰', 24.94, 60.17, '芬兰|赫尔辛基|Finland|Helsinki'],
	['PL', '波兰', 21.01, 52.23, '波兰|华沙|Poland|Warsaw'],
	['IE', '爱尔兰', -6.26, 53.35, '爱尔兰|都柏林|Ireland|Dublin'],
	['US', '美国', -118.24, 34.05, '美国|美國|洛杉矶|洛杉磯|圣何塞|硅谷|旧金山|西雅图|纽约|芝加哥|达拉斯|凤凰城|波特兰|弗里蒙特|United States|America|Los Angeles|San Jose|Silicon Valley|San Francisco|Seattle|New York|Chicago|Dallas'],
	['CA', '加拿大', -79.38, 43.65, '加拿大|多伦多|温哥华|蒙特利尔|Canada|Toronto|Vancouver|Montreal'],
	['MX', '墨西哥', -99.13, 19.43, '墨西哥|Mexico'],
	['BR', '巴西', -46.63, -23.55, '巴西|圣保罗|Brazil|S[aã]o Paulo'],
	['AR', '阿根廷', -58.38, -34.6, '阿根廷|Argentina'],
	['CL', '智利', -70.67, -33.45, '智利|Chile'],
	['AU', '澳大利亚', 151.21, -33.87, '澳大利亚|澳洲|悉尼|墨尔本|Australia|Sydney|Melbourne'],
	['NZ', '新西兰', 174.76, -36.85, '新西兰|奥克兰|New Zealand|Auckland'],
	['ZA', '南非', 28.05, -26.2, '南非|约翰内斯堡|South Africa|Johannesburg'],
	['EG', '埃及', 31.24, 30.04, '埃及|开罗|Egypt|Cairo'],
	['NG', '尼日利亚', 3.38, 6.52, '尼日利亚|Nigeria'],
	['CN', '中国', 116.4, 39.9, '中国|大陆|回国|China'],
];
const known = new Map(table.map(([code, name, lon, lat]) => [code, { code, name, lon, lat }]));
// The places the table knows, for the map's spots.
export const places = [...known.values()];
const named = table.map(([code, , , , words]) => [code, new RegExp(words, 'i')]);
const coded = new RegExp('(?:^|[^A-Za-z0-9])(' + [...known.keys(), 'UK', 'USA'].join('|') + ')(?:[^A-Za-z]|$)');
const flag = /([\u{1F1E6}-\u{1F1FF}])([\u{1F1E6}-\u{1F1FF}])/u;
const letter = (c) => String.fromCharCode(c.codePointAt(0) - 0x1f1e6 + 65);
let names;
// The region a code names: from the table, else the browser's own name for it.
export function region(code) {
	if (!/^[A-Z]{2}$/.test(code || '')) return null;
	if (known.has(code)) return known.get(code);
	try {
		names ||= new Intl.DisplayNames(['zh-CN'], { type: 'region' });
		const name = names.of(code);
		return name && name !== code ? { code, name } : null;
	} catch (_) {
		return null;
	}
}
// Where a node is, from its name: a place name, a flag, or a code like HK; null when it says none.
export function regionOf(name) {
	const text = String(name || '');
	for (const [code, re] of named.slice(0, -1)) if (re.test(text)) return known.get(code);
	const f = text.match(flag);
	if (f) return region(letter(f[1]) + letter(f[2]));
	const c = text.match(coded)?.[1];
	if (c) return known.get(c === 'UK' ? 'GB' : c === 'USA' ? 'US' : c);
	return named.at(-1)[1].test(text) ? known.get('CN') : null;
}
