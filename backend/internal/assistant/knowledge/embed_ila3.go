package knowledge

import (
	"embed"
	"fmt"
	"strings"
	"sync"
)

//go:embed discord3/*.md ila3/*.md
var filesILA3 embed.FS

var discord3Order = []string{
	"discord3/SOUL.md",
	"discord3/SKILLS.md",
	"discord3/MEMORY.md",
}

// ila3Order menjaga urutan baca baku sesuai ila3/README.md agar referensi
// antar-dokumen (key level -> time cycle -> quarterly theory -> CISD -> alur entry)
// selalu berurutan dan 100% statis untuk prompt caching.
var ila3Order = []string{
	"ila3/README.md",
	"ila3/key-level-irl.md",
	"ila3/key-level-erl.md",
	"ila3/time-cycle.md",
	"ila3/quarterly-theory.md",
	"ila3/cisd.md",
	"ila3/alur-entry.md",
	"ila3/diagram.md",
}

var (
	discordILA3Once sync.Once
	cachedDiscord3  string
	cachedDiscord3E error
)

// DiscordILA3SystemPrompt mengembalikan gabungan persona/skill/memory internal
// Owner/Head Discord ILA AI 3.0 dan seluruh dokumen baku New ILA 3.0 (statis).
// Paket ini terpisah penuh dari DiscordSystemPrompt() milik ILA AI 2.0.
func DiscordILA3SystemPrompt() (string, error) {
	discordILA3Once.Do(func() {
		var b strings.Builder
		sections := append(append([]string(nil), discord3Order...), ila3Order...)
		for i, path := range sections {
			raw, err := filesILA3.ReadFile(path)
			if err != nil {
				cachedDiscord3E = fmt.Errorf("membaca knowledge discord ILA 3.0 %s: %w", path, err)
				return
			}
			if i > 0 {
				b.WriteString("\n\n---\n\n")
			}
			b.WriteString(strings.TrimSpace(string(raw)))
		}
		cachedDiscord3 = b.String()
	})
	return cachedDiscord3, cachedDiscord3E
}
