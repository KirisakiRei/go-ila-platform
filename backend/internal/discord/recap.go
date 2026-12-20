package discord

import (
	"encoding/json"
	"fmt"
	"math"
	"sort"
	"strings"
	"time"

	"ila/backend/internal/model"
)

// RecapPeriodWindow mendefinisikan satu jendela rekap periodik (WIB inklusif).
type RecapPeriodWindow struct {
	PeriodType string // daily | weekly | monthly | quarterly | yearly
	PeriodKey  string // mis. 2026-12-10, 2026-W50, 2026-12, 2026-Q4, 2026
	Label      string // label baca manusia Bahasa Indonesia
	StartDate  string // YYYY-MM-DD WIB (inklusif)
	EndDate    string // YYYY-MM-DD WIB (inklusif)
}

// RecapBucket merangkum performa sinyal untuk satu sub-periode, pair, atau Time Cycle.
type RecapBucket struct {
	Key     string  `json:"key"`
	Label   string  `json:"label"`
	Total   int     `json:"total"`
	TP      int     `json:"tp"`
	SL      int     `json:"sl"`
	Running int     `json:"running"`
	NetR    float64 `json:"net_r"`
}

// RecapCarryOver merepresentasikan sinyal periode sebelumnya yang baru tutup
// TP/SL pada periode rekap aktif (informatif saja, tidak ikut dijumlahkan).
type RecapCarryOver struct {
	Symbol     string
	Direction  string
	Htf        string
	Ltf        string
	RiskReward float64
	EvalStatus string
	EvalRLower float64
	SentDate   string
	ClosedAt   time.Time
	DailySeq   int
	CycleSeq   int
	GuildID    string
	ChannelID  string
	MessageID  string
}

// RecapStats memuat seluruh metrik agregat hasil evaluasi sinyal pada satu periode.
type RecapStats struct {
	TotalSignals  int              `json:"total_signals"`
	TPCount       int              `json:"tp_count"`
	SLCount       int              `json:"sl_count"`
	RunningCount  int              `json:"running_count"`
	NoEntryCount  int              `json:"no_entry_count"`
	WinRate       float64          `json:"win_rate"`
	NetR          float64          `json:"net_r"`
	MaxWinStreak  int              `json:"max_win_streak"`
	MaxLossStreak int              `json:"max_loss_streak"`
	MaxDrawdownR  float64          `json:"max_drawdown_r"`
	SubPeriods    []RecapBucket    `json:"sub_periods,omitempty"`
	BySymbol      []RecapBucket    `json:"by_symbol,omitempty"`
	ByCycle       []RecapBucket    `json:"by_cycle,omitempty"`
	CarryOvers    []RecapCarryOver `json:"-"`
}

var (
	indoDayShort  = [...]string{"Min", "Sen", "Sel", "Rab", "Kam", "Jum", "Sab"}
	indoMonthFull = [...]string{
		"", "Januari", "Februari", "Maret", "April", "Mei", "Juni",
		"Juli", "Agustus", "September", "Oktober", "November", "Desember",
	}
	indoMonthShort = [...]string{
		"", "Jan", "Feb", "Mar", "Apr", "Mei", "Jun",
		"Jul", "Agu", "Sep", "Okt", "Nov", "Des",
	}
)

// DailyRecapWindow menyusun descriptor periode harian untuk pencatatan arsip discord_recap_log.
func DailyRecapWindow(dateWIB string) RecapPeriodWindow {
	return RecapPeriodWindow{
		PeriodType: model.RecapPeriodDaily,
		PeriodKey:  dateWIB,
		Label:      formatIndoDate(dateWIB),
		StartDate:  dateWIB,
		EndDate:    dateWIB,
	}
}

// RecapWindowFromLog merekonstruksi descriptor RecapPeriodWindow dari baris
// arsip discord_recap_log agar embed yang diperbarui memakai judul & rentang
// yang konsisten dengan kiriman awalnya.
func RecapWindowFromLog(rec model.DiscordRecapLog) RecapPeriodWindow {
	win := RecapPeriodWindow{
		PeriodType: strings.TrimSpace(rec.PeriodType),
		PeriodKey:  strings.TrimSpace(rec.PeriodKey),
		StartDate:  strings.TrimSpace(rec.StartDate),
		EndDate:    strings.TrimSpace(rec.EndDate),
		Label:      strings.TrimSpace(rec.PeriodKey),
	}
	startT, errS := time.Parse("2006-01-02", win.StartDate)
	endT, errE := time.Parse("2006-01-02", win.EndDate)
	switch win.PeriodType {
	case model.RecapPeriodDaily:
		win.Label = formatIndoDate(win.StartDate)
	case model.RecapPeriodWeekly:
		if errS == nil && errE == nil {
			_, isoWeek := startT.ISOWeek()
			win.Label = fmt.Sprintf("W%02d (%s)", isoWeek, formatIndoDateRange(startT, endT))
		}
	case model.RecapPeriodMonthly:
		if errS == nil {
			win.Label = fmt.Sprintf("%s %d", indoMonthFull[startT.Month()], startT.Year())
		}
	case model.RecapPeriodQuarterly:
		if errS == nil && errE == nil {
			qNum := (int(startT.Month())-1)/3 + 1
			win.Label = fmt.Sprintf("Q%d %d (%s–%s)",
				qNum, startT.Year(), indoMonthShort[startT.Month()], indoMonthShort[endT.Month()])
		}
	case model.RecapPeriodYearly:
		if errS == nil {
			win.Label = fmt.Sprintf("%d", startT.Year())
		}
	}
	return win
}

// StampRecapEmbedUpdated menambahkan penanda waktu pembaruan otomatis di footer embed rekap.
func StampRecapEmbedUpdated(embed Embed, at time.Time) Embed {
	if at.IsZero() {
		at = time.Now().UTC()
	}
	wib := at.In(WIBLocation)
	stamp := fmt.Sprintf("Diperbarui %02d %s %02d:%02d WIB", wib.Day(), indoMonthShort[wib.Month()], wib.Hour(), wib.Minute())
	if embed.Footer == nil {
		embed.Footer = &EmbedFooter{Text: "ILA Platform · " + stamp}
	} else if !strings.Contains(embed.Footer.Text, "Diperbarui ") {
		embed.Footer.Text = strings.TrimSpace(embed.Footer.Text) + " · " + stamp
	}
	embed.Timestamp = at.UTC().Format(time.RFC3339)
	return embed
}

// DuePeriodicRecapWindows menentukan periode rekap mingguan, bulanan, quarterly,
// dan tahunan yang jatuh tempo pada waktu WIB saat ini:
//   - Mingguan (forex): tiap Sabtu jam >= recapHourWIB merekap Senin–Sabtu (termasuk
//     sesi Jumat NY yang tutup Sabtu ~05:00 WIB), dengan catch-up hari Minggu jika
//     rekapan Sabtu sempat terlewat (dijaga idempoten oleh discord_recap_log).
//   - Bulanan: tiap tanggal 1 jam >= recapHourWIB (merekap bulan sebelumnya).
//   - Quarterly: tiap 1 Jan / 1 Apr / 1 Jul / 1 Okt jam >= recapHourWIB.
//   - Tahunan: tiap 1 Jan jam >= recapHourWIB (merekap tahun sebelumnya).
func DuePeriodicRecapWindows(now time.Time, recapHourWIB int) []RecapPeriodWindow {
	wib := now.In(WIBLocation)
	today := time.Date(wib.Year(), wib.Month(), wib.Day(), 0, 0, 0, 0, WIBLocation)
	afterRecapHour := wib.Hour() >= recapHourWIB
	var out []RecapPeriodWindow

	if today.Weekday() == time.Saturday && afterRecapHour {
		start := today.AddDate(0, 0, -5) // Senin
		end := today                     // Sabtu (termasuk sesi Jumat NY 00:00–05:00 WIB)
		isoYear, isoWeek := start.ISOWeek()
		out = append(out, RecapPeriodWindow{
			PeriodType: model.RecapPeriodWeekly,
			PeriodKey:  fmt.Sprintf("%04d-W%02d", isoYear, isoWeek),
			Label:      fmt.Sprintf("W%02d (%s)", isoWeek, formatIndoDateRange(start, end)),
			StartDate:  start.Format("2006-01-02"),
			EndDate:    end.Format("2006-01-02"),
		})
	} else if today.Weekday() == time.Sunday {
		// Catch-up jika rekap Sabtu belum sempat terkirim (idempoten via discord_recap_log).
		start := today.AddDate(0, 0, -6) // Senin
		end := today.AddDate(0, 0, -1)   // Sabtu
		isoYear, isoWeek := start.ISOWeek()
		out = append(out, RecapPeriodWindow{
			PeriodType: model.RecapPeriodWeekly,
			PeriodKey:  fmt.Sprintf("%04d-W%02d", isoYear, isoWeek),
			Label:      fmt.Sprintf("W%02d (%s)", isoWeek, formatIndoDateRange(start, end)),
			StartDate:  start.Format("2006-01-02"),
			EndDate:    end.Format("2006-01-02"),
		})
	}

	if today.Day() == 1 && afterRecapHour {
		// Bulanan: bulan kalender sebelumnya.
		prevMonthEnd := today.AddDate(0, 0, -1)
		prevMonthStart := time.Date(prevMonthEnd.Year(), prevMonthEnd.Month(), 1, 0, 0, 0, 0, WIBLocation)
		out = append(out, RecapPeriodWindow{
			PeriodType: model.RecapPeriodMonthly,
			PeriodKey:  prevMonthStart.Format("2006-01"),
			Label:      fmt.Sprintf("%s %d", indoMonthFull[prevMonthStart.Month()], prevMonthStart.Year()),
			StartDate:  prevMonthStart.Format("2006-01-02"),
			EndDate:    prevMonthEnd.Format("2006-01-02"),
		})

		// Quarterly: 1 Jan (Q4), 1 Apr (Q1), 1 Jul (Q2), 1 Okt (Q3).
		if m := today.Month(); m == time.January || m == time.April || m == time.July || m == time.October {
			qStart := today.AddDate(0, -3, 0)
			qEnd := today.AddDate(0, 0, -1)
			qNum := (int(qStart.Month())-1)/3 + 1
			out = append(out, RecapPeriodWindow{
				PeriodType: model.RecapPeriodQuarterly,
				PeriodKey:  fmt.Sprintf("%04d-Q%d", qStart.Year(), qNum),
				Label: fmt.Sprintf("Q%d %d (%s–%s)",
					qNum, qStart.Year(), indoMonthShort[qStart.Month()], indoMonthShort[qEnd.Month()]),
				StartDate: qStart.Format("2006-01-02"),
				EndDate:   qEnd.Format("2006-01-02"),
			})
		}

		// Tahunan: 1 Januari merekap seluruh tahun sebelumnya.
		if today.Month() == time.January {
			prevYear := today.Year() - 1
			out = append(out, RecapPeriodWindow{
				PeriodType: model.RecapPeriodYearly,
				PeriodKey:  fmt.Sprintf("%04d", prevYear),
				Label:      fmt.Sprintf("%d", prevYear),
				StartDate:  fmt.Sprintf("%04d-01-01", prevYear),
				EndDate:    fmt.Sprintf("%04d-12-31", prevYear),
			})
		}
	}

	return out
}

// ComputeRecapStats menghitung seluruh metrik agregat dan breakdown sub-periode, pair, serta cycle.
func ComputeRecapStats(period RecapPeriodWindow, items []RecapItem) RecapStats {
	stats := RecapStats{TotalSignals: len(items)}
	if len(items) == 0 {
		return stats
	}

	subMap := make(map[string]*RecapBucket)
	subOrder := make([]string, 0)
	symMap := make(map[string]*RecapBucket)
	cycMap := make(map[string]*RecapBucket)

	var (
		curWinStreak  int
		curLossStreak int
		equity        float64
		peakEquity    float64
		maxDD         float64
	)

	addToBucket := func(m map[string]*RecapBucket, order *[]string, key, label, status string, rVal float64) {
		b, ok := m[key]
		if !ok {
			b = &RecapBucket{Key: key, Label: label}
			m[key] = b
			if order != nil {
				*order = append(*order, key)
			}
		}
		b.Total++
		switch status {
		case model.EvalTP:
			b.TP++
			b.NetR += rVal
		case model.EvalSL:
			b.SL++
			b.NetR += rVal
		case model.EvalNoEntry:
		default:
			b.Running++
		}
	}

	for _, it := range items {
		status := strings.ToUpper(strings.TrimSpace(it.EvalStatus))
		var rVal float64
		switch status {
		case model.EvalTP:
			stats.TPCount++
			rVal = it.EvalRLower
			if rVal <= 0 {
				rVal = it.RiskReward
			}
			if rVal <= 0 {
				rVal = 2.0
			}
			stats.NetR += rVal
			curWinStreak++
			curLossStreak = 0
			if curWinStreak > stats.MaxWinStreak {
				stats.MaxWinStreak = curWinStreak
			}
			equity += rVal
			if equity > peakEquity {
				peakEquity = equity
			}
		case model.EvalSL:
			stats.SLCount++
			rVal = it.EvalRLower
			if rVal >= 0 {
				rVal = -1.0
			}
			stats.NetR += rVal
			curLossStreak++
			curWinStreak = 0
			if curLossStreak > stats.MaxLossStreak {
				stats.MaxLossStreak = curLossStreak
			}
			equity += rVal
			if dd := peakEquity - equity; dd > maxDD {
				maxDD = dd
			}
		case model.EvalNoEntry:
			stats.NoEntryCount++
		default:
			stats.RunningCount++
		}

		sym := strings.ToUpper(strings.TrimSpace(it.Symbol))
		if sym == "" {
			sym = "-"
		}
		addToBucket(symMap, nil, sym, sym, status, rVal)

		cyc := CanonicalCycle(it.Htf, it.Ltf)
		if cyc == "" {
			cyc = "Lainnya"
		}
		addToBucket(cycMap, nil, cyc, cyc, status, rVal)

		if subKey, subLabel := recapSubPeriodBucket(period.PeriodType, it.SentDate); subKey != "" {
			addToBucket(subMap, &subOrder, subKey, subLabel, status, rVal)
		}
	}

	if closed := stats.TPCount + stats.SLCount; closed > 0 {
		stats.WinRate = round2(float64(stats.TPCount) * 100 / float64(closed))
	}
	stats.NetR = round2(stats.NetR)
	stats.MaxDrawdownR = round2(maxDD)

	sort.Strings(subOrder)
	for _, k := range subOrder {
		b := subMap[k]
		b.NetR = round2(b.NetR)
		stats.SubPeriods = append(stats.SubPeriods, *b)
	}
	stats.BySymbol = sortRecapBuckets(symMap)
	stats.ByCycle = sortRecapBuckets(cycMap)
	return stats
}

// BreakdownJSON menyerialisasi rincian sub-periode, pair, dan cycle untuk disimpan di discord_recap_log.
func (s RecapStats) BreakdownJSON() string {
	raw, err := json.Marshal(struct {
		SubPeriods []RecapBucket `json:"sub_periods,omitempty"`
		BySymbol   []RecapBucket `json:"by_symbol,omitempty"`
		ByCycle    []RecapBucket `json:"by_cycle,omitempty"`
	}{
		SubPeriods: s.SubPeriods,
		BySymbol:   s.BySymbol,
		ByCycle:    s.ByCycle,
	})
	if err != nil {
		return "{}"
	}
	return string(raw)
}

// BuildPeriodicRecapEmbed menyusun embed rekap periodik (Weekly/Monthly/Quarterly/Yearly)
// yang ringkas, rapi, dan selalu aman di bawah batas karakter Discord.
func BuildPeriodicRecapEmbed(period RecapPeriodWindow, stats RecapStats) Embed {
	title, subHeading, footerLabel := periodicRecapLabels(period)

	color := colorNeutral
	if stats.NetR > 0.001 {
		color = colorBuy
	} else if stats.NetR < -0.001 {
		color = colorSell
	}

	var sections []string
	if len(stats.SubPeriods) > 0 && subHeading != "" {
		lines := make([]string, 0, len(stats.SubPeriods)+1)
		lines = append(lines, subHeading)
		for _, b := range stats.SubPeriods {
			detail := fmt.Sprintf("%d TP, %d SL", b.TP, b.SL)
			if b.Running > 0 {
				detail += fmt.Sprintf(", %d Running", b.Running)
			}
			lines = append(lines, fmt.Sprintf("• **%s** — %d call (%s) · `%s`",
				b.Label, b.Total, detail, formatSignedR(b.NetR)))
		}
		sections = append(sections, strings.Join(lines, "\n"))
	}

	if len(stats.BySymbol) > 0 {
		limit := len(stats.BySymbol)
		if limit > 5 {
			limit = 5
		}
		lines := make([]string, 0, limit+1)
		lines = append(lines, "🔥 **Performa Pair**")
		for _, b := range stats.BySymbol[:limit] {
			detail := fmt.Sprintf("%d TP / %d SL", b.TP, b.SL)
			if b.Running > 0 {
				detail += fmt.Sprintf(" / %d Running", b.Running)
			}
			lines = append(lines, fmt.Sprintf("• **%s** — %s · `%s`",
				b.Label, detail, formatSignedR(b.NetR)))
		}
		sections = append(sections, strings.Join(lines, "\n"))
	}

	if len(stats.ByCycle) > 0 {
		limit := len(stats.ByCycle)
		if limit > 5 {
			limit = 5
		}
		lines := make([]string, 0, limit+1)
		lines = append(lines, "⏱️ **Performa Time Cycle**")
		for _, b := range stats.ByCycle[:limit] {
			detail := fmt.Sprintf("%d TP / %d SL", b.TP, b.SL)
			if b.Running > 0 {
				detail += fmt.Sprintf(" / %d Running", b.Running)
			}
			lines = append(lines, fmt.Sprintf("• **%s** — %s · `%s`",
				b.Label, detail, formatSignedR(b.NetR)))
		}
		sections = append(sections, strings.Join(lines, "\n"))
	}

	if carrySec := formatCarryOverSection(period.PeriodType, stats.CarryOvers); carrySec != "" {
		sections = append(sections, carrySec)
	}

	ddText := "`0.0R`"
	if stats.MaxDrawdownR > 0.001 {
		ddText = fmt.Sprintf("`-%.1fR`", stats.MaxDrawdownR)
	}
	fields := []EmbedField{
		{Name: "Total Call", Value: fmt.Sprintf("`%d`", stats.TotalSignals), Inline: true},
		{Name: "TP / SL", Value: fmt.Sprintf("`%d / %d`", stats.TPCount, stats.SLCount), Inline: true},
		{Name: "Win Rate", Value: fmt.Sprintf("`%.1f%%`", stats.WinRate), Inline: true},
		{Name: "Net R", Value: "**`" + formatSignedR(stats.NetR) + "`**", Inline: true},
		{Name: "Max Streak", Value: fmt.Sprintf("`%dW / %dL`", stats.MaxWinStreak, stats.MaxLossStreak), Inline: true},
		{Name: "Max DD", Value: ddText, Inline: true},
	}
	if stats.RunningCount > 0 {
		fields = append(fields, EmbedField{Name: "Running", Value: fmt.Sprintf("`%d`", stats.RunningCount), Inline: true})
	}

	return Embed{
		Title:       title,
		Description: strings.Join(sections, "\n\n"),
		Color:       color,
		Fields:      fields,
		Footer: &EmbedFooter{
			Text: "ILA Platform · " + footerLabel,
		},
		Timestamp: time.Now().UTC().Format(time.RFC3339),
	}
}

func periodicRecapLabels(period RecapPeriodWindow) (title, subHeading, footer string) {
	switch period.PeriodType {
	case model.RecapPeriodWeekly:
		return "📅 Rekap Mingguan · " + period.Label, "📆 **Rincian Harian**", "Rekap mingguan"
	case model.RecapPeriodMonthly:
		return "🏆 Rekap Bulanan · " + period.Label, "📆 **Rincian Mingguan**", "Rekap bulanan"
	case model.RecapPeriodQuarterly:
		return "📈 Rekap Quarterly · " + period.Label, "📆 **Rincian Bulanan**", "Rekap quarterly"
	case model.RecapPeriodYearly:
		return "👑 Rekap Tahunan · " + period.Label, "📆 **Rincian Kuartalan**", "Rekap tahunan"
	default:
		return "📊 Rekap · " + period.Label, "", "Rekap sinyal"
	}
}

const maxCarryOverLines = 8

func carryOverHeading(periodType string) string {
	switch periodType {
	case model.RecapPeriodDaily:
		return "📌 **Update Sinyal Hari Sebelumnya**"
	case model.RecapPeriodWeekly:
		return "📌 **Update Sinyal Minggu Sebelumnya**"
	case model.RecapPeriodMonthly:
		return "📌 **Update Sinyal Bulan Sebelumnya**"
	case model.RecapPeriodQuarterly:
		return "📌 **Update Sinyal Kuartal Sebelumnya**"
	case model.RecapPeriodYearly:
		return "📌 **Update Sinyal Tahun Sebelumnya**"
	default:
		return "📌 **Update Sinyal Periode Sebelumnya**"
	}
}

func formatCarryOverSection(periodType string, items []RecapCarryOver) string {
	if len(items) == 0 {
		return ""
	}
	includeCloseDate := periodType != model.RecapPeriodDaily
	lines := make([]string, 0, min(len(items), maxCarryOverLines)+2)
	rendered := 0
	hidden := 0
	for _, co := range items {
		status := strings.ToUpper(strings.TrimSpace(co.EvalStatus))
		var icon, statusText string
		switch status {
		case model.EvalTP:
			r := co.EvalRLower
			if r <= 0 {
				r = co.RiskReward
			}
			if r <= 0 {
				r = 2.0
			}
			icon = "✅"
			statusText = fmt.Sprintf("**TP `%s`**", formatSignedR(r))
		case model.EvalSL:
			r := co.EvalRLower
			if r >= 0 {
				r = -1.0
			}
			icon = "❌"
			statusText = fmt.Sprintf("**SL `%s`**", formatSignedR(r))
		default:
			continue
		}
		if rendered >= maxCarryOverLines {
			hidden++
			continue
		}
		rendered++

		parts := make([]string, 0, 4)
		link := MessageJumpURL(co.GuildID, co.ChannelID, co.MessageID)
		if co.DailySeq > 0 {
			lbl := fmt.Sprintf("Call #%02d", co.DailySeq)
			if link != "" {
				parts = append(parts, fmt.Sprintf("[%s](%s)", lbl, link))
			} else {
				parts = append(parts, lbl)
			}
		} else if link != "" {
			parts = append(parts, fmt.Sprintf("[Lihat Sinyal](%s)", link))
		}
		if entryDate := formatIndoDateShort(co.SentDate); entryDate != "" {
			parts = append(parts, "Entry "+entryDate)
		}
		if cyc := CanonicalCycle(co.Htf, co.Ltf); cyc != "" {
			if co.CycleSeq > 0 {
				parts = append(parts, fmt.Sprintf("`%s` #%d", cyc, co.CycleSeq))
			} else {
				parts = append(parts, "`"+cyc+"`")
			}
		}
		if includeCloseDate && !co.ClosedAt.IsZero() {
			wib := co.ClosedAt.In(WIBLocation)
			parts = append(parts, fmt.Sprintf("Tutup %s %02d %s",
				indoDayShort[wib.Weekday()], wib.Day(), indoMonthShort[wib.Month()]))
		}

		line := fmt.Sprintf("• %s **%s** `%s` — %s",
			icon,
			strings.ToUpper(strings.TrimSpace(co.Symbol)),
			strings.ToUpper(strings.TrimSpace(co.Direction)),
			statusText,
		)
		if len(parts) > 0 {
			line += " · " + strings.Join(parts, " · ")
		}
		lines = append(lines, line)
	}
	if len(lines) == 0 {
		return ""
	}
	if hidden > 0 {
		lines = append(lines, fmt.Sprintf("*...dan %d sinyal lainnya.*", hidden))
	}
	return carryOverHeading(periodType) + "\n" + strings.Join(lines, "\n")
}

func formatIndoDateShort(dateStr string) string {
	t, err := time.Parse("2006-01-02", strings.TrimSpace(dateStr))
	if err != nil {
		return ""
	}
	return fmt.Sprintf("%02d %s", t.Day(), indoMonthShort[t.Month()])
}

func recapSubPeriodBucket(periodType, sentDate string) (string, string) {
	t, err := time.Parse("2006-01-02", strings.TrimSpace(sentDate))
	if err != nil {
		return "", ""
	}
	switch periodType {
	case model.RecapPeriodWeekly:
		return sentDate, fmt.Sprintf("%s %02d %s", indoDayShort[t.Weekday()], t.Day(), indoMonthShort[t.Month()])
	case model.RecapPeriodMonthly:
		w := (t.Day()-1)/7 + 1
		startDay := (w-1)*7 + 1
		endDay := startDay + 6
		lastDay := time.Date(t.Year(), t.Month()+1, 0, 0, 0, 0, 0, time.UTC).Day()
		if endDay > lastDay {
			endDay = lastDay
		}
		return fmt.Sprintf("W%d", w), fmt.Sprintf("Minggu %d (%02d–%02d %s)", w, startDay, endDay, indoMonthShort[t.Month()])
	case model.RecapPeriodQuarterly:
		return t.Format("2006-01"), fmt.Sprintf("%s %d", indoMonthFull[t.Month()], t.Year())
	case model.RecapPeriodYearly:
		q := (int(t.Month())-1)/3 + 1
		return fmt.Sprintf("Q%d", q), fmt.Sprintf("Q%d %d", q, t.Year())
	default:
		return "", ""
	}
}

func sortRecapBuckets(m map[string]*RecapBucket) []RecapBucket {
	out := make([]RecapBucket, 0, len(m))
	for _, b := range m {
		b.NetR = round2(b.NetR)
		out = append(out, *b)
	}
	sort.Slice(out, func(i, j int) bool {
		if math.Abs(out[i].NetR-out[j].NetR) > 0.001 {
			return out[i].NetR > out[j].NetR
		}
		if out[i].Total != out[j].Total {
			return out[i].Total > out[j].Total
		}
		return out[i].Key < out[j].Key
	})
	return out
}

func formatIndoDateRange(start, end time.Time) string {
	if start.Year() == end.Year() && start.Month() == end.Month() {
		return fmt.Sprintf("%02d–%02d %s %d", start.Day(), end.Day(), indoMonthShort[end.Month()], end.Year())
	}
	if start.Year() == end.Year() {
		return fmt.Sprintf("%02d %s–%02d %s %d",
			start.Day(), indoMonthShort[start.Month()],
			end.Day(), indoMonthShort[end.Month()], end.Year())
	}
	return fmt.Sprintf("%02d %s %d–%02d %s %d",
		start.Day(), indoMonthShort[start.Month()], start.Year(),
		end.Day(), indoMonthShort[end.Month()], end.Year())
}

func formatSignedR(r float64) string {
	if r > 0.001 {
		return fmt.Sprintf("+%.1fR", r)
	}
	if r < -0.001 {
		return fmt.Sprintf("%.1fR", r)
	}
	return "0.0R"
}

func round2(v float64) float64 {
	return math.Round(v*100) / 100
}
