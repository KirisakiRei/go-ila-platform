package discord

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"math"
	"mime/multipart"
	"net/http"
	"net/textproto"
	"net/url"
	"strconv"
	"strings"
	"time"

	"ila/backend/internal/model"
)

const (
	colorBuy     = 0x16A34A // green-600
	colorSell    = 0xDC2626 // red-600
	colorNeutral = 0x64748B // slate-500

	maxRecapLines = 20
)

// EmbedField merepresentasikan satu kolom pada Discord Embed.
type EmbedField struct {
	Name   string `json:"name"`
	Value  string `json:"value"`
	Inline bool   `json:"inline,omitempty"`
}

// EmbedFooter adalah catatan kaki kecil di bawah Discord Embed.
type EmbedFooter struct {
	Text string `json:"text"`
}

// EmbedImage menunjuk gambar yang ditampilkan di dalam Discord Embed.
type EmbedImage struct {
	URL string `json:"url"`
}

// Attachment adalah lampiran biner (mis. chart PNG) yang dikirim bersama embed.
type Attachment struct {
	Filename    string
	ContentType string
	Data        []byte
}

// Embed adalah struktur baku Discord Webhook Embed.
type Embed struct {
	Title       string       `json:"title,omitempty"`
	Description string       `json:"description,omitempty"`
	Color       int          `json:"color,omitempty"`
	Fields      []EmbedField `json:"fields,omitempty"`
	Image       *EmbedImage  `json:"image,omitempty"`
	Footer      *EmbedFooter `json:"footer,omitempty"`
	Timestamp   string       `json:"timestamp,omitempty"`
}

// LinkButton adalah tombol tautan Discord (Action Row -> Button Style 5).
// Tombol tampil pada webhook milik aplikasi bot (?with_components=true).
type LinkButton struct {
	Label string
	URL   string
}

type linkButtonComponent struct {
	Type  int    `json:"type"`
	Style int    `json:"style"`
	Label string `json:"label"`
	URL   string `json:"url"`
}

type actionRow struct {
	Type       int                   `json:"type"`
	Components []linkButtonComponent `json:"components"`
}

func buildLinkActionRows(buttons []LinkButton) []actionRow {
	comps := make([]linkButtonComponent, 0, len(buttons))
	for _, b := range buttons {
		label := strings.TrimSpace(b.Label)
		target := strings.TrimSpace(b.URL)
		if label == "" || target == "" {
			continue
		}
		if len([]rune(label)) > 80 {
			label = string([]rune(label)[:80])
		}
		comps = append(comps, linkButtonComponent{
			Type:  2,
			Style: 5,
			Label: label,
			URL:   target,
		})
		if len(comps) == 5 {
			break
		}
	}
	if len(comps) == 0 {
		return nil
	}
	return []actionRow{{Type: 1, Components: comps}}
}

// WebhookPayload adalah badan JSON untuk Discord Webhook API.
type WebhookPayload struct {
	Username   string      `json:"username,omitempty"`
	Embeds     []Embed     `json:"embeds"`
	Components []actionRow `json:"components,omitempty"`
}

// RecapItem memuat satu sinyal yang terkirim ke Discord beserta status evaluasi terkininya.
type RecapItem struct {
	Symbol          string
	Direction       string
	StrategyVersion string
	Htf             string
	Ltf             string
	RiskReward      float64
	EvalStatus      string
	EvalRLower      float64
	SentDate        string
}

const defaultDiscordAPIBase = "https://discord.com/api/v10"

// Client mengirim pesan embed ke Discord Webhook (serta reaksi via Bot API
// bila token bot disediakan) dengan timeout dan penanganan 429.
type Client struct {
	http          *http.Client
	botToken      string
	apiBase       string
	reactionDelay time.Duration
}

// NewClient membuat client webhook Discord dengan batas waktu 10 detik.
func NewClient(httpClient *http.Client) *Client {
	if httpClient == nil {
		httpClient = &http.Client{Timeout: 10 * time.Second}
	}
	return &Client{
		http:          httpClient,
		apiBase:       defaultDiscordAPIBase,
		reactionDelay: 300 * time.Millisecond,
	}
}

// WithBotToken mengaktifkan akses Discord Bot REST API (mis. reaction emoji).
func (c *Client) WithBotToken(token string) *Client {
	c.botToken = strings.TrimSpace(token)
	return c
}

// HasBotToken menandakan apakah token bot Discord telah dikonfigurasi.
func (c *Client) HasBotToken() bool {
	return c != nil && c.botToken != ""
}

// SendResult menyimpan identitas pesan yang baru dikirim melalui webhook Discord.
type SendResult struct {
	MessageID string
	ChannelID string
}

// WebhookMeta menyimpan guild_id dan channel_id milik webhook untuk membangun jump link.
type WebhookMeta struct {
	GuildID   string `json:"guild_id"`
	ChannelID string `json:"channel_id"`
}

// SignalEmbedMeta memuat nomor urut, kuota, dan status hasil untuk kartu sinyal entry.
type SignalEmbedMeta struct {
	DailySeq   int
	DailyLimit int
	CycleSeq   int
	CycleLimit int
	Outcome    string // "", "TP", atau "SL" (saat kartu entry di-update)
	OutcomeR   float64
}

// OutcomeEmbedInput adalah bahan menyusun alert hasil TP/SL di Discord.
type OutcomeEmbedInput struct {
	Symbol          string
	Direction       string
	StrategyVersion string
	Htf             string
	Ltf             string
	EntryPrice      float64
	StopLoss        float64
	TakeProfit      float64
	RiskReward      float64
	DailySeq        int
	CycleSeq        int
	CycleLimit      int
	OutcomeStatus   string // "TP" atau "SL"
	OutcomeR        float64
	SentAt          time.Time
	ClosedAt        time.Time
	GuildID         string
	ChannelID       string
	MessageID       string
}

// SendEmbed mengirim satu embed ke webhookURL (pakai ?wait=true) dan mengembalikan message_id.
func (c *Client) SendEmbed(ctx context.Context, webhookURL string, embed Embed) (string, error) {
	res, err := c.SendEmbedWithMeta(ctx, webhookURL, embed)
	if err != nil {
		return "", err
	}
	return res.MessageID, nil
}

// SendEmbedWithMeta mengirim satu embed ke webhookURL dan mengembalikan message_id + channel_id.
func (c *Client) SendEmbedWithMeta(ctx context.Context, webhookURL string, embed Embed) (SendResult, error) {
	if err := ValidateWebhookURL(webhookURL); err != nil {
		return SendResult{}, err
	}
	endpoint := strings.TrimSpace(webhookURL)
	if strings.Contains(endpoint, "?") {
		endpoint += "&wait=true"
	} else {
		endpoint += "?wait=true"
	}

	body, err := json.Marshal(WebhookPayload{
		Username: "ILA Platform",
		Embeds:   []Embed{embed},
	})
	if err != nil {
		return SendResult{}, fmt.Errorf("marshal embed discord: %w", err)
	}

	respBody, err := c.doWithRetry(ctx, http.MethodPost, endpoint, body)
	if err != nil {
		return SendResult{}, err
	}

	var created struct {
		ID        string `json:"id"`
		ChannelID string `json:"channel_id"`
	}
	_ = json.Unmarshal(respBody, &created)
	return SendResult{MessageID: created.ID, ChannelID: created.ChannelID}, nil
}

// SendEmbedWithButtons mengirim satu embed beserta baris Link Button Discord
// (style=5). Jika webhook non-bot menolak with_components=true, otomatis fallback
// ke SendEmbedWithMeta agar notifikasi tetap terkirim.
func (c *Client) SendEmbedWithButtons(ctx context.Context, webhookURL string, embed Embed, buttons []LinkButton) (SendResult, error) {
	rows := buildLinkActionRows(buttons)
	if len(rows) == 0 {
		return c.SendEmbedWithMeta(ctx, webhookURL, embed)
	}
	if err := ValidateWebhookURL(webhookURL); err != nil {
		return SendResult{}, err
	}
	endpoint := strings.TrimSpace(webhookURL)
	if strings.Contains(endpoint, "?") {
		endpoint += "&wait=true&with_components=true"
	} else {
		endpoint += "?wait=true&with_components=true"
	}

	body, err := json.Marshal(WebhookPayload{
		Username:   "ILA Platform",
		Embeds:     []Embed{embed},
		Components: rows,
	})
	if err != nil {
		return SendResult{}, fmt.Errorf("marshal embed tombol discord: %w", err)
	}

	respBody, err := c.doWithRetry(ctx, http.MethodPost, endpoint, body)
	if err != nil {
		return c.SendEmbedWithMeta(ctx, webhookURL, embed)
	}

	var created struct {
		ID        string `json:"id"`
		ChannelID string `json:"channel_id"`
	}
	_ = json.Unmarshal(respBody, &created)
	return SendResult{MessageID: created.ID, ChannelID: created.ChannelID}, nil
}

// SendEmbedWithAttachment mengirim satu embed beserta lampiran gambar (multipart/form-data).
func (c *Client) SendEmbedWithAttachment(ctx context.Context, webhookURL string, embed Embed, att *Attachment) (SendResult, error) {
	if att == nil || len(att.Data) == 0 {
		return c.SendEmbedWithMeta(ctx, webhookURL, embed)
	}
	if err := ValidateWebhookURL(webhookURL); err != nil {
		return SendResult{}, err
	}
	filename := strings.TrimSpace(att.Filename)
	if filename == "" {
		filename = "chart.png"
	}
	contentType := strings.TrimSpace(att.ContentType)
	if contentType == "" {
		contentType = "image/png"
	}

	embed.Image = &EmbedImage{URL: "attachment://" + filename}
	payloadBytes, err := json.Marshal(WebhookPayload{
		Username: "ILA Platform",
		Embeds:   []Embed{embed},
	})
	if err != nil {
		return SendResult{}, fmt.Errorf("marshal embed lampiran discord: %w", err)
	}

	var body bytes.Buffer
	mw := multipart.NewWriter(&body)
	if err := mw.WriteField("payload_json", string(payloadBytes)); err != nil {
		return SendResult{}, fmt.Errorf("tulis payload_json discord: %w", err)
	}
	hdr := make(textproto.MIMEHeader)
	hdr.Set("Content-Disposition", fmt.Sprintf(`form-data; name="files[0]"; filename="%s"`, filename))
	hdr.Set("Content-Type", contentType)
	part, err := mw.CreatePart(hdr)
	if err != nil {
		return SendResult{}, fmt.Errorf("buat bagian file discord: %w", err)
	}
	if _, err := part.Write(att.Data); err != nil {
		return SendResult{}, fmt.Errorf("tulis data file discord: %w", err)
	}
	if err := mw.Close(); err != nil {
		return SendResult{}, fmt.Errorf("tutup multipart discord: %w", err)
	}

	endpoint := strings.TrimSpace(webhookURL)
	if strings.Contains(endpoint, "?") {
		endpoint += "&wait=true"
	} else {
		endpoint += "?wait=true"
	}

	respBody, err := c.doRequestWithRetry(ctx, http.MethodPost, endpoint, mw.FormDataContentType(), body.Bytes(), nil)
	if err != nil {
		return SendResult{}, err
	}

	var created struct {
		ID        string `json:"id"`
		ChannelID string `json:"channel_id"`
	}
	_ = json.Unmarshal(respBody, &created)
	return SendResult{MessageID: created.ID, ChannelID: created.ChannelID}, nil
}

// AddReaction menambahkan satu emoji reaction pada pesan Discord lewat Bot Token.
func (c *Client) AddReaction(ctx context.Context, channelID, messageID, emoji string) error {
	if !c.HasBotToken() {
		return nil
	}
	ch := strings.TrimSpace(channelID)
	msg := strings.TrimSpace(messageID)
	em := strings.TrimSpace(emoji)
	if ch == "" || msg == "" || em == "" {
		return fmt.Errorf("channel_id, message_id, dan emoji wajib diisi")
	}
	base := strings.TrimRight(c.apiBase, "/")
	if base == "" {
		base = defaultDiscordAPIBase
	}
	endpoint := fmt.Sprintf("%s/channels/%s/messages/%s/reactions/%s/@me",
		base, url.PathEscape(ch), url.PathEscape(msg), url.PathEscape(em))
	headers := map[string]string{
		"Authorization": "Bot " + c.botToken,
	}
	_, err := c.doRequestWithRetry(ctx, http.MethodPut, endpoint, "", nil, headers)
	return err
}

// ClearAllReactions menghapus seluruh reaction pada satu pesan Discord (termasuk
// reaction milik member lain). Membutuhkan permission Manage Messages di channel target.
func (c *Client) ClearAllReactions(ctx context.Context, channelID, messageID string) error {
	if !c.HasBotToken() {
		return nil
	}
	ch := strings.TrimSpace(channelID)
	msg := strings.TrimSpace(messageID)
	if ch == "" || msg == "" {
		return nil
	}
	base := strings.TrimRight(c.apiBase, "/")
	if base == "" {
		base = defaultDiscordAPIBase
	}
	endpoint := fmt.Sprintf("%s/channels/%s/messages/%s/reactions",
		base, url.PathEscape(ch), url.PathEscape(msg))
	headers := map[string]string{
		"Authorization": "Bot " + c.botToken,
	}
	_, err := c.doRequestWithRetry(ctx, http.MethodDelete, endpoint, "", nil, headers)
	if err != nil && strings.Contains(err.Error(), "HTTP 404") {
		return nil
	}
	return err
}

// RemoveReaction menghapus satu emoji reaction milik bot sendiri (@me).
// Status 404 diabaikan karena berarti reaction memang tidak ada.
func (c *Client) RemoveReaction(ctx context.Context, channelID, messageID, emoji string) error {
	if !c.HasBotToken() {
		return nil
	}
	ch := strings.TrimSpace(channelID)
	msg := strings.TrimSpace(messageID)
	em := strings.TrimSpace(emoji)
	if ch == "" || msg == "" || em == "" {
		return nil
	}
	base := strings.TrimRight(c.apiBase, "/")
	if base == "" {
		base = defaultDiscordAPIBase
	}
	endpoint := fmt.Sprintf("%s/channels/%s/messages/%s/reactions/%s/@me",
		base, url.PathEscape(ch), url.PathEscape(msg), url.PathEscape(em))
	headers := map[string]string{
		"Authorization": "Bot " + c.botToken,
	}
	_, err := c.doRequestWithRetry(ctx, http.MethodDelete, endpoint, "", nil, headers)
	if err != nil && strings.Contains(err.Error(), "HTTP 404") {
		return nil
	}
	return err
}

var (
	runningReactionEmojis = []string{"\U0001F504", "\U0001F1F7", "\U0001F1FA", "\U0001F1F3"} // 🔄 🇷 🇺 🇳
	tpReactionEmojis      = []string{"\U0001F3AF", "\U0001F1F9", "\U0001F1F5"}               // 🎯 🇹 🇵
	slReactionEmojis      = []string{"\U0001F480", "\U0001F1F8", "\U0001F1F1"}               // 💀 🇸 🇱
)

// AddRunningReactions menandai pesan sinyal yang sedang berjalan dengan 🔄 🇷 🇺 🇳.
func (c *Client) AddRunningReactions(ctx context.Context, channelID, messageID string) error {
	if !c.HasBotToken() || strings.TrimSpace(channelID) == "" || strings.TrimSpace(messageID) == "" {
		return nil
	}
	for i, em := range runningReactionEmojis {
		if i > 0 && c.reactionDelay > 0 {
			select {
			case <-ctx.Done():
				return ctx.Err()
			case <-time.After(c.reactionDelay):
			}
		}
		if err := c.AddReaction(ctx, channelID, messageID, em); err != nil {
			return err
		}
	}
	return nil
}

// AddOutcomeReactions mengganti reaction berjalan (🔄 🇷 🇺 🇳) dengan hasil akhir:
// TP -> 🎯 🇹 🇵, SL -> 💀 🇸 🇱.
func (c *Client) AddOutcomeReactions(ctx context.Context, channelID, messageID, outcomeStatus string) error {
	if !c.HasBotToken() || strings.TrimSpace(channelID) == "" || strings.TrimSpace(messageID) == "" {
		return nil
	}
	var emojis []string
	switch strings.ToUpper(strings.TrimSpace(outcomeStatus)) {
	case model.EvalTP:
		emojis = tpReactionEmojis
	case model.EvalSL:
		emojis = slReactionEmojis
	default:
		return nil
	}
	// Bersihkan seluruh reaction lama (termasuk klik user pada 🔄 🇷 🇺 🇳) dalam satu panggilan;
	// fallback ke hapus reaction milik bot sendiri (@me) bila permission Manage Messages dicabut.
	if err := c.ClearAllReactions(ctx, channelID, messageID); err != nil {
		for i, em := range runningReactionEmojis {
			if i > 0 && c.reactionDelay > 0 {
				select {
				case <-ctx.Done():
					return ctx.Err()
				case <-time.After(c.reactionDelay):
				}
			}
			_ = c.RemoveReaction(ctx, channelID, messageID, em)
		}
	}
	if c.reactionDelay > 0 {
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(c.reactionDelay):
		}
	}
	for i, em := range emojis {
		if i > 0 && c.reactionDelay > 0 {
			select {
			case <-ctx.Done():
				return ctx.Err()
			case <-time.After(c.reactionDelay):
			}
		}
		if err := c.AddReaction(ctx, channelID, messageID, em); err != nil {
			return err
		}
	}
	return nil
}

// ChannelMessage adalah representasi ringkas satu pesan Discord yang dibaca via Bot API.
type ChannelMessage struct {
	ID          string              `json:"id"`
	ChannelID   string              `json:"channel_id"`
	Content     string              `json:"content"`
	Author      ChannelAuthor       `json:"author"`
	Attachments []ChannelAttachment `json:"attachments"`
}

type ChannelAuthor struct {
	ID       string `json:"id"`
	Username string `json:"username"`
	Bot      bool   `json:"bot"`
}

type ChannelAttachment struct {
	ID          string `json:"id"`
	Filename    string `json:"filename"`
	ContentType string `json:"content_type"`
	URL         string `json:"url"`
	ProxyURL    string `json:"proxy_url"`
	Size        int    `json:"size"`
}

// TriggerTyping memunculkan indikator "ILA AI is typing..." di channel Discord.
func (c *Client) TriggerTyping(ctx context.Context, channelID string) error {
	if !c.HasBotToken() || strings.TrimSpace(channelID) == "" {
		return nil
	}
	base := strings.TrimRight(c.apiBase, "/")
	if base == "" {
		base = defaultDiscordAPIBase
	}
	endpoint := fmt.Sprintf("%s/channels/%s/typing", base, url.PathEscape(strings.TrimSpace(channelID)))
	_, err := c.doRequestWithRetry(ctx, http.MethodPost, endpoint, "", nil, map[string]string{
		"Authorization": "Bot " + c.botToken,
	})
	return err
}

// SendChannelReply mengirim balasan teks ke channel Discord (reply ke pesan user)
// dengan allowed_mentions ketat agar bot mustahil memicu @everyone / @here / role ping.
func (c *Client) SendChannelReply(ctx context.Context, channelID, replyToMessageID, content string) error {
	if !c.HasBotToken() {
		return fmt.Errorf("bot token discord belum diatur")
	}
	ch := strings.TrimSpace(channelID)
	if ch == "" {
		return fmt.Errorf("channel_id kosong")
	}
	chunks := splitDiscordMessage(content, 1950)
	base := strings.TrimRight(c.apiBase, "/")
	if base == "" {
		base = defaultDiscordAPIBase
	}
	endpoint := fmt.Sprintf("%s/channels/%s/messages", base, url.PathEscape(ch))
	headers := map[string]string{
		"Authorization": "Bot " + c.botToken,
	}

	for i, chunk := range chunks {
		payload := map[string]any{
			"content": chunk,
			"allowed_mentions": map[string]any{
				"parse":        []string{},
				"replied_user": true,
			},
		}
		if i == 0 && strings.TrimSpace(replyToMessageID) != "" {
			payload["message_reference"] = map[string]any{
				"message_id":         strings.TrimSpace(replyToMessageID),
				"fail_if_not_exists": false,
			}
		}
		raw, err := json.Marshal(payload)
		if err != nil {
			return fmt.Errorf("marshal balasan discord: %w", err)
		}
		if _, err := c.doRequestWithRetry(ctx, http.MethodPost, endpoint, "application/json", raw, headers); err != nil {
			return err
		}
	}
	return nil
}

// FetchChannelMessage mengambil satu pesan lama dari channel (untuk konteks reply).
func (c *Client) FetchChannelMessage(ctx context.Context, channelID, messageID string) (*ChannelMessage, error) {
	if !c.HasBotToken() {
		return nil, nil
	}
	ch := strings.TrimSpace(channelID)
	msg := strings.TrimSpace(messageID)
	if ch == "" || msg == "" {
		return nil, nil
	}
	base := strings.TrimRight(c.apiBase, "/")
	if base == "" {
		base = defaultDiscordAPIBase
	}
	endpoint := fmt.Sprintf("%s/channels/%s/messages/%s", base, url.PathEscape(ch), url.PathEscape(msg))
	body, err := c.doRequestWithRetry(ctx, http.MethodGet, endpoint, "", nil, map[string]string{
		"Authorization": "Bot " + c.botToken,
	})
	if err != nil {
		return nil, err
	}
	var out ChannelMessage
	if err := json.Unmarshal(body, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

func splitDiscordMessage(text string, limit int) []string {
	text = strings.TrimSpace(text)
	if text == "" {
		return nil
	}
	runes := []rune(text)
	if len(runes) <= limit {
		return []string{text}
	}
	var parts []string
	for len(runes) > limit {
		cut := limit
		for i := limit; i > limit-300 && i > 0; i-- {
			if runes[i] == '\n' {
				cut = i
				break
			}
		}
		parts = append(parts, strings.TrimSpace(string(runes[:cut])))
		runes = []rune(strings.TrimSpace(string(runes[cut:])))
	}
	if len(runes) > 0 {
		parts = append(parts, string(runes))
	}
	return parts
}
func (c *Client) EditEmbed(ctx context.Context, webhookURL, messageID string, embed Embed) error {
	if err := ValidateWebhookURL(webhookURL); err != nil {
		return err
	}
	msgID := strings.TrimSpace(messageID)
	if msgID == "" {
		return fmt.Errorf("message_id kosong")
	}
	base := strings.TrimRight(strings.SplitN(strings.TrimSpace(webhookURL), "?", 2)[0], "/")
	endpoint := base + "/messages/" + msgID

	body, err := json.Marshal(struct {
		Embeds []Embed `json:"embeds"`
	}{Embeds: []Embed{embed}})
	if err != nil {
		return fmt.Errorf("marshal edit embed discord: %w", err)
	}

	_, err = c.doWithRetry(ctx, http.MethodPatch, endpoint, body)
	return err
}

// EditEmbedWithButtons memperbarui embed beserta Link Button-nya. Jika webhook
// non-bot menolak with_components=true, otomatis fallback ke EditEmbed.
func (c *Client) EditEmbedWithButtons(ctx context.Context, webhookURL, messageID string, embed Embed, buttons []LinkButton) error {
	rows := buildLinkActionRows(buttons)
	if len(rows) == 0 {
		return c.EditEmbed(ctx, webhookURL, messageID, embed)
	}
	if err := ValidateWebhookURL(webhookURL); err != nil {
		return err
	}
	msgID := strings.TrimSpace(messageID)
	if msgID == "" {
		return fmt.Errorf("message_id kosong")
	}
	base := strings.TrimRight(strings.SplitN(strings.TrimSpace(webhookURL), "?", 2)[0], "/")
	endpoint := base + "/messages/" + msgID + "?with_components=true"

	body, err := json.Marshal(struct {
		Embeds     []Embed     `json:"embeds"`
		Components []actionRow `json:"components"`
	}{
		Embeds:     []Embed{embed},
		Components: rows,
	})
	if err != nil {
		return fmt.Errorf("marshal edit embed tombol discord: %w", err)
	}

	if _, err := c.doWithRetry(ctx, http.MethodPatch, endpoint, body); err != nil {
		return c.EditEmbed(ctx, webhookURL, messageID, embed)
	}
	return nil
}

// FetchWebhookMeta membaca guild_id dan channel_id dari endpoint webhook Discord.
func (c *Client) FetchWebhookMeta(ctx context.Context, webhookURL string) (WebhookMeta, error) {
	if err := ValidateWebhookURL(webhookURL); err != nil {
		return WebhookMeta{}, err
	}
	base := strings.SplitN(strings.TrimSpace(webhookURL), "?", 2)[0]
	respBody, err := c.doWithRetry(ctx, http.MethodGet, base, nil)
	if err != nil {
		return WebhookMeta{}, err
	}
	var meta WebhookMeta
	if err := json.Unmarshal(respBody, &meta); err != nil {
		return WebhookMeta{}, fmt.Errorf("decode metadata webhook discord: %w", err)
	}
	return meta, nil
}

func (c *Client) doWithRetry(ctx context.Context, method, endpoint string, body []byte) ([]byte, error) {
	ct := ""
	if len(body) > 0 {
		ct = "application/json"
	}
	return c.doRequestWithRetry(ctx, method, endpoint, ct, body, nil)
}

func (c *Client) doRequestWithRetry(ctx context.Context, method, endpoint, contentType string, body []byte, headers map[string]string) ([]byte, error) {
	for attempt := 0; attempt < 2; attempt++ {
		var reader io.Reader
		if len(body) > 0 {
			reader = bytes.NewReader(body)
		}
		req, err := http.NewRequestWithContext(ctx, method, endpoint, reader)
		if err != nil {
			return nil, fmt.Errorf("buat request discord: %w", err)
		}
		if contentType != "" {
			req.Header.Set("Content-Type", contentType)
		}
		for k, v := range headers {
			req.Header.Set(k, v)
		}

		resp, err := c.http.Do(req)
		if err != nil {
			return nil, fmt.Errorf("kirim request discord: %w", err)
		}
		respBody, _ := io.ReadAll(io.LimitReader(resp.Body, 4096))
		_ = resp.Body.Close()

		if resp.StatusCode == http.StatusTooManyRequests && attempt == 0 {
			wait := parseRetryAfter(resp.Header.Get("Retry-After"), respBody)
			if wait > 5*time.Second {
				wait = 5 * time.Second
			}
			select {
			case <-ctx.Done():
				return nil, ctx.Err()
			case <-time.After(wait):
				continue
			}
		}

		if resp.StatusCode < 200 || resp.StatusCode >= 300 {
			return nil, fmt.Errorf("discord membalas HTTP %d", resp.StatusCode)
		}
		return respBody, nil
	}
	return nil, fmt.Errorf("discord rate limit terlampaui")
}

func parseRetryAfter(header string, body []byte) time.Duration {
	if s := strings.TrimSpace(header); s != "" {
		if sec, err := strconv.ParseFloat(s, 64); err == nil && sec > 0 {
			return time.Duration(sec*1000) * time.Millisecond
		}
	}
	var rl struct {
		RetryAfter float64 `json:"retry_after"`
	}
	if err := json.Unmarshal(body, &rl); err == nil && rl.RetryAfter > 0 {
		return time.Duration(rl.RetryAfter*1000) * time.Millisecond
	}
	return 1500 * time.Millisecond
}

// BuildSignalEmbed menyusun embed sinyal entry yang rapi dan mudah dipindai trader.
func BuildSignalEmbed(sig *model.Signal) Embed {
	return BuildSignalEmbedWithMeta(sig, SignalEmbedMeta{})
}

// BuildSignalEmbedWithMeta menyusun embed sinyal entry lengkap dengan kode harian (#01),
// counter kuota per-cycle (1/2, 2/2) maupun harian, serta badge hasil saat di-edit.
func BuildSignalEmbedWithMeta(sig *model.Signal, meta SignalEmbedMeta) Embed {
	dir := strings.ToUpper(strings.TrimSpace(sig.Direction))
	emoji := "🟢"
	color := colorBuy
	if dir == "SELL" {
		emoji = "🔴"
		color = colorSell
	}

	outcome := strings.ToUpper(strings.TrimSpace(meta.Outcome))
	if outcome == model.EvalTP {
		color = colorBuy
	} else if outcome == model.EvalSL {
		color = colorSell
	}

	descParts := make([]string, 0, 3)
	if strat := formatStrategyLabel(sig.StrategyVersion); strat != "" {
		descParts = append(descParts, "**"+strat+"**")
	}
	if cyc := CycleDisplayName(sig.StrategyVersion, sig.Htf, sig.Ltf); cyc != "" {
		descParts = append(descParts, cyc)
	}
	if feed := strings.ToUpper(strings.TrimSpace(sig.FeedSource)); feed != "" {
		descParts = append(descParts, feed)
	}

	fields := []EmbedField{
		{Name: "Entry", Value: "`" + FormatPrice(sig.EntryPrice) + "`", Inline: true},
		{Name: "Stop Loss", Value: "`" + FormatPrice(sig.StopLoss) + "`", Inline: true},
		{Name: "Take Profit", Value: "`" + FormatPrice(sig.TakeProfit) + "`", Inline: true},
	}

	rr := sig.RiskReward
	if rr <= 0 && sig.EntryPrice > 0 && sig.StopLoss > 0 && sig.TakeProfit > 0 {
		risk := math.Abs(sig.EntryPrice - sig.StopLoss)
		if risk > 0 {
			rr = math.Abs(sig.TakeProfit-sig.EntryPrice) / risk
		}
	}
	if rr > 0 {
		fields = append(fields, EmbedField{
			Name:   "Risk : Reward",
			Value:  fmt.Sprintf("`1 : %.1f`", rr),
			Inline: true,
		})
	}
	if !sig.ExpiresAt.IsZero() {
		fields = append(fields, EmbedField{
			Name:   "Valid s/d",
			Value:  "`" + sig.ExpiresAt.In(WIBLocation).Format("15:04 WIB") + "`",
			Inline: true,
		})
	}
	if meta.CycleLimit > 0 && meta.CycleSeq > 0 {
		fields = append(fields, EmbedField{
			Name:   "Sinyal Cycle",
			Value:  fmt.Sprintf("`%d/%d`", meta.CycleSeq, meta.CycleLimit),
			Inline: true,
		})
	}
	if meta.DailyLimit > 0 && meta.DailySeq > 0 {
		fields = append(fields, EmbedField{
			Name:   "Kuota Harian",
			Value:  fmt.Sprintf("`%d/%d`", meta.DailySeq, meta.DailyLimit),
			Inline: true,
		})
	}

	if outcome == model.EvalTP {
		r := meta.OutcomeR
		if r <= 0 {
			r = rr
		}
		if r <= 0 {
			r = 2.0
		}
		fields = append(fields, EmbedField{
			Name:   "Status",
			Value:  fmt.Sprintf("✅ **TP Tercapai (`+%.1fR`)**", r),
			Inline: false,
		})
	} else if outcome == model.EvalSL {
		r := meta.OutcomeR
		if r >= 0 {
			r = -1.0
		}
		fields = append(fields, EmbedField{
			Name:   "Status",
			Value:  fmt.Sprintf("❌ **Stop Loss (`%.1fR`)**", r),
			Inline: false,
		})
	}

	ts := sig.PublishedAt
	if ts.IsZero() {
		ts = time.Now().UTC()
	}

	title := fmt.Sprintf("%s %s · %s", emoji, dir, strings.ToUpper(strings.TrimSpace(sig.Symbol)))
	if meta.DailySeq > 0 {
		title += fmt.Sprintf(" (#%02d)", meta.DailySeq)
	}
	if outcome == model.EvalTP {
		title += " · TP"
	} else if outcome == model.EvalSL {
		title += " · SL"
	}

	return Embed{
		Title:       title,
		Description: strings.Join(descParts, " · "),
		Color:       color,
		Fields:      fields,
		Footer: &EmbedFooter{
			Text: "ILA Platform · Bukan nasihat keuangan. Kelola risiko masing-masing.",
		},
		Timestamp: ts.UTC().Format(time.RFC3339),
	}
}

// BuildOutcomeEmbed menyusun alert terpisah saat sinyal menyentuh TP atau SL,
// dilengkapi nomor kode harian (#01), counter cycle, dan jump link ke pesan entry.
func BuildOutcomeEmbed(in OutcomeEmbedInput) Embed {
	outcome := strings.ToUpper(strings.TrimSpace(in.OutcomeStatus))
	dir := strings.ToUpper(strings.TrimSpace(in.Direction))
	sym := strings.ToUpper(strings.TrimSpace(in.Symbol))

	isTP := outcome == model.EvalTP
	emoji := "❌"
	headline := "STOP LOSS"
	color := colorSell
	exitLabel := "Stop Loss"
	exitPrice := in.StopLoss
	r := in.OutcomeR
	if isTP {
		emoji = "✅"
		headline = "TP TERCAPAI"
		color = colorBuy
		exitLabel = "Take Profit"
		exitPrice = in.TakeProfit
		if r <= 0 {
			r = in.RiskReward
		}
		if r <= 0 {
			r = 2.0
		}
	} else if r >= 0 {
		r = -1.0
	}

	title := fmt.Sprintf("%s %s · %s %s", emoji, headline, dir, sym)
	if in.DailySeq > 0 {
		title += fmt.Sprintf(" (#%02d)", in.DailySeq)
	}

	metaParts := make([]string, 0, 3)
	if strat := formatStrategyLabel(in.StrategyVersion); strat != "" {
		metaParts = append(metaParts, "**"+strat+"**")
	}
	if cyc := CycleDisplayName(in.StrategyVersion, in.Htf, in.Ltf); cyc != "" {
		if in.CycleLimit > 0 && in.CycleSeq > 0 {
			cyc += fmt.Sprintf(" (`%d/%d`)", in.CycleSeq, in.CycleLimit)
		}
		metaParts = append(metaParts, cyc)
	}

	desc := strings.Join(metaParts, " · ")
	if link := MessageJumpURL(in.GuildID, in.ChannelID, in.MessageID); link != "" {
		label := "Lihat Sinyal Entry"
		if in.DailySeq > 0 {
			label = fmt.Sprintf("Lihat Sinyal Entry #%02d", in.DailySeq)
		}
		if desc != "" {
			desc += "\n"
		}
		desc += fmt.Sprintf("[↗ %s](%s)", label, link)
	}

	rStr := fmt.Sprintf("%.1fR", r)
	if r > 0 {
		rStr = fmt.Sprintf("+%.1fR", r)
	}

	fields := []EmbedField{
		{Name: "Entry", Value: "`" + FormatPrice(in.EntryPrice) + "`", Inline: true},
		{Name: exitLabel, Value: "`" + FormatPrice(exitPrice) + "`", Inline: true},
		{Name: "Hasil", Value: "`" + rStr + "`", Inline: true},
	}

	if !in.SentAt.IsZero() && !in.ClosedAt.IsZero() && in.ClosedAt.After(in.SentAt) {
		fields = append(fields, EmbedField{
			Name:   "Durasi",
			Value:  "`" + formatDurationShort(in.ClosedAt.Sub(in.SentAt)) + "`",
			Inline: true,
		})
	}

	ts := in.ClosedAt
	if ts.IsZero() {
		ts = time.Now().UTC()
	}

	return Embed{
		Title:       title,
		Description: desc,
		Color:       color,
		Fields:      fields,
		Footer: &EmbedFooter{
			Text: "ILA Platform · Hasil sinyal",
		},
		Timestamp: ts.UTC().Format(time.RFC3339),
	}
}

// MessageJumpURL membentuk tautan Discord langsung ke pesan entry asli.
func MessageJumpURL(guildID, channelID, messageID string) string {
	g := strings.TrimSpace(guildID)
	c := strings.TrimSpace(channelID)
	m := strings.TrimSpace(messageID)
	if g == "" || c == "" || m == "" {
		return ""
	}
	return fmt.Sprintf("https://discord.com/channels/%s/%s/%s", g, c, m)
}

func formatDurationShort(d time.Duration) string {
	if d < time.Minute {
		return "< 1m"
	}
	mins := int(d.Minutes())
	days := mins / (24 * 60)
	hours := (mins % (24 * 60)) / 60
	remMin := mins % 60
	switch {
	case days > 0:
		if hours > 0 {
			return fmt.Sprintf("%dh %dj", days, hours)
		}
		return fmt.Sprintf("%dh", days)
	case hours > 0:
		if remMin > 0 {
			return fmt.Sprintf("%dj %dm", hours, remMin)
		}
		return fmt.Sprintf("%dj", hours)
	default:
		return fmt.Sprintf("%dm", remMin)
	}
}

// BuildRecapEmbed menyusun embed rekap harian berdasarkan hasil evaluasi sinyal.
func BuildRecapEmbed(dateWIB string, items []RecapItem, carryOvers ...RecapCarryOver) Embed {
	var tpCount, slCount, runningCount, noEntryCount int
	var netR float64

	lines := make([]string, 0, len(items))
	for i, it := range items {
		icon := "⏳"
		statusText := "Running"
		switch strings.ToUpper(strings.TrimSpace(it.EvalStatus)) {
		case model.EvalTP:
			tpCount++
			r := it.EvalRLower
			if r <= 0 {
				r = it.RiskReward
			}
			if r <= 0 {
				r = 2.0
			}
			netR += r
			icon = "✅"
			statusText = fmt.Sprintf("TP (`+%.1fR`)", r)
		case model.EvalSL:
			slCount++
			r := it.EvalRLower
			if r >= 0 {
				r = -1.0
			}
			netR += r
			icon = "❌"
			statusText = fmt.Sprintf("SL (`%.1fR`)", r)
		case model.EvalNoEntry:
			noEntryCount++
			icon = "⚪"
			statusText = "No Entry"
		default:
			runningCount++
		}

		if i < maxRecapLines {
			cyc := CanonicalCycle(it.Htf, it.Ltf)
			if cyc != "" {
				cyc = " (" + cyc + ")"
			}
			lines = append(lines, fmt.Sprintf("%s **%s** `%s`%s — %s",
				icon, strings.ToUpper(it.Symbol), strings.ToUpper(it.Direction), cyc, statusText))
		}
	}
	if len(items) > maxRecapLines {
		lines = append(lines, fmt.Sprintf("*...dan %d sinyal lainnya.*", len(items)-maxRecapLines))
	}

	netStr := "0.0R"
	color := colorNeutral
	if netR > 0.001 {
		netStr = fmt.Sprintf("+%.1fR", netR)
		color = colorBuy
	} else if netR < -0.001 {
		netStr = fmt.Sprintf("%.1fR", netR)
		color = colorSell
	}

	fields := []EmbedField{
		{Name: "Total", Value: fmt.Sprintf("`%d`", len(items)), Inline: true},
		{Name: "TP Hit", Value: fmt.Sprintf("`%d`", tpCount), Inline: true},
		{Name: "SL Hit", Value: fmt.Sprintf("`%d`", slCount), Inline: true},
		{Name: "Running", Value: fmt.Sprintf("`%d`", runningCount), Inline: true},
	}
	if noEntryCount > 0 {
		fields = append(fields, EmbedField{Name: "No Entry", Value: fmt.Sprintf("`%d`", noEntryCount), Inline: true})
	}
	if closed := tpCount + slCount; closed > 0 {
		wr := float64(tpCount) * 100 / float64(closed)
		fields = append(fields, EmbedField{Name: "Win Rate", Value: fmt.Sprintf("`%.1f%%`", wr), Inline: true})
	}
	fields = append(fields, EmbedField{Name: "Net R", Value: "**`" + netStr + "`**", Inline: true})

	desc := strings.Join(lines, "\n")
	if carrySec := formatCarryOverSection(model.RecapPeriodDaily, carryOvers); carrySec != "" {
		if desc == "" {
			desc = "*Tidak ada sinyal baru hari ini.*\n\n" + carrySec
		} else {
			desc += "\n\n" + carrySec
		}
	}

	return Embed{
		Title:       "📊 Rekap Harian · " + formatIndoDate(dateWIB),
		Description: desc,
		Color:       color,
		Fields:      fields,
		Footer: &EmbedFooter{
			Text: "ILA Platform · Rekap harian",
		},
		Timestamp: time.Now().UTC().Format(time.RFC3339),
	}
}

// FormatPrice memformat angka harga dengan presisi yang rapi sesuai besarnya nilai.
func FormatPrice(v float64) string {
	if math.IsNaN(v) || math.IsInf(v, 0) || v == 0 {
		return "-"
	}
	abs := math.Abs(v)
	var decimals int
	switch {
	case abs >= 1000:
		decimals = 2
	case abs >= 50:
		decimals = 3
	default:
		decimals = 5
	}
	s := strconv.FormatFloat(v, 'f', decimals, 64)
	if decimals >= 5 {
		s = strings.TrimRight(s, "0")
		if strings.HasSuffix(s, ".") {
			s += "00"
		} else if idx := strings.IndexByte(s, '.'); idx >= 0 && len(s)-idx-1 < 2 {
			s += strings.Repeat("0", 2-(len(s)-idx-1))
		}
	}
	return s
}

func formatStrategyLabel(v string) string {
	switch strings.ToLower(strings.TrimSpace(v)) {
	case "ila-2.0":
		return "ILA 2.0"
	case "ila-3.0":
		return "ILA 3.0"
	default:
		return strings.ToUpper(strings.TrimSpace(v))
	}
}

var indoMonths = [...]string{
	"", "Jan", "Feb", "Mar", "Apr", "Mei", "Jun",
	"Jul", "Agu", "Sep", "Okt", "Nov", "Des",
}

func formatIndoDate(dateWIB string) string {
	t, err := time.Parse("2006-01-02", dateWIB)
	if err != nil {
		return dateWIB
	}
	return fmt.Sprintf("%02d %s %d", t.Day(), indoMonths[int(t.Month())], t.Year())
}
