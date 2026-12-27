# Diagram Mermaid

Kumpulan diagram dari dokumen-dokumen metode ini. Setiap diagram merujuk ke dokumen sumbernya. Jika ada perbedaan, **dokumen sumber yang berlaku**.

| No | Diagram | Sumber |
|---|---|---|
| 1 | Alur setup dari time cycle sampai entry | `alur-entry.md`, `time-cycle.md`, `quarterly-theory.md` |
| 2 | Jenis key level | `key-level-irl.md`, `key-level-erl.md` |
| 3 | Status key level: valid, iFVG, FTM, atau digantikan | `key-level-irl.md`, `key-level-erl.md` |
| 4 | Pasangan SSMT dan arah | `quarterly-theory.md` |
| 5 | Bearish CISD (-CISD) | `cisd.md` |
| 6 | Hierarki time cycle | `time-cycle.md` |

---

## 1. Alur setup dari time cycle sampai entry

```mermaid
flowchart TD
    A["Pilih time cycle<br/>Yearly sampai Micro"] --> B["Tentukan HTF dan LTF<br/>dari tabel time cycle"]
    B --> C["HTF: key level ERL atau IRL<br/>yang valid"]
    C --> D["Dua syarat, urutan bebas:<br/>1. Candle masuk area key level, asumsi manipulasi<br/>2. SSMT di dalam cycle, SSMT terakhir yang dipakai"]
    D --> E{"Kedua syarat terpenuhi<br/>dan key level masih valid saat SSMT?"}
    E -- "Belum" --> E1["Tunggu"]
    E -- "Tidak valid" --> X["Setup tidak berlaku"]
    E -- "Ya" --> G["Arah setup<br/>swing high atau SIBI = bearish, cari -CISD<br/>swing low atau BISI = bullish, cari +CISD"]
    G --> H["LTF: cari CISD setelah SSMT dan masuk key level<br/>key level wajib ERL, tidak dibatasi quarter atau cycle"]
    H --> I{"CISD terkonfirmasi?"}
    I -- "Belum" --> I2{"HTF key level<br/>masih valid?"}
    I2 -- "Ya" --> J["Tunggu<br/>tanpa batas waktu"]
    I2 -- "Tidak: FTM, iFVG,<br/>atau digantikan" --> X2["Pencarian CISD batal"]
    I -- "Ya" --> K["Entry di close candle<br/>yang menembus level CISD"]
    K --> L["Stop loss: swing yang terbentuk<br/>saat harga menyapu ERL"]
    L --> M["Target: RR 1:2"]
```

---

## 2. Jenis key level

```mermaid
flowchart LR
    KL["Key level<br/>dievaluasi per timeframe"] --> IRL["IRL<br/>Internal Range Liquidity"]
    KL --> ERL["ERL<br/>External Range Liquidity"]
    IRL --> SIBI["SIBI<br/>bearish FVG"]
    IRL --> BISI["BISI<br/>bullish FVG"]
    ERL --> SH["Swing high"]
    ERL --> SL["Swing low"]
    SIBI -. "invalid karena close" .-> IFVG["iFVG"]
    BISI -. "invalid karena close" .-> IFVG
    SH -. "invalid karena close" .-> FTM["FTM<br/>Failure to Manipulate"]
    SL -. "invalid karena close" .-> FTM
```

---

## 3. Status key level

Berlaku untuk SIBI, BISI, swing high, dan swing low. Invalid bersifat permanen, dan hanya key level sejenis yang paling baru yang bisa valid.

```mermaid
flowchart TD
    V["Key level valid"] --> Q["Peristiwa mana yang terjadi lebih dulu?"]
    Q --> Q1["Close body di luar level atau zona<br/>SIBI: di atas batas atas<br/>BISI: di bawah batas bawah<br/>Swing high: di atas level<br/>Swing low: di bawah level"]
    Q --> Q2["Terbentuk key level sejenis<br/>yang lebih baru"]
    Q1 --> N1["SIBI atau BISI menjadi iFVG<br/>Swing high atau swing low menjadi FTM"]
    Q2 --> N2["Invalid saja, diabaikan<br/>bukan iFVG, bukan FTM"]
    N1 --> P["Invalid permanen<br/>tidak hidup kembali"]
    N2 --> P
    V --> OK["Tidak ada peristiwa di atas<br/>masih valid"]
```

---

## 4. Pasangan SSMT dan arah

SSMT hanya berpasangan berurutan (Q1-Q2, Q2-Q3, Q3-Q4). Pasangan yang mungkin ditentukan oleh quarter tempat candle masuk area key level. Aturan lengkap ada di `quarterly-theory.md`.

```mermaid
flowchart TD
    A["Candle masuk area HTF key level<br/>di quarter berapa?"] --> Q1["Q1: SSMT Q1-Q2"]
    A --> Q2["Q2: SSMT Q1-Q2 atau Q2-Q3"]
    A --> Q3["Q3: SSMT Q2-Q3 atau Q3-Q4"]
    A --> Q4["Q4: SSMT Q3-Q4"]
    Q1 --> V{"Key level masih valid<br/>saat SSMT terjadi?"}
    Q2 --> V
    Q3 --> V
    Q4 --> V
    V -- "Tidak" --> X["SSMT tidak berlaku"]
    V -- "Ya" --> R{"Arah key level"}
    R -- "Swing high atau SIBI, sell" --> S1["Harga di quarter lebih baru menembus<br/>high quarter sebelumnya<br/>sah sejak menembus, wick atau body<br/>low tidak dilihat"]
    R -- "Swing low atau BISI, buy" --> S2["Harga di quarter lebih baru menembus<br/>low quarter sebelumnya<br/>sah sejak menembus, wick atau body<br/>high tidak dilihat"]
    S1 --> T["Beberapa SSMT sebelum CISD:<br/>yang dipakai SSMT terakhir"]
    S2 --> T
```

---

## 5. Bearish CISD (-CISD)

Bullish CISD (+CISD) adalah kebalikannya: swing low, rangkaian candle bearish, open candle bearish pertama, dan body bullish yang menembus level.

```mermaid
flowchart TD
    A["LTF: swing high terbaru<br/>key level wajib ERL"] --> B{"Status swing high"}
    B -- "Valid dan terkena wick" --> K1["CISD model 1"]
    B -- "FTM" --> C{"Ada iFVG terbaru<br/>di rangkaian candle bullish?"}
    C -- "Ya" --> K2["CISD model 2"]
    C -- "Tidak" --> D{"Swing low terbaru FTM<br/>close body di bawahnya?"}
    D -- "Ya" --> K3["CISD model 3<br/>CISD dan swing low FTM<br/>wajib keduanya"]
    D -- "Tidak" --> X["Tidak berlaku"]
    K1 --> L["Level CISD =<br/>open candle bullish pertama<br/>dalam rangkaian"]
    K2 --> L
    K3 --> L
    L --> M{"Body candle bearish<br/>close di bawah level CISD?"}
    M -- "Ya" --> OK["-CISD terkonfirmasi"]
    M -- "Tidak" --> W["Belum terkonfirmasi<br/>wick saja tidak dihitung"]
```

---

## 6. Hierarki time cycle

Semua cycle aktif bersamaan. Jam mulai semua putaran adalah 18:00 NY. Kotak menunjukkan HTF dan LTF yang dipakai bila cycle tersebut dipilih.

```mermaid
flowchart TD
    Y["Yearly<br/>HTF Quarterly, LTF Weekly"] --> Q["Quarterly<br/>HTF Monthly, LTF Daily"]
    Q --> M["Monthly<br/>HTF Weekly, LTF 4H"]
    M --> W["Weekly<br/>Minggu 18:00 sampai Jumat 18:00 NY<br/>HTF Daily, LTF 1H"]
    W --> D["Daily<br/>24 jam<br/>HTF 4H, LTF 15m"]
    D --> N["90M cycle<br/>6 jam<br/>HTF 1H, LTF 5m"]
    N --> MI["Micro cycle<br/>90 menit<br/>HTF 15m, LTF 1m"]
```
