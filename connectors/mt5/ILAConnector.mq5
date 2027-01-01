//+------------------------------------------------------------------+
//| ILAConnector.mq5                                                 |
//| Local Connector EA untuk MetaTrader 5 (Zero DLL, Zero Leak)      |
//| Eksekusi langsung dari IP perangkat Anda + sinkronisasi jurnal.  |
//+------------------------------------------------------------------+
#property copyright "ILA Platform"
#property version   "1.31"
#property strict

#include <Trade\Trade.mqh>
#include "include\JsonLite.mqh"
#include "include\SymbolMapper.mqh"
#include "include\LotCalculator.mqh"
#include "include\HttpClient.mqh"

input string InpConnectorToken          = "";                           // Connector Token dari app.ilatrading.com/akun
input string InpServerURL               = "https://api.ilatrading.com"; // URL Server ILA Platform
input long   InpMagicNumber             = 0;                     // Magic Number unik akun (dari file .set)
input int    InpMaxJitterMs             = 300;                   // Jeda acak ringan (ms) anti-serempak (0..3000)
input bool   InpAllowCustomPrefixSuffix = true;                  // Cocokkan suffix simbol broker otomatis (.r, .raw, GOLD, dll.)
input bool   InpAutoLocalBridge         = true;                  // Otomatis lewat ILA Desktop Bridge (tanpa setting WebRequest)

#define MAX_TRACKED_POSITIONS 64
#define MAX_PROT_RULES        4

struct TrackedPos
{
   bool   active;
   ulong  ticket;
   string symbol;
   string side;
   double openPrice;
   double entryRef;
   double initialSL;
   double initialLots;
   int    slRuleCount;
   double slTriggerR[MAX_PROT_RULES];
   double slMoveToR[MAX_PROT_RULES];
   int    slStepDone;
   int    partialRuleCount;
   double partialTriggerR[MAX_PROT_RULES];
   int    partialPercent[MAX_PROT_RULES];
   int    partialStepDone;
};

CTrade     g_trade;
TrackedPos g_tracked[MAX_TRACKED_POSITIONS];
string     g_deviceID      = "";
string     g_baseURL       = "";
datetime   g_lastHeartbeat        = 0;
datetime   g_lastHeartbeatAttempt = 0;
int        g_heartbeatBackoffSec  = 0;
datetime   g_authBackoffUntil     = 0;
int        g_authErrorStreak      = 0;
bool       g_initialSynced        = false;
datetime   g_lastSync             = 0;
datetime   g_lastSyncAttempt      = 0;
datetime   g_pollBackoffUntil     = 0;
int        g_lastLatencyMS        = 0;
bool       g_inTimer              = false;
int        g_lastOpenCount        = -1;
bool       g_needImmediateSync    = false;

//+------------------------------------------------------------------+
//| Device ID persisten di MQL5\Files\rekavia_device.dat             |
//+------------------------------------------------------------------+
string LoadOrCreateDeviceID()
{
   const string fname = "rekavia_device.dat";
   int h = FileOpen(fname, FILE_READ | FILE_TXT | FILE_ANSI);
   if(h != INVALID_HANDLE)
   {
      string saved = FileReadString(h);
      FileClose(h);
      StringTrimLeft(saved);
      StringTrimRight(saved);
      if(StringLen(saved) >= 8)
         return saved;
   }
   MathSrand((uint)GetTickCount() ^ (uint)AccountInfoInteger(ACCOUNT_LOGIN));
   string generated = StringFormat("mt5-%I64d-%04X%04X",
      AccountInfoInteger(ACCOUNT_LOGIN), MathRand(), MathRand());
   h = FileOpen(fname, FILE_WRITE | FILE_TXT | FILE_ANSI);
   if(h != INVALID_HANDLE)
   {
      FileWriteString(h, generated);
      FileClose(h);
   }
   return generated;
}

//+------------------------------------------------------------------+
//| Pilih tipe filling order yang didukung simbol broker ini         |
//+------------------------------------------------------------------+
ENUM_ORDER_TYPE_FILLING ResolveFillingMode(const string symbol)
{
   long mode = SymbolInfoInteger(symbol, SYMBOL_FILLING_MODE);
   if((mode & SYMBOL_FILLING_IOC) == SYMBOL_FILLING_IOC)
      return ORDER_FILLING_IOC;
   if((mode & SYMBOL_FILLING_FOK) == SYMBOL_FILLING_FOK)
      return ORDER_FILLING_FOK;
   return ORDER_FILLING_RETURN;
}

void ClearTracked()
{
   for(int i = 0; i < MAX_TRACKED_POSITIONS; i++)
      g_tracked[i].active = false;
}

void TrackPosition(
   const ulong  ticket,
   const string symbol,
   const string side,
   const double openPrice,
   const double sl,
   const double lots,
   const int    slCount,
   const double &slTrig[],
   const double &slMove[],
   const int    partialCount,
   const double &pTrig[],
   const int    &pPct[],
   const int    slStepDone = 0,
   const int    partialStepDone = 0,
   const double entryRef = 0.0
)
{
   for(int i = 0; i < MAX_TRACKED_POSITIONS; i++)
   {
      if(!g_tracked[i].active || g_tracked[i].ticket == ticket)
      {
         g_tracked[i].active           = true;
         g_tracked[i].ticket           = ticket;
         g_tracked[i].symbol           = symbol;
         g_tracked[i].side             = side;
         g_tracked[i].openPrice        = openPrice;
         g_tracked[i].entryRef         = entryRef;
         g_tracked[i].initialSL        = sl;
         g_tracked[i].initialLots      = lots;
         g_tracked[i].slRuleCount      = MathMin(slCount, MAX_PROT_RULES);
         g_tracked[i].slStepDone       = slStepDone;
         for(int s = 0; s < g_tracked[i].slRuleCount; s++)
         {
            g_tracked[i].slTriggerR[s] = slTrig[s];
            g_tracked[i].slMoveToR[s]  = slMove[s];
         }
         g_tracked[i].partialRuleCount = MathMin(partialCount, MAX_PROT_RULES);
         g_tracked[i].partialStepDone  = partialStepDone;
         for(int p = 0; p < g_tracked[i].partialRuleCount; p++)
         {
            g_tracked[i].partialTriggerR[p] = pTrig[p];
            g_tracked[i].partialPercent[p]  = pPct[p];
         }
         return;
      }
   }
}

//+------------------------------------------------------------------+
//| Pulihkan aturan proteksi posisi OPEN dari balasan Heartbeat      |
//+------------------------------------------------------------------+
void RehydrateTrackedFromHeartbeat(const string resp)
{
   string posItems[];
   int count = JsonSplitObjectArray(resp, "open_positions", posItems, MAX_TRACKED_POSITIONS);
   for(int idx = 0; idx < count; idx++)
   {
      string ticketStr = JsonGetString(posItems[idx], "ticket");
      if(ticketStr == "")
         continue;
      ulong ticket = (ulong)StringToInteger(ticketStr);
      if(ticket == 0)
         continue;

      int slStep = (int)JsonGetLong(posItems[idx], "sl_step_done", 0);
      int pStep  = (int)JsonGetLong(posItems[idx], "partial_step_done", 0);

      // Bila sudah dilacak di memori lokal, cukup selaraskan kemajuan step dari server.
      bool alreadyTracked = false;
      for(int j = 0; j < MAX_TRACKED_POSITIONS; j++)
      {
         if(g_tracked[j].active && g_tracked[j].ticket == ticket)
         {
            if(slStep > g_tracked[j].slStepDone)
               g_tracked[j].slStepDone = slStep;
            if(pStep > g_tracked[j].partialStepDone)
               g_tracked[j].partialStepDone = pStep;
            alreadyTracked = true;
            break;
         }
      }
      if(alreadyTracked)
         continue;

      if(!PositionSelectByTicket(ticket))
         continue;

      double slTrig[MAX_PROT_RULES];
      double slMove[MAX_PROT_RULES];
      int slCount = 0;
      string slItems[];
      int parsedSL = JsonSplitObjectArray(posItems[idx], "sl_rules", slItems, MAX_PROT_RULES);
      for(int si = 0; si < parsedSL; si++)
      {
         double tr = JsonGetDouble(slItems[si], "trigger_r", 0.0);
         double mv = JsonGetDouble(slItems[si], "move_sl_to_r", 0.0);
         if(tr > 0.0)
         {
            slTrig[slCount] = tr;
            slMove[slCount] = mv;
            slCount++;
         }
      }

      double pTrig[MAX_PROT_RULES];
      int pPct[MAX_PROT_RULES];
      int partialCount = 0;
      string pItems[];
      int parsedP = JsonSplitObjectArray(posItems[idx], "partial_rules", pItems, MAX_PROT_RULES);
      for(int pi = 0; pi < parsedP; pi++)
      {
         double tr = JsonGetDouble(pItems[pi], "trigger_r", 0.0);
         int pct = (int)JsonGetLong(pItems[pi], "percent", 0);
         if(tr > 0.0 && pct > 0 && pct < 100)
         {
            pTrig[partialCount] = tr;
            pPct[partialCount]  = pct;
            partialCount++;
         }
      }
      string brokerSym = PositionGetString(POSITION_SYMBOL);
      string side = JsonGetString(posItems[idx], "side");
      StringToUpper(side);
      if(side == "")
         side = (PositionGetInteger(POSITION_TYPE) == POSITION_TYPE_BUY) ? "BUY" : "SELL";

      double openPrice = JsonGetDouble(posItems[idx], "open_price", 0.0);
      if(openPrice <= 0.0)
         openPrice = PositionGetDouble(POSITION_PRICE_OPEN);
      double initSL = JsonGetDouble(posItems[idx], "initial_sl", 0.0);
      if(initSL <= 0.0)
         initSL = PositionGetDouble(POSITION_SL);
      double initLots = JsonGetDouble(posItems[idx], "initial_lots", 0.0);
      if(initLots <= 0.0)
         initLots = PositionGetDouble(POSITION_VOLUME);
      double sigEntry = JsonGetDouble(posItems[idx], "signal_entry_price", 0.0);

      TrackPosition(ticket, brokerSym, side, openPrice, initSL, initLots, slCount, slTrig, slMove, partialCount, pTrig, pPct, slStep, pStep, sigEntry);
      Print("[ILA] Memulihkan proteksi posisi #", ticket, " (", brokerSym, " SL=", slStep, "/", slCount, " Partial=", pStep, "/", partialCount, ")");
   }
}

void UntrackPosition(const ulong ticket)
{
   for(int i = 0; i < MAX_TRACKED_POSITIONS; i++)
   {
      if(g_tracked[i].active && g_tracked[i].ticket == ticket)
      {
         g_tracked[i].active = false;
         return;
      }
   }
}

void ResetAuthBackoff()
{
   g_authErrorStreak = 0;
   g_authBackoffUntil = 0;
   g_heartbeatBackoffSec = 0;
}

void ApplyAuthBackoff(const int code)
{
   g_authErrorStreak++;
   int waitSec = 10;
   if(g_authErrorStreak == 2)
      waitSec = 30;
   else if(g_authErrorStreak == 3)
      waitSec = 60;
   else if(g_authErrorStreak >= 4)
      waitSec = 300;
   g_heartbeatBackoffSec = waitSec;
   g_authBackoffUntil = TimeGMT() + waitSec;
   g_initialSynced = false;
   if(code == 409)
      Print("[ILA] KONFLIK LEASE: token akun ini sudah aktif di chart/PC lain. Lepas salah satu EA. Coba lagi dalam ", waitSec, "d.");
   else if(code == 403)
      Print("[ILA] TOKEN TERIKAT: token ini sudah dikunci ke nomor akun MT5 lain. Coba lagi dalam ", waitSec, "d.");
   else if(code == 401)
      Print("[ILA] TOKEN TIDAK SAH: periksa InpConnectorToken di app.ilatrading.com/akun. Coba lagi dalam ", waitSec, "d.");
}

//+------------------------------------------------------------------+
//| Heartbeat berkala (20 detik)                                     |
//+------------------------------------------------------------------+
void SendHeartbeat(const bool includeSymbols)
{
   long login = AccountInfoInteger(ACCOUNT_LOGIN);
   if(login <= 0)
   {
      static datetime s_lastWaitLog = 0;
      datetime nowWait = TimeGMT();
      if(nowWait - s_lastWaitLog >= 30)
      {
         s_lastWaitLog = nowWait;
         Print("[ILA] Menunggu terminal MT5 login ke akun broker sebelum mengirim heartbeat...");
      }
      return;
   }
   bool termConnected = (TerminalInfoInteger(TERMINAL_CONNECTED) != 0);
   if(!termConnected)
   {
      static datetime s_lastOfflineLog = 0;
      datetime nowOff = TimeGMT();
      if(nowOff - s_lastOfflineLog >= 30)
      {
         s_lastOfflineLog = nowOff;
         Print("[ILA] Terminal MT5 belum tersambung ke server broker (TERMINAL_CONNECTED=0); menunda heartbeat agar tidak tampil online palsu.");
      }
      return;
   }
   string server = AccountInfoString(ACCOUNT_SERVER);
   string currency = AccountInfoString(ACCOUNT_CURRENCY);
   double balance = AccountInfoDouble(ACCOUNT_BALANCE);
   double equity = AccountInfoDouble(ACCOUNT_EQUITY);
   int openCount = PositionsTotal();

   // Gunakan ping broker asli dari terminal MT5 (mikrodetik -> milidetik), bukan HTTP RTT server.
   long pingUs = TerminalInfoInteger(TERMINAL_PING_LAST);
   int brokerPingMS = 0;
   if(pingUs > 0)
   {
      brokerPingMS = (int)((pingUs + 500) / 1000);
      if(brokerPingMS < 1)
         brokerPingMS = 1;
   }
   g_lastLatencyMS = brokerPingMS;

   string body = StringFormat(
      "{\"device_name\":\"MT5-%I64d\",\"client_version\":\"%s\",\"broker_login\":\"%I64d\",\"broker_server\":\"%s\",\"currency\":\"%s\",\"terminal_connected\":true,\"latency_ms\":%d,\"balance\":%.2f,\"equity\":%.2f,\"open_positions_count\":%d",
      login, REKAVIA_CLIENT_VERSION, login, JsonEscape(server), JsonEscape(currency), g_lastLatencyMS, balance, equity, openCount
   );
   if(includeSymbols)
      body += ",\"symbols\":" + BuildMarketWatchSymbolsJSON();
   body += "}";

   g_lastHeartbeatAttempt = TimeGMT();
   string resp = "";
   int lat = 0;
   int code = ConnectorHTTP(g_baseURL, InpConnectorToken, g_deviceID, "POST", "/api/v1/connector/heartbeat", body, 5000, resp, lat);
   if(code == 200)
   {
      g_lastHeartbeat = TimeGMT();
      ResetAuthBackoff();
      if(login > 0)
         g_initialSynced = true;
      RehydrateTrackedFromHeartbeat(resp);
   }
   else if(code == 409 || code == 403 || code == 401)
   {
      ApplyAuthBackoff(code);
   }
   else if(code == -1)
   {
      g_heartbeatBackoffSec = 3;
      Print("[ILA] Gagal koneksi: buka aplikasi ILA Platform Desktop di PC ini, atau tambahkan ", g_baseURL, " ke Tools -> Options -> Expert Advisors -> Allow WebRequest.");
   }
   else
   {
      g_heartbeatBackoffSec = 5;
   }
}

//+------------------------------------------------------------------+
//| Konversi timestamp server broker (DEAL_TIME) ke Unix UTC         |
//+------------------------------------------------------------------+
long BrokerTimeToUTC(const long brokerTime)
{
   if(brokerTime <= 0)
      return (long)TimeGMT();
   long serverNow = (long)TimeCurrent();
   long gmtNow = (long)TimeGMT();
   if(serverNow <= 0 || gmtNow <= 0)
      return gmtNow;
   long offsetSec = serverNow - gmtNow;
   // Bulatkan offset ke kelipatan 15 menit (zona waktu broker standar).
   offsetSec = (long)MathRound((double)offsetSec / 900.0) * 900;
   return brokerTime - offsetSec;
}

//+------------------------------------------------------------------+
//| Rekonsiliasi posisi terbuka & riwayat tutup 7 hari terakhir      |
//+------------------------------------------------------------------+
void SendPositionsSync()
{
   string openArr = "[";
   int openTotal = PositionsTotal();
   for(int i = 0; i < openTotal; i++)
   {
      ulong ticket = PositionGetTicket(i);
      if(ticket == 0)
         continue;
      if(StringLen(openArr) > 1)
         openArr += ",";
      openArr += "\"" + IntegerToString((long)ticket) + "\"";
   }
   openArr += "]";

   string closedArr = "[";
   datetime nowCur = TimeCurrent();
   datetime nowSrv = TimeTradeServer();
   datetime hi = (nowSrv > nowCur ? nowSrv : nowCur);
   if(hi <= 0)
      hi = TimeGMT();
   // Jendela 7 hari + margin +1 jam mencegah deal TP/SL terlewat saat simbol
   // chart sedang sepi (TimeCurrent tertinggal) atau posisi dibuka beberapa hari lalu.
   if(HistorySelect(hi - 7 * 86400, hi + 3600))
   {
      int deals = HistoryDealsTotal();
      int added = 0;
      for(int i = deals - 1; i >= 0 && added < 100; i--)
      {
         ulong dealTicket = HistoryDealGetTicket(i);
         if(dealTicket == 0)
            continue;
         long entry = HistoryDealGetInteger(dealTicket, DEAL_ENTRY);
         if(entry != DEAL_ENTRY_OUT && entry != DEAL_ENTRY_INOUT && entry != DEAL_ENTRY_OUT_BY)
            continue;
         long posID = HistoryDealGetInteger(dealTicket, DEAL_POSITION_ID);
         long reason = HistoryDealGetInteger(dealTicket, DEAL_REASON);
         string status = "";
         if(reason == DEAL_REASON_TP) status = "CLOSED_TP";
         else if(reason == DEAL_REASON_SL) status = "CLOSED_SL";

         double exitPrice = HistoryDealGetDouble(dealTicket, DEAL_PRICE);
         double pnl = HistoryDealGetDouble(dealTicket, DEAL_PROFIT)
                    + HistoryDealGetDouble(dealTicket, DEAL_SWAP)
                    + HistoryDealGetDouble(dealTicket, DEAL_COMMISSION);
         long closedAt = BrokerTimeToUTC(HistoryDealGetInteger(dealTicket, DEAL_TIME));

         if(added > 0)
            closedArr += ",";
         closedArr += StringFormat(
            "{\"ticket\":\"%I64d\",\"reason\":\"%s\",\"exit_price\":%.5f,\"profit_loss\":%.2f,\"closed_at\":%I64d}",
            posID, status, exitPrice, pnl, closedAt
         );
         added++;
      }
   }
   closedArr += "]";

   string body = "{\"open_tickets\":" + openArr + ",\"closed\":" + closedArr + "}";
   g_lastSyncAttempt = TimeGMT();
   string resp = "";
   int lat = 0;
   int code = ConnectorHTTP(g_baseURL, InpConnectorToken, g_deviceID, "POST", "/api/v1/connector/positions/sync", body, 5000, resp, lat);
   if(code >= 200 && code < 300)
   {
      g_lastSync = TimeGMT();
      g_needImmediateSync = false;
   }
   else if(code == 401 || code == 403 || code == 409)
      ApplyAuthBackoff(code);
}

//+------------------------------------------------------------------+
//| Kirim event posisi real-time (BE, Partial, TP, SL, Manual)       |
//+------------------------------------------------------------------+
void SendPositionEvent(const string body)
{
   string resp = "";
   int lat = 0;
   int code = ConnectorHTTP(g_baseURL, InpConnectorToken, g_deviceID, "POST", "/api/v1/connector/events", body, 5000, resp, lat);
   if(code < 200 || code >= 300)
      EnqueueRetry("POST", "/api/v1/connector/events", body);
}

//+------------------------------------------------------------------+
//| Eksekusi satu perintah OPEN dari server                          |
//+------------------------------------------------------------------+
void HandleOpenCommand(const string cmdJSON)
{
   string cmdID = JsonGetString(cmdJSON, "command_id");
   string action = JsonGetString(cmdJSON, "action");
   if(cmdID == "" || action != "OPEN")
      return;

   // 1. Atomic ACK ke server sebelum menyentuh broker (anti-double-order).
   string ackResp = "";
   int lat = 0;
   int ackCode = ConnectorHTTP(g_baseURL, InpConnectorToken, g_deviceID, "POST", "/api/v1/connector/commands/" + cmdID + "/ack", "{}", 5000, ackResp, lat);
   if(ackCode != 200)
   {
      Print("[ILA] Perintah ", cmdID, " batal diklaim (HTTP ", ackCode, ")");
      return;
   }

   string payload = JsonGetObject(cmdJSON, "payload");
   string canonicalSym = JsonGetString(payload, "symbol");
   string side = JsonGetString(payload, "side");
   StringToUpper(side);
   string riskMode = JsonGetString(payload, "risk_mode", "percent");
   double riskPct = JsonGetDouble(payload, "risk_percent", 0.5);
   string riskBasis = JsonGetString(payload, "risk_basis", "dynamic");
   double riskBaseEquity = JsonGetDouble(payload, "risk_base_equity", 0.0);
   double fixedLot = JsonGetDouble(payload, "fixed_lot", 0.01);
   double entryRef = JsonGetDouble(payload, "entry_ref", 0.0);
   double sl = JsonGetDouble(payload, "stop_loss", 0.0);
   double tp = JsonGetDouble(payload, "take_profit", 0.0);
   double maxSlipPips = JsonGetDouble(payload, "max_slippage_pips", 3.0);
   double maxSlipPrice = JsonGetDouble(payload, "max_slippage_price", 0.0);
   long magic = InpMagicNumber > 0 ? InpMagicNumber : JsonGetLong(payload, "magic_number", 0);
   int cmdJitter = (int)JsonGetLong(payload, "jitter_ms", 0);

   string prot = JsonGetObject(payload, "protection");
   bool beEnabled = JsonGetBool(prot, "breakeven_enabled", false);
   double beTriggerR = JsonGetDouble(prot, "breakeven_trigger_r", 1.0);
   bool partialEnabled = JsonGetBool(prot, "partial_close_enabled", false);
   int partialPercent = (int)JsonGetLong(prot, "partial_close_percent", 50);
   double partialTriggerR = JsonGetDouble(prot, "partial_close_trigger_r", 1.0);

   double slTrig[MAX_PROT_RULES];
   double slMove[MAX_PROT_RULES];
   int slCount = 0;
   string slItems[];
   int parsedSL = JsonSplitObjectArray(prot, "sl_rules", slItems, MAX_PROT_RULES);
   for(int si = 0; si < parsedSL; si++)
   {
      double tr = JsonGetDouble(slItems[si], "trigger_r", 0.0);
      double mv = JsonGetDouble(slItems[si], "move_sl_to_r", 0.0);
      if(tr > 0.0)
      {
         slTrig[slCount] = tr;
         slMove[slCount] = mv;
         slCount++;
      }
   }
   if(slCount == 0 && beEnabled)
   {
      slTrig[0] = beTriggerR > 0.0 ? beTriggerR : 1.0;
      slMove[0] = 0.0;
      slCount = 1;
   }

   double pTrig[MAX_PROT_RULES];
   int pPct[MAX_PROT_RULES];
   int partialCount = 0;
   string pItems[];
   int parsedP = JsonSplitObjectArray(prot, "partial_rules", pItems, MAX_PROT_RULES);
   for(int pi = 0; pi < parsedP; pi++)
   {
      double tr = JsonGetDouble(pItems[pi], "trigger_r", 0.0);
      int pct = (int)JsonGetLong(pItems[pi], "percent", 0);
      if(tr > 0.0 && pct > 0 && pct < 100)
      {
         pTrig[partialCount] = tr;
         pPct[partialCount]  = pct;
         partialCount++;
      }
   }
   if(partialCount == 0 && partialEnabled)
   {
      pTrig[0] = partialTriggerR > 0.0 ? partialTriggerR : 1.0;
      pPct[0]  = (partialPercent > 0 && partialPercent < 100) ? partialPercent : 50;
      partialCount = 1;
   }

   // 2. Jitter acak ringan (anti-serempak untuk prop firm).
   int maxJitter = MathMin(MathMax(InpMaxJitterMs, cmdJitter), 3000);
   if(maxJitter > 100)
   {
      int delay = MathRand() % maxJitter;
      if(delay > 0)
         Sleep(delay);
   }

   // 3. Resolusi simbol asli broker.
   string brokerSym = ResolveBrokerSymbol(canonicalSym, InpAllowCustomPrefixSuffix);
   if(brokerSym == "")
   {
      string rej = "{\"status\":\"REJECTED\",\"error_code\":\"SYMBOL_NOT_FOUND\",\"error_message\":\"Simbol " + JsonEscape(canonicalSym) + " tidak ditemukan di Market Watch MT5\"}";
      string r = "";
      int l = 0;
      if(ConnectorHTTP(g_baseURL, InpConnectorToken, g_deviceID, "POST", "/api/v1/connector/commands/" + cmdID + "/report", rej, 5000, r, l) != 200)
         EnqueueRetry("POST", "/api/v1/connector/commands/" + cmdID + "/report", rej);
      return;
   }

   // 4. Cek harga live (tunggu singkat bila simbol baru ditambahkan ke Market Watch) & slippage guard lokal.
   double ask = 0.0;
   double bid = 0.0;
   for(int wait = 0; wait < 10; wait++)
   {
      ask = SymbolInfoDouble(brokerSym, SYMBOL_ASK);
      bid = SymbolInfoDouble(brokerSym, SYMBOL_BID);
      if(ask > 0.0 && bid > 0.0)
         break;
      Sleep(50);
   }
   double execPrice = (side == "BUY") ? ask : bid;
   if(execPrice <= 0.0)
   {
      string rej = "{\"status\":\"REJECTED\",\"error_code\":\"NO_QUOTE\",\"error_message\":\"Harga live simbol " + JsonEscape(brokerSym) + " belum tersedia di MT5\"}";
      string r = "";
      int l = 0;
      if(ConnectorHTTP(g_baseURL, InpConnectorToken, g_deviceID, "POST", "/api/v1/connector/commands/" + cmdID + "/report", rej, 5000, r, l) != 200)
         EnqueueRetry("POST", "/api/v1/connector/commands/" + cmdID + "/report", rej);
      return;
   }
   int digits = (int)SymbolInfoInteger(brokerSym, SYMBOL_DIGITS);

   if(entryRef > 0.0 && maxSlipPrice > 0.0)
   {
      double spread = MathAbs(ask - bid);
      double effLimit = MathMax(maxSlipPrice, spread * 2.0);
      double drift = MathAbs(execPrice - entryRef);
      if(drift > effLimit * (1.0 + 1e-9))
      {
         string rej = StringFormat("{\"status\":\"REJECTED\",\"error_code\":\"SLIPPAGE_EXCEEDED\",\"error_message\":\"Slippage lokal %s melewati batas %s\"}", DoubleToString(drift, digits), DoubleToString(effLimit, digits));
         string r = "";
         int l = 0;
         if(ConnectorHTTP(g_baseURL, InpConnectorToken, g_deviceID, "POST", "/api/v1/connector/commands/" + cmdID + "/report", rej, 5000, r, l) != 200)
            EnqueueRetry("POST", "/api/v1/connector/commands/" + cmdID + "/report", rej);
         return;
      }
   }
   else if(entryRef > 0.0 && maxSlipPips > 0.0)
   {
      double pip = PipSizeOf(brokerSym);
      if(pip > 0.0)
      {
         double slipPips = MathAbs(execPrice - entryRef) / pip;
         if(slipPips > maxSlipPips * 3.0)
         {
            string rej = StringFormat("{\"status\":\"REJECTED\",\"error_code\":\"SLIPPAGE_EXCEEDED\",\"error_message\":\"Slippage lokal %.1f pips melewati batas\"}", slipPips);
            string r = "";
            int l = 0;
            if(ConnectorHTTP(g_baseURL, InpConnectorToken, g_deviceID, "POST", "/api/v1/connector/commands/" + cmdID + "/report", rej, 5000, r, l) != 200)
               EnqueueRetry("POST", "/api/v1/connector/commands/" + cmdID + "/report", rej);
            return;
         }
      }
   }

   // Tolak order jika harga live sudah melewati batas SL atau TP sinyal.
   if((side == "BUY" && ((sl > 0.0 && execPrice <= sl) || (tp > 0.0 && execPrice >= tp))) ||
      (side == "SELL" && ((sl > 0.0 && execPrice >= sl) || (tp > 0.0 && execPrice <= tp))))
   {
      string rej = StringFormat("{\"status\":\"REJECTED\",\"error_code\":\"PRICE_BEYOND_BARRIER\",\"error_message\":\"Harga live %s sudah melewati batas SL/TP sinyal\"}", DoubleToString(execPrice, digits));
      string r = "";
      int l = 0;
      if(ConnectorHTTP(g_baseURL, InpConnectorToken, g_deviceID, "POST", "/api/v1/connector/commands/" + cmdID + "/report", rej, 5000, r, l) != 200)
         EnqueueRetry("POST", "/api/v1/connector/commands/" + cmdID + "/report", rej);
      return;
   }

   // 5. Hitung lot presisi & kirim order (Comment KOSONG agar bebas jejak bot).
   double lots = CalculateOrderLots(brokerSym, riskMode, riskPct, fixedLot, execPrice, sl, riskBasis, riskBaseEquity);
   double normSL = sl > 0.0 ? NormalizeDouble(sl, digits) : 0.0;
   double normTP = tp > 0.0 ? NormalizeDouble(tp, digits) : 0.0;

   g_trade.SetExpertMagicNumber(magic);
   g_trade.SetTypeFilling(ResolveFillingMode(brokerSym));
   g_trade.SetDeviationInPoints(30);

   bool ok = false;
   if(side == "BUY")
      ok = g_trade.Buy(lots, brokerSym, 0.0, normSL, normTP, "");
   else
      ok = g_trade.Sell(lots, brokerSym, 0.0, normSL, normTP, "");

   string reportPath = "/api/v1/connector/commands/" + cmdID + "/report";
   string repResp = "";
   int repLat = 0;

   if(!ok)
   {
      string rej = StringFormat(
         "{\"status\":\"REJECTED\",\"error_code\":\"MT5_%d\",\"error_message\":\"%s\"}",
         (int)g_trade.ResultRetcode(),
         JsonEscape(g_trade.ResultRetcodeDescription())
      );
      if(ConnectorHTTP(g_baseURL, InpConnectorToken, g_deviceID, "POST", reportPath, rej, 5000, repResp, repLat) != 200)
         EnqueueRetry("POST", reportPath, rej);
      return;
   }

   ulong posTicket = g_trade.ResultOrder();
   double fillPrice = g_trade.ResultPrice();
   if(fillPrice <= 0.0)
      fillPrice = execPrice;

   // Prioritaskan DEAL_POSITION_ID dari deal eksekusi agar selalu cocok dengan
   // riwayat penutupan broker meski order ticket berbeda dengan position ID.
   ulong execDeal = g_trade.ResultDeal();
   if(execDeal > 0 && HistoryDealSelect(execDeal))
   {
      ulong dealPosID = (ulong)HistoryDealGetInteger(execDeal, DEAL_POSITION_ID);
      if(dealPosID > 0)
         posTicket = dealPosID;
   }

   // Cari position ticket aktual bila broker membedakan order ticket & position ID.
   if(PositionSelectByTicket(posTicket))
      fillPrice = PositionGetDouble(POSITION_PRICE_OPEN);
   else
   {
      for(int i = PositionsTotal() - 1; i >= 0; i--)
      {
         ulong t = PositionGetTicket(i);
         if(PositionSelectByTicket(t) && PositionGetString(POSITION_SYMBOL) == brokerSym && PositionGetInteger(POSITION_MAGIC) == magic)
         {
            posTicket = t;
            fillPrice = PositionGetDouble(POSITION_PRICE_OPEN);
            break;
         }
      }
   }

   TrackPosition(posTicket, brokerSym, side, fillPrice, normSL, lots, slCount, slTrig, slMove, partialCount, pTrig, pPct, 0, 0, entryRef);

   string rep = StringFormat(
      "{\"status\":\"EXECUTED\",\"ticket\":\"%I64u\",\"executed_price\":%.5f,\"lots\":%.4f,\"stop_loss\":%.5f,\"take_profit\":%.5f,\"risk_percent\":%.2f,\"opened_at\":%I64d}",
      posTicket, fillPrice, lots, normSL, normTP, riskPct, (long)TimeGMT()
   );
   if(ConnectorHTTP(g_baseURL, InpConnectorToken, g_deviceID, "POST", reportPath, rep, 5000, repResp, repLat) != 200)
      EnqueueRetry("POST", reportPath, rep);
}

//+------------------------------------------------------------------+
//| Poll perintah dari server (HTTPS Long-Poll)                      |
//+------------------------------------------------------------------+
void PollServerCommands()
{
   string resp = "";
   int lat = 0;
   // Long-poll 15 detik (timeout HTTP 18 detik) agar tetap hemat koneksi idle
   // namun cepat membebaskan thread EA untuk mengirim sync penutupan TP/SL.
   int code = ConnectorHTTP(g_baseURL, InpConnectorToken, g_deviceID, "GET", "/api/v1/connector/poll?wait=15", "", 18000, resp, lat);
   if(code == 200 && StringLen(resp) > 2)
   {
      g_pollBackoffUntil = 0;
      string items[];
      int n = JsonSplitDataArray(resp, items, 10);
      for(int i = 0; i < n; i++)
         HandleOpenCommand(items[i]);
   }
   else if(code == 200 || code == 204)
   {
      g_pollBackoffUntil = 0;
   }
   else if(code == 401 || code == 403 || code == 409)
   {
      ApplyAuthBackoff(code);
   }
   else
   {
      // Hindari tight-loop 500ms saat jaringan/server tidak merespons long-poll.
      g_pollBackoffUntil = TimeGMT() + 5;
   }
}

//+------------------------------------------------------------------+
//| Evaluasi lokal Auto BE & Partial Close per tick                  |
//+------------------------------------------------------------------+
void EvaluateLocalProtection()
{
   int curOpen = PositionsTotal();
   if(g_lastOpenCount >= 0 && curOpen < g_lastOpenCount)
      g_needImmediateSync = true;
   g_lastOpenCount = curOpen;

   for(int i = 0; i < MAX_TRACKED_POSITIONS; i++)
   {
      if(!g_tracked[i].active)
         continue;
      if(!PositionSelectByTicket(g_tracked[i].ticket))
      {
         g_tracked[i].active = false;
         g_needImmediateSync = true;
         continue;
      }

      double refEntry = (g_tracked[i].entryRef > 0.0) ? g_tracked[i].entryRef : g_tracked[i].openPrice;
      double riskDist = MathAbs(refEntry - g_tracked[i].initialSL);
      if(riskDist <= 0.0)
      {
         refEntry = g_tracked[i].openPrice;
         riskDist = MathAbs(g_tracked[i].openPrice - g_tracked[i].initialSL);
      }
      if(riskDist <= 0.0)
         continue;

      string sym = g_tracked[i].symbol;
      int digits = (int)SymbolInfoInteger(sym, SYMBOL_DIGITS);
      double symPoint = SymbolInfoDouble(sym, SYMBOL_POINT);
      if(symPoint <= 0.0)
         symPoint = 0.00001;
      double curPrice = (g_tracked[i].side == "BUY")
         ? SymbolInfoDouble(sym, SYMBOL_BID)
         : SymbolInfoDouble(sym, SYMBOL_ASK);
      if(curPrice <= 0.0)
         continue;
      double dir = (g_tracked[i].side == "BUY") ? 1.0 : -1.0;
      double currentR = ((curPrice - refEntry) * dir) / riskDist;

      // 1. Multi-step Auto Move SL lokal (lompat ke tahap tertinggi yang tercapai)
      if(g_tracked[i].slStepDone < g_tracked[i].slRuleCount)
      {
         int targetIdx = -1;
         for(int si = g_tracked[i].slStepDone; si < g_tracked[i].slRuleCount; si++)
         {
            if(currentR >= g_tracked[i].slTriggerR[si])
               targetIdx = si;
         }
         if(targetIdx >= 0)
         {
            double tp = PositionGetDouble(POSITION_TP);
            double curSL = PositionGetDouble(POSITION_SL);
            double newSL = 0.0;
            if(g_tracked[i].slMoveToR[targetIdx] <= 0.0)
            {
               // Break Even selalu mengunci harga fill aktual broker.
               newSL = NormalizeDouble(g_tracked[i].openPrice, digits);
            }
            else
            {
               newSL = NormalizeDouble(refEntry + dir * g_tracked[i].slMoveToR[targetIdx] * riskDist, digits);
               if(g_tracked[i].side == "BUY" && newSL < g_tracked[i].openPrice)
                  newSL = NormalizeDouble(g_tracked[i].openPrice, digits);
               else if(g_tracked[i].side == "SELL" && newSL > g_tracked[i].openPrice)
                  newSL = NormalizeDouble(g_tracked[i].openPrice, digits);
            }
            bool priceOnProfitSide = (g_tracked[i].side == "BUY" && curPrice > newSL) ||
                                     (g_tracked[i].side == "SELL" && curPrice < newSL);
            bool alreadyProtected = (curSL > 0.0) && ((g_tracked[i].side == "BUY" && curSL >= newSL - symPoint) || (g_tracked[i].side == "SELL" && curSL <= newSL + symPoint));
            if(alreadyProtected)
            {
               g_tracked[i].slStepDone = targetIdx + 1;
            }
            else if(priceOnProfitSide && g_trade.PositionModify(g_tracked[i].ticket, newSL, tp))
            {
               g_tracked[i].slStepDone = targetIdx + 1;
               string ev = StringFormat(
                  "{\"event_key\":\"%I64u:SL%d:%I64d\",\"event_type\":\"BREAKEVEN\",\"ticket\":\"%I64u\",\"symbol\":\"%s\",\"stop_loss\":%.5f,\"occurred_at\":%I64d}",
                  g_tracked[i].ticket, targetIdx + 1, (long)TimeGMT(), g_tracked[i].ticket, sym, newSL, (long)TimeGMT()
               );
               SendPositionEvent(ev);
            }
         }
      }

      // 2. Multi-step Partial Close lokal berbasis initialLots
      while(g_tracked[i].partialStepDone < g_tracked[i].partialRuleCount)
      {
         int pi = g_tracked[i].partialStepDone;
         if(currentR < g_tracked[i].partialTriggerR[pi])
            break;
         if(!PositionSelectByTicket(g_tracked[i].ticket))
            break;
         double curLots = PositionGetDouble(POSITION_VOLUME);
         double baseLots = g_tracked[i].initialLots > 0.0 ? g_tracked[i].initialLots : curLots;
         double closeLots = ClampVolume(sym, baseLots * (g_tracked[i].partialPercent[pi] / 100.0));
         double minVol = SymbolInfoDouble(sym, SYMBOL_VOLUME_MIN);
         if(closeLots >= minVol && (curLots - closeLots) >= minVol)
         {
            if(g_trade.PositionClosePartial(g_tracked[i].ticket, closeLots))
            {
               g_tracked[i].partialStepDone = pi + 1;
               // Event PARTIAL_CLOSE beserta DEAL_PROFIT aktual dikirim oleh OnTradeTransaction
               // agar server tidak mencatat dua event parsial untuk satu eksekusi.
            }
            else
            {
               break;
            }
         }
         else
         {
            g_tracked[i].partialStepDone = pi + 1;
         }
      }
   }
}

//+------------------------------------------------------------------+
//| Lifecycle MT5                                                    |
//+------------------------------------------------------------------+
int OnInit()
{
   if(StringLen(InpConnectorToken) < 10)
   {
      Print("[ILA] InpConnectorToken kosong. Tempel token dari https://app.ilatrading.com/akun atau Load file .set.");
      return INIT_PARAMETERS_INCORRECT;
   }
   if(!TerminalInfoInteger(TERMINAL_TRADE_ALLOWED) || !MQLInfoInteger(MQL_TRADE_ALLOWED))
   {
      Print("[ILA] Aktifkan tombol Algo Trading pada toolbar MT5 dan centang Allow Algo Trading pada tab Common.");
   }

   g_autoLocalBridge = InpAutoLocalBridge;
   MathSrand(GetTickCount());
   g_baseURL = InpServerURL;
   while(StringLen(g_baseURL) > 0 && StringSubstr(g_baseURL, StringLen(g_baseURL) - 1, 1) == "/")
      g_baseURL = StringSubstr(g_baseURL, 0, StringLen(g_baseURL) - 1);

   g_deviceID = LoadOrCreateDeviceID();
   ClearTracked();
   InitRetryQueue();

   SendHeartbeat(true);
   if(g_initialSynced)
      SendPositionsSync();
   EventSetMillisecondTimer(500);
   Print("[ILA] Konektor MT5 aktif. DeviceID=", g_deviceID, " Server=", g_baseURL);
   return INIT_SUCCEEDED;
}

void OnDeinit(const int reason)
{
   EventKillTimer();
   FlushRetryQueue(g_baseURL, InpConnectorToken, g_deviceID);
   Print("[ILA] Konektor MT5 berhenti (reason=", reason, ")");
}

void OnTick()
{
   EvaluateLocalProtection();
}

void OnTimer()
{
   if(g_inTimer)
      return;
   g_inTimer = true;

   // Evaluasi proteksi multi-pair tiap 500ms agar tetap berjalan meski simbol chart tempat EA nempel sedang tidak ada tick.
   EvaluateLocalProtection();

   datetime now = TimeGMT();
   if(now < g_authBackoffUntil)
   {
      g_inTimer = false;
      return;
   }

   if(g_initialSynced)
      FlushRetryQueue(g_baseURL, InpConnectorToken, g_deviceID);

   int retryWait = (g_heartbeatBackoffSec > 3 ? g_heartbeatBackoffSec : 3);
   if(!g_initialSynced)
   {
      // Retry cepat saat startup sampai broker selesai login & server membalas 200.
      if(now - g_lastHeartbeatAttempt >= retryWait)
         SendHeartbeat(true);
   }
   else if(now - g_lastHeartbeat >= 20 && now - g_lastHeartbeatAttempt >= retryWait)
   {
      SendHeartbeat(false);
   }

   if(g_initialSynced && TimeGMT() >= g_authBackoffUntil)
   {
      datetime nowAfterHB = TimeGMT();
      bool periodicDue = (nowAfterHB - g_lastSync >= 60 && nowAfterHB - g_lastSyncAttempt >= 15);
      bool immediateDue = (g_needImmediateSync && nowAfterHB - g_lastSyncAttempt >= 2);
      if(periodicDue || immediateDue)
         SendPositionsSync();
      if(TimeGMT() >= g_authBackoffUntil && TimeGMT() >= g_pollBackoffUntil)
         PollServerCommands();
      if(g_needImmediateSync && TimeGMT() >= g_authBackoffUntil && TimeGMT() - g_lastSyncAttempt >= 2)
         SendPositionsSync();
   }
   g_inTimer = false;
}

//+------------------------------------------------------------------+
//| Tangkap penutupan TP / SL / Manual secara real-time              |
//+------------------------------------------------------------------+
void OnTradeTransaction(
   const MqlTradeTransaction &trans,
   const MqlTradeRequest     &request,
   const MqlTradeResult      &result
)
{
   if(trans.type != TRADE_TRANSACTION_DEAL_ADD || trans.deal == 0)
      return;
   if(!HistoryDealSelect(trans.deal))
   {
      // Riwayat deal broker bisa terlambat beberapa milidetik setelah event;
      // jadwalkan sync segera agar penutupan TP/SL tidak pernah hilang.
      g_needImmediateSync = true;
      return;
   }

   long entry = HistoryDealGetInteger(trans.deal, DEAL_ENTRY);
   if(entry != DEAL_ENTRY_OUT && entry != DEAL_ENTRY_INOUT && entry != DEAL_ENTRY_OUT_BY)
      return;

   ulong posID = (ulong)HistoryDealGetInteger(trans.deal, DEAL_POSITION_ID);
   long reason = HistoryDealGetInteger(trans.deal, DEAL_REASON);
   double exitPrice = HistoryDealGetDouble(trans.deal, DEAL_PRICE);
   double pnl = HistoryDealGetDouble(trans.deal, DEAL_PROFIT)
              + HistoryDealGetDouble(trans.deal, DEAL_SWAP)
              + HistoryDealGetDouble(trans.deal, DEAL_COMMISSION);
   long dealTime = BrokerTimeToUTC(HistoryDealGetInteger(trans.deal, DEAL_TIME));
   string sym = HistoryDealGetString(trans.deal, DEAL_SYMBOL);

   // Cek apakah posisi masih terbuka sebagian (partial close) atau tutup penuh.
   if(PositionSelectByTicket(posID))
   {
      double remLots = PositionGetDouble(POSITION_VOLUME);
      double closedVol = HistoryDealGetDouble(trans.deal, DEAL_VOLUME);
      string ev = StringFormat(
         "{\"event_key\":\"%I64u:PARTIAL_DEAL:%I64u\",\"event_type\":\"PARTIAL_CLOSE\",\"ticket\":\"%I64u\",\"symbol\":\"%s\",\"partial_lot\":%.4f,\"remaining_lots\":%.4f,\"partial_price\":%.5f,\"partial_profit\":%.2f,\"occurred_at\":%I64d}",
         posID, trans.deal, posID, sym, closedVol, remLots, exitPrice, pnl, dealTime
      );
      SendPositionEvent(ev);
      return;
   }

   UntrackPosition(posID);
   string evType = "CLOSED_MANUAL";
   if(reason == DEAL_REASON_TP) evType = "CLOSED_TP";
   else if(reason == DEAL_REASON_SL) evType = "CLOSED_SL";

   string ev = StringFormat(
      "{\"event_key\":\"%I64u:%s:%I64u\",\"event_type\":\"%s\",\"ticket\":\"%I64u\",\"symbol\":\"%s\",\"exit_price\":%.5f,\"profit_loss\":%.2f,\"occurred_at\":%I64d}",
      posID, evType, trans.deal, evType, posID, sym, exitPrice, pnl, dealTime
   );
   SendPositionEvent(ev);
}
//+------------------------------------------------------------------+
