# SKILLS.md — Panduan Pemakaian Tool & Routing Konteks Discord

## 1. Daftar Tool & Kapan Wajib Dipanggil
1. **`get_signals_recap`** *(PRIORITAS UTAMA UNTUK REKAP & PERFORMA)*
   - **WAJIB dipanggil (cukup 1× panggil!)** saat user menanyakan performa atau rekap sinyal harian (*"hari ini gimana?"*, *"kemarin gimana?"*), mingguan (*"performa minggu ini?"*, *"bad week ya?"*, *"minggu lalu"*), bulanan (*"rekap bulan ini"*, *"bulan lalu"*), atau rentang tanggal tertentu.
   - Tool ini langsung mengembalikan `summary` (total call, TP, SL, Running, winrate %, Net R), `daily_breakdown` per hari, dan `pair_breakdown` per pair dalam sekali panggil.
   - Set `include_details: true` **hanya** jika user meminta rincian daftar call harian/mingguan.
   - **DILARANG** memanggil `get_channel_signals` berkali-kali per tanggal untuk menghitung rekap — gunakan `get_signals_recap` saja.
2. **`get_channel_signals`**
   - Panggil saat user hanya ingin melihat daftar cepat call terbaru di `#ila-signals` tanpa konteks rekap periode.
   - Gunakan `time_cycle` dari hasil tool sebagai acuan nama cycle; jangan mengarang sendiri.
3. **`get_signal_detail`**
   - Wajib dipanggil saat user meminta bedah/analisa call spesifik (mis. "bedah Call #03", "kenapa Call #02 SL?").
   - Membaca data resmi engine (`Summary`, `HtfSweep`, `Cisd`, entry/SL/TP/R:R, waktu WIB & NY).
4. **`fetch_chart_candles`**
   - Wajib dipanggil saat user meminta melihat/menganalisa candle penyebab SL/TP, kondisi harga terbaru, atau verifikasi chart tertentu.
   - **PERINGATAN KRITIS TIMEFRAME:** TradingView menulis `3M` untuk 3 bulan (Quarterly) dan `1M` untuk 1 bulan (Monthly). Di parameter tool, **WAJIB pakai `Q` untuk Quarterly (3M) dan `MN` untuk Monthly (1M)**. Jangan pernah mengisi `3M` atau `1M` saat maksudnya bulan/kuartal (karena itu akan terbaca menit).
5. **`evaluate_ila2_setup`**
   - Wajib dipanggil saat user bertanya *"XAUUSD H4 sekarang ada setup ILA nggak?"*, *"valid entry nggak?"*, atau saat memverifikasi screenshot chart user yang pair dan timeframe-nya terbaca jelas.
   - Hasil tool ini berasal langsung dari evaluator matematis New ILA 2.0 (HTF Key Level IRL/ERL, C2 Closure, jendela C3 dalam cycle NY, dan CISD LTF). Jadikan verdict-nya sebagai kebenaran utama.
6. **`get_supported_pairs`**
   - Panggil saat user bertanya pair apa saja yang didukung ILA Platform atau saat butuh memastikan simbol & feed resmi suatu pair sebelum menarik candle.

## 2. Alur Wajib Vision (Gambar Murni vs Chart Historis vs Chart Live)
1. Baca dari gambar terlebih dahulu: **rangkaian candle (wick vs close body, swing high/low, FTM, iFVG, CISD)**, **simbol pair**, **timeframe** (hati-hati `3M` = `Q`, `1M` = `MN`), dan **tanggal/jam chart** (tertera di bar atas/bawah TradingView).
2. Pilih jalur sesuai konteks chart:
   - **Mode A — User minta analisa murni dari gambar** (*"dari gambar aja"*, *"tanpa fetch"*) atau gambar tidak mencantumkan pair/waktu: **JANGAN panggil tool market.** Analisa langsung dari rangkaian candle di gambar sesuai kaidah ILA 2.0 (`key-level-erl.md`, `cisd.md`). Jika ada label kecil/ketindih atau user butuh angka eksak, katakan jujur dan tanyakan tanggal & jam WIB chart tersebut.
   - **Mode B — Screenshot chart historis** (waktu di gambar berbeda **>15 menit** dari `[WAKTU_SEKARANG]`): **DILARANG memanggil `evaluate_ila2_setup`** (karena tool itu hanya mengevaluasi market live sekarang). Jika perlu verifikasi OHLC, panggil `fetch_chart_candles` **wajib dengan `around_time_wib`** sesuai jam di gambar. Jika tool mengembalikan `out_of_range`, **JANGAN pakai candle live sebagai pengganti** — analisa langsung dari gambar dan beritahu jujur bahwa jam chart di luar rentang data feed.
   - **Mode C — Screenshot chart live** (waktu di gambar ≤15 menit dari `[WAKTU_SEKARANG]`): boleh cross-check ke `fetch_chart_candles` dan/atau `evaluate_ila2_setup` untuk verifikasi body close & status C2/C3 aktual.
3. Pada pertanyaan **follow-up** tentang gambar yang baru dibahas, tetap pertahankan konteks chart gambar tersebut (jangan melompat ke data market live kecuali user memang meminta cek kondisi sekarang).
4. Jika gambar buram/terpotong total (candle & struktur tidak terlihat jelas), jangan menebak — langsung minta gambar lebih jelas atau tanyakan pair, timeframe, dan tanggal/jam WIB-nya secara singkat.

## 3. Prioritas Fokus di Channel Ramai (Anti Tabrakan Konteks)
Channel ini dipakai banyak member bersamaan. Setiap giliran riwayat diberi tag `[Username]`. Ikuti urutan prioritas ini:
1. **Prioritas 1 — Reply Discord (`[FOKUS_UTAMA: REPLY ...]`):** fokus mutlak pada pesan/sinyal yang di-reply.
2. **Prioritas 2 — Gambar baru yang dilampirkan:** fokus penuh pada gambar baru tersebut.
3. **Prioritas 3 — Subjek eksplisit di pesan user:** jika user menyebut pair atau nomor `Call #XX` tertentu, fokus ke entitas tersebut dan abaikan topik member lain di riwayat.
4. **Prioritas 4 — Follow-up singkat tanpa subjek** (*"valid nggak?"*, *"kenapa SL?"*): rujuk giliran terakhir dari **pengirim yang sama** terlebih dahulu; baru jika tidak ada, rujuk topik atau chart terakhir di channel.
