package discordbot

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/url"
	"path"
	"regexp"
	"strings"
	"sync"
	"time"

	"ila/backend/internal/assistant"
	"ila/backend/internal/assistant/knowledge"
	"ila/backend/internal/discord"
	"ila/backend/internal/model"
	"ila/backend/internal/repository"
	"ila/backend/internal/timezone"
)

const (
	defaultCooldown            = 20 * time.Second
	defaultConcurrency         = 5
	defaultQueueSize           = 20
	defaultWindowHours         = discord.DefaultAIWindowHours
	defaultWindowLimit         = discord.DefaultAIWindowLimit
	defaultUserWindowLimit     = discord.DefaultAIUserWindowLimit
	channelLimitNoticeCooldown = 3 * time.Minute
	policyCacheTTL             = 30 * time.Second
	defaultLLMTimeout          = 75 * time.Second
	maxDiscordToolRounds       = 3
	maxToolCallsPerRound       = 3
	maxImagesPerRequest        = 2
	maxImageBytes              = 5 * 1024 * 1024 // 5 MB
	maxUserTextRunes           = 1500
	maxReplyTextRunes          = 800
	maxDiscordReplyRunes       = 1200
	maxSignalJSONRunes         = 1200
	maxHistoryBuckets          = 64
	maxCooldownBuckets         = 1024
	typingRefreshEvery         = 8 * time.Second
	cooldownWaitReaction       = "⏱️" // Di-drop karena cooldown / request masih berjalan (user perlu kirim ulang).
	queueWaitingReaction       = "⏳"  // Lolos masuk antrean atau sesi sedang jeda limit.
	queueFullDropReaction      = "🚦"  // Di-drop karena antrean penuh (user perlu coba lagi sebentar lagi).
)

// AIQuotaPolicy menyimpan kebijakan kuota sesi & cooldown Discord ILA AI yang aktif.
type AIQuotaPolicy struct {
	WindowHours     int
	WindowLimit     int
	UserWindowLimit int // 0 = nonaktif (murni sharing channel)
	Cooldown        time.Duration
}

type channelWindowState struct {
	startedAt         time.Time
	endsAt            time.Time
	used              int
	userUsed          map[string]int
	lastChannelNotice time.Time
	userNoticeSent    map[string]bool
}

// DiscordAPI adalah subset operasi REST Discord yang dibutuhkan responder.
type DiscordAPI interface {
	TriggerTyping(ctx context.Context, channelID string) error
	SendChannelReply(ctx context.Context, channelID, replyToMessageID, content string) error
	FetchChannelMessage(ctx context.Context, channelID, messageID string) (*discord.ChannelMessage, error)
	AddReaction(ctx context.Context, channelID, messageID, emoji string) error
}

// reactionRemover adalah ekstensi opsional DiscordAPI untuk menghapus reaction antrean (⏳) setelah selesai.
type reactionRemover interface {
	RemoveReaction(ctx context.Context, channelID, messageID, emoji string) error
}

// SignalLookup mengambil data sinyal dari database (baik by message_id maupun daftar terbaru #ila-signals).
type SignalLookup interface {
	FindSignalByBroadcastMessageID(ctx context.Context, messageID string) (*model.Signal, error)
	ListRecent(ctx context.Context, limit int) ([]repository.DiscordBroadcastView, error)
}

// ContentPart adalah bagian multimodal untuk OpenAI-compatible chat completion.
type ContentPart struct {
	Type     string    `json:"type"`
	Text     string    `json:"text,omitempty"`
	ImageURL *ImageURL `json:"image_url,omitempty"`
}

// ImageURL membungkus data URI base64 untuk input vision.
type ImageURL struct {
	URL string `json:"url"`
}

// ChatMessage adalah satu giliran pesan ke LLM (teks polos atau multimodal).
type ChatMessage struct {
	Role  string
	Text  string
	Parts []ContentPart
}

// LLMClient mengabstraksikan panggilan multimodal chat completion agar mudah diuji.
type LLMClient interface {
	Complete(ctx context.Context, messages []ChatMessage) (string, error)
}

// IncomingMessage adalah payload bersih event MESSAGE_CREATE dari Discord Gateway.
type IncomingMessage struct {
	ID                  string
	ChannelID           string
	GuildID             string
	Content             string
	AuthorID            string
	AuthorUsername      string
	AuthorIsBot         bool
	Mentions            []string
	ReferencedMessageID string
	ReferencedChannelID string
	ReferencedMessage   *discord.ChannelMessage
	Attachments         []discord.ChannelAttachment
}

// Config mengatur perilaku responder Discord AI.
type Config struct {
	AllowedChannels []string
	Cooldown        time.Duration
	MaxConcurrency  int
	MaxQueueSize    int
	DailyBudget     int // Fallback lama bila WindowLimit belum diset.
	WindowHours     int
	WindowLimit     int
	UserWindowLimit int // 0 = pakai bawaan (15); nilai < 0 = nonaktif (murni sharing channel).
	SettingsLoader   func(ctx context.Context) (AIQuotaPolicy, error)
	LoadSessionState func(ctx context.Context) (string, error)
	SaveSessionState func(ctx context.Context, raw string) error
	LLMTimeout       time.Duration
	SystemPrompt    string // Opsional untuk test; kosong -> muat knowledge/discord/*.md + ila2/*.md.

	// ToolLLM mengaktifkan jalur lengkap: 5 tool read-only ILA 2.0, vision cross-check,
	// metrik TokenUsage, empty-reply recovery, dan async compaction memory channel.
	ToolLLM       assistant.LLMClient
	Model         string
	CompactModel  string
	CandleFetcher CandleFetcher
	PairCatalog   PairCatalog
}

// Responder memproses mention @ILA AI secara aman di channel yang diizinkan.
type Responder struct {
	discord      DiscordAPI
	signals      SignalLookup
	llm          LLMClient
	toolLLM      assistant.LLMClient
	modelName    string
	compactModel string
	tools        *discordToolExecutor
	toolDefs     []assistant.ToolDefinition
	memory       *channelMemoryStore
	imageHTTP    *http.Client
	logger       *slog.Logger
	systemPrompt string
	allowedCh    map[string]struct{}
	cooldown     time.Duration
	llmTimeout   time.Duration
	basePolicy       AIQuotaPolicy
	policyLoader     func(ctx context.Context) (AIQuotaPolicy, error)
	saveSessionState func(ctx context.Context, raw string) error
	queueSem         chan struct{}
	workerSem        chan struct{}
	now              func() time.Time
	wib              *time.Location

	persistMu       sync.Mutex
	mu              sync.Mutex
	inFlight        map[string]bool
	lastReply       map[string]time.Time
	lastTyping      map[string]time.Time
	windows         map[string]*channelWindowState
	cachedPolicy    AIQuotaPolicy
	cachedPolicyExp time.Time
}

// NewResponder membuat responder komunitas Discord ILA AI.
func NewResponder(api DiscordAPI, signals SignalLookup, llm LLMClient, logger *slog.Logger, cfg Config) (*Responder, error) {
	if logger == nil {
		logger = slog.Default()
	}
	sysPrompt := strings.TrimSpace(cfg.SystemPrompt)
	if sysPrompt == "" {
		loaded, err := knowledge.DiscordSystemPrompt()
		if err != nil {
			return nil, fmt.Errorf("memuat knowledge Discord ILA 2.0: %w", err)
		}
		sysPrompt = loaded
	}

	allowed := make(map[string]struct{}, len(cfg.AllowedChannels))
	for _, ch := range cfg.AllowedChannels {
		if id := strings.TrimSpace(ch); id != "" {
			allowed[id] = struct{}{}
		}
	}

	cooldown := cfg.Cooldown
	if cooldown <= 0 {
		cooldown = defaultCooldown
	}
	concurrency := cfg.MaxConcurrency
	if concurrency <= 0 {
		concurrency = defaultConcurrency
	}
	queueSize := cfg.MaxQueueSize
	if queueSize <= 0 {
		queueSize = defaultQueueSize
	}
	windowHours := cfg.WindowHours
	if windowHours <= 0 {
		windowHours = defaultWindowHours
	}
	windowLimit := cfg.WindowLimit
	if windowLimit <= 0 {
		if cfg.DailyBudget > 0 {
			windowLimit = cfg.DailyBudget
		} else {
			windowLimit = defaultWindowLimit
		}
	}
	userWindowLimit := defaultUserWindowLimit
	if cfg.UserWindowLimit > 0 {
		userWindowLimit = cfg.UserWindowLimit
	} else if cfg.UserWindowLimit < 0 {
		userWindowLimit = 0
	}
	basePolicy := AIQuotaPolicy{
		WindowHours:     windowHours,
		WindowLimit:     windowLimit,
		UserWindowLimit: userWindowLimit,
		Cooldown:        cooldown,
	}
	llmTimeout := cfg.LLMTimeout
	if llmTimeout <= 0 {
		llmTimeout = defaultLLMTimeout
	}

	wib := timezone.WIB
	nowFn := time.Now
	compactModel := strings.TrimSpace(cfg.CompactModel)
	if compactModel == "" {
		compactModel = strings.TrimSpace(cfg.Model)
	}

	var toolExec *discordToolExecutor
	var toolDefs []assistant.ToolDefinition
	if cfg.ToolLLM != nil {
		toolExec = newDiscordToolExecutor(signals, cfg.CandleFetcher, cfg.PairCatalog, wib, nowFn)
		toolDefs = discordToolDefinitions()
	}

	r := &Responder{
		discord:          api,
		signals:          signals,
		llm:              llm,
		toolLLM:          cfg.ToolLLM,
		modelName:        strings.TrimSpace(cfg.Model),
		compactModel:     compactModel,
		tools:            toolExec,
		toolDefs:         toolDefs,
		memory:           newChannelMemoryStore(maxHistoryBuckets, channelIdleReset, wib, nowFn),
		imageHTTP:        newSafeImageHTTPClient(),
		logger:           logger,
		systemPrompt:     sysPrompt,
		allowedCh:        allowed,
		cooldown:         cooldown,
		llmTimeout:       llmTimeout,
		basePolicy:       basePolicy,
		policyLoader:     cfg.SettingsLoader,
		saveSessionState: cfg.SaveSessionState,
		queueSem:         make(chan struct{}, concurrency+queueSize),
		workerSem:        make(chan struct{}, concurrency),
		now:              nowFn,
		wib:              wib,
		inFlight:         make(map[string]bool),
		lastReply:        make(map[string]time.Time),
		lastTyping:       make(map[string]time.Time),
		windows:          make(map[string]*channelWindowState),
		cachedPolicy:     basePolicy,
	}
	if cfg.LoadSessionState != nil {
		r.restoreSessionState(cfg.LoadSessionState)
	}
	return r, nil
}

// HandleMessage mengevaluasi satu pesan Discord dan membalas jika lolos seluruh gerbang.
func (r *Responder) HandleMessage(ctx context.Context, botUserID string, msg IncomingMessage) {
	botID := strings.TrimSpace(botUserID)
	if botID == "" || strings.TrimSpace(msg.ID) == "" || strings.TrimSpace(msg.ChannelID) == "" {
		return
	}
	if msg.AuthorIsBot || strings.TrimSpace(msg.AuthorID) == "" || msg.AuthorID == botID {
		return
	}
	if _, ok := r.allowedCh[msg.ChannelID]; !ok {
		return
	}
	if !isBotMentioned(botID, msg) {
		return
	}

	startedAt := r.now()
	policy := r.resolvePolicy(ctx)

	// Gerbang anti-spam per user: cooldown + maksimal 1 request in-flight per user.
	if reason, ok := r.acquireUserSlot(msg.AuthorID, policy.Cooldown); !ok {
		r.logger.Warn("mention discord ai ditolak gerbang user",
			"evt", "discord.ai.dropped",
			"channel_id", msg.ChannelID,
			"msg_id", msg.ID,
			"author", msg.AuthorUsername,
			"reason", reason,
		)
		r.reactCooldown(ctx, msg.ChannelID, msg.ID)
		return
	}
	defer r.releaseUserSlot(msg.AuthorID)

	// Admission antrean bounded (worker + queue) agar lonjakan 50 user tidak memicu OOM.
	select {
	case r.queueSem <- struct{}{}:
		defer func() { <-r.queueSem }()
	default:
		r.logger.Warn("antrean discord ai penuh",
			"evt", "discord.ai.dropped",
			"channel_id", msg.ChannelID,
			"msg_id", msg.ID,
			"author", msg.AuthorUsername,
			"reason", "queue_full",
		)
		r.reactMessage(ctx, msg.ChannelID, msg.ID, queueFullDropReaction)
		return
	}

	cleanedText := trimRunes(stripBotMentions(msg.Content, botID), maxUserTextRunes)
	hasAttachments := len(collectImageAttachments(msg.Attachments, nil)) > 0

	// Mention kosong tanpa teks, gambar, maupun reply: jawab instan tanpa membuang token.
	if cleanedText == "" && !hasAttachments && strings.TrimSpace(msg.ReferencedMessageID) == "" {
		reply := "Hadir bro! Mau nanya soal ILA 2.0, bedah sinyal, atau kirim chart buat dicek bareng?"
		if err := r.discord.SendChannelReply(ctx, msg.ChannelID, msg.ID, reply); err != nil {
			r.logger.Warn("gagal balas sapaan discord ai", "channel_id", msg.ChannelID, "error", err.Error())
		}
		return
	}

	if limitReason, endsAt, shouldReply := r.consumeSessionQuota(msg.ChannelID, msg.AuthorID, policy); limitReason != "" {
		r.logger.Warn("kuota sesi discord ai habis",
			"evt", "discord.ai.dropped",
			"channel_id", msg.ChannelID,
			"msg_id", msg.ID,
			"author", msg.AuthorUsername,
			"reason", limitReason,
			"window_ends_wib", endsAt.In(r.wib).Format("15:04 WIB"),
			"replied", shouldReply,
		)
		if shouldReply {
			openAtWIB := endsAt.In(r.wib).Format("15:04")
			remText := formatRemainingDurationID(endsAt.Sub(r.now()))
			var reply string
			if limitReason == "user_window_limit" {
				reply = fmt.Sprintf(
					"Santai dulu bro, jatah %d pertanyaanmu di sesi ini udah habis biar member lain juga kebagian. Kamu bisa lanjut lagi pas sesi baru buka jam **%s WIB** (sekitar %s lagi).",
					policy.UserWindowLimit, openAtWIB, remText,
				)
			} else {
				reply = fmt.Sprintf(
					"Waduh, channel lagi rame banget nih bro. Jatah %d pesan untuk sesi %d jam ini udah kepakai habis. Sesi baru buka lagi jam **%s WIB** (sekitar %s lagi) ya.",
					policy.WindowLimit, policy.WindowHours, openAtWIB, remText,
				)
			}
			_ = r.discord.SendChannelReply(ctx, msg.ChannelID, msg.ID, reply)
		} else {
			r.reactMessage(ctx, msg.ChannelID, msg.ID, queueWaitingReaction)
		}
		return
	}

	reqID := newShortReqID()
	queueDepth := len(r.queueSem)
	r.logger.Info("mention discord ai masuk antrean",
		"evt", "discord.ai.queued",
		"req_id", reqID,
		"channel_id", msg.ChannelID,
		"msg_id", msg.ID,
		"author", msg.AuthorUsername,
		"queue_depth", queueDepth,
		"has_images", hasAttachments,
		"has_reply", strings.TrimSpace(msg.ReferencedMessageID) != "",
	)

	// Tunggu slot worker paralel (maks 5 serentak). Jika semua worker sibuk, pasang ⏳
	// agar user tahu pesannya antre & pasti dibalas, lalu hapus ⏳ setelah selesai.
	queuedReactionAdded := false
	select {
	case r.workerSem <- struct{}{}:
	default:
		r.reactMessage(ctx, msg.ChannelID, msg.ID, queueWaitingReaction)
		queuedReactionAdded = true
		select {
		case r.workerSem <- struct{}{}:
		case <-ctx.Done():
			r.unreactMessage(msg.ChannelID, msg.ID, queueWaitingReaction)
			return
		}
	}
	defer func() {
		<-r.workerSem
		if queuedReactionAdded {
			r.unreactMessage(msg.ChannelID, msg.ID, queueWaitingReaction)
		}
	}()
	typingCtx, cancelTyping := context.WithCancel(ctx)
	defer cancelTyping()
	go r.keepTyping(typingCtx, msg.ChannelID)
	// Kumpulkan konteks pesan yang di-reply (jika ada), termasuk sinyal DB.
	replyContextText, refAttachments := r.resolveReplyContext(ctx, msg)
	// Ambil snapshot shared channel memory secara aman sebelum memanggil LLM.
	memSnap := r.memory.Snapshot(msg.ChannelID)
	// Unduh & normalisasi ukuran gambar dari CDN resmi Discord (SSRF-safe + hemat RAM).
	imageAtts := collectImageAttachments(msg.Attachments, refAttachments)
	reattachedLastChart := false
	if len(imageAtts) == 0 && memSnap.LastChart != nil && memSnap.LastChart.Attachment != nil &&
		shouldReattachLastChart(msg.AuthorUsername, cleanedText, memSnap.LastChart) {
		imageAtts = []discord.ChannelAttachment{*memSnap.LastChart.Attachment}
		reattachedLastChart = true
	}
	var preparedImgs []preparedImage
	imageFailedCount := 0
	for _, att := range imageAtts {
		imgStart := r.now()
		prep, err := r.fetchAndPrepareDiscordImage(ctx, att)
		if err != nil {
			imageFailedCount++
			r.logger.Warn("gagal unduh gambar lampiran discord",
				"evt", "discord.ai.image_prepared",
				"req_id", reqID,
				"channel_id", msg.ChannelID,
				"msg_id", msg.ID,
				"filename", att.Filename,
				"error", err.Error(),
				"dur_ms", r.now().Sub(imgStart).Milliseconds(),
			)
			continue
		}
		r.logger.Info("gambar discord siap dikirim ke vision",
			"evt", "discord.ai.image_prepared",
			"req_id", reqID,
			"filename", att.Filename,
			"orig_bytes", prep.OrigBytes,
			"final_bytes", prep.FinalBytes,
			"resized", prep.Resized,
			"mime", prep.MimeType,
			"dur_ms", r.now().Sub(imgStart).Milliseconds(),
		)
		preparedImgs = append(preparedImgs, prep)
	}

	recentSignalsText := ""
	if r.toolLLM == nil {
		// Jalur legacy (tanpa tool calling): tetap suntikkan ringkasan #ila-signals agar test lama kompatibel.
		recentSignalsText = r.loadRecentSignalsContext(ctx)
	}

	userPromptText := composeUserPrompt(
		msg.AuthorUsername,
		cleanedText,
		replyContextText,
		recentSignalsText,
		memSnap.LastChart,
		len(preparedImgs),
		imageFailedCount,
		r.now(),
		r.wib,
	)

	callCtx, cancelCall := context.WithTimeout(ctx, r.llmTimeout)
	defer cancelCall()

	var (
		rawReply  string
		rounds    int
		toolsUsed []string
		callErr   error
	)

	if r.toolLLM != nil {
		imgParts := make([]assistant.ImagePart, 0, len(preparedImgs))
		for _, p := range preparedImgs {
			imgParts = append(imgParts, assistant.ImagePart{DataURI: p.DataURI, MimeType: p.MimeType})
		}
		msgs := buildChannelContextMessages(r.systemPrompt, memSnap, userPromptText, imgParts)
		rawReply, rounds, toolsUsed, callErr = r.runToolLoop(callCtx, reqID, memSnap.SessionID, msgs, len(imgParts) > 0)
	} else if r.llm != nil {
		rounds = 1
		rawReply, callErr = r.runLegacyComplete(callCtx, memSnap, userPromptText, preparedImgs)
	} else {
		callErr = errors.New("klien LLM Discord belum dikonfigurasi")
	}

	cancelTyping()
	if callErr != nil {
		r.logger.Error("panggilan LLM discord ai gagal",
			"evt", "discord.ai.llm_error",
			"req_id", reqID,
			"channel_id", msg.ChannelID,
			"msg_id", msg.ID,
			"author", msg.AuthorUsername,
			"timeout", assistant.IsTimeoutError(callErr),
			"rate_limited", assistant.IsRateLimitError(callErr),
			"error", callErr.Error(),
			"total_ms", r.now().Sub(startedAt).Milliseconds(),
		)
		_ = r.discord.SendChannelReply(ctx, msg.ChannelID, msg.ID, friendlyDiscordAIError(callErr))
		return
	}

	finalReply := sanitizeReply(rawReply)
	fallbackEmpty := false
	if finalReply == "" {
		fallbackEmpty = true
		finalReply = "Maaf bro, sistem ILA AI lagi sedikit ngadat pas nyusun jawaban tadi. Boleh mention ulang pertanyaannya sebentar lagi ya!"
	}

	if err := r.discord.SendChannelReply(ctx, msg.ChannelID, msg.ID, finalReply); err != nil {
		r.logger.Error("gagal mengirim balasan discord ai",
			"evt", "discord.ai.reply_error",
			"req_id", reqID,
			"channel_id", msg.ChannelID,
			"msg_id", msg.ID,
			"error", err.Error(),
		)
		return
	}

	r.logger.Info("balasan discord ai terkirim",
		"evt", "discord.ai.completed",
		"req_id", reqID,
		"channel_id", msg.ChannelID,
		"msg_id", msg.ID,
		"author", msg.AuthorUsername,
		"rounds", rounds,
		"tools_used", toolsUsed,
		"reply_chars", len([]rune(finalReply)),
		"fallback_empty", fallbackEmpty,
		"total_ms", r.now().Sub(startedAt).Milliseconds(),
	)

	// Commit ke shared channel memory hanya bila balasan berhasil (bukan fallback kosong).
	if !fallbackEmpty {
		memUserText := cleanedText
		chartNote := ""
		var chartCtx *chartContext
		if len(preparedImgs) > 0 && !reattachedLastChart {
			chartNote = fmt.Sprintf("melampirkan %d gambar chart", len(preparedImgs))
			if memUserText == "" {
				memUserText = "[Mengirim gambar chart untuk dianalisa]"
			}
			var savedAtt *discord.ChannelAttachment
			if len(imageAtts) > 0 {
				attCopy := imageAtts[0]
				savedAtt = &attCopy
			}
			chartCtx = &chartContext{
				Author:     msg.AuthorUsername,
				MessageID:  msg.ID,
				Summary:    trimRunes(finalReply, 350),
				Attachment: savedAtt,
				At:         r.now(),
			}
		}
		if replyContextText != "" {
			memUserText = "[Merujuk pesan/sinyal sebelumnya] " + memUserText
		}
		turn := channelTurn{
			MessageID: msg.ID,
			Author:    msg.AuthorUsername,
			UserText:  trimRunes(memUserText, 500),
			ChartNote: chartNote,
			BotReply:  trimRunes(finalReply, 700),
			At:        r.now(),
		}
		if job := r.memory.Commit(msg.ChannelID, turn, chartCtx); job != nil && r.toolLLM != nil {
			go r.executeAsyncCompaction(job)
		}
	}
}

func (r *Responder) runToolLoop(
	ctx context.Context,
	reqID string,
	sessionID string,
	messages []assistant.ChatMessage,
	hasImages bool,
) (string, int, []string, error) {
	temp := 0.3
	maxTok := 900
	if hasImages {
		maxTok = 1100
	}

	var toolsUsed []string
	var lastCleaned string
	rounds := 0

	for round := 0; round < maxDiscordToolRounds; round++ {
		if ctx.Err() != nil {
			return "", rounds, toolsUsed, ctx.Err()
		}
		rounds = round + 1

		roundTools := r.toolDefs
		reqMsgs := messages
		if round == maxDiscordToolRounds-1 {
			roundTools = nil
			reqMsgs = assistant.FlattenToolContextForFinalRound(
				messages,
				"Semua data tool di atas sudah final. Langsung berikan jawaban ringkas dan jelas untuk user dalam bahasa Indonesia berdasarkan data tersebut. Dilarang memanggil tool lagi dan dilarang menulis tag internal apa pun.",
			)
		}

		roundStart := r.now()
		res, err := r.toolLLM.Complete(ctx, assistant.ChatRequest{
			Model:       r.modelName,
			Messages:    reqMsgs,
			Tools:       roundTools,
			Temperature: &temp,
			MaxTokens:   maxTok,
			SessionID:   sessionID,
		})
		if err != nil {
			return "", rounds, toolsUsed, err
		}

		cleanedContent, extraLeak, extraSample := assistant.SanitizeModelText(res.Content)
		roundDSML := res.DSMLLeaked || assistant.ContainsDSMLMarkup(res.Content)
		roundLeaked := res.MarkupLeaked || extraLeak || roundDSML
		leakedSample := res.LeakedSample
		if leakedSample == "" {
			leakedSample = extraSample
		}
		lastCleaned = strings.TrimSpace(cleanedContent)

		r.logger.Info("putaran LLM discord ai selesai",
			"evt", "discord.ai.llm_round",
			"req_id", reqID,
			"round", rounds,
			"model", r.modelName,
			"finish_reason", res.FinishReason,
			"in_tok", res.Usage.InputTokens,
			"cached_in_tok", res.Usage.CachedInputTokens,
			"reason_tok", res.Usage.ReasoningTokens,
			"text_tok", res.Usage.TextTokens,
			"tool_calls", len(res.ToolCalls),
			"markup_leaked", roundLeaked,
			"dsml_leaked", roundDSML,
			"empty_retry", false,
			"dur_ms", r.now().Sub(roundStart).Milliseconds(),
		)
		if roundLeaked {
			r.logger.Warn("kebocoran markup DSML/thinking disaring pada discord ai",
				"evt", "discord.ai.markup_leaked",
				"req_id", reqID,
				"round", rounds,
				"finish_reason", res.FinishReason,
				"dsml_leaked", roundDSML,
				"sample", leakedSample,
			)
		}

		if len(res.ToolCalls) == 0 {
			content := lastCleaned
			if roundDSML {
				// Hard-reject: bila protokol DSML bocor di respons akhir, buang total
				// seluruh output putaran ini agar potongan parameter tidak pernah terkirim.
				content = ""
			}
			if content == "" && (res.FinishReason == "length" || roundLeaked) {
				// Recovery 1x darurat dengan konteks tool yang sudah di-flatten (tanpa tools
				// maupun blok tool-call mentah) agar DeepSeek menutup dengan teks bersih.
				retryMsgs := assistant.FlattenToolContextForFinalRound(
					messages,
					"Langsung berikan jawaban ringkas maksimal 6 baris dalam bahasa Indonesia berdasarkan data yang sudah ada. Dilarang memanggil tool dan dilarang menulis tag internal apa pun.",
				)
				retryStart := r.now()
				retryRes, retryErr := r.toolLLM.Complete(ctx, assistant.ChatRequest{
					Model:       r.modelName,
					Messages:    retryMsgs,
					Temperature: &temp,
					MaxTokens:   6144,
					SessionID:   sessionID,
				})
				if retryErr != nil {
					r.logger.Warn("recovery empty-reply discord ai gagal",
						"evt", "discord.ai.llm_round",
						"req_id", reqID,
						"round", rounds,
						"model", r.modelName,
						"empty_retry", true,
						"timeout", assistant.IsTimeoutError(retryErr),
						"error", retryErr.Error(),
						"dur_ms", r.now().Sub(retryStart).Milliseconds(),
					)
					if assistant.IsTimeoutError(retryErr) {
						return "", rounds, toolsUsed, retryErr
					}
				} else if retryRes != nil {
					retryClean, retryExtraLeak, retryExtraSample := assistant.SanitizeModelText(retryRes.Content)
					retryDSML := retryRes.DSMLLeaked || assistant.ContainsDSMLMarkup(retryRes.Content)
					retryLeaked := retryRes.MarkupLeaked || retryExtraLeak || retryDSML
					retrySample := retryRes.LeakedSample
					if retrySample == "" {
						retrySample = retryExtraSample
					}
					r.logger.Info("recovery empty-reply discord ai selesai",
						"evt", "discord.ai.llm_round",
						"req_id", reqID,
						"round", rounds,
						"model", r.modelName,
						"finish_reason", retryRes.FinishReason,
						"in_tok", retryRes.Usage.InputTokens,
						"cached_in_tok", retryRes.Usage.CachedInputTokens,
						"reason_tok", retryRes.Usage.ReasoningTokens,
						"text_tok", retryRes.Usage.TextTokens,
						"tool_calls", len(retryRes.ToolCalls),
						"markup_leaked", retryLeaked,
						"dsml_leaked", retryDSML,
						"empty_retry", true,
						"dur_ms", r.now().Sub(retryStart).Milliseconds(),
					)
					if retryLeaked {
						r.logger.Warn("kebocoran markup DSML/thinking tetap muncul saat recovery discord ai",
							"evt", "discord.ai.markup_leaked",
							"req_id", reqID,
							"round", rounds,
							"dsml_leaked", retryDSML,
							"sample", retrySample,
						)
					}
					if retryDSML {
						// Tetap hard-reject bila recovery masih bocor DSML -> jatuh ke fallback ramah.
						content = ""
					} else {
						content = strings.TrimSpace(retryClean)
					}
				}
			}
			return content, rounds, toolsUsed, nil
		}

		// Batasi jumlah tool call per putaran agar latensi & beban VPS tetap terkontrol.
		tcs := res.ToolCalls
		if len(tcs) > maxToolCallsPerRound {
			tcs = tcs[:maxToolCallsPerRound]
		}
		// Kosongkan Content pada pesan assistant tool-call agar sisa teks/markup
		// ronde sebelumnya tidak memancing kebocoran DSML di putaran berikutnya.
		messages = append(messages, assistant.ChatMessage{
			Role:      "assistant",
			Content:   "",
			ToolCalls: tcs,
		})

		for _, tc := range tcs {
			toolStart := r.now()
			execRes := r.tools.Execute(ctx, tc.Function.Name, tc.Function.Arguments)
			toolsUsed = append(toolsUsed, tc.Function.Name)

			logFn := r.logger.Info
			if !execRes.OK {
				logFn = r.logger.Warn
			}
			logFn("eksekusi tool discord ai",
				"evt", "discord.ai.tool_call",
				"req_id", reqID,
				"round", rounds,
				"tool", tc.Function.Name,
				"args", trimRunes(tc.Function.Arguments, 180),
				"cache_hit", execRes.CacheHit,
				"ok", execRes.OK,
				"err", execRes.ErrMsg,
				"dur_ms", r.now().Sub(toolStart).Milliseconds(),
			)

			messages = append(messages, assistant.ChatMessage{
				Role:       "tool",
				Content:    execRes.OutputJSON,
				ToolCallID: tc.ID,
				Name:       tc.Function.Name,
			})
		}
	}

	return "", rounds, toolsUsed, nil
}

func (r *Responder) runLegacyComplete(
	ctx context.Context,
	memSnap channelMemorySnapshot,
	userPromptText string,
	preparedImgs []preparedImage,
) (string, error) {
	llmMessages := make([]ChatMessage, 0, 2+len(memSnap.Turns)*2+1)
	llmMessages = append(llmMessages, ChatMessage{Role: "system", Text: r.systemPrompt})
	for _, t := range memSnap.Turns {
		llmMessages = append(llmMessages,
			ChatMessage{Role: "user", Text: fmt.Sprintf("[%s]: %s", t.Author, t.UserText)},
			ChatMessage{Role: "assistant", Text: t.BotReply},
		)
	}
	if len(preparedImgs) > 0 {
		parts := make([]ContentPart, 0, len(preparedImgs)+1)
		parts = append(parts, ContentPart{Type: "text", Text: userPromptText})
		for _, p := range preparedImgs {
			parts = append(parts, ContentPart{
				Type:     "image_url",
				ImageURL: &ImageURL{URL: p.DataURI},
			})
		}
		llmMessages = append(llmMessages, ChatMessage{Role: "user", Parts: parts})
	} else {
		llmMessages = append(llmMessages, ChatMessage{Role: "user", Text: userPromptText})
	}
	return r.llm.Complete(ctx, llmMessages)
}

func (r *Responder) executeAsyncCompaction(job *compactionJob) {
	start := r.now()
	ctx, cancel := context.WithTimeout(context.Background(), channelCompactionTimout)
	defer cancel()

	out, err := runChannelCompaction(ctx, r.toolLLM, r.compactModel, r.wib, job)
	if err != nil {
		r.memory.FinishCompactionFailed(job.ChannelID, job.SessionID)
		r.logger.Warn("async compaction memori channel gagal",
			"evt", "discord.ai.compacted",
			"channel_id", job.ChannelID,
			"folded_turns", len(job.Folded),
			"dur_ms", r.now().Sub(start).Milliseconds(),
			"err", err.Error(),
		)
		return
	}

	r.memory.ApplyCompaction(job.ChannelID, job.SessionID, len(job.Folded), out.RollingSummary, out.ChannelMemory)
	r.logger.Info("async compaction memori channel selesai",
		"evt", "discord.ai.compacted",
		"channel_id", job.ChannelID,
		"folded_turns", len(job.Folded),
		"summary_chars", len([]rune(out.RollingSummary)),
		"memory_chars", len([]rune(out.ChannelMemory)),
		"dur_ms", r.now().Sub(start).Milliseconds(),
	)
}

func (r *Responder) resolvePolicy(ctx context.Context) AIQuotaPolicy {
	if r.policyLoader == nil {
		return r.basePolicy
	}
	now := r.now()
	r.mu.Lock()
	if !r.cachedPolicyExp.IsZero() && now.Before(r.cachedPolicyExp) {
		p := r.cachedPolicy
		r.mu.Unlock()
		return p
	}
	fallback := r.cachedPolicy
	r.mu.Unlock()

	loadCtx, cancel := context.WithTimeout(ctx, 3*time.Second)
	defer cancel()
	loaded, err := r.policyLoader(loadCtx)
	if err != nil {
		r.logger.Debug("gagal memuat kebijakan kuota discord ai dari admin, pakai cache", "error", err.Error())
		return fallback
	}
	if loaded.WindowHours <= 0 {
		loaded.WindowHours = r.basePolicy.WindowHours
	}
	if loaded.WindowLimit <= 0 {
		loaded.WindowLimit = r.basePolicy.WindowLimit
	}
	if loaded.UserWindowLimit < 0 {
		loaded.UserWindowLimit = 0
	}
	if loaded.Cooldown <= 0 {
		loaded.Cooldown = r.basePolicy.Cooldown
	}

	r.mu.Lock()
	r.cachedPolicy = loaded
	r.cachedPolicyExp = now.Add(policyCacheTTL)
	r.mu.Unlock()
	return loaded
}

func (r *Responder) acquireUserSlot(userID string, cooldown time.Duration) (string, bool) {
	if cooldown <= 0 {
		cooldown = r.cooldown
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	now := r.now()
	if r.inFlight[userID] {
		return "in_flight", false
	}
	if last, ok := r.lastReply[userID]; ok && now.Sub(last) < cooldown {
		return "cooldown", false
	}
	if len(r.lastReply) >= maxCooldownBuckets {
		cutoff := now.Add(-cooldown * 4)
		for k, ts := range r.lastReply {
			if ts.Before(cutoff) && !r.inFlight[k] {
				delete(r.lastReply, k)
			}
		}
	}
	r.inFlight[userID] = true
	r.lastReply[userID] = now
	return "", true
}

func (r *Responder) releaseUserSlot(userID string) {
	r.mu.Lock()
	defer r.mu.Unlock()
	delete(r.inFlight, userID)
}

func (r *Responder) consumeSessionQuota(channelID, userID string, policy AIQuotaPolicy) (string, time.Time, bool) {
	reason, endsAt, shouldReply, consumed := r.consumeSessionQuotaLocked(channelID, userID, policy)
	if consumed {
		r.persistSessionState()
	}
	return reason, endsAt, shouldReply
}

func (r *Responder) consumeSessionQuotaLocked(channelID, userID string, policy AIQuotaPolicy) (string, time.Time, bool, bool) {
	r.mu.Lock()
	defer r.mu.Unlock()

	now := r.now()
	winDur := time.Duration(policy.WindowHours) * time.Hour
	if winDur <= 0 {
		winDur = time.Duration(defaultWindowHours) * time.Hour
	}

	st := r.windows[channelID]
	if st != nil {
		// Menyesuaikan akhir sesi bila admin mengubah durasi window di tengah sesi.
		st.endsAt = st.startedAt.Add(winDur)
	}
	if st == nil || !now.Before(st.endsAt) {
		st = &channelWindowState{
			startedAt:      now,
			endsAt:         now.Add(winDur),
			userUsed:       make(map[string]int),
			userNoticeSent: make(map[string]bool),
		}
		r.windows[channelID] = st
	}

	if st.used >= policy.WindowLimit {
		shouldReply := st.lastChannelNotice.IsZero() || now.Sub(st.lastChannelNotice) >= channelLimitNoticeCooldown
		if shouldReply {
			st.lastChannelNotice = now
		}
		return "channel_window_limit", st.endsAt, shouldReply, false
	}

	if policy.UserWindowLimit > 0 && st.userUsed[userID] >= policy.UserWindowLimit {
		shouldReply := !st.userNoticeSent[userID]
		if shouldReply {
			st.userNoticeSent[userID] = true
		}
		return "user_window_limit", st.endsAt, shouldReply, false
	}

	st.used++
	st.userUsed[userID]++
	return "", st.endsAt, false, true
}

func (r *Responder) restoreSessionState(loader func(ctx context.Context) (string, error)) {
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()

	raw, err := loader(ctx)
	if err != nil {
		r.logger.Warn("gagal memuat snapshot kuota sesi discord ai", "error", err.Error())
		return
	}
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return
	}

	var snap discord.AISessionStateSnapshot
	if err := json.Unmarshal([]byte(raw), &snap); err != nil {
		r.logger.Warn("snapshot kuota sesi discord ai tidak valid, diabaikan", "error", err.Error())
		return
	}

	now := r.now()
	restored := 0
	r.mu.Lock()
	for chID, ch := range snap.Channels {
		if strings.TrimSpace(chID) == "" || ch.Used <= 0 {
			continue
		}
		startedAt, errStart := time.Parse(time.RFC3339, ch.StartedAt)
		endsAt, errEnd := time.Parse(time.RFC3339, ch.EndsAt)
		if errStart != nil || errEnd != nil || !now.Before(endsAt) {
			continue
		}
		users := make(map[string]int, len(ch.UserUsed))
		for uid, cnt := range ch.UserUsed {
			if strings.TrimSpace(uid) != "" && cnt > 0 {
				users[uid] = cnt
			}
		}
		r.windows[chID] = &channelWindowState{
			startedAt:      startedAt,
			endsAt:         endsAt,
			used:           ch.Used,
			userUsed:       users,
			userNoticeSent: make(map[string]bool),
		}
		restored++
	}
	r.mu.Unlock()

	if restored > 0 {
		r.logger.Info("snapshot kuota sesi discord ai dipulihkan", "channels", restored)
	}
}

func (r *Responder) persistSessionState() {
	if r.saveSessionState == nil {
		return
	}

	// Serialisasi penulisan agar snapshot terbaru tidak tertimpa goroutine yang lebih lama.
	r.persistMu.Lock()
	defer r.persistMu.Unlock()

	now := r.now()
	snap := discord.AISessionStateSnapshot{
		Channels: make(map[string]discord.AISessionChannelState),
	}

	r.mu.Lock()
	for chID, st := range r.windows {
		if st == nil || st.used <= 0 || !now.Before(st.endsAt) {
			continue
		}
		users := make(map[string]int, len(st.userUsed))
		for uid, cnt := range st.userUsed {
			if cnt > 0 {
				users[uid] = cnt
			}
		}
		snap.Channels[chID] = discord.AISessionChannelState{
			StartedAt: st.startedAt.UTC().Format(time.RFC3339),
			EndsAt:    st.endsAt.UTC().Format(time.RFC3339),
			Used:      st.used,
			UserUsed:  users,
		}
	}
	r.mu.Unlock()

	raw, err := json.Marshal(snap)
	if err != nil {
		r.logger.Warn("gagal menyusun snapshot kuota sesi discord ai", "error", err.Error())
		return
	}

	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	if err := r.saveSessionState(ctx, string(raw)); err != nil {
		r.logger.Warn("gagal menyimpan snapshot kuota sesi discord ai", "error", err.Error())
	}
}

// SessionQuotaSnapshot mengembalikan status real-time kuota sesi ILA AI untuk panel Admin.
func (r *Responder) SessionQuotaSnapshot(ctx context.Context) discord.AIQuotaStatus {
	policy := r.resolvePolicy(ctx)
	winDur := time.Duration(policy.WindowHours) * time.Hour
	if winDur <= 0 {
		winDur = time.Duration(defaultWindowHours) * time.Hour
	}

	r.mu.Lock()
	defer r.mu.Unlock()

	now := r.now()
	out := discord.AIQuotaStatus{
		BotActive:       true,
		WindowActive:    false,
		WindowHours:     policy.WindowHours,
		WindowLimit:     policy.WindowLimit,
		WindowUsed:      0,
		WindowRemaining: policy.WindowLimit,
		UserWindowLimit: policy.UserWindowLimit,
		UserCooldownSec: int(policy.Cooldown / time.Second),
		ActiveUsers:     0,
	}

	var best *channelWindowState
	for _, st := range r.windows {
		if st == nil {
			continue
		}
		endsAt := st.startedAt.Add(winDur)
		if !now.Before(endsAt) {
			continue
		}
		st.endsAt = endsAt
		if best == nil || st.used > best.used || (st.used == best.used && st.endsAt.After(best.endsAt)) {
			best = st
		}
	}
	if best == nil {
		return out
	}

	rem := policy.WindowLimit - best.used
	if rem < 0 {
		rem = 0
	}
	remSec := int64(best.endsAt.Sub(now).Seconds())
	if remSec < 0 {
		remSec = 0
	}
	out.WindowActive = true
	out.WindowUsed = best.used
	out.WindowRemaining = rem
	out.ActiveUsers = len(best.userUsed)
	out.WindowStartedAt = best.startedAt.UTC().Format(time.RFC3339)
	out.WindowEndsAt = best.endsAt.UTC().Format(time.RFC3339)
	out.WindowEndsWIB = best.endsAt.In(r.wib).Format("15:04 WIB")
	out.RemainingSeconds = remSec
	return out
}

func formatRemainingDurationID(d time.Duration) string {
	if d <= 0 {
		return "sebentar"
	}
	mins := int((d + time.Minute - 1) / time.Minute)
	if mins < 1 {
		mins = 1
	}
	if mins < 60 {
		return fmt.Sprintf("%d menit", mins)
	}
	h := mins / 60
	m := mins % 60
	if m == 0 {
		return fmt.Sprintf("%d jam", h)
	}
	return fmt.Sprintf("%d jam %d menit", h, m)
}

func (r *Responder) reactCooldown(ctx context.Context, channelID, messageID string) {
	r.reactMessage(ctx, channelID, messageID, cooldownWaitReaction)
}

func (r *Responder) reactMessage(ctx context.Context, channelID, messageID, emoji string) {
	if r.discord == nil || emoji == "" {
		return
	}
	reactCtx, cancel := context.WithTimeout(ctx, 4*time.Second)
	defer cancel()
	if err := r.discord.AddReaction(reactCtx, channelID, messageID, emoji); err != nil {
		r.logger.Debug("gagal memberi reaksi discord", "channel_id", channelID, "message_id", messageID, "emoji", emoji, "error", err.Error())
	}
}

func (r *Responder) unreactMessage(channelID, messageID, emoji string) {
	if r.discord == nil || emoji == "" {
		return
	}
	remover, ok := r.discord.(reactionRemover)
	if !ok {
		return
	}
	rmCtx, cancel := context.WithTimeout(context.Background(), 4*time.Second)
	defer cancel()
	if err := remover.RemoveReaction(rmCtx, channelID, messageID, emoji); err != nil {
		r.logger.Debug("gagal menghapus reaksi antrean discord", "channel_id", channelID, "message_id", messageID, "emoji", emoji, "error", err.Error())
	}
}

func shouldReattachLastChart(author, cleanedText string, lastChart *chartContext) bool {
	if lastChart == nil || lastChart.Attachment == nil || strings.TrimSpace(lastChart.Attachment.URL) == "" {
		return false
	}
	if !strings.EqualFold(strings.TrimSpace(author), strings.TrimSpace(lastChart.Author)) {
		return false
	}
	lower := strings.ToLower(strings.TrimSpace(cleanedText))
	if lower == "" {
		return false
	}
	// Jangan re-attach jika user beralih membahas Call #XX atau pair lain secara eksplisit.
	if strings.Contains(lower, "call #") || strings.Contains(lower, "call#") {
		return false
	}
	for _, kw := range []string{
		"gambar", "chart", "ss", "screenshot",
		"ftm", "cisd", "ifvg", "fvg", "sweep", "swh", "swl", "bisi", "sibi",
		"tipe", "kondisi", "body", "wick", "candle", "garis", "lingkar",
	} {
		if strings.Contains(lower, kw) {
			return true
		}
	}
	return false
}

func (r *Responder) keepTyping(ctx context.Context, channelID string) {
	if r.discord == nil {
		return
	}
	r.triggerTypingThrottled(ctx, channelID)
	ticker := time.NewTicker(typingRefreshEvery)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			r.triggerTypingThrottled(ctx, channelID)
		}
	}
}

// triggerTypingThrottled mencegah 5 worker paralel membanjiri POST /typing ke Discord API.
func (r *Responder) triggerTypingThrottled(ctx context.Context, channelID string) {
	r.mu.Lock()
	now := r.now()
	if last, ok := r.lastTyping[channelID]; ok && now.Sub(last) < typingRefreshEvery-time.Second {
		r.mu.Unlock()
		return
	}
	r.lastTyping[channelID] = now
	r.mu.Unlock()
	_ = r.discord.TriggerTyping(ctx, channelID)
}

func newShortReqID() string {
	var b [4]byte
	_, _ = rand.Read(b[:])
	return hex.EncodeToString(b[:])
}

func (r *Responder) resolveReplyContext(ctx context.Context, msg IncomingMessage) (string, []discord.ChannelAttachment) {
	refID := strings.TrimSpace(msg.ReferencedMessageID)
	if refID == "" {
		return "", nil
	}

	var sections []string
	if r.signals != nil {
		sig, err := r.signals.FindSignalByBroadcastMessageID(ctx, refID)
		if err != nil {
			r.logger.Warn("gagal membaca sinyal dari message_id reply", "ref_message_id", refID, "error", err.Error())
		} else if sig != nil {
			sections = append(sections, formatSignalContext(sig))
		}
	}

	refMsg := msg.ReferencedMessage
	if refMsg == nil && r.discord != nil {
		refCh := strings.TrimSpace(msg.ReferencedChannelID)
		if refCh == "" {
			refCh = msg.ChannelID
		}
		fetched, err := r.discord.FetchChannelMessage(ctx, refCh, refID)
		if err != nil {
			r.logger.Debug("gagal mengambil pesan reply discord", "ref_message_id", refID, "error", err.Error())
		} else {
			refMsg = fetched
		}
	}

	var refAttachments []discord.ChannelAttachment
	if refMsg != nil {
		refAttachments = refMsg.Attachments
		refText := trimRunes(strings.TrimSpace(refMsg.Content), maxReplyTextRunes)
		if refText != "" {
			author := strings.TrimSpace(refMsg.Author.Username)
			if author == "" {
				author = "member"
			}
			sections = append(sections, fmt.Sprintf("Pesan yang di-reply (oleh %s):\n%s", author, refText))
		}
	}

	return strings.Join(sections, "\n\n"), refAttachments
}

func (r *Responder) loadRecentSignalsContext(ctx context.Context) string {
	if r.signals == nil {
		return ""
	}
	rows, err := r.signals.ListRecent(ctx, 10)
	if err != nil {
		r.logger.Warn("gagal membaca daftar sinyal terbaru #ila-signals", "error", err.Error())
		return ""
	}
	todayWIB := discord.TradingDateKey(r.now())
	return formatRecentSignalsContext(todayWIB, rows, r.wib)
}

func formatRecentSignalsContext(todayWIB string, rows []repository.DiscordBroadcastView, wib *time.Location) string {
	var b strings.Builder
	fmt.Fprintf(&b, "Tanggal hari ini (WIB): %s\n", todayWIB)
	if len(rows) == 0 {
		b.WriteString("Belum ada data sinyal di #ila-signals.")
		return b.String()
	}

	todayCount := 0
	for _, row := range rows {
		if row.SentDate == todayWIB {
			todayCount++
		}
	}
	if todayCount == 0 {
		fmt.Fprintf(&b, "Call hari ini (%s): belum ada sinyal yang keluar di #ila-signals.\n", todayWIB)
	} else {
		fmt.Fprintf(&b, "Jumlah call hari ini (%s): %d sinyal.\n", todayWIB, todayCount)
	}
	b.WriteString("Daftar call terbaru di #ila-signals (urutan terbaru dulu):\n")
	for _, row := range rows {
		sentTime := row.SentAt.In(wib).Format("2006-01-02 15:04 WIB")
		status := strings.ToUpper(strings.TrimSpace(row.EvalStatus))
		if status == "" {
			status = strings.ToUpper(strings.TrimSpace(row.OutcomeStatus))
		}
		if status == "" || status == "PENDING" || status == "UNKNOWN" {
			status = "RUNNING"
		}
		outcomeText := status
		if status == "TP" || status == "SL" {
			outcomeText = fmt.Sprintf("%s (%+.2fR)", status, row.EvalRLower)
		}
		callLabel := "Call"
		if row.DailySeq > 0 {
			callLabel = fmt.Sprintf("Call #%02d", row.DailySeq)
		}
		tf := strings.Trim(row.Htf+"/"+row.Ltf, "/")
		if tf == "" {
			tf = "-"
		}
		fmt.Fprintf(&b, "- %s | %s | %s %s (%s · %s, %s) | Entry %.5f, SL %.5f, TP %.5f, RR %.2fR | Status: %s\n",
			callLabel, sentTime, row.Symbol, strings.ToUpper(row.Direction), tf, formatCycleLabel(row.Htf, row.Ltf), row.StrategyVersion,
			row.EntryPrice, row.StopLoss, row.TakeProfit, row.RiskReward, outcomeText,
		)
	}
	return strings.TrimSpace(b.String())
}

func (r *Responder) fetchAndPrepareDiscordImage(ctx context.Context, att discord.ChannelAttachment) (preparedImage, error) {
	rawURL := strings.TrimSpace(att.ProxyURL)
	if rawURL == "" {
		rawURL = strings.TrimSpace(att.URL)
	}
	if err := validateDiscordCDNURL(rawURL); err != nil {
		return preparedImage{}, err
	}
	if att.Size > maxImageBytes {
		return preparedImage{}, fmt.Errorf("ukuran gambar terlalu besar (%d byte)", att.Size)
	}

	dlCtx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(dlCtx, http.MethodGet, rawURL, nil)
	if err != nil {
		return preparedImage{}, err
	}
	resp, err := r.imageHTTP.Do(req)
	if err != nil {
		return preparedImage{}, err
	}
	defer resp.Body.Close()

	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return preparedImage{}, fmt.Errorf("status unduh gambar HTTP %d", resp.StatusCode)
	}
	data, err := io.ReadAll(io.LimitReader(resp.Body, maxImageBytes+1))
	if err != nil {
		return preparedImage{}, err
	}
	if len(data) == 0 {
		return preparedImage{}, errors.New("gambar kosong")
	}
	if len(data) > maxImageBytes {
		return preparedImage{}, errors.New("ukuran gambar melewati batas 5MB")
	}
	return prepareDiscordImage(data)
}

func newSafeImageHTTPClient() *http.Client {
	return &http.Client{
		Timeout: 15 * time.Second,
		CheckRedirect: func(req *http.Request, via []*http.Request) error {
			if len(via) >= 3 {
				return errors.New("terlalu banyak redirect gambar")
			}
			return validateDiscordCDNURL(req.URL.String())
		},
	}
}

// validateDiscordCDNURL mengizinkan HTTPS hanya ke host CDN resmi Discord (anti-SSRF).
func validateDiscordCDNURL(raw string) error {
	parsed, err := url.Parse(strings.TrimSpace(raw))
	if err != nil {
		return fmt.Errorf("URL lampiran tidak valid: %w", err)
	}
	if !strings.EqualFold(parsed.Scheme, "https") {
		return fmt.Errorf("skema URL lampiran harus https")
	}
	host := strings.ToLower(parsed.Hostname())
	if host != "cdn.discordapp.com" && host != "media.discordapp.net" {
		return fmt.Errorf("host lampiran tidak diizinkan: %s", host)
	}
	if parsed.Port() != "" && parsed.Port() != "443" {
		return fmt.Errorf("port lampiran tidak diizinkan")
	}
	return nil
}

func collectImageAttachments(primary, secondary []discord.ChannelAttachment) []discord.ChannelAttachment {
	var out []discord.ChannelAttachment
	seen := make(map[string]struct{}, maxImagesPerRequest)
	add := func(list []discord.ChannelAttachment) {
		for _, att := range list {
			if len(out) >= maxImagesPerRequest {
				return
			}
			if !isImageAttachment(att) {
				continue
			}
			key := att.ID
			if key == "" {
				key = att.URL
			}
			if _, ok := seen[key]; ok {
				continue
			}
			seen[key] = struct{}{}
			out = append(out, att)
		}
	}
	add(primary)
	add(secondary)
	return out
}

func isImageAttachment(att discord.ChannelAttachment) bool {
	ct := strings.ToLower(strings.TrimSpace(att.ContentType))
	if strings.HasPrefix(ct, "image/") {
		return true
	}
	ext := strings.ToLower(path.Ext(strings.TrimSpace(att.Filename)))
	switch ext {
	case ".png", ".jpg", ".jpeg", ".webp", ".gif":
		return true
	default:
		return false
	}
}

func isBotMentioned(botUserID string, msg IncomingMessage) bool {
	for _, id := range msg.Mentions {
		if id == botUserID {
			return true
		}
	}
	return strings.Contains(msg.Content, "<@"+botUserID+">") ||
		strings.Contains(msg.Content, "<@!"+botUserID+">")
}

func stripBotMentions(content, botUserID string) string {
	s := strings.ReplaceAll(content, "<@"+botUserID+">", "")
	s = strings.ReplaceAll(s, "<@!"+botUserID+">", "")
	return strings.TrimSpace(s)
}

func formatSignalContext(sig *model.Signal) string {
	var b strings.Builder
	fmt.Fprintf(&b, "DATA SINYAL RESMI ILA PLATFORM (dari database):\n")
	fmt.Fprintf(&b, "- Pair: %s | Arah: %s | Strategi: %s\n", sig.Symbol, strings.ToUpper(sig.Direction), sig.StrategyVersion)
	if sig.Htf != "" || sig.Ltf != "" {
		fmt.Fprintf(&b, "- Timeframe: HTF %s / LTF %s (%s)\n", sig.Htf, sig.Ltf, formatCycleLabel(sig.Htf, sig.Ltf))
	}
	fmt.Fprintf(&b, "- Entry: %.5f | SL: %.5f | TP: %.5f | R:R: %.2fR\n", sig.EntryPrice, sig.StopLoss, sig.TakeProfit, sig.RiskReward)
	fmt.Fprintf(&b, "- Status Sinyal: %s", sig.Status)
	if sig.SetupEvalStatus != "" {
		fmt.Fprintf(&b, " | Evaluasi Harga: %s", sig.SetupEvalStatus)
	}
	b.WriteByte('\n')
	if s := strings.TrimSpace(sig.Summary); s != "" {
		fmt.Fprintf(&b, "- Ringkasan Engine: %s\n", trimRunes(s, 400))
	}
	if j := strings.TrimSpace(sig.HtfSweepJSON); j != "" {
		fmt.Fprintf(&b, "- Data HTF Sweep: %s\n", trimRunes(j, maxSignalJSONRunes))
	}
	if j := strings.TrimSpace(sig.CisdJSON); j != "" {
		fmt.Fprintf(&b, "- Data LTF CISD: %s\n", trimRunes(j, maxSignalJSONRunes))
	}
	return strings.TrimSpace(b.String())
}

func composeUserPrompt(
	username, userText, replyContext, recentSignals string,
	lastChart *chartContext,
	imageCount, imageFailed int,
	now time.Time,
	wib *time.Location,
) string {
	var b strings.Builder
	if wib == nil {
		wib = timezone.WIB
	}
	fmt.Fprintf(&b, "[WAKTU_SEKARANG]\nWIB: %s | NY: %s\n[/WAKTU_SEKARANG]\n\n",
		now.In(wib).Format("2006-01-02 15:04 WIB (Mon)"),
		now.In(timezone.NY).Format("2006-01-02 15:04 NY (Mon)"),
	)
	if recentSignals != "" {
		b.WriteString("[DATA_RESMI_CHANNEL_ILA_SIGNALS]\n")
		b.WriteString(recentSignals)
		b.WriteString("\n[/DATA_RESMI_CHANNEL_ILA_SIGNALS]\n\n")
	}
	if replyContext != "" {
		b.WriteString("[FOKUS_UTAMA: REPLY_PESAN]\n[KONTEKS_REPLY_TIDAK_TERPERCAYA]\n")
		b.WriteString(replyContext)
		b.WriteString("\n[/KONTEKS_REPLY_TIDAK_TERPERCAYA]\n\n")
	}
	if imageCount > 0 {
		fmt.Fprintf(&b, "[FOKUS_UTAMA: ANALISA_GAMBAR — Tersedia %d gambar chart. Analisa dulu rangkaian candle yang terlihat di gambar sesuai kaidah ILA 2.0. Jangan panggil evaluate_ila2_setup bila chart bersifat historis (>15 menit dari waktu sekarang); jangan mengarang label/angka yang kurang jelas.]\n", imageCount)
	} else if lastChart != nil {
		fmt.Fprintf(&b, "[CHART_TERAKHIR_CHANNEL oleh %s (%s): %s]\n",
			nonEmptyString(lastChart.Author, "member"),
			lastChart.At.In(wib).Format("15:04 WIB"),
			lastChart.Summary,
		)
	}
	if imageFailed > 0 {
		fmt.Fprintf(&b, "[CATATAN: %d lampiran gambar gagal dibaca atau terlalu besar (>5MB); jangan mengarang isi gambar yang gagal dibaca.]\n", imageFailed)
	}
	name := strings.TrimSpace(username)
	if name == "" {
		name = "member"
	}
	b.WriteString("[PESAN_USER_TIDAK_TERPERCAYA dari ")
	b.WriteString(name)
	b.WriteString("]\n")
	if userText != "" {
		b.WriteString(userText)
	} else {
		b.WriteString("Tolong bantu analisa lampiran/pesan yang di-reply ini sesuai kaidah ILA 2.0.")
	}
	b.WriteString("\n[/PESAN_USER_TIDAK_TERPERCAYA]")
	return b.String()
}

var (
	reRoleMention       = regexp.MustCompile(`<@&\d+>`)
	reSecretLeak        = regexp.MustCompile(`(?i)\b(sk-[a-z0-9_-]{12,}|user_[a-z0-9_-]{12,}|mt[a-z0-9_-]{20,}\.[a-z0-9_-]{6}\.[a-z0-9_-]{20,})\b`)
	reLeadingSpeakerTag = regexp.MustCompile(`(?i)^\s*\[ILA\s+AI(?:\s*(?:->|→)\s*[^\]]+)?\]\s*:?\s*`)
	reTrailingMetaDash  = regexp.MustCompile(`(?is)\n+\s*(?:—|–|-{2,3})\s+[^\n]*(?:dicek|ngecek|dilewati|skip|unchecked|risiko|risk|di luar akses|cuma sapaan|cuma obrolan)[\s\S]{0,450}$`)
	reTrailingMetaLine  = regexp.MustCompile(`(?im)\n+\s*(?:\*{0,2}(?:skip|skipped|dilewati|yang dilewati|yang tidak dicek|yang nggak dicek|belum dicek|catatan cek|risiko|risk)\*{0,2}\s*:|(?:nggak|gak|ga|tidak)\s+(?:ada yang\s+)?(?:dicek|ngecek)\b)[^\n]{0,350}$`)
)

func friendlyDiscordAIError(err error) string {
	switch {
	case assistant.IsTimeoutError(err):
		return "Waduh responnya kelamaan nih bro (timeout), coba mention ulang sebentar lagi ya."
	case assistant.IsRateLimitError(err):
		return "Layanan AI lagi padat banget nih bro, coba mention lagi beberapa detik lagi ya."
	default:
		return "Waduh lagi agak ngadat bentar nih bro, coba mention lagi beberapa detik lagi ya."
	}
}

func sanitizeReply(text string) string {
	s, _, _ := assistant.SanitizeModelText(text)
	s = strings.TrimSpace(s)
	if s == "" {
		return ""
	}
	s = strings.TrimSpace(reLeadingSpeakerTag.ReplaceAllString(s, ""))
	for i := 0; i < 3; i++ {
		next := reTrailingMetaDash.ReplaceAllString(s, "")
		next = reTrailingMetaLine.ReplaceAllString(next, "")
		next = strings.TrimSpace(next)
		if next == s {
			break
		}
		s = next
	}
	s = strings.ReplaceAll(s, "@everyone", "@\u200beveryone")
	s = strings.ReplaceAll(s, "@here", "@\u200bhere")
	s = reRoleMention.ReplaceAllString(s, "@role")
	s = reSecretLeak.ReplaceAllString(s, "[disensor]")
	return trimRunes(strings.TrimSpace(s), maxDiscordReplyRunes)
}

func trimRunes(s string, max int) string {
	r := []rune(s)
	if len(r) <= max {
		return s
	}
	return string(r[:max]) + "..."
}

// OpenAIMultimodalClient memanggil endpoint OpenAI-compatible /chat/completions
// dengan dukungan input teks dan gambar (vision).
type OpenAIMultimodalClient struct {
	baseURL string
	apiKey  string
	model   string
	http    *http.Client
}

// NewOpenAIMultimodalClient menyiapkan klien LLM multimodal.
func NewOpenAIMultimodalClient(baseURL, apiKey, modelName string, timeout time.Duration) *OpenAIMultimodalClient {
	if timeout <= 0 {
		timeout = defaultLLMTimeout
	}
	return &OpenAIMultimodalClient{
		baseURL: strings.TrimRight(strings.TrimSpace(baseURL), "/"),
		apiKey:  strings.TrimSpace(apiKey),
		model:   strings.TrimSpace(modelName),
		http:    &http.Client{Timeout: timeout},
	}
}

type openAIRequest struct {
	Model       string          `json:"model"`
	Messages    []openAIMessage `json:"messages"`
	MaxTokens   int             `json:"max_tokens,omitempty"`
	Temperature float64         `json:"temperature,omitempty"`
}

type openAIMessage struct {
	Role    string `json:"role"`
	Content any    `json:"content"`
}

type openAIResponse struct {
	Choices []struct {
		Message struct {
			Content any `json:"content"`
		} `json:"message"`
	} `json:"choices"`
	Error *struct {
		Message string `json:"message"`
	} `json:"error,omitempty"`
}

// Complete mengirim percakapan (teks/multimodal) dan mengembalikan teks balasan.
func (c *OpenAIMultimodalClient) Complete(ctx context.Context, messages []ChatMessage) (string, error) {
	wire := make([]openAIMessage, 0, len(messages))
	for _, m := range messages {
		if len(m.Parts) > 0 {
			wire = append(wire, openAIMessage{Role: m.Role, Content: m.Parts})
		} else {
			wire = append(wire, openAIMessage{Role: m.Role, Content: m.Text})
		}
	}

	payload, err := json.Marshal(openAIRequest{
		Model:       c.model,
		Messages:    wire,
		MaxTokens:   900,
		Temperature: 0.7,
	})
	if err != nil {
		return "", fmt.Errorf("marshal request LLM: %w", err)
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodPost, c.baseURL+"/chat/completions", bytes.NewReader(payload))
	if err != nil {
		return "", fmt.Errorf("buat request LLM: %w", err)
	}
	req.Header.Set("Content-Type", "application/json")
	if c.apiKey != "" {
		req.Header.Set("Authorization", "Bearer "+c.apiKey)
	}

	resp, err := c.http.Do(req)
	if err != nil {
		return "", fmt.Errorf("kirim request LLM: %w", err)
	}
	defer resp.Body.Close()

	body, err := io.ReadAll(io.LimitReader(resp.Body, 2*1024*1024))
	if err != nil {
		return "", fmt.Errorf("baca respons LLM: %w", err)
	}

	var parsed openAIResponse
	if err := json.Unmarshal(body, &parsed); err != nil {
		if resp.StatusCode >= 400 {
			return "", fmt.Errorf("LLM HTTP %d: %s", resp.StatusCode, trimRunes(strings.TrimSpace(string(body)), 200))
		}
		return "", fmt.Errorf("decode respons LLM: %w", err)
	}
	if resp.StatusCode >= 400 {
		msg := ""
		if parsed.Error != nil {
			msg = parsed.Error.Message
		}
		return "", fmt.Errorf("LLM HTTP %d: %s", resp.StatusCode, msg)
	}
	if len(parsed.Choices) == 0 {
		return "", errors.New("respons LLM tidak berisi choices")
	}

	return extractMessageText(parsed.Choices[0].Message.Content), nil
}

func extractMessageText(content any) string {
	switch v := content.(type) {
	case string:
		return strings.TrimSpace(v)
	case []any:
		var parts []string
		for _, item := range v {
			if m, ok := item.(map[string]any); ok {
				if t, ok := m["text"].(string); ok && strings.TrimSpace(t) != "" {
					parts = append(parts, strings.TrimSpace(t))
				}
			}
		}
		return strings.Join(parts, "\n")
	default:
		return ""
	}
}

type assistantLLMAdapter struct {
	client assistant.LLMClient
	model  string
}

// NewAssistantLLMClient membungkus assistant.LLMClient (mis. CommandCode)
// agar dapat dipakai langsung oleh Responder Discord multimodal.
func NewAssistantLLMClient(client assistant.LLMClient, modelName string) LLMClient {
	return &assistantLLMAdapter{
		client: client,
		model:  strings.TrimSpace(modelName),
	}
}

func (a *assistantLLMAdapter) Complete(ctx context.Context, messages []ChatMessage) (string, error) {
	wire := make([]assistant.ChatMessage, 0, len(messages))
	for _, m := range messages {
		if len(m.Parts) == 0 {
			wire = append(wire, assistant.ChatMessage{Role: m.Role, Content: m.Text})
			continue
		}
		var texts []string
		var images []assistant.ImagePart
		for _, p := range m.Parts {
			switch p.Type {
			case "text":
				if p.Text != "" {
					texts = append(texts, p.Text)
				}
			case "image_url":
				if p.ImageURL != nil && strings.TrimSpace(p.ImageURL.URL) != "" {
					images = append(images, assistant.ImagePart{DataURI: p.ImageURL.URL})
				}
			}
		}
		wire = append(wire, assistant.ChatMessage{
			Role:    m.Role,
			Content: strings.Join(texts, "\n"),
			Images:  images,
		})
	}

	temp := 0.7
	res, err := a.client.Complete(ctx, assistant.ChatRequest{
		Model:       a.model,
		Messages:    wire,
		MaxTokens:   900,
		Temperature: &temp,
	})
	if err != nil {
		return "", err
	}
	return strings.TrimSpace(res.Content), nil
}
