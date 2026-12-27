# README: Urutan Membaca Dokumen

Kumpulan dokumen ini mendefinisikan satu metode membaca chart candlestick: **key level**, **quarterly theory (SSMT)**, **CISD**, **time cycle**, dan **alur entry**. Dokumen saling merujuk, jadi **baca berurutan** seperti di bawah.

**Aturan utama untuk AI:**
- Gunakan hanya aturan yang ada di dokumen-dokumen ini. Jangan menambah aturan sendiri.
- Jika informasi yang dibutuhkan tidak ada di dokumen atau tidak terlihat di chart (misalnya timeframe atau cycle yang dipakai), **tanyakan kepada pengguna**. Jangan menebak.
- Semua level dan waktu yang dibaca dari gambar adalah perkiraan. Sebutkan itu kepada pengguna.
- Output ini bukan nasihat keuangan.

---

# Urutan Baca

| Urutan | File | Yang didefinisikan | Perlu dibaca lebih dulu |
|---|---|---|---|
| **1** | `key-level-irl.md` | **IRL**: SIBI (bearish FVG) dan BISI (bullish FVG), pembentukan, invalidasi, **iFVG** | Tidak ada |
| **2** | `key-level-erl.md` | **ERL**: swing high dan swing low, pembentukan, invalidasi, **FTM** | Tidak ada |
| **3** | `time-cycle.md` | **Time cycle**: penentu HTF dan LTF, jam mulai dan akhir tiap cycle | Tidak ada |
| **4** | `quarterly-theory.md` | **Quarterly theory**: pembagian 4 quarter tiap cycle, high/low quarter, **SSMT**, dan alur setup | 1, 2, 3 |
| **5** | `cisd.md` | **-CISD dan +CISD** di LTF, tiga model CISD (model 1, 2, dan 3) dengan key level ERL | 2 (dan 1 untuk iFVG) |
| **6** | `alur-entry.md` | **Alur lengkap** dari HTF ke entry, stop loss, dan target | 1 sampai 5 |

Dokumen 6 (`alur-entry.md`) menyatukan semuanya, jadi baca terakhir. `diagram.md` berisi diagram Mermaid dari dokumen-dokumen di atas.

---

# Gambaran Besar

```text
key-level-irl.md ──┐
                   ├─> quarterly-theory.md ──┐
key-level-erl.md ──┤                         │
                   ├─> cisd.md ──────────────┼─> alur-entry.md
time-cycle.md ─────┴─────────────────────────┘
```

**Alur setup singkat:**
1. **Time cycle** menentukan HTF dan LTF.
2. Di **HTF**, key level (ERL atau IRL) yang valid. Candle yang masuk area key level adalah **asumsi manipulasi**.
3. **SSMT** (quarterly theory): quarter yang lebih baru menembus high/low quarter sebelumnya, di dalam cycle. Asumsi mulai dikonfirmasi.
4. Cari **CISD** di LTF dengan key level ERL, yang terbentuk setelah SSMT dan setelah candle masuk area key level. Dikonfirmasi lagi.
5. **Entry** di close candle yang menembus level CISD, **stop loss** di swing yang terbentuk saat harga menyapu ERL, **target** RR 1:2.

---

# Istilah Singkat

| Istilah | Arti singkat |
|---|---|
| **IRL / ERL** | Internal / External Range Liquidity (jenis key level) |
| **SIBI / BISI** | Bearish FVG / bullish FVG (key level IRL) |
| **Swing high / swing low** | Key level ERL |
| **iFVG** | SIBI/BISI yang invalid karena close body di luar zona |
| **FTM** | Swing yang invalid karena close body di luar level (Failure to Manipulate) |
| **Quarter (Q1 sampai Q4)** | Empat bagian dari tiap time cycle |
| **SSMT** | Quarter yang lebih baru menembus high/low quarter sebelumnya (hanya pasangan berurutan: Q1-Q2, Q2-Q3, Q3-Q4) |
| **CISD** | Change in State of Delivery, konfirmasi entry di LTF |
| **CISD model 1 / 2 / 3** | Tiga cara memenuhi syarat key level ERL: swing valid dan terkena (1), swing FTM dengan iFVG (2), swing FTM tanpa iFVG yang dikonfirmasi swing berlawanan FTM (3) |
| **HTF / LTF** | High / low timeframe, ditentukan oleh time cycle |

Definisi lengkap ada di masing-masing dokumen.

---

# Aturan yang Berlaku di Semua Dokumen

- Key level dievaluasi **per timeframe**.
- Invalidasi **hanya** dari **close body**, bukan wick.
- Hanya key level **sejenis yang paling baru** yang bisa valid. Yang lama langsung invalid, dan itu **bukan** iFVG atau FTM.
- Invalid bersifat **permanen**.
- Di LTF, key level yang dipakai untuk CISD **wajib ERL**.
- **SSMT wajib di dalam cycle**. CISD dan entry tidak dibatasi quarter atau cycle.
- Time cycle dan quarterly theory adalah dua konsep berbeda: time cycle menentukan HTF dan LTF, quarterly theory membagi tiap cycle menjadi 4 quarter.

---

# Cari Jawaban di Mana

| Pertanyaan | Buka |
|---|---|
| Bagaimana FVG (SIBI/BISI) terbentuk dan kapan invalid? | `key-level-irl.md` |
| Bagaimana swing high/low terbentuk dan kapan invalid? | `key-level-erl.md` |
| Bagaimana tiap cycle dibagi menjadi quarter? | `quarterly-theory.md` |
| Apakah SSMT sudah terjadi dan pasangan mana yang berlaku? | `quarterly-theory.md` |
| Apakah -CISD atau +CISD sudah terkonfirmasi di LTF? | `cisd.md` |
| HTF dan LTF mana yang dipakai, dan di mana posisi waktunya? | `time-cycle.md` |
| Bagaimana entry, stop loss, dan target ditentukan? | `alur-entry.md` |
| Diagram alur | `diagram.md` |
| Evaluasi chart dari awal sampai akhir | Baca semuanya, mulai dari `alur-entry.md` sebagai kerangka |

---

# Catatan untuk Pembacaan Chart

- Elemen chart yang **tidak didefinisikan** di dokumen (misalnya panel indikator di bawah chart, garis horizontal tanpa label, atau garis putus-putus tanpa label) **diabaikan**. Jangan ditafsirkan.
- Setiap dokumen punya bagian **Panduan Output untuk AI**. Ikuti format jawaban di bagian itu.
- Jika candle masih berjalan, nyatakan bahwa statusnya belum final.
