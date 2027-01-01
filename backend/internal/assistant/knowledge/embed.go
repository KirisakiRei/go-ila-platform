package knowledge

import (
	"embed"
	"fmt"
	"strings"
	"sync"
)

//go:embed SOUL.md SKILLS.md MEMORY.md discord/*.md ila2/*.md
var files embed.FS

var discordOrder = []string{
	"discord/SOUL.md",
	"discord/SKILLS.md",
	"discord/MEMORY.md",
}

// ila2Order menjaga urutan baca resmi sesuai ila2/README.md agar aturan yang
// saling merujuk selalu berada pada konteks yang berurutan.
var ila2Order = []string{
	"ila2/README.md",
	"ila2/key-level-irl.md",
	"ila2/key-level-erl.md",
	"ila2/c2-closure-irl.md",
	"ila2/c2-closure-erl.md",
	"ila2/cisd.md",
	"ila2/time-cycle.md",
	"ila2/alur-entry.md",
	"ila2/diagram.md",
}

var (
	loadOnce      sync.Once
	cachedBase    string
	cachedErr     error
	ila2Once      sync.Once
	cachedILA2    string
	cachedILA2Er  error
	discordOnce   sync.Once
	cachedDiscord string
	cachedDiscErr error
)

// docFilenameMask menyamarkan nama berkas internal .md di seluruh system prompt
// agar LLM tidak dapat mengutip nama file referensi internal ke pengguna.
var docFilenameMask = strings.NewReplacer(
	"`key-level-irl.md`", "panduan IRL",
	"`key-level-erl.md`", "panduan ERL",
	"`c2-closure-irl.md`", "panduan C2 Closure IRL",
	"`c2-closure-erl.md`", "panduan C2 Closure ERL",
	"`cisd.md`", "panduan CISD",
	"`time-cycle.md`", "panduan Time Cycle",
	"`alur-entry.md`", "panduan Alur Entry",
	"`diagram.md`", "panduan diagram",
	"`README.md`", "ringkasan panduan",
	"`SOUL.md`", "panduan persona",
	"`SKILLS.md`", "panduan penggunaan tool",
	"`MEMORY.md`", "panduan memori",
	"key-level-irl.md", "panduan IRL",
	"key-level-erl.md", "panduan ERL",
	"c2-closure-irl.md", "panduan C2 Closure IRL",
	"c2-closure-erl.md", "panduan C2 Closure ERL",
	"cisd.md", "panduan CISD",
	"time-cycle.md", "panduan Time Cycle",
	"alur-entry.md", "panduan Alur Entry",
	"diagram.md", "panduan diagram",
	"README.md", "ringkasan panduan",
	"SOUL.md", "panduan persona",
	"SKILLS.md", "panduan penggunaan tool",
	"MEMORY.md", "panduan memori",
)

// DiscordSystemPrompt mengembalikan gabungan persona/skill/memory publik khusus
// Discord bot dan seluruh dokumen baku New ILA 2.0 (100% statis untuk prompt cache).
func DiscordSystemPrompt() (string, error) {
	discordOnce.Do(func() {
		var b strings.Builder
		sections := append(append([]string(nil), discordOrder...), ila2Order...)
		for i, path := range sections {
			raw, err := files.ReadFile(path)
			if err != nil {
				cachedDiscErr = fmt.Errorf("membaca knowledge discord %s: %w", path, err)
				return
			}
			if i > 0 {
				b.WriteString("\n\n---\n\n")
			}
			b.WriteString(docFilenameMask.Replace(strings.TrimSpace(string(raw))))
		}
		cachedDiscord = b.String()
	})
	return cachedDiscord, cachedDiscErr
}

// ILA2Knowledge mengembalikan dokumen baku strategi New ILA 2.0 saja (tanpa
// instruksi internal atau daftar tool web assistant) agar aman dipakai bot publik.
func ILA2Knowledge() (string, error) {
	ila2Once.Do(func() {
		var b strings.Builder
		for i, path := range ila2Order {
			raw, err := files.ReadFile(path)
			if err != nil {
				cachedILA2Er = fmt.Errorf("membaca knowledge %s: %w", path, err)
				return
			}
			if i > 0 {
				b.WriteString("\n\n---\n\n")
			}
			b.WriteString(strings.TrimSpace(string(raw)))
		}
		cachedILA2 = b.String()
	})
	return cachedILA2, cachedILA2Er
}

// BaseSystemPrompt mengembalikan gabungan persona dashboard (SOUL, SKILLS, MEMORY)
// dan seluruh pengetahuan baku New ILA 2.0 dari berkas yang ter-embed di binary,
// dengan seluruh nama berkas internal .md disamarkan.
func BaseSystemPrompt() (string, error) {
	loadOnce.Do(func() {
		var b strings.Builder
		sections := append([]string{"SOUL.md", "SKILLS.md", "MEMORY.md"}, ila2Order...)
		for i, path := range sections {
			raw, err := files.ReadFile(path)
			if err != nil {
				cachedErr = fmt.Errorf("membaca knowledge %s: %w", path, err)
				return
			}
			if i > 0 {
				b.WriteString("\n\n---\n\n")
			}
			b.WriteString(docFilenameMask.Replace(strings.TrimSpace(string(raw))))
		}
		cachedBase = b.String()
	})
	return cachedBase, cachedErr
}
