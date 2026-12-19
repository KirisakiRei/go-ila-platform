package assistant

import (
	"context"
	"errors"
	"fmt"
	"net"
	"regexp"
	"strings"
)

const (
	maxLeakedSampleRunes      = 180
	maxFlattenedToolTextRunes = 6000
)

var (
	// Blok DSML lengkap maupun tak tertutup/malformed (fullwidth ｜/＜ atau ASCII |/<,
	// termasuk spasi opsional seperti "<｜DSML｜ calls>" atau "<｜DSML｜ invoke<｜DSML｜ invoke ...>").
	reDSMLCallsBlock     = regexp.MustCompile(`(?is)[<＜]\s*[｜|]\s*DSML\s*[｜|]\s*(?:function_)?calls?\b[\s\S]*?(?:[<＜]/\s*[｜|]\s*DSML\s*[｜|]\s*(?:function_)?calls?\s*[>＞]|$)`)
	reDSMLInvokeBlock    = regexp.MustCompile(`(?is)[<＜]\s*[｜|]\s*DSML\s*[｜|]\s*invoke\b[\s\S]*?(?:[<＜]/\s*[｜|]\s*DSML\s*[｜|]\s*invoke\s*[>＞]|$)`)
	reDSMLParameterBlock = regexp.MustCompile(`(?is)[<＜]\s*[｜|]\s*DSML\s*[｜|]\s*parameter\b[\s\S]*?(?:[<＜]/\s*[｜|]\s*DSML\s*[｜|]\s*parameter\s*[>＞]|$)`)
	reDSMLAnyTag         = regexp.MustCompile(`(?i)[<＜]/?\s*[｜|]\s*DSML\s*[｜|][^>＞\n]*[>＞]?`)
	reDSMLBareMarker     = regexp.MustCompile(`(?i)[｜|]\s*DSML\s*[｜|][^\n]*`)

	// Token khusus internal DeepSeek (mis. <｜tool▁calls▁begin｜>...<｜tool▁calls▁end｜>).
	reDeepSeekToolCallsBlock = regexp.MustCompile(`(?is)[<＜][｜|]tool[\x{2581}_]calls[\x{2581}_]begin[｜|][>＞][\s\S]*?(?:[<＜][｜|]tool[\x{2581}_]calls[\x{2581}_]end[｜|][>＞]|$)`)
	reDeepSeekSpecialToken   = regexp.MustCompile(`(?i)[<＜][｜|](?:tool[\x{2581}_][^\n>＞]{1,40}|begin[\x{2581}_]of[\x{2581}_]sentence|end[\x{2581}_]of[\x{2581}_]sentence|thought)[｜|][>＞]`)

	// Blok thinking/reasoning model (tertutup maupun tak tertutup).
	reThinkBlock     = regexp.MustCompile(`(?is)<think(?:\s[^>]*)?>[\s\S]*?(?:</think>|$)`)
	reThoughtBlock   = regexp.MustCompile(`(?is)<thought(?:\s[^>]*)?>[\s\S]*?(?:</thought>|$)`)
	reReasoningBlock = regexp.MustCompile(`(?is)<reasoning(?:\s[^>]*)?>[\s\S]*?(?:</reasoning>|$)`)
	reStrayThinkTag  = regexp.MustCompile(`(?i)</(?:think|thought|reasoning)>`)
	reExcessNewlines = regexp.MustCompile(`\n{3,}`)
)

// ContainsDSMLMarkup mendeteksi kebocoran protokol tool-calling internal DeepSeek
// (DSML dalam segala variasi maupun token khusus tool DeepSeek).
// Sengaja dipisahkan dari blok <think> agar pemanggil dapat melakukan hard-reject
// khusus kebocoran DSML tanpa salah menolak jawaban normal yang memiliki <think>.
func ContainsDSMLMarkup(raw string) bool {
	if raw == "" {
		return false
	}
	if !strings.ContainsAny(raw, "<＜｜|") {
		return false
	}
	return reDSMLCallsBlock.MatchString(raw) ||
		reDSMLInvokeBlock.MatchString(raw) ||
		reDSMLParameterBlock.MatchString(raw) ||
		reDSMLAnyTag.MatchString(raw) ||
		reDSMLBareMarker.MatchString(raw) ||
		reDeepSeekToolCallsBlock.MatchString(raw) ||
		reDeepSeekSpecialToken.MatchString(raw)
}

// ContainsLeakedMarkup mendeteksi keberadaan tag internal DSML atau blok thinking/reasoning.
func ContainsLeakedMarkup(raw string) bool {
	if raw == "" {
		return false
	}
	if ContainsDSMLMarkup(raw) {
		return true
	}
	if !strings.Contains(raw, "<") {
		return false
	}
	return reThinkBlock.MatchString(raw) ||
		reThoughtBlock.MatchString(raw) ||
		reReasoningBlock.MatchString(raw) ||
		reStrayThinkTag.MatchString(raw)
}

// SanitizeModelText menghapus blok markup internal DeepSeek (DSML, token khusus,
// dan tag thinking/reasoning) dari teks model. Mengembalikan teks bersih, status
// apakah terjadi kebocoran, serta sampel singkat potongan bocor untuk log server.
func SanitizeModelText(raw string) (cleaned string, leaked bool, sample string) {
	if raw == "" || !ContainsLeakedMarkup(raw) {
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

	// Urutan penting: hapus blok terluar lebih dulu agar isi nested/parameter ikut bersih.
	captureSample(reDSMLCallsBlock)
	captureSample(reDSMLInvokeBlock)
	captureSample(reDSMLParameterBlock)
	captureSample(reDeepSeekToolCallsBlock)
	captureSample(reThinkBlock)
	captureSample(reThoughtBlock)
	captureSample(reReasoningBlock)
	captureSample(reDSMLAnyTag)
	captureSample(reDSMLBareMarker)
	captureSample(reDeepSeekSpecialToken)
	captureSample(reStrayThinkTag)

	if s == raw {
		return raw, false, ""
	}
	s = reExcessNewlines.ReplaceAllString(s, "\n\n")
	return strings.TrimSpace(s), true, sample
}

// FlattenToolContextForFinalRound mengonversi seluruh riwayat tool-call & tool-result
// menjadi ringkasan teks terstruktur pada pesan user terakhir, sehingga request final
// atau recovery retry (dengan Tools: nil) tidak menyisakan blok tool-call/tool-result
// mentah yang memicu DeepSeek memuntahkan markup DSML ke teks.
func FlattenToolContextForFinalRound(messages []ChatMessage, instruction string) []ChatMessage {
	lastUserIdx := -1
	for i := len(messages) - 1; i >= 0; i-- {
		if strings.EqualFold(strings.TrimSpace(messages[i].Role), "user") {
			lastUserIdx = i
			break
		}
	}

	// Petakan argumen & nama tool dari pesan assistant tool_calls pada turn aktif (setelah user terakhir).
	type toolCallMeta struct {
		name string
		args string
	}
	callMeta := make(map[string]toolCallMeta)
	type toolRecord struct {
		name   string
		args   string
		output string
	}
	var turnTools []toolRecord

	if lastUserIdx >= 0 {
		for i := lastUserIdx + 1; i < len(messages); i++ {
			m := messages[i]
			role := strings.ToLower(strings.TrimSpace(m.Role))
			switch role {
			case "assistant":
				for _, tc := range m.ToolCalls {
					callMeta[tc.ID] = toolCallMeta{
						name: strings.TrimSpace(tc.Function.Name),
						args: strings.TrimSpace(tc.Function.Arguments),
					}
				}
			case "tool":
				meta := callMeta[m.ToolCallID]
				name := strings.TrimSpace(m.Name)
				if name == "" {
					name = meta.name
				}
				if name == "" {
					name = "tool"
				}
				turnTools = append(turnTools, toolRecord{
					name:   name,
					args:   meta.args,
					output: truncateRunesWithEllipsis(strings.TrimSpace(m.Content), maxFlattenedToolTextRunes),
				})
			}
		}
	}

	out := make([]ChatMessage, 0, len(messages)+1)
	outLastUserIdx := -1
	for i, m := range messages {
		role := strings.ToLower(strings.TrimSpace(m.Role))
		if role == "tool" {
			continue
		}
		if role == "assistant" && len(m.ToolCalls) > 0 {
			if strings.TrimSpace(m.Content) == "" {
				continue
			}
			cp := m
			cp.ToolCalls = nil
			out = append(out, cp)
			continue
		}
		cp := m
		if i == lastUserIdx {
			outLastUserIdx = len(out)
		}
		out = append(out, cp)
	}

	var suffix strings.Builder
	if len(turnTools) > 0 {
		suffix.WriteString("[DATA_TOOL_FINAL_SUDAH_LENGKAP]\n")
		for idx, tr := range turnTools {
			if tr.args != "" && tr.args != "{}" {
				fmt.Fprintf(&suffix, "%d. %s(%s) => %s\n", idx+1, tr.name, tr.args, tr.output)
			} else {
				fmt.Fprintf(&suffix, "%d. %s() => %s\n", idx+1, tr.name, tr.output)
			}
		}
	}
	if inst := strings.TrimSpace(instruction); inst != "" {
		if suffix.Len() > 0 {
			suffix.WriteString("\n")
		}
		suffix.WriteString("[INSTRUKSI_FINAL: ")
		suffix.WriteString(inst)
		suffix.WriteString("]")
	}

	note := strings.TrimSpace(suffix.String())
	if note == "" {
		return out
	}

	if outLastUserIdx >= 0 {
		u := out[outLastUserIdx]
		if strings.TrimSpace(u.Content) != "" {
			u.Content = strings.TrimSpace(u.Content) + "\n\n" + note
		} else {
			u.Content = note
		}
		out[outLastUserIdx] = u
	} else {
		out = append(out, ChatMessage{
			Role:    "user",
			Content: note,
		})
	}
	return out
}

func truncateRunesWithEllipsis(s string, max int) string {
	r := []rune(s)
	if len(r) <= max {
		return s
	}
	return string(r[:max]) + "...(terpotong)"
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
	// isDSML menandai kebocoran protokol DSML/tool DeepSeek yang harus ditelan hingga EOF.
	isDSML bool
}

// Daftar prefix tag thinking/token khusus dalam huruf kecil untuk pencocokan streaming.
// Pembuka DSML (<｜DSML｜..., <|DSML|..., ＜｜DSML｜..., ｜DSML｜...) ditangani khusus
// oleh matchDSMLStreamStart agar seluruh variasi spasi & tag malformed ikut tertangkap.
var leakedStreamSpecs = []streamBlockSpec{
	{prefix: "<｜tool▁calls▁begin｜>", isDSML: true},
	{prefix: "<|tool_calls_begin|>", isDSML: true},
	{prefix: "<｜tool▁", isDSML: true},
	{prefix: "<｜begin▁of▁sentence｜>", singleTag: true, isDSML: true},
	{prefix: "<｜end▁of▁sentence｜>", singleTag: true, isDSML: true},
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
// Begitu pembuka DSML terdeteksi, seluruh sisa stream ditelan hingga EOF dan
// DSMLLeaked() bernilai true agar caller dapat melakukan hard-reject/recovery.
type streamMarkupFilter struct {
	onClean      func(string) error
	pending      string
	inBlock      bool
	consumeToEOF bool
	singleTag    bool
	closeTags    []string
	blockBuf     string
	leaked       bool
	dsmlLeaked   bool
	leakedSample strings.Builder
}

func newStreamMarkupFilter(onClean func(string) error) *streamMarkupFilter {
	return &streamMarkupFilter{onClean: onClean}
}

func (f *streamMarkupFilter) Leaked() bool {
	return f.leaked
}

func (f *streamMarkupFilter) DSMLLeaked() bool {
	return f.dsmlLeaked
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
		f.recordSample(delta)
		if f.consumeToEOF {
			return nil
		}
		f.blockBuf += delta
		return f.drainBlock()
	}
	f.pending += delta
	return f.drainNormal()
}

func (f *streamMarkupFilter) Flush() error {
	if f.inBlock {
		// Blok tidak pernah ditutup sampai akhir stream (atau consumeToEOF DSML): buang seluruhnya.
		f.blockBuf = ""
		return nil
	}
	if f.pending == "" {
		return nil
	}
	rest := f.pending
	f.pending = ""
	if ContainsDSMLMarkup(rest) {
		f.leaked = true
		f.dsmlLeaked = true
		if f.leakedSample.Len() == 0 {
			f.leakedSample.WriteString(trimSampleRunes(rest, maxLeakedSampleRunes))
		}
		return nil
	}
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
	if f.consumeToEOF {
		f.blockBuf = ""
		return nil
	}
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

	lower := asciiLower(f.blockBuf)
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

func findNextMarkupTrigger(s string) int {
	best := -1
	for _, needle := range []string{"<", "＜", "｜"} {
		if idx := strings.Index(s, needle); idx >= 0 && (best < 0 || idx < best) {
			best = idx
		}
	}
	return best
}

func (f *streamMarkupFilter) drainNormal() error {
	for len(f.pending) > 0 {
		idx := findNextMarkupTrigger(f.pending)
		if idx < 0 {
			out := f.pending
			f.pending = ""
			return f.emitClean(out)
		}
		if idx > 0 {
			if err := f.emitClean(f.pending[:idx]); err != nil {
				return err
			}
			f.pending = f.pending[idx:]
		}

		// Sekarang f.pending dimulai dari '<', '＜', atau '｜'.
		// Pakai asciiLower (bukan strings.ToLower) agar potongan byte UTF-8 partial
		// dari karakter fullwidth '｜' tidak diubah menjadi U+FFFD.
		lower := asciiLower(f.pending)

		// 1. Cek pembuka DSML dalam segala variasi spasi/bracket -> langsung telan sampai EOF.
		if matchDSMLStreamStart(lower) {
			f.leaked = true
			f.dsmlLeaked = true
			f.inBlock = true
			f.consumeToEOF = true
			f.recordSample(f.pending)
			f.pending = ""
			return nil
		}

		// 2. Cek kecocokan spec lain (DeepSeek tool token & <think>/<thought>/<reasoning>).
		if spec, matched := matchLeakedSpec(lower); matched {
			f.leaked = true
			if spec.isDSML {
				f.dsmlLeaked = true
				f.inBlock = true
				f.consumeToEOF = true
				f.recordSample(f.pending)
				f.pending = ""
				return nil
			}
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

		// 3. Jika belum cocok penuh, cek apakah masih mungkin jadi prefix DSML atau tag bocor.
		if isPossibleDSMLStreamPrefix(lower) || isPossibleLeakedPrefix(lower) {
			return nil
		}

		// Bukan tag bocor (mis. "< 3650", "<@123>", atau "｜" tunggal): kirim 1 rune lalu lanjut scan.
		firstRuneLen := 1
		if strings.HasPrefix(f.pending, "＜") {
			firstRuneLen = len("＜")
		} else if strings.HasPrefix(f.pending, "｜") {
			firstRuneLen = len("｜")
		}
		if err := f.emitClean(f.pending[:firstRuneLen]); err != nil {
			return err
		}
		f.pending = f.pending[firstRuneLen:]
	}
	return nil
}

// matchDSMLStreamStart mengenali pembuka DSML di awal string huruf kecil:
// [<＜] [spasi?] [/]? [｜|] [spasi?] dsml [spasi?] [｜|]
// atau bare fullwidth: ｜ [spasi?] dsml [spasi?] ｜
func matchDSMLStreamStart(lower string) bool {
	s := lower
	hasAngle := false
	switch {
	case strings.HasPrefix(s, "<"):
		s = s[1:]
		hasAngle = true
	case strings.HasPrefix(s, "＜"):
		s = s[len("＜"):]
		hasAngle = true
	case strings.HasPrefix(s, "｜"):
		// bare fullwidth pipe
	default:
		return false
	}

	if hasAngle {
		s = trimLeadingASCIIInlineSpace(s)
		if strings.HasPrefix(s, "/") {
			s = s[1:]
			s = trimLeadingASCIIInlineSpace(s)
		}
		switch {
		case strings.HasPrefix(s, "｜"):
			s = s[len("｜"):]
		case strings.HasPrefix(s, "|"):
			s = s[1:]
		default:
			return false
		}
	} else {
		s = s[len("｜"):]
	}

	s = trimLeadingASCIIInlineSpace(s)
	if !strings.HasPrefix(s, "dsml") {
		return false
	}
	s = s[len("dsml"):]
	s = trimLeadingASCIIInlineSpace(s)
	return strings.HasPrefix(s, "｜") || strings.HasPrefix(s, "|")
}

// isPossibleDSMLStreamPrefix mengembalikan true bila string huruf kecil masih mungkin
// berkembang menjadi matchDSMLStreamStart saat delta berikutnya tiba.
func isPossibleDSMLStreamPrefix(lower string) bool {
	// Batasi panjang prefix sementara agar buffer tidak pernah menahan teks panjang.
	if len(lower) > 24 {
		return false
	}
	s := lower
	hasAngle := false
	switch {
	case strings.HasPrefix(s, "<"):
		s = s[1:]
		hasAngle = true
	case strings.HasPrefix(s, "＜"):
		s = s[len("＜"):]
		hasAngle = true
	case strings.HasPrefix(s, "｜"):
		// bare fullwidth pipe
	default:
		return false
	}

	if s == "" {
		return true
	}

	if hasAngle {
		s = trimLeadingASCIIInlineSpace(s)
		if s == "" {
			return true
		}
		if strings.HasPrefix(s, "/") {
			s = s[1:]
			s = trimLeadingASCIIInlineSpace(s)
			if s == "" {
				return true
			}
		}
		switch {
		case strings.HasPrefix(s, "｜"):
			s = s[len("｜"):]
		case strings.HasPrefix(s, "|"):
			s = s[1:]
		case len(s) < len("｜") && strings.HasPrefix("｜", s):
			// Potongan byte UTF-8 dari karakter fullwidth ｜.
			return true
		default:
			return false
		}
	} else {
		s = s[len("｜"):]
	}

	s = trimLeadingASCIIInlineSpace(s)
	if s == "" {
		return true
	}
	const kw = "dsml"
	if len(s) < len(kw) {
		return strings.HasPrefix(kw, s)
	}
	if !strings.HasPrefix(s, kw) {
		return false
	}
	s = s[len(kw):]
	s = trimLeadingASCIIInlineSpace(s)
	if s == "" {
		return true
	}
	return len(s) < len("｜") && strings.HasPrefix("｜", s)
}

func trimLeadingASCIIInlineSpace(s string) string {
	return strings.TrimLeft(s, " \t")
}

func asciiLower(s string) string {
	var b strings.Builder
	for i := 0; i < len(s); i++ {
		c := s[i]
		if c >= 'A' && c <= 'Z' {
			if b.Len() == 0 {
				b.Grow(len(s))
				b.WriteString(s[:i])
			}
			b.WriteByte(c + ('a' - 'A'))
		} else if b.Len() > 0 {
			b.WriteByte(c)
		}
	}
	if b.Len() == 0 {
		return s
	}
	return b.String()
}

func matchLeakedSpec(lower string) (streamBlockSpec, bool) {
	for _, spec := range leakedStreamSpecs {
		if strings.HasPrefix(lower, spec.prefix) {
			return spec, true
		}
	}
	return streamBlockSpec{}, false
}

func isPossibleLeakedPrefix(lower string) bool {
	for _, spec := range leakedStreamSpecs {
		if len(lower) < len(spec.prefix) && strings.HasPrefix(spec.prefix, lower) {
			return true
		}
	}
	return false
}
