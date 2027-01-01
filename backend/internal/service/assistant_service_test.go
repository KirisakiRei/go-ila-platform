package service

import (
	"context"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/glebarez/sqlite"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"

	"ila/backend/internal/assistant"
	"ila/backend/internal/dto"
	"ila/backend/internal/model"
	"ila/backend/internal/repository"
)

type stubAssistantLLM struct {
	streamFn   func(round int, req assistant.ChatRequest, onDelta func(string) error) (*assistant.ChatResult, error)
	completeFn func(req assistant.ChatRequest) (*assistant.ChatResult, error)
	rounds     int
}

func (s *stubAssistantLLM) Complete(_ context.Context, req assistant.ChatRequest) (*assistant.ChatResult, error) {
	if s.completeFn != nil {
		return s.completeFn(req)
	}
	return &assistant.ChatResult{Content: `{"rolling_summary":"Ringkas","user_memory":"- Memori"}`}, nil
}

func (s *stubAssistantLLM) Stream(_ context.Context, req assistant.ChatRequest, onDelta func(string) error) (*assistant.ChatResult, error) {
	s.rounds++
	return s.streamFn(s.rounds, req, onDelta)
}

type stubAssistantAccounts struct {
	added string
}

func (s *stubAssistantAccounts) List(_ context.Context, _ string) ([]dto.AccountResponse, error) {
	return nil, nil
}
func (s *stubAssistantAccounts) ListSubscriptions(_ context.Context, _ string) ([]dto.SubscriptionResponse, error) {
	return nil, nil
}
func (s *stubAssistantAccounts) Subscribe(_ context.Context, _ string, req dto.CreateSubscriptionRequest) (*dto.SubscriptionResponse, error) {
	s.added = req.Symbol
	return &dto.SubscriptionResponse{ID: "sub-1", Symbol: req.Symbol, IsActive: true}, nil
}
func (s *stubAssistantAccounts) Unsubscribe(_ context.Context, _, _ string) error { return nil }

func openAssistantSvcTestDB(t *testing.T) *gorm.DB {
	t.Helper()
	db, err := gorm.Open(sqlite.Open("file::memory:?cache=shared"), &gorm.Config{
		Logger: logger.Discard,
	})
	if err != nil {
		t.Fatalf("sqlite error: %v", err)
	}
	if err := db.AutoMigrate(&model.AISession{}, &model.AIMessage{}, &model.AIUserMemory{}, &model.AIQuotaWindow{}); err != nil {
		t.Fatalf("migrate error: %v", err)
	}
	return db
}

func TestAssistantService_ToolCallStreamAndIdleCompact(t *testing.T) {
	ctx := context.Background()
	db := openAssistantSvcTestDB(t)
	repo := repository.NewAssistantRepository(db)

	now := time.Date(2026, 11, 23, 10, 0, 0, 0, time.UTC)
	acc := &stubAssistantAccounts{}
	llm := &stubAssistantLLM{
		streamFn: func(round int, req assistant.ChatRequest, onDelta func(string) error) (*assistant.ChatResult, error) {
			if round == 1 {
				return &assistant.ChatResult{
					ToolCalls: []assistant.ToolCall{{
						ID:       "tc_1",
						Type:     "function",
						Function: assistant.ToolCallFunction{Name: "subscribe_pair", Arguments: `{"symbol":"USDJPY"}`},
					}},
				}, nil
			}
			_ = onDelta("USDJPY ")
			_ = onDelta("sudah dipantau.")
			return &assistant.ChatResult{Content: "USDJPY sudah dipantau."}, nil
		},
	}

	svc := NewAssistantService(AssistantServiceDeps{
		Enabled: true,
		Model:   "test-model",
		Repo:    repo,
		LLM:     llm,
		Tools:   assistant.ToolDeps{Accounts: acc},
		CompactOpts: assistant.CompactionOptions{
			IdleAfter:   2 * time.Hour,
			MaxMessages: 20,
			MaxChars:    24000,
			KeepRecent:  8,
		},
		Clock: func() time.Time { return now },
	})

	var events []assistant.StreamEvent
	err := svc.ChatStream(ctx, "user-1", "Pantau USDJPY", func(ev assistant.StreamEvent) error {
		events = append(events, ev)
		return nil
	})
	if err != nil {
		t.Fatalf("ChatStream error: %v", err)
	}
	if acc.added != "USDJPY" {
		t.Fatalf("subscribe_pair tidak tereksekusi: %q", acc.added)
	}

	var types []string
	for _, ev := range events {
		types = append(types, ev.Type)
	}
	joined := strings.Join(types, ",")
	for _, expected := range []string{"status", "tool_start", "tool_done", "action_applied", "delta", "done"} {
		if !strings.Contains(joined, expected) {
			t.Fatalf("event %s tidak muncul pada stream: %s", expected, joined)
		}
	}

	// Majukan waktu > 2 jam untuk memicu idle compaction otomatis di chat berikutnya.
	now = now.Add(3 * time.Hour)
	llm.rounds = 0
	var sawSystemSummary bool
	llm.streamFn = func(_ int, req assistant.ChatRequest, onDelta func(string) error) (*assistant.ChatResult, error) {
		sawSystemSummary = strings.Contains(req.Messages[0].Content, "[RINGKASAN SESI SEBELUMNYA]") &&
			strings.Contains(req.Messages[0].Content, "Ringkas")
		_ = onDelta("Siap!")
		return &assistant.ChatResult{Content: "Siap!"}, nil
	}

	var events2 []assistant.StreamEvent
	err = svc.ChatStream(ctx, "user-1", "Lanjut bahas", func(ev assistant.StreamEvent) error {
		events2 = append(events2, ev)
		return nil
	})
	if err != nil {
		t.Fatalf("ChatStream kedua error: %v", err)
	}
	if !sawSystemSummary {
		t.Fatalf("rolling_summary tidak disuntikkan ke system prompt setelah idle compaction")
	}
	var doneEv assistant.StreamEvent
	for _, ev := range events2 {
		if ev.Type == "done" {
			doneEv = ev
		}
	}
	if !doneEv.Compact {
		t.Fatalf("expected done.Compact=true after idle compaction")
	}

	view, err := svc.GetSession(ctx, "user-1", 0, 20)
	if err != nil {
		t.Fatalf("GetSession error: %v", err)
	}
	if len(view.Messages) != 4 {
		t.Fatalf("riwayat tampilan diharapkan tetap menyimpan 4 pesan user+assistant, dapat %d", len(view.Messages))
	}
	if view.CompactedBeforeSeq == 0 {
		t.Fatalf("CompactedBeforeSeq harus > 0")
	}
}

func TestAssistantService_RecoversFromLeakedDSMLAndClearsToolCallContent(t *testing.T) {
	ctx := context.Background()
	db := openAssistantSvcTestDB(t)
	repo := repository.NewAssistantRepository(db)

	now := time.Date(2026, 12, 19, 10, 0, 0, 0, time.UTC)
	var seenToolHistoryContent string
	llm := &stubAssistantLLM{
		streamFn: func(round int, req assistant.ChatRequest, onDelta func(string) error) (*assistant.ChatResult, error) {
			switch round {
			case 1:
				// Ronde tool-call dengan teks/DSML kotor: tidak boleh diteruskan ke history.
				return &assistant.ChatResult{
					Content: `<｜DSML｜function_calls><｜DSML｜invoke name="subscribe_pair"></｜DSML｜invoke></｜DSML｜function_calls>`,
					ToolCalls: []assistant.ToolCall{{
						ID:       "tc_dsml",
						Type:     "function",
						Function: assistant.ToolCallFunction{Name: "subscribe_pair", Arguments: `{"symbol":"XAUUSD"}`},
					}},
					MarkupLeaked: true,
				}, nil
			case 2:
				for _, m := range req.Messages {
					if m.Role == "assistant" && len(m.ToolCalls) > 0 {
						seenToolHistoryContent = m.Content
					}
				}
				// Ronde 2 hanya bocor DSML -> setelah sanitasi kosong -> wajib picu recovery retry.
				return &assistant.ChatResult{
					Content:      "<｜DSML｜function_calls><｜DSML｜invoke name=\"get_signals\"></｜DSML｜invoke></｜DSML｜function_calls>",
					FinishReason: "stop",
					MarkupLeaked: true,
				}, nil
			default:
				// Recovery retry berhasil menghasilkan jawaban bersih.
				_ = onDelta("XAUUSD sudah dipantau.")
				return &assistant.ChatResult{
					Content:      "XAUUSD sudah dipantau.",
					FinishReason: "stop",
				}, nil
			}
		},
	}

	svc := NewAssistantService(AssistantServiceDeps{
		Enabled: true,
		Model:   "deepseek/deepseek-v4.1-flash",
		Repo:    repo,
		LLM:     llm,
		Tools:   assistant.ToolDeps{Accounts: &stubAssistantAccounts{}},
		Clock:   func() time.Time { return now },
	})

	var streamed strings.Builder
	if err := svc.ChatStream(ctx, "user-dsml", "Pantau XAUUSD", func(ev assistant.StreamEvent) error {
		if ev.Type == "delta" {
			streamed.WriteString(ev.Text)
		}
		return nil
	}); err != nil {
		t.Fatalf("ChatStream harus pulih lewat recovery retry, dapat error: %v", err)
	}
	if seenToolHistoryContent != "" {
		t.Fatalf("Content pada pesan assistant tool-call harus dikosongkan, dapat: %q", seenToolHistoryContent)
	}
	if streamed.String() != "XAUUSD sudah dipantau." {
		t.Fatalf("stream output tidak sesuai: %q", streamed.String())
	}
}

func TestAssistantService_ReturnsEmptyErrorWhenRecoveryStillLeaks(t *testing.T) {
	ctx := context.Background()
	db := openAssistantSvcTestDB(t)
	repo := repository.NewAssistantRepository(db)

	llm := &stubAssistantLLM{
		streamFn: func(_ int, _ assistant.ChatRequest, _ func(string) error) (*assistant.ChatResult, error) {
			return &assistant.ChatResult{
				Content:      "<think>masih mikir sampai habis token",
				FinishReason: "length",
				MarkupLeaked: true,
			}, nil
		},
	}

	svc := NewAssistantService(AssistantServiceDeps{
		Enabled: true,
		Model:   "deepseek/deepseek-v4.1-flash",
		Repo:    repo,
		LLM:     llm,
		Clock:   func() time.Time { return time.Date(2026, 12, 19, 10, 0, 0, 0, time.UTC) },
	})

	err := svc.ChatStream(ctx, "user-empty", "Cek setup", func(assistant.StreamEvent) error { return nil })
	if !errors.Is(err, ErrAssistantEmptyResponse) {
		t.Fatalf("diharapkan ErrAssistantEmptyResponse, dapat: %v", err)
	}
}

func TestAssistantService_HardRejectsDSMLEvenWithResidualTextAndFlattensRetry(t *testing.T) {
	ctx := context.Background()
	db := openAssistantSvcTestDB(t)
	repo := repository.NewAssistantRepository(db)

	var retryHadToolMsg bool
	var retryHadFlattenedData bool
	llm := &stubAssistantLLM{
		streamFn: func(round int, req assistant.ChatRequest, _ func(string) error) (*assistant.ChatResult, error) {
			switch round {
			case 1:
				return &assistant.ChatResult{
					ToolCalls: []assistant.ToolCall{{
						ID:       "tc_1",
						Type:     "function",
						Function: assistant.ToolCallFunction{Name: "subscribe_pair", Arguments: `{"symbol":"XAUUSD"}`},
					}},
				}, nil
			case 2:
				// DSML bocor dengan teks sisa pendek ("2026 15") -> wajib hard-reject & masuk recovery.
				return &assistant.ChatResult{
					Content:      "2026 15",
					FinishReason: "stop",
					MarkupLeaked: true,
					DSMLLeaked:   true,
				}, nil
			default:
				for _, m := range req.Messages {
					if m.Role == "tool" || len(m.ToolCalls) > 0 {
						retryHadToolMsg = true
					}
					if m.Role == "user" && strings.Contains(m.Content, "[DATA_TOOL_FINAL_SUDAH_LENGKAP]") {
						retryHadFlattenedData = true
					}
				}
				// Recovery masih DSML -> wajib return ErrAssistantEmptyResponse agar kuota di-refund.
				return &assistant.ChatResult{
					Content:      "masih sampah",
					FinishReason: "stop",
					MarkupLeaked: true,
					DSMLLeaked:   true,
				}, nil
			}
		},
	}

	svc := NewAssistantService(AssistantServiceDeps{
		Enabled: true,
		Model:   "deepseek/deepseek-v4.1-flash",
		Repo:    repo,
		LLM:     llm,
		Tools:   assistant.ToolDeps{Accounts: &stubAssistantAccounts{}},
		Clock:   func() time.Time { return time.Date(2026, 12, 19, 10, 0, 0, 0, time.UTC) },
	})

	err := svc.ChatStream(ctx, "user-dsml-hard", "Pantau XAUUSD", func(assistant.StreamEvent) error { return nil })
	if !errors.Is(err, ErrAssistantEmptyResponse) {
		t.Fatalf("diharapkan ErrAssistantEmptyResponse saat DSML tetap bocor, dapat: %v", err)
	}
	if retryHadToolMsg {
		t.Fatalf("recovery retry tidak boleh masih membawa blok tool/ToolCalls mentah")
	}
	if !retryHadFlattenedData {
		t.Fatalf("recovery retry harus berisi [DATA_TOOL_FINAL_SUDAH_LENGKAP]")
	}
}
