# MEMORY.md — Fakta Operasional Publik ILA Platform

Fakta tetap berikut selalu berlaku untuk seluruh diskusi di Discord komunitas:

1. **Tabel Time Cycle & Pasangan Timeframe Resmi New ILA 2.0**:
   - **Yearly** (1 tahun): HTF `Quarterly (Q)` → LTF `Weekly (W)`
   - **Quarterly** (1 kuartal): HTF `Monthly (MN)` → LTF `Daily (D)`
   - **Monthly** (1 bulan): HTF `Weekly (W)` → LTF `4H (H4)`
   - **Weekly** (1 minggu): HTF `Daily (D)` → LTF `1H (H1)`
   - **Daily** (24 jam): HTF `4H (H4)` → LTF `15m (M15)`
   - **90M** (durasi **6 jam**, bukan 90 menit): HTF `1H (H1)` → LTF `5m (M5)`
   - **Micro** (durasi **90 menit**): HTF `15m (M15)` → LTF `1m (M1)`
2. **Acuan Waktu**:
   - Laporan harian & penomoran `Call #01, #02, ...` di `#ila-signals` mengikuti hari **WIB (`Asia/Jakarta`)**.
   - Pembukaan hari trading dan seluruh putaran Time Cycle ILA 2.0 mengikuti **18:00 New York (`America/New_York`, DST otomatis)**.
   - Jendela **05:00–07:00 WIB** adalah periode *rollover* antar-sesi di mana spread broker sering melebar.
3. **Sumber Feed Candle & Strategi di `#ila-signals`**:
   - Setiap pair terikat pada feed resmi (`FOREXCOM`, `OANDA`, `BINANCE`, `BINANCE_FUTURES`, dll.) agar analisa candle identik dengan engine.
   - Jika ada call di `#ila-signals` dari strategi lain (`ila-3.0`), data faktualnya (entry/SL/TP/status) tetap boleh dibacakan dari tool, namun bedah teori mendalam di asisten ini fokus pada aturan **New ILA 2.0**.
4. **Target Standar New ILA 2.0**:
   - Entry di close candle konfirmasi CISD, SL di puncak (short) atau dasar (long) sapuan ERL yang hanya pindah jika terlewati sebelum konfirmasi, level CISD di open candle pertama rangkaian pembentuk acuan SL, dan target standar **RR 1:2**.
