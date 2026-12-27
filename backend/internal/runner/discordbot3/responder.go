package discordbot3

import (
	"context"
	"crypto/rand"
	"encoding/hex"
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
	"ila/backend/internal/timezone"
)

const (
	defaultCooldown       = 3 * time.Second
	defaultConcurrency    = 3
	defaultQueueSize      = 10
	defaultLLMTimeout     = 75 * time.Second
	maxDiscordToolRounds  = 4
	maxToolCallsPerRound  = 3
	maxImagesPerRequest   = 2
	maxImageBytes         = 5 * 1024 * 1024
	maxUserTextRunes      = 2000
	maxReplyTextRunes     = 1000
	maxDiscordChunkRunes  = 1900
	maxDiscordReplyChunks = 3
	maxHistoryBuckets     = 16
	maxCooldownBuckets    = 256
	typingRefreshEvery    = 8 * time.Second
	cooldownWaitReaction  = "⏱️"
	queueWaitingReaction  = "⏳"
	queueFullDropReaction = "🚦"
)

// DiscordAPI adalah subset operasi REST Discord yang dibutuhkan responder ILA AI 3.0.
type DiscordAPI interface {
	TriggerTyping(ctx context.Context, channelID string) error
	SendChannelReply(ctx context.Context, channelID, replyToMessageID, content string) error
	FetchChannelMessage(ctx context.Context, channelID, messageID string) (*discord.ChannelMessage, error)
	AddReaction(ctx context.Context, channelID, messageID, emoji string) error
}

type reactionRemover interface {
	RemoveReaction(ctx context.Context, channelID, messageID, emoji string) error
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
	MemberRoles         []string
	Mentions            []string
	ReferencedMessageID string
	ReferencedChannelID string
	ReferencedMessage   *discord.ChannelMessage
	Attachments         []discord.ChannelAttachment
}

// Config mengatur perilaku responder mandiri ILA AI 3.0 khusus channel private Head.
type Config struct {
	AllowedChannels []string
	AllowedRoles    []string // Opsional: bila diisi, pengirim wajib memiliki minimal satu role ini.
	Cooldown        time.Duration
	MaxConcurrency  int
	MaxQueueSize    int
	LLMTimeout      time.Duration
	SystemPrompt    string // Opsional untuk test; kosong -> muat knowledge/discord3/*.md + ila3/*.md.

	ToolLLM       assistant.LLMClient
	Model         string
	CompactModel  string
	CandleFetcher CandleFetcher
	PairCatalog   PairCatalog
}

// Responder memproses mention/reply @ILA AI 3.0 secara mandiri di channel private yang diizinkan.
type Responder struct {
	discord      DiscordAPI
	signals      ILA3SignalLookup
	toolLLM      assistant.LLMClient
	modelName    string
	compactModel string
	tools        *discord3ToolExecutor
	toolDefs     []assistant.ToolDefinition
	memory       *channelMemoryStore
	imageHTTP    *http.Client
	logger       *slog.Logger
	systemPrompt string
	allowedCh    map[string]struct{}
	allowedRoles map[string]struct{}
	cooldown     time.Duration
	llmTimeout   time.Duration
	queueSem     chan struct{}
	workerSem    chan struct{}
	now          func() time.Time
	wib          *time.Location

	mu         sync.Mutex
	inFlight   map[string]bool
	lastReply  map[string]time.Time
	lastTyping map[string]time.Time
}

// NewResponder membuat responder mandiri untuk bot Discord ILA AI 3.0.
func NewResponder(api DiscordAPI, signals ILA3SignalLookup, logger *slog.Logger, cfg Config) (*Responder, error) {
	if logger == nil {
		logger = slog.Default()
	}
	sysPrompt := strings.TrimSpace(cfg.SystemPrompt)
	if sysPrompt == "" {
		loaded, err := knowledge.DiscordILA3SystemPrompt()
		if err != nil {
			return nil, fmt.Errorf("memuat knowledge Discord ILA 3.0: %w", err)
		}
		sysPrompt = loaded
	}

	allowedCh := make(map[string]struct{}, len(cfg.AllowedChannels))
	for _, ch := range cfg.AllowedChannels {
		if id := strings.TrimSpace(ch); id != "" {
			allowedCh[id] = struct{}{}
		}
	}
	allowedRoles := make(map[string]struct{}, len(cfg.AllowedRoles))
	for _, roleID := range cfg.AllowedRoles {
		if id := strings.TrimSpace(roleID); id != "" {
			allowedRoles[id] = struct{}{}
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

	toolExec := newDiscord3ToolExecutor(signals, cfg.CandleFetcher, cfg.PairCatalog, wib, nowFn)
	var toolDefs []assistant.ToolDefinition
	if cfg.ToolLLM != nil {
		toolDefs = discord3ToolDefinitions()
	}

	return &Responder{
		discord:      api,
		signals:      signals,
		toolLLM:      cfg.ToolLLM,
		modelName:    strings.TrimSpace(cfg.Model),
		compactModel: compactModel,
		tools:        toolExec,
		toolDefs:     toolDefs,
		memory:       newChannelMemoryStore(maxHistoryBuckets, channelIdleReset, wib, nowFn),
		imageHTTP:    newSafeImageHTTPClient(),
		logger:       logger,
		systemPrompt: sysPrompt,
		allowedCh:    allowedCh,
		allowedRoles: allowedRoles,
		cooldown:     cooldown,
		llmTimeout:   llmTimeout,
		queueSem:     make(chan struct{}, concurrency+queueSize),
		workerSem:    make(chan struct{}, concurrency),
		now:          nowFn,
		wib:          wib,
		inFlight:     make(map[string]bool),
		lastReply:    make(map[string]time.Time),
		lastTyping:   make(map[string]time.Time),
	}, nil
}

// HandleMessage mengevaluasi satu pesan Discord dan membalas jika lolos seluruh gerbang akses.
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
	if !r.hasAllowedRole(msg.MemberRoles) {
		return
	}
	if !isTriggeredForBot(botID, msg) {
		return
	}

	startedAt := r.now()

	if reason, ok := r.acquireUserSlot(msg.AuthorID, r.cooldown); !ok {
		r.logger.Warn("pesan discord ILA AI 3.0 ditolak gerbang user",
			"evt", "discord3.ai.dropped",
			"channel_id", msg.ChannelID,
			"msg_id", msg.ID,
			"author", msg.AuthorUsername,
			"reason", reason,
		)
		r.reactMessage(ctx, msg.ChannelID, msg.ID, cooldownWaitReaction)
		return
	}
	defer r.releaseUserSlot(msg.AuthorID)

	select {
	case r.queueSem <- struct{}{}:
		defer func() { <-r.queueSem }()
	default:
		r.logger.Warn("antrean discord ILA AI 3.0 penuh",
			"evt", "discord3.ai.dropped",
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

	if cleanedText == "" && !hasAttachments && strings.TrimSpace(msg.ReferencedMessageID) == "" {
		reply := "Siap! **ILA AI 3.0** aktif (Quarterly Theory + SSMT 1A + CISD `v3.2.0`). Kirim pair/cycle, screenshot chart, atau pertanyaan aturan New ILA 3.0 untuk dicek."
		if err := r.discord.SendChannelReply(ctx, msg.ChannelID, msg.ID, reply); err != nil {
			r.logger.Warn("gagal balas sapaan discord ILA AI 3.0", "channel_id", msg.ChannelID, "error", err.Error())
		}
		return
	}

	reqID := newShortReqID()
	r.logger.Info("pesan discord ILA AI 3.0 masuk antrean",
		"evt", "discord3.ai.queued",
		"req_id", reqID,
		"channel_id", msg.ChannelID,
		"msg_id", msg.ID,
		"author", msg.AuthorUsername,
		"has_images", hasAttachments,
		"has_reply", strings.TrimSpace(msg.ReferencedMessageID) != "",
	)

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

	replyContextText, refAttachments := r.resolveReplyContext(ctx, msg)
	memSnap := r.memory.Snapshot(msg.ChannelID)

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
		prep, err := r.fetchAndPrepareDiscordImage(ctx, att)
		if err != nil {
			imageFailedCount++
			r.logger.Warn("gagal unduh gambar lampiran discord ILA AI 3.0",
				"evt", "discord3.ai.image_error",
				"req_id", reqID,
				"filename", att.Filename,
				"error", err.Error(),
			)
			continue
		}
		preparedImgs = append(preparedImgs, prep)
	}

	userPromptText := composeUserPrompt(
		msg.AuthorUsername,
		cleanedText,
		replyContextText,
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
	} else {
		callErr = errors.New("klien LLM Discord ILA AI 3.0 belum dikonfigurasi")
	}

	cancelTyping()
	if callErr != nil {
		r.logger.Error("panggilan LLM discord ILA AI 3.0 gagal",
			"evt", "discord3.ai.llm_error",
			"req_id", reqID,
			"channel_id", msg.ChannelID,
			"msg_id", msg.ID,
			"author", msg.AuthorUsername,
			"error", callErr.Error(),
			"total_ms", r.now().Sub(startedAt).Milliseconds(),
		)
		_ = r.discord.SendChannelReply(ctx, msg.ChannelID, msg.ID, friendlyError(callErr))
		return
	}

	finalReply := sanitizeReply(rawReply)
	fallbackEmpty := false
	if finalReply == "" {
		fallbackEmpty = true
		finalReply = "Maaf, ILA AI 3.0 gagal menyusun jawaban dari respons model. Silakan mention ulang pertanyaannya."
	}

	chunks := splitDiscordReply(finalReply, maxDiscordChunkRunes, maxDiscordReplyChunks)
	for i, chunk := range chunks {
		replyRef := msg.ID
		if i > 0 {
			replyRef = ""
		}
		if err := r.discord.SendChannelReply(ctx, msg.ChannelID, replyRef, chunk); err != nil {
			r.logger.Error("gagal mengirim balasan discord ILA AI 3.0",
				"evt", "discord3.ai.reply_error",
				"req_id", reqID,
				"chunk", i+1,
				"channel_id", msg.ChannelID,
				"error", err.Error(),
			)
			return
		}
	}

	r.logger.Info("balasan discord ILA AI 3.0 terkirim",
		"evt", "discord3.ai.completed",
		"req_id", reqID,
		"channel_id", msg.ChannelID,
		"msg_id", msg.ID,
		"author", msg.AuthorUsername,
		"rounds", rounds,
		"tools_used", toolsUsed,
		"chunks", len(chunks),
		"reply_chars", len([]rune(finalReply)),
		"total_ms", r.now().Sub(startedAt).Milliseconds(),
	)

	if !fallbackEmpty {
		memUserText := cleanedText
		chartNote := ""
		var chartCtx *chartContext
		if len(preparedImgs) > 0 && !reattachedLastChart {
			chartNote = fmt.Sprintf("melampirkan %d gambar chart", len(preparedImgs))
			if memUserText == "" {
				memUserText = "[Mengirim gambar chart untuk dianalisa ILA 3.0]"
			}
			var savedAtt *discord.ChannelAttachment
			if len(imageAtts) > 0 {
				attCopy := imageAtts[0]
				savedAtt = &attCopy
			}
			chartCtx = &chartContext{
				Author:     msg.AuthorUsername,
				MessageID:  msg.ID,
				Summary:    trimRunes(finalReply, 400),
				Attachment: savedAtt,
				At:         r.now(),
			}
		}
		if replyContextText != "" {
			memUserText = "[Merujuk pesan sebelumnya] " + memUserText
		}
		turn := channelTurn{
			MessageID: msg.ID,
			Author:    msg.AuthorUsername,
			UserText:  trimRunes(memUserText, 600),
			ChartNote: chartNote,
			BotReply:  trimRunes(finalReply, 900),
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
	temp := 0.2
	// Model reasoning (DeepSeek via CommandCode) menghitung reasoningTokens + textTokens
	// ke dalam max_tokens. Beri budget lega agar reasoning + analisa 6 lapis New ILA 3.0
	// tidak pernah terpotong di tengah kalimat.
	maxTok := 4608
	if hasImages {
		maxTok = 5120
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
				"Semua data tool di atas sudah final. Langsung berikan jawaban lengkap dan terstruktur untuk Owner/Head dalam bahasa Indonesia berdasarkan data tersebut. Dilarang memanggil tool lagi dan dilarang menulis tag internal apa pun.",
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

		r.logger.Info("putaran LLM discord ILA AI 3.0 selesai",
			"evt", "discord3.ai.llm_round",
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
			"recovery", "",
			"dur_ms", r.now().Sub(roundStart).Milliseconds(),
		)
		if roundLeaked {
			r.logger.Warn("kebocoran markup DSML/thinking disaring pada discord ILA AI 3.0",
				"evt", "discord3.ai.markup_leaked",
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
				content = ""
			}
			if content == "" && (res.FinishReason == "length" || roundLeaked) {
				retryMsgs := assistant.FlattenToolContextForFinalRound(
					messages,
					"Putaran sebelumnya habis di penalaran internal tanpa menghasilkan teks jawaban. JANGAN hitung ulang seluruh candle satu per satu dari awal. Berpikir singkat saja lalu LANGSUNG tulis jawaban akhir terstruktur dalam bahasa Indonesia berdasarkan data yang sudah ada. Dilarang memanggil tool dan dilarang menulis tag internal apa pun.",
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
					r.logger.Warn("recovery empty-reply discord ILA AI 3.0 gagal",
						"evt", "discord3.ai.llm_round",
						"req_id", reqID,
						"round", rounds,
						"model", r.modelName,
						"recovery", "empty_retry",
						"timeout", assistant.IsTimeoutError(retryErr),
						"error", retryErr.Error(),
						"dur_ms", r.now().Sub(retryStart).Milliseconds(),
					)
					if assistant.IsTimeoutError(retryErr) {
						return "", rounds, toolsUsed, retryErr
					}
				} else if retryRes != nil {
					retryClean, retryExtraLeak, _ := assistant.SanitizeModelText(retryRes.Content)
					retryDSML := retryRes.DSMLLeaked || assistant.ContainsDSMLMarkup(retryRes.Content)
					retryLeaked := retryRes.MarkupLeaked || retryExtraLeak || retryDSML
					r.logger.Info("recovery empty-reply discord ILA AI 3.0 selesai",
						"evt", "discord3.ai.llm_round",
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
						"recovery", "empty_retry",
						"dur_ms", r.now().Sub(retryStart).Milliseconds(),
					)
					if retryDSML {
						content = ""
					} else {
						content = strings.TrimSpace(retryClean)
					}
				}
			} else if content != "" && res.FinishReason == "length" {
				// Jawaban terpotong di tengah kalimat karena max_tokens habis oleh reasoning+text:
				// lakukan 1x continuation otomatis agar analisis tetap utuh sampai poin akhir.
				contMsgs := assistant.FlattenToolContextForFinalRound(
					messages,
					"Semua data tool sudah final. Dilarang memanggil tool dan dilarang menulis tag internal apa pun.",
				)
				contMsgs = append(contMsgs,
					assistant.ChatMessage{Role: "assistant", Content: content},
					assistant.ChatMessage{
						Role:    "user",
						Content: "Jawabanmu di atas terpotong karena batas token. Lanjutkan TEPAT dari karakter terakhir tanpa mengulang bagian yang sudah ditulis, dan selesaikan analisa New ILA 3.0 sampai poin terakhir.",
					},
				)
				contStart := r.now()
				contRes, contErr := r.toolLLM.Complete(ctx, assistant.ChatRequest{
					Model:       r.modelName,
					Messages:    contMsgs,
					Temperature: &temp,
					MaxTokens:   6144,
					SessionID:   sessionID,
				})
				if contErr != nil {
					r.logger.Warn("continuation partial-reply discord ILA AI 3.0 gagal",
						"evt", "discord3.ai.llm_round",
						"req_id", reqID,
						"round", rounds,
						"model", r.modelName,
						"recovery", "length_continue",
						"timeout", assistant.IsTimeoutError(contErr),
						"error", contErr.Error(),
						"dur_ms", r.now().Sub(contStart).Milliseconds(),
					)
				} else if contRes != nil {
					contClean, contExtraLeak, _ := assistant.SanitizeModelText(contRes.Content)
					contDSML := contRes.DSMLLeaked || assistant.ContainsDSMLMarkup(contRes.Content)
					contLeaked := contRes.MarkupLeaked || contExtraLeak || contDSML
					r.logger.Info("continuation partial-reply discord ILA AI 3.0 selesai",
						"evt", "discord3.ai.llm_round",
						"req_id", reqID,
						"round", rounds,
						"model", r.modelName,
						"finish_reason", contRes.FinishReason,
						"in_tok", contRes.Usage.InputTokens,
						"cached_in_tok", contRes.Usage.CachedInputTokens,
						"reason_tok", contRes.Usage.ReasoningTokens,
						"text_tok", contRes.Usage.TextTokens,
						"tool_calls", len(contRes.ToolCalls),
						"markup_leaked", contLeaked,
						"dsml_leaked", contDSML,
						"recovery", "length_continue",
						"dur_ms", r.now().Sub(contStart).Milliseconds(),
					)
					if !contDSML {
						if piece := strings.TrimSpace(contClean); piece != "" {
							content = joinContinuedReply(content, piece)
						}
					}
				}
			}
			return content, rounds, toolsUsed, nil
		}

		tcs := res.ToolCalls
		if len(tcs) > maxToolCallsPerRound {
			tcs = tcs[:maxToolCallsPerRound]
		}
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
			logFn("eksekusi tool discord ILA AI 3.0",
				"evt", "discord3.ai.tool_call",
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

func (r *Responder) executeAsyncCompaction(job *compactionJob) {
	ctx, cancel := context.WithTimeout(context.Background(), channelCompactionTimout)
	defer cancel()

	out, err := runChannelCompaction(ctx, r.toolLLM, r.compactModel, r.wib, job)
	if err != nil {
		r.memory.FinishCompactionFailed(job.ChannelID, job.SessionID)
		r.logger.Warn("compaction memori channel ILA AI 3.0 gagal", "channel_id", job.ChannelID, "err", err.Error())
		return
	}
	r.memory.ApplyCompaction(job.ChannelID, job.SessionID, len(job.Folded), out.RollingSummary, out.ChannelMemory)
}

func (r *Responder) hasAllowedRole(memberRoles []string) bool {
	if len(r.allowedRoles) == 0 {
		return true
	}
	for _, roleID := range memberRoles {
		if _, ok := r.allowedRoles[strings.TrimSpace(roleID)]; ok {
			return true
		}
	}
	return false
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

func (r *Responder) reactMessage(ctx context.Context, channelID, messageID, emoji string) {
	if r.discord == nil || emoji == "" {
		return
	}
	reactCtx, cancel := context.WithTimeout(ctx, 4*time.Second)
	defer cancel()
	_ = r.discord.AddReaction(reactCtx, channelID, messageID, emoji)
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
	_ = remover.RemoveReaction(rmCtx, channelID, messageID, emoji)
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

func (r *Responder) resolveReplyContext(ctx context.Context, msg IncomingMessage) (string, []discord.ChannelAttachment) {
	refID := strings.TrimSpace(msg.ReferencedMessageID)
	if refID == "" {
		return "", nil
	}

	refMsg := msg.ReferencedMessage
	if refMsg == nil && r.discord != nil {
		refCh := strings.TrimSpace(msg.ReferencedChannelID)
		if refCh == "" {
			refCh = msg.ChannelID
		}
		fetched, err := r.discord.FetchChannelMessage(ctx, refCh, refID)
		if err == nil {
			refMsg = fetched
		}
	}
	if refMsg == nil {
		return "", nil
	}

	refText := trimRunes(strings.TrimSpace(refMsg.Content), maxReplyTextRunes)
	if refText == "" {
		return "", refMsg.Attachments
	}
	author := strings.TrimSpace(refMsg.Author.Username)
	if author == "" {
		author = "head"
	}
	return fmt.Sprintf("Pesan yang di-reply (oleh %s):\n%s", author, refText), refMsg.Attachments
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
	switch strings.ToLower(path.Ext(strings.TrimSpace(att.Filename))) {
	case ".png", ".jpg", ".jpeg", ".webp", ".gif":
		return true
	default:
		return false
	}
}

func isTriggeredForBot(botUserID string, msg IncomingMessage) bool {
	for _, id := range msg.Mentions {
		if id == botUserID {
			return true
		}
	}
	if strings.Contains(msg.Content, "<@"+botUserID+">") || strings.Contains(msg.Content, "<@!"+botUserID+">") {
		return true
	}
	if msg.ReferencedMessage != nil && msg.ReferencedMessage.Author.ID == botUserID {
		return true
	}
	return false
}

func stripBotMentions(content, botUserID string) string {
	s := strings.ReplaceAll(content, "<@"+botUserID+">", "")
	s = strings.ReplaceAll(s, "<@!"+botUserID+">", "")
	return strings.TrimSpace(s)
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
	for _, kw := range []string{
		"gambar", "chart", "ss", "screenshot",
		"ssmt", "quarter", "q1", "q2", "q3", "q4", "q_masuk", "cycle",
		"ftm", "cisd", "ifvg", "fvg", "swh", "swl", "bisi", "sibi", "erl", "irl",
		"model", "body", "wick", "candle", "garis",
	} {
		if strings.Contains(lower, kw) {
			return true
		}
	}
	return false
}

func composeUserPrompt(
	username, userText, replyContext string,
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
	if replyContext != "" {
		b.WriteString("[FOKUS_UTAMA: REPLY_PESAN]\n[KONTEKS_REPLY]\n")
		b.WriteString(replyContext)
		b.WriteString("\n[/KONTEKS_REPLY]\n\n")
	}
	if imageCount > 0 {
		fmt.Fprintf(&b, "[FOKUS_UTAMA: ANALISA_GAMBAR — Tersedia %d gambar chart. Evaluasi sesuai kaidah New ILA 3.0 (HTF KL -> q_masuk -> SSMT 1A -> LTF CISD ERL). Jangan panggil evaluate_ila3_setup bila chart historis (>15 menit dari waktu sekarang); nyatakan perkiraan jika angka dari gambar.]\n", imageCount)
	} else if lastChart != nil {
		fmt.Fprintf(&b, "[CHART_TERAKHIR_CHANNEL oleh %s (%s): %s]\n",
			nonEmptyString(lastChart.Author, "head"),
			lastChart.At.In(wib).Format("15:04 WIB"),
			lastChart.Summary,
		)
	}
	if imageFailed > 0 {
		fmt.Fprintf(&b, "[CATATAN: %d lampiran gambar gagal dibaca atau terlalu besar (>5MB); jangan mengarang isi gambar yang gagal dibaca.]\n", imageFailed)
	}
	name := strings.TrimSpace(username)
	if name == "" {
		name = "head"
	}
	b.WriteString("[PESAN_USER dari ")
	b.WriteString(name)
	b.WriteString("]\n")
	if userText != "" {
		b.WriteString(userText)
	} else {
		b.WriteString("Tolong evaluasi lampiran/pesan yang di-reply ini sesuai kaidah New ILA 3.0.")
	}
	b.WriteString("\n[/PESAN_USER]")
	return b.String()
}

var (
	reRoleMention       = regexp.MustCompile(`<@&\d+>`)
	reSecretLeak        = regexp.MustCompile(`(?i)\b(sk-[a-z0-9_-]{12,}|user_[a-z0-9_-]{12,}|mt[a-z0-9_-]{20,}\.[a-z0-9_-]{6}\.[a-z0-9_-]{20,})\b`)
	reLeadingSpeakerTag = regexp.MustCompile(`(?i)^\s*\[ILA\s+AI(?:\s*3\.0)?(?:\s*(?:->|→)\s*[^\]]+)?\]\s*:?\s*`)
)

func friendlyError(err error) string {
	switch {
	case assistant.IsTimeoutError(err):
		return "Respon LLM timeout saat memproses permintaan ILA 3.0, silakan mention ulang sebentar lagi."
	case assistant.IsRateLimitError(err):
		return "Layanan LLM sedang rate-limit, silakan coba lagi beberapa detik lagi."
	default:
		return "Terjadi gangguan sementara pada layanan LLM ILA AI 3.0, silakan coba lagi sebentar lagi."
	}
}

func sanitizeReply(text string) string {
	s, _, _ := assistant.SanitizeModelText(text)
	s = strings.TrimSpace(s)
	if s == "" {
		return ""
	}
	s = strings.TrimSpace(reLeadingSpeakerTag.ReplaceAllString(s, ""))
	s = strings.ReplaceAll(s, "@everyone", "@\u200beveryone")
	s = strings.ReplaceAll(s, "@here", "@\u200bhere")
	s = reRoleMention.ReplaceAllString(s, "@role")
	s = reSecretLeak.ReplaceAllString(s, "[disensor]")
	return strings.TrimSpace(s)
}

// joinContinuedReply menyambung lanjutan teks yang terpotong FinishReason="length"
// tanpa merusak potongan kata di tengah kalimat atau struktur markdown.
func joinContinuedReply(head, tail string) string {
	head = strings.TrimRight(head, " \t")
	tail = strings.TrimLeft(tail, " \t")
	if head == "" {
		return tail
	}
	if tail == "" {
		return head
	}
	if strings.HasPrefix(tail, "\n") || strings.HasSuffix(head, "\n") {
		return head + tail
	}
	// Jika lanjutan diawali heading/bullet markdown atau poin bernomor, pisahkan dengan newline.
	if strings.HasPrefix(tail, "#") || strings.HasPrefix(tail, "- ") || strings.HasPrefix(tail, "* ") || strings.HasPrefix(tail, "**") {
		return head + "\n" + tail
	}
	headRunes := []rune(head)
	tailRunes := []rune(tail)
	last := headRunes[len(headRunes)-1]
	first := tailRunes[0]
	// Jika berakhir di tengah kata/tanda buka (mis. "terkonfirm" + "asi", "Q2 (" + "00-06 NY)"),
	// sambung langsung tanpa spasi tambahan.
	if isWordContinuation(last, first) {
		return head + tail
	}
	return head + " " + tail
}

func isWordContinuation(last, first rune) bool {
	if last == '(' || last == '[' || last == '`' || last == '/' || last == '-' {
		return true
	}
	if first == ')' || first == ']' || first == ',' || first == '.' || first == ':' || first == ';' || first == '`' {
		return true
	}
	isAlphaNum := func(r rune) bool {
		return (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9')
	}
	return isAlphaNum(last) && (first >= 'a' && first <= 'z')
}

// splitDiscordReply memecah teks panjang menjadi maksimal maxChunks pesan yang
// masing-masing berada di bawah batas 2000 karakter Discord tanpa memotong tengah baris.
func splitDiscordReply(text string, maxRunes, maxChunks int) []string {
	text = strings.TrimSpace(text)
	if text == "" {
		return nil
	}
	if maxRunes <= 0 {
		maxRunes = maxDiscordChunkRunes
	}
	if maxChunks <= 0 {
		maxChunks = 1
	}

	runes := []rune(text)
	if len(runes) <= maxRunes {
		return []string{text}
	}

	out := make([]string, 0, maxChunks)
	rem := runes
	for len(rem) > 0 && len(out) < maxChunks {
		if len(rem) <= maxRunes {
			out = append(out, strings.TrimSpace(string(rem)))
			break
		}
		if len(out) == maxChunks-1 {
			cut := maxRunes - 3
			if cut < 1 {
				cut = maxRunes
			}
			out = append(out, strings.TrimSpace(string(rem[:cut]))+"...")
			break
		}
		splitAt := maxRunes
		for i := maxRunes; i > maxRunes/2; i-- {
			if rem[i-1] == '\n' {
				splitAt = i
				break
			}
		}
		out = append(out, strings.TrimSpace(string(rem[:splitAt])))
		rem = []rune(strings.TrimLeft(string(rem[splitAt:]), "\n"))
	}
	return out
}

func trimRunes(s string, max int) string {
	r := []rune(s)
	if len(r) <= max {
		return s
	}
	return string(r[:max]) + "..."
}

func newShortReqID() string {
	var b [4]byte
	_, _ = rand.Read(b[:])
	return hex.EncodeToString(b[:])
}
