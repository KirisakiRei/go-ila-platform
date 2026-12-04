# Rekavia Android Local Connector (APK)

Aplikasi Android hybrid untuk mengeksekusi sinyal **cTrader** dan **Match-Trader** langsung dari **IP perangkat HP user** — **tanpa Firebase**, tanpa proxy berbayar, tanpa WebView memory leak.

## Arsitektur Anti Memory Leak
1. **UI Tipis (`MainActivity`)**: WebView memuat dashboard web `https://rekavia.com/app`, membuka OAuth cTrader melalui **Chrome Custom Tabs** + deep link `rekavia://oauth/ctrader`, dan membersihkan WebView secara penuh di `onDestroy()`.
2. **Engine Native (`ConnectorForegroundService`)**: Service `START_STICKY` murni (tanpa referensi `Activity`/`WebView`) yang menjalankan library Go `rekavia-core.aar` (`backend/pkg/mobilecore`) melalui koneksi WebSocket persisten langsung ke `/api/v1/connector/ws` dan langsung ke API broker.
3. **Keamanan Lokal (`SecureVaultPrefs`)**: Kunci AES-256-GCM 32-byte disimpan di **Android Keystore** (`EncryptedSharedPreferences`) untuk mengenkripsi `vault.enc` di direktori privat aplikasi.
4. **Auto-Reconnect Jaringan (`NetworkWatcher`)**: `ConnectivityManager.NetworkCallback` otomatis menyegarkan koneksi ketika HP berpindah Wi-Fi ↔ 4G/5G.

## Cara Build APK (Direkomendasikan: Docker, 1 Perintah)
Jalankan dari root folder `go-ila-platform`:

```bash
docker build -f connectors/android/Dockerfile.build --output connectors/android/out .
```

File hasil build akan tersimpan di `connectors/android/out/Rekavia.apk`.
Untuk menempatkannya di halaman download backend, salin ke folder `CONNECTOR_DOWNLOADS_DIR` sebagai `Rekavia.apk`.

## Cara Build Manual (Android Studio + Go)
Prasyarat: Go 1.24+, JDK 17, Android SDK 34 + NDK 26, `gomobile`.

```bash
cd backend
go install golang.org/x/mobile/cmd/gomobile@latest
go install golang.org/x/mobile/cmd/gobind@latest
gomobile init
gomobile bind -target=android/arm64,android/arm -androidapi 26 -ldflags="-s -w" \
  -o ../connectors/android/app/libs/rekavia-core.aar ./pkg/mobilecore

cd ../connectors/android
gradle assembleDebug
```

## Pengaturan Anti-Doze / Baterai (Agar Tetap Aktif Saat Layar Mati)
Di dalam APK, klik tombol **Izinkan Background** pada halaman `/app/akun`. Untuk beberapa merek HP dengan penghemat baterai agresif:
- **Xiaomi / Redmi / POCO (MIUI / HyperOS):** Pengaturan → Aplikasi → Rekavia → Penghemat Baterai → **Tanpa pembatasan** + aktifkan **Mulai otomatis (Autostart)**.
- **OPPO / Realme (ColorOS / Realme UI):** Pengaturan → Baterai → Pengaturan lanjutan → Optimalkan penggunaan baterai → Rekavia → **Jangan optimalkan** + izinkan aktivitas latar belakang.
- **Vivo (Funtouch OS):** Pengaturan → Baterai → Konsumsi daya latar belakang → Rekavia → **Konsumsi daya latar belakang tinggi**.
- **Samsung (One UI):** Pengaturan → Aplikasi → Rekavia → Baterai → **Tidak dibatasi (Unrestricted)**.
