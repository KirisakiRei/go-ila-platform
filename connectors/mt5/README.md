# ILA MT5 Connector EA (`ILAConnector.mq5`)

Expert Advisor MQL5 murni (**tanpa DLL**) untuk mengeksekusi sinyal ILA Platform langsung dari terminal MetaTrader 5 (PC Windows / VPS pribadi pengguna) dan menyinkronkan posisi (Entry, Break Even, Partial Close, TP, SL, Manual Close) secara *real-time* ke dashboard & jurnal `ilatrading.com`.

## Cara Compile Menjadi `.ex5`
1. Salin `ILAConnector.mq5` dan folder `include/` ke `MQL5/Experts/ILA/` pada MetaTrader 5.
2. Buka `ILAConnector.mq5` di **MetaEditor** lalu tekan **F7 (Compile)**.
3. Ambil file hasil kompilasi `ILAConnector.ex5` dan letakkan di folder distribusi server (`CONNECTOR_DOWNLOADS_DIR`, default `/var/lib/ila/connectors` di VPS 2) dengan nama `ILAConnector.ex5`.
4. Bila `.ex5` belum tersedia di server, endpoint `GET /api/v1/connectors/downloads/mt5-ea` otomatis menyediakan `ILAConnector.mq5` sebagai cadangan.
