package discord

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"math"
	"net/http"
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

// Embed adalah struktur baku Discord Webhook Embed.
type Embed struct {
	Title       string       `json:"title,omitempty"`
	Description string       `json:"description,omitempty"`
	Color       int          `json:"color,omitempty"`
	Fields      []EmbedField `json:"fields,omitempty"`
	Footer      *EmbedFooter `json:"footer,omitempty"`
	Timestamp   string       `json:"timestamp,omitempty"`
}

// WebhookPayload adalah badan JSON untuk Discord Webhook API.
type WebhookPayload struct {
	Username string  `json:"username,omitempty"`
	Embeds   []Embed `json:"embeds"`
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
}

// Client mengirim pesan embed ke Discord Webhook dengan timeout dan penanganan 429.
type Client struct {
	http *http.Client
}

// NewClient membuat client webhook Discord dengan batas waktu 10 detik.
func NewClient(httpClient *http.Client) *Client {
	if httpClient == nil {
		httpClient = &http.Client{Timeout: 10 * time.Second}
	}
	return &Client{http: httpClient}
}

// SendEmbed mengirim satu embed ke webhookURL (pakai ?wait=true) dan mengembalikan message_id.
func (c *Client) SendEmbed(ctx context.Context, webhookURL string, embed Embed) (string, error) {
	if err := ValidateWebhookURL(webhookURL); err != nil {
		return "", err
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
		return "", fmt.Errorf("marshal embed discord: %w", err)
	}

	for attempt := 0; attempt < 2; attempt++ {
		req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(body))
		if err != nil {
			return "", fmt.Errorf("buat request discord: %w", err)
		}
		req.Header.Set("Content-Type", "application/json")

		resp, err := c.http.Do(req)
		if err != nil {
			return "", fmt.Errorf("kirim webhook discord: %w", err)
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
				return "", ctx.Err()
			case <-time.After(wait):
				continue
			}
		}

		if resp.StatusCode < 200 || resp.StatusCode >= 300 {
			return "", fmt.Errorf("discord membalas HTTP %d", resp.StatusCode)
		}

		var created struct {
			ID string `json:"id"`
		}
		_ = json.Unmarshal(respBody, &created)
		return created.ID, nil
	}
	return "", fmt.Errorf("discord rate limit terlampaui")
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
	dir := strings.ToUpper(strings.TrimSpace(sig.Direction))
	emoji := "🟢"
	color := colorBuy
	if dir == "SELL" {
		emoji = "🔴"
		color = colorSell
	}

	meta := make([]string, 0, 3)
	if strat := formatStrategyLabel(sig.StrategyVersion); strat != "" {
		meta = append(meta, "**"+strat+"**")
	}
	if cyc := CycleDisplayName(sig.StrategyVersion, sig.Htf, sig.Ltf); cyc != "" {
		meta = append(meta, cyc)
	}
	if feed := strings.ToUpper(strings.TrimSpace(sig.FeedSource)); feed != "" {
		meta = append(meta, feed)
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

	ts := sig.PublishedAt
	if ts.IsZero() {
		ts = time.Now().UTC()
	}

	return Embed{
		Title:       fmt.Sprintf("%s %s · %s", emoji, dir, strings.ToUpper(strings.TrimSpace(sig.Symbol))),
		Description: strings.Join(meta, " · "),
		Color:       color,
		Fields:      fields,
		Footer: &EmbedFooter{
			Text: "ILA Platform · Bukan nasihat keuangan. Kelola risiko masing-masing.",
		},
		Timestamp: ts.UTC().Format(time.RFC3339),
	}
}

// BuildRecapEmbed menyusun embed rekap harian berdasarkan hasil evaluasi sinyal.
func BuildRecapEmbed(dateWIB string, items []RecapItem) Embed {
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
	fields = append(fields, EmbedField{Name: "Net R", Value: "**`" + netStr + "`**", Inline: true})

	return Embed{
		Title:       "📊 Rekap Harian · " + formatIndoDate(dateWIB),
		Description: strings.Join(lines, "\n"),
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
