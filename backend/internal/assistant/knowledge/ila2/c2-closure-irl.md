# C2 Closure pada Key Level IRL (SIBI / BISI)

Dokumen ini mendefinisikan logika **C2 Closure** untuk key level **IRL (Internal Range Liquidity)**:

- **Bearish FVG / SIBI** (Bagian A)
- **Bullish FVG / BISI** (Bagian B), yang merupakan **kebalikan (mirror)** dari bearish

Gunakan dokumen ini sebagai aturan baku saat mengevaluasi chart candlestick. Jangan menambah aturan di luar dokumen ini. Definisi pembentukan dan invalidasi SIBI/BISI ada di `key-level-irl.md`. Jika C2 aktif menjadi swing high/low, evaluasi dilanjutkan dengan `c2-closure-erl.md` (lihat bagian A4 dan B4).

**Konteks:** Setiap timeframe memiliki key level IRL-nya sendiri, jadi SIBI/BISI diidentifikasi dan dievaluasi menggunakan candle dari timeframe yang sedang dianalisis. Selalu sebutkan timeframe yang dipakai saat mengevaluasi.

**Konsep kunci:**

- Status C2 **tidak permanen**. C2 bisa **berpindah** ke candle berikutnya, atau **gugur**, selama FVG belum invalid. C2 yang berlaku adalah C2 **terakhir** yang masih aktif.
- **Level acuan selalu berupa high/low dari 1 candle tepat sebelum candle yang sedang dievaluasi.** Acuan bukan level tetap, dan berganti setiap candle.

---

# Istilah Umum

| Istilah | Definisi |
|---|---|
| **FVG** | Fair Value Gap, gap harga dari 3 candle berurutan yang rentang harganya tidak bertemu karena candle 2 bergerak terlalu cepat. |
| **Zona FVG** | Area harga di dalam gap. |
| **Masuk key level** | Wick (atau body) candle masuk ke area zona FVG. Cukup lewat wick, body tidak harus masuk. |
| **Level acuan (reference)** | **High** (SIBI) atau **low** (BISI) dari **1 candle tepat sebelum** candle yang sedang dievaluasi. Untuk candle pertama setelah candle 3, acuannya adalah high/low candle 3. |
| **Close** | Harga penutupan candle (body close). Wick tidak dihitung sebagai close. |
| **C2** | Candle yang memenuhi semua syarat C2 Closure (lihat "Syarat C2 Closure" di tiap bagian). |
| **C2 aktif** | C2 terakhir yang belum gugur. C2 aktif bisa berpindah ke candle lain, gugur, atau menjadi swing high/low. |
| **iFVG** | FVG (SIBI/BISI) yang invalid karena close di luar batas zona. FVG yang invalid karena digantikan FVG sejenis baru bukan iFVG, hanya invalid dan diabaikan. Lihat `key-level-irl.md`. |

---

# BAGIAN A: BEARISH FVG / SIBI

## A1. Pembentukan FVG

1. Ambil 3 candle berurutan: candle 1, candle 2, candle 3.
2. Candle 2 bergerak turun cepat sehingga **low candle 1 > high candle 3** (tidak ada rentang harga yang bertemu).
3. Zona FVG:
   - Batas atas = **low candle 1**
   - Batas bawah = **high candle 3**
4. Acuan untuk candle pertama setelah candle 3 = **high candle 3**. Setelah itu acuan mengikuti high candle tepat sebelumnya.

```
        candle 1  candle 2  candle 3
low c1  ---------------------------  <- batas atas FVG (invalid bila close di atasnya)
          (zona FVG / area pink)
high c3 ---------------------------  <- batas bawah FVG = acuan candle pertama setelah candle 3
```

## A2. Syarat C2 Closure

Sebuah candle disebut **C2** jika **semua** kondisi berikut terpenuhi:

1. FVG **belum invalid** (belum ada close di atas batas atas FVG, dan belum terbentuk SIBI baru).
2. Saat candle berjalan, harga **masuk ke area FVG** (cukup lewat wick, body tidak harus masuk).
3. Wick **menyentuh atau melewati level acuan**, yaitu **high candle tepat sebelumnya**.
4. **Close berada di bawah level acuan.** Close yang tepat sama dengan level acuan **bukan C2**.

Intinya: harga menusuk naik ke dalam FVG sambil menyapu high candle sebelumnya, ditolak, lalu close kembali di bawah high candle sebelumnya.

Hal yang diperbolehkan:
- Wick boleh masuk jauh ke dalam zona FVG.
- Wick boleh menembus **melewati batas atas FVG**, selama close tetap di bawah level acuan.
- C2 tidak harus candle yang langsung setelah candle 3. C2 bisa muncul beberapa candle kemudian, selama FVG belum invalid.
- Body candle boleh seluruhnya berada di bawah zona FVG, selama wick-nya memenuhi syarat 2 dan 3.

## A3. Evaluasi Setiap Candle

Evaluasi candle satu per satu, berurutan setelah candle 3, **dengan urutan pengecekan berikut**. Untuk setiap candle, acuan = high candle tepat sebelumnya.

| Urutan | Kondisi candle | Hasil |
|---|---|---|
| 1 | **Terbentuk SIBI baru** (FVG sejenis) setelah FVG ini, dengan candle ini sebagai candle 3 FVG baru | **FVG INVALID.** Hentikan evaluasi. C2 aktif (jika ada) gugur. Tidak ada C2 lagi untuk FVG ini. |
| 2 | **Close di atas batas atas FVG** (low candle 1) | **FVG INVALID.** Hentikan evaluasi. C2 aktif (jika ada) gugur. Tidak ada C2 lagi untuk FVG ini. |
| 3 | Candle **tidak masuk area FVG**, atau **high tidak menyentuh acuan** | **Diabaikan.** C2 aktif (jika ada) tetap. Acuan candle berikutnya = high candle ini. |
| 4 | Masuk area FVG, high menyentuh/melewati acuan, **dan** close di bawah acuan | **C2 CLOSURE.** Candle ini menjadi C2 aktif. Jika sebelumnya sudah ada C2 aktif, status C2 **berpindah** ke candle ini. Acuan candle berikutnya = high candle ini. |
| 5 | Masuk area FVG, high menyentuh/melewati acuan, tetapi close **tidak di bawah acuan** (di atas atau sama dengan acuan), masih di dalam FVG (tidak di atas batas atas) | **Bukan C2.** C2 aktif (jika ada) **gugur**. Acuan candle berikutnya = high candle ini. FVG tetap hidup. |

## A4. C2 Aktif Menjadi Swing High

Jika C2 aktif adalah candle X, dan candle berikutnya punya **high lebih rendah dari high X** (candle sebelum X juga lebih rendah, sehingga X menjadi swing high menurut `key-level-erl.md`), maka:

- Candle X **tetap C2 closure** dan sekarang juga adalah **swing high**.
- Candle-candle setelahnya **dievaluasi terhadap swing high itu, bukan terhadap SIBI lagi**, mengikuti `c2-closure-erl.md` (Bagian B). Candle pertama yang dievaluasi adalah candle setelah candle kanan swing, dengan acuan high candle kanan itu.
- Candle yang high-nya tidak menyentuh level swing high (high X) **diabaikan**, dan C2 aktif tetap di X.
- C2 aktif berpindah ke candle berikutnya yang memenuhi syarat C2 pada swing high tersebut.

### Pseudocode (Bearish)

```text
upper  = low(candle1)           # batas atas FVG
bottom = high(candle3)          # batas bawah FVG
c2     = None
prev   = candle3                # candle tepat sebelum candle yang dievaluasi

for candle in candles_after(candle3):
    reference = prev.high       # acuan = high candle tepat sebelumnya

    if new_sibi_formed(candle):       # candle ini = candle 3 dari SIBI baru
        c2 = None
        return "FVG INVALID (digantikan SIBI baru)"

    if candle.close > upper:
        c2 = None
        return "FVG INVALID"

    if c2 is prev and candle.high < prev.high and is_swing_high(prev):
        # c2 menjadi swing high, candle ini = candle kanan swing
        return "C2 aktif di " + c2 + ", evaluasi beralih ke swing high c2 (c2-closure-erl.md)"

    if candle.high < bottom or candle.high < reference:
        prev = candle
        continue                      # tidak masuk FVG / tidak menyentuh acuan, diabaikan (c2 tetap)

    if candle.close < reference:
        c2 = candle                   # C2 baru / C2 berpindah ke candle ini
        prev = candle
        continue

    # masuk FVG dan menyentuh acuan, tetapi close tidak di bawah acuan (masih di dalam FVG)
    c2 = None                         # C2 aktif gugur
    prev = candle
    continue

if c2 is not None:
    return "C2 CLOSURE aktif di candle " + c2
return "BELUM ADA C2 (FVG masih hidup)"
```

## A5. Contoh Kasus (Bearish)

Zona FVG dengan batas atas `U` = 110 dan batas bawah `L` = 100 (high candle 3). Semua angka adalah contoh.

- **Kasus A, C2 langsung:** Candle 4 punya high 103 (masuk zona, melewati acuan 100), close 98. **Hasil: C2 Closure.**
- **Kasus B, candle tidak masuk zona lalu C2:** Candle 4 high 95 (tidak masuk zona, diabaikan, FVG tetap hidup). Candle 5 high 102 dan close 94. Acuan candle 5 = high candle 4 (95), bukan high candle 3. High 102 melewati 95, masuk zona, dan close 94 di bawah 95. **Hasil: Candle 5 adalah C2 Closure.**
- **Kasus C, acuan mengikuti candle sebelumnya:** Candle 4 high 103 dan close 101 (di atas acuan 100, masih di bawah `U`): bukan C2. Candle 5 high 105 dan close 102. Acuan candle 5 = high candle 4 (103), close 102 di bawahnya. **Hasil: Candle 5 adalah C2 Closure.**
- **Kasus D, invalidasi langsung:** Candle naik dan close di atas `U`. **Hasil: FVG invalid, tidak ada C2.**
- **Kasus E, invalidasi lalu candle turun kembali:** Candle X close di atas `U` (FVG invalid). Candle berikutnya turun kembali masuk zona FVG dan close di bawah acuan. **Hasil: Bukan C2 Closure**, karena FVG sudah invalid sebelum candle tersebut terbentuk.
- **Kasus F, wick menembus batas atas FVG:** Candle 4 high 115 (melewati `U`), close 98 (di bawah acuan 100). **Hasil: Tetap C2 Closure.** Invalidasi hanya dihitung dari close, bukan wick.
- **Kasus G, C2 berpindah:** Candle X adalah C2 (high 103, close 98). Candle Y high 106 dan close 102. Acuan candle Y = high X (103), close 102 di bawahnya. **Hasil: Status C2 berpindah dari candle X ke candle Y.** (X bukan swing high karena Y lebih tinggi.)
- **Kasus H, C2 gugur lalu C2 baru:**
  1. Candle X adalah C2 (high 103, close 98).
  2. Candle Y high 106 dan close 104: close tidak di bawah acuan (103) dan masih di bawah `U`. Candle Y bukan C2, **C2 candle X gugur**. Acuan candle berikutnya = 106. FVG tetap hidup.
  3. Candle Z high 108 dan close 105. Acuan candle Z = high Y (106), close 105 di bawahnya.
  **Hasil: Candle Z adalah C2 Closure aktif.**
  (Wick candle Y dan candle Z boleh melewati `U`, selama close tidak di atas `U`.)
- **Kasus I, digantikan SIBI baru:** Setelah SIBI ini, terbentuk SIBI baru (bisa berbagi candle dengan SIBI lama, atau terpisah beberapa candle). **Hasil: SIBI lama langsung invalid sejak SIBI baru terbentuk**, tanpa menunggu close di atas `U`. C2 aktif pada SIBI lama (jika ada) gugur. Yang dievaluasi selanjutnya adalah SIBI baru.
- **Kasus J, C2 menjadi swing high:** Candle 3 high 100. Candle 4 adalah C2 (high 105, close 98). Candle 5 high 103, lebih rendah dari candle 4, sehingga candle 4 menjadi swing high. Candle 6 high 102 tidak menyentuh level swing high (105). **Hasil: Candle 6 diabaikan, C2 aktif tetap di candle 4.** Evaluasi sudah terhadap swing high, bukan SIBI.
- **Kasus K, C2 berpindah pada swing high:** Lanjutan kasus J. Candle 7 high 106 (menyentuh level swing high 105) dan close 101. Acuan candle 7 = high candle 6 (102), close 101 di bawahnya. **Hasil: C2 aktif berpindah dari candle 4 ke candle 7.**

---

# BAGIAN B: BULLISH FVG / BISI

Bullish FVG / BISI adalah **kebalikan dari bearish FVG / SIBI**. Semua arah dibalik: high menjadi low, atas menjadi bawah, naik menjadi turun.

## B1. Pembentukan FVG

1. Ambil 3 candle berurutan: candle 1, candle 2, candle 3.
2. Candle 2 bergerak naik cepat sehingga **high candle 1 < low candle 3** (tidak ada rentang harga yang bertemu).
3. Zona FVG:
   - Batas bawah = **high candle 1**
   - Batas atas = **low candle 3**
4. Acuan untuk candle pertama setelah candle 3 = **low candle 3**. Setelah itu acuan mengikuti low candle tepat sebelumnya.

```
low c3  ---------------------------  <- batas atas FVG = acuan candle pertama setelah candle 3
          (zona FVG)
high c1 ---------------------------  <- batas bawah FVG (invalid bila close di bawahnya)
        candle 1  candle 2  candle 3
```

## B2. Syarat C2 Closure

Sebuah candle disebut **C2** jika **semua** kondisi berikut terpenuhi:

1. FVG **belum invalid** (belum ada close di bawah batas bawah FVG, dan belum terbentuk BISI baru).
2. Saat candle berjalan, harga **masuk ke area FVG** (cukup lewat wick, body tidak harus masuk).
3. Wick **menyentuh atau melewati level acuan**, yaitu **low candle tepat sebelumnya**.
4. **Close berada di atas level acuan.** Close yang tepat sama dengan level acuan **bukan C2**.

Intinya: harga menusuk turun ke dalam FVG sambil menyapu low candle sebelumnya, ditolak, lalu close kembali di atas low candle sebelumnya.

Hal yang diperbolehkan:
- Wick boleh masuk jauh ke dalam zona FVG.
- Wick boleh menembus **melewati batas bawah FVG**, selama close tetap di atas level acuan.
- C2 tidak harus candle yang langsung setelah candle 3. C2 bisa muncul beberapa candle kemudian, selama FVG belum invalid.
- Body candle boleh seluruhnya berada di atas zona FVG, selama wick-nya memenuhi syarat 2 dan 3.

## B3. Evaluasi Setiap Candle

Evaluasi candle satu per satu, berurutan setelah candle 3, **dengan urutan pengecekan berikut**. Untuk setiap candle, acuan = low candle tepat sebelumnya.

| Urutan | Kondisi candle | Hasil |
|---|---|---|
| 1 | **Terbentuk BISI baru** (FVG sejenis) setelah FVG ini, dengan candle ini sebagai candle 3 FVG baru | **FVG INVALID.** Hentikan evaluasi. C2 aktif (jika ada) gugur. Tidak ada C2 lagi untuk FVG ini. |
| 2 | **Close di bawah batas bawah FVG** (high candle 1) | **FVG INVALID.** Hentikan evaluasi. C2 aktif (jika ada) gugur. Tidak ada C2 lagi untuk FVG ini. |
| 3 | Candle **tidak masuk area FVG**, atau **low tidak menyentuh acuan** | **Diabaikan.** C2 aktif (jika ada) tetap. Acuan candle berikutnya = low candle ini. |
| 4 | Masuk area FVG, low menyentuh/melewati acuan, **dan** close di atas acuan | **C2 CLOSURE.** Candle ini menjadi C2 aktif. Jika sebelumnya sudah ada C2 aktif, status C2 **berpindah** ke candle ini. Acuan candle berikutnya = low candle ini. |
| 5 | Masuk area FVG, low menyentuh/melewati acuan, tetapi close **tidak di atas acuan** (di bawah atau sama dengan acuan), masih di dalam FVG (tidak di bawah batas bawah) | **Bukan C2.** C2 aktif (jika ada) **gugur**. Acuan candle berikutnya = low candle ini. FVG tetap hidup. |

## B4. C2 Aktif Menjadi Swing Low

Jika C2 aktif adalah candle X, dan candle berikutnya punya **low lebih tinggi dari low X** (candle sebelum X juga lebih tinggi, sehingga X menjadi swing low menurut `key-level-erl.md`), maka:

- Candle X **tetap C2 closure** dan sekarang juga adalah **swing low**.
- Candle-candle setelahnya **dievaluasi terhadap swing low itu, bukan terhadap BISI lagi**, mengikuti `c2-closure-erl.md` (Bagian A). Candle pertama yang dievaluasi adalah candle setelah candle kanan swing, dengan acuan low candle kanan itu.
- Candle yang low-nya tidak menyentuh level swing low (low X) **diabaikan**, dan C2 aktif tetap di X.
- C2 aktif berpindah ke candle berikutnya yang memenuhi syarat C2 pada swing low tersebut.

### Pseudocode (Bullish)

```text
lower  = high(candle1)          # batas bawah FVG
top    = low(candle3)           # batas atas FVG
c2     = None
prev   = candle3                # candle tepat sebelum candle yang dievaluasi

for candle in candles_after(candle3):
    reference = prev.low        # acuan = low candle tepat sebelumnya

    if new_bisi_formed(candle):       # candle ini = candle 3 dari BISI baru
        c2 = None
        return "FVG INVALID (digantikan BISI baru)"

    if candle.close < lower:
        c2 = None
        return "FVG INVALID"

    if c2 is prev and candle.low > prev.low and is_swing_low(prev):
        # c2 menjadi swing low, candle ini = candle kanan swing
        return "C2 aktif di " + c2 + ", evaluasi beralih ke swing low c2 (c2-closure-erl.md)"

    if candle.low > top or candle.low > reference:
        prev = candle
        continue                      # tidak masuk FVG / tidak menyentuh acuan, diabaikan (c2 tetap)

    if candle.close > reference:
        c2 = candle                   # C2 baru / C2 berpindah ke candle ini
        prev = candle
        continue

    # masuk FVG dan menyentuh acuan, tetapi close tidak di atas acuan (masih di dalam FVG)
    c2 = None                         # C2 aktif gugur
    prev = candle
    continue

if c2 is not None:
    return "C2 CLOSURE aktif di candle " + c2
return "BELUM ADA C2 (FVG masih hidup)"
```

## B5. Contoh Kasus (Bullish)

Zona FVG dengan batas bawah `D` = 90 dan batas atas `H` = 100 (low candle 3). Semua angka adalah contoh.

- **Kasus A, C2 langsung:** Candle 4 punya low 97 (masuk zona, melewati acuan 100), close 102. **Hasil: C2 Closure.**
- **Kasus B, candle tidak masuk zona lalu C2:** Candle 4 low 105 (tidak masuk zona, diabaikan, FVG tetap hidup). Candle 5 low 98 dan close 106. Acuan candle 5 = low candle 4 (105), bukan low candle 3. Low 98 melewati 105, masuk zona, dan close 106 di atas 105. **Hasil: Candle 5 adalah C2 Closure.**
- **Kasus C, acuan mengikuti candle sebelumnya:** Candle 4 low 97 dan close 99 (di bawah acuan 100, masih di atas `D`): bukan C2. Candle 5 low 95 dan close 98. Acuan candle 5 = low candle 4 (97), close 98 di atasnya. **Hasil: Candle 5 adalah C2 Closure.**
- **Kasus D, invalidasi langsung:** Candle turun dan close di bawah `D`. **Hasil: FVG invalid, tidak ada C2.**
- **Kasus E, invalidasi lalu candle naik kembali:** Candle X close di bawah `D` (FVG invalid). Candle berikutnya naik kembali masuk zona FVG dan close di atas acuan. **Hasil: Bukan C2 Closure**, karena FVG sudah invalid sebelum candle tersebut terbentuk.
- **Kasus F, wick menembus batas bawah FVG:** Candle 4 low 85 (melewati `D`), close 102 (di atas acuan 100). **Hasil: Tetap C2 Closure.** Invalidasi hanya dihitung dari close, bukan wick.
- **Kasus G, C2 berpindah:** Candle X adalah C2 (low 97, close 102). Candle Y low 94 dan close 98. Acuan candle Y = low X (97), close 98 di atasnya. **Hasil: Status C2 berpindah dari candle X ke candle Y.** (X bukan swing low karena Y lebih rendah.)
- **Kasus H, C2 gugur lalu C2 baru:**
  1. Candle X adalah C2 (low 97, close 102).
  2. Candle Y low 94 dan close 96: close tidak di atas acuan (97) dan masih di atas `D`. Candle Y bukan C2, **C2 candle X gugur**. Acuan candle berikutnya = 94. FVG tetap hidup.
  3. Candle Z low 92 dan close 95. Acuan candle Z = low Y (94), close 95 di atasnya.
  **Hasil: Candle Z adalah C2 Closure aktif.**
  (Wick candle Y dan candle Z boleh melewati `D`, selama close tidak di bawah `D`.)
- **Kasus I, digantikan BISI baru:** Setelah BISI ini, terbentuk BISI baru (bisa berbagi candle dengan BISI lama, atau terpisah beberapa candle). **Hasil: BISI lama langsung invalid sejak BISI baru terbentuk**, tanpa menunggu close di bawah `D`. C2 aktif pada BISI lama (jika ada) gugur. Yang dievaluasi selanjutnya adalah BISI baru.
- **Kasus J, C2 menjadi swing low:** Candle 3 low 100. Candle 4 adalah C2 (low 95, close 102). Candle 5 low 97, lebih tinggi dari candle 4, sehingga candle 4 menjadi swing low. Candle 6 low 98 tidak menyentuh level swing low (95). **Hasil: Candle 6 diabaikan, C2 aktif tetap di candle 4.** Evaluasi sudah terhadap swing low, bukan BISI.
- **Kasus K, C2 berpindah pada swing low:** Lanjutan kasus J. Candle 7 low 94 (menyentuh level swing low 95) dan close 99. Acuan candle 7 = low candle 6 (98), close 99 di atasnya. **Hasil: C2 aktif berpindah dari candle 4 ke candle 7.**

---

# Perbandingan Bearish vs Bullish

| Komponen | Bearish FVG / SIBI | Bullish FVG / BISI |
|---|---|---|
| Pembentukan | Low candle 1 > high candle 3 | High candle 1 < low candle 3 |
| Batas FVG untuk invalidasi | Batas atas = low candle 1 | Batas bawah = high candle 1 |
| Level acuan | High candle tepat sebelumnya (candle pertama: high candle 3) | Low candle tepat sebelumnya (candle pertama: low candle 3) |
| Wick harus | Masuk FVG dan naik menyentuh/melewati acuan | Masuk FVG dan turun menyentuh/melewati acuan |
| Close C2 | **Di bawah** acuan | **Di atas** acuan |
| C2 berpindah / C2 baru | Menyentuh acuan, close di bawahnya | Menyentuh acuan, close di atasnya |
| C2 gugur | Menyentuh acuan, close tidak di bawahnya (masih di dalam FVG) | Menyentuh acuan, close tidak di atasnya (masih di dalam FVG) |
| C2 menjadi swing | Candle berikutnya lebih rendah dari high C2, evaluasi beralih ke swing high | Candle berikutnya lebih tinggi dari low C2, evaluasi beralih ke swing low |
| FVG invalid | Close **di atas** batas atas | Close **di bawah** batas bawah |
| FVG invalid (kondisi lain) | Terbentuk **SIBI baru** | Terbentuk **BISI baru** |

---

# Aturan Penting (Berlaku untuk Keduanya)

- Invalidasi **hanya** berdasarkan **close**, bukan wick.
- Syarat C2 menggunakan **wick** untuk masuk FVG dan menyapu acuan, dan **close** untuk penolakan.
- **Level acuan selalu high/low 1 candle tepat sebelum candle yang dievaluasi.**
- Status C2 **bisa berpindah** ke candle berikutnya yang masuk FVG, menyentuh acuan, dan close di sisi penolakan.
- Status C2 **gugur** bila candle berikutnya masuk FVG dan menyentuh acuan tetapi close di sisi yang salah (masih di dalam FVG).
- Candle yang tidak masuk FVG atau tidak menyentuh acuan **diabaikan**, tidak mengubah status C2 aktif.
- Jika C2 aktif menjadi swing high/low, evaluasi selanjutnya terhadap swing tersebut (`c2-closure-erl.md`), bukan terhadap FVG lagi.
- Evaluasi selalu dimulai dari candle setelah candle 3, satu per satu secara berurutan.
- FVG juga **langsung invalid** saat terbentuk FVG sejenis yang baru (SIBI baru untuk SIBI, BISI baru untuk BISI) di timeframe yang sama, tanpa menunggu close di luar zona. Berlaku untuk FVG sejenis mana pun yang terbentuk setelahnya, baik berurutan maupun terpisah. Saat itu C2 aktif (jika ada) gugur.
- Invalid bersifat **permanen**. FVG lama tidak hidup kembali, meskipun FVG baru yang menggantikannya kemudian invalid. Jika ada beberapa FVG sejenis, hanya yang paling baru yang bisa valid.

---

# Panduan Output untuk AI

Saat diminta mengevaluasi chart, jawab dengan format berikut:

1. **Timeframe dan jenis FVG**: sebutkan timeframe chart, lalu jenis FVG: bearish (SIBI) atau bullish (BISI). Jika timeframe tidak terlihat di chart, tanyakan kepada pengguna.
2. **Identifikasi FVG**: sebutkan candle 1, 2, 3, batas atas, dan batas bawah.
3. **Acuan candle pertama**: sebutkan high/low candle 3.
4. **Evaluasi per candle**: untuk tiap candle setelah candle 3, sebutkan acuan (high/low candle sebelumnya), kondisi (masuk FVG atau tidak, menyentuh acuan atau tidak, posisi close), dan hasilnya (diabaikan / C2 terbentuk atau berpindah / C2 gugur / invalid / evaluasi beralih ke swing).
5. **Status akhir**: salah satu dari:
   - `C2 CLOSURE aktif` (sebutkan candle C2 aktif)
   - `C2 aktif menjadi swing high/low`, evaluasi selanjutnya memakai `c2-closure-erl.md`
   - `FVG INVALID` (sebutkan candle yang membuatnya invalid, atau FVG sejenis baru yang menggantikannya)
   - `FVG masih hidup, belum ada C2` (sebutkan acuan saat ini dan batas invalidasi)
6. Jika candle masih berjalan (belum close), nyatakan bahwa status belum final karena close belum terbentuk. Karena C2 bisa berpindah atau gugur, status C2 aktif juga bersifat sementara sampai candle berikutnya dievaluasi.
7. Jika data di chart tidak terbaca jelas, sebutkan nilai yang diperkirakan dan beri tahu bahwa itu perkiraan.
