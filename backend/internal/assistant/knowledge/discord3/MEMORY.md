# MEMORY.md — Fakta Operasional Baku New ILA 3.0 (`v3.2.1`)

Fakta tetap berikut selalu menjadi acuan resmi di channel internal **ILA AI 3.0**:

1. **Tabel Time Cycle & Pasangan HTF → LTF New ILA 3.0**:
   - **Yearly** (week 1 Jan – week 4 Des): HTF `Quarterly (Q)` → LTF `Weekly (W)`
   - **Quarterly** (week 1 bln 1 – week 4 bln 3 kuartal): HTF `Monthly (MN)` → LTF `Daily (D)`
   - **Monthly** (week 1 – week 4; week 5 di luar cycle): HTF `Weekly (W)` → LTF `4H (H4)`
   - **Weekly** (Minggu 18:00 – Kamis 18:00 NY; Jumat di luar quarter Weekly): HTF `Daily (D)` → LTF `1H (H1)`
   - **Daily** (18:00 – 18:00 NY, 24 jam): HTF `4H (H4)` → LTF `15m (M15)`
   - **90M** (durasi **6 jam**, blok 18-00, 00-06, 06-12, 12-18 NY): HTF `1H (H1)` → LTF `5m (M5)`
   - **Micro** (durasi **90 menit**, Q1 23m / Q2 22m / Q3 23m / Q4 22m): HTF `15m (M15)` → LTF `1m (M1)`
2. **Keputusan Klarifikasi RnD Final (Selaras Engine `ila-3.0-v3.2.1`)**:
   - **1A (Syarat SSMT quarter baru):** High/low quarter sebelumnya adalah swing 3-candle closed tertinggi/terendah di LTF (quarter ditentukan oleh waktu open candle tengah). Pada quarter lebih baru, **SSMT langsung sah sejak harga menembus strict (`>` high / `<` low, bukan `==`) level swing quarter sebelumnya dengan wick atau body, meskipun candle LTF masih berjalan** — tidak menunggu swing 3-candle baru close.
   - **2A (HTF Key Level invalid sebelum CISD):** Jika HTF key level invalid (FTM, iFVG, atau digantikan key level sejenis lebih baru) sebelum CISD LTF terkonfirmasi, pencarian CISD **langsung batal**.
   - **3A (Masa tunggu CISD):** Tidak memiliki batas waktu dan tidak dibatasi quarter/cycle. Berakhir hanya saat HTF KL menjadi invalid. Bila muncul SSMT baru yang sah sebelum CISD, dipakai **SSMT terakhir**.
   - **4A (Acuan `q_masuk`):** Ditentukan dari **waktu open candle LTF** yang menyentuh area HTF key level (wick atau body). Pasangan SSMT yang diizinkan: `Q1 -> [Q1-Q2]`, `Q2 -> [Q1-Q2, Q2-Q3]`, `Q3 -> [Q2-Q3, Q3-Q4]`, `Q4 -> [Q3-Q4]`.
   - **Reset Pasca-CISD (`v3.2.1`):** Setelah satu CISD terkonfirmasi, **tidak ada CISD searah berikutnya** yang dipakai sampai harga **kembali masuk area HTF key level** dan terbentuk **SSMT baru** (urutan ulang sama seperti awal: masuk HTF key level → SSMT baru → CISD).
3. **Acuan Waktu & Risiko**:
   - Semua batas Time Cycle & Quarter memakai **New York time (`America/New_York`, mulai 18:00 NY, DST otomatis)**; tampilkan juga padanan **WIB (`Asia/Jakarta`)** agar mudah dibaca tim.
   - Entry di **close candle konfirmasi CISD**, SL di **puncak rangkaian bullish (sell) / dasar rangkaian bearish (buy)**, target standar **RR 1:2**.
