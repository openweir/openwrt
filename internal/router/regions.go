package router

import (
	"regexp"
	"strings"
)

// regionTable is regions.js's table of place names, in its order: a name inside another comes first,
// and the mainland last. TestRegionsMatchThePages keeps the two the same.
var regionTable = []struct{ code, words string }{
	{"HK", `香港|深港|沪港|广港|Hong ?Kong`},
	{"MO", `澳门|澳門|Maca[ou]`},
	{"TW", `台湾|台灣|台北|新北|彰化|高雄|Taiwan|Taipei`},
	{"JP", `日本|东京|東京|大阪|埼玉|名古屋|Japan|Tokyo|Osaka`},
	{"KR", `韩国|韓國|首尔|首爾|春川|Korea|Seoul`},
	{"SG", `新加坡|狮城|獅城|Singapore`},
	{"ID", `印度尼西亚|印尼|雅加达|Indonesia|Jakarta`},
	{"IN", `印度|孟买|Mumbai|India`},
	{"MY", `马来西亚|吉隆坡|Malaysia|Kuala Lumpur`},
	{"TH", `泰国|曼谷|Thailand|Bangkok`},
	{"VN", `越南|胡志明|河内|Vietnam|Viet Nam`},
	{"PH", `菲律宾|马尼拉|Philippines|Manila`},
	{"KH", `柬埔寨|金边|Cambodia`},
	{"MN", `蒙古|Mongolia`},
	{"KZ", `哈萨克|Kazakhstan`},
	{"PK", `巴基斯坦|Pakistan`},
	{"BD", `孟加拉|Bangladesh`},
	{"AE", `阿联酋|迪拜|Dubai|United Arab Emirates|UAE`},
	{"SA", `沙特|Saudi`},
	{"IL", `以色列|Israel`},
	{"TR", `土耳其|伊斯坦布尔|Turkey|Türkiye|Istanbul`},
	{"RU", `俄罗斯|俄羅斯|莫斯科|伯力|Russia|Moscow`},
	{"UA", `乌克兰|Ukraine`},
	{"GB", `英国|英國|伦敦|倫敦|United Kingdom|Britain|London`},
	{"DE", `德国|德國|法兰克福|柏林|Germany|Frankfurt|Berlin`},
	{"FR", `法国|法國|巴黎|France|Paris`},
	{"NL", `荷兰|荷蘭|阿姆斯特丹|Netherlands|Amsterdam`},
	{"IT", `意大利|米兰|Italy|Milan`},
	{"ES", `西班牙|马德里|Spain|Madrid`},
	{"CH", `瑞士|苏黎世|Switzerland|Zurich`},
	{"SE", `瑞典|斯德哥尔摩|Sweden|Stockholm`},
	{"FI", `芬兰|赫尔辛基|Finland|Helsinki`},
	{"PL", `波兰|华沙|Poland|Warsaw`},
	{"IE", `爱尔兰|都柏林|Ireland|Dublin`},
	{"US", `美国|美國|洛杉矶|洛杉磯|圣何塞|硅谷|旧金山|西雅图|纽约|芝加哥|达拉斯|凤凰城|波特兰|弗里蒙特|United States|America|Los Angeles|San Jose|Silicon Valley|San Francisco|Seattle|New York|Chicago|Dallas`},
	{"CA", `加拿大|多伦多|温哥华|蒙特利尔|Canada|Toronto|Vancouver|Montreal`},
	{"MX", `墨西哥|Mexico`},
	{"BR", `巴西|圣保罗|Brazil|S[aã]o Paulo`},
	{"AR", `阿根廷|Argentina`},
	{"CL", `智利|Chile`},
	{"AU", `澳大利亚|澳洲|悉尼|墨尔本|Australia|Sydney|Melbourne`},
	{"NZ", `新西兰|奥克兰|New Zealand|Auckland`},
	{"ZA", `南非|约翰内斯堡|South Africa|Johannesburg`},
	{"EG", `埃及|开罗|Egypt|Cairo`},
	{"NG", `尼日利亚|Nigeria`},
	{"CN", `中国|大陆|回国|China`},
}

var (
	regionNames = func() []*regexp.Regexp {
		out := make([]*regexp.Regexp, len(regionTable))
		for i, r := range regionTable {
			out[i] = regexp.MustCompile("(?i)" + r.words)
		}
		return out
	}()
	regionCodes = func() *regexp.Regexp {
		codes := []string{"UK", "USA"}
		for _, r := range regionTable {
			codes = append(codes, r.code)
		}
		return regexp.MustCompile("(?:^|[^A-Za-z0-9])(" + strings.Join(codes, "|") + ")(?:[^A-Za-z]|$)")
	}()
)

// regionOf is where a node is from its name, as regions.js reads it: a place name, a flag, or a code
// like HK; empty when the name says none.
func regionOf(name string) string {
	for i := range len(regionTable) - 1 {
		if regionNames[i].MatchString(name) {
			return regionTable[i].code
		}
	}
	runes := []rune(name)
	for i := 0; i+1 < len(runes); i++ {
		if isFlagLetter(runes[i]) && isFlagLetter(runes[i+1]) {
			return string([]rune{runes[i] - 0x1F1E6 + 'A', runes[i+1] - 0x1F1E6 + 'A'})
		}
	}
	if m := regionCodes.FindStringSubmatch(name); m != nil {
		switch m[1] {
		case "UK":
			return "GB"
		case "USA":
			return "US"
		}
		return m[1]
	}
	if regionNames[len(regionNames)-1].MatchString(name) {
		return "CN"
	}
	return ""
}

func isFlagLetter(r rune) bool { return r >= 0x1F1E6 && r <= 0x1F1FF }
