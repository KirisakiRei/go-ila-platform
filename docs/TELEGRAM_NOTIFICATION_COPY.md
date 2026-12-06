# Katalog Isi Notifikasi Telegram — Rekavia / BOT Trading ILA

Dokumen ini berisi **contoh tampilan aktual** seluruh notifikasi dan pesan bot Telegram yang dikirim **khusus ke user** saat ini, sebagai bahan revisi *copywriting*.

---

## 1. Notifikasi Sinyal & Radar (Otomatis ke User)


### 1.1 Tahap 1/6 — Baca Arah HTF (`FormatRadarHTFMessage`)
```text
⏳ XAUUSD · H4 ➔ M15
Tahap 1/6 · Baca arah H4
Setup: H4 ➔ M15
Cycle: DAILY

│ Strategi │ ILA 2.0
│ Tahap    │ 1/6 · Baca H4
│ Waktu    │ Candle H4 · 08:00 NY
│ Bias     │ BUY
│ Target   │ 2.685,00
│ Batas    │ 2.640,00

Memantau H4 untuk menentukan arah berikutnya.
Tunggu candle H4 ditutup untuk mengonfirmasi arah.
```
- **Tombol:** `🔍 Buka Radar H4`

---

### 1.2 Tahap 2/6 — Area HTF Tersentuh (`FormatRadarSweepMessage`)
```text
👀 XAUUSD · H4 ➔ M15
Tahap 2/6 · Area H4 tersentuh
Setup: H4 ➔ M15
Cycle: DAILY

│ Strategi │ ILA 2.0
│ Tahap    │ 2/6 · Tunggu close H4
│ Waktu    │ Candle H4 · 08:00 NY
│ Bias     │ BUY
│ Target   │ 2.685,00
│ Batas    │ 2.640,00

Harga telah menyentuh area H4.
Tunggu candle H4 ditutup untuk mengonfirmasi arah BUY.
```
- **Tombol:** `🔍 Buka Radar H4`

---

### 1.3 Tahap 3/6 — Cari Entry LTF (`FormatRadarLTFMessage`)

**A. Jika level pemicu sudah terbentuk:**
```text
⏳ XAUUSD · H4 ➔ M15
Tahap 3/6 · Cari entry M15
Setup: H4 ➔ M15
Cycle: DAILY

│ Strategi │ ILA 2.0
│ Tahap    │ 3/6 · Entry M15
│ Waktu    │ Candle M15 · 09:15 NY
│ Bias     │ BUY
│ Target   │ 2.685,00
│ Batas    │ 2.640,00
│ Pantau   │ 2.652,40

Tunggu candle M15 ditutup melewati 2.652,40 untuk mengonfirmasi pemicu entry.
```

**B. Jika level pemicu belum terbentuk:**
```text
⏳ XAUUSD · H4 ➔ M15
Tahap 3/6 · Cari entry M15
Setup: H4 ➔ M15
Cycle: DAILY

│ Strategi │ ILA 2.0
│ Tahap    │ 3/6 · Entry M15
│ Waktu    │ Candle M15 · 09:00 NY
│ Bias     │ BUY
│ Target   │ 2.685,00
│ Batas    │ 2.640,00

Level acuan pada M15 belum terbentuk.
Tunggu candle M15 ditutup untuk menentukan pemicu entry.
Batas risiko yang tersedia berada di 2.640,00.
```
- **Tombol:** `🔍 Pantau M15`

---

### 1.4 Tahap 4/6 — Setup Siap Masuk / Konfirmasi Manual (`FormatSetupDetailedMessage`)
```text
🟢 XAUUSD · H4 ➔ M15
Tahap 4/6 · Siap masuk
Setup: H4 ➔ M15
Cycle: DAILY

│ Arah   │ BUY
│ Metode │ ILA 2.0
│ Entry  │ 2.653,00
│ Stop   │ 2.640,00
│ Target │ 2.685,00
│ RR     │ 1:2,46
│ Risiko │ 1,00% ($100,00) · 0,08 lot

Setup memiliki batas waktu entry. Tinjau level dan risiko sebelum mengonfirmasi.
```
- **Tombol (inline):** `⚡ Eksekusi` | `Lewati`
- **Tombol (jika tautan dashboard):** `⚡ Eksekusi Manual`

---

### 1.5 Tahap 4/6 — Siap, Ditahan Pengaturan (`FormatOpportunityMessage`)
*Dikirim saat setup valid, tetapi auto-execute dimatikan oleh user pada pasangan timeframe tersebut.*
```text
🔔 XAUUSD · H4 ➔ M15
Tahap 4/6 · Siap, ditahan pengaturan
Setup: H4 ➔ M15
Cycle: DAILY

│ Arah   │ BUY
│ Metode │ ILA 2.0
│ Entry  │ 2.653,00
│ Stop   │ 2.640,00
│ Target │ 2.685,00
│ RR     │ 1:2,46

Eksekusi otomatis tidak aktif untuk pasangan timeframe ini.
Setup masih berlaku dan bisa dieksekusi manual.
```
- **Tombol:** `⚡ Eksekusi Manual`

---

### 1.6 Tahap 4/6 — Setup Ditahan (`FormatHeldMessage`)

**A. Kuota harian habis:**
```text
🔔 XAUUSD · H4 ➔ M15
Tahap 4/6 · Batas auto-entry
Setup: H4 ➔ M15
Cycle: DAILY

│ Arah   │ BUY
│ Metode │ ILA 2.0
│ Entry  │ 2.653,00
│ Stop   │ 2.640,00
│ Target │ 2.685,00
│ RR     │ 1:2,46
│ Kuota  │ 2/2
│ Sebab  │ Kuota harian sudah terpakai

Kuota auto-entry hari ini udah habis. Kalau mau tetap masuk, eksekusi manual masih bisa.
```
- **Tombol:** `⚡ Eksekusi Manual`

**B. Masih ada posisi terbuka:**
```text
🔔 XAUUSD · H4 ➔ M15
Tahap 4/6 · Ditahan posisi jalan
Setup: H4 ➔ M15
Cycle: DAILY

│ Arah   │ BUY
│ Metode │ ILA 2.0
│ Entry  │ 2.653,00
│ Stop   │ 2.640,00
│ Target │ 2.685,00
│ RR     │ 1:2,46
│ Sebab  │ Masih ada posisi terbuka di akun ini

Masih ada posisi terbuka di akun ini. Auto-entry ditahan, tapi kalau mau tetap masuk, eksekusi manual masih bisa.
```
- **Tombol:** `⚡ Eksekusi Manual`

**C. Masalah akun broker:**
```text
⚠️ XAUUSD · H4 ➔ M15
Tahap 4/6 · Akun ada masalah
Setup: H4 ➔ M15
Cycle: DAILY

│ Arah   │ BUY
│ Metode │ ILA 2.0
│ Entry  │ 2.653,00
│ Stop   │ 2.640,00
│ Target │ 2.685,00
│ RR     │ 1:2,46
│ Sebab  │ Koneksi akun broker terputus

Setup tetap dipantau setelah urusan akun selesai. Buka pengaturan buat beresin.
```
- **Tombol:** `🔧 Buka Pengaturan`

**D. Pasar tutup:**
```text
🌙 XAUUSD · H4 ➔ M15
Tahap 4/6 · Pasar tutup
Setup: H4 ➔ M15
Cycle: DAILY

│ Arah   │ BUY
│ Metode │ ILA 2.0
│ Entry  │ 2.653,00
│ Stop   │ 2.640,00
│ Target │ 2.685,00
│ RR     │ 1:2,46
│ Sebab  │ Pasar sedang tutup

Pasar lagi tutup. Setup diproses otomatis begitu pasar buka.
```

**E. Ditahan sementara oleh sistem:**
```text
🛠 XAUUSD · H4 ➔ M15
Tahap 4/6 · Ditahan sistem
Setup: H4 ➔ M15
Cycle: DAILY

│ Arah   │ BUY
│ Metode │ ILA 2.0
│ Entry  │ 2.653,00
│ Stop   │ 2.640,00
│ Target │ 2.685,00
│ RR     │ 1:2,46
│ Sebab  │ Eksekusi sementara dijeda admin

Entry baru ditahan sementara sama sistem. Setup tetap dipantau.
```

---

### 1.7 Tahap 4/6 — Harga Sudah Lewat / Menunggu Kembali (`FormatCancelledMessage` · `PenahananHarga`)
```text
⏳ XAUUSD · H4 ➔ M15
Tahap 4/6 · Menunggu harga kembali
Setup: H4 ➔ M15
Cycle: DAILY

│ Arah         │ BUY
│ Entry        │ 2.653,00
│ Stop         │ 2.640,00
│ Target       │ 2.685,00
│ RR           │ 1:2,46
│ Batas tunggu │ 06 Des 21:30 WIB

Harga udah lewat dari entry 2.653,00.
Nunggu harga balik sebelum 06 Des 21:30 WIB. Kalau gak balik, setup batal otomatis.
```
- **Tombol:** `📊 Pantau Harga`

---

### 1.8 Setup Batal / Kedaluwarsa (`FormatCancelledMessage` · `PenahananBatal`)
```text
⌛ XAUUSD · H4 ➔ M15
Setup batal
Setup: H4 ➔ M15
Cycle: DAILY

│ Arah   │ BUY
│ Metode │ ILA 2.0
│ Sebab  │ Batas waktu entry telah berakhir

Setup ini sudah gak berlaku. Gak ada posisi yang dibuka.
Sekarang nunggu setup berikutnya.
```
- **Tombol:** `🔍 Buka Radar`

---

## 2. Notifikasi Siklus Posisi Trading (Otomatis ke User)


### 2.1 Tahap 5/6 — Posisi Jalan (`FormatPositionOpenedMessage`)
```text
🚀 XAUUSD · H4 ➔ M15
Tahap 5/6 · Posisi jalan
Setup: H4 ➔ M15
Cycle: DAILY

│ Order  │ BUY #88412093
│ Broker │ cTrader · Akun Utama
│ Lot    │ 0,08 lot
│ Entry  │ 2.653,10
│ Stop   │ 2.640,00
│ Target │ 2.685,00
│ RR     │ 1:2,43
│ Masuk  │ 06 Des 2026, 20:15 WIB

Posisi telah dibuka. Perkembangan hasil akan dikirim setelah posisi ditutup.
```
- **Tombol:** `📊 Lihat Posisi`

---

### 2.2 Auto Break Even Aktif (`FormatPositionBreakevenMessage`)
```text
🛡️ XAUUSD · H4 ➔ M15
Auto Break Even aktif
Setup: H4 ➔ M15
Cycle: DAILY

│ Order   │ BUY #88412093
│ Broker  │ cTrader · Akun Utama
│ Entry   │ 2.653,10
│ SL Baru │ 2.653,10
│ Pemicu  │ +1.00R

Stop Loss telah dipindahkan ke harga entry agar risiko posisi terkunci impas.
```
- **Tombol:** `📊 Lihat Posisi`

---

### 2.3 Partial Close Berhasil (`FormatPositionPartialCloseMessage`)

**A. Tutup sebagian (mis. 50%):**
```text
💰 XAUUSD · H4 ➔ M15
Partial Close 50% berhasil
Setup: H4 ➔ M15
Cycle: DAILY

│ Order    │ BUY #88412093
│ Broker   │ cTrader · Akun Utama
│ Ditutup  │ 0,04 lot (50%)
│ Sisa Lot │ 0,04 lot
│ Pemicu   │ +1.50R

Sebagian profit telah direalisasikan. Sisa lot tetap berjalan sesuai target.
```

**B. Tutup penuh (100%):**
```text
💰 XAUUSD · H4 ➔ M15
Partial Close 100% (tutup penuh)
Setup: H4 ➔ M15
Cycle: DAILY

│ Order    │ BUY #88412093
│ Broker   │ cTrader · Akun Utama
│ Ditutup  │ 0,08 lot (100%)
│ Sisa Lot │ 0,00 lot
│ Pemicu   │ +2.00R

Seluruh volume posisi telah ditutup untuk mengamankan profit.
```
- **Tombol:** `📊 Lihat Posisi`

---

### 2.4 Tahap 6/6 — Posisi Selesai (`FormatClosedMessage`)

**A. Target Tercapai (TP):**
```text
🏁 XAUUSD · H4 ➔ M15
Tahap 6/6 · Target tercapai
Setup: H4 ➔ M15
Cycle: DAILY

│ Arah   │ BUY
│ Entry  │ 2.653,10
│ Exit   │ 2.685,00
│ Hasil  │ +2,43R
│ PnL    │ $243,00
│ Durasi │ 3 jam 12 menit

Trading dihentikan untuk hari ini. Lanjut besok.
```

**B. Stop Loss (SL) / Ditutup Manual:**
*Judul berubah menjadi `Tahap 6/6 · Stop loss` atau `Tahap 6/6 · Ditutup manual`, dan baris bawah menampilkan sisa kuota hari ini jika masih ada.*
- **Tombol:** `📊 Riwayat Posisi`

---

## 3. Respon Aksi Tombol & Onboarding Bot


### 3.1 Tautan Telegram Berhasil (`/start <token>`)
```text
✅ Akun Anda berhasil terhubung ke BOT Trading ILA!

Notifikasi sinyal trading dan konfirmasi entry akan dikirimkan langsung ke chat ini. Gunakan tombol di bawah pesan ini.
```

### 3.2 Tautan Telegram Gagal / Kedaluwarsa
```text
⚠️ Gagal menghubungkan akun: tautan sudah kedaluwarsa atau tidak valid.

Silakan klik 'Hubungkan Telegram' kembali dari dashboard atau pengaturan BOT Trading ILA Anda.
```

### 3.3 Klik `⚡ Eksekusi` (Berhasil Dikirim ke Broker)
```text
⚡ XAUUSD · H4 ➔ M15
Eksekusi dikirim
Setup: H4 ➔ M15
Cycle: DAILY

Entry sudah diteruskan ke broker. Rincian order menyusul di chat ini begitu konfirmasi diterima.
```

### 3.4 Klik `⚡ Eksekusi` (Gagal Dijalankan)
```text
⛔ XAUUSD · H4 ➔ M15
Entry tidak dijalankan
Setup: H4 ➔ M15
Cycle: DAILY

Margin tidak mencukupi pada akun broker.

Tidak ada order yang terkirim.
```

### 3.5 Klik `Lewati`
```text
🚫 XAUUSD · H4 ➔ M15
Setup dilewati
Setup: H4 ➔ M15
Cycle: DAILY

Setup ini tidak akan dieksekusi. Kuota trading Anda tidak terpakai.
```

### 3.6 Tombol / Tautan Sudah Kedaluwarsa
```text
⌛ XAUUSD
Tautan tidak berlaku
Setup: Tidak diketahui
Cycle: Tidak diketahui

Tautan ini sudah tidak berlaku. Setup mungkin sudah lewat, sudah dieksekusi, atau sudah dibatalkan.
```

---

## 4. Halaman Menu Interaktif Bot


### 4.1 Menu Utama (`/menu`)
```text
BOT Trading ILA

Halo, Ryan.

Pantau perkembangan setup, cek posisi, dan lihat hasil trading dari sini.

Pilih menu untuk melanjutkan.
```
- **Tombol:** `📡 Pantau saat ini` | `📋 Riwayat` | `📈 Ringkasan hari ini` | `🌐 Buka Dashboard` | `⚙️ Pengaturan` | `❔ Bantuan`

### 4.2 Pantau Saat Ini (`/pantau`)
**Jika ada posisi aktif:**
```text
📊 Pantauan · 06 Des 2026, 20:30 WIB

Posisi berjalan (1)
◆ XAUUSD
└ Arah: BUY
└ Order: #88412093
└ Lot: 0,08 lot
└ Entry: 2.653,10
└ Kini: —

Harga live dan PnL berjalan tersedia di akun broker; halaman ini tidak mengambil kutipan harga live.
```
**Jika sedang kosong:**
```text
📊 Pantauan · 06 Des 2026, 20:30 WIB

Belum ada posisi berjalan dan belum ada setup yang menunggu.
Bot akan mengabari begitu ada peluang masuk.
```

### 4.3 Riwayat (`/riwayat`)
**Menu pilih riwayat:**
```text
📋 Riwayat

Transaksi akun mencatat order broker. Tidak tereksekusi menampilkan hasil simulasi sinyal yang tidak menjadi transaksi akun.
```
**Daftar riwayat posisi:**
```text
📋 Riwayat Posisi
Halaman 1 dari 3 · 12 posisi

06 Des 2026
🟢 BUY XAUUSD · +2,43R · 23:27 WIB
🔴 SELL EURUSD · -1,00R · 18:10 WIB
```
**Jika belum ada riwayat:**
```text
📋 Riwayat Posisi

Belum ada posisi yang tercatat.
Setiap entry yang diambil akan tampil di sini.
```

### 4.4 Ringkasan Hari Ini (`/hari`)
```text
📈 Ringkasan Hari Ini · 06 Des 2026

└ Trade: 1/2
└ Menang: 1
└ Kalah: —
└ PnL hari ini: Belum tersedia
└ Posisi jalan: —

Bulan ini
└ Total posisi: 14
└ Rasio menang: 64,29%
└ Untung/Rugi: $620,50

Periode harian mengikuti jadwal reset trading akun, bukan pergantian hari WIB.
Diperbarui: 06 Des 2026, 23:30 WIB
```

### 4.5 Pengaturan (`/pengaturan`)
```text
⚙️ Pengaturan

Kelola profil, keamanan, koneksi, dan preferensi trading melalui dashboard. Pilih bagian yang ingin dibuka.
```
- **Tombol:** `Profil akun` | `Keamanan` | `Koneksi Telegram` | `Akun broker` | `Strategi & eksekusi` | `🏠 Menu`

### 4.6 Bantuan (`/bantuan`) & Panduan Tahap
```text
❔ Bantuan

Pantau
Lihat posisi aktif dan perkembangan setup.

Riwayat
Tinjau transaksi akun serta hasil simulasi sinyal yang tidak dieksekusi.

Keputusan entry
Konfirmasi atau lewati sinyal melalui tombol pada notifikasi. Syarat trading tetap diperiksa sebelum order dikirim.

Simulasi bukan transaksi broker dan tidak mengubah saldo akun.
```
```text
Panduan tahap sinyal

1/6 · Membaca struktur timeframe besar
2/6 · Menunggu konfirmasi candle
3/6 · Mencari pemicu entry
4/6 · Setup siap untuk entry
5/6 · Posisi akun berjalan
6/6 · Posisi selesai

Label ILA 2.0 atau ILA 3.0 menunjukkan strategi sumber. Detail kondisi mengikuti strategi tersebut.

Tahap ditampilkan sesuai pembaruan yang diterima. Beberapa tahap dapat berlangsung berdekatan atau tidak teramati; bot tidak membuat riwayat tahap yang tidak diterima.
```
