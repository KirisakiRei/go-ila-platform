package discord

import (
	"bytes"
	"fmt"
	"image"
	"image/color"
	"image/png"
	"math"
	"sort"
	"strings"
	"time"

	"google.golang.org/protobuf/encoding/protojson"

	enginev1 "ila/backend/gen/engine/v1"
	"ila/backend/internal/market"
	"ila/backend/internal/model"
)

// ChartSnapshotInput adalah bahan gambar chart dual-pane (HTF + LTF) untuk alert Discord.
type ChartSnapshotInput struct {
	Signal     *model.Signal
	HTFCandles []market.Candle
	LTFCandles []market.Candle
}

var (
	colCanvasBg  = color.RGBA{11, 15, 23, 255}
	colPanelBg   = color.RGBA{17, 24, 39, 255}
	colBorder    = color.RGBA{31, 41, 55, 255}
	colGrid      = color.RGBA{30, 41, 59, 255}
	colTextMain  = color.RGBA{226, 232, 240, 255}
	colTextMuted = color.RGBA{148, 163, 184, 255}
	colBull      = color.RGBA{34, 197, 94, 255}
	colBear      = color.RGBA{239, 68, 68, 255}
	colEntry     = color.RGBA{56, 189, 248, 255}
	colAmber     = color.RGBA{245, 158, 11, 255}
	colFVG       = color.RGBA{59, 130, 246, 255}
	colWhite     = color.RGBA{255, 255, 255, 255}
)

type chartPaneSpec struct {
	rect     image.Rectangle
	title    string
	subtitle string
	candles  []market.Candle
	isHTF    bool
}

type chartPriceLevel struct {
	price  float64
	label  string
	col    color.RGBA
	dashed bool
	pill   bool
}

// RenderSignalChartPNG merender potongan chart HTF + LTF berdampingan menjadi PNG
// siap lampir ke Discord Webhook tanpa ketergantungan browser atau font eksternal.
func RenderSignalChartPNG(in ChartSnapshotInput) ([]byte, error) {
	if in.Signal == nil {
		return nil, fmt.Errorf("sinyal kosong")
	}
	htf := tailCandles(in.HTFCandles, 34)
	ltf := tailCandles(in.LTFCandles, 42)
	if len(htf) < 2 && len(ltf) < 2 {
		return nil, fmt.Errorf("data candle tidak cukup untuk merender chart")
	}

	const (
		imgW    = 1200
		imgH    = 640
		headerH = 52
		pad     = 14
	)

	img := image.NewRGBA(image.Rect(0, 0, imgW, imgH))
	fillRect(img, img.Bounds(), colCanvasBg)

	var sweep enginev1.HTFSweepInfo
	hasSweep := strings.TrimSpace(in.Signal.HtfSweepJSON) != "" &&
		protojson.Unmarshal([]byte(in.Signal.HtfSweepJSON), &sweep) == nil
	var cisd enginev1.CISDInfo
	hasCISD := strings.TrimSpace(in.Signal.CisdJSON) != "" &&
		protojson.Unmarshal([]byte(in.Signal.CisdJSON), &cisd) == nil

	drawChartHeader(img, imgW, headerH, in.Signal)

	bodyTop := headerH + 6
	bodyBot := imgH - pad
	var panes []chartPaneSpec

	htfLabel := strings.ToUpper(strings.TrimSpace(in.Signal.Htf))
	if htfLabel == "" {
		htfLabel = "HTF"
	}
	ltfLabel := strings.ToUpper(strings.TrimSpace(in.Signal.Ltf))
	if ltfLabel == "" {
		ltfLabel = "LTF"
	}

	htfSub := "STRUKTUR"
	if hasSweep && sweep.GetFvg() != nil {
		htfSub = "SWEEP + FVG"
	} else if hasSweep && sweep.GetDetected() {
		htfSub = "SWEEP"
	}
	ltfSub := "ENTRY + RR"
	if hasCISD && cisd.GetCisdLevel() > 0 {
		ltfSub = "CISD + RR"
	}

	switch {
	case len(htf) >= 2 && len(ltf) >= 2:
		mid := imgW / 2
		panes = []chartPaneSpec{
			{
				rect:     image.Rect(pad, bodyTop, mid-pad/2, bodyBot),
				title:    "HTF " + htfLabel,
				subtitle: htfSub,
				candles:  htf,
				isHTF:    true,
			},
			{
				rect:     image.Rect(mid+pad/2, bodyTop, imgW-pad, bodyBot),
				title:    "LTF " + ltfLabel,
				subtitle: ltfSub,
				candles:  ltf,
				isHTF:    false,
			},
		}
	case len(htf) >= 2:
		panes = []chartPaneSpec{{
			rect:     image.Rect(pad, bodyTop, imgW-pad, bodyBot),
			title:    "HTF " + htfLabel,
			subtitle: htfSub,
			candles:  htf,
			isHTF:    true,
		}}
	default:
		panes = []chartPaneSpec{{
			rect:     image.Rect(pad, bodyTop, imgW-pad, bodyBot),
			title:    "LTF " + ltfLabel,
			subtitle: ltfSub,
			candles:  ltf,
			isHTF:    false,
		}}
	}

	for _, p := range panes {
		drawChartPane(img, p, in.Signal, &sweep, hasSweep, &cisd, hasCISD)
	}

	var buf bytes.Buffer
	if err := png.Encode(&buf, img); err != nil {
		return nil, fmt.Errorf("encode png chart: %w", err)
	}
	return buf.Bytes(), nil
}

func drawChartHeader(img *image.RGBA, w, h int, sig *model.Signal) {
	fillRect(img, image.Rect(0, 0, w, h), colPanelBg)
	drawHLine(img, 0, w-1, h-1, colBorder)

	dir := strings.ToUpper(strings.TrimSpace(sig.Direction))
	dirCol := colBull
	if dir == "SELL" {
		dirCol = colBear
	}
	if dir == "" {
		dir = "SIGNAL"
	}

	x := 16
	pillW := textWidth(dir, 2) + 18
	fillRect(img, image.Rect(x, 12, x+pillW, 39), dirCol)
	drawText(img, x+9, 19, dir, colWhite, 2)
	x += pillW + 14

	sym := strings.ToUpper(strings.TrimSpace(sig.Symbol))
	drawText(img, x, 19, sym, colTextMain, 2)
	x += textWidth(sym, 2) + 16

	meta := make([]string, 0, 3)
	if strat := strings.ToUpper(formatStrategyLabel(sig.StrategyVersion)); strat != "" {
		meta = append(meta, strat)
	}
	if cyc := CanonicalCycle(sig.Htf, sig.Ltf); cyc != "" {
		meta = append(meta, cyc)
	}
	if feed := strings.ToUpper(strings.TrimSpace(sig.FeedSource)); feed != "" {
		meta = append(meta, feed)
	}
	if len(meta) > 0 {
		drawText(img, x, 24, strings.Join(meta, " | "), colTextMuted, 1)
	}

	// Ringkasan harga di sisi kanan header.
	rr := sig.RiskReward
	if rr <= 0 && sig.EntryPrice > 0 && sig.StopLoss > 0 && sig.TakeProfit > 0 {
		if risk := math.Abs(sig.EntryPrice - sig.StopLoss); risk > 0 {
			rr = math.Abs(sig.TakeProfit-sig.EntryPrice) / risk
		}
	}
	ts := sig.PublishedAt
	if ts.IsZero() {
		ts = time.Now().UTC()
	}
	rightParts := []string{
		"E:" + FormatPrice(sig.EntryPrice),
		"SL:" + FormatPrice(sig.StopLoss),
		"TP:" + FormatPrice(sig.TakeProfit),
	}
	if rr > 0 {
		rightParts = append(rightParts, fmt.Sprintf("RR 1:%.1f", rr))
	}
	rightParts = append(rightParts, ts.In(WIBLocation).Format("15:04 WIB"))
	rightText := strings.Join(rightParts, "  ")
	rx := w - 16 - textWidth(rightText, 1)
	if rx > x+20 {
		drawText(img, rx, 24, rightText, colTextMain, 1)
	}
}

func drawChartPane(
	img *image.RGBA,
	p chartPaneSpec,
	sig *model.Signal,
	sweep *enginev1.HTFSweepInfo,
	hasSweep bool,
	cisd *enginev1.CISDInfo,
	hasCISD bool,
) {
	fillRect(img, p.rect, colPanelBg)
	strokeRect(img, p.rect, colBorder)

	const (
		topStrip = 28
		axisW    = 88
		axisH    = 22
		innerPad = 10
	)

	// Header strip pane.
	drawHLine(img, p.rect.Min.X, p.rect.Max.X-1, p.rect.Min.Y+topStrip, colBorder)
	badgeCol := colFVG
	if !p.isHTF {
		badgeCol = colEntry
	}
	bw := textWidth(p.title, 1) + 12
	fillRect(img, image.Rect(p.rect.Min.X+8, p.rect.Min.Y+6, p.rect.Min.X+8+bw, p.rect.Min.Y+22), badgeCol)
	drawText(img, p.rect.Min.X+14, p.rect.Min.Y+11, p.title, colWhite, 1)
	drawText(img, p.rect.Min.X+16+bw, p.rect.Min.Y+11, p.subtitle, colTextMuted, 1)

	plot := image.Rect(
		p.rect.Min.X+innerPad,
		p.rect.Min.Y+topStrip+innerPad,
		p.rect.Max.X-axisW,
		p.rect.Max.Y-axisH,
	)
	drawVLine(img, plot.Max.X, p.rect.Min.Y+topStrip, p.rect.Max.Y-1, colBorder)
	drawHLine(img, p.rect.Min.X, p.rect.Max.X-1, plot.Max.Y, colBorder)

	// Hitung rentang harga visible.
	minP, maxP := candleRange(p.candles)
	if !p.isHTF {
		// Di LTF, selalu muat Entry, SL, dan TP agar kotak R:R tampak utuh.
		minP, maxP = includePrice(minP, maxP, sig.EntryPrice)
		minP, maxP = includePrice(minP, maxP, sig.StopLoss)
		minP, maxP = includePrice(minP, maxP, sig.TakeProfit)
		if hasCISD && cisd.GetCisdLevel() > 0 {
			minP, maxP = includePrice(minP, maxP, cisd.GetCisdLevel())
		}
	} else {
		// Di HTF, muat FVG/Sweep & Entry; ikutkan SL/TP selama tidak terlalu ekstrem.
		candleSpan := maxP - minP
		minP, maxP = includePrice(minP, maxP, sig.EntryPrice)
		if hasSweep && sweep.GetFvg() != nil {
			minP, maxP = includePrice(minP, maxP, sweep.GetFvg().GetTop())
			minP, maxP = includePrice(minP, maxP, sweep.GetFvg().GetBottom())
		}
		if candleSpan <= 0 || math.Abs(sig.StopLoss-sig.EntryPrice) <= candleSpan*2.5 {
			minP, maxP = includePrice(minP, maxP, sig.StopLoss)
		}
		if candleSpan <= 0 || math.Abs(sig.TakeProfit-sig.EntryPrice) <= candleSpan*2.5 {
			minP, maxP = includePrice(minP, maxP, sig.TakeProfit)
		}
	}

	span := maxP - minP
	if span <= 0 {
		span = math.Max(math.Abs(maxP)*0.001, 0.0001)
	}
	minP -= span * 0.08
	maxP += span * 0.08
	span = maxP - minP

	priceToY := func(price float64) int {
		ratio := (maxP - price) / span
		y := plot.Min.Y + int(math.Round(ratio*float64(plot.Dy()-1)))
		if y < plot.Min.Y {
			return plot.Min.Y
		}
		if y > plot.Max.Y-1 {
			return plot.Max.Y - 1
		}
		return y
	}

	// Grid harga horizontal + label sumbu kanan.
	const gridRows = 5
	for i := 0; i <= gridRows; i++ {
		ratio := float64(i) / float64(gridRows)
		y := plot.Min.Y + int(math.Round(ratio*float64(plot.Dy()-1)))
		price := maxP - ratio*span
		drawDashedHLine(img, plot.Min.X, plot.Max.X-1, y, colGrid, 3, 4)
		lbl := FormatPrice(price)
		drawText(img, plot.Max.X+6, y-3, lbl, colTextMuted, 1)
	}

	// Koordinat X per candle.
	n := len(p.candles)
	slotW := float64(plot.Dx()-12) / float64(n)
	candleX := func(idx int) int {
		return plot.Min.X + 6 + int(math.Round((float64(idx)+0.5)*slotW))
	}

	// Overlay latar belakang (zona FVG di HTF atau kotak R:R di LTF).
	if p.isHTF && hasSweep {
		if sc := sweep.GetSweepCandle(); sc != nil && sc.GetTimestamp() != nil {
			idx := nearestCandleIndex(p.candles, sc.GetTimestamp().AsTime().Unix())
			if idx >= 0 {
				cx := candleX(idx)
				hw := int(math.Max(slotW*0.6, 4))
				blendRect(img, image.Rect(cx-hw, plot.Min.Y, cx+hw, plot.Max.Y), colAmber, 28)
			}
		}
		if fvg := sweep.GetFvg(); fvg != nil && fvg.GetTop() > fvg.GetBottom() {
			startX := plot.Min.X + int(float64(plot.Dx())*0.55)
			if fvg.GetCandle3Time() != nil {
				if idx := nearestCandleIndex(p.candles, fvg.GetCandle3Time().AsTime().Unix()); idx >= 0 {
					startX = candleX(idx)
				}
			}
			yTop := priceToY(fvg.GetTop())
			yBot := priceToY(fvg.GetBottom())
			if yBot > yTop {
				r := image.Rect(startX, yTop, plot.Max.X-1, yBot)
				blendRect(img, r, colFVG, 46)
				drawHLine(img, startX, plot.Max.X-1, yTop, color.RGBA{96, 165, 250, 255})
				drawHLine(img, startX, plot.Max.X-1, yBot, color.RGBA{96, 165, 250, 255})
				drawText(img, startX+4, yTop+3, "FVG", color.RGBA{147, 197, 253, 255}, 1)
			}
		}
	}

	if !p.isHTF && sig.EntryPrice > 0 && sig.StopLoss > 0 && sig.TakeProfit > 0 {
		startX := plot.Min.X + int(float64(plot.Dx())*0.72)
		if hasCISD && cisd.GetBreakCandle() != nil && cisd.GetBreakCandle().GetTimestamp() != nil {
			if idx := nearestCandleIndex(p.candles, cisd.GetBreakCandle().GetTimestamp().AsTime().Unix()); idx >= 0 {
				startX = candleX(idx)
			}
		}
		yEntry := priceToY(sig.EntryPrice)
		yTP := priceToY(sig.TakeProfit)
		ySL := priceToY(sig.StopLoss)
		blendRect(img, image.Rect(startX, minInt(yEntry, yTP), plot.Max.X-1, maxInt(yEntry, yTP)), colBull, 34)
		blendRect(img, image.Rect(startX, minInt(yEntry, ySL), plot.Max.X-1, maxInt(yEntry, ySL)), colBear, 34)
	}

	// Gambar candlestick.
	bodyHalf := int(math.Floor(slotW * 0.34))
	if bodyHalf < 1 {
		bodyHalf = 1
	}
	if bodyHalf > 6 {
		bodyHalf = 6
	}
	for i, c := range p.candles {
		cx := candleX(i)
		yHigh := priceToY(c.High)
		yLow := priceToY(c.Low)
		yOpen := priceToY(c.Open)
		yClose := priceToY(c.Close)

		col := colBull
		if c.Close < c.Open {
			col = colBear
		}
		drawVLine(img, cx, yHigh, yLow, col)

		top := minInt(yOpen, yClose)
		bot := maxInt(yOpen, yClose)
		if bot == top {
			bot = top + 1
		}
		fillRect(img, image.Rect(cx-bodyHalf, top, cx+bodyHalf+1, bot+1), col)
	}

	// Garis level penting + pill harga di sumbu kanan.
	var levels []chartPriceLevel
	if p.isHTF {
		if hasSweep && sweep.GetSweptCandle() != nil {
			lvl := sweep.GetSweptCandle().GetLow()
			if strings.EqualFold(sig.Direction, "SELL") {
				lvl = sweep.GetSweptCandle().GetHigh()
			}
			if lvl > 0 && lvl >= minP && lvl <= maxP {
				levels = append(levels, chartPriceLevel{price: lvl, label: "SWEEP", col: colAmber, dashed: true, pill: true})
			}
		}
		if sig.EntryPrice > 0 && sig.EntryPrice >= minP && sig.EntryPrice <= maxP {
			levels = append(levels, chartPriceLevel{price: sig.EntryPrice, label: FormatPrice(sig.EntryPrice), col: colEntry, dashed: true, pill: true})
		}
		if sig.TakeProfit > 0 && sig.TakeProfit >= minP && sig.TakeProfit <= maxP {
			levels = append(levels, chartPriceLevel{price: sig.TakeProfit, label: "TP", col: colBull, dashed: true, pill: false})
		}
		if sig.StopLoss > 0 && sig.StopLoss >= minP && sig.StopLoss <= maxP {
			levels = append(levels, chartPriceLevel{price: sig.StopLoss, label: "SL", col: colBear, dashed: true, pill: false})
		}
	} else {
		if hasCISD && cisd.GetCisdLevel() > 0 && cisd.GetCisdLevel() >= minP && cisd.GetCisdLevel() <= maxP {
			levels = append(levels, chartPriceLevel{price: cisd.GetCisdLevel(), label: "CISD", col: colAmber, dashed: true, pill: true})
		}
		if sig.TakeProfit > 0 {
			levels = append(levels, chartPriceLevel{price: sig.TakeProfit, label: "TP " + FormatPrice(sig.TakeProfit), col: colBull, dashed: false, pill: true})
		}
		if sig.EntryPrice > 0 {
			levels = append(levels, chartPriceLevel{price: sig.EntryPrice, label: "E " + FormatPrice(sig.EntryPrice), col: colEntry, dashed: false, pill: true})
		}
		if sig.StopLoss > 0 {
			levels = append(levels, chartPriceLevel{price: sig.StopLoss, label: "SL " + FormatPrice(sig.StopLoss), col: colBear, dashed: false, pill: true})
		}
	}

	type placedPill struct {
		y     int
		label string
		col   color.RGBA
	}
	var pills []placedPill
	for _, lv := range levels {
		y := priceToY(lv.price)
		if lv.dashed {
			drawDashedHLine(img, plot.Min.X, plot.Max.X-1, y, lv.col, 5, 4)
		} else {
			drawHLine(img, plot.Min.X, plot.Max.X-1, y, lv.col)
		}
		if lv.pill {
			pills = append(pills, placedPill{y: y, label: lv.label, col: lv.col})
		} else {
			drawText(img, plot.Min.X+4, y-9, lv.label, lv.col, 1)
		}
	}

	// Hindari tabrakan label pill di sumbu harga kanan.
	sort.Slice(pills, func(i, j int) bool { return pills[i].y < pills[j].y })
	lastY := plot.Min.Y - 20
	for i := range pills {
		if pills[i].y < lastY+17 {
			pills[i].y = lastY + 17
		}
		if pills[i].y > plot.Max.Y-9 {
			pills[i].y = plot.Max.Y - 9
		}
		lastY = pills[i].y
		pr := image.Rect(plot.Max.X+2, pills[i].y-8, p.rect.Max.X-2, pills[i].y+8)
		fillRect(img, pr, pills[i].col)
		drawText(img, plot.Max.X+5, pills[i].y-3, pills[i].label, colWhite, 1)
	}

	// Label waktu WIB di sumbu bawah.
	timeFmt := "15:04"
	if p.candles[n-1].Time-p.candles[0].Time > 36*3600 {
		timeFmt = "02/01 15:04"
	}
	ticks := 4
	if n < ticks {
		ticks = n
	}
	for t := 0; t < ticks; t++ {
		idx := 0
		if ticks > 1 {
			idx = t * (n - 1) / (ticks - 1)
		}
		cx := candleX(idx)
		lbl := time.Unix(p.candles[idx].Time, 0).In(WIBLocation).Format(timeFmt)
		tx := cx - textWidth(lbl, 1)/2
		if tx < plot.Min.X {
			tx = plot.Min.X
		}
		if maxX := plot.Max.X - textWidth(lbl, 1) - 2; tx > maxX {
			tx = maxX
		}
		drawText(img, tx, plot.Max.Y+7, lbl, colTextMuted, 1)
	}
}

func tailCandles(candles []market.Candle, max int) []market.Candle {
	if len(candles) <= max {
		return candles
	}
	return candles[len(candles)-max:]
}

func candleRange(candles []market.Candle) (float64, float64) {
	minP := math.Inf(1)
	maxP := math.Inf(-1)
	for _, c := range candles {
		if c.Low > 0 && c.Low < minP {
			minP = c.Low
		}
		if c.High > maxP {
			maxP = c.High
		}
	}
	if math.IsInf(minP, 1) || math.IsInf(maxP, -1) {
		return 0, 1
	}
	return minP, maxP
}

func includePrice(minP, maxP, p float64) (float64, float64) {
	if p <= 0 {
		return minP, maxP
	}
	if p < minP {
		minP = p
	}
	if p > maxP {
		maxP = p
	}
	return minP, maxP
}

func nearestCandleIndex(candles []market.Candle, unixSec int64) int {
	if len(candles) == 0 || unixSec <= 0 {
		return -1
	}
	best := -1
	bestDiff := int64(math.MaxInt64)
	for i, c := range candles {
		d := c.Time - unixSec
		if d < 0 {
			d = -d
		}
		if d < bestDiff {
			bestDiff = d
			best = i
		}
	}
	// Hanya cocokkan bila masih dekat dengan rentang candle yang tampil.
	if len(candles) >= 2 {
		step := candles[len(candles)-1].Time - candles[len(candles)-2].Time
		if step > 0 && bestDiff > step*3 {
			return -1
		}
	}
	return best
}

func fillRect(img *image.RGBA, r image.Rectangle, c color.RGBA) {
	r = r.Intersect(img.Bounds())
	for y := r.Min.Y; y < r.Max.Y; y++ {
		for x := r.Min.X; x < r.Max.X; x++ {
			img.SetRGBA(x, y, c)
		}
	}
}

func blendRect(img *image.RGBA, r image.Rectangle, c color.RGBA, alpha uint8) {
	r = r.Intersect(img.Bounds())
	a := uint32(alpha)
	inv := 255 - a
	for y := r.Min.Y; y < r.Max.Y; y++ {
		for x := r.Min.X; x < r.Max.X; x++ {
			dst := img.RGBAAt(x, y)
			img.SetRGBA(x, y, color.RGBA{
				R: uint8((uint32(c.R)*a + uint32(dst.R)*inv) / 255),
				G: uint8((uint32(c.G)*a + uint32(dst.G)*inv) / 255),
				B: uint8((uint32(c.B)*a + uint32(dst.B)*inv) / 255),
				A: 255,
			})
		}
	}
}

func strokeRect(img *image.RGBA, r image.Rectangle, c color.RGBA) {
	drawHLine(img, r.Min.X, r.Max.X-1, r.Min.Y, c)
	drawHLine(img, r.Min.X, r.Max.X-1, r.Max.Y-1, c)
	drawVLine(img, r.Min.X, r.Min.Y, r.Max.Y-1, c)
	drawVLine(img, r.Max.X-1, r.Min.Y, r.Max.Y-1, c)
}

func drawHLine(img *image.RGBA, x0, x1, y int, c color.RGBA) {
	b := img.Bounds()
	if y < b.Min.Y || y >= b.Max.Y {
		return
	}
	if x0 > x1 {
		x0, x1 = x1, x0
	}
	if x0 < b.Min.X {
		x0 = b.Min.X
	}
	if x1 >= b.Max.X {
		x1 = b.Max.X - 1
	}
	for x := x0; x <= x1; x++ {
		img.SetRGBA(x, y, c)
	}
}

func drawDashedHLine(img *image.RGBA, x0, x1, y int, c color.RGBA, dash, gap int) {
	b := img.Bounds()
	if y < b.Min.Y || y >= b.Max.Y {
		return
	}
	period := dash + gap
	for x := x0; x <= x1; x++ {
		if x >= b.Min.X && x < b.Max.X && (x-x0)%period < dash {
			img.SetRGBA(x, y, c)
		}
	}
}

func drawVLine(img *image.RGBA, x, y0, y1 int, c color.RGBA) {
	b := img.Bounds()
	if x < b.Min.X || x >= b.Max.X {
		return
	}
	if y0 > y1 {
		y0, y1 = y1, y0
	}
	if y0 < b.Min.Y {
		y0 = b.Min.Y
	}
	if y1 >= b.Max.Y {
		y1 = b.Max.Y - 1
	}
	for y := y0; y <= y1; y++ {
		img.SetRGBA(x, y, c)
	}
}

func minInt(a, b int) int {
	if a < b {
		return a
	}
	return b
}

func maxInt(a, b int) int {
	if a > b {
		return a
	}
	return b
}

// Font bitmap 5x7 ASCII ringkas untuk label harga, waktu, dan judul chart
// tanpa memerlukan berkas TTF di container Alpine.
var font5x7 = map[rune][7]uint8{
	' ': {0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00},
	'0': {0x0E, 0x11, 0x13, 0x15, 0x19, 0x11, 0x0E},
	'1': {0x04, 0x0C, 0x04, 0x04, 0x04, 0x04, 0x0E},
	'2': {0x0E, 0x11, 0x01, 0x02, 0x04, 0x08, 0x1F},
	'3': {0x1F, 0x02, 0x04, 0x02, 0x01, 0x11, 0x0E},
	'4': {0x02, 0x06, 0x0A, 0x12, 0x1F, 0x02, 0x02},
	'5': {0x1F, 0x10, 0x1E, 0x01, 0x01, 0x11, 0x0E},
	'6': {0x06, 0x08, 0x10, 0x1E, 0x11, 0x11, 0x0E},
	'7': {0x1F, 0x01, 0x02, 0x04, 0x08, 0x08, 0x08},
	'8': {0x0E, 0x11, 0x11, 0x0E, 0x11, 0x11, 0x0E},
	'9': {0x0E, 0x11, 0x11, 0x0F, 0x01, 0x02, 0x0C},
	'A': {0x0E, 0x11, 0x11, 0x1F, 0x11, 0x11, 0x11},
	'B': {0x1E, 0x11, 0x11, 0x1E, 0x11, 0x11, 0x1E},
	'C': {0x0E, 0x11, 0x10, 0x10, 0x10, 0x11, 0x0E},
	'D': {0x1C, 0x12, 0x11, 0x11, 0x11, 0x12, 0x1C},
	'E': {0x1F, 0x10, 0x10, 0x1E, 0x10, 0x10, 0x1F},
	'F': {0x1F, 0x10, 0x10, 0x1E, 0x10, 0x10, 0x10},
	'G': {0x0E, 0x11, 0x10, 0x17, 0x11, 0x11, 0x0F},
	'H': {0x11, 0x11, 0x11, 0x1F, 0x11, 0x11, 0x11},
	'I': {0x0E, 0x04, 0x04, 0x04, 0x04, 0x04, 0x0E},
	'J': {0x07, 0x02, 0x02, 0x02, 0x02, 0x12, 0x0C},
	'K': {0x11, 0x12, 0x14, 0x18, 0x14, 0x12, 0x11},
	'L': {0x10, 0x10, 0x10, 0x10, 0x10, 0x10, 0x1F},
	'M': {0x11, 0x1B, 0x15, 0x15, 0x11, 0x11, 0x11},
	'N': {0x11, 0x19, 0x15, 0x13, 0x11, 0x11, 0x11},
	'O': {0x0E, 0x11, 0x11, 0x11, 0x11, 0x11, 0x0E},
	'P': {0x1E, 0x11, 0x11, 0x1E, 0x10, 0x10, 0x10},
	'Q': {0x0E, 0x11, 0x11, 0x11, 0x15, 0x12, 0x0D},
	'R': {0x1E, 0x11, 0x11, 0x1E, 0x14, 0x12, 0x11},
	'S': {0x0F, 0x10, 0x10, 0x0E, 0x01, 0x01, 0x1E},
	'T': {0x1F, 0x04, 0x04, 0x04, 0x04, 0x04, 0x04},
	'U': {0x11, 0x11, 0x11, 0x11, 0x11, 0x11, 0x0E},
	'V': {0x11, 0x11, 0x11, 0x11, 0x11, 0x0A, 0x04},
	'W': {0x11, 0x11, 0x11, 0x15, 0x15, 0x1B, 0x11},
	'X': {0x11, 0x11, 0x0A, 0x04, 0x0A, 0x11, 0x11},
	'Y': {0x11, 0x11, 0x0A, 0x04, 0x04, 0x04, 0x04},
	'Z': {0x1F, 0x01, 0x02, 0x04, 0x08, 0x10, 0x1F},
	'.': {0x00, 0x00, 0x00, 0x00, 0x00, 0x0C, 0x0C},
	':': {0x00, 0x0C, 0x0C, 0x00, 0x0C, 0x0C, 0x00},
	'-': {0x00, 0x00, 0x00, 0x1F, 0x00, 0x00, 0x00},
	'+': {0x00, 0x04, 0x04, 0x1F, 0x04, 0x04, 0x00},
	'/': {0x01, 0x02, 0x02, 0x04, 0x08, 0x08, 0x10},
	'|': {0x04, 0x04, 0x04, 0x04, 0x04, 0x04, 0x04},
	'#': {0x0A, 0x1F, 0x0A, 0x0A, 0x1F, 0x0A, 0x00},
	'%': {0x18, 0x19, 0x02, 0x04, 0x08, 0x13, 0x03},
	'(': {0x02, 0x04, 0x08, 0x08, 0x08, 0x04, 0x02},
	')': {0x08, 0x04, 0x02, 0x02, 0x02, 0x04, 0x08},
}

func textWidth(s string, scale int) int {
	if len(s) == 0 {
		return 0
	}
	return len([]rune(s))*6*scale - scale
}

func drawText(img *image.RGBA, x, y int, s string, col color.RGBA, scale int) {
	if scale < 1 {
		scale = 1
	}
	b := img.Bounds()
	cx := x
	for _, r := range strings.ToUpper(s) {
		glyph, ok := font5x7[r]
		if !ok {
			glyph = font5x7[' ']
		}
		for row := 0; row < 7; row++ {
			bits := glyph[row]
			for colIdx := 0; colIdx < 5; colIdx++ {
				if (bits & (1 << (4 - colIdx))) == 0 {
					continue
				}
				px := cx + colIdx*scale
				py := y + row*scale
				for dy := 0; dy < scale; dy++ {
					for dx := 0; dx < scale; dx++ {
						if px+dx >= b.Min.X && px+dx < b.Max.X && py+dy >= b.Min.Y && py+dy < b.Max.Y {
							img.SetRGBA(px+dx, py+dy, col)
						}
					}
				}
			}
		}
		cx += 6 * scale
	}
}
