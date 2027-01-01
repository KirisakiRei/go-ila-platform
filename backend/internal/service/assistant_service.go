package service

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"strconv"
	"strings"
	"sync"
	"time"

	"ila/backend/internal/assistant"
	"ila/backend/internal/assistant/knowledge"
	"ila/backend/internal/model"
	"ila/backend/internal/repository"
	"ila/backend/internal/timezone"
	"ila/backend/pkg/apperror"
)

const maxAssistantToolRounds = 5

// ErrAssistantEmptyResponse menandakan LLM gagal menghasilkan teks jawaban bersih
// (mis. kehabisan token karena reasoning atau output hanya berisi markup DSML/thinking).
var ErrAssistantEmptyResponse = errors.New("jawaban asisten kosong setelah pemulihan")

// AssistantQuotaError dikembalikan saat kuota bergulir 24 jam pengguna sudah habis,
// membawa timestamp reset agar handler SSE dapat meneruskannya ke UI.
type AssistantQuotaError struct {
	Limit    int
	ResetsAt time.Time
	Message  string
}

func (e *AssistantQuotaError) Error() string {
	return fmt.Sprintf("%s: %s", apperror.ErrTooManyRequests.Error(), e.Message)
}

func (e *AssistantQuotaError) Unwrap() error {
	return apperror.ErrTooManyRequests
}

// AssistantMessageView adalah format satu pesan chat untuk frontend.
type AssistantMessageView struct {
	ID        string                   `json:"id"`
	Seq       int64                    `json:"seq"`
	Role      string                   `json:"role"`
	Content   string                   `json:"content"`
	ToolsUsed []assistant.UsedToolMeta `json:"tools_used,omitempty"`
	CreatedAt time.Time                `json:"created_at"`
}

// AssistantSessionView adalah ringkasan sesi tunggal ILA AI untuk user.
type AssistantSessionView struct {
	Enabled             bool                   `json:"enabled"`
	Allowed             bool                   `json:"allowed"`
	LockedReason        string                 `json:"locked_reason,omitempty"`
	DailyQuotaLimit     int                    `json:"daily_quota_limit"`
	DailyQuotaUsed      int                    `json:"daily_quota_used"`
	DailyQuotaRemaining int                    `json:"daily_quota_remaining"`
	QuotaExhausted      bool                   `json:"quota_exhausted"`
	QuotaResetsAt       *time.Time             `json:"quota_resets_at,omitempty"`
	SessionID           string                 `json:"session_id,omitempty"`
	LastMessageAt       *time.Time             `json:"last_message_at,omitempty"`
	LastCompactedAt     *time.Time             `json:"last_compacted_at,omitempty"`
	CompactedBeforeSeq  int64                  `json:"compacted_before_seq"`
	ActiveMessageCount  int64                  `json:"active_message_count"`
	HasSummary          bool                   `json:"has_summary"`
	HasMore             bool                   `json:"has_more"`
	Messages            []AssistantMessageView `json:"messages"`
}

// AssistantServiceDeps mengumpulkan seluruh dependensi ILA AI Assistant.
type AssistantServiceDeps struct {
	Enabled      bool
	Model        string
	CompactModel string
	Repo         repository.AssistantRepository
	LLM          assistant.LLMClient
	Tools        assistant.ToolDeps
	CompactOpts  assistant.CompactionOptions
	Logger       *slog.Logger
	Clock        func() time.Time
}

// AssistantService mengatur sesi tunggal, compaction, tool loop, vision, dan streaming ILA AI.
type AssistantService interface {
	Enabled() bool
	GetSession(ctx context.Context, userID string, beforeSeq int64, limit int) (*AssistantSessionView, error)
	CompactSession(ctx context.Context, userID string) (*AssistantSessionView, error)
	ChatStream(ctx context.Context, userID, userText string, emit func(assistant.StreamEvent) error) error
	ChatStreamWithImages(ctx context.Context, userID, userText string, images []assistant.ImagePart, emit func(assistant.StreamEvent) error) error
}

type assistantService struct {
	deps      AssistantServiceDeps
	userLocks sync.Map // map[string]*sync.Mutex
}

// NewAssistantService membuat layanan ILA AI.
func NewAssistantService(deps AssistantServiceDeps) AssistantService {
	if deps.Clock == nil {
		deps.Clock = func() time.Time { return time.Now().UTC() }
	}
	if deps.Logger == nil {
		deps.Logger = slog.Default()
	}
	if deps.CompactOpts.Model == "" {
		if strings.TrimSpace(deps.CompactModel) != "" {
			deps.CompactOpts.Model = strings.TrimSpace(deps.CompactModel)
		} else {
			deps.CompactOpts.Model = strings.TrimSpace(deps.Model)
		}
	}
	return &assistantService{deps: deps}
}

func (s *assistantService) Enabled() bool {
	return s.deps.Enabled && s.deps.LLM != nil && strings.TrimSpace(s.deps.Model) != ""
}

func (s *assistantService) lockUser(userID string) func() {
	val, _ := s.userLocks.LoadOrStore(userID, &sync.Mutex{})
	mu := val.(*sync.Mutex)
	mu.Lock()
	return mu.Unlock
}

type assistantAccess struct {
	Allowed    bool
	IsAdmin    bool
	Tier       string
	DailyLimit int
}

func (s *assistantService) accessFor(ctx context.Context, userID string) (assistantAccess, error) {
	if s.deps.Tools.Users == nil {
		return assistantAccess{Allowed: true, DailyLimit: 0}, nil
	}
	user, err := s.deps.Tools.Users.FindByID(ctx, userID)
	if err != nil {
		return assistantAccess{}, err
	}
	if user == nil {
		return assistantAccess{}, apperror.ErrNotFound
	}
	if user.Role == "admin" || user.Role == "superadmin" {
		return assistantAccess{Allowed: true, IsAdmin: true, Tier: model.TierPioneer, DailyLimit: 0}, nil
	}
	tier := effectiveTier(user, s.deps.Clock())
	allowed := model.DefaultTierReasonAI(tier)
	if s.deps.Tools.Features != nil {
		fallback := "false"
		if allowed {
			fallback = "true"
		}
		raw := strings.ToLower(strings.TrimSpace(s.deps.Tools.Features.Feature(ctx, tier, model.FeatureReasonAI, fallback)))
		allowed = raw == "true" || raw == "1"
	}
	limit := model.DefaultTierAIDailyQuota(tier)
	if s.deps.Tools.Features != nil {
		raw := strings.TrimSpace(s.deps.Tools.Features.Feature(ctx, tier, model.FeatureAIDailyQuota, strconv.Itoa(limit)))
		if parsed, parseErr := strconv.Atoi(raw); parseErr == nil && parsed >= 0 {
			limit = parsed
		}
	}
	if !allowed {
		limit = 0
	}
	return assistantAccess{Allowed: allowed, Tier: tier, DailyLimit: limit}, nil
}

func (s *assistantService) quotaView(ctx context.Context, userID string, access assistantAccess) repository.QuotaWindowStatus {
	if !access.Allowed {
		return repository.QuotaWindowStatus{Limit: 0, Used: 0, Remaining: 0, Exhausted: false}
	}
	if access.DailyLimit <= 0 {
		return repository.QuotaWindowStatus{Limit: 0, Used: 0, Remaining: -1, Exhausted: false}
	}
	status, err := s.deps.Repo.GetRollingQuota(ctx, userID, access.DailyLimit, s.deps.Clock())
	if err != nil {
		return repository.QuotaWindowStatus{
			Limit:     access.DailyLimit,
			Used:      0,
			Remaining: access.DailyLimit,
			Exhausted: false,
		}
	}
	return status
}

func (s *assistantService) GetSession(ctx context.Context, userID string, beforeSeq int64, limit int) (*AssistantSessionView, error) {
	if !s.Enabled() {
		return &AssistantSessionView{
			Enabled:  false,
			Allowed:  false,
			Messages: []AssistantMessageView{},
		}, nil
	}

	access, err := s.accessFor(ctx, userID)
	if err != nil {
		return nil, err
	}
	if !access.Allowed {
		return &AssistantSessionView{
			Enabled:             true,
			Allowed:             false,
			LockedReason:        "ILA AI tersedia mulai paket Basic ke atas. Silakan upgrade paket Anda.",
			DailyQuotaLimit:     0,
			DailyQuotaUsed:      0,
			DailyQuotaRemaining: 0,
			Messages:            []AssistantMessageView{},
		}, nil
	}

	sess, err := s.deps.Repo.GetOrCreateSession(ctx, userID)
	if err != nil {
		return nil, err
	}
	msgs, hasMore, err := s.deps.Repo.ListDisplayMessages(ctx, sess.ID, beforeSeq, limit)
	if err != nil {
		return nil, err
	}
	activeCount, err := s.deps.Repo.CountActiveMessages(ctx, sess.ID)
	if err != nil {
		return nil, err
	}
	qStatus := s.quotaView(ctx, userID, access)

	return &AssistantSessionView{
		Enabled:             true,
		Allowed:             true,
		DailyQuotaLimit:     qStatus.Limit,
		DailyQuotaUsed:      qStatus.Used,
		DailyQuotaRemaining: qStatus.Remaining,
		QuotaExhausted:      qStatus.Exhausted,
		QuotaResetsAt:       qStatus.ResetsAt,
		SessionID:           sess.ID,
		LastMessageAt:       sess.LastMessageAt,
		LastCompactedAt:     sess.LastCompactedAt,
		CompactedBeforeSeq:  sess.CompactedBeforeSeq,
		ActiveMessageCount:  activeCount,
		HasSummary:          strings.TrimSpace(sess.RollingSummary) != "",
		HasMore:             hasMore,
		Messages:            toAssistantMessageViews(msgs),
	}, nil
}

func (s *assistantService) CompactSession(ctx context.Context, userID string) (*AssistantSessionView, error) {
	if !s.Enabled() {
		return nil, fmt.Errorf("%w: asisten AI belum diaktifkan", apperror.ErrBadRequest)
	}
	access, err := s.accessFor(ctx, userID)
	if err != nil {
		return nil, err
	}
	if !access.Allowed {
		return nil, fmt.Errorf("%w: ILA AI hanya tersedia mulai paket Basic ke atas", apperror.ErrForbidden)
	}

	unlock := s.lockUser(userID)
	defer unlock()

	sess, err := s.deps.Repo.GetOrCreateSession(ctx, userID)
	if err != nil {
		return nil, err
	}
	active, err := s.deps.Repo.ListActiveMessages(ctx, sess.ID, 200)
	if err != nil {
		return nil, err
	}

	plan := assistant.PlanManualCompaction(active)
	if len(plan.ToFold) > 0 {
		mem, err := s.deps.Repo.GetUserMemory(ctx, userID)
		if err != nil {
			return nil, err
		}
		out, err := assistant.SummarizeSession(ctx, s.deps.LLM, s.deps.CompactOpts.Model, sess.RollingSummary, mem.MemoryMarkdown, plan.ToFold)
		if err != nil {
			return nil, fmt.Errorf("gagal meringkas sesi: %w", err)
		}
		if err := s.deps.Repo.ApplyCompaction(ctx, sess.ID, userID, plan.UpToSeq, out.RollingSummary, out.UserMemory, s.deps.Clock()); err != nil {
			return nil, err
		}
	}

	// Lepas lock sebentar sebelum membaca ulang view tidak wajib, tapi aman
	// langsung baca karena masih dalam kendali caller tunggal ini.
	sess, err = s.deps.Repo.GetOrCreateSession(ctx, userID)
	if err != nil {
		return nil, err
	}
	msgs, hasMore, err := s.deps.Repo.ListDisplayMessages(ctx, sess.ID, 0, 20)
	if err != nil {
		return nil, err
	}
	activeCount, err := s.deps.Repo.CountActiveMessages(ctx, sess.ID)
	if err != nil {
		return nil, err
	}

	qStatus := s.quotaView(ctx, userID, access)
	return &AssistantSessionView{
		Enabled:             true,
		Allowed:             true,
		DailyQuotaLimit:     qStatus.Limit,
		DailyQuotaUsed:      qStatus.Used,
		DailyQuotaRemaining: qStatus.Remaining,
		QuotaExhausted:      qStatus.Exhausted,
		QuotaResetsAt:       qStatus.ResetsAt,
		SessionID:           sess.ID,
		LastMessageAt:       sess.LastMessageAt,
		LastCompactedAt:     sess.LastCompactedAt,
		CompactedBeforeSeq:  sess.CompactedBeforeSeq,
		ActiveMessageCount:  activeCount,
		HasSummary:          strings.TrimSpace(sess.RollingSummary) != "",
		HasMore:             hasMore,
		Messages:            toAssistantMessageViews(msgs),
	}, nil
}

func (s *assistantService) ChatStream(ctx context.Context, userID, userText string, emit func(assistant.StreamEvent) error) error {
	return s.ChatStreamWithImages(ctx, userID, userText, nil, emit)
}

func (s *assistantService) ChatStreamWithImages(ctx context.Context, userID, userText string, images []assistant.ImagePart, emit func(assistant.StreamEvent) error) error {
	if !s.Enabled() {
		return fmt.Errorf("%w: ILA AI belum diaktifkan oleh admin", apperror.ErrBadRequest)
	}
	access, err := s.accessFor(ctx, userID)
	if err != nil {
		return err
	}
	if !access.Allowed {
		return fmt.Errorf("%w: ILA AI hanya tersedia mulai paket Basic ke atas. Silakan upgrade paket Anda", apperror.ErrForbidden)
	}
	preparedImages, imgErr := assistant.PrepareVisionImages(images)
	if imgErr != nil {
		return fmt.Errorf("%w: %s", apperror.ErrBadRequest, imgErr.Error())
	}

	userText = strings.TrimSpace(userText)
	if userText == "" && len(preparedImages) == 0 {
		return fmt.Errorf("%w: pesan wajib 1 sampai 2000 karakter", apperror.ErrBadRequest)
	}
	if len([]rune(userText)) > 2000 {
		return fmt.Errorf("%w: pesan wajib 1 sampai 2000 karakter", apperror.ErrBadRequest)
	}

	storedUserContent := userText
	llmPromptText := userText
	if len(preparedImages) > 0 {
		imgTag := fmt.Sprintf("[Lampiran: %d gambar chart]", len(preparedImages))
		if storedUserContent == "" {
			storedUserContent = imgTag
			llmPromptText = "Analisa chart pada gambar yang dilampirkan sesuai aturan New ILA 2.0."
		} else {
			storedUserContent = imgTag + "\n" + storedUserContent
		}
	}

	baseKnowledge, err := knowledge.BaseSystemPrompt()
	if err != nil {
		return err
	}

	unlock := s.lockUser(userID)
	defer unlock()

	now := s.deps.Clock()
	claimedQuota := false
	var claimedStatus repository.QuotaWindowStatus
	if access.DailyLimit > 0 {
		st, qErr := s.deps.Repo.ClaimRollingQuota(ctx, userID, access.DailyLimit, now)
		if qErr != nil {
			var qe *repository.QuotaExceededError
			if errors.As(qErr, &qe) {
				resetLabel := formatQuotaResetWIB(now, qe.ResetsAt)
				return &AssistantQuotaError{
					Limit:    qe.Limit,
					ResetsAt: qe.ResetsAt,
					Message:  fmt.Sprintf("Limit penggunaan ILA AI Anda saat ini sudah tercapai. Limit akan terbuka kembali %s.", resetLabel),
				}
			}
			if errors.Is(qErr, repository.ErrAIQuotaExceeded) {
				return &AssistantQuotaError{
					Limit:   access.DailyLimit,
					Message: "Limit penggunaan ILA AI Anda saat ini sudah tercapai. Silakan coba lagi setelah siklus 24 jam selesai.",
				}
			}
			return qErr
		}
		claimedQuota = true
		claimedStatus = st
	}
	committed := false
	defer func() {
		if claimedQuota && !committed {
			if refErr := s.deps.Repo.RefundRollingQuota(context.WithoutCancel(ctx), userID, now); refErr != nil {
				s.deps.Logger.Warn("gagal mengembalikan kuota chat AI", "user_id", userID, "error", refErr.Error())
			}
		}
	}()
	sess, err := s.deps.Repo.GetOrCreateSession(ctx, userID)
	if err != nil {
		return err
	}
	mem, err := s.deps.Repo.GetUserMemory(ctx, userID)
	if err != nil {
		return err
	}
	active, err := s.deps.Repo.ListActiveMessages(ctx, sess.ID, 200)
	if err != nil {
		return err
	}

	compacted := false
	plan := assistant.PlanCompaction(sess, active, now, s.deps.CompactOpts)
	if plan.Reason != assistant.CompactNone && len(plan.ToFold) > 0 {
		_ = emit(assistant.StreamEvent{
			Type:  "status",
			Stage: "compacting",
			Label: "Menyusun ringkasan konteks percakapan...",
		})
		out, compErr := assistant.SummarizeSession(ctx, s.deps.LLM, s.deps.CompactOpts.Model, sess.RollingSummary, mem.MemoryMarkdown, plan.ToFold)
		if compErr != nil {
			s.deps.Logger.Warn("compaction gagal, memakai jendela pesan terbaru",
				"user_id", userID, "reason", plan.Reason, "error", compErr.Error())
			active = fallbackRecentWindow(active, s.deps.CompactOpts.KeepRecent)
		} else {
			if applyErr := s.deps.Repo.ApplyCompaction(ctx, sess.ID, userID, plan.UpToSeq, out.RollingSummary, out.UserMemory, now); applyErr != nil {
				s.deps.Logger.Warn("menyimpan hasil compaction gagal", "user_id", userID, "error", applyErr.Error())
			} else {
				compacted = true
				sess.RollingSummary = out.RollingSummary
				mem.MemoryMarkdown = out.UserMemory
				var remaining []model.AIMessage
				for _, m := range active {
					if m.Seq > plan.UpToSeq {
						remaining = append(remaining, m)
					}
				}
				active = remaining
			}
		}
	}

	if err := emit(assistant.StreamEvent{
		Type:  "status",
		Stage: "thinking",
		Label: "Sedang berpikir...",
	}); err != nil {
		return err
	}

	sysPrompt := buildSystemPrompt(baseKnowledge, mem.MemoryMarkdown, sess.RollingSummary, now)
	llmMessages := make([]assistant.ChatMessage, 0, len(active)+10)
	llmMessages = append(llmMessages, assistant.ChatMessage{Role: "system", Content: sysPrompt})
	llmMessages = append(llmMessages, toLLMHistory(active)...)
	llmMessages = append(llmMessages, assistant.ChatMessage{
		Role:    "user",
		Content: wrapUntrustedUserMessage(llmPromptText),
		Images:  preparedImages,
	})

	pending := []model.AIMessage{
		{Role: "user", Content: storedUserContent, CreatedAt: now},
	}
	var usedTools []assistant.UsedToolMeta
	toolsSchema := assistant.ToolDefinitionsForRole(access.IsAdmin)
	temp := 0.2

	var finalAssistantContent string
	for round := 0; round < maxAssistantToolRounds; round++ {
		if ctx.Err() != nil {
			return ctx.Err()
		}

		// Pada putaran terakhir, matikan tool dan flatten hasil tool sebelumnya menjadi
		// teks biasa agar DeepSeek tidak memuntahkan markup DSML mentah ke stream.
		roundTools := toolsSchema
		reqMsgs := llmMessages
		if round == maxAssistantToolRounds-1 {
			roundTools = nil
			reqMsgs = assistant.FlattenToolContextForFinalRound(
				llmMessages,
				"Semua data tool di atas sudah final. Langsung berikan jawaban akhir yang ringkas dan jelas dalam bahasa Indonesia berdasarkan data tersebut. Dilarang memanggil tool dan dilarang menulis tag internal apa pun.",
			)
		}

		streamStarted := false
		roundStart := s.deps.Clock()
		res, err := s.deps.LLM.Stream(ctx, assistant.ChatRequest{
			Model:       s.deps.Model,
			Messages:    reqMsgs,
			Tools:       roundTools,
			Temperature: &temp,
			MaxTokens:   2048,
			SessionID:   sess.ID,
		}, func(delta string) error {
			if delta == "" {
				return nil
			}
			if !streamStarted {
				streamStarted = true
				if err := emit(assistant.StreamEvent{
					Type:  "status",
					Stage: "streaming",
					Label: "Menyusun jawaban...",
				}); err != nil {
					return err
				}
			}
			return emit(assistant.StreamEvent{Type: "delta", Text: delta})
		})
		if err != nil {
			s.deps.Logger.Warn("panggilan LLM asisten gagal",
				"evt", "assistant.llm_error",
				"user_id", userID,
				"session_id", sess.ID,
				"round", round+1,
				"model", s.deps.Model,
				"timeout", assistant.IsTimeoutError(err),
				"dur_ms", s.deps.Clock().Sub(roundStart).Milliseconds(),
				"error", err.Error(),
			)
			return err
		}

		cleanedContent, extraLeak, extraSample := assistant.SanitizeModelText(res.Content)
		dsmlLeaked := res.DSMLLeaked || assistant.ContainsDSMLMarkup(res.Content)
		markupLeaked := res.MarkupLeaked || extraLeak || dsmlLeaked
		leakedSample := res.LeakedSample
		if leakedSample == "" {
			leakedSample = extraSample
		}

		s.deps.Logger.Info("putaran LLM asisten selesai",
			"evt", "assistant.llm_round",
			"user_id", userID,
			"session_id", sess.ID,
			"round", round+1,
			"model", s.deps.Model,
			"finish_reason", res.FinishReason,
			"in_tok", res.Usage.InputTokens,
			"cached_in_tok", res.Usage.CachedInputTokens,
			"reason_tok", res.Usage.ReasoningTokens,
			"text_tok", res.Usage.TextTokens,
			"tool_calls", len(res.ToolCalls),
			"markup_leaked", markupLeaked,
			"dsml_leaked", dsmlLeaked,
			"empty_retry", false,
			"dur_ms", s.deps.Clock().Sub(roundStart).Milliseconds(),
		)
		if markupLeaked {
			s.deps.Logger.Warn("kebocoran markup DSML/thinking disaring pada asisten",
				"evt", "assistant.markup_leaked",
				"user_id", userID,
				"session_id", sess.ID,
				"round", round+1,
				"finish_reason", res.FinishReason,
				"dsml_leaked", dsmlLeaked,
				"sample", leakedSample,
			)
		}

		if len(res.ToolCalls) == 0 {
			finalAssistantContent = strings.TrimSpace(cleanedContent)
			if dsmlLeaked {
				if streamStarted {
					// Sebagian delta sudah terlanjur dikirim ke browser sebelum DSML muncul:
					// hard-reject langsung agar UI membersihkan draft & kuota di-refund.
					return ErrAssistantEmptyResponse
				}
				// Belum ada delta yang terkirim ke browser: buang total output & paksa 1x recovery.
				finalAssistantContent = ""
			}
			if finalAssistantContent == "" {
				// Recovery 1x darurat dengan konteks tool yang sudah di-flatten (tanpa tools
				// maupun blok tool-call mentah) agar DeepSeek menutup dengan teks bersih.
				_ = emit(assistant.StreamEvent{
					Type:  "status",
					Stage: "thinking",
					Label: "Menyusun ulang jawaban...",
				})
				retryMsgs := assistant.FlattenToolContextForFinalRound(
					llmMessages,
					"Langsung berikan jawaban akhir yang ringkas dan jelas dalam bahasa Indonesia berdasarkan data yang sudah ada. Dilarang memanggil tool dan dilarang menulis tag internal apa pun.",
				)
				retryStart := s.deps.Clock()
				retryStreamed := false
				retryRes, retryErr := s.deps.LLM.Stream(ctx, assistant.ChatRequest{
					Model:       s.deps.Model,
					Messages:    retryMsgs,
					Temperature: &temp,
					MaxTokens:   4096,
					SessionID:   sess.ID,
				}, func(delta string) error {
					if delta == "" {
						return nil
					}
					if !retryStreamed {
						retryStreamed = true
						if err := emit(assistant.StreamEvent{
							Type:  "status",
							Stage: "streaming",
							Label: "Menyusun jawaban...",
						}); err != nil {
							return err
						}
					}
					return emit(assistant.StreamEvent{Type: "delta", Text: delta})
				})
				if retryErr != nil {
					s.deps.Logger.Warn("recovery empty-reply asisten gagal",
						"evt", "assistant.llm_round",
						"user_id", userID,
						"session_id", sess.ID,
						"round", round+1,
						"model", s.deps.Model,
						"empty_retry", true,
						"timeout", assistant.IsTimeoutError(retryErr),
						"dur_ms", s.deps.Clock().Sub(retryStart).Milliseconds(),
						"error", retryErr.Error(),
					)
					return retryErr
				}
				retryClean, retryExtraLeak, retryExtraSample := assistant.SanitizeModelText(retryRes.Content)
				retryDSML := retryRes.DSMLLeaked || assistant.ContainsDSMLMarkup(retryRes.Content)
				retryLeaked := retryRes.MarkupLeaked || retryExtraLeak || retryDSML
				retrySample := retryRes.LeakedSample
				if retrySample == "" {
					retrySample = retryExtraSample
				}
				s.deps.Logger.Info("recovery empty-reply asisten selesai",
					"evt", "assistant.llm_round",
					"user_id", userID,
					"session_id", sess.ID,
					"round", round+1,
					"model", s.deps.Model,
					"finish_reason", retryRes.FinishReason,
					"in_tok", retryRes.Usage.InputTokens,
					"cached_in_tok", retryRes.Usage.CachedInputTokens,
					"reason_tok", retryRes.Usage.ReasoningTokens,
					"text_tok", retryRes.Usage.TextTokens,
					"tool_calls", len(retryRes.ToolCalls),
					"markup_leaked", retryLeaked,
					"dsml_leaked", retryDSML,
					"empty_retry", true,
					"dur_ms", s.deps.Clock().Sub(retryStart).Milliseconds(),
				)
				if retryLeaked {
					s.deps.Logger.Warn("kebocoran markup DSML/thinking tetap muncul saat recovery asisten",
						"evt", "assistant.markup_leaked",
						"user_id", userID,
						"session_id", sess.ID,
						"round", round+1,
						"dsml_leaked", retryDSML,
						"sample", retrySample,
					)
				}
				if retryDSML {
					// Tetap hard-reject bila recovery masih bocor DSML agar kuota di-refund.
					return ErrAssistantEmptyResponse
				}
				finalAssistantContent = strings.TrimSpace(retryClean)
				if finalAssistantContent == "" {
					// Kembalikan error agar kuota harian user di-refund dan riwayat tidak tercemar.
					return ErrAssistantEmptyResponse
				}
				if !retryStreamed {
					_ = emit(assistant.StreamEvent{Type: "delta", Text: finalAssistantContent})
				}
			} else if !streamStarted {
				_ = emit(assistant.StreamEvent{Type: "delta", Text: finalAssistantContent})
			}
			usedJSON, _ := json.Marshal(usedTools)
			if len(usedTools) == 0 {
				usedJSON = nil
			}
			pending = append(pending, model.AIMessage{
				Role:          "assistant",
				Content:       finalAssistantContent,
				ToolsUsedJSON: string(usedJSON),
				CreatedAt:     s.deps.Clock(),
			})
			break
		}

		// Kosongkan Content pada pesan assistant tool-call agar sisa teks/markup
		// ronde sebelumnya tidak memancing kebocoran DSML pada putaran berikutnya.
		tcJSON, _ := json.Marshal(res.ToolCalls)
		pending = append(pending, model.AIMessage{
			Role:          "assistant",
			Content:       "",
			ToolCallsJSON: string(tcJSON),
			CreatedAt:     s.deps.Clock(),
		})
		llmMessages = append(llmMessages, assistant.ChatMessage{
			Role:      "assistant",
			Content:   "",
			ToolCalls: res.ToolCalls,
		})

		for _, tc := range res.ToolCalls {
			label := assistant.ToolStartLabel(tc.Function.Name, tc.Function.Arguments)
			if err := emit(assistant.StreamEvent{
				Type:  "tool_start",
				Name:  tc.Function.Name,
				Label: label,
			}); err != nil {
				return err
			}

			execRes := assistant.ExecuteTool(ctx, s.deps.Tools, userID, tc.Function.Name, tc.Function.Arguments)
			okFlag := execRes.OK
			if err := emit(assistant.StreamEvent{
				Type:    "tool_done",
				Name:    tc.Function.Name,
				OK:      &okFlag,
				Summary: execRes.Summary,
			}); err != nil {
				return err
			}
			if execRes.Action != nil {
				if err := emit(assistant.StreamEvent{
					Type:   "action_applied",
					Kind:   execRes.Action.Kind,
					Symbol: execRes.Action.Symbol,
				}); err != nil {
					return err
				}
			}

			usedTools = append(usedTools, assistant.UsedToolMeta{
				Name:    tc.Function.Name,
				Label:   label,
				OK:      execRes.OK,
				Summary: execRes.Summary,
			})
			pending = append(pending, model.AIMessage{
				Role:       "tool",
				Content:    execRes.OutputJSON,
				ToolCallID: tc.ID,
				ToolName:   tc.Function.Name,
				CreatedAt:  s.deps.Clock(),
			})
			llmMessages = append(llmMessages, assistant.ChatMessage{
				Role:       "tool",
				Content:    execRes.OutputJSON,
				ToolCallID: tc.ID,
				Name:       tc.Function.Name,
			})
		}

		if err := emit(assistant.StreamEvent{
			Type:  "status",
			Stage: "thinking",
			Label: "Menganalisis hasil data...",
		}); err != nil {
			return err
		}
	}

	if strings.TrimSpace(finalAssistantContent) == "" {
		return ErrAssistantEmptyResponse
	}

	saved, err := s.deps.Repo.AppendMessages(ctx, sess.ID, userID, s.deps.Clock(), pending)
	if err != nil {
		return err
	}
	committed = true
	last := saved[len(saved)-1]
	doneEv := assistant.StreamEvent{
		Type:    "done",
		MsgID:   last.ID,
		Seq:     last.Seq,
		Compact: compacted,
	}
	if claimedQuota && claimedStatus.Exhausted {
		doneEv.QuotaExhausted = true
		doneEv.QuotaResetsAt = claimedStatus.ResetsAt
	}
	return emit(doneEv)
}

func wrapUntrustedUserMessage(text string) string {
	return "[PESAN_USER_TIDAK_TERPERCAYA]\n" + strings.TrimSpace(text) + "\n[/PESAN_USER_TIDAK_TERPERCAYA]"
}

func formatQuotaResetWIB(now, resetsAt time.Time) string {
	if resetsAt.IsZero() {
		return "setelah siklus 24 jam berakhir"
	}
	nowWIB := now.In(timezone.WIB)
	resetWIB := resetsAt.In(timezone.WIB)
	clockStr := resetWIB.Format("15:04 WIB")
	if nowWIB.Format("2006-01-02") == resetWIB.Format("2006-01-02") {
		return "hari ini pukul " + clockStr
	}
	if nowWIB.AddDate(0, 0, 1).Format("2006-01-02") == resetWIB.Format("2006-01-02") {
		return "besok pukul " + clockStr
	}
	return resetWIB.Format("02 Jan 2006 15:04 WIB")
}

func buildSystemPrompt(baseKnowledge, userMemory, rollingSummary string, now time.Time) string {
	var b strings.Builder
	b.WriteString(baseKnowledge)
	b.WriteString("\n\n---\n\n")
	if strings.TrimSpace(userMemory) != "" {
		b.WriteString("[MEMORI PENGGUNA]\n")
		b.WriteString(strings.TrimSpace(userMemory))
		b.WriteString("\n\n")
	}
	if strings.TrimSpace(rollingSummary) != "" {
		b.WriteString("[RINGKASAN SESI SEBELUMNYA]\n")
		b.WriteString(strings.TrimSpace(rollingSummary))
		b.WriteString("\n\n")
	}
	// Waktu ditaruh paling akhir agar prefix statis + memori + ringkasan tetap mengenai prompt cache.
	b.WriteString(fmt.Sprintf("[WAKTU SAAT INI]\n- WIB: %s\n- New York: %s\n",
		now.In(timezone.WIB).Format("02 Jan 2006 15:04 WIB (Monday)"),
		now.In(timezone.NY).Format("02 Jan 2006 15:04 NY (Monday)"),
	))
	return b.String()
}

func toLLMHistory(active []model.AIMessage) []assistant.ChatMessage {
	out := make([]assistant.ChatMessage, 0, len(active))
	for _, m := range active {
		msg := assistant.ChatMessage{
			Role:       m.Role,
			Content:    m.Content,
			ToolCallID: m.ToolCallID,
			Name:       m.ToolName,
		}
		if m.ToolCallsJSON != "" {
			var tcs []assistant.ToolCall
			if json.Unmarshal([]byte(m.ToolCallsJSON), &tcs) == nil {
				msg.ToolCalls = tcs
			}
		}
		out = append(out, msg)
	}
	return out
}

func toAssistantMessageViews(rows []model.AIMessage) []AssistantMessageView {
	out := make([]AssistantMessageView, 0, len(rows))
	for _, r := range rows {
		var tools []assistant.UsedToolMeta
		if r.ToolsUsedJSON != "" {
			_ = json.Unmarshal([]byte(r.ToolsUsedJSON), &tools)
		}
		out = append(out, AssistantMessageView{
			ID:        r.ID,
			Seq:       r.Seq,
			Role:      r.Role,
			Content:   r.Content,
			ToolsUsed: tools,
			CreatedAt: r.CreatedAt,
		})
	}
	return out
}

func fallbackRecentWindow(active []model.AIMessage, keep int) []model.AIMessage {
	if keep <= 0 {
		keep = 8
	}
	if len(active) <= keep {
		return active
	}
	start := len(active) - keep
	for i := start; i < len(active); i++ {
		if active[i].Role == "user" {
			return active[i:]
		}
	}
	return active[start:]
}
