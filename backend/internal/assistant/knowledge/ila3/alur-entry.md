# Alur Entry: dari HTF ke LTF

Dokumen ini mendefinisikan alur lengkap dari **konteks HTF (High Timeframe)** sampai **entry di LTF (Low Timeframe)**, termasuk aturan entry, stop loss, dan target. Alur ini memakai **quarterly theory**: HTF key level, lalu SSMT, lalu CISD.

Gunakan dokumen ini sebagai aturan baku saat mengevaluasi chart candlestick. Jangan menambah aturan di luar dokumen ini. Dokumen ini merujuk ke dokumen lain tanpa menyalin isinya:

| Dokumen | Isi |
|---|---|
| `key-level-irl.md` | SIBI/BISI: pembentukan, invalidasi, iFVG |
| `key-level-erl.md` | Swing high/low: pembentukan, invalidasi, FTM |
| `quarterly-theory.md` | Pembagian quarter, high/low quarter, dan SSMT |
| `cisd.md` | -CISD dan +CISD di LTF |
| `time-cycle.md` | Time cycle: penentu HTF dan LTF yang dipakai |

---

# Ringkasan Alur

| Tahap | Isi |
|---|---|
| **1. HTF, key level** | Key level **ERL atau IRL** yang **valid**. Menentukan arah dan cycle. Candle masuk area key level = **asumsi manipulasi**. |
| **2. SSMT** | Quarter yang lebih baru menembus high/low quarter sebelumnya, di **dalam cycle**. Asumsi manipulasi **mulai dikonfirmasi**. |
| **3. LTF, CISD** | Cari **CISD** dengan key level **wajib ERL**, yang terbentuk **setelah** SSMT dan setelah candle masuk area key level. Manipulasi **dikonfirmasi lagi**. |
| **4. Entry** | Di **close candle** yang menembus level CISD. |
| **5. Stop loss** | Di swing high/low yang terbentuk saat harga menyapu ERL. |
| **6. Target** | **RR 1:2**. |

---

# Pasangan Timeframe HTF ke LTF

Setiap HTF punya LTF pasangannya. Konteks HTF dibaca di HTF, dan entry dicari di LTF pasangannya.

HTF dan LTF yang dipakai ditentukan oleh **time cycle** yang dipilih (lihat `time-cycle.md`). Cycle tidak dipilih terpisah dari key level: cycle mengikuti pasangan HTF dan LTF key level.

| HTF | LTF | Cycle |
|---|---|---|
| Quarterly | Weekly | Yearly |
| Monthly | Daily | Quarterly |
| Weekly | 4H | Monthly |
| Daily | 1H | Weekly |
| 4H | 15m | Daily |
| 1H | 5m | 90M |
| 15m | 1m | Micro |

- Contoh: HTF 4H berarti entry dicari di 15m (Daily cycle), dan HTF Daily berarti entry dicari di 1H (Weekly cycle).
- Jika HTF chart tidak ada di tabel ini, tanyakan kepada pengguna. Jangan menebak LTF-nya.

---

# 1. HTF: Key Level

- Konteks HTF boleh dari **ERL** (swing high atau swing low) **atau IRL** (SIBI atau BISI).
- Key level harus **valid** (sesuai `key-level-irl.md` atau `key-level-erl.md`), dan harus masih valid saat SSMT terjadi sampai CISD terkonfirmasi.
- Jika key level menjadi invalid (FTM, iFVG, atau digantikan key level sejenis yang lebih baru) sebelum CISD terkonfirmasi, pencarian CISD **langsung batal**.
- Candle yang **masuk area key level** (wick atau body) baru berstatus **asumsi manipulasi**. Jangan menyebut setup valid hanya karena candle sudah masuk key level.

# 2. SSMT

Aturan lengkap SSMT ada di `quarterly-theory.md`. Ringkasan:

- SSMT terjadi ketika high atau low quarter yang lebih baru menembus high atau low quarter sebelumnya, **wick atau body**. SSMT sah **sejak harga melewati** levelnya (menyentuh tepat di level belum cukup), meskipun candle LTF yang melewatinya masih berjalan.
- Hanya pasangan **berurutan**: Q1-Q2, Q2-Q3, Q3-Q4.
- Arah: key level **swing high atau SIBI** melihat **high** (sell), key level **swing low atau BISI** melihat **low** (buy).
- Pasangan SSMT yang mungkin ditentukan oleh quarter tempat candle masuk area key level (Q1: Q1-Q2, Q2: Q1-Q2 atau Q2-Q3, Q3: Q2-Q3 atau Q3-Q4, Q4: Q3-Q4). Quarter itu ditentukan dari waktu open candle LTF yang pertama kali menyentuh area key level.
- SSMT harus terjadi **di dalam cycle** (lihat `time-cycle.md`).
- Urutan SSMT dan masuknya candle ke area key level **bebas**: mana saja boleh lebih dulu, atau di candle yang sama.
- Jika ada beberapa SSMT sebelum CISD terkonfirmasi, yang dipakai adalah **SSMT terakhir**.

# 3. Arah Setup

| Key level HTF | Arah | CISD yang dicari di LTF |
|---|---|---|
| **Swing high** atau **SIBI** | Bearish (short) | **-CISD** |
| **Swing low** atau **BISI** | Bullish (long) | **+CISD** |

# 4. LTF: Mencari CISD

- CISD dicari di LTF dan harus terbentuk **setelah** SSMT dan setelah candle masuk area key level HTF.
- CISD **tidak dibatasi quarter atau cycle**. Jika setup CISD melewati batas quarter atau cycle, tidak masalah.
- Pencarian CISD **tidak punya batas waktu**. Pencarian berakhir hanya saat HTF key level menjadi invalid (FTM, iFVG, atau digantikan key level sejenis yang lebih baru), dan setup batal. SSMT baru tidak mengakhiri pencarian, tetapi SSMT yang dipakai selalu yang terakhir sebelum CISD terkonfirmasi.
- Setelah CISD terkonfirmasi, **tidak ada CISD searah berikutnya** yang dipakai sampai harga **kembali masuk area HTF key level** dan terbentuk **SSMT baru**. Urutannya sama seperti awal: masuk key level, lalu SSMT baru, lalu CISD. Contoh: key level bullish, SSMT Q1-Q2, +CISD di Q2, maka +CISD berikutnya (misalnya di Q4) baru dipakai setelah harga mengulang ke key level dan terbentuk SSMT baru.
- LTF yang dipakai mengikuti **pasangan timeframe** di tabel di atas.
- Penilaian CISD (tiga model: CISD model 1, model 2, dan model 3, serta konfirmasi body) mengikuti `cisd.md` saja.
- Di LTF key level yang dipakai **wajib ERL**. IRL tidak dipakai sebagai key level di LTF.
- Swing ERL di LTF boleh sudah terbentuk sebelum SSMT, selama masih swing terbaru dan memenuhi syarat `cisd.md`.

# 5. Entry, Stop Loss, dan Target

## Entry
- Entry di **close candle yang menembus level CISD**, yaitu candle konfirmasi.
- Entry boleh **langsung** saat CISD terkonfirmasi, selama HTF key level masih valid saat itu. Tidak perlu menunggu candle HTF yang menyentuh key level close.
- Jika setelah entry candle HTF close di luar level key level (FTM atau iFVG), **dibiarkan saja** karena posisi sudah entry. Pembatalan hanya berlaku sebelum CISD terkonfirmasi.

## Stop Loss (Invalidation)

| Arah | Letak stop loss |
|---|---|
| **Short (-CISD)** | Di **swing high yang terbentuk saat harga menyapu ERL**, yaitu **puncak rangkaian candle bullish**. |
| **Long (+CISD)** | Di **swing low yang terbentuk saat harga menyapu ERL**, yaitu **dasar rangkaian candle bearish**. |

## Target
- Target = **RR 1:2** (reward dua kali risiko).

```text
risiko = |entry - stop_loss|

# Short
target = entry - 2 * risiko

# Long
target = entry + 2 * risiko
```

Contoh (short, Gold 15m, angka dari chart): entry ~3.839,93, stop loss ~3.858,28, risiko ~18,35, target ~3.803,24 (jarak ~36,69, yaitu dua kali risiko).

---

# Contoh Alur Lengkap

**Bearish, Weekly cycle (Gold, HTF Daily, LTF 1H):**

1. **HTF Daily:** swing high Daily valid (D SWH), arah sell. Candle masuk area key level di Q3 (Rabu).
2. **SSMT:** high Rabu (Q3) menembus high Selasa (Q2), jadi **Weekly Cycle SSMT Q2-Q3**, di dalam cycle.
3. **LTF 1H:** swing high 1H sudah FTM dan ada iFVG di rangkaian candle bullish, jadi **-CISD model 2**. Konfirmasi dengan body candle bearish yang close di bawah open candle bullish pertama.
4. **Entry** di close candle yang menembus. **Stop loss** di puncak rangkaian naik. **Target** RR 1:2.

**Bullish, 90M cycle (Gold, HTF 1H, LTF 5m):**

1. **HTF 1H:** swing low 1H valid (1H SWL), arah buy.
2. **SSMT:** low Q3 menembus low Q2, jadi **90M Cycle SSMT Q2-Q3**.
3. **LTF 5m:** swing low 5m FTM dan ada 5m iFVG di rangkaian candle bearish, jadi **+CISD model 2**.
4. **Entry** di close candle yang menembus, **stop loss** di dasar rangkaian turun, **target** RR 1:2.

Alur bullish adalah kebalikan dari bearish: key level swing low atau BISI, SSMT melihat low, +CISD di LTF dengan swing low, stop loss di dasar rangkaian turun, dan target RR 1:2.

---

# Aturan Penting

- Urutan setup: **HTF key level, lalu SSMT, lalu CISD**.
- **SSMT wajib di dalam cycle.** CISD dan entry **tidak dibatasi** quarter atau cycle.
- Setup yang sudah berjalan saat cycle berakhir dibiarkan saja.
- Konteks HTF boleh **ERL atau IRL**, key level di LTF untuk CISD **wajib ERL**.
- Key level harus **valid saat SSMT terjadi dan sampai CISD terkonfirmasi**. Jika invalid sebelum itu, pencarian CISD langsung batal.
- Aturan key level berlaku penuh di semua timeframe: invalid hanya karena **close body**, hanya key level sejenis yang **paling baru** yang bisa valid, dan invalid bersifat permanen.
- Konfirmasi dan entry memakai **close body**, bukan wick.

# Panduan Output untuk AI

1. **Timeframe**: sebutkan HTF, LTF, dan cycle-nya (cycle mengikuti pasangan di tabel). Jika timeframe tidak terlihat di chart, tanyakan kepada pengguna.
2. **HTF**: sebutkan key level (ERL atau IRL), statusnya, dan quarter tempat candle masuk area key level.
3. **SSMT**: sebutkan pasangan SSMT yang terjadi (atau belum ada), high atau low yang ditembus, dan apakah berada di dalam cycle.
4. **Arah**: bearish atau bullish, mengikuti key level.
5. **LTF**: evaluasi CISD sesuai `cisd.md` (model 1, 2, atau 3, dan konfirmasi), yang terbentuk setelah SSMT dan masuk area key level.
6. **Rencana posisi** (jika CISD terkonfirmasi): sebutkan entry, stop loss, dan target RR 1:2 beserta hitungannya.
7. **Status akhir**: terkonfirmasi, masih asumsi (belum ada SSMT atau CISD), tidak berlaku, atau batal (HTF key level invalid sebelum CISD terkonfirmasi), beserta alasannya.
8. Jika candle masih berjalan (belum close), nyatakan bahwa status belum final.
9. Jika data di chart tidak terbaca jelas, sebutkan nilai yang diperkirakan dan beri tahu bahwa itu perkiraan.
