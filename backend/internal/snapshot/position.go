package snapshot

import (
	"context"
	"strconv"
	"strings"
	"time"

	"ila/backend/internal/market"
	"ila/backend/internal/model"
)

// Store adalah kontrak minimal penyimpanan snapshot candle agar dapat dipakai
// bersama oleh Runner maupun ConnectorService tanpa ketergantungan siklik.
type Store interface {
	FindBySignalOrCanonical(ctx context.Context, signalID, canonicalID string) (*model.SignalCandleSnapshot, error)
	Upsert(ctx context.Context, snap *model.SignalCandleSnapshot) error
}

// CandleFetcher membaca deretan candle dari feed pasar.
type CandleFetcher func(ctx context.Context, symbol, feed, timeframe string, limit int) ([]market.Candle, error)

// PositionInput membawa metadata posisi tertutup yang snapshot candle-nya
// perlu dipastikan mencakup seluruh rentang dari entry sampai penutupan.
type PositionInput struct {
	SignalID         string
	SetupCanonicalID string
	Symbol           string
	FeedSource       string
	HTF              string
	LTF              string
	OutcomeStatus    string
	OpenedAt         time.Time
	ClosedAt         time.Time
}

// EnsurePositionSnapshot memastikan arsip candle HTF+LTF untuk setup yang
// dieksekusi mencakup seluruh rentang dari entry hingga posisi benar-benar
// ditutup (TP/SL/manual), termasuk memperluas arsip lama bila posisi berakhir
// lebih lama dari evaluasi sinyal standar.
func EnsurePositionSnapshot(ctx context.Context, store Store, fetch CandleFetcher, in PositionInput) error {
	if store == nil || fetch == nil {
		return nil
	}
	symbol := strings.TrimSpace(in.Symbol)
	signalID := strings.TrimSpace(in.SignalID)
	canonical := strings.TrimSpace(in.SetupCanonicalID)
	if canonical == "" {
		canonical = signalID
	}
	if symbol == "" || canonical == "" || in.ClosedAt.IsZero() {
		return nil
	}

	htf := strings.ToUpper(strings.TrimSpace(in.HTF))
	ltf := strings.ToUpper(strings.TrimSpace(in.LTF))
	if htf == "" && ltf == "" {
		return nil
	}
	htfSec := CandleSeconds(htf)
	ltfSec := CandleSeconds(ltf)

	existing, _ := store.FindBySignalOrCanonical(ctx, signalID, canonical)
	var existingHTF, existingLTF []market.Candle
	if existing != nil && len(existing.PayloadGzip) > 0 {
		existingHTF, existingLTF, _ = DecodeGzip(existing.PayloadGzip)
	}

	startTime := in.OpenedAt.UTC()
	if startTime.IsZero() {
		startTime = in.ClosedAt.UTC()
	}
	if existing != nil && existing.EntryAt != nil && !existing.EntryAt.IsZero() && existing.EntryAt.Before(startTime) {
		startTime = existing.EntryAt.UTC()
	}
	endTime := in.ClosedAt.UTC()
	if existing != nil && existing.ClosedAt != nil && !existing.ClosedAt.IsZero() && existing.ClosedAt.After(endTime) {
		endTime = existing.ClosedAt.UTC()
	}

	needHTF := htf != "" && htfSec > 0 && !coversEnd(existingHTF, endTime.Unix(), htfSec)
	needLTF := ltf != "" && ltfSec > 0 && !coversEnd(existingLTF, endTime.Unix(), ltfSec)
	if existing != nil && !needHTF && !needLTF {
		return nil
	}

	finalHTF := existingHTF
	if needHTF {
		fCtx, cancel := context.WithTimeout(ctx, 10*time.Second)
		raw, err := fetch(fCtx, symbol, in.FeedSource, htf, 180)
		cancel()
		if err == nil && len(raw) > 0 {
			sliced := SliceWindow(raw, startTime.Unix(), endTime.Unix(), htfSec, 35, 8, 120)
			if len(sliced) > 0 && (len(existingHTF) == 0 || lastBarEnd(sliced, htfSec) >= lastBarEnd(existingHTF, htfSec)) {
				finalHTF = sliced
			}
		}
	}

	finalLTF := existingLTF
	if needLTF {
		fCtx, cancel := context.WithTimeout(ctx, 10*time.Second)
		raw, err := fetch(fCtx, symbol, in.FeedSource, ltf, 500)
		cancel()
		if err == nil && len(raw) > 0 {
			sliced := SliceWindow(raw, startTime.Unix(), endTime.Unix(), ltfSec, 50, 12, 260)
			if len(sliced) > 0 && (len(existingLTF) == 0 || lastBarEnd(sliced, ltfSec) >= lastBarEnd(existingLTF, ltfSec)) {
				finalLTF = sliced
			}
		}
	}

	if len(finalHTF) == 0 && len(finalLTF) == 0 {
		return nil
	}

	// Jangan timpa arsip lama bila fetch gagal memberi kemajuan apa pun.
	if existing != nil &&
		lastBarEnd(finalHTF, htfSec) <= lastBarEnd(existingHTF, htfSec) &&
		lastBarEnd(finalLTF, ltfSec) <= lastBarEnd(existingLTF, ltfSec) {
		return nil
	}

	blob, err := EncodeGzip(finalHTF, finalLTF)
	if err != nil {
		return err
	}
	feedSource := strings.TrimSpace(in.FeedSource)
	if feedSource == "" && existing != nil {
		feedSource = existing.FeedSource
	}
	outcome := strings.TrimSpace(in.OutcomeStatus)
	if outcome == "" && existing != nil {
		outcome = existing.OutcomeStatus
	}
	if signalID == "" && existing != nil {
		signalID = existing.SignalID
	}

	entryCopy := startTime
	closedCopy := endTime
	rec := &model.SignalCandleSnapshot{
		SetupCanonicalID: canonical,
		SignalID:         signalID,
		Symbol:           symbol,
		FeedSource:       feedSource,
		HTF:              htf,
		LTF:              ltf,
		OutcomeStatus:    outcome,
		EntryAt:          &entryCopy,
		ClosedAt:         &closedCopy,
		HTFCount:         len(finalHTF),
		LTFCount:         len(finalLTF),
		PayloadGzip:      blob,
	}
	return store.Upsert(ctx, rec)
}

func coversEnd(candles []market.Candle, endUnix, tfSec int64) bool {
	if len(candles) == 0 || tfSec <= 0 {
		return false
	}
	return lastBarEnd(candles, tfSec) >= endUnix
}

func lastBarEnd(candles []market.Candle, tfSec int64) int64 {
	if len(candles) == 0 {
		return 0
	}
	last := candles[len(candles)-1].Time
	if tfSec <= 0 {
		return last
	}
	return last + tfSec
}

// CandleSeconds mengonversi label timeframe (M1, M15, H1, H4, D1, W1) ke detik.
func CandleSeconds(tf string) int64 {
	tf = strings.ToUpper(strings.TrimSpace(tf))
	if tf == "D" || tf == "W" {
		tf += "1"
	}
	if len(tf) < 2 {
		return 0
	}
	unit, digits := tf[0], tf[1:]
	if unit >= '0' && unit <= '9' {
		unit, digits = tf[len(tf)-1], tf[:len(tf)-1]
	}
	for _, digit := range digits {
		if digit < '0' || digit > '9' {
			return 0
		}
	}
	n, err := strconv.ParseInt(digits, 10, 64)
	if err != nil || n <= 0 || n > 10080 {
		return 0
	}
	switch unit {
	case 'M':
		return n * 60
	case 'H':
		return n * 3600
	case 'D':
		return n * 86400
	case 'W':
		return n * 604800
	}
	return 0
}
