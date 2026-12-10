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

// Palet mengikuti tepat frontend/src/features/charts/lib/theme.ts (DARK).
var (
	colCanvasBg  = color.RGBA{11, 11, 13, 255}    // #0b0b0d
	colPanelBg   = color.RGBA{17, 17, 20, 255}    // #111114
	colBorder    = color.RGBA{39, 39, 42, 255}    // #27272a
	colGrid      = color.RGBA{28, 28, 32, 255}    // #1c1c20
	colTextMain  = color.RGBA{228, 228, 231, 255} // #e4e4e7
	colTextMuted = color.RGBA{161, 161, 170, 255} // #a1a1aa
	colBull      = color.RGBA{52, 211, 153, 255}  // #34d399 (up & TP)
	colBear      = color.RGBA{251, 113, 133, 255} // #fb7185 (down & SL)
	colEntry     = color.RGBA{96, 165, 250, 255}  // #60a5fa (entry & FVG)
	colSweep     = color.RGBA{251, 191, 36, 255}  // #fbbf24 (sweep likuiditas)
	colCISD      = color.RGBA{167, 139, 250, 255} // #a78bfa (CISD trigger)
	colWhite     = color.RGBA{255, 255, 255, 255}
	colDarkText  = color.RGBA{11, 11, 13, 255}
)

type chartPaneSpec struct {
	rect     image.Rectangle
	title    string
	subtitle string
	candles  []market.Candle
	rightPad int
	isHTF    bool
}

type chartPriceLevel struct {
	price float64
	line  string
	pill  string
	col   color.RGBA
	style string // "solid" | "dashed" | "dotted"
	width int
	showP bool
}

type chartMarker struct {
	idx   int
	above bool
	col   color.RGBA
	shape string // "circle" | "arrowUp" | "arrowDown"
	text  string
}

// RenderSignalChartPNG merender potongan chart HTF + LTF berdampingan sesuai
// kaidah ILA 2.0 di TradingRadarChart.tsx (FVG BISI/SIBI, Sweep Likuiditas,
// SL Sweep, Target DOL di HTF; CISD Trigger, Entry, SL, TP, dan marker di LTF).
func RenderSignalChartPNG(in ChartSnapshotInput) ([]byte, error) {
	if in.Signal == nil {
		return nil, fmt.Errorf("sinyal kosong")
	}

	var sweep enginev1.HTFSweepInfo
	hasSweep := strings.TrimSpace(in.Signal.HtfSweepJSON) != "" &&
		protojson.Unmarshal([]byte(in.Signal.HtfSweepJSON), &sweep) == nil
	var cisd enginev1.CISDInfo
	hasCISD := strings.TrimSpace(in.Signal.CisdJSON) != "" &&
		protojson.Unmarshal([]byte(in.Signal.CisdJSON), &cisd) == nil

	htfSec := tfDurationSeconds(in.Signal.Htf)
	ltfSec := tfDurationSeconds(in.Signal.Ltf)
	htfAnchor := signalAnchorUnix(in.Signal, htfSec, sweepTimeUnix(&sweep))
	ltfAnchor := signalAnchorUnix(in.Signal, ltfSec, breakTimeUnix(&cisd))

	htf := sliceSnapshotCandles(in.HTFCandles, htfAnchor, 32)
	ltf := sliceSnapshotCandles(in.LTFCandles, ltfAnchor, 36)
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

	htfSub := "KONTEKS"
	if hasSweep && sweep.GetFvg() != nil {
		fvgType := strings.ToUpper(strings.TrimSpace(sweep.GetFvg().GetType()))
		if fvgType == "" {
			fvgType = "FVG"
		}
		htfSub = "SWEEP + " + fvgType
	} else if hasSweep && (sweep.GetDetected() || sweep.GetSweepInProgress()) {
		htfSub = "SWEEP LIKUIDITAS"
	}
	ltfSub := "EKSEKUSI"
	if hasCISD && cisd.GetDetected() && cisd.GetCisdLevel() > 0 {
		ltfSub = "CISD TRIGGER + ENTRY"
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
				rightPad: 4,
				isHTF:    true,
			},
			{
				rect:     image.Rect(mid+pad/2, bodyTop, imgW-pad, bodyBot),
				title:    "LTF " + ltfLabel,
				subtitle: ltfSub,
				candles:  ltf,
				rightPad: 7,
				isHTF:    false,
			},
		}
	case len(htf) >= 2:
		panes = []chartPaneSpec{{
			rect:     image.Rect(pad, bodyTop, imgW-pad, bodyBot),
			title:    "HTF " + htfLabel,
			subtitle: htfSub,
			candles:  htf,
			rightPad: 5,
			isHTF:    true,
		}}
	default:
		panes = []chartPaneSpec{{
			rect:     image.Rect(pad, bodyTop, imgW-pad, bodyBot),
			title:    "LTF " + ltfLabel,
			subtitle: ltfSub,
			candles:  ltf,
			rightPad: 7,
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
	drawText(img, x+9, 19, dir, colDarkText, 2)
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
		axisW    = 92
		axisH    = 22
		innerPad = 12
	)

	drawHLine(img, p.rect.Min.X, p.rect.Max.X-1, p.rect.Min.Y+topStrip, colBorder)
	badgeCol := colEntry
	if !p.isHTF {
		badgeCol = colCISD
	}
	bw := textWidth(p.title, 1) + 12
	fillRect(img, image.Rect(p.rect.Min.X+8, p.rect.Min.Y+6, p.rect.Min.X+8+bw, p.rect.Min.Y+22), badgeCol)
	drawText(img, p.rect.Min.X+14, p.rect.Min.Y+11, p.title, colDarkText, 1)
	drawText(img, p.rect.Min.X+16+bw, p.rect.Min.Y+11, p.subtitle, colTextMuted, 1)

	plot := image.Rect(
		p.rect.Min.X+innerPad,
		p.rect.Min.Y+topStrip+innerPad+8,
		p.rect.Max.X-axisW,
		p.rect.Max.Y-axisH-8,
	)
	drawVLine(img, plot.Max.X, p.rect.Min.Y+topStrip, p.rect.Max.Y-1, colBorder)
	drawHLine(img, p.rect.Min.X, p.rect.Max.X-1, p.rect.Max.Y-axisH, colBorder)

	// Kumpulkan level & marker sesuai TradingRadarChart.tsx.
	var levels []chartPriceLevel
	var markers []chartMarker
	minP, maxP := candleRange(p.candles)

	if p.isHTF {
		if hasSweep && (sweep.GetDetected() || sweep.GetSweepInProgress()) {
			bearish := isBearishDir(sweep.GetDirection(), sig.Direction)
			if lvl := sweepLevelPrice(sweep, bearish); lvl > 0 {
				minP, maxP = includePrice(minP, maxP, lvl)
				levels = append(levels, chartPriceLevel{
					price: lvl,
					line:  "SWEEP LIKUIDITAS",
					pill:  FormatPrice(lvl),
					col:   colSweep,
					style: "dashed",
					width: 2,
					showP: true,
				})
			}
			if st := sweepTimeUnix(sweep); st > 0 {
				if idx := snapCandleIndex(p.candles, st); idx >= 0 {
					markers = append(markers, chartMarker{
						idx:   idx,
						above: bearish,
						col:   colSweep,
						shape: "circle",
						text:  "SWEEP",
					})
				}
			}
			if sweep.GetStopLoss() > 0 {
				minP, maxP = includePrice(minP, maxP, sweep.GetStopLoss())
				levels = append(levels, chartPriceLevel{
					price: sweep.GetStopLoss(),
					line:  "SL SWEEP",
					pill:  FormatPrice(sweep.GetStopLoss()),
					col:   colBear,
					style: "dotted",
					width: 1,
					showP: true,
				})
			}
			if sweep.GetTargetDol() > 0 {
				minP, maxP = includePrice(minP, maxP, sweep.GetTargetDol())
				levels = append(levels, chartPriceLevel{
					price: sweep.GetTargetDol(),
					line:  "TARGET DOL",
					pill:  FormatPrice(sweep.GetTargetDol()),
					col:   colBull,
					style: "dotted",
					width: 1,
					showP: true,
				})
			}
		}
		if hasSweep && sweep.GetFvg() != nil && sweep.GetFvg().GetTop() > sweep.GetFvg().GetBottom() {
			minP, maxP = includePrice(minP, maxP, sweep.GetFvg().GetTop())
			minP, maxP = includePrice(minP, maxP, sweep.GetFvg().GetBottom())
		}
	} else {
		if hasCISD && cisd.GetDetected() && cisd.GetCisdLevel() > 0 {
			minP, maxP = includePrice(minP, maxP, cisd.GetCisdLevel())
			levels = append(levels, chartPriceLevel{
				price: cisd.GetCisdLevel(),
				line:  "CISD TRIGGER",
				pill:  FormatPrice(cisd.GetCisdLevel()),
				col:   colCISD,
				style: "dashed",
				width: 2,
				showP: true,
			})
			if bt := breakTimeUnix(cisd); bt > 0 {
				if idx := snapCandleIndex(p.candles, bt); idx >= 0 {
					markers = append(markers, chartMarker{
						idx:   idx,
						above: isBearishDir(cisd.GetDirection(), sig.Direction),
						col:   colCISD,
						shape: "circle",
						text:  "CISD",
					})
				}
			}
		}
		if sig.TakeProfit > 0 {
			minP, maxP = includePrice(minP, maxP, sig.TakeProfit)
			levels = append(levels, chartPriceLevel{
				price: sig.TakeProfit,
				line:  "TP",
				pill:  "TP " + FormatPrice(sig.TakeProfit),
				col:   colBull,
				style: "solid",
				width: 1,
				showP: true,
			})
		}
		if sig.EntryPrice > 0 {
			minP, maxP = includePrice(minP, maxP, sig.EntryPrice)
			levels = append(levels, chartPriceLevel{
				price: sig.EntryPrice,
				line:  "ENTRY",
				pill:  "E " + FormatPrice(sig.EntryPrice),
				col:   colEntry,
				style: "solid",
				width: 2,
				showP: true,
			})
		}
		if sig.StopLoss > 0 {
			minP, maxP = includePrice(minP, maxP, sig.StopLoss)
			levels = append(levels, chartPriceLevel{
				price: sig.StopLoss,
				line:  "SL",
				pill:  "SL " + FormatPrice(sig.StopLoss),
				col:   colBear,
				style: "solid",
				width: 1,
				showP: true,
			})
		}
		// Penanda panah Setup BUY / SELL pada lilin publikasi / break terakhir.
		entryIdx := len(p.candles) - 1
		if bt := breakTimeUnix(cisd); bt > 0 {
			if idx := snapCandleIndex(p.candles, bt); idx >= 0 {
				entryIdx = idx
			}
		} else if !sig.PublishedAt.IsZero() {
			if idx := snapCandleIndex(p.candles, sig.PublishedAt.Unix()); idx >= 0 {
				entryIdx = idx
			}
		}
		isBuy := !strings.EqualFold(sig.Direction, "SELL")
		arrowShape := "arrowUp"
		arrowCol := colBull
		if !isBuy {
			arrowShape = "arrowDown"
			arrowCol = colBear
		}
		markers = append(markers, chartMarker{
			idx:   entryIdx,
			above: !isBuy,
			col:   arrowCol,
			shape: arrowShape,
			text:  "SETUP " + strings.ToUpper(strings.TrimSpace(sig.Direction)),
		})
	}

	span := maxP - minP
	if span <= 0 {
		span = math.Max(math.Abs(maxP)*0.001, 0.0001)
	}
	minP -= span * 0.11
	maxP += span * 0.11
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
		drawText(img, plot.Max.X+6, y-3, FormatPrice(price), colTextMuted, 1)
	}

	// Koordinat X per candle (sisakan ruang kanan agar tidak mepet sumbu harga).
	n := len(p.candles)
	totalSlots := n + p.rightPad
	slotW := float64(plot.Dx()-10) / float64(totalSlots)
	candleX := func(idx int) int {
		return plot.Min.X + 5 + int(math.Round((float64(idx)+0.5)*slotW))
	}

	// Overlay zona latar: FVG (BISI/SIBI) di HTF, atau proyeksi R:R di sisi kanan candle entry LTF.
	if p.isHTF && hasSweep && sweep.GetFvg() != nil && sweep.GetFvg().GetTop() > sweep.GetFvg().GetBottom() {
		fvg := sweep.GetFvg()
		startX := plot.Min.X
		if fvg.GetCandle3Time() != nil {
			ct := fvg.GetCandle3Time().AsTime().Unix()
			if ct >= p.candles[0].Time {
				if idx := snapCandleIndex(p.candles, ct); idx >= 0 {
					startX = candleX(idx)
				}
			}
		}
		yTop := priceToY(fvg.GetTop())
		yBot := priceToY(fvg.GetBottom())
		if yBot <= yTop {
			yBot = yTop + 2
		}
		blendRect(img, image.Rect(startX, yTop, plot.Max.X-1, yBot), colEntry, 42)
		fvgBorder := color.RGBA{96, 165, 250, 200}
		drawHLine(img, startX, plot.Max.X-1, yTop, fvgBorder)
		drawHLine(img, startX, plot.Max.X-1, yBot, fvgBorder)
		drawVLine(img, startX, yTop, yBot, fvgBorder)

		fvgName := strings.ToUpper(strings.TrimSpace(fvg.GetType()))
		if fvgName == "" {
			fvgName = "FVG"
		}
		fvgLabel := fmt.Sprintf("%s %s - %s", fvgName, FormatPrice(fvg.GetBottom()), FormatPrice(fvg.GetTop()))
		labelX := startX + 4
		if maxLX := plot.Max.X - textWidth(fvgLabel, 1) - 4; labelX > maxLX {
			labelX = maxInt(plot.Min.X+4, maxLX)
		}
		labelY := yTop - 9
		if labelY < plot.Min.Y+2 {
			labelY = yTop + 3
		}
		drawText(img, labelX, labelY, fvgLabel, colEntry, 1)
	}

	if !p.isHTF && sig.EntryPrice > 0 && sig.StopLoss > 0 && sig.TakeProfit > 0 {
		entryIdx := len(p.candles) - 1
		if bt := breakTimeUnix(cisd); bt > 0 {
			if idx := snapCandleIndex(p.candles, bt); idx >= 0 {
				entryIdx = idx
			}
		}
		startX := candleX(entryIdx)
		yEntry := priceToY(sig.EntryPrice)
		yTP := priceToY(sig.TakeProfit)
		ySL := priceToY(sig.StopLoss)
		blendRect(img, image.Rect(startX, minInt(yEntry, yTP), plot.Max.X-1, maxInt(yEntry, yTP)), colBull, 28)
		blendRect(img, image.Rect(startX, minInt(yEntry, ySL), plot.Max.X-1, maxInt(yEntry, ySL)), colBear, 28)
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

	// Garis level penting + label judul di sisi kiri garis + pill harga di sumbu kanan.
	type placedPill struct {
		y     int
		label string
		col   color.RGBA
	}
	var pills []placedPill
	for _, lv := range levels {
		y := priceToY(lv.price)
		for dy := 0; dy < maxInt(lv.width, 1); dy++ {
			switch lv.style {
			case "dashed":
				drawDashedHLine(img, plot.Min.X, plot.Max.X-1, y+dy, lv.col, 6, 4)
			case "dotted":
				drawDashedHLine(img, plot.Min.X, plot.Max.X-1, y+dy, lv.col, 2, 4)
			default:
				drawHLine(img, plot.Min.X, plot.Max.X-1, y+dy, lv.col)
			}
		}
		if lv.line != "" {
			ly := y - 9
			if ly < plot.Min.Y+2 {
				ly = y + 3
			}
			drawText(img, plot.Min.X+4, ly, lv.line, lv.col, 1)
		}
		if lv.showP {
			pills = append(pills, placedPill{y: y, label: lv.pill, col: lv.col})
		}
	}

	// Gambar marker candle (circle Sweep / CISD, arrow Setup BUY/SELL).
	usedOffsets := make(map[string]int)
	for _, m := range markers {
		if m.idx < 0 || m.idx >= len(p.candles) {
			continue
		}
		c := p.candles[m.idx]
		cx := candleX(m.idx)
		sideKey := fmt.Sprintf("%d:%v", m.idx, m.above)
		stack := usedOffsets[sideKey]
		usedOffsets[sideKey] = stack + 1

		var my int
		if m.above {
			my = priceToY(c.High) - 10 - stack*18
			if my < plot.Min.Y+10 {
				my = plot.Min.Y + 10
			}
		} else {
			my = priceToY(c.Low) + 10 + stack*18
			if my > plot.Max.Y-12 {
				my = plot.Max.Y - 12
			}
		}

		switch m.shape {
		case "arrowUp":
			drawArrowUp(img, cx, my, m.col)
		case "arrowDown":
			drawArrowDown(img, cx, my, m.col)
		default:
			drawCircle(img, cx, my, 4, m.col)
		}

		if m.text != "" {
			tw := textWidth(m.text, 1)
			tx := cx - tw/2
			if tx < plot.Min.X+2 {
				tx = plot.Min.X + 2
			}
			if tx+tw > plot.Max.X-2 {
				tx = plot.Max.X - 2 - tw
			}
			ty := my + 7
			if m.above {
				ty = my - 13
			}
			if ty < plot.Min.Y+1 {
				ty = plot.Min.Y + 1
			}
			if ty > plot.Max.Y-8 {
				ty = plot.Max.Y - 8
			}
			drawText(img, tx, ty, m.text, m.col, 1)
		}
	}

	// Anti-overlap pill harga di sumbu kanan.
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
		drawText(img, plot.Max.X+5, pills[i].y-3, pills[i].label, colDarkText, 1)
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
		drawText(img, tx, p.rect.Max.Y-axisH+7, lbl, colTextMuted, 1)
	}
}

func isBearishDir(primary, fallback string) bool {
	for _, raw := range []string{primary, fallback} {
		s := strings.ToUpper(strings.TrimSpace(raw))
		if s == "BEARISH" || s == "SELL" {
			return true
		}
		if s == "BULLISH" || s == "BUY" {
			return false
		}
	}
	return false
}

func sweepLevelPrice(sweep *enginev1.HTFSweepInfo, bearish bool) float64 {
	if sweep == nil || sweep.GetSweptCandle() == nil {
		return 0
	}
	if bearish {
		return sweep.GetSweptCandle().GetHigh()
	}
	return sweep.GetSweptCandle().GetLow()
}

func sweepTimeUnix(sweep *enginev1.HTFSweepInfo) int64 {
	if sweep == nil {
		return 0
	}
	if sweep.GetSweepTime() != nil {
		return sweep.GetSweepTime().AsTime().Unix()
	}
	if sweep.GetSweepCandle() != nil && sweep.GetSweepCandle().GetTimestamp() != nil {
		return sweep.GetSweepCandle().GetTimestamp().AsTime().Unix()
	}
	return 0
}

func breakTimeUnix(cisd *enginev1.CISDInfo) int64 {
	if cisd == nil {
		return 0
	}
	if cisd.GetBreakCandle() != nil && cisd.GetBreakCandle().GetTimestamp() != nil {
		return cisd.GetBreakCandle().GetTimestamp().AsTime().Unix()
	}
	if cisd.GetBreakTime() != nil {
		return cisd.GetBreakTime().AsTime().Unix()
	}
	return 0
}

func tfDurationSeconds(tf string) int64 {
	switch strings.ToUpper(strings.TrimSpace(tf)) {
	case "M1", "1M":
		return 60
	case "M5", "5M":
		return 5 * 60
	case "M15", "15M":
		return 15 * 60
	case "M30", "30M":
		return 30 * 60
	case "H1", "1H":
		return 60 * 60
	case "H4", "4H":
		return 4 * 60 * 60
	case "D1", "1D", "D":
		return 24 * 60 * 60
	default:
		return 0
	}
}

// signalAnchorUnix menentukan waktu bar terakhir yang tampil pada snapshot
// sinyal agar candle sesudah sinyal terbit tidak merusak konteks setup asli.
func signalAnchorUnix(sig *model.Signal, tfSec, eventUnix int64) int64 {
	var cutoff int64
	if sig != nil && !sig.PublishedAt.IsZero() {
		pub := sig.PublishedAt.Unix()
		if tfSec > 0 {
			// Tampilkan bar yang sudah tutup saat sinyal terbit (mis. C2 H1 / break M5).
			cutoff = pub - tfSec
		} else {
			cutoff = pub
		}
	}
	if eventUnix > cutoff {
		cutoff = eventUnix
	}
	return cutoff
}

func sliceSnapshotCandles(candles []market.Candle, anchorUnix int64, max int) []market.Candle {
	if len(candles) == 0 {
		return nil
	}
	sorted := append([]market.Candle(nil), candles...)
	sort.Slice(sorted, func(i, j int) bool { return sorted[i].Time < sorted[j].Time })

	if anchorUnix > 0 {
		filtered := make([]market.Candle, 0, len(sorted))
		for _, c := range sorted {
			if c.Time <= anchorUnix {
				filtered = append(filtered, c)
			}
		}
		if len(filtered) >= 2 {
			sorted = filtered
		}
	}
	if len(sorted) <= max {
		return sorted
	}
	return sorted[len(sorted)-max:]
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

// snapCandleIndex mencocokkan timestamp ke indeks candle terdekat yang memuatnya.
func snapCandleIndex(candles []market.Candle, unixSec int64) int {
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
	if len(candles) >= 2 {
		step := candles[len(candles)-1].Time - candles[len(candles)-2].Time
		if step > 0 && bestDiff > step*2 {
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

func drawCircle(img *image.RGBA, cx, cy, r int, c color.RGBA) {
	b := img.Bounds()
	for dy := -r; dy <= r; dy++ {
		for dx := -r; dx <= r; dx++ {
			if dx*dx+dy*dy <= r*r {
				px, py := cx+dx, cy+dy
				if px >= b.Min.X && px < b.Max.X && py >= b.Min.Y && py < b.Max.Y {
					img.SetRGBA(px, py, c)
				}
			}
		}
	}
}

func drawArrowUp(img *image.RGBA, cx, cy int, c color.RGBA) {
	for dy := 0; dy <= 5; dy++ {
		drawHLine(img, cx-dy, cx+dy, cy-3+dy, c)
	}
}

func drawArrowDown(img *image.RGBA, cx, cy int, c color.RGBA) {
	for dy := 0; dy <= 5; dy++ {
		drawHLine(img, cx-dy, cx+dy, cy+3-dy, c)
	}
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
