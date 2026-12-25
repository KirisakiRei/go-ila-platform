package discordbot

import (
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"strings"
	"sync"
	"testing"
	"time"

	"ila/backend/internal/assistant"
	"ila/backend/internal/discord"
	"ila/backend/internal/model"
	"ila/backend/internal/repository"
)

type fakeDiscordAPI struct {
	mu        sync.Mutex
	replies   []string
	reactions []string
	fetched   map[string]*discord.ChannelMessage
}

func (f *fakeDiscordAPI) TriggerTyping(ctx context.Context, channelID string) error { return nil }

func (f *fakeDiscordAPI) SendChannelReply(ctx context.Context, channelID, replyToMessageID, content string) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.replies = append(f.replies, content)
	return nil
}

func (f *fakeDiscordAPI) FetchChannelMessage(ctx context.Context, channelID, messageID string) (*discord.ChannelMessage, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.fetched == nil {
		return nil, nil
	}
	return f.fetched[messageID], nil
}

func (f *fakeDiscordAPI) AddReaction(ctx context.Context, channelID, messageID, emoji string) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.reactions = append(f.reactions, emoji)
	return nil
}

type fakeSignalLookup struct {
	signals map[string]*model.Signal
	recent  []repository.DiscordBroadcastView
}

func (f *fakeSignalLookup) FindSignalByBroadcastMessageID(ctx context.Context, messageID string) (*model.Signal, error) {
	if f.signals == nil {
		return nil, nil
	}
	return f.signals[messageID], nil
}

func (f *fakeSignalLookup) ListRecent(ctx context.Context, limit int) ([]repository.DiscordBroadcastView, error) {
	return f.recent, nil
}

type fakeLLM struct {
	mu    sync.Mutex
	calls [][]ChatMessage
	reply string
}

func (f *fakeLLM) Complete(ctx context.Context, messages []ChatMessage) (string, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	cp := append([]ChatMessage(nil), messages...)
	f.calls = append(f.calls, cp)
	return f.reply, nil
}

func testLogger() *slog.Logger {
	return slog.New(slog.NewTextHandler(io.Discard, nil))
}

func TestResponder_WhitelistAndMentionOnly(t *testing.T) {
	api := &fakeDiscordAPI{}
	llm := &fakeLLM{reply: "Siap bro, itu FVG BISI valid."}
	r, err := NewResponder(api, nil, llm, testLogger(), Config{
		AllowedChannels: []string{"1580608554728165566"},
		SystemPrompt:    "system",
	})
	if err != nil {
		t.Fatalf("NewResponder: %v", err)
	}

	// Channel tidak di-whitelist -> diabaikan.
	r.HandleMessage(context.Background(), "BOT1", IncomingMessage{
		ID: "m1", ChannelID: "999", AuthorID: "U1", Content: "<@BOT1> halo", Mentions: []string{"BOT1"},
	})
	// Channel di-whitelist tapi tanpa mention -> diabaikan.
	r.HandleMessage(context.Background(), "BOT1", IncomingMessage{
		ID: "m2", ChannelID: "1580608554728165566", AuthorID: "U1", Content: "halo semua",
	})
	// Pesan bot sendiri / bot lain -> diabaikan.
	r.HandleMessage(context.Background(), "BOT1", IncomingMessage{
		ID: "m3", ChannelID: "1580608554728165566", AuthorID: "U2", AuthorIsBot: true, Content: "<@BOT1> tes", Mentions: []string{"BOT1"},
	})

	if len(llm.calls) != 0 || len(api.replies) != 0 {
		t.Fatalf("seharusnya belum ada panggilan LLM/reply, got llm=%d replies=%d", len(llm.calls), len(api.replies))
	}

	// Channel di-whitelist + mention -> diproses.
	r.HandleMessage(context.Background(), "BOT1", IncomingMessage{
		ID: "m4", ChannelID: "1580608554728165566", AuthorID: "U1", AuthorUsername: "ryan",
		Content: "<@BOT1> apa itu CISD?", Mentions: []string{"BOT1"},
	})
	if len(llm.calls) != 1 || len(api.replies) != 1 {
		t.Fatalf("expected 1 LLM call & 1 reply, got llm=%d replies=%d", len(llm.calls), len(api.replies))
	}
}

func TestResponder_CooldownAntiSpam(t *testing.T) {
	api := &fakeDiscordAPI{}
	llm := &fakeLLM{reply: "Oke bro."}
	now := time.Date(2026, 4, 15, 10, 0, 0, 0, time.UTC)

	r, err := NewResponder(api, nil, llm, testLogger(), Config{
		AllowedChannels: []string{"CH1"},
		Cooldown:        15 * time.Second,
		SystemPrompt:    "system",
	})
	if err != nil {
		t.Fatalf("NewResponder: %v", err)
	}
	r.now = func() time.Time { return now }

	msg1 := IncomingMessage{ID: "m1", ChannelID: "CH1", AuthorID: "U1", Content: "<@BOT1> tanya 1", Mentions: []string{"BOT1"}}
	msg2 := IncomingMessage{ID: "m2", ChannelID: "CH1", AuthorID: "U1", Content: "<@BOT1> spam 2", Mentions: []string{"BOT1"}}
	msg3 := IncomingMessage{ID: "m3", ChannelID: "CH1", AuthorID: "U1", Content: "<@BOT1> tanya 3", Mentions: []string{"BOT1"}}

	r.HandleMessage(context.Background(), "BOT1", msg1)
	now = now.Add(5 * time.Second)
	r.HandleMessage(context.Background(), "BOT1", msg2)

	if len(llm.calls) != 1 {
		t.Fatalf("spam dalam 15 detik tidak boleh memanggil LLM, got %d calls", len(llm.calls))
	}
	if len(api.reactions) != 1 || api.reactions[0] != cooldownWaitReaction {
		t.Fatalf("expected reaksi %s saat cooldown, got %v", cooldownWaitReaction, api.reactions)
	}

	// Setelah lewat 15 detik, boleh lagi.
	now = now.Add(11 * time.Second)
	r.HandleMessage(context.Background(), "BOT1", msg3)
	if len(llm.calls) != 2 {
		t.Fatalf("setelah cooldown habis harus diproses lagi, got %d calls", len(llm.calls))
	}
}

func TestResponder_SignalReplyAndRollingContext(t *testing.T) {
	api := &fakeDiscordAPI{}
	sigLookup := &fakeSignalLookup{
		signals: map[string]*model.Signal{
			"SIG_MSG_1": {
				Symbol:          "XAUUSD",
				Direction:       "BUY",
				StrategyVersion: "ILA 2.0",
				Htf:             "H1",
				Ltf:             "M5",
				EntryPrice:      3120.50,
				StopLoss:        3112.00,
				TakeProfit:      3137.50,
				RiskReward:      2.0,
				Status:          "OPEN",
				HtfSweepJSON:    `{"sweep_level":3115.2}`,
				CisdJSON:        `{"trigger_price":3120.1}`,
			},
		},
		recent: []repository.DiscordBroadcastView{
			{
				Symbol:          "XAUUSD",
				Direction:       "BUY",
				StrategyVersion: "ILA 2.0",
				Htf:             "H1",
				Ltf:             "M5",
				EntryPrice:      3120.50,
				StopLoss:        3112.00,
				TakeProfit:      3137.50,
				RiskReward:      2.0,
				DailySeq:        4,
				SentDate:        "2026-04-15",
				SentAt:          time.Date(2026, 4, 15, 9, 0, 0, 0, time.UTC),
				EvalStatus:      "TP",
				EvalRLower:      2.0,
			},
		},
	}
	llm := &fakeLLM{reply: "Setup XAUUSD ini valid bro @everyone <@&999999>."}
	now := time.Date(2026, 4, 15, 10, 0, 0, 0, time.UTC)

	r, err := NewResponder(api, sigLookup, llm, testLogger(), Config{
		AllowedChannels: []string{"CH1"},
		Cooldown:        time.Second,
		SystemPrompt:    "system",
	})
	if err != nil {
		t.Fatalf("NewResponder: %v", err)
	}
	r.now = func() time.Time { return now }

	// Turn 1: reply ke kartu sinyal.
	r.HandleMessage(context.Background(), "BOT1", IncomingMessage{
		ID: "m1", ChannelID: "CH1", AuthorID: "U1", AuthorUsername: "ryan",
		Content: "<@BOT1> bedah sinyal ini dong", Mentions: []string{"BOT1"},
		ReferencedMessageID: "SIG_MSG_1",
	})

	if len(llm.calls) != 1 {
		t.Fatalf("expected 1 LLM call, got %d", len(llm.calls))
	}
	prompt1 := llm.calls[0][1].Text
	if !strings.Contains(prompt1, "XAUUSD") || !strings.Contains(prompt1, "3115.2") || !strings.Contains(prompt1, "3120.1") || !strings.Contains(prompt1, "Call #04") || !strings.Contains(prompt1, "TP (+2.00R)") {
		t.Fatalf("konteks sinyal DB/#ila-signals tidak terbawa ke prompt: %s", prompt1)
	}

	// Output harus aman dari @everyone dan role ping.
	if strings.Contains(api.replies[0], "@everyone") || strings.Contains(api.replies[0], "<@&") {
		t.Fatalf("output tidak ter-sanitasi: %s", api.replies[0])
	}

	// Turn 2: follow-up harus membawa memori turn 1.
	now = now.Add(2 * time.Second)
	r.HandleMessage(context.Background(), "BOT1", IncomingMessage{
		ID: "m2", ChannelID: "CH1", AuthorID: "U1", AuthorUsername: "ryan",
		Content: "<@BOT1> kalau SL-nya kena gimana?", Mentions: []string{"BOT1"},
	})
	if len(llm.calls) != 2 {
		t.Fatalf("expected 2 LLM calls, got %d", len(llm.calls))
	}
	// system + (turn1 user + turn1 assistant) + turn2 user = 4 messages.
	if len(llm.calls[1]) != 4 {
		t.Fatalf("expected 4 messages dengan rolling context, got %d", len(llm.calls[1]))
	}
}

func TestValidateDiscordCDNURL_SSRFGuard(t *testing.T) {
	allowed := []string{
		"https://cdn.discordapp.com/attachments/1/2/chart.png",
		"https://media.discordapp.net/attachments/1/2/chart.jpg?ex=123",
	}
	for _, u := range allowed {
		if err := validateDiscordCDNURL(u); err != nil {
			t.Errorf("URL resmi Discord seharusnya lolos (%s): %v", u, err)
		}
	}

	blocked := []string{
		"http://cdn.discordapp.com/attachments/1/2/chart.png",
		"https://127.0.0.1/secret",
		"https://169.254.169.254/latest/meta-data/",
		"https://cdn.discordapp.com.evil.com/chart.png",
		"https://evil.com/cdn.discordapp.com/chart.png",
		"https://cdn.discordapp.com:8443/chart.png",
	}
	for _, u := range blocked {
		if err := validateDiscordCDNURL(u); err == nil {
			t.Errorf("URL berbahaya seharusnya ditolak: %s", u)
		}
	}
}

func TestSanitizeReply_StripsTrailingMetaFooter(t *testing.T) {
	cases := []struct {
		in   string
		want string
	}{
		{
			in:   "Halo bro! Ada yang mau dibahas?\n\n—\nNggak ada yang dicek, cuma sapaan.",
			want: "Halo bro! Ada yang mau dibahas?",
		},
		{
			in:   "Kirim screenshot chart-nya bro.\n\n—\nNggak ngecek harga/data pasar sama sekali. Risiko: bias tanpa chart valid itu murni nebak.",
			want: "Kirim screenshot chart-nya bro.",
		},
		{
			in:   "Cek channel sinyal ya bro.\n\n---\nNggak ngecek channel/riwayat server sama sekali, itu di luar aksesku.",
			want: "Cek channel sinyal ya bro.",
		},
		{
			in:   "Bisa bahas ILA 2.0 dan bedah chart bro.\n\nSkip: ga ada yang dicek, ini cuma obrolan. Risiko: analisa ILA AI edukasi, bukan jaminan profit.",
			want: "Bisa bahas ILA 2.0 dan bedah chart bro.",
		},
		{
			in:   "Bisa bahas ILA 2.0 dan bedah chart bro.\n\nSkip: tidak ada.\nRisiko: bukan jaminan profit.",
			want: "Bisa bahas ILA 2.0 dan bedah chart bro.",
		},
		{
			in:   "Token bocor user_abcdefgh123456 jangan dipakai.",
			want: "Token bocor [disensor] jangan dipakai.",
		},
	}
	for _, tc := range cases {
		if got := sanitizeReply(tc.in); got != tc.want {
			t.Errorf("sanitizeReply mismatch:\ngot:  %q\nwant: %q", got, tc.want)
		}
	}
}

type fakeAssistantLLM struct {
	gotReq assistant.ChatRequest
}

func (f *fakeAssistantLLM) Complete(ctx context.Context, req assistant.ChatRequest) (*assistant.ChatResult, error) {
	f.gotReq = req
	return &assistant.ChatResult{Content: "  Valid HTF FVG bro  "}, nil
}

func (f *fakeAssistantLLM) Stream(ctx context.Context, req assistant.ChatRequest, onDelta func(text string) error) (*assistant.ChatResult, error) {
	return f.Complete(ctx, req)
}

func TestAssistantLLMClientAdapter_PreservesMultimodalParts(t *testing.T) {
	fake := &fakeAssistantLLM{}
	adapter := NewAssistantLLMClient(fake, "claude-sonnet-4")

	reply, err := adapter.Complete(context.Background(), []ChatMessage{
		{Role: "system", Text: "Sys prompt"},
		{
			Role: "user",
			Parts: []ContentPart{
				{Type: "text", Text: "Cek chart XAUUSD"},
				{Type: "image_url", ImageURL: &ImageURL{URL: "data:image/png;base64,AAAA"}},
			},
		},
	})
	if err != nil {
		t.Fatalf("Complete error: %v", err)
	}
	if reply != "Valid HTF FVG bro" {
		t.Fatalf("balasan salah: %q", reply)
	}
	if fake.gotReq.Model != "claude-sonnet-4" || len(fake.gotReq.Messages) != 2 {
		t.Fatalf("request tidak sesuai: %+v", fake.gotReq)
	}
	userMsg := fake.gotReq.Messages[1]
	if userMsg.Content != "Cek chart XAUUSD" || len(userMsg.Images) != 1 || userMsg.Images[0].DataURI != "data:image/png;base64,AAAA" {
		t.Fatalf("multimodal user message tidak diteruskan dengan benar: %+v", userMsg)
	}
}

func TestResponder_SessionWindowChannelAndPerUserQuota(t *testing.T) {
	api := &fakeDiscordAPI{}
	llm := &fakeLLM{reply: "Siap bro."}
	// 2026-12-25 00:00 UTC = 07:00 WIB -> sesi 5 jam berakhir 12:00 WIB.
	now := time.Date(2026, 12, 25, 0, 0, 0, 0, time.UTC)

	r, err := NewResponder(api, nil, llm, testLogger(), Config{
		AllowedChannels: []string{"CH1"},
		Cooldown:        time.Second,
		WindowHours:     5,
		WindowLimit:     3,
		UserWindowLimit: 2,
		SystemPrompt:    "system",
	})
	if err != nil {
		t.Fatalf("NewResponder: %v", err)
	}
	r.now = func() time.Time { return now }

	send := func(id, user string) {
		r.HandleMessage(context.Background(), "BOT1", IncomingMessage{
			ID: id, ChannelID: "CH1", AuthorID: user, AuthorUsername: user,
			Content: "<@BOT1> cek XAUUSD", Mentions: []string{"BOT1"},
		})
	}

	// User A: 2 pesan lolos, pesan ke-3 kena batas per-user (reply teks 1x).
	send("m1", "UA")
	now = now.Add(2 * time.Second)
	send("m2", "UA")
	now = now.Add(2 * time.Second)
	send("m3", "UA")
	if len(llm.calls) != 2 {
		t.Fatalf("expected 2 LLM calls untuk UA, got %d", len(llm.calls))
	}
	if len(api.replies) != 3 || !strings.Contains(api.replies[2], "12:00 WIB") || !strings.Contains(api.replies[2], "2 pertanyaanmu") {
		t.Fatalf("balasan batas per-user tidak sesuai: %v", api.replies)
	}

	// User A mention lagi di sesi sama -> tidak spam teks, cukup reaction ⏳.
	now = now.Add(2 * time.Second)
	send("m4", "UA")
	if len(api.replies) != 3 || len(api.reactions) != 1 || api.reactions[0] != queueWaitingReaction {
		t.Fatalf("expected reaction ⏳ tanpa spam teks: replies=%d reactions=%v", len(api.replies), api.reactions)
	}

	// User B masih bisa masuk 1 pesan (total channel jadi 3/3).
	send("m5", "UB")
	if len(llm.calls) != 3 {
		t.Fatalf("UB seharusnya tetap dilayani (slot channel ke-3), got %d", len(llm.calls))
	}

	// User C kena limit channel -> dapat reply teks 1x dengan jam buka 12:00 WIB.
	send("m6", "UC")
	if len(llm.calls) != 3 {
		t.Fatalf("UC tidak boleh memanggil LLM saat kuota channel habis")
	}
	if len(api.replies) != 5 || !strings.Contains(api.replies[4], "12:00 WIB") || !strings.Contains(api.replies[4], "3 pesan") {
		t.Fatalf("balasan batas channel tidak sesuai: %v", api.replies)
	}

	// User D mention 30 detik kemudian (masih dalam throttle 3 menit) -> hanya reaction ⏳.
	now = now.Add(30 * time.Second)
	send("m7", "UD")
	if len(api.replies) != 5 || len(api.reactions) != 2 || api.reactions[1] != queueWaitingReaction {
		t.Fatalf("throttle notice channel gagal: replies=%d reactions=%v", len(api.replies), api.reactions)
	}

	// Lewat 3 menit -> User E mendapat notice teks lagi.
	now = now.Add(3 * time.Minute)
	send("m8", "UE")
	if len(api.replies) != 6 {
		t.Fatalf("setelah 3 menit seharusnya kirim notice teks lagi, got %d", len(api.replies))
	}

	// Lewat 5 jam -> window reset otomatis, User A bisa bertanya lagi.
	now = now.Add(5 * time.Hour)
	send("m9", "UA")
	if len(llm.calls) != 4 {
		t.Fatalf("setelah 5 jam sesi seharusnya reset dan memanggil LLM, got %d", len(llm.calls))
	}

	// Snapshot real-time untuk panel Admin harus mencerminkan sesi aktif baru (1/3, 1 user aktif).
	snap := r.SessionQuotaSnapshot(context.Background())
	if !snap.BotActive || !snap.WindowActive || snap.WindowUsed != 1 || snap.WindowRemaining != 2 || snap.ActiveUsers != 1 {
		t.Fatalf("snapshot sesi aktif tidak sesuai: %+v", snap)
	}
	if snap.RemainingSeconds <= 0 || snap.WindowEndsWIB == "" {
		t.Fatalf("snapshot waktu reset kosong: %+v", snap)
	}

	// Setelah sesi selesai tanpa pesan baru, snapshot kembali idle (0/3).
	now = now.Add(5*time.Hour + time.Second)
	idleSnap := r.SessionQuotaSnapshot(context.Background())
	if idleSnap.WindowActive || idleSnap.WindowUsed != 0 || idleSnap.WindowRemaining != 3 || idleSnap.ActiveUsers != 0 {
		t.Fatalf("snapshot idle tidak sesuai: %+v", idleSnap)
	}
}

func TestSanitizePublicSignalText_ReplacesInternalEnums(t *testing.T) {
	in := `{"condition":"-CISD KONDISI_3","note":"valid KONDISI_1 dan kondisi_2"}`
	got := sanitizePublicSignalText(in)
	if strings.Contains(got, "KONDISI_") || strings.Contains(got, "kondisi_") {
		t.Fatalf("enum internal masih bocor: %s", got)
	}
	if !strings.Contains(got, "Model 3") || !strings.Contains(got, "Model 1") || !strings.Contains(got, "Model 2") {
		t.Fatalf("terjemahan enum tidak sesuai: %s", got)
	}
}

func TestResponder_SessionQuotaPersistsAcrossRestart(t *testing.T) {
	var savedRaw string
	api := &fakeDiscordAPI{}
	llm := &fakeLLM{reply: "Siap bro."}

	r1, err := NewResponder(api, nil, llm, testLogger(), Config{
		AllowedChannels: []string{"ch-1"},
		Cooldown:        time.Millisecond,
		WindowHours:     5,
		WindowLimit:     50,
		UserWindowLimit: 10,
		SystemPrompt:    "system",
		SaveSessionState: func(_ context.Context, raw string) error {
			savedRaw = raw
			return nil
		},
	})
	if err != nil {
		t.Fatalf("NewResponder r1: %v", err)
	}

	r1.HandleMessage(context.Background(), "BOT1", IncomingMessage{
		ID: "m1", ChannelID: "ch-1", AuthorID: "U1", AuthorUsername: "user1",
		Content: "<@BOT1> cek 1", Mentions: []string{"BOT1"},
	})
	r1.HandleMessage(context.Background(), "BOT1", IncomingMessage{
		ID: "m2", ChannelID: "ch-1", AuthorID: "U2", AuthorUsername: "user2",
		Content: "<@BOT1> cek 2", Mentions: []string{"BOT1"},
	})

	if savedRaw == "" {
		t.Fatalf("snapshot sesi seharusnya tersimpan setelah konsumsi kuota")
	}
	snapBefore := r1.SessionQuotaSnapshot(context.Background())
	if snapBefore.WindowUsed != 2 || snapBefore.ActiveUsers != 2 {
		t.Fatalf("r1 snapshot salah: used=%d users=%d", snapBefore.WindowUsed, snapBefore.ActiveUsers)
	}

	// Tambahkan satu channel kedaluwarsa ke snapshot untuk memastikan tidak ikut dipulihkan.
	var parsed discord.AISessionStateSnapshot
	if err := json.Unmarshal([]byte(savedRaw), &parsed); err != nil {
		t.Fatalf("unmarshal snapshot: %v", err)
	}
	parsed.Channels["ch-expired"] = discord.AISessionChannelState{
		StartedAt: time.Now().UTC().Add(-10 * time.Hour).Format(time.RFC3339),
		EndsAt:    time.Now().UTC().Add(-5 * time.Hour).Format(time.RFC3339),
		Used:      99,
		UserUsed:  map[string]int{"U9": 99},
	}
	withExpired, _ := json.Marshal(parsed)

	// Simulasi restart runner: buat Responder baru dari snapshot yang sama.
	r2, err := NewResponder(api, nil, llm, testLogger(), Config{
		AllowedChannels: []string{"ch-1"},
		Cooldown:        time.Millisecond,
		WindowHours:     5,
		WindowLimit:     50,
		UserWindowLimit: 10,
		SystemPrompt:    "system",
		LoadSessionState: func(_ context.Context) (string, error) {
			return string(withExpired), nil
		},
		SaveSessionState: func(_ context.Context, raw string) error {
			savedRaw = raw
			return nil
		},
	})
	if err != nil {
		t.Fatalf("NewResponder r2: %v", err)
	}

	snapAfter := r2.SessionQuotaSnapshot(context.Background())
	if !snapAfter.WindowActive || snapAfter.WindowUsed != 2 || snapAfter.ActiveUsers != 2 {
		t.Fatalf("r2 gagal pulihkan kuota aktif (dan buang yang expired): %+v", snapAfter)
	}
	if snapAfter.WindowEndsAt != snapBefore.WindowEndsAt {
		t.Fatalf("window_ends_at berubah setelah restart: before=%s after=%s", snapBefore.WindowEndsAt, snapAfter.WindowEndsAt)
	}

	// Pesan baru dari U1 harus melanjutkan counter ke 3 dengan active_users tetap 2.
	r2.HandleMessage(context.Background(), "BOT1", IncomingMessage{
		ID: "m3", ChannelID: "ch-1", AuthorID: "U1", AuthorUsername: "user1",
		Content: "<@BOT1> cek 3", Mentions: []string{"BOT1"},
	})
	snapFinal := r2.SessionQuotaSnapshot(context.Background())
	if snapFinal.WindowUsed != 3 || snapFinal.ActiveUsers != 2 {
		t.Fatalf("counter setelah restart tidak berlanjut benar: %+v", snapFinal)
	}
}
