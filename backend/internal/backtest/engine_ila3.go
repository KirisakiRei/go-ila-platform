package backtest

import (
	"fmt"

	"ila-strategy/ila3"
	"ila-strategy/indicators"
)

// Batas jendela sliding evaluasi ILA 3.0, disamakan dengan engine3 live
// (HTF=100, LTF=300) agar keputusan backtest dan live konsisten sekaligus
// menjaga memori dan CPU tetap ringan di VPS 900 MB.
const (
	ila3WindowHTF = 100
	ila3WindowLTF = 300
)

func (e *Engine) runILA3(params Params, htfCandles, ltfCandles []indicators.Candle) (*Result, []CandleWindow, error) {
	eval := ila3.NewEvaluator()

	penjaga := aturanHarian{
		maksTrade:    params.MaxTradesPerDay,
		maksLoss:     params.MaxLossesPerDay,
		stopAfterWin: params.StopAfterWin,
	}

	hasil := &Result{}
	gambar := make([]CandleWindow, 0, 32)

	var posisiAktif *Entry
	perPosisiSelesai := -1
	sinyalTerpakai := make(map[string]bool)

	modal := params.Equity
	if modal <= 0 {
		modal = 10_000
	}

	durHTF := durasiTimeframeBacktest(params.HTF)
	durLTF := durasiTimeframeBacktest(params.LTF)
	htfBuf := make([]indicators.Candle, 0, len(htfCandles))

	for iLTF := range ltfCandles {
		candleLTF := ltfCandles[iLTF]
		if !candleLTF.IsClosed {
			continue
		}

		// 1. Evaluasi exit posisi aktif lebih dulu pada candle ini.
		if posisiAktif != nil && iLTF > perPosisiSelesai+1 {
			if selesai, exitPrice, outcome, ambiguous := nilaiExit(posisiAktif, candleLTF); selesai {
				tutupPosisi(posisiAktif, candleLTF.Timestamp, exitPrice, outcome, ambiguous, params, &modal)
				hasil.Entries = append(hasil.Entries, *posisiAktif)
				gambar = append(gambar, jendelaChart(posisiAktif, htfCandles, ltfCandles))
				penjaga.catat(posisiAktif.Outcome, candleLTF.Timestamp)
				perPosisiSelesai = iLTF
				posisiAktif = nil
			}
		}

		// 2. Cari entry baru hanya dalam rentang yang diminta.
		if candleLTF.Timestamp.Before(params.From) || candleLTF.Timestamp.After(params.To) {
			continue
		}
		if posisiAktif != nil {
			continue
		}
		if iLTF <= perPosisiSelesai {
			continue
		}
		if !penjaga.bolehBuka(candleLTF.Timestamp) {
			continue
		}

		// 3. Potong data sampai penutupan candle LTF ini (anti look-ahead).
		ltfSampai := ltfCandles[:iLTF+1]
		htfSampai := susunHTFSampai(htfCandles, ltfSampai, candleLTF.Timestamp, durHTF, durLTF, &htfBuf)
		if len(htfSampai) < MinimalCandleHTF || len(ltfSampai) < MinimalCandleLTF {
			continue
		}

		htfWin := htfSampai
		if len(htfWin) > ila3WindowHTF {
			htfWin = htfWin[len(htfWin)-ila3WindowHTF:]
		}
		ltfWin := ltfSampai
		if len(ltfWin) > ila3WindowLTF {
			ltfWin = ltfWin[len(ltfWin)-ila3WindowLTF:]
		}

		setup := eval.EvaluateILA3(htfWin, ltfWin, params.HTF, params.LTF, params.Symbol)
		if setup == nil || setup.Status != ila3.StatusReady {
			continue
		}
		if !setup.PassedMinRR {
			hasil.SignalsRejected++
			continue
		}
		if setup.CISD == nil || !setup.CISD.Detected {
			continue
		}
		// Freshness guard: hanya terima CISD yang benar-benar baru close pada
		// bar LTF yang sedang dievaluasi (selaras dengan engine3 live).
		if setup.CISD.ConfirmIndex != setup.LastClosedLTFIndex {
			continue
		}
		arah := arahDariBias(setup.Bias)
		if arah == "" {
			continue
		}
		if setup.EntryPrice <= 0 || setup.StopLoss <= 0 || setup.TakeProfit <= 0 {
			continue
		}

		sidikJari := sidikJariSetup(setup.Bias, setup.EntryPrice, setup.StopLoss, setup.TakeProfit)
		if sinyalTerpakai[sidikJari] {
			continue
		}
		sinyalTerpakai[sidikJari] = true

		summary := setup.Summary
		if setup.SSMT != nil && setup.SSMT.Label != "" {
			summary = fmt.Sprintf("%s · %s", setup.SSMT.Label, setup.Summary)
		}

		entry := Entry{
			Seq:        len(hasil.Entries) + 1,
			Direction:  arah,
			SinyalTime: candleLTF.Timestamp,
			EntryTime:  candleLTF.Timestamp,
			EntryPrice: setup.EntryPrice,
			StopLoss:   setup.StopLoss,
			TakeProfit: setup.TakeProfit,
			PlannedRR:  setup.RiskReward,
			Summary:    summary,
			NextAction: setup.NextAction,
			Levels:     levelDariSetupILA3(setup),
		}
		posisiAktif = &entry
	}

	if posisiAktif != nil {
		hargaAkhir := ltfCandles[len(ltfCandles)-1].Close
		tutupPosisi(posisiAktif, ltfCandles[len(ltfCandles)-1].Timestamp, hargaAkhir,
			OutcomeExpired, false, params, &modal)
		hasil.Entries = append(hasil.Entries, *posisiAktif)
		gambar = append(gambar, jendelaChart(posisiAktif, htfCandles, ltfCandles))
	}

	hitungStatistik(hasil, params.Equity)
	return hasil, gambar, nil
}

func levelDariSetupILA3(setup *ila3.ILA3Setup) LevelSpec {
	var spec LevelSpec
	if setup == nil {
		return spec
	}
	if ctx := setup.HTFContext; ctx != nil && ctx.Detected {
		if ctx.FVG != nil {
			tFrom := ctx.FVG.Candle3Time.Unix()
			tTo := tFrom
			if !ctx.EnterTime.IsZero() && ctx.EnterTime.Unix() > tTo {
				tTo = ctx.EnterTime.Unix()
			}
			spec.FVG = &FVGSpec{
				Top:      ctx.FVG.Top,
				Bottom:   ctx.FVG.Bottom,
				TimeFrom: tFrom,
				TimeTo:   tTo,
				Label:    string(ctx.FVG.Type),
			}
			spec.Sweep = &SweepSpec{
				Time:  tTo,
				Price: ctx.FVG.Top,
				Label: ctx.Name,
			}
		} else if ctx.Swing != nil {
			tSweep := ctx.Swing.MidTime.Unix()
			if !ctx.EnterTime.IsZero() {
				tSweep = ctx.EnterTime.Unix()
			}
			spec.Sweep = &SweepSpec{
				Time:  tSweep,
				Price: ctx.Swing.Level,
				Label: ctx.Name,
			}
		}
	}
	if cisd := setup.CISD; cisd != nil && cisd.Detected {
		spec.CISD = &CISDSpec{
			Time:  cisd.ConfirmCandle.Timestamp.Unix(),
			Price: cisd.Level,
			Label: fmt.Sprintf("CISD %s", cisd.Model),
		}
	}
	return spec
}
