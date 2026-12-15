package snapshot

import (
	"context"
	"testing"
	"time"

	"ila/backend/internal/market"
	"ila/backend/internal/model"
)

type fakeSnapshotStore struct {
	rec     *model.SignalCandleSnapshot
	upserts int
}

func (f *fakeSnapshotStore) FindBySignalOrCanonical(_ context.Context, _, _ string) (*model.SignalCandleSnapshot, error) {
	return f.rec, nil
}

func (f *fakeSnapshotStore) Upsert(_ context.Context, snap *model.SignalCandleSnapshot) error {
	cp := *snap
	f.rec = &cp
	f.upserts++
	return nil
}

func makeCandles(start int64, step int64, count int) []market.Candle {
	out := make([]market.Candle, count)
	for i := range count {
		out[i] = market.Candle{
			Time:  start + int64(i)*step,
			Open:  3679,
			High:  3680,
			Low:   3657,
			Close: 3658,
		}
	}
	return out
}

func TestEnsurePositionSnapshotExtendsShortSignalArchiveToPositionClose(t *testing.T) {
	openAt := time.Date(2026, 12, 15, 7, 30, 0, 0, time.UTC)
	earlySignalClose := openAt.Add(20 * time.Minute) // Arsip sinyal berhenti lebih cepat (mis. 2R)
	actualPositionClose := openAt.Add(75 * time.Minute)

	earlyHTF := makeCandles(openAt.Add(-2*time.Hour).Unix(), 900, 10) // berakhir sekitar 07:45
	earlyLTF := makeCandles(openAt.Add(-30*time.Minute).Unix(), 60, 50)
	earlyBlob, err := EncodeGzip(earlyHTF, earlyLTF)
	if err != nil {
		t.Fatalf("encode awal: %v", err)
	}

	store := &fakeSnapshotStore{
		rec: &model.SignalCandleSnapshot{
			SetupCanonicalID: "canon-1",
			SignalID:         "sig-1",
			Symbol:           "XAUUSD",
			FeedSource:       "FOREXCOM",
			HTF:              "M15",
			LTF:              "M1",
			EntryAt:          &openAt,
			ClosedAt:         &earlySignalClose,
			HTFCount:         len(earlyHTF),
			LTFCount:         len(earlyLTF),
			PayloadGzip:      earlyBlob,
		},
	}

	fullHTF := makeCandles(openAt.Add(-2*time.Hour).Unix(), 900, 20)
	fullLTF := makeCandles(openAt.Add(-30*time.Minute).Unix(), 60, 130)
	fetchCalls := 0
	fetcher := func(_ context.Context, _, _, tf string, _ int) ([]market.Candle, error) {
		fetchCalls++
		if tf == "M15" {
			return fullHTF, nil
		}
		return fullLTF, nil
	}

	err = EnsurePositionSnapshot(context.Background(), store, fetcher, PositionInput{
		SignalID:         "sig-1",
		SetupCanonicalID: "canon-1",
		Symbol:           "XAUUSD",
		FeedSource:       "FOREXCOM",
		HTF:              "M15",
		LTF:              "M1",
		OutcomeStatus:    model.PositionStatusClosedTP,
		OpenedAt:         openAt,
		ClosedAt:         actualPositionClose,
	})
	if err != nil {
		t.Fatalf("EnsurePositionSnapshot gagal: %v", err)
	}
	if store.upserts != 1 {
		t.Fatalf("ingin 1 upsert perluasan, dapat %d", store.upserts)
	}

	htfOut, ltfOut, err := DecodeGzip(store.rec.PayloadGzip)
	if err != nil {
		t.Fatalf("decode hasil: %v", err)
	}
	if !coversEnd(htfOut, actualPositionClose.Unix(), 900) {
		t.Fatalf("HTF snapshot belum mencakup closed_at posisi")
	}
	if !coversEnd(ltfOut, actualPositionClose.Unix(), 60) {
		t.Fatalf("LTF snapshot belum mencakup closed_at posisi")
	}

	// Pemanggilan ulang saat sudah lengkap tidak boleh memicu fetch atau upsert lagi.
	prevCalls := fetchCalls
	if err := EnsurePositionSnapshot(context.Background(), store, fetcher, PositionInput{
		SignalID:         "sig-1",
		SetupCanonicalID: "canon-1",
		Symbol:           "XAUUSD",
		FeedSource:       "FOREXCOM",
		HTF:              "M15",
		LTF:              "M1",
		OutcomeStatus:    model.PositionStatusClosedTP,
		OpenedAt:         openAt,
		ClosedAt:         actualPositionClose,
	}); err != nil {
		t.Fatalf("pemanggilan idempoten gagal: %v", err)
	}
	if fetchCalls != prevCalls || store.upserts != 1 {
		t.Fatalf("snapshot yang sudah mencakup closed_at tidak boleh di-fetch/upsert ulang")
	}
}
