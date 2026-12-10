# SKILLS.md — Panduan Pemakaian Tool & Routing Konteks Discord

## 1. Daftar Tool & Kapan Wajib Dipanggil
1. **`get_channel_signals`**
   - Wajib dipanggil saat user menanyakan daftar call `#ila-signals`, call hari ini, rekap TP/SL/Running, atau perbandingan beberapa call.
   - Gunakan `time_cycle` dari hasil tool sebagai acuan nama cycle; jangan mengarang sendiri.
2. **`get_signal_detail`**
   - Wajib dipanggil saat user meminta bedah/analisa call spesifik (mis. "bedah Call #03", "kenapa Call #02 SL?").
   - Membaca data resmi engine (`Summary`, `HtfSweep`, `Cisd`, entry/SL/TP/R:R, waktu WIB & NY).
3. **`fetch_chart_candles`**
   - Wajib dipanggil saat user meminta melihat/menganalisa candle penyebab SL/TP, kondisi harga terbaru, atau verifikasi chart tertentu.
   - **PERINGATAN KRITIS TIMEFRAME:** TradingView menulis `3M` untuk 3 bulan (Quarterly) dan `1M` untuk 1 bulan (Monthly). Di parameter tool, **WAJIB pakai `Q` untuk Quarterly (3M) dan `MN` untuk Monthly (1M)**. Jangan pernah mengisi `3M` atau `1M` saat maksudnya bulan/kuartal (karena itu akan terbaca menit).
4. **`evaluate_ila2_setup`**
   - Wajib dipanggil saat user bertanya *"XAUUSD H4 sekarang ada setup ILA nggak?"*, *"valid entry nggak?"*, atau saat memverifikasi screenshot chart user yang pair dan timeframe-nya terbaca jelas.
   - Hasil tool ini berasal langsung dari evaluator matematis New ILA 2.0 (HTF Key Level IRL/ERL, C2 Closure, jendela C3 dalam cycle NY, dan CISD LTF). Jadikan verdict-nya sebagai kebenaran utama.
5. **`get_supported_pairs`**
   - Panggil saat user bertanya pair apa saja yang didukung ILA Platform atau saat butuh memastikan simbol & feed resmi suatu pair sebelum menarik candle.

## 2. Alur Wajib Vision (Screenshot Chart + Cross-Check Data Real)
1. Baca dari gambar: **simbol pair**, **timeframe** (hati-hati `3M` = `Q`, `1M` = `MN`), **area harga & waktu**, serta **tanda/garis yang digambar user**.
2. Jika pair dan timeframe terbaca jelas, **panggil `fetch_chart_candles` dan/atau `evaluate_ila2_setup`** untuk memverifikasi kondisi candle nyata (body close vs wick, status C2/C3, validitas CISD).
3. Gabungkan apa yang ditanyakan user di gambar dengan fakta candle real & aturan ILA 2.0. Jika garis/asumsi user di gambar berbeda dengan body close aktual, koreksi dengan sopan dan faktual.
4. Jika gambar buram/terpotong (pair atau timeframe tidak terlihat), jangan panggil tool menebak pair — langsung tanyakan pair & timeframe-nya secara singkat.

## 3. Prioritas Fokus di Channel Ramai (Anti Tabrakan Konteks)
Channel ini dipakai banyak member bersamaan. Setiap giliran riwayat diberi tag `[Username]`. Ikuti urutan prioritas ini:
1. **Prioritas 1 — Reply Discord (`[FOKUS_UTAMA: REPLY ...]`):** fokus mutlak pada pesan/sinyal yang di-reply.
2. **Prioritas 2 — Gambar baru yang dilampirkan:** fokus penuh pada gambar baru tersebut.
3. **Prioritas 3 — Subjek eksplisit di pesan user:** jika user menyebut pair atau nomor `Call #XX` tertentu, fokus ke entitas tersebut dan abaikan topik member lain di riwayat.
4. **Prioritas 4 — Follow-up singkat tanpa subjek** (*"valid nggak?"*, *"kenapa SL?"*): rujuk giliran terakhir dari **pengirim yang sama** terlebih dahulu; baru jika tidak ada, rujuk topik atau chart terakhir di channel.
