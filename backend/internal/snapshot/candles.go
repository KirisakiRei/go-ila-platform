package snapshot

import (
	"bytes"
	"compress/gzip"
	"encoding/json"
	"fmt"
	"io"
	"sort"

	"ila/backend/internal/market"
)

const currentVersion = 1

// wirePayload memakai tuple 5 angka [time, open, high, low, close] agar
// ukuran sebelum dan sesudah kompresi gzip tetap sangat kecil (~1-2 KB per setup).
type wirePayload struct {
	V int          `json:"v"`
	H [][5]float64 `json:"h,omitempty"`
	L [][5]float64 `json:"l,omitempty"`
}

// SliceWindow memotong deretan candle ke jendela [startUnix - preBars*tfSec, endUnix + postBars*tfSec]
// dengan batas atas maxBars agar snapshot tetap ringan dan selalu mencakup konteks
// sebelum entry sampai penutupan setup (TP/SL/Expired).
func SliceWindow(candles []market.Candle, startUnix, endUnix, tfSeconds int64, preBars, postBars, maxBars int) []market.Candle {
	if len(candles) == 0 || tfSeconds <= 0 {
		return nil
	}
	sorted := append([]market.Candle(nil), candles...)
	sort.Slice(sorted, func(i, j int) bool { return sorted[i].Time < sorted[j].Time })

	// Dedup berdasarkan timestamp (pertahankan candle terbaru).
	dedup := sorted[:0]
	for _, c := range sorted {
		if c.Time <= 0 {
			continue
		}
		if len(dedup) > 0 && dedup[len(dedup)-1].Time == c.Time {
			dedup[len(dedup)-1] = c
			continue
		}
		dedup = append(dedup, c)
	}
	if len(dedup) == 0 {
		return nil
	}

	if endUnix < startUnix {
		endUnix = startUnix
	}
	fromUnix := startUnix - int64(preBars)*tfSeconds
	toUnix := endUnix + int64(postBars)*tfSeconds

	sliced := make([]market.Candle, 0, min(len(dedup), maxBars))
	for _, c := range dedup {
		if c.Time < fromUnix {
			continue
		}
		if c.Time > toUnix {
			break
		}
		sliced = append(sliced, c)
	}
	if len(sliced) == 0 {
		return nil
	}
	if maxBars > 0 && len(sliced) > maxBars {
		// Pertahankan konteks awal (sekitar entry) dan ekor (sekitar TP/SL) jika
		// trade berlangsung sangat lama melampaui maxBars.
		headKeep := min(preBars+10, maxBars/3)
		tailKeep := maxBars - headKeep
		if headKeep > 0 && tailKeep > 0 && headKeep+tailKeep < len(sliced) {
			out := make([]market.Candle, 0, maxBars)
			out = append(out, sliced[:headKeep]...)
			out = append(out, sliced[len(sliced)-tailKeep:]...)
			return out
		}
		return sliced[len(sliced)-maxBars:]
	}
	return sliced
}

// EncodeGzip menyandikan potongan candle HTF dan LTF menjadi blob gzip kompak.
func EncodeGzip(htf, ltf []market.Candle) ([]byte, error) {
	payload := wirePayload{
		V: currentVersion,
		H: packCandles(htf),
		L: packCandles(ltf),
	}
	raw, err := json.Marshal(payload)
	if err != nil {
		return nil, fmt.Errorf("marshal snapshot: %w", err)
	}
	var buf bytes.Buffer
	gz, err := gzip.NewWriterLevel(&buf, gzip.BestCompression)
	if err != nil {
		return nil, fmt.Errorf("init gzip writer: %w", err)
	}
	if _, err := gz.Write(raw); err != nil {
		_ = gz.Close()
		return nil, fmt.Errorf("write gzip: %w", err)
	}
	if err := gz.Close(); err != nil {
		return nil, fmt.Errorf("close gzip: %w", err)
	}
	return buf.Bytes(), nil
}

// DecodeGzip membuka kembali blob gzip menjadi deretan candle HTF dan LTF.
func DecodeGzip(blob []byte) ([]market.Candle, []market.Candle, error) {
	if len(blob) == 0 {
		return nil, nil, nil
	}
	gr, err := gzip.NewReader(bytes.NewReader(blob))
	if err != nil {
		return nil, nil, fmt.Errorf("open gzip: %w", err)
	}
	defer gr.Close()

	// Batas keamanan 2 MB untuk mencegah zip bomb.
	raw, err := io.ReadAll(io.LimitReader(gr, 2<<20))
	if err != nil {
		return nil, nil, fmt.Errorf("read gzip: %w", err)
	}
	var payload wirePayload
	if err := json.Unmarshal(raw, &payload); err != nil {
		return nil, nil, fmt.Errorf("unmarshal snapshot: %w", err)
	}
	return unpackCandles(payload.H), unpackCandles(payload.L), nil
}

func packCandles(cs []market.Candle) [][5]float64 {
	if len(cs) == 0 {
		return nil
	}
	out := make([][5]float64, len(cs))
	for i, c := range cs {
		out[i] = [5]float64{float64(c.Time), c.Open, c.High, c.Low, c.Close}
	}
	return out
}

func unpackCandles(rows [][5]float64) []market.Candle {
	if len(rows) == 0 {
		return nil
	}
	out := make([]market.Candle, len(rows))
	for i, r := range rows {
		out[i] = market.Candle{
			Time:  int64(r[0]),
			Open:  r[1],
			High:  r[2],
			Low:   r[3],
			Close: r[4],
		}
	}
	return out
}
