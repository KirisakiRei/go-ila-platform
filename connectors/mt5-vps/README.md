# ILA MT5 Docker Runner (Self-Hosted Ubuntu/Linux amd64)

Jalankan MetaTrader 5 + `ILAConnector.ex5` secara headless 24/7 di VPS Ubuntu/Debian Anda sendiri memakai Docker — tanpa RDP Windows dan tanpa konfigurasi WebRequest manual.

## Prasyarat

- VPS Linux **x86_64 / amd64** (ARM64 belum didukung Wine MT5).
- Minimal **1 GB RAM** (pemakaian aktual ~230–350 MB RAM per 1 akun MT5, batas aman kontainer `768m`).
- Docker & Docker Compose terpasang (`docker compose version`).
- Akun MT5 sudah dibuat di `app.ilatrading.com` dan Anda punya `ILA_CONNECTOR_TOKEN` serta `ILA_MAGIC_NUMBER`.

## Cara Pasang (3 Langkah)

1. Buat folder kerja dan salin konfigurasi:
   ```bash
   mkdir -p ~/ila-mt5 && cd ~/ila-mt5
   cp docker-compose.selfhosted.yml docker-compose.yml
   cp env.selfhosted.example .env
   chmod 600 .env
   ```

2. Isi `.env` dengan `ILA_CONNECTOR_TOKEN`, `ILA_MAGIC_NUMBER`, `MT5_LOGIN`, `MT5_PASSWORD`, dan `MT5_SERVER` (nama server persis seperti di MT5, mis. `Exness-MT5Real20` atau `Exness-MT5Trial8`).
   - Untuk akun Cent/Micro (mis. Exness Cent), ubah `MT5_SYMBOL=EURUSDc` atau `MT5_SYMBOL=XAUUSDc` sesuai simbol broker.

3. Jalankan kontainer dan pantau log:
   ```bash
   docker compose up -d
   docker compose logs -f
   ```
   - Boot pertama hanya butuh ~10–20 detik (inisialisasi Wine + sinkronisasi `ILAConnector.ex5` ke volume persisten `mt5_data`).
   - Jika berhasil login, log menampilkan `[ILA-MT5-STATUS] CONNECTED` dan status akun di dashboard ILA berubah menjadi **Terhubung**.

## Multi-Akun di 1 VPS Ubuntu

Jalankan 1 kontainer per akun MT5 dengan membuat folder terpisah (mis. `~/ila-mt5-akun-1` dan `~/ila-mt5-akun-2`) atau menambahkan service `ila-mt5-2` dengan `container_name` dan named volume berbeda (`mt5_data_2:/opt/mt5`), masing-masing memakai token konektor dan magic number akunnya sendiri.

## Catatan Keamanan

- `startup.ini` yang berisi password broker otomatis dihapus dari RAM kontainer segera setelah login MT5 berhasil.
- Setelah sesi tersimpan di volume `mt5_data`, Anda boleh menghapus `MT5_PASSWORD` dari `.env` agar password tidak tersimpan di file host.
