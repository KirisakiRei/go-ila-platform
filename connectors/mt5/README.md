# Rekavia MT5 Connector EA (`RekaviaConnector.mq5`)

Expert Advisor MQL5 murni (**tanpa DLL**) untuk mengeksekusi sinyal Rekavia langsung dari terminal MetaTrader 5 (PC Windows / VPS pribadi pengguna) dan menyinkronkan posisi (Entry, Break Even, Partial Close, TP, SL, Manual Close) secara *real-time* ke dashboard & jurnal `rekavia.com`.

## Cara Compile Menjadi `.ex5`
1. Salin `RekaviaConnector.mq5` dan folder `include/` ke `MQL5/Experts/Rekavia/` pada MetaTrader 5.
2. Buka `RekaviaConnector.mq5` di **MetaEditor** lalu tekan **F7 (Compile)**.
3. Ambil file hasil kompilasi `RekaviaConnector.ex5` dan letakkan di folder distribusi server (`CONNECTOR_DOWNLOADS_DIR`, default `/app/connectors` pada container `backend-api`) dengan nama `RekaviaConnector.ex5`.
4. Bila `.ex5` belum tersedia di server, endpoint `GET /api/v1/connectors/downloads/mt5-ea` otomatis menyediakan `RekaviaConnector.mq5` sebagai cadangan.
