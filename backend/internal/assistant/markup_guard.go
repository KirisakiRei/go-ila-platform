package assistant

import (
	"context"
	"errors"
	"net"
	"regexp"
	"strings"
)

const maxLeakedSampleRunes = 180

var (
	// Blok DSML lengkap maupun tak tertutup (fullwidth ｜ atau ASCII |).
	reDSMLFunctionCallsBlock = regexp.MustCompile(`(?is)<[｜|]\s*DSML\s*[｜|]\s*function_calls\b[^>]*>[\s\S]*?(?:</[｜|]\s*DSML\s*[｜|]\s*function_calls\s*>|$)`)
	reDSMLInvokeBlock        = regexp.MustCompile(`(?is)<[｜|]\s*DSML\s*[｜|]\s*invoke\b[^>]*>[\s\S]*?(?:</[｜|]\s*DSML\s*[｜|]\s*invoke\s*>|$)`)
	reDSMLParameterBlock     = regexp.MustCompile(`(?is)<[｜|]\s*DSML\s*[｜|]\s*parameter\b[^>]*>[\s\S]*?(?:</[｜|]\s*DSML\s*[｜|]\s*parameter\s*>|$)`)
	reDSMLAnyTag             = regexp.MustCompile(`(?i)</?[｜|]\s*DSML\s*[｜|][^>\n]*>?`)

	// Token khusus internal DeepSeek (mis. <｜tool▁calls▁begin｜>...<｜tool▁calls▁end｜>).
	reDeepSeekToolCallsBlock = regexp.MustCompile(`(?is)<[｜|]tool[\x{2581}_]calls[\x{2581}_]begin[｜|]>[\s\S]*?(?:<[｜|]tool[\x{2581}_]calls[\x{2581}_]end[｜|]>|$)`)
	reDeepSeekSpecialToken   = regexp.MustCompile(`(?i)<[｜|](?:tool[\x{2581}_][^\n>]{1,40}|begin[\x{2581}_]of[\x{2581}_]sentence|end[\x{2581}_]of[\x{2581}_]sentence|thought)[｜|]>`)

	// Blok thinking/reasoning model (tertutup maupun tak tertutup).
	reThinkBlock     = regexp.MustCompile(`(?is)<think(?:\s[^>]*)?>[\s\S]*?(?:</think>|$)`)
	reThoughtBlock   = regexp.MustCompile(`(?is)<thought(?:\s[^>]*)?>[\s\S]*?(?:</thought>|$)`)
	reReasoningBlock = regexp.MustCompile(`(?is)<reasoning(?:\s[^>]*)?>[\s\S]*?(?:</reasoning>|$)`)
	reStrayThinkTag  = regexp.MustCompile(`(?i)</(?:think|thought|reasoning)>`)
	reExcessNewlines = regexp.MustCompile(`\n{3,}`)
)

// ContainsLeakedMarkup mendeteksi keberadaan tag internal DSML atau blok thinking/reasoning.
func ContainsLeakedMarkup(raw string) bool {
	if raw == "" || !strings.Contains(raw, "<") {
		return false
	}
	lower := strings.ToLower(raw)
	if strings.Contains(lower, "dsml") && (strings.Contains(raw, "｜") || strings.Contains(raw, "|")) {
		return true
	}
	return reDSMLAnyTag.MatchString(raw) ||
		reDeepSeekToolCallsBlock.MatchString(raw) ||
		reDeepSeekSpecialToken.MatchString(raw) ||
		reThinkBlock.MatchString(raw) ||
		reThoughtBlock.MatchString(raw) ||
		reReasoningBlock.MatchString(raw) ||
		reStrayThinkTag.MatchString(raw)
}

// SanitizeModelText menghapus blok markup internal DeepSeek (DSML, token khusus,
// dan tag thinking/reasoning) dari teks model. Mengembalikan teks bersih, status
// apakah terjadi kebocoran, serta sampel singkat potongan bocor untuk log server.
func SanitizeModelText(raw string) (cleaned string, leaked bool, sample string) {
	if raw == "" || !strings.Contains(raw, "<") {
		return raw, false, ""
	}
	if !ContainsLeakedMarkup(raw) {
		return raw, false, ""
	}

	s := raw
	captureSample := func(re *regexp.Regexp) {
		if sample == "" {
			if m := re.FindString(s); m != "" {
				sample = trimSampleRunes(m, maxLeakedSampleRunes)
			}
		}
		s = re.ReplaceAllString(s, "")
	}

	// Urutan penting: hapus blok terluar lebih dulu agar isi nested ikut bersih.
	captureSample(reDSMLFunctionCallsBlock)
	captureSample(reDSMLInvokeBlock)
	captureSample(reDSMLParameterBlock)
	captureSample(reDeepSeekToolCallsBlock)
	captureSample(reThinkBlock)
	captureSample(reThoughtBlock)
	captureSample(reReasoningBlock)
	captureSample(reDSMLAnyTag)
	captureSample(reDeepSeekSpecialToken)
	captureSample(reStrayThinkTag)

	if s == raw {
		return raw, false, ""
	}
	s = reExcessNewlines.ReplaceAllString(s, "\n\n")
	return strings.TrimSpace(s), true, sample
}

func trimSampleRunes(s string, max int) string {
	s = strings.ReplaceAll(strings.TrimSpace(s), "\r", "")
	s = strings.ReplaceAll(s, "\n", " ")
	r := []rune(s)
	if len(r) <= max {
		return s
	}
	return string(r[:max]) + "..."
}

// IsTimeoutError mengenali error batas waktu dari context, HTTP client, atau upstream.
func IsTimeoutError(err error) bool {
	if err == nil {
		return false
	}
	if errors.Is(err, context.DeadlineExceeded) {
		return true
	}
	var netErr net.Error
	if errors.As(err, &netErr) && netErr.Timeout() {
		return true
	}
	lower := strings.ToLower(err.Error())
	return strings.Contains(lower, "deadline exceeded") ||
		strings.Contains(lower, "i/o timeout") ||
		strings.Contains(lower, "client.timeout") ||
		strings.Contains(lower, "gateway timeout") ||
		strings.Contains(lower, "timed out") ||
		strings.Contains(lower, "status 504")
}

// IsRateLimitError mengenali penolakan rate limit / antrean penuh dari upstream LLM.
func IsRateLimitError(err error) bool {
	if err == nil {
		return false
	}
	var ccErr *commandCodeError
	if errors.As(err, &ccErr) && ccErr.Status == 429 {
		return true
	}
	lower := strings.ToLower(err.Error())
	return strings.Contains(lower, "status 429") ||
		strings.Contains(lower, "rate limit") ||
		strings.Contains(lower, "too many requests") ||
		strings.Contains(lower, "quota exceeded")
}

// IsUpstreamAuthOrBillingError mengenali error kredensial/billing upstream yang
// tidak boleh dibocorkan detailnya ke pengguna akhir.
func IsUpstreamAuthOrBillingError(err error) bool {
	if err == nil {
		return false
	}
	var ccErr *commandCodeError
	if errors.As(err, &ccErr) {
		switch ccErr.Status {
		case 401, 402, 403:
			return true
		}
	}
	lower := strings.ToLower(err.Error())
	return strings.Contains(lower, "bearer ") ||
		strings.Contains(lower, "status 401") ||
		strings.Contains(lower, "status 402") ||
		strings.Contains(lower, "status 403") ||
		strings.Contains(lower, "invalid api key") ||
		strings.Contains(lower, "insufficient balance") ||
		strings.Contains(lower, "insufficient credit")
}

// IsUpstreamTransportError mengenali error gateway/jaringan upstream LLM.
func IsUpstreamTransportError(err error) bool {
	if err == nil {
		return false
	}
	var ccErr *commandCodeError
	if errors.As(err, &ccErr) {
		return true
	}
	lower := strings.ToLower(err.Error())
	return strings.Contains(lower, "upstream llm status") ||
		strings.Contains(lower, "upstream commandcode") ||
		strings.Contains(lower, "commandcode stream error") ||
		strings.Contains(lower, "menghubungi commandcode") ||
		strings.Contains(lower, "membaca stream commandcode") ||
		strings.Contains(lower, "menghubungi 9router") ||
		strings.Contains(lower, "9router error") ||
		strings.Contains(lower, "membaca stream llm")
}

type streamBlockSpec struct {
	prefix    string
	closeTags []string
	// singleTag berarti langsung buang sampai '>' tanpa menunggu tag penutup terpisah.
	singleTag bool
}

// Daftar prefix tag bocor dalam huruf kecil untuk pencocokan streaming.
var leakedStreamSpecs = []streamBlockSpec{
	{prefix: "<｜dsml｜function_calls", closeTags: []string{"</｜dsml｜function_calls>", "</|dsml|function_calls>"}},
	{prefix: "<|dsml|function_calls", closeTags: []string{"</|dsml|function_calls>", "</｜dsml｜function_calls>"}},
	{prefix: "<｜dsml｜invoke", closeTags: []string{"</｜dsml｜invoke>", "</|dsml|invoke>"}},
	{prefix: "<|dsml|invoke", closeTags: []string{"</|dsml|invoke>", "</｜dsml｜invoke>"}},
	{prefix: "<｜dsml｜parameter", closeTags: []string{"</｜dsml｜parameter>", "</|dsml|parameter>"}},
	{prefix: "<|dsml|parameter", closeTags: []string{"</|dsml|parameter>", "</｜dsml｜parameter>"}},
	{prefix: "<｜dsml｜", singleTag: true},
	{prefix: "<|dsml|", singleTag: true},
	{prefix: "</｜dsml｜", singleTag: true},
	{prefix: "</|dsml|", singleTag: true},
	{prefix: "<｜tool▁calls▁begin｜>", closeTags: []string{"<｜tool▁calls▁end｜>"}},
	{prefix: "<|tool_calls_begin|>", closeTags: []string{"<|tool_calls_end|>"}},
	{prefix: "<｜tool▁", singleTag: true},
	{prefix: "<｜begin▁of▁sentence｜>", singleTag: true},
	{prefix: "<｜end▁of▁sentence｜>", singleTag: true},
	{prefix: "<｜thought｜>", singleTag: true},
	{prefix: "<think>", closeTags: []string{"</think>"}},
	{prefix: "<think ", closeTags: []string{"</think>"}},
	{prefix: "<thought>", closeTags: []string{"</thought>"}},
	{prefix: "<thought ", closeTags: []string{"</thought>"}},
	{prefix: "<reasoning>", closeTags: []string{"</reasoning>"}},
	{prefix: "<reasoning ", closeTags: []string{"</reasoning>"}},
	{prefix: "</think>", singleTag: true},
	{prefix: "</thought>", singleTag: true},
	{prefix: "</reasoning>", singleTag: true},
}

// streamMarkupFilter menyaring blok DSML dan thinking secara real-time selama streaming
// sehingga token markup internal tidak pernah lolos ke callback onDelta.
type streamMarkupFilter struct {
	onClean      func(string) error
	pending      string
	inBlock      bool
	singleTag    bool
	closeTags    []string
	blockBuf     string
	leaked       bool
	leakedSample strings.Builder
}

func newStreamMarkupFilter(onClean func(string) error) *streamMarkupFilter {
	return &streamMarkupFilter{onClean: onClean}
}

func (f *streamMarkupFilter) Leaked() bool {
	return f.leaked
}

func (f *streamMarkupFilter) LeakedSample() string {
	return trimSampleRunes(f.leakedSample.String(), maxLeakedSampleRunes)
}

func (f *streamMarkupFilter) recordSample(s string) {
	if f.leakedSample.Len() >= maxLeakedSampleRunes*3 {
		return
	}
	f.leakedSample.WriteString(s)
}

func (f *streamMarkupFilter) emitClean(s string) error {
	if s == "" || f.onClean == nil {
		return nil
	}
	return f.onClean(s)
}

func (f *streamMarkupFilter) Write(delta string) error {
	if delta == "" {
		return nil
	}
	if f.inBlock {
		f.blockBuf += delta
		f.recordSample(delta)
		return f.drainBlock()
	}
	f.pending += delta
	return f.drainNormal()
}

func (f *streamMarkupFilter) Flush() error {
	if f.inBlock {
		// Blok tidak pernah ditutup sampai akhir stream: buang seluruhnya.
		f.blockBuf = ""
		return nil
	}
	if f.pending == "" {
		return nil
	}
	rest := f.pending
	f.pending = ""
	cleaned, leaked, sample := SanitizeModelText(rest)
	if leaked {
		f.leaked = true
		if f.leakedSample.Len() == 0 {
			f.leakedSample.WriteString(sample)
		}
		return f.emitClean(cleaned)
	}
	return f.emitClean(rest)
}

func (f *streamMarkupFilter) drainBlock() error {
	if f.singleTag {
		if idx := strings.IndexByte(f.blockBuf, '>'); idx >= 0 {
			rest := f.blockBuf[idx+1:]
			f.blockBuf = ""
			f.inBlock = false
			f.singleTag = false
			f.closeTags = nil
			f.pending += rest
			return f.drainNormal()
		}
		// Batasi ukuran buffer kalau tag tidak kunjung punya '>'.
		if len(f.blockBuf) > 128 {
			f.blockBuf = f.blockBuf[len(f.blockBuf)-32:]
		}
		return nil
	}

	lower := strings.ToLower(f.blockBuf)
	bestIdx := -1
	bestLen := 0
	for _, ct := range f.closeTags {
		if idx := strings.Index(lower, ct); idx >= 0 && (bestIdx < 0 || idx < bestIdx) {
			bestIdx = idx
			bestLen = len(ct)
		}
	}
	if bestIdx >= 0 {
		rest := f.blockBuf[bestIdx+bestLen:]
		f.blockBuf = ""
		f.inBlock = false
		f.closeTags = nil
		f.pending += rest
		return f.drainNormal()
	}

	// Jaga hanya ekor sepanjang closeTag terpanjang agar memori tetap O(1).
	maxKeep := 32
	for _, ct := range f.closeTags {
		if len(ct)+8 > maxKeep {
			maxKeep = len(ct) + 8
		}
	}
	if len(f.blockBuf) > maxKeep {
		f.blockBuf = f.blockBuf[len(f.blockBuf)-maxKeep:]
	}
	return nil
}

func (f *streamMarkupFilter) drainNormal() error {
	for len(f.pending) > 0 {
		lt := strings.IndexByte(f.pending, '<')
		if lt < 0 {
			out := f.pending
			f.pending = ""
			return f.emitClean(out)
		}
		if lt > 0 {
			if err := f.emitClean(f.pending[:lt]); err != nil {
				return err
			}
			f.pending = f.pending[lt:]
		}

		// Sekarang f.pending dimulai dari '<'.
		lower := strings.ToLower(f.pending)

		// Cek apakah sudah pasti cocok dengan salah satu tag bocor.
		if spec, matched := matchLeakedSpec(lower); matched {
			f.leaked = true
			if spec.singleTag && strings.HasSuffix(spec.prefix, ">") {
				f.recordSample(f.pending[:len(spec.prefix)])
				f.pending = f.pending[len(spec.prefix):]
				continue
			}
			f.inBlock = true
			f.singleTag = spec.singleTag
			f.closeTags = spec.closeTags
			f.blockBuf = f.pending
			f.recordSample(f.pending)
			f.pending = ""
			return f.drainBlock()
		}

		// Jika belum cocok penuh, cek apakah masih mungkin jadi prefix salah satu tag bocor.
		if isPossibleLeakedPrefix(lower) {
			return nil
		}

		// Bukan tag bocor (mis. "< 3650" atau "<@123>"): kirim '<' lalu lanjut scan.
		if err := f.emitClean("<"); err != nil {
			return err
		}
		f.pending = f.pending[1:]
	}
	return nil
}

func matchLeakedSpec(lower string) (streamBlockSpec, bool) {
	// Cek kecocokan spesifik lebih dulu; urutan leakedStreamSpecs sudah dari spesifik ke umum.
	for _, spec := range leakedStreamSpecs {
		if strings.HasPrefix(lower, spec.prefix) {
			// Khusus "<｜dsml｜" / "<|dsml|" pastikan kita tidak memotong terlalu awal
			// bila sebenarnya masih bisa cocok "<｜dsml｜function_calls" / "invoke" / "parameter".
			if (spec.prefix == "<｜dsml｜" || spec.prefix == "<|dsml|") && isPossibleLongerDSMLPrefix(lower, spec.prefix) {
				return streamBlockSpec{}, false
			}
			return spec, true
		}
	}
	return streamBlockSpec{}, false
}

func isPossibleLongerDSMLPrefix(lower, base string) bool {
	rest := strings.TrimPrefix(lower, base)
	for _, kw := range []string{"function_calls", "invoke", "parameter"} {
		if len(rest) < len(kw) && strings.HasPrefix(kw, rest) {
			return true
		}
	}
	return false
}

func isPossibleLeakedPrefix(lower string) bool {
	for _, spec := range leakedStreamSpecs {
		if len(lower) < len(spec.prefix) && strings.HasPrefix(spec.prefix, lower) {
			return true
		}
		if (spec.prefix == "<｜dsml｜" || spec.prefix == "<|dsml|") && strings.HasPrefix(lower, spec.prefix) {
			if isPossibleLongerDSMLPrefix(lower, spec.prefix) {
				return true
			}
		}
	}
	return false
}
