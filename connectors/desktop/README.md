# ILA Platform Desktop Connector (Windows — MT5, cTrader & Match-Trader)

Aplikasi desktop ringan **single binary (tanpa hak Admin/UAC, tanpa Chromium/Electron)** untuk mengeksekusi sinyal ILA Platform pada akun **MT5**, **cTrader**, dan **Match-Trader** langsung dari IP PC/VPS Windows milik pengguna.

## Keamanan & Arsitektur
- **Reuse langsung `broker/ctrader` & `broker/matchtrader`** dari `backend/internal/broker/` (zero duplikasi logika broker).
- **Windows DPAPI (`crypt32.dll`)**: brankas token (`%LOCALAPPDATA%\RekaviaConnector\vault.enc`) dienkripsi memakai kunci OS akun Windows lokal.
- **Zero Memory Leak**: log dibatasi 200 entri di RAM (`RingLog`) + rotasi file log maks 5 MB; seluruh worker goroutine terikat `context.Context` & berhenti bersih saat pause/exit.
- **Single-Instance Mutex**: mencegah dua copy konektor berjalan bersamaan di 1 PC.
- **Mendukung BYO cTrader App (`Client ID` & `Client Secret`)** agar akun Prop Firm benar-benar terisolasi dari App ID bersama.

## Cara Build `.exe` Windows
Dari folder `backend/`:
```bash
GOOS=windows GOARCH=amd64 CGO_ENABLED=0 go build -trimpath -ldflags="-s -w -H=windowsgui" -o ../connectors/desktop/ILAConnector.exe ./cmd/rekavia-connector
```
Untuk mempublikasikan ke tombol download di `ilatrading.com/app/akun`, letakkan `ILAConnector.exe` pada direktori `CONNECTOR_DOWNLOADS_DIR` di VPS 2 (`/var/lib/ila/connectors/ILAConnector.exe`).
