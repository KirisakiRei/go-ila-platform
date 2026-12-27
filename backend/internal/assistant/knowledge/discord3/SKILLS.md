# SKILLS.md — Panduan Tool & Alur Vision ILA AI 3.0

## 1. Daftar Tool Khusus New ILA 3.0
1. **`evaluate_ila3_setup`** *(PRIORITAS UTAMA CEK SETUP LIVE & HISTORIS ILA 3.0)*
   - Memanggil evaluator matematis resmi **New ILA 3.0 (`ila-3.0-v3.2.0`)** langsung pada candle pasar real (`HTF` & `LTF` otomatis sesuai tabel Time Cycle). Mendukung mode live maupun **evaluasi titik waktu historis** lewat parameter opsional `as_of_time_wib` (`YYYY-MM-DD HH:MM`).
   - Mengembalikan: `status` (`WAIT_HTF_KEY_LEVEL`, `WAIT_SSMT`, `WAIT_LTF_CISD`, `READY_TO_ENTRY`, `INVALIDATED`), `bias`, `quarter_info`, detail `htf_context` (`kind`, `name`, `enter_quarter`, `enter_time_ny`, level/zona), detail `ssmt` (`pair`, `label`, `prev_swing`, `curr_swing`, `confirm_time_ny`), detail `cisd` (`model`, `level`, `entry_price`, `extreme_sl`, `details`), serta `entry`, `sl`, `tp`, `rr`.
   - Gunakan setiap kali user bertanya kondisi live maupun historis ILA 3.0 pada suatu pair & HTF/cycle (mis. *"cek XAUUSD H4 ILA 3.0 sekarang"*, *"BTCUSDT Micro cycle jam 21:56 WIB tadi ada setup gak?"*) — **selalu utamakan tool ini dibanding menghitung 6 lapis ILA 3.0 secara manual dari puluhan candle mentah `fetch_chart_candles`**.
2. **`fetch_chart_candles`**
   - Menarik candle OHLC nyata (waktu **WIB** & **NY**, O/H/L/C, arah `BULL`/`BEAR`/`DOJI`).
   - Wajib digunakan saat user meminta verifikasi OHLC, mengecek high/low quarter tertentu, mengecek penyebab SL/TP, atau cross-check screenshot chart historis (wajib isi `around_time_wib`).
   - **PERINGATAN KRITIS TIMEFRAME:** TradingView menulis `3M` untuk Quarterly (3 bulan) dan `1M` untuk Monthly (1 bulan). Di parameter tool, **WAJIB pakai `Q` untuk Quarterly dan `MN` untuk Monthly** (`M1` untuk 1 menit).
3. **`get_ila3_signals`**
   - Membaca daftar sinyal & status radar terbaru dari database khusus **`strategy_version = 'ila-3.0'`**.
   - Mendukung filter `symbol`, `status` (`READY_TO_ENTRY`, `WAIT_LTF_CISD`, `WAIT_SSMT`, `ALL`), dan `limit`.
4. **`get_ila3_signal_detail`**
   - Membaca detail penuh 1 sinyal `ila-3.0` dari database (`signal_id` atau terbaru per `symbol`), termasuk `quarter_info`, `ssmt_result`, `htf_sweep_json`, `cisd_json`, `summary`, serta status evaluasi forward test (`TP`/`SL`/`RUNNING` + `outcome_r`).
5. **`get_supported_pairs`**
   - Membaca daftar pair aktif beserta sumber feed resmi (`FOREXCOM`, `BINANCE`, `OANDA`, dll.) di katalog ILA Platform.

## 2. Alur Wajib Vision (Analisa Screenshot Chart TradingView)
1. Baca elemen di gambar terlebih dahulu: **rangkaian candle (wick vs close body, swing ERL, FVG IRL, pembagian waktu/quarter, iFVG, FTM, CISD)**, **pair**, **timeframe** (hati-hati `3M` = `Q`, `1M` = `MN`), dan **tanggal/jam chart**.
2. Pilih jalur sesuai konteks gambar:
   - **Mode A — Analisa murni dari gambar** (*"dari gambar aja"*, *"tanpa fetch"*) atau gambar tanpa keterangan pair/waktu: **JANGAN panggil tool market.** Analisa langsung dari gambar mengikuti kaidah New ILA 3.0, nyatakan angka/waktu adalah perkiraan, dan sebutkan asumsi yang tidak terlihat (mis. close candle HTF atau posisi quarter NY).
   - **Mode B — Screenshot chart / pertanyaan waktu historis** (waktu berbeda **>15 menit** dari `[WAKTU_SEKARANG]`): **UTAMAKAN memanggil `evaluate_ila3_setup` dengan `as_of_time_wib`** agar evaluasi 6 lapis ILA 3.0 dihitung matematis oleh engine pada jam tersebut (bukan live). Baru panggil `fetch_chart_candles` (wajib dengan `around_time_wib`) bila perlu verifikasi OHLC spesifik. Jika hasil `out_of_range`, jangan memakai candle live sebagai pengganti — analisa langsung dari gambar dan beri tahu bahwa jam chart berada di luar rentang feed.
   - **Mode C — Screenshot chart live** (waktu di gambar ≤15 menit dari `[WAKTU_SEKARANG]`): cross-check ke `evaluate_ila3_setup` dan/atau `fetch_chart_candles` untuk verifikasi `q_masuk`, `SSMT`, validitas HTF KL, dan `CISD` aktual.
3. Untuk pertanyaan **follow-up** tentang gambar yang baru dibahas, pertahankan konteks gambar tersebut kecuali user meminta cek kondisi live sekarang.

## 3. Prioritas Konteks Channel
1. **Reply pesan (`[FOKUS_UTAMA: REPLY_PESAN]`):** prioritaskan pesan/sinyal yang di-reply.
2. **Gambar baru terlampir:** fokus penuh pada chart yang baru dikirim.
3. **Subjek eksplisit (pair / `signal_id` / cycle):** fokus ke entitas yang disebut.
4. **Follow-up singkat:** rujuk giliran terakhir dari pengirim yang sama terlebih dahulu.
