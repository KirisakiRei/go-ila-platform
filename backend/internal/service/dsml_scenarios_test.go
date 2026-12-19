package service

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"ila/backend/internal/assistant"
	"ila/backend/internal/model"
	"ila/backend/internal/repository"
	"ila/backend/internal/timezone"
)

type basicTierUserFinder struct{}

func (basicTierUserFinder) FindByID(_ context.Context, id string) (*model.User, error) {
	return &model.User{
		Base: model.Base{ID: id},
		Role: "user",
		Tier: model.TierBasic,
	}, nil
}

// TestDSMLScenarios_081To092 menjalankan 12 skenario uji (S081-S092) untuk
// Dashboard AssistantService: DSML hard-reject, quota refund, DB cleanliness,
// round-5 tool flattening, dan integrasi CommandCode NDJSON real.
func TestDSMLScenarios_081To092(t *testing.T) {
	now := time.Date(2026, 12, 19, 14, 30, 0, 0, time.UTC)
	dayKey := timezone.DayKey(now)
	basicLimit := model.DefaultTierAIDailyQuota(model.TierBasic)

	openDBWithQuota := func(t *testing.T) (repository.AssistantRepository, func(userID string) int) {
		t.Helper()
		db := openAssistantSvcTestDB(t)
		if err := db.AutoMigrate(&model.AIQuota{}); err != nil {
			t.Fatalf("migrate quota: %v", err)
		}
		repo := repository.NewAssistantRepository(db)
		getUsed := func(uid string) int {
			rem, err := repo.RemainingDailyQuota(context.Background(), uid, dayKey, basicLimit)
			if err != nil {
				t.Fatalf("RemainingDailyQuota: %v", err)
			}
			return basicLimit - rem
		}
		return repo, getUsed
	}

	quotaTools := func() assistant.ToolDeps {
		return assistant.ToolDeps{
			Accounts: &stubAssistantAccounts{},
			Users:    basicTierUserFinder{},
		}
	}

	t.Run("S081_dashboard_think_normal_succeeds_and_consumes_quota", func(t *testing.T) {
		repo, getUsed := openDBWithQuota(t)
		llm := &stubAssistantLLM{
			streamFn: func(_ int, _ assistant.ChatRequest, onDelta func(string) error) (*assistant.ChatResult, error) {
				_ = onDelta("Setup XAUUSD valid.")
				return &assistant.ChatResult{Content: "<think>cek</think>Setup XAUUSD valid.", MarkupLeaked: true, DSMLLeaked: false}, nil
			},
		}
		svc := NewAssistantService(AssistantServiceDeps{
			Enabled: true, Model: "deepseek/deepseek-v4.1-flash", Repo: repo, LLM: llm,
			Tools: quotaTools(), Clock: func() time.Time { return now },
		})
		if err := svc.ChatStream(context.Background(), "u81", "cek", func(assistant.StreamEvent) error { return nil }); err != nil {
			t.Fatalf("err=%v", err)
		}
		if getUsed("u81") != 1 {
			t.Fatalf("kuota harus terpakai 1, dapat %d", getUsed("u81"))
		}
	})

	t.Run("S082_dashboard_round1_pure_dsml_recovers_flattened", func(t *testing.T) {
		repo, getUsed := openDBWithQuota(t)
		llm := &stubAssistantLLM{
			streamFn: func(round int, _ assistant.ChatRequest, onDelta func(string) error) (*assistant.ChatResult, error) {
				if round == 1 {
					return &assistant.ChatResult{Content: "", MarkupLeaked: true, DSMLLeaked: true}, nil
				}
				_ = onDelta("Jawaban bersih.")
				return &assistant.ChatResult{Content: "Jawaban bersih."}, nil
			},
		}
		svc := NewAssistantService(AssistantServiceDeps{
			Enabled: true, Model: "deepseek/deepseek-v4.1-flash", Repo: repo, LLM: llm,
			Tools: quotaTools(), Clock: func() time.Time { return now },
		})
		var out strings.Builder
		if err := svc.ChatStream(context.Background(), "u82", "cek", func(ev assistant.StreamEvent) error {
			if ev.Type == "delta" {
				out.WriteString(ev.Text)
			}
			return nil
		}); err != nil {
			t.Fatalf("err=%v", err)
		}
		if out.String() != "Jawaban bersih." || getUsed("u82") != 1 {
			t.Fatalf("out=%q quota=%d", out.String(), getUsed("u82"))
		}
	})

	t.Run("S083_dashboard_round1_dsml_with_residual_recovers_without_leaking_residual", func(t *testing.T) {
		repo, _ := openDBWithQuota(t)
		llm := &stubAssistantLLM{
			streamFn: func(round int, _ assistant.ChatRequest, onDelta func(string) error) (*assistant.ChatResult, error) {
				if round == 1 {
					return &assistant.ChatResult{Content: "2026 15", MarkupLeaked: true, DSMLLeaked: true}, nil
				}
				_ = onDelta("Bersih total.")
				return &assistant.ChatResult{Content: "Bersih total."}, nil
			},
		}
		svc := NewAssistantService(AssistantServiceDeps{
			Enabled: true, Model: "deepseek/deepseek-v4.1-flash", Repo: repo, LLM: llm,
			Clock: func() time.Time { return now },
		})
		var out strings.Builder
		if err := svc.ChatStream(context.Background(), "u83", "cek", func(ev assistant.StreamEvent) error {
			if ev.Type == "delta" {
				out.WriteString(ev.Text)
			}
			return nil
		}); err != nil {
			t.Fatalf("err=%v", err)
		}
		if out.String() != "Bersih total." {
			t.Fatalf("sisa DSML ikut bocor: %q", out.String())
		}
	})

	t.Run("S084_dashboard_double_dsml_refunds_quota_and_keeps_db_clean", func(t *testing.T) {
		repo, getUsed := openDBWithQuota(t)
		llm := &stubAssistantLLM{
			streamFn: func(_ int, _ assistant.ChatRequest, _ func(string) error) (*assistant.ChatResult, error) {
				return &assistant.ChatResult{Content: "2026 15", MarkupLeaked: true, DSMLLeaked: true}, nil
			},
		}
		svc := NewAssistantService(AssistantServiceDeps{
			Enabled: true, Model: "deepseek/deepseek-v4.1-flash", Repo: repo, LLM: llm,
			Tools: quotaTools(), Clock: func() time.Time { return now },
		})
		err := svc.ChatStream(context.Background(), "u84", "cek", func(assistant.StreamEvent) error { return nil })
		if !errors.Is(err, ErrAssistantEmptyResponse) {
			t.Fatalf("harus ErrAssistantEmptyResponse, dapat: %v", err)
		}
		if getUsed("u84") != 0 {
			t.Fatalf("kuota harus di-refund ke 0, dapat %d", getUsed("u84"))
		}
		sess, _ := repo.GetOrCreateSession(context.Background(), "u84")
		msgs, _, _ := repo.ListDisplayMessages(context.Background(), sess.ID, 0, 20)
		if len(msgs) != 0 {
			t.Fatalf("DB harus bersih (0 pesan), dapat %d", len(msgs))
		}
	})

	t.Run("S085_dashboard_dsml_mid_stream_aborts_immediately_and_refunds", func(t *testing.T) {
		repo, getUsed := openDBWithQuota(t)
		llm := &stubAssistantLLM{
			streamFn: func(round int, _ assistant.ChatRequest, onDelta func(string) error) (*assistant.ChatResult, error) {
				if round > 1 {
					t.Fatalf("tidak boleh retry ketika delta sudah terlanjur dikirim ke browser")
				}
				_ = onDelta("Sebentar saya cek ")
				return &assistant.ChatResult{Content: "Sebentar saya cek ", MarkupLeaked: true, DSMLLeaked: true}, nil
			},
		}
		svc := NewAssistantService(AssistantServiceDeps{
			Enabled: true, Model: "deepseek/deepseek-v4.1-flash", Repo: repo, LLM: llm,
			Tools: quotaTools(), Clock: func() time.Time { return now },
		})
		err := svc.ChatStream(context.Background(), "u85", "cek", func(assistant.StreamEvent) error { return nil })
		if !errors.Is(err, ErrAssistantEmptyResponse) || getUsed("u85") != 0 {
			t.Fatalf("mid-stream DSML gagal abort/refund: err=%v quota=%d", err, getUsed("u85"))
		}
	})

	t.Run("S086_dashboard_round5_flattens_tool_context_and_disables_tools", func(t *testing.T) {
		repo, _ := openDBWithQuota(t)
		var r5Tools int
		var r5HasToolMsg bool
		var r5HasFlattened bool
		llm := &stubAssistantLLM{
			streamFn: func(round int, req assistant.ChatRequest, onDelta func(string) error) (*assistant.ChatResult, error) {
				if round < maxAssistantToolRounds {
					return &assistant.ChatResult{
						ToolCalls: []assistant.ToolCall{{ID: fmt.Sprintf("tc_%d", round), Type: "function", Function: assistant.ToolCallFunction{Name: "subscribe_pair", Arguments: `{"symbol":"XAUUSD"}`}}},
					}, nil
				}
				r5Tools = len(req.Tools)
				for _, m := range req.Messages {
					if m.Role == "tool" || len(m.ToolCalls) > 0 {
						r5HasToolMsg = true
					}
					if m.Role == "user" && strings.Contains(m.Content, "[DATA_TOOL_FINAL_SUDAH_LENGKAP]") {
						r5HasFlattened = true
					}
				}
				_ = onDelta("Selesai di round 5.")
				return &assistant.ChatResult{Content: "Selesai di round 5."}, nil
			},
		}
		svc := NewAssistantService(AssistantServiceDeps{
			Enabled: true, Model: "deepseek/deepseek-v4.1-flash", Repo: repo, LLM: llm,
			Tools: assistant.ToolDeps{Accounts: &stubAssistantAccounts{}}, Clock: func() time.Time { return now },
		})
		if err := svc.ChatStream(context.Background(), "u86", "cek", func(assistant.StreamEvent) error { return nil }); err != nil {
			t.Fatalf("err=%v", err)
		}
		if r5Tools != 0 || r5HasToolMsg || !r5HasFlattened {
			t.Fatalf("round 5 flatten gagal: tools=%d hasToolMsg=%v hasFlattened=%v", r5Tools, r5HasToolMsg, r5HasFlattened)
		}
	})

	t.Run("S087_dashboard_all_rounds_tool_calls_returns_empty_error_and_refunds", func(t *testing.T) {
		repo, getUsed := openDBWithQuota(t)
		llm := &stubAssistantLLM{
			streamFn: func(round int, _ assistant.ChatRequest, _ func(string) error) (*assistant.ChatResult, error) {
				return &assistant.ChatResult{
					ToolCalls: []assistant.ToolCall{{ID: fmt.Sprintf("tc_%d", round), Type: "function", Function: assistant.ToolCallFunction{Name: "subscribe_pair", Arguments: `{"symbol":"XAUUSD"}`}}},
				}, nil
			},
		}
		svc := NewAssistantService(AssistantServiceDeps{
			Enabled: true, Model: "deepseek/deepseek-v4.1-flash", Repo: repo, LLM: llm,
			Tools: quotaTools(), Clock: func() time.Time { return now },
		})
		err := svc.ChatStream(context.Background(), "u87", "cek", func(assistant.StreamEvent) error { return nil })
		if !errors.Is(err, ErrAssistantEmptyResponse) || getUsed("u87") != 0 {
			t.Fatalf("loop tool-only harus return ErrAssistantEmptyResponse & refund, err=%v quota=%d", err, getUsed("u87"))
		}
	})

	t.Run("S088_dashboard_flattens_prior_db_tool_history_on_round5", func(t *testing.T) {
		repo, _ := openDBWithQuota(t)
		sess, _ := repo.GetOrCreateSession(context.Background(), "u88")
		_, _ = repo.AppendMessages(context.Background(), sess.ID, "u88", now.Add(-time.Minute), []model.AIMessage{
			{Role: "user", Content: "turn 1", CreatedAt: now},
			{Role: "assistant", Content: "", ToolCallsJSON: `[{"id":"old","type":"function","function":{"name":"subscribe_pair","arguments":"{}"}}]`, CreatedAt: now},
			{Role: "tool", Content: `{"old":true}`, ToolCallID: "old", ToolName: "subscribe_pair", CreatedAt: now},
			{Role: "assistant", Content: "ok turn 1", CreatedAt: now},
		})
		llm := &stubAssistantLLM{
			streamFn: func(round int, req assistant.ChatRequest, onDelta func(string) error) (*assistant.ChatResult, error) {
				if round < maxAssistantToolRounds {
					return &assistant.ChatResult{ToolCalls: []assistant.ToolCall{{ID: fmt.Sprintf("n%d", round), Type: "function", Function: assistant.ToolCallFunction{Name: "subscribe_pair", Arguments: `{"symbol":"EURUSD"}`}}}}, nil
				}
				for _, m := range req.Messages {
					if m.Role == "tool" || len(m.ToolCalls) > 0 {
						t.Fatalf("tool history lama masih tersisa di R5: %+v", m)
					}
				}
				_ = onDelta("Bersih.")
				return &assistant.ChatResult{Content: "Bersih."}, nil
			},
		}
		svc := NewAssistantService(AssistantServiceDeps{
			Enabled: true, Model: "deepseek/deepseek-v4.1-flash", Repo: repo, LLM: llm,
			Tools: assistant.ToolDeps{Accounts: &stubAssistantAccounts{}}, Clock: func() time.Time { return now },
		})
		if err := svc.ChatStream(context.Background(), "u88", "turn 2", func(assistant.StreamEvent) error { return nil }); err != nil {
			t.Fatalf("err=%v", err)
		}
	})

	t.Run("S089_dashboard_e2e_real_commandcode_dsml_recovers", func(t *testing.T) {
		repo, _ := openDBWithQuota(t)
		var calls atomic.Int32
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.WriteHeader(http.StatusOK)
			switch calls.Add(1) {
			case 1:
				fmt.Fprintln(w, `{"type":"tool-call","toolCallId":"tc1","toolName":"subscribe_pair","input":{"symbol":"XAUUSD"}}`)
				fmt.Fprintln(w, `{"type":"finish","finishReason":"tool-calls"}`)
			case 2:
				fmt.Fprintln(w, `{"type":"text-delta","delta":"<｜DSML｜ calls> <｜DSML｜ parameter name=\"date_wib\">2026</｜DSML｜ parameter> <｜DSML｜ parameter>15</｜DSML｜ parameter>"}`)
				fmt.Fprintln(w, `{"type":"finish","finishReason":"stop"}`)
			default:
				fmt.Fprintln(w, `{"type":"text-delta","delta":"XAUUSD berhasil ditambahkan ke watchlist."}`)
				fmt.Fprintln(w, `{"type":"finish","finishReason":"stop"}`)
			}
		}))
		defer srv.Close()

		cc := assistant.NewCommandCodeClient(assistant.ClientConfig{BaseURL: srv.URL, APIKey: "k"})
		svc := NewAssistantService(AssistantServiceDeps{
			Enabled: true, Model: "deepseek/deepseek-v4.1-flash", Repo: repo, LLM: cc,
			Tools: assistant.ToolDeps{Accounts: &stubAssistantAccounts{}}, Clock: func() time.Time { return now },
		})
		var out strings.Builder
		if err := svc.ChatStream(context.Background(), "u89", "pantau xau", func(ev assistant.StreamEvent) error {
			if ev.Type == "delta" {
				out.WriteString(ev.Text)
			}
			return nil
		}); err != nil {
			t.Fatalf("err=%v", err)
		}
		if out.String() != "XAUUSD berhasil ditambahkan ke watchlist." {
			t.Fatalf("output E2E salah: %q", out.String())
		}
	})

	t.Run("S090_dashboard_e2e_real_commandcode_double_dsml_refunds", func(t *testing.T) {
		repo, getUsed := openDBWithQuota(t)
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.WriteHeader(http.StatusOK)
			fmt.Fprintln(w, `{"type":"text-delta","delta":"<｜DSML｜ calls><｜DSML｜ parameter>2026</｜DSML｜ parameter>"}`)
			fmt.Fprintln(w, `{"type":"finish","finishReason":"stop"}`)
		}))
		defer srv.Close()

		cc := assistant.NewCommandCodeClient(assistant.ClientConfig{BaseURL: srv.URL, APIKey: "k"})
		svc := NewAssistantService(AssistantServiceDeps{
			Enabled: true, Model: "deepseek/deepseek-v4.1-flash", Repo: repo, LLM: cc,
			Tools: quotaTools(), Clock: func() time.Time { return now },
		})
		var out strings.Builder
		err := svc.ChatStream(context.Background(), "u90", "cek", func(ev assistant.StreamEvent) error {
			if ev.Type == "delta" {
				out.WriteString(ev.Text)
			}
			return nil
		})
		if !errors.Is(err, ErrAssistantEmptyResponse) || out.String() != "" || getUsed("u90") != 0 {
			t.Fatalf("E2E double DSML gagal: err=%v out=%q quota=%d", err, out.String(), getUsed("u90"))
		}
	})

	t.Run("S091_dashboard_recovery_timeout_propagates_and_refunds", func(t *testing.T) {
		repo, getUsed := openDBWithQuota(t)
		llm := &stubAssistantLLM{
			streamFn: func(round int, _ assistant.ChatRequest, _ func(string) error) (*assistant.ChatResult, error) {
				if round == 1 {
					return &assistant.ChatResult{Content: "", MarkupLeaked: true, DSMLLeaked: true}, nil
				}
				return nil, context.DeadlineExceeded
			},
		}
		svc := NewAssistantService(AssistantServiceDeps{
			Enabled: true, Model: "deepseek/deepseek-v4.1-flash", Repo: repo, LLM: llm,
			Tools: quotaTools(), Clock: func() time.Time { return now },
		})
		err := svc.ChatStream(context.Background(), "u91", "cek", func(assistant.StreamEvent) error { return nil })
		if !errors.Is(err, context.DeadlineExceeded) || getUsed("u91") != 0 {
			t.Fatalf("recovery timeout gagal: err=%v quota=%d", err, getUsed("u91"))
		}
	})

	t.Run("S092_dashboard_recovery_empty_length_returns_empty_error_and_refunds", func(t *testing.T) {
		repo, getUsed := openDBWithQuota(t)
		llm := &stubAssistantLLM{
			streamFn: func(_ int, _ assistant.ChatRequest, _ func(string) error) (*assistant.ChatResult, error) {
				return &assistant.ChatResult{Content: "", FinishReason: "length"}, nil
			},
		}
		svc := NewAssistantService(AssistantServiceDeps{
			Enabled: true, Model: "deepseek/deepseek-v4.1-flash", Repo: repo, LLM: llm,
			Tools: quotaTools(), Clock: func() time.Time { return now },
		})
		err := svc.ChatStream(context.Background(), "u92", "cek", func(assistant.StreamEvent) error { return nil })
		if !errors.Is(err, ErrAssistantEmptyResponse) || getUsed("u92") != 0 {
			t.Fatalf("recovery empty gagal: err=%v quota=%d", err, getUsed("u92"))
		}
	})
}
