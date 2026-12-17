# C2 Closure pada Key Level ERL (Swing High / Swing Low)

Dokumen ini mendefinisikan logika **C2 Closure** untuk key level **ERL (External Range Liquidity)**:

- **Swing Low** (Bagian A), sisi **bullish**
- **Swing High** (Bagian B), yang merupakan **kebalikan (mirror)** dari swing low (sisi **bearish**)

Gunakan dokumen ini sebagai aturan baku saat mengevaluasi chart candlestick. Jangan menambah aturan di luar dokumen ini. Definisi pembentukan dan invalidasi swing high/low ada di `key-level-erl.md`. Swing yang berasal dari C2 pada SIBI/BISI dijelaskan di `c2-closure-irl.md` dan di bagian A4 dan B4 dokumen ini.

**Konteks:** Setiap timeframe memiliki key level ERL-nya sendiri, jadi swing high/low diidentifikasi dan dievaluasi menggunakan candle dari timeframe yang sedang dianalisis. Selalu sebutkan timeframe yang dipakai saat mengevaluasi.

**Gambaran C2 closure pada ERL:** harga menyapu level swing dengan wick sambil menyapu high/low candle sebelumnya, ditolak, lalu close kembali di sisi semula dari level acuan.

**Konsep kunci:**

- Status C2 **tidak permanen**. C2 bisa **berpindah** ke candle berikutnya, atau **gugur**, selama swing belum invalid. C2 yang berlaku adalah C2 **terakhir** yang masih aktif.
- **Level acuan selalu berupa high/low dari 1 candle tepat sebelum candle yang sedang dievaluasi.** Acuan bukan level swing, dan berganti setiap candle.

---

# Istilah Umum

| Istilah | Definisi |
|---|---|
| **Level swing** | Low candle tengah (swing low) atau high candle tengah (swing high) pembentuk swing. Level ini juga batas invalidasi swing. |
| **Masuk key level** | Wick candle menyentuh atau melewati level swing. |
| **Level acuan (reference)** | **Low** (swing low) atau **high** (swing high) dari **1 candle tepat sebelum** candle yang sedang dievaluasi. Untuk candle pertama setelah candle kanan, acuannya adalah low/high candle kanan. |
| **Menyapu level** | Wick candle menyentuh atau melewati level. |
| **Close** | Harga penutupan candle (body close). Wick tidak dihitung sebagai close. |
| **C2** | Candle yang memenuhi semua syarat C2 Closure. |
| **C2 aktif** | C2 terakhir yang belum gugur. C2 aktif bisa berpindah ke candle lain atau gugur. |
| **FTM** (Failure to Manipulate) | Swing high/low yang invalid karena close di luar level. Lihat `key-level-erl.md`. |

Candle yang dievaluasi adalah candle **setelah candle kanan** pembentuk swing. Candle tengah dan candle kanan pembentuk swing tidak bisa menjadi C2.

---

# BAGIAN A: SWING LOW (Bullish)

## A1. Syarat C2 Closure

Sebuah candle disebut **C2** jika **semua** kondisi berikut terpenuhi:

1. Swing low **belum invalid** (belum ada close di bawah level swing low, dan belum terbentuk swing low baru).
2. Saat candle berjalan, **wick menyentuh atau melewati level swing low** (masuk key level).
3. Wick **menyentuh atau melewati level acuan**, yaitu **low candle tepat sebelumnya**.
4. **Close berada di atas level acuan.** Close yang tepat sama dengan level acuan **bukan C2**.

Intinya: harga menyapu level swing sambil menyapu low candle sebelumnya, ditolak, lalu close kembali di atas low candle sebelumnya.

Hal yang diperbolehkan:
- Wick boleh menembus jauh di bawah level swing low, selama close tidak di bawah level swing low.
- C2 tidak harus candle yang langsung setelah swing terbentuk. C2 bisa muncul beberapa candle kemudian, selama swing low belum invalid.

## A2. Evaluasi Setiap Candle

Evaluasi candle satu per satu, berurutan setelah candle kanan pembentuk swing, **dengan urutan pengecekan berikut**. Untuk setiap candle, acuan = low candle tepat sebelumnya.

| Urutan | Kondisi candle | Hasil |
|---|---|---|
| 1 | **Terbentuk swing low baru** (swing sejenis) setelah swing ini, dengan candle ini sebagai candle kanan swing baru | **SWING LOW INVALID.** Hentikan evaluasi. C2 aktif (jika ada) gugur. Tidak ada C2 lagi untuk swing ini. **Pengecualian:** jika candle tengah swing baru itu adalah C2 aktif, lihat bagian A4. |
| 2 | **Close di bawah level swing low** | **SWING LOW INVALID.** Hentikan evaluasi. C2 aktif (jika ada) gugur. Tidak ada C2 lagi untuk swing ini. |
| 3 | Low candle **tidak menyentuh level swing low**, atau **tidak menyentuh acuan** | **Diabaikan.** C2 aktif (jika ada) tetap. Acuan candle berikutnya = low candle ini. |
| 4 | Low menyentuh/melewati level swing low **dan** acuan, **dan** close di atas acuan | **C2 CLOSURE.** Candle ini menjadi C2 aktif. Jika sebelumnya sudah ada C2 aktif, status C2 **berpindah** ke candle ini. Acuan candle berikutnya = low candle ini. |
| 5 | Low menyentuh/melewati level swing low **dan** acuan, tetapi close **tidak di atas acuan** (di bawah atau sama dengan acuan) dan tidak di bawah level swing low | **Bukan C2.** Swing masih valid. C2 aktif (jika ada) tetap. Acuan candle berikutnya = low candle ini. |

## A3. Pseudocode (Swing Low)

```text
swing_low = level swing low
prev      = right_candle        # candle tepat sebelum candle yang dievaluasi
c2        = None                # sudah terisi jika swing ini berasal dari C2 pada BISI (bagian A4)

for candle in candles_after(right_candle):
    reference = prev.low        # acuan = low candle tepat sebelumnya

    if new_swing_low_formed(candle):      # candle ini = candle kanan dari swing low baru
        if c2 is middle_candle_of_new_swing:
            swing_low = c2.low            # C2 aktif menjadi swing baru, evaluasi pindah ke swing baru
            prev = candle                 # candle kanan swing baru
            continue
        c2 = None
        return "SWING LOW INVALID (digantikan swing low baru)"

    if candle.close < swing_low:
        c2 = None
        return "SWING LOW INVALID"

    if candle.low > swing_low or candle.low > reference:
        prev = candle
        continue                          # tidak menyentuh swing / acuan, diabaikan (c2 tetap)

    if candle.close > reference:
        c2 = candle                       # C2 baru / C2 berpindah ke candle ini
        prev = candle
        continue

    prev = candle                         # menyentuh swing dan acuan, close tidak di atas acuan:
    continue                              # bukan C2, c2 aktif tetap

if c2 is not None:
    return "C2 CLOSURE aktif di candle " + c2
return "BELUM ADA C2 (swing low masih valid)"
```

## A4. Swing Low yang Berasal dari C2 pada BISI

Jika C2 aktif pada BISI menjadi swing low (lihat `c2-closure-irl.md`, bagian B4), atau C2 aktif pada swing low menjadi swing low baru:

- Candle C2 itu adalah **candle tengah** swing, dan **tetap menjadi C2 aktif**.
- Level swing = low candle C2 itu. Evaluasi dimulai dari candle setelah candle kanan swing, dengan acuan low candle kanan itu.
- Candle yang low-nya tidak menyentuh level swing **diabaikan**, dan C2 aktif tetap.
- C2 aktif berpindah ke candle berikutnya yang memenuhi syarat C2 pada swing ini (syarat A1).

## A5. Contoh Kasus (Swing Low)

Swing low dengan level `S` = 100, dan low candle kanan = 103. Semua angka adalah contoh.

- **Kasus A, C2 langsung:** Candle setelah candle kanan punya low 99 (menyentuh `S` dan melewati acuan 103), close 105. **Hasil: C2 Closure.**
- **Kasus B, candle tidak menyentuh level lalu C2:** Candle 4 low 106 dan candle 5 low 105 tidak menyentuh `S` (diabaikan). Candle 6 low 99 dan close 107. Acuan candle 6 = low candle 5 (105), close 107 di atasnya. **Hasil: Candle 6 adalah C2 Closure.**
- **Kasus C, invalidasi:** Candle turun dan close 98, di bawah `S`. **Hasil: Swing low invalid, tidak ada C2.**
- **Kasus D, invalidasi lalu candle naik kembali:** Candle X close di bawah `S` (swing low invalid). Candle berikutnya naik kembali dan close di atas `S`. **Hasil: Bukan C2 Closure**, karena swing low sudah invalid sebelum candle tersebut terbentuk.
- **Kasus E, menyentuh tetapi close tidak di atas acuan:** Candle 4 low 99 dan close 102. Acuan 103, close 102 tidak di atasnya, dan tidak di bawah `S`. **Hasil: Bukan C2, swing low masih valid.** Acuan candle 5 = low candle 4 (99).
- **Kasus F, C2 berpindah:** Candle X adalah C2 (low 99, close 105). Candle Y low 98 dan close 103. Acuan candle Y = low X (99), close 103 di atasnya, dan tidak di bawah `S`. **Hasil: Status C2 berpindah dari candle X ke candle Y.** (X bukan swing low karena Y lebih rendah.)
- **Kasus G, C2 menjadi swing low baru:** Candle X adalah C2 (low 99, close 105), dengan candle sebelum X berlow 103. Candle Y low 101, lebih tinggi dari X, sehingga X menjadi swing low baru. **Hasil: `S` digantikan, C2 aktif tetap di X, dan evaluasi beralih ke swing low baru (level 99).** Candle Z low 100,5 tidak menyentuh 99, jadi diabaikan.
- **Kasus H, C2 gugur:** Candle X adalah C2. Candle berikutnya close di bawah `S`. **Hasil: C2 candle X gugur dan swing low invalid.**
- **Kasus I, digantikan swing low baru:** Setelah swing low ini, terbentuk swing low baru yang candle tengahnya bukan C2 aktif. **Hasil: swing low lama langsung invalid sejak swing low baru terbentuk**, tanpa menunggu close di bawah `S`. C2 aktif pada swing lama (jika ada) gugur. Ini bukan FTM, hanya invalid dan diabaikan. Yang dievaluasi selanjutnya adalah swing low baru.

---

# BAGIAN B: SWING HIGH (Bearish)

Kebalikan dari swing low.

## B1. Syarat C2 Closure

Sebuah candle disebut **C2** jika **semua** kondisi berikut terpenuhi:

1. Swing high **belum invalid** (belum ada close di atas level swing high, dan belum terbentuk swing high baru).
2. Saat candle berjalan, **wick menyentuh atau melewati level swing high** (masuk key level).
3. Wick **menyentuh atau melewati level acuan**, yaitu **high candle tepat sebelumnya**.
4. **Close berada di bawah level acuan.** Close yang tepat sama dengan level acuan **bukan C2**.

Intinya: harga menyapu level swing sambil menyapu high candle sebelumnya, ditolak, lalu close kembali di bawah high candle sebelumnya.

Hal yang diperbolehkan:
- Wick boleh menembus jauh di atas level swing high, selama close tidak di atas level swing high.
- C2 tidak harus candle yang langsung setelah swing terbentuk. C2 bisa muncul beberapa candle kemudian, selama swing high belum invalid.

## B2. Evaluasi Setiap Candle

Untuk setiap candle, acuan = high candle tepat sebelumnya.

| Urutan | Kondisi candle | Hasil |
|---|---|---|
| 1 | **Terbentuk swing high baru** (swing sejenis) setelah swing ini, dengan candle ini sebagai candle kanan swing baru | **SWING HIGH INVALID.** Hentikan evaluasi. C2 aktif (jika ada) gugur. Tidak ada C2 lagi untuk swing ini. **Pengecualian:** jika candle tengah swing baru itu adalah C2 aktif, lihat bagian B4. |
| 2 | **Close di atas level swing high** | **SWING HIGH INVALID.** Hentikan evaluasi. C2 aktif (jika ada) gugur. Tidak ada C2 lagi untuk swing ini. |
| 3 | High candle **tidak menyentuh level swing high**, atau **tidak menyentuh acuan** | **Diabaikan.** C2 aktif (jika ada) tetap. Acuan candle berikutnya = high candle ini. |
| 4 | High menyentuh/melewati level swing high **dan** acuan, **dan** close di bawah acuan | **C2 CLOSURE.** Candle ini menjadi C2 aktif. Jika sebelumnya sudah ada C2 aktif, status C2 **berpindah** ke candle ini. Acuan candle berikutnya = high candle ini. |
| 5 | High menyentuh/melewati level swing high **dan** acuan, tetapi close **tidak di bawah acuan** (di atas atau sama dengan acuan) dan tidak di atas level swing high | **Bukan C2.** Swing masih valid. C2 aktif (jika ada) tetap. Acuan candle berikutnya = high candle ini. |

## B3. Pseudocode (Swing High)

```text
swing_high = level swing high
prev       = right_candle       # candle tepat sebelum candle yang dievaluasi
c2         = None               # sudah terisi jika swing ini berasal dari C2 pada SIBI (bagian B4)

for candle in candles_after(right_candle):
    reference = prev.high       # acuan = high candle tepat sebelumnya

    if new_swing_high_formed(candle):     # candle ini = candle kanan dari swing high baru
        if c2 is middle_candle_of_new_swing:
            swing_high = c2.high          # C2 aktif menjadi swing baru, evaluasi pindah ke swing baru
            prev = candle                 # candle kanan swing baru
            continue
        c2 = None
        return "SWING HIGH INVALID (digantikan swing high baru)"

    if candle.close > swing_high:
        c2 = None
        return "SWING HIGH INVALID"

    if candle.high < swing_high or candle.high < reference:
        prev = candle
        continue                          # tidak menyentuh swing / acuan, diabaikan (c2 tetap)

    if candle.close < reference:
        c2 = candle                       # C2 baru / C2 berpindah ke candle ini
        prev = candle
        continue

    prev = candle                         # menyentuh swing dan acuan, close tidak di bawah acuan:
    continue                              # bukan C2, c2 aktif tetap

if c2 is not None:
    return "C2 CLOSURE aktif di candle " + c2
return "BELUM ADA C2 (swing high masih valid)"
```

## B4. Swing High yang Berasal dari C2 pada SIBI

Jika C2 aktif pada SIBI menjadi swing high (lihat `c2-closure-irl.md`, bagian A4), atau C2 aktif pada swing high menjadi swing high baru:

- Candle C2 itu adalah **candle tengah** swing, dan **tetap menjadi C2 aktif**.
- Level swing = high candle C2 itu. Evaluasi dimulai dari candle setelah candle kanan swing, dengan acuan high candle kanan itu.
- Candle yang high-nya tidak menyentuh level swing **diabaikan**, dan C2 aktif tetap.
- C2 aktif berpindah ke candle berikutnya yang memenuhi syarat C2 pada swing ini (syarat B1).

## B5. Contoh Kasus (Swing High)

Swing high dengan level `S` = 100, dan high candle kanan = 97. Semua angka adalah contoh.

- **Kasus A, C2 langsung:** Candle setelah candle kanan punya high 101 (menyentuh `S` dan melewati acuan 97), close 95. **Hasil: C2 Closure.**
- **Kasus B, candle tidak menyentuh level lalu C2:** Candle 4 high 94 dan candle 5 high 95 tidak menyentuh `S` (diabaikan). Candle 6 high 102 dan close 93. Acuan candle 6 = high candle 5 (95), close 93 di bawahnya. **Hasil: Candle 6 adalah C2 Closure.**
- **Kasus C, invalidasi:** Candle naik dan close 101, di atas `S`. **Hasil: Swing high invalid, tidak ada C2.**
- **Kasus D, invalidasi lalu candle turun kembali:** Candle X close di atas `S` (swing high invalid). Candle berikutnya turun kembali dan close di bawah `S`. **Hasil: Bukan C2 Closure**, karena swing high sudah invalid sebelum candle tersebut terbentuk.
- **Kasus E, menyentuh tetapi close tidak di bawah acuan:** Candle 4 high 101 dan close 98. Acuan 97, close 98 tidak di bawahnya, dan tidak di atas `S`. **Hasil: Bukan C2, swing high masih valid.** Acuan candle 5 = high candle 4 (101).
- **Kasus F, C2 berpindah:** Candle X adalah C2 (high 101, close 95). Candle Y high 102 dan close 99. Acuan candle Y = high X (101), close 99 di bawahnya, dan tidak di atas `S`. **Hasil: Status C2 berpindah dari candle X ke candle Y.** (X bukan swing high karena Y lebih tinggi.)
- **Kasus G, C2 menjadi swing high baru:** Candle X adalah C2 (high 101, close 95), dengan candle sebelum X berhigh 97. Candle Y high 99, lebih rendah dari X, sehingga X menjadi swing high baru. **Hasil: `S` digantikan, C2 aktif tetap di X, dan evaluasi beralih ke swing high baru (level 101).** Candle Z high 100,5 tidak menyentuh 101, jadi diabaikan.
- **Kasus H, C2 gugur:** Candle X adalah C2. Candle berikutnya close di atas `S`. **Hasil: C2 candle X gugur dan swing high invalid.**
- **Kasus I, digantikan swing high baru:** Setelah swing high ini, terbentuk swing high baru yang candle tengahnya bukan C2 aktif (misalnya swing high di candle 7, lalu swing high di candle 9). **Hasil: swing high lama langsung invalid sejak swing high baru terbentuk**, tanpa menunggu close di atas `S`. C2 aktif pada swing lama (jika ada) gugur. Ini bukan FTM, hanya invalid dan diabaikan. Yang dievaluasi selanjutnya adalah swing high baru.

---

# Perbandingan Swing Low vs Swing High

| Komponen | Swing Low (bullish) | Swing High (bearish) |
|---|---|---|
| Level swing | Low candle tengah | High candle tengah |
| Level acuan | Low candle tepat sebelumnya (candle pertama: low candle kanan) | High candle tepat sebelumnya (candle pertama: high candle kanan) |
| Wick harus | Turun menyentuh/melewati level swing **dan** acuan | Naik menyentuh/melewati level swing **dan** acuan |
| Close C2 | **Di atas** acuan | **Di bawah** acuan |
| C2 berpindah | Menyentuh swing dan acuan, close di atas acuan | Menyentuh swing dan acuan, close di bawah acuan |
| Menyentuh tetapi close tidak di sisi penolakan (swing masih valid) | Bukan C2, C2 aktif tetap | Bukan C2, C2 aktif tetap |
| Swing invalid (C2 aktif gugur) | Close **di bawah** level swing low | Close **di atas** level swing high |
| Invalid juga jika (C2 aktif gugur) | Terbentuk **swing low baru** (kecuali candle tengahnya adalah C2 aktif) | Terbentuk **swing high baru** (kecuali candle tengahnya adalah C2 aktif) |

# Aturan Penting

- Invalidasi **hanya** berdasarkan **close**, bukan wick.
- C2 menggunakan **wick** untuk menyapu level swing dan acuan, dan **close** untuk penolakan.
- **Level acuan selalu low/high 1 candle tepat sebelum candle yang dievaluasi.**
- Status C2 **bisa berpindah** ke candle berikutnya yang menyentuh level swing dan acuan, dan close di sisi penolakan.
- Status C2 **gugur** saat swing invalid (close di luar level swing, atau digantikan swing sejenis baru yang candle tengahnya bukan C2 aktif).
- Candle yang tidak menyentuh level swing atau tidak menyentuh acuan **diabaikan**, tidak mengubah apa pun (C2 aktif tetap).
- Jika candle tengah swing baru adalah C2 aktif, C2 aktif tetap dan evaluasi beralih ke swing baru tersebut.
- Swing juga **langsung invalid** saat terbentuk swing sejenis yang baru (swing high baru untuk swing high, swing low baru untuk swing low) di timeframe yang sama, tanpa menunggu close di luar level. Saat itu C2 aktif (jika ada) gugur, kecuali pada pengecualian di atas. Invalid bersifat **permanen**, dan hanya swing sejenis yang paling baru yang bisa valid.
- Evaluasi dimulai dari candle setelah candle kanan pembentuk swing, satu per satu secara berurutan.

# Panduan Output untuk AI

1. **Timeframe dan jenis swing**: sebutkan timeframe chart, lalu swing high atau swing low. Jika timeframe tidak terlihat di chart, tanyakan kepada pengguna.
2. **Identifikasi swing**: sebutkan candle tengahnya, candle kanannya, dan levelnya. Jika swing berasal dari C2 pada SIBI/BISI, sebutkan juga.
3. **Evaluasi per candle**: untuk tiap candle setelah candle kanan, sebutkan acuan (high/low candle sebelumnya), kondisi (menyentuh level swing dan acuan atau tidak, posisi close), dan hasilnya (diabaikan / C2 terbentuk atau berpindah / bukan C2 / invalid / evaluasi beralih ke swing baru).
4. **Status akhir**: salah satu dari:
   - `C2 CLOSURE aktif` (sebutkan candle C2 aktif)
   - `SWING INVALID` (sebutkan candle yang membuatnya invalid, atau swing sejenis baru yang menggantikannya)
   - `Swing masih valid, belum ada C2` (sebutkan level swing, acuan saat ini, dan batas invalidasi)
5. Jika candle masih berjalan (belum close), nyatakan bahwa status belum final karena close belum terbentuk. Karena C2 bisa berpindah atau gugur, status C2 aktif juga bersifat sementara sampai candle berikutnya dievaluasi.
6. Jika data di chart tidak terbaca jelas, sebutkan nilai yang diperkirakan dan beri tahu bahwa itu perkiraan.
