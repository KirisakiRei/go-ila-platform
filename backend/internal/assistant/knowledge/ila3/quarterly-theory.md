# Quarterly Theory

Dokumen ini mendefinisikan **quarterly theory**: pembagian tiap time cycle menjadi 4 quarter, cara mencari **high dan low quarter**, **SSMT**, dan alur setup berbasis quarterly theory (HTF key level, lalu SSMT, lalu CISD).

Gunakan dokumen ini sebagai aturan baku saat mengevaluasi chart candlestick. Jangan menambah aturan di luar dokumen ini. Jika ada bagian yang tidak jelas atau tidak terlihat di chart, tanyakan kepada pengguna dan jangan menebak.

Dokumen ini merujuk ke dokumen lain tanpa menyalin isinya:

| Dokumen | Isi |
|---|---|
| `time-cycle.md` | Time cycle, jam mulai, definisi week 1, dan pasangan HTF/LTF |
| `key-level-irl.md` | SIBI/BISI: pembentukan, invalidasi, iFVG |
| `key-level-erl.md` | Swing high/low: pembentukan, invalidasi, FTM |
| `cisd.md` | -CISD dan +CISD di LTF (model 1, 2, 3) |
| `alur-entry.md` | Entry, stop loss, dan target |

**Catatan:** quarterly theory dan time cycle adalah **dua konsep berbeda**. `time-cycle.md` berlaku apa adanya dan tidak diubah oleh dokumen ini. Pembagian quarter, termasuk batas Weekly cycle sampai Kamis, hanya berlaku untuk quarterly theory.

---

# Ringkasan Alur

| Tahap | Isi |
|---|---|
| **1. HTF key level** | Key level ERL atau IRL yang **valid**. Menentukan arah dan cycle. Candle masuk ke area key level = **asumsi manipulasi**. |
| **2. SSMT** | Quarter yang lebih baru menembus high atau low quarter sebelumnya. Asumsi manipulasi **mulai dikonfirmasi**. |
| **3. CISD** | Dinilai persis sesuai `cisd.md`. Manipulasi **dikonfirmasi lagi**. |
| **4. Entry** | Di close candle yang menembus level CISD. |
| **5. Stop loss** | Di puncak rangkaian candle bullish (sell) atau dasar rangkaian candle bearish (buy). |
| **6. Target** | RR 1:2. |

---

# 1. Cycle dan Pasangan HTF → LTF

Cycle **tidak dipilih terpisah**. Cycle ditentukan oleh pasangan HTF dan LTF dari key level.

| HTF key level | LTF | Cycle |
|---|---|---|
| 15m | 1m | Micro |
| 1H | 5m | 90M |
| 4H | 15m | Daily |
| Daily | 1H | Weekly |
| Weekly | 4H | Monthly |
| Monthly | Daily | Quarterly |
| Quarterly | Weekly | Yearly |

Contoh: HTF 1H dengan LTF 5m masuk **90M cycle**. HTF Daily dengan LTF 1H masuk **Weekly cycle**.

---

# 2. Pembagian Quarter

## 2.1 Aturan umum

- Setiap cycle dibagi menjadi **4 quarter**: Q1, Q2, Q3, Q4.
- Semua cycle mulai **18:00 NY** (cycle mingguan ke atas mulai **Minggu 18:00 NY**). Waktu acuan adalah NY time.
- Rentang quarter **mencakup titik awal dan tidak mencakup titik akhir**. **Titik batas masuk ke quarter berikutnya.**
  - Daily: 00:00 masuk **Q2**.
  - 90M: 01:30 masuk **Q2**.
  - Micro: 00:23 masuk **Q2** (contoh putaran 00:00 sampai 01:30).

## 2.1.1 Cycle jam

| Cycle | Durasi | Q1 | Q2 | Q3 | Q4 |
|---|---|---|---|---|---|
| **Micro** | 90 menit | 23 menit | 22 menit | 23 menit | 22 menit |
| **90M** | 6 jam | 90 menit | 90 menit | 90 menit | 90 menit |
| **Daily** | 24 jam | 18:00-00:00 | 00:00-06:00 | 06:00-12:00 | 12:00-18:00 |

- **Micro:** batas hasil pembagian rata (22,5 dan 67,5 menit) **dibulatkan ke menit penuh** (setengah dibulatkan ke atas). Contoh putaran 00:00 sampai 01:30: Q1 00:00-00:23, Q2 00:23-00:45, Q3 00:45-01:08, Q4 01:08-01:30.
- **90M:** blok 6 jam dimulai 18:00 (18-00, 00-06, 06-12, 12-18). Contoh blok 00:00-06:00: Q1 00:00-01:30, Q2 01:30-03:00, Q3 03:00-04:30, Q4 04:30-06:00. Setiap quarter 90M sama panjang dengan satu Micro cycle.
- **Daily:** setiap quarter sama panjang dengan satu blok 90M.

## 2.2 Weekly

- Cycle berjalan **Minggu 18:00 sampai Kamis 18:00 NY** (4 hari trading). **Jumat di luar Weekly cycle.** Batas ini khusus pembagian quarter. Definisi Weekly cycle di `time-cycle.md` adalah konsep terpisah.

| Quarter | Hari | Waktu |
|---|---|---|
| Q1 | Senin | Minggu 18:00 sampai Senin 18:00 |
| Q2 | Selasa | Senin 18:00 sampai Selasa 18:00 |
| Q3 | Rabu | Selasa 18:00 sampai Rabu 18:00 |
| Q4 | Kamis | Rabu 18:00 sampai Kamis 18:00 |

## 2.3 Monthly

- Cycle berjalan dari **week 1 sampai week 4**. Week 5 di luar Monthly cycle. Definisi week 1 mengikuti `time-cycle.md`.
- Q1 = week 1, Q2 = week 2, Q3 = week 3, Q4 = week 4 (masing-masing satu minggu).
- Contoh Desember 2026: Q1 mulai Minggu 6 Des 18:00, Q2 13 Des, Q3 20 Des, Q4 27 Des.

## 2.4 Quarterly

- Cycle berjalan dari week 1 bulan pertama kuartal sampai week 4 bulan ketiga (12 atau 13 minggu).
- Dibagi dalam **minggu penuh**, dengan hari trading **Minggu 18:00 sampai Jumat 18:00 NY**. **Jumat termasuk dalam Quarterly cycle.**
- Tiap quarter dimulai di **Minggu 18:00**.

```text
total_minggu = jumlah minggu dalam cycle
dasar        = floor(total_minggu / 4)
Q1 = Q2 = Q3 = dasar minggu
Q4 = total_minggu - 3 x dasar minggu   # sisa masuk Q4
```

Contoh (NY time):

| Kuartal | Total | Q1 mulai | Q2 mulai | Q3 mulai | Q4 mulai | Berakhir |
|---|---|---|---|---|---|---|
| Q4 2026 | 13 minggu (3+3+3+4) | Minggu 4 Okt 18:00 | Minggu 25 Okt 18:00 | Minggu 15 Nov 18:00 | Minggu 6 Des 18:00 | Jumat 1 Jan 2027 18:00 |
| Q3 2026 | 13 minggu (3+3+3+4) | Minggu 5 Jul 18:00 | Minggu 26 Jul 18:00 | Minggu 16 Agu 18:00 | Minggu 6 Sep 18:00 | Jumat 2 Okt 18:00 |

## 2.5 Yearly

- Cycle berjalan dari **week 1 Januari sampai week 4 Desember**, dibagi dalam minggu penuh dengan rumus yang sama seperti Quarterly. Sisa masuk Q4.
- Contoh 2026: Minggu 4 Jan 18:00 sampai Jumat 1 Jan 2027 18:00 (52 minggu), sehingga 13+13+13+13 minggu: Q1 mulai 4 Jan, Q2 mulai 5 Apr, Q3 mulai 5 Jul, Q4 mulai 4 Okt.

## 2.6 Contoh posisi: Jumat 11 Des 2026, 00:00 NY

| Cycle | Posisi |
|---|---|
| Micro | Q1 (putaran 00:00-01:30, Q1 00:00-00:23) |
| 90M | Q1 (blok 00:00-06:00, Q1 00:00-01:30) |
| Daily | Q2 (cycle Kamis 18:00 sampai Jumat 18:00) |
| Weekly | Di luar cycle (Weekly berakhir Kamis 10 Des 18:00) |
| Monthly | Q1 (week 1 Desember, mulai Minggu 6 Des 18:00) |
| Quarterly | Q4 (mulai Minggu 6 Des 18:00) |
| Yearly | Q4 (mulai Minggu 4 Okt 18:00, minggu ke-10 dari 13) |

---

# 3. High dan Low Quarter

- **High quarter** = swing high **paling tinggi** di quarter itu. **Low quarter** = swing low **paling rendah** di quarter itu.
- Dicari di **LTF dari cycle yang dipilih**, memakai definisi swing di `key-level-erl.md`.
- Yang berlaku hanya yang tertinggi atau terendah, **bukan yang paling lama atau paling baru**.
- Quarter sebuah swing ditentukan oleh **candle tengah**, dinilai dari **waktu open**. Candle kiri boleh di quarter sebelumnya, dan candle kanan boleh di quarter berikutnya.
- Swing baru terkonfirmasi **setelah candle kanannya close**. Selama quarter berjalan, high dan low quarter belum final.

---

# 4. SSMT

## 4.1 Definisi

**SSMT** terjadi ketika **high atau low quarter yang lebih baru menembus high atau low quarter sebelumnya**.

- Menembus boleh dengan **wick atau body**.
- SSMT sah **sejak harga menembus** high atau low quarter sebelumnya, meskipun candle LTF yang menembus masih berjalan. Tidak perlu menunggu swing baru terbentuk atau terkonfirmasi pada quarter yang lebih baru.
- Menembus berarti **melewati** levelnya. Harga yang hanya menyentuh tepat di level belum SSMT. Contoh: high Q1 = 100,0, SSMT sah saat harga di Q2 melewati 100,0, walaupun candle yang melewatinya masih berjalan.
- Hanya pasangan **berurutan**: **Q1-Q2, Q2-Q3, Q3-Q4**. Pasangan lain bukan SSMT. Q4 satu cycle dengan Q1 cycle berikutnya juga bukan SSMT.
- Penamaan: `<Cycle> Cycle SSMT Q<a>-Q<b>`. Q pertama adalah quarter yang ditembus, Q kedua adalah quarter yang menembus. Contoh: **90M Cycle SSMT Q1-Q2**, **Weekly Cycle SSMT Q2-Q3**.

## 4.2 Arah

| Key level HTF (valid) | Arah | Yang dilihat |
|---|---|---|
| SIBI atau swing high | Sell | **High** quarter lebih baru menembus high quarter sebelumnya. Low tidak dilihat. |
| BISI atau swing low | Buy | **Low** quarter lebih baru menembus low quarter sebelumnya. High tidak dilihat. |

- SSMT hanya berlaku jika **key level masih valid** saat SSMT terjadi.
- Jika key level menjadi invalid (FTM, iFVG, atau digantikan key level sejenis yang lebih baru) setelah SSMT dan sebelum CISD terkonfirmasi, pencarian CISD **langsung batal**.

## 4.3 Pasangan SSMT berdasarkan quarter candle masuk key level

| Candle masuk area HTF key level di | SSMT yang mungkin |
|---|---|
| Q1 | Q1-Q2 |
| Q2 | Q1-Q2 atau Q2-Q3 |
| Q3 | Q2-Q3 atau Q3-Q4 |
| Q4 | Q3-Q4 |

- Masuk area key level boleh **wick atau body**.
- Quarter tempat candle masuk ditentukan dari **waktu open candle LTF** yang pertama kali menyentuh area key level. Candle LTF tidak melintasi batas quarter (dengan candle yang mengikuti hari trading 18:00 NY), jadi tidak ada kasus dua quarter sekaligus.
- SSMT di luar pasangan di tabel **sangat tidak mungkin** dan tidak dipakai (contoh: masuk di Q1, lalu SSMT di Q3-Q4).
- Harga boleh **masuk key level lebih dari sekali** di quarter yang berbeda.
- Jika ada beberapa SSMT sebelum CISD terkonfirmasi, yang dipakai adalah **SSMT terakhir**.

Contoh: Q1 masuk key level, Q2 masuk key level dan terjadi SSMT Q1-Q2 tanpa CISD, lalu Q3 masuk key level dan terjadi SSMT Q2-Q3, lalu CISD terkonfirmasi. Yang dipakai adalah **SSMT Q2-Q3**.

## 4.4 Tujuan SSMT

SSMT dipakai untuk mencari **manipulasi yang sesungguhnya**.

| Lapis | Kejadian | Status |
|---|---|---|
| 1 | Candle masuk HTF key level | Asumsi manipulasi |
| 2 | SSMT | Asumsi mulai dikonfirmasi |
| 3 | CISD sesuai `cisd.md` | Dikonfirmasi lagi |

Jangan menyebut setup valid hanya karena candle sudah masuk key level.

---

# 5. Alur Setup Berbasis Quarterly Theory

## 5.1 Urutan

1. **HTF key level valid** menentukan arah dan cycle (SIBI atau swing high = sell, BISI atau swing low = buy).
2. **SSMT** di dalam cycle (pasangan sesuai 4.3) dan **candle masuk area key level**. Urutan keduanya **bebas**: mana saja boleh lebih dulu, atau di candle yang sama.
3. **CISD** di LTF, **harus terjadi setelah** langkah 2.

## 5.2 Aturan

- Penilaian CISD **mengikuti `cisd.md` saja** (model 1, 2, atau 3; key level LTF wajib ERL; konfirmasi close body). Tidak ada aturan SSMT atau blok cycle di dalam penilaian CISD.
- CISD **tidak dibatasi quarter atau cycle**. Jika setup CISD melewati batas quarter atau cycle (misalnya -CISD di hari Jumat pada Weekly cycle), tidak masalah.
- Pada SSMT Q1-Q2 (sell), rangkaian candle bullish terjadi di Q2, dan konfirmasi -CISD bisa terjadi di Q2 atau Q3.
- CISD yang sudah terkonfirmasi **sebelum** langkah 2 terpenuhi tidak dipakai.
- Entry boleh **langsung** saat CISD terkonfirmasi, selama HTF key level masih valid saat itu. Tidak perlu menunggu candle HTF yang menyentuh key level close.
- Jika setelah entry candle HTF close di luar level key level (FTM atau iFVG), **dibiarkan saja** karena posisi sudah entry. Pembatalan hanya berlaku sebelum CISD terkonfirmasi.
- **Masa tunggu CISD tidak punya batas waktu.** Masa tunggu berakhir hanya saat HTF key level menjadi invalid (FTM, iFVG, atau digantikan key level sejenis yang lebih baru), dan setup batal. SSMT baru tidak mengakhiri masa tunggu, yang berubah hanya SSMT yang dipakai (selalu yang terakhir sebelum CISD terkonfirmasi).
- Setelah CISD terkonfirmasi, **tidak ada CISD searah berikutnya** yang dipakai sampai harga **kembali masuk area HTF key level** dan terbentuk **SSMT baru**. Urutannya sama seperti awal: masuk key level, lalu SSMT baru, lalu CISD. Contoh: key level bullish, SSMT Q1-Q2, +CISD di Q2, maka +CISD berikutnya (misalnya di Q4) baru dipakai setelah harga mengulang ke key level dan terbentuk SSMT baru.

## 5.3 Entry, stop loss, dan target

| Level | Sell (-CISD) | Buy (+CISD) |
|---|---|---|
| Entry | Close candle yang menembus level CISD | Close candle yang menembus level CISD |
| Stop loss | Puncak rangkaian candle bullish (swing high yang terbentuk saat menyapu ERL) | Dasar rangkaian candle bearish (swing low yang terbentuk saat menyapu ERL) |
| Target | `entry - 2 x risiko` | `entry + 2 x risiko` |

Risiko = |entry - stop loss|. Aturan lengkap ada di `alur-entry.md`.

## 5.4 Pseudocode (Sell)

```text
key_level = HTF key level valid (SIBI atau swing high)   # arah sell
cycle     = cycle dari pasangan HTF/LTF key level
q_masuk   = quarter tempat candle masuk area key level  # boleh lebih dari satu kali

mungkin = {Q1: [Q1-Q2], Q2: [Q1-Q2, Q2-Q3],
           Q3: [Q2-Q3, Q3-Q4], Q4: [Q3-Q4]}[q_masuk]

# SSMT sell: harga di quarter lebih baru menembus high quarter sebelumnya (sah sejak menembus, meski candle masih berjalan)
ssmt = SSMT terakhir (dalam 'mungkin') sebelum CISD terkonfirmasi

if key_level.valid and ssmt ada and candle sudah masuk key level:
    # pencarian CISD tanpa batas waktu, batal jika key_level invalid (FTM, iFVG, atau digantikan)
    cisd = cari -CISD sesuai cisd.md di LTF (terjadi setelah ssmt dan masuk key level)
    if cisd.terkonfirmasi:
        entry     = close candle konfirmasi
        stop_loss = puncak rangkaian candle bullish
        target    = entry - 2 * abs(entry - stop_loss)
        return 'SETUP TERKONFIRMASI'
    return 'ASUMSI, BELUM TERKONFIRMASI'
return 'BELUM / TIDAK BERLAKU'
# Buy adalah kebalikan: BISI atau swing low, low quarter, +CISD.
```

---

# 6. IRL to ERL (Manipulation to Draw on Liquidity)

Konsep gerak harga: **manipulasi** adalah start harga, **draw on liquidity** adalah tujuan harga.

| Bentuk | Manipulasi (start) | Draw on liquidity (tujuan) | Kondisi |
|---|---|---|---|
| **IRL to ERL** | IRL (SIBI/BISI) | ERL (swing high/low) | Dasar |
| **ERL to IRL** | ERL | IRL | Kebalikan |
| **ERL to ERL** | ERL | ERL | IRL **ditembus** (seperti FTM, berbasis close body, padanannya iFVG), atau tidak ada IRL sehingga langsung ke ERL |

- Konsep ini **tidak mengubah** aturan entry, stop loss, dan target RR 1:2.
- IRL to IRL tidak didefinisikan.

---

# 7. Contoh dari Chart (level dan waktu perkiraan)

## 7.1 Weekly cycle, sell (Gold 1H)

| Elemen | Di chart |
|---|---|
| Cycle | Weekly (Daily → 1H), Q1 Senin sampai Q4 Kamis |
| HTF key level | D SWH (swing high Daily), arah sell |
| SSMT | Weekly Cycle SSMT Q2-Q3 (high Rabu menembus high Selasa) |
| CISD | 1H -CISD model 2: swing high 1H sudah FTM dan ada iFVG di rangkaian bullish |
| Setelah cycle | Harga turun hingga Jumat, di luar Weekly cycle |

## 7.2 90M cycle, buy (Gold 5m)

| Elemen | Di chart |
|---|---|
| Cycle | 90M (1H → 5m), blok 18:00-00:00, Q1 18:00-19:30, Q2 19:30-21:00, Q3 21:00-22:30, Q4 22:30-00:00 |
| HTF key level | 1H SWL (swing low), arah buy |
| SSMT | 90M Cycle SSMT Q2-Q3 (low Q3 menembus 5m SWL yang menjadi low Q2) |
| CISD | 5m +CISD model 2: swing low 5m FTM dan ada 5m iFVG di rangkaian bearish |

---

# 8. Panduan Output untuk AI

Saat mengevaluasi chart, jawab dengan urutan ini:

1. **Cycle**, HTF, dan LTF yang dipakai (sebutkan sumbernya: dari label chart atau dari pengguna).
2. **Posisi quarter** sekarang pada cycle itu, dengan rentang waktunya.
3. **HTF key level**, jenisnya (IRL atau ERL), validitasnya, dan arah (sell atau buy).
4. **Quarter tempat candle masuk key level**, dan pasangan SSMT yang mungkin (tabel 4.3).
5. **SSMT**: pasangan yang terjadi, atau belum ada. Sebutkan high atau low yang ditembus.
6. **Status tiga lapis**: asumsi manipulasi, SSMT, atau CISD terkonfirmasi.
7. **CISD**: model (1, 2, atau 3) dan candle konfirmasi.
8. **Entry, stop loss, dan target RR 1:2** jika CISD terkonfirmasi.
9. **Status akhir**: terkonfirmasi, masih asumsi, belum, tidak berlaku, atau batal (misalnya HTF key level invalid sebelum CISD terkonfirmasi), beserta alasannya.

Aturan tambahan:

- Level dan waktu yang dibaca dari gambar adalah **perkiraan**. Katakan itu.
- Jika candle masih berjalan, katakan statusnya **belum final**. Swing baru terkonfirmasi setelah candle kanannya close.
- Close candle HTF sering tidak bisa dipastikan dari chart LTF. Tanyakan atau katakan asumsinya.
- Jika timeframe, cycle, atau elemen chart tidak terlihat atau tidak didefinisikan di dokumen, **tanyakan kepada pengguna**. Jangan menebak.
- Hasil analisis bukan nasihat keuangan.
