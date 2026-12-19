package discordbot

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
	"sync"
	"time"

	"github.com/google/uuid"

	"ila/backend/internal/assistant"
	"ila/backend/internal/discord"
	"ila/backend/internal/timezone"
)

const (
	channelIdleReset        = 2 * time.Hour
	channelLastChartTTL     = 10 * time.Minute
	channelCompactMaxTurns  = 12
	channelCompactMaxChars  = 10000
	channelKeepRecentTurns  = 6
	channelFallbackKeep     = 8
	channelSummaryMaxRunes  = 1500
	channelMemoryMaxRunes   = 800
	channelCompactionTimout = 25 * time.Second
)

type channelTurn struct {
	MessageID string
	Author    string
	UserText  string
	ChartNote string
	BotReply  string
	At        time.Time
}

type chartContext struct {
	Author     string
	MessageID  string
	Summary    string
	Attachment *discord.ChannelAttachment
	At         time.Time
}

type channelMemory struct {
	ChannelID      string
	SessionID      string
	RollingSummary string
	ChannelMemory  string
	Turns          []channelTurn
	LastChart      *chartContext
	UpdatedAt      time.Time
	UpdatedDateWIB string
	Compacting     bool
}

type channelMemorySnapshot struct {
	ChannelID      string
	SessionID      string
	RollingSummary string
	ChannelMemory  string
	Turns          []channelTurn
	LastChart      *chartContext
}

type compactionJob struct {
	ChannelID   string
	SessionID   string
	PrevSummary string
	PrevMemory  string
	Folded      []channelTurn
}

// channelMemoryStore mengelola sesi diskusi bersama per channel Discord
// dengan snapshot-on-start, commit-on-finish, auto-reset harian/idle, dan guard compaction.
type channelMemoryStore struct {
	mu          sync.Mutex
	channels    map[string]*channelMemory
	maxChannels int
	idleReset   time.Duration
	wib         *time.Location
	now         func() time.Time
}

func newChannelMemoryStore(maxChannels int, idleReset time.Duration, wib *time.Location, now func() time.Time) *channelMemoryStore {
	if maxChannels <= 0 {
		maxChannels = maxHistoryBuckets
	}
	if idleReset <= 0 {
		idleReset = channelIdleReset
	}
	if wib == nil {
		wib = timezone.WIB
	}
	if now == nil {
		now = time.Now
	}
	return &channelMemoryStore{
		channels:    make(map[string]*channelMemory, maxChannels),
		maxChannels: maxChannels,
		idleReset:   idleReset,
		wib:         wib,
		now:         now,
	}
}

func (s *channelMemoryStore) Snapshot(channelID string) channelMemorySnapshot {
	s.mu.Lock()
	defer s.mu.Unlock()

	now := s.now()
	todayWIB := timezone.TradingDayKey(now)
	m := s.getOrResetLocked(channelID, now, todayWIB)
	turnsCopy := make([]channelTurn, len(m.Turns))
	copy(turnsCopy, m.Turns)

	var chartCopy *chartContext
	if m.LastChart != nil && now.Sub(m.LastChart.At) <= channelLastChartTTL {
		cp := *m.LastChart
		if m.LastChart.Attachment != nil {
			att := *m.LastChart.Attachment
			cp.Attachment = &att
		}
		chartCopy = &cp
	}

	return channelMemorySnapshot{
		ChannelID:      m.ChannelID,
		SessionID:      m.SessionID,
		RollingSummary: m.RollingSummary,
		ChannelMemory:  m.ChannelMemory,
		Turns:          turnsCopy,
		LastChart:      chartCopy,
	}
}

func (s *channelMemoryStore) Commit(channelID string, turn channelTurn, chartCtx *chartContext) *compactionJob {
	s.mu.Lock()
	defer s.mu.Unlock()

	now := s.now()
	todayWIB := timezone.TradingDayKey(now)
	m := s.getOrResetLocked(channelID, now, todayWIB)
	m.Turns = append(m.Turns, turn)
	m.UpdatedAt = now
	m.UpdatedDateWIB = todayWIB
	if chartCtx != nil {
		cp := *chartCtx
		if chartCtx.Attachment != nil {
			att := *chartCtx.Attachment
			cp.Attachment = &att
		}
		m.LastChart = &cp
	}

	if m.Compacting || len(m.Turns) <= channelKeepRecentTurns {
		return nil
	}
	totalChars := 0
	for _, t := range m.Turns {
		totalChars += len(t.UserText) + len(t.BotReply)
	}
	if len(m.Turns) <= channelCompactMaxTurns && totalChars <= channelCompactMaxChars {
		return nil
	}

	foldCount := len(m.Turns) - channelKeepRecentTurns
	if foldCount <= 0 {
		return nil
	}
	folded := make([]channelTurn, foldCount)
	copy(folded, m.Turns[:foldCount])
	m.Compacting = true

	return &compactionJob{
		ChannelID:   m.ChannelID,
		SessionID:   m.SessionID,
		PrevSummary: m.RollingSummary,
		PrevMemory:  m.ChannelMemory,
		Folded:      folded,
	}
}

func (s *channelMemoryStore) ApplyCompaction(channelID, sessionID string, foldedCount int, newSummary, newMemory string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	m, ok := s.channels[channelID]
	if !ok || m.SessionID != sessionID {
		return
	}
	m.Compacting = false
	if foldedCount > 0 && len(m.Turns) >= foldedCount {
		m.Turns = append([]channelTurn(nil), m.Turns[foldedCount:]...)
	}
	if strings.TrimSpace(newSummary) != "" {
		m.RollingSummary = trimRunes(strings.TrimSpace(newSummary), channelSummaryMaxRunes)
	}
	if strings.TrimSpace(newMemory) != "" {
		m.ChannelMemory = trimRunes(strings.TrimSpace(newMemory), channelMemoryMaxRunes)
	}
}

func (s *channelMemoryStore) FinishCompactionFailed(channelID, sessionID string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	m, ok := s.channels[channelID]
	if !ok || m.SessionID != sessionID {
		return
	}
	m.Compacting = false
	if len(m.Turns) > channelCompactMaxTurns && len(m.Turns) > channelFallbackKeep {
		m.Turns = append([]channelTurn(nil), m.Turns[len(m.Turns)-channelFallbackKeep:]...)
	}
}

func (s *channelMemoryStore) getOrResetLocked(channelID string, now time.Time, todayWIB string) *channelMemory {
	m, ok := s.channels[channelID]
	if ok && (now.Sub(m.UpdatedAt) > s.idleReset || m.UpdatedDateWIB != todayWIB) {
		ok = false
	}
	if !ok {
		if len(s.channels) >= s.maxChannels {
			var oldestKey string
			var oldestAt time.Time
			for k, v := range s.channels {
				if oldestKey == "" || v.UpdatedAt.Before(oldestAt) {
					oldestKey = k
					oldestAt = v.UpdatedAt
				}
			}
			if oldestKey != "" {
				delete(s.channels, oldestKey)
			}
		}
		m = &channelMemory{
			ChannelID:      channelID,
			SessionID:      "discord:" + channelID + ":" + uuid.NewString(),
			UpdatedAt:      now,
			UpdatedDateWIB: todayWIB,
		}
		s.channels[channelID] = m
	}
	return m
}

// buildChannelContextMessages menyusun deretan pesan ramah prompt prefix caching:
// system (100% statis) -> ringkasan/memori channel -> active turns -> pesan user terakhir (dinamis).
func buildChannelContextMessages(
	systemPrompt string,
	snap channelMemorySnapshot,
	userPromptText string,
	images []assistant.ImagePart,
) []assistant.ChatMessage {
	msgs := make([]assistant.ChatMessage, 0, 2+len(snap.Turns)*2+1)
	msgs = append(msgs, assistant.ChatMessage{
		Role:    "system",
		Content: systemPrompt,
	})

	if strings.TrimSpace(snap.RollingSummary) != "" || strings.TrimSpace(snap.ChannelMemory) != "" {
		var memBuf strings.Builder
		memBuf.WriteString("[RINGKASAN_DAN_MEMORI_CHANNEL]\n")
		if strings.TrimSpace(snap.RollingSummary) != "" {
			memBuf.WriteString("Ringkasan diskusi sebelumnya:\n")
			memBuf.WriteString(strings.TrimSpace(snap.RollingSummary))
			memBuf.WriteString("\n")
		}
		if strings.TrimSpace(snap.ChannelMemory) != "" {
			memBuf.WriteString("Konteks aktif channel:\n")
			memBuf.WriteString(strings.TrimSpace(snap.ChannelMemory))
			memBuf.WriteString("\n")
		}
		memBuf.WriteString("[/RINGKASAN_DAN_MEMORI_CHANNEL]")
		msgs = append(msgs,
			assistant.ChatMessage{Role: "user", Content: memBuf.String()},
			assistant.ChatMessage{Role: "assistant", Content: "Siap, konteks diskusi channel tercatat."},
		)
	}

	for _, t := range snap.Turns {
		author := strings.TrimSpace(t.Author)
		if author == "" {
			author = "member"
		}
		var u strings.Builder
		fmt.Fprintf(&u, "[%s]: %s", author, t.UserText)
		if strings.TrimSpace(t.ChartNote) != "" {
			fmt.Fprintf(&u, " (%s)", strings.TrimSpace(t.ChartNote))
		}
		msgs = append(msgs,
			assistant.ChatMessage{Role: "user", Content: u.String()},
			assistant.ChatMessage{Role: "assistant", Content: t.BotReply},
		)
	}

	msgs = append(msgs, assistant.ChatMessage{
		Role:    "user",
		Content: userPromptText,
		Images:  images,
	})
	return msgs
}

type discordCompactionOutcome struct {
	RollingSummary string `json:"rolling_summary"`
	ChannelMemory  string `json:"channel_memory"`
}

func runChannelCompaction(
	ctx context.Context,
	llm assistant.LLMClient,
	modelName string,
	wib *time.Location,
	job *compactionJob,
) (discordCompactionOutcome, error) {
	if llm == nil || job == nil || len(job.Folded) == 0 {
		return discordCompactionOutcome{}, nil
	}
	if wib == nil {
		wib = timezone.WIB
	}

	var transcript strings.Builder
	for _, t := range job.Folded {
		ts := t.At.In(wib).Format("15:04 WIB")
		fmt.Fprintf(&transcript, "[%s] %s: %s\n", ts, t.Author, trimRunes(t.UserText, 300))
		fmt.Fprintf(&transcript, "[%s] ILA AI -> %s: %s\n", ts, t.Author, trimRunes(t.BotReply, 400))
	}

	sysPrompt := `Anda modul compaction memori untuk channel Discord komunitas ILA AI.
Tugas:
1. Perbarui "rolling_summary" (maks 1200 karakter): gabungkan ringkasan lama + transkrip baru secara padat & faktual (simbol pair, nomor Call #XX, hasil TP/SL, chart yang dibahas, koreksi aturan). Dilarang mengarang.
2. Perbarui "channel_memory" (maks 700 karakter, bullet Markdown singkat): topik/pair/chart/call yang paling hangat dibahas di channel saat ini.

Kembalikan HANYA JSON valid tanpa markdown:
{"rolling_summary":"...","channel_memory":"..."}`

	userPrompt := fmt.Sprintf(
		"RINGKASAN LAMA:\n%s\n\nMEMORI CHANNEL LAMA:\n%s\n\nTRANSKRIP BARU:\n%s",
		nonEmptyString(job.PrevSummary, "(kosong)"),
		nonEmptyString(job.PrevMemory, "(kosong)"),
		transcript.String(),
	)

	temp := 0.1
	res, err := llm.Complete(ctx, assistant.ChatRequest{
		Model:       modelName,
		Temperature: &temp,
		MaxTokens:   1600,
		Messages: []assistant.ChatMessage{
			{Role: "system", Content: sysPrompt},
			{Role: "user", Content: userPrompt},
		},
	})
	if err != nil {
		return discordCompactionOutcome{}, err
	}

	sanitized, _, _ := assistant.SanitizeModelText(res.Content)
	out, ok := parseDiscordCompactionJSON(sanitized)
	if !ok {
		fallback := strings.TrimSpace(sanitized)
		trimmed := strings.TrimSpace(strings.TrimPrefix(strings.TrimPrefix(fallback, "```json"), "```"))
		if fallback == "" || strings.HasPrefix(trimmed, "{") || strings.Contains(trimmed, `"rolling_summary"`) {
			fallback = job.PrevSummary
		}
		return discordCompactionOutcome{
			RollingSummary: trimRunes(fallback, channelSummaryMaxRunes),
			ChannelMemory:  job.PrevMemory,
		}, nil
	}
	if strings.TrimSpace(out.RollingSummary) == "" {
		out.RollingSummary = job.PrevSummary
	}
	if strings.TrimSpace(out.ChannelMemory) == "" {
		out.ChannelMemory = job.PrevMemory
	}
	return out, nil
}

func parseDiscordCompactionJSON(raw string) (discordCompactionOutcome, bool) {
	s := strings.TrimSpace(raw)
	if s == "" {
		return discordCompactionOutcome{}, false
	}
	s = strings.TrimPrefix(s, "```json")
	s = strings.TrimPrefix(s, "```")
	s = strings.TrimSuffix(s, "```")
	s = strings.TrimSpace(s)

	var out discordCompactionOutcome
	if err := json.Unmarshal([]byte(s), &out); err == nil && (out.RollingSummary != "" || out.ChannelMemory != "") {
		return out, true
	}
	start := strings.IndexByte(s, '{')
	end := strings.LastIndexByte(s, '}')
	if start >= 0 && end > start {
		if err := json.Unmarshal([]byte(s[start:end+1]), &out); err == nil && (out.RollingSummary != "" || out.ChannelMemory != "") {
			return out, true
		}
	}
	return discordCompactionOutcome{}, false
}

func nonEmptyString(val, fallback string) string {
	if strings.TrimSpace(val) == "" {
		return fallback
	}
	return strings.TrimSpace(val)
}
