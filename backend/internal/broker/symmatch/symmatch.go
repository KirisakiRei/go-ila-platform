package symmatch

import (
	"strings"
)

// Candidate merepresentasikan satu simbol yang tersedia di broker.
type Candidate struct {
	Raw           string
	Alias         string
	BaseCurrency  string
	QuoteCurrency string
	Tradeable     bool
	Preferred     bool
}

// suffixWords adalah akhiran kata umum yang sering ditempel broker pada nama simbol.
// Diurutkan dari yang terpanjang agar pemotongan berulang berjalan bersih.
var suffixWords = []string{
	"MICRO", "CASH", "CENT", "MINI", "PRIME", "ZERO", "SPOT", "PERP",
	"PRO", "RAW", "ECN", "STD", "VIP", "STP", "SBX", "CFD", "MKT",
	"SB", "FX", "EC", "LS",
}

// singleLetterSuffixes adalah 1 huruf akhiran umum broker (mis. Exness Cent 'c',
// Standard 'm', raw 'r', ECN 'e', micro 's', dll). Sengaja TIDAK memuat 'D', 'T', 'Y'
// agar tidak memotong USD, USDT, atau JPY.
var singleLetterSuffixes = map[byte]bool{
	'C': true, 'M': true, 'S': true, 'I': true, 'E': true, 'F': true,
	'R': true, 'X': true, 'P': true, 'Z': true, 'K': true, 'V': true,
	'Q': true, 'W': true, 'L': true, 'N': true, 'O': true,
}

var knownQuotes = []string{
	"USDT", "USDC", "USD", "EUR", "GBP", "JPY", "CHF", "CAD", "AUD", "NZD", "BTC", "ETH",
}

// aliasFamilies memetakan semua variasi nama instrumen ke simbol kanonik tunggal.
var aliasFamilies = map[string]string{
	// Nasdaq 100
	"USTEC":     "USTEC",
	"NAS100":    "USTEC",
	"US100":     "USTEC",
	"NDX":       "USTEC",
	"NDX100":    "USTEC",
	"NASDAQ":    "USTEC",
	"NASDAQ100": "USTEC",
	"USTECH":    "USTEC",
	"USTECH100": "USTEC",
	"USATEC":    "USTEC",
	"USATECH":   "USTEC",
	"UT100":     "USTEC",
	"NQ100":     "USTEC",
	"TECH100":   "USTEC",
	"NAS":       "USTEC",
	"USNDAQ100": "USTEC",
	"NAS100USD": "USTEC",
	"USTECUSD":  "USTEC",
	"US100USD":  "USTEC",

	// Gold & Silver
	"XAUUSD": "XAUUSD",
	"GOLD":   "XAUUSD",
	"XAU":    "XAUUSD",
	"XAGUSD": "XAGUSD",
	"SILVER": "XAGUSD",
	"XAG":    "XAGUSD",

	// Dow Jones 30
	"US30":     "US30",
	"DJ30":     "US30",
	"DJI30":    "US30",
	"WS30":     "US30",
	"WALLST30": "US30",
	"USA30":    "US30",
	"DOW30":    "US30",
	"US30USD":  "US30",
	"DJIA":     "US30",

	// S&P 500
	"US500":    "US500",
	"SPX500":   "US500",
	"SP500":    "US500",
	"SPX":      "US500",
	"USA500":   "US500",
	"US500USD": "US500",

	// Germany 40 / DAX
	"GER40":     "GER40",
	"DE40":      "GER40",
	"DAX40":     "GER40",
	"DAX":       "GER40",
	"GER30":     "GER40",
	"DE30":      "GER40",
	"GERMANY40": "GER40",
	"GER40EUR":  "GER40",
	"DE40EUR":   "GER40",

	// Oil
	"USOIL":    "USOIL",
	"WTI":      "USOIL",
	"XTIUSD":   "USOIL",
	"WTIUSD":   "USOIL",
	"USOUSD":   "USOIL",
	"CRUDE":    "USOIL",
	"CRUDEOIL": "USOIL",
	"CL":       "USOIL",
	"UKOIL":    "UKOIL",
	"BRENT":    "UKOIL",
	"XBRUSD":   "UKOIL",
	"UKOUSD":   "UKOIL",
}

// StripCore membuang prefix/suffix broker tanpa mengubah keluarga alias
// (mis. "BTCUSDTc" -> "BTCUSDT", "XAUUSD.pro" -> "XAUUSD", "US100Cash" -> "US100").
func StripCore(raw string) string {
	s := strings.ToUpper(strings.TrimSpace(raw))
	if s == "" {
		return ""
	}
	// Slash pada pair (mis. "EUR/USD", "BTC/USDT") bukan suffix broker.
	s = strings.ReplaceAll(s, "/", "")
	s = strings.TrimLeft(s, "#._$")

	// Buang suffix setelah pemisah umum (".r", ".cash", "+ec", "#pro", "-m", "_raw", " cash").
	if idx := strings.IndexAny(s, ".+#-_ "); idx > 0 {
		s = s[:idx]
	}

	// Buang kata suffix broker berulang selama inti di depannya masih valid.
	for changed := true; changed; {
		changed = false
		for _, w := range suffixWords {
			if len(s) > len(w)+2 && strings.HasSuffix(s, w) {
				prefix := s[:len(s)-len(w)]
				if isRecognizedCore(prefix) {
					s = prefix
					changed = true
					break
				}
			}
		}
	}

	// Buang 1 huruf suffix broker (mis. XAUUSDc, BTCUSDTc, USTECc, EURUSDm)
	// hanya jika inti di depannya dikenali agar tidak memotong ticker asli.
	if len(s) >= 4 && singleLetterSuffixes[s[len(s)-1]] {
		prefix := s[:len(s)-1]
		if isRecognizedCore(prefix) {
			s = prefix
		}
	}

	return s
}

// Canonical menormalisasi simbol ke keluarga instrumen kanonik ILA
// (mis. "NAS100.cash" -> "USTEC", "GOLDmicro" -> "XAUUSD", "BTCUSDTc" -> "BTCUSDT").
func Canonical(raw string) string {
	core := StripCore(raw)
	if core == "" {
		return ""
	}
	if fam, ok := aliasFamilies[core]; ok {
		return fam
	}
	return core
}

// Resolve mencari kandidat simbol broker terbaik untuk target simbol ILA.
// Kandidat non-tradeable selalu dilewati.
func Resolve(target string, candidates []Candidate) (Candidate, bool) {
	targetRaw := strings.ToUpper(strings.TrimSpace(target))
	targetCore := StripCore(targetRaw)
	targetCanon := Canonical(targetRaw)
	if targetCanon == "" {
		return Candidate{}, false
	}
	targetCross := cryptoCrossFallback(targetCore)

	var best Candidate
	bestScore := -1

	for _, cand := range candidates {
		if !cand.Tradeable {
			continue
		}
		candRaw := strings.ToUpper(strings.TrimSpace(cand.Raw))
		if candRaw == "" {
			continue
		}

		score := scoreCandidate(targetRaw, targetCore, targetCanon, targetCross, cand, candRaw)
		if score <= 0 {
			continue
		}

		// Penalti untuk kontrak ber-tanggal expiry (mis. US30_H26) agar spot/CFD menang.
		if looksLikeExpiryContract(candRaw) {
			score -= 15
			if score <= 0 {
				continue
			}
		}

		if isBetterMatch(score, cand, candRaw, bestScore, best) {
			best = cand
			bestScore = score
		}
	}

	return best, bestScore > 0
}

func scoreCandidate(targetRaw, targetCore, targetCanon, targetCross string, cand Candidate, candRaw string) int {
	// 1. Exact match nama asli broker (tertinggi).
	if candRaw == targetRaw {
		return 100
	}

	names := []string{candRaw}
	if alias := strings.ToUpper(strings.TrimSpace(cand.Alias)); alias != "" && alias != candRaw {
		names = append(names, alias)
	}

	best := 0
	for i, name := range names {
		penalty := 0
		if i > 0 {
			penalty = 2 // raw symbol sedikit lebih diprioritaskan daripada alias
		}
		core := StripCore(name)
		canon := Canonical(name)

		// 2. Core match persis (menjaga BTCUSDT -> BTCUSDTc di atas BTCUSDc).
		if core != "" && core == targetCore {
			if s := 90 - penalty; s > best {
				best = s
			}
			continue
		}

		// 3. Keluarga alias cocok (mis. USTEC <-> NAS100 <-> US100Cash, XAUUSD <-> GOLDmicro).
		if canon != "" && canon == targetCanon {
			if s := 80 - penalty; s > best {
				best = s
			}
			continue
		}

		// 5. Fallback silang crypto USDT <-> USD bila broker tidak menyediakan versi persisnya.
		if targetCross != "" && core == targetCross {
			if s := 60 - penalty; s > best {
				best = s
			}
		}
	}

	// 4. Fallback metadata broker BaseCurrency + QuoteCurrency (mis. XAU + USD -> XAUUSD).
	if best < 70 {
		base := NormalizeCurrency(cand.BaseCurrency)
		quote := NormalizeCurrency(cand.QuoteCurrency)
		if base != "" && quote != "" {
			pair := base + quote
			if pair == targetCore || Canonical(pair) == targetCanon {
				best = 70
			} else if targetCross != "" && pair == targetCross {
				if best < 55 {
					best = 55
				}
			}
		}
	}

	return best
}

func isBetterMatch(score int, cand Candidate, candRaw string, bestScore int, best Candidate) bool {
	if score != bestScore {
		return score > bestScore
	}
	if cand.Preferred != best.Preferred {
		return cand.Preferred
	}
	bestRaw := strings.ToUpper(strings.TrimSpace(best.Raw))
	if len(candRaw) != len(bestRaw) {
		return len(candRaw) < len(bestRaw)
	}
	return candRaw < bestRaw
}

func isRecognizedCore(s string) bool {
	if s == "" {
		return false
	}
	if _, ok := aliasFamilies[s]; ok {
		return true
	}
	// Pair Forex/Metal/Crypto standar (mis. EURUSD, XAUUSD, BTCUSD, BTCUSDT, AAVEUSDT).
	for _, q := range knownQuotes {
		if strings.HasSuffix(s, q) {
			baseLen := len(s) - len(q)
			if q == "USDT" || q == "USDC" {
				if baseLen >= 2 && baseLen <= 6 && isAlnumUpper(s[:baseLen]) {
					return true
				}
			} else if baseLen == 3 && isLettersUpper(s[:baseLen]) {
				return true
			}
		}
	}
	return false
}

func isLettersUpper(s string) bool {
	if s == "" {
		return false
	}
	for i := 0; i < len(s); i++ {
		if s[i] < 'A' || s[i] > 'Z' {
			return false
		}
	}
	return true
}

func isAlnumUpper(s string) bool {
	if s == "" {
		return false
	}
	for i := 0; i < len(s); i++ {
		c := s[i]
		if !((c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9')) {
			return false
		}
	}
	return true
}

func cryptoCrossFallback(core string) string {
	if len(core) > 4 && strings.HasSuffix(core, "USDT") {
		base := core[:len(core)-4]
		if len(base) >= 2 && len(base) <= 6 {
			return base + "USD"
		}
	}
	if len(core) > 3 && strings.HasSuffix(core, "USD") {
		base := core[:len(core)-3]
		if base == "BTC" || base == "ETH" || base == "SOL" || base == "BNB" || base == "XRP" || base == "ADA" || base == "DOGE" || base == "LTC" || base == "AVAX" || base == "LINK" || base == "DOT" {
			return base + "USDT"
		}
	}
	return ""
}

func looksLikeExpiryContract(raw string) bool {
	// Deteksi akhiran bulan+tahun futures seperti _H26, -M25, .Z26.
	idx := strings.LastIndexAny(raw, "_-.")
	if idx < 0 || idx+4 != len(raw) {
		return false
	}
	code := raw[idx+1:]
	month := code[0]
	const futuresMonths = "FGHJKMNQUVXZ"
	return strings.IndexByte(futuresMonths, month) >= 0 &&
		code[1] >= '0' && code[1] <= '9' &&
		code[2] >= '0' && code[2] <= '9'
}

// NormalizeCurrency menormalisasi kode mata uang akun broker (mis. "usc" -> "USC", "USX" -> "USC").
func NormalizeCurrency(raw string) string {
	s := strings.ToUpper(strings.TrimSpace(raw))
	switch s {
	case "USX", "CENT", "CENTS", "USD_CENT", "USDCENT":
		return "USC"
	case "EUX", "EURC", "EUR_CENT", "EURCENT":
		return "EUC"
	default:
		return s
	}
}

// QuoteToAccountRate mengembalikan faktor pengali dari 1 unit quoteCur ke 1 unit accountCur.
// Contoh:
//   - quoteCur="USD", accountCur="USC" -> 100.0 (1 USD = 100 USC)
//   - quoteCur="USD", accountCur="USD" -> 1.0
//   - quoteCur="JPY", accountCur="USD" -> 1 / rate("USDJPY")
//   - quoteCur="USD", accountCur="IDR" -> rate("USDIDR")
//
// Bila kurs tidak tersedia, mengembalikan (0, false) agar pemanggil bisa memakai fallback aman.
func QuoteToAccountRate(quoteCur, accountCur string, rateLookup func(pair string) float64) (float64, bool) {
	q := NormalizeCurrency(quoteCur)
	a := NormalizeCurrency(accountCur)
	if q == "" {
		return 1.0, true
	}
	if a == "" {
		a = "USD"
	}
	if q == a {
		return 1.0, true
	}

	// Konversi cent <-> unit induk (USC <-> USD, EUC <-> EUR).
	qScale := 1.0
	if q == "USC" {
		q = "USD"
		qScale = 0.01
	} else if q == "EUC" {
		q = "EUR"
		qScale = 0.01
	} else if q == "USDT" || q == "USDC" {
		q = "USD"
	}

	aScale := 1.0
	if a == "USC" {
		a = "USD"
		aScale = 100.0
	} else if a == "EUC" {
		a = "EUR"
		aScale = 100.0
	} else if a == "USDT" || a == "USDC" {
		a = "USD"
	}

	if q == a {
		return qScale * aScale, true
	}
	if rateLookup == nil {
		return 0, false
	}

	// 1. Coba kurs langsung q+a atau kebalikannya a+q.
	if r := rateLookup(q + a); r > 0 {
		return r * qScale * aScale, true
	}
	if r := rateLookup(a + q); r > 0 {
		return (1.0 / r) * qScale * aScale, true
	}

	// 2. Jembatan via USD (mis. JPY -> USD -> IDR atau JPY -> USD -> EUR).
	if q != "USD" && a != "USD" {
		qToUSD, ok1 := directRate(q, "USD", rateLookup)
		usdToA, ok2 := directRate("USD", a, rateLookup)
		if ok1 && ok2 {
			return qToUSD * usdToA * qScale * aScale, true
		}
	}

	return 0, false
}

func directRate(from, to string, rateLookup func(pair string) float64) (float64, bool) {
	if from == to {
		return 1.0, true
	}
	if r := rateLookup(from + to); r > 0 {
		return r, true
	}
	if r := rateLookup(to + from); r > 0 {
		return 1.0 / r, true
	}
	return 0, false
}
