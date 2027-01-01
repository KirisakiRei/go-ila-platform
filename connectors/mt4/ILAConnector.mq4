//+------------------------------------------------------------------+
//| ILAConnector.mq4                                                 |
//| Local Connector EA untuk MetaTrader 4 (Zero DLL, Zero Leak)      |
//| Eksekusi langsung dari IP perangkat Anda + sinkronisasi jurnal.  |
//+------------------------------------------------------------------+
#property copyright "ILA Platform"
#property version   "1.00"
#property strict

#include "include\JsonLite.mqh"
#include "include\SymbolMapper.mqh"
#include "include\LotCalculator.mqh"
#include "include\HttpClient.mqh"

input string InpConnectorToken          = "";                           // Connector Token dari app.ilatrading.com/akun
input string InpServerURL               = "https://api.ilatrading.com"; // URL Server ILA Platform
input long   InpMagicNumber             = 0;                            // Magic Number unik akun (dari file .set)
input int    InpMaxJitterMs             = 300;                          // Jeda acak ringan (ms) anti-serempak (0..3000)
input bool   InpAllowCustomPrefixSuffix = true;                         // Cocokkan suffix simbol broker otomatis (.r, .raw, GOLD, dll.)
input bool   InpAutoLocalBridge         = true;                         // Otomatis lewat ILA Desktop Bridge (tanpa setting WebRequest)

#define MAX_TRACKED_POSITIONS 64
#define MAX_PROT_RULES        4

struct TrackedPos
{
   bool   active;
   int    ticket;
   string symbol;
   string side;
   int    magic;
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

TrackedPos g_tracked[MAX_TRACKED_POSITIONS];
string     g_deviceID             = "";
string     g_baseURL              = "";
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
//| Device ID persisten di MQL4\Files\rekavia_device.dat             |
//+------------------------------------------------------------------+
string LoadOrCreateDeviceID()
{
   const string fname = "rekavia_device.dat";
   int h = FileOpen(fname, FILE_READ | FILE_TXT | FILE_ANSI);
   if(h != INVALID_HANDLE)
   {
      string saved = FileReadString(h);
      FileClose(h);
      saved = StringTrimLeft(saved);
      saved = StringTrimRight(saved);
      if(StringLen(saved) >= 8)
         return saved;
   }
   MathSrand((uint)GetTickCount() ^ (uint)AccountInfoInteger(ACCOUNT_LOGIN));
   string generated = StringFormat("mt4-%I64d-%04X%04X",
      (long)AccountInfoInteger(ACCOUNT_LOGIN), MathRand(), MathRand());
   h = FileOpen(fname, FILE_WRITE | FILE_TXT | FILE_ANSI);
   if(h != INVALID_HANDLE)
   {
      FileWriteString(h, generated);
      FileClose(h);
   }
   return generated;
}

int CountOpenMarketOrders()
{
   int count = 0;
   int total = OrdersTotal();
   for(int i = 0; i < total; i++)
   {
      if(!OrderSelect(i, SELECT_BY_POS, MODE_TRADES))
         continue;
      int t = OrderType();
      if(t == OP_BUY || t == OP_SELL)
         count++;
   }
   return count;
}

void ClearTracked()
{
   for(int i = 0; i < MAX_TRACKED_POSITIONS; i++)
      g_tracked[i].active = false;
}

void TrackPosition(
   const int    ticket,
   const string symbol,
   const string side,
   const int    magic,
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
         g_tracked[i].magic            = magic;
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

void RehydrateTrackedFromHeartbeat(const string resp)
{
   string posItems[];
   int count = JsonSplitObjectArray(resp, "open_positions", posItems, MAX_TRACKED_POSITIONS);
   for(int idx = 0; idx < count; idx++)
   {
      string ticketStr = JsonGetString(posItems[idx], "ticket");
      if(ticketStr == "")
         continue;
      int ticket = (int)StringToInteger(ticketStr);
      if(ticket <= 0)
         continue;

      int slStep = (int)JsonGetLong(posItems[idx], "sl_step_done", 0);
      int pStep  = (int)JsonGetLong(posItems[idx], "partial_step_done", 0);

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

      if(!OrderSelect(ticket, SELECT_BY_TICKET, MODE_TRADES) || OrderCloseTime() > 0)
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

      string brokerSym = OrderSymbol();
      string side = JsonGetString(posItems[idx], "side");
      StringToUpper(side);
      if(side == "")
         side = (OrderType() == OP_BUY) ? "BUY" : "SELL";

      double openPrice = JsonGetDouble(posItems[idx], "open_price", 0.0);
      if(openPrice <= 0.0)
         openPrice = OrderOpenPrice();
      double initSL = JsonGetDouble(posItems[idx], "initial_sl", 0.0);
      if(initSL <= 0.0)
         initSL = OrderStopLoss();
      double initLots = JsonGetDouble(posItems[idx], "initial_lots", 0.0);
      if(initLots <= 0.0)
         initLots = OrderLots();
      double sigEntry = JsonGetDouble(posItems[idx], "signal_entry_price", 0.0);

      TrackPosition(ticket, brokerSym, side, OrderMagicNumber(), openPrice, initSL, initLots, slCount, slTrig, slMove, partialCount, pTrig, pPct, slStep, pStep, sigEntry);
      Print("[ILA-MT4] Memulihkan proteksi posisi #", ticket, " (", brokerSym, " SL=", slStep, "/", slCount, " Partial=", pStep, "/", partialCount, ")");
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
      Print("[ILA-MT4] KONFLIK LEASE: token akun ini sudah aktif di chart/PC lain. Lepas salah satu EA. Coba lagi dalam ", waitSec, "d.");
   else if(code == 403)
      Print("[ILA-MT4] TOKEN TERIKAT: token ini sudah dikunci ke nomor akun MT4 lain. Coba lagi dalam ", waitSec, "d.");
   else if(code == 401)
      Print("[ILA-MT4] TOKEN TIDAK SAH: periksa InpConnectorToken di app.ilatrading.com/akun. Coba lagi dalam ", waitSec, "d.");
}

//+------------------------------------------------------------------+
//| Heartbeat berkala (20 detik)                                     |
//+------------------------------------------------------------------+
void SendHeartbeat(const bool includeSymbols)
{
   long login = (long)AccountInfoInteger(ACCOUNT_LOGIN);
   if(login <= 0)
   {
      static datetime s_lastWaitLog = 0;
      datetime nowWait = TimeGMT();
      if(nowWait - s_lastWaitLog >= 30)
      {
         s_lastWaitLog = nowWait;
         Print("[ILA-MT4] Menunggu terminal MT4 login ke akun broker sebelum mengirim heartbeat...");
      }
      return;
   }
   string server = AccountInfoString(ACCOUNT_SERVER);
   string currency = AccountInfoString(ACCOUNT_CURRENCY);
   double balance = AccountInfoDouble(ACCOUNT_BALANCE);
   double equity = AccountInfoDouble(ACCOUNT_EQUITY);
   int openCount = CountOpenMarketOrders();

   string body = StringFormat(
      "{\"device_name\":\"MT4-%I64d\",\"client_version\":\"%s\",\"broker_login\":\"%I64d\",\"broker_server\":\"%s\",\"currency\":\"%s\",\"latency_ms\":%d,\"balance\":%.2f,\"equity\":%.2f,\"open_positions_count\":%d",
      login, ILA_MT4_CLIENT_VERSION, login, JsonEscape(server), JsonEscape(currency), g_lastLatencyMS, balance, equity, openCount
   );
   if(includeSymbols)
      body += ",\"symbols\":" + BuildMarketWatchSymbolsJSON();
   body += "}";

   g_lastHeartbeatAttempt = TimeGMT();
   string resp = "";
   int lat = 0;
   int code = ConnectorHTTP(g_baseURL, InpConnectorToken, g_deviceID, "POST", "/api/v1/connector/heartbeat", body, 5000, resp, lat);
   if(lat > 0)
      g_lastLatencyMS = lat;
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
      Print("[ILA-MT4] Gagal koneksi: buka aplikasi ILA Platform Desktop di PC ini, atau tambahkan ", g_baseURL, " ke Tools -> Options -> Expert Advisors -> Allow WebRequest.");
   }
   else
   {
      g_heartbeatBackoffSec = 5;
   }
}

//+------------------------------------------------------------------+
//| Konversi timestamp server broker ke Unix UTC                     |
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
   offsetSec = (long)MathRound((double)offsetSec / 900.0) * 900;
   return brokerTime - offsetSec;
}

string InferMT4CloseReason(const string comment, const double closePrice, const double tp, const double sl, const double point)
{
   string lc = comment;
   StringToLower(lc);
   if(StringFind(lc, "[tp]") >= 0)
      return "CLOSED_TP";
   if(StringFind(lc, "[sl]") >= 0)
      return "CLOSED_SL";
   double tol = (point > 0.0) ? point * 5.0 : 0.0001;
   if(tp > 0.0 && MathAbs(closePrice - tp) <= tol)
      return "CLOSED_TP";
   if(sl > 0.0 && MathAbs(closePrice - sl) <= tol)
      return "CLOSED_SL";
   return "";
}

//+------------------------------------------------------------------+
//| Rekonsiliasi posisi terbuka & riwayat tutup 7 hari terakhir      |
//+------------------------------------------------------------------+
void SendPositionsSync()
{
   string openArr = "[";
   int openTotal = OrdersTotal();
   for(int i = 0; i < openTotal; i++)
   {
      if(!OrderSelect(i, SELECT_BY_POS, MODE_TRADES))
         continue;
      int t = OrderType();
      if(t != OP_BUY && t != OP_SELL)
         continue;
      if(StringLen(openArr) > 1)
         openArr += ",";
      openArr += "\"" + IntegerToString(OrderTicket()) + "\"";
   }
   openArr += "]";

   string closedArr = "[";
   long cutoff = (long)TimeCurrent() - 7 * 86400;
   int histTotal = OrdersHistoryTotal();
   int added = 0;
   for(int i = histTotal - 1; i >= 0 && added < 100; i--)
   {
      if(!OrderSelect(i, SELECT_BY_POS, MODE_HISTORY))
         continue;
      int t = OrderType();
      if(t != OP_BUY && t != OP_SELL)
         continue;
      long ct = (long)OrderCloseTime();
      if(ct <= 0 || (cutoff > 0 && ct < cutoff))
         continue;

      string sym = OrderSymbol();
      double pt = SymbolInfoDouble(sym, SYMBOL_POINT);
      string status = InferMT4CloseReason(OrderComment(), OrderClosePrice(), OrderTakeProfit(), OrderStopLoss(), pt);
      double pnl = OrderProfit() + OrderSwap() + OrderCommission();
      long closedAt = BrokerTimeToUTC(ct);

      if(added > 0)
         closedArr += ",";
      closedArr += StringFormat(
         "{\"ticket\":\"%d\",\"reason\":\"%s\",\"exit_price\":%.5f,\"profit_loss\":%.2f,\"closed_at\":%I64d}",
         OrderTicket(), status, OrderClosePrice(), pnl, closedAt
      );
      added++;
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

void SendPositionEvent(const string body)
{
   string resp = "";
   int lat = 0;
   int code = ConnectorHTTP(g_baseURL, InpConnectorToken, g_deviceID, "POST", "/api/v1/connector/events", body, 5000, resp, lat);
   if(code < 200 || code >= 300)
      EnqueueRetry("POST", "/api/v1/connector/events", body);
}

// Cari tiket baru yang dibuat broker MT4 sesudah OrderClose parsial (comment "from #<oldTicket>").
int FindMT4PartialRemainderTicket(const int oldTicket, const string sym, const int magic, const int wantType, const double origOpenPrice)
{
   string needle = "#" + IntegerToString(oldTicket);
   int bestFallback = 0;
   int total = OrdersTotal();
   for(int i = total - 1; i >= 0; i--)
   {
      if(!OrderSelect(i, SELECT_BY_POS, MODE_TRADES))
         continue;
      int tkt = OrderTicket();
      if(tkt == oldTicket)
         continue;
      if(OrderSymbol() != sym || OrderType() != wantType)
         continue;
      if(magic > 0 && OrderMagicNumber() != magic)
         continue;
      if(StringFind(OrderComment(), needle) >= 0)
         return tkt;
      if(MathAbs(OrderOpenPrice() - origOpenPrice) <= SymbolInfoDouble(sym, SYMBOL_POINT) * 2.0 && tkt > bestFallback)
         bestFallback = tkt;
   }
   return bestFallback;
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
      Print("[ILA-MT4] Perintah ", cmdID, " batal diklaim (HTTP ", ackCode, ")");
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
   int magic = (int)(InpMagicNumber > 0 ? InpMagicNumber : JsonGetLong(payload, "magic_number", 0));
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

   string reportPath = "/api/v1/connector/commands/" + cmdID + "/report";

   // 3. Resolusi simbol asli broker.
   string brokerSym = ResolveBrokerSymbol(canonicalSym, InpAllowCustomPrefixSuffix);
   if(brokerSym == "")
   {
      string rej = "{\"status\":\"REJECTED\",\"error_code\":\"SYMBOL_NOT_FOUND\",\"error_message\":\"Simbol " + JsonEscape(canonicalSym) + " tidak ditemukan di Market Watch MT4\"}";
      string r = "";
      int l = 0;
      if(ConnectorHTTP(g_baseURL, InpConnectorToken, g_deviceID, "POST", reportPath, rej, 5000, r, l) != 200)
         EnqueueRetry("POST", reportPath, rej);
      return;
   }

   // 4. Cek harga live & slippage guard lokal.
   double ask = 0.0;
   double bid = 0.0;
   for(int wait = 0; wait < 10; wait++)
   {
      RefreshRates();
      ask = MarketInfo(brokerSym, MODE_ASK);
      bid = MarketInfo(brokerSym, MODE_BID);
      if(ask > 0.0 && bid > 0.0)
         break;
      Sleep(50);
   }
   double execPrice = (side == "BUY") ? ask : bid;
   if(execPrice <= 0.0)
   {
      string rej = "{\"status\":\"REJECTED\",\"error_code\":\"NO_QUOTE\",\"error_message\":\"Harga live simbol " + JsonEscape(brokerSym) + " belum tersedia di MT4\"}";
      string r = "";
      int l = 0;
      if(ConnectorHTTP(g_baseURL, InpConnectorToken, g_deviceID, "POST", reportPath, rej, 5000, r, l) != 200)
         EnqueueRetry("POST", reportPath, rej);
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
         if(ConnectorHTTP(g_baseURL, InpConnectorToken, g_deviceID, "POST", reportPath, rej, 5000, r, l) != 200)
            EnqueueRetry("POST", reportPath, rej);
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
            if(ConnectorHTTP(g_baseURL, InpConnectorToken, g_deviceID, "POST", reportPath, rej, 5000, r, l) != 200)
               EnqueueRetry("POST", reportPath, rej);
            return;
         }
      }
   }

   if((side == "BUY" && ((sl > 0.0 && execPrice <= sl) || (tp > 0.0 && execPrice >= tp))) ||
      (side == "SELL" && ((sl > 0.0 && execPrice >= sl) || (tp > 0.0 && execPrice <= tp))))
   {
      string rej = StringFormat("{\"status\":\"REJECTED\",\"error_code\":\"PRICE_BEYOND_BARRIER\",\"error_message\":\"Harga live %s sudah melewati batas SL/TP sinyal\"}", DoubleToString(execPrice, digits));
      string r = "";
      int l = 0;
      if(ConnectorHTTP(g_baseURL, InpConnectorToken, g_deviceID, "POST", reportPath, rej, 5000, r, l) != 200)
         EnqueueRetry("POST", reportPath, rej);
      return;
   }

   // 5. Hitung lot presisi & kirim order (Comment KOSONG agar bebas jejak bot).
   double lots = CalculateOrderLots(brokerSym, riskMode, riskPct, fixedLot, execPrice, sl, riskBasis, riskBaseEquity);
   double normSL = sl > 0.0 ? NormalizeDouble(sl, digits) : 0.0;
   double normTP = tp > 0.0 ? NormalizeDouble(tp, digits) : 0.0;
   int orderCmd = (side == "BUY") ? OP_BUY : OP_SELL;

   ResetLastError();
   int ticket = OrderSend(brokerSym, orderCmd, lots, NormalizeDouble(execPrice, digits), 30, normSL, normTP, "", magic, 0, clrNONE);
   int sendErr = GetLastError();

   // Fallback broker ECN/STP MT4 yang menolak SL/TP saat OrderSend (error 130): buka market dulu lalu OrderModify.
   if(ticket < 0 && sendErr == 130 && (normSL > 0.0 || normTP > 0.0))
   {
      RefreshRates();
      double retryPrice = (side == "BUY") ? MarketInfo(brokerSym, MODE_ASK) : MarketInfo(brokerSym, MODE_BID);
      ResetLastError();
      ticket = OrderSend(brokerSym, orderCmd, lots, NormalizeDouble(retryPrice, digits), 30, 0.0, 0.0, "", magic, 0, clrNONE);
      sendErr = GetLastError();
      if(ticket > 0 && OrderSelect(ticket, SELECT_BY_TICKET, MODE_TRADES))
      {
         if(!OrderModify(ticket, OrderOpenPrice(), normSL, normTP, 0, clrNONE))
            Print("[ILA-MT4] Peringatan: OrderModify SL/TP pasca-ECN gagal pada #", ticket, " err=", GetLastError());
      }
   }

   string repResp = "";
   int repLat = 0;

   if(ticket < 0)
   {
      string rej = StringFormat(
         "{\"status\":\"REJECTED\",\"error_code\":\"MT4_%d\",\"error_message\":\"OrderSend gagal (error %d)\"}",
         sendErr, sendErr
      );
      if(ConnectorHTTP(g_baseURL, InpConnectorToken, g_deviceID, "POST", reportPath, rej, 5000, repResp, repLat) != 200)
         EnqueueRetry("POST", reportPath, rej);
      return;
   }

   double fillPrice = execPrice;
   if(OrderSelect(ticket, SELECT_BY_TICKET, MODE_TRADES))
   {
      fillPrice = OrderOpenPrice();
      lots = OrderLots();
   }

   TrackPosition(ticket, brokerSym, side, magic, fillPrice, normSL, lots, slCount, slTrig, slMove, partialCount, pTrig, pPct, 0, 0, entryRef);

   string rep = StringFormat(
      "{\"status\":\"EXECUTED\",\"ticket\":\"%d\",\"executed_price\":%.5f,\"lots\":%.4f,\"stop_loss\":%.5f,\"take_profit\":%.5f,\"risk_percent\":%.2f,\"opened_at\":%I64d}",
      ticket, fillPrice, lots, normSL, normTP, riskPct, (long)TimeGMT()
   );
   if(ConnectorHTTP(g_baseURL, InpConnectorToken, g_deviceID, "POST", reportPath, rep, 5000, repResp, repLat) != 200)
      EnqueueRetry("POST", reportPath, rep);
}

void PollServerCommands()
{
   string resp = "";
   int lat = 0;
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
      g_pollBackoffUntil = TimeGMT() + 5;
   }
}

void ReportClosedTrackedTicket(const int ticket, const string fallbackSym)
{
   if(!OrderSelect(ticket, SELECT_BY_TICKET, MODE_HISTORY) || OrderCloseTime() <= 0)
   {
      g_needImmediateSync = true;
      return;
   }
   string sym = OrderSymbol();
   if(sym == "")
      sym = fallbackSym;
   double pt = SymbolInfoDouble(sym, SYMBOL_POINT);
   string evType = InferMT4CloseReason(OrderComment(), OrderClosePrice(), OrderTakeProfit(), OrderStopLoss(), pt);
   if(evType == "")
      evType = "CLOSED_MANUAL";
   double pnl = OrderProfit() + OrderSwap() + OrderCommission();
   long closedAt = BrokerTimeToUTC((long)OrderCloseTime());

   string ev = StringFormat(
      "{\"event_key\":\"mt4:%d:CLOSE:%I64d\",\"event_type\":\"%s\",\"ticket\":\"%d\",\"symbol\":\"%s\",\"exit_price\":%.5f,\"profit_loss\":%.2f,\"occurred_at\":%I64d}",
      ticket, closedAt, evType, ticket, JsonEscape(sym), OrderClosePrice(), pnl, closedAt
   );
   SendPositionEvent(ev);
   g_needImmediateSync = true;
}

//+------------------------------------------------------------------+
//| Evaluasi lokal Auto BE, Partial Close (w/ Ticket Remap) & Close  |
//+------------------------------------------------------------------+
void EvaluateLocalProtection()
{
   int curOpen = CountOpenMarketOrders();
   if(g_lastOpenCount >= 0 && curOpen < g_lastOpenCount)
      g_needImmediateSync = true;
   g_lastOpenCount = curOpen;

   for(int i = 0; i < MAX_TRACKED_POSITIONS; i++)
   {
      if(!g_tracked[i].active)
         continue;
      if(!OrderSelect(g_tracked[i].ticket, SELECT_BY_TICKET, MODE_TRADES) || OrderCloseTime() > 0)
      {
         int closedTkt = g_tracked[i].ticket;
         string closedSym = g_tracked[i].symbol;
         g_tracked[i].active = false;
         ReportClosedTrackedTicket(closedTkt, closedSym);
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
      RefreshRates();
      double curPrice = (g_tracked[i].side == "BUY")
         ? MarketInfo(sym, MODE_BID)
         : MarketInfo(sym, MODE_ASK);
      if(curPrice <= 0.0)
         continue;
      double dir = (g_tracked[i].side == "BUY") ? 1.0 : -1.0;
      double currentR = ((curPrice - refEntry) * dir) / riskDist;

      // 1. Multi-step Auto Move SL lokal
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
            double tp = OrderTakeProfit();
            double curSL = OrderStopLoss();
            double openP = OrderOpenPrice();
            double newSL = 0.0;
            if(g_tracked[i].slMoveToR[targetIdx] <= 0.0)
            {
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
            else if(priceOnProfitSide && OrderModify(g_tracked[i].ticket, openP, newSL, tp, 0, clrNONE))
            {
               g_tracked[i].slStepDone = targetIdx + 1;
               long nowTs = (long)TimeGMT();
               string ev = StringFormat(
                  "{\"event_key\":\"mt4:%d:SL%d:%I64d\",\"event_type\":\"BREAKEVEN\",\"ticket\":\"%d\",\"symbol\":\"%s\",\"stop_loss\":%.5f,\"occurred_at\":%I64d}",
                  g_tracked[i].ticket, targetIdx + 1, nowTs, g_tracked[i].ticket, JsonEscape(sym), newSL, nowTs
               );
               SendPositionEvent(ev);
            }
         }
      }

      // 2. Multi-step Partial Close lokal (MT4 membuat tiket baru untuk sisa lot)
      while(g_tracked[i].partialStepDone < g_tracked[i].partialRuleCount)
      {
         int pi = g_tracked[i].partialStepDone;
         if(currentR < g_tracked[i].partialTriggerR[pi])
            break;
         if(!OrderSelect(g_tracked[i].ticket, SELECT_BY_TICKET, MODE_TRADES) || OrderCloseTime() > 0)
            break;

         double curLots = OrderLots();
         double baseLots = g_tracked[i].initialLots > 0.0 ? g_tracked[i].initialLots : curLots;
         double closeLots = ClampVolume(sym, baseLots * (g_tracked[i].partialPercent[pi] / 100.0));
         double minVol = SymbolInfoDouble(sym, SYMBOL_VOLUME_MIN);
         if(closeLots >= minVol && (curLots - closeLots) >= minVol)
         {
            int oldTicket = g_tracked[i].ticket;
            int orderType = OrderType();
            double closePrice = (orderType == OP_BUY) ? MarketInfo(sym, MODE_BID) : MarketInfo(sym, MODE_ASK);
            if(OrderClose(oldTicket, closeLots, NormalizeDouble(closePrice, digits), 30, clrNONE))
            {
               g_tracked[i].partialStepDone = pi + 1;
               double partialProfit = 0.0;
               double actualClosePrice = closePrice;
               if(OrderSelect(oldTicket, SELECT_BY_TICKET, MODE_HISTORY))
               {
                  partialProfit = OrderProfit() + OrderSwap() + OrderCommission();
                  if(OrderClosePrice() > 0.0)
                     actualClosePrice = OrderClosePrice();
               }

               int newTicket = FindMT4PartialRemainderTicket(oldTicket, sym, g_tracked[i].magic, orderType, g_tracked[i].openPrice);
               double remLots = MathMax(0.0, curLots - closeLots);
               if(newTicket > 0 && OrderSelect(newTicket, SELECT_BY_TICKET, MODE_TRADES))
               {
                  g_tracked[i].ticket = newTicket;
                  remLots = OrderLots();
               }

               long nowTs = (long)TimeGMT();
               string newTicketField = (newTicket > 0) ? StringFormat(",\"new_ticket\":\"%d\"", newTicket) : "";
               string ev = StringFormat(
                  "{\"event_key\":\"mt4:%d:P%d:%I64d\",\"event_type\":\"PARTIAL_CLOSE\",\"ticket\":\"%d\"%s,\"symbol\":\"%s\",\"partial_lot\":%.4f,\"remaining_lots\":%.4f,\"partial_price\":%.5f,\"partial_profit\":%.2f,\"occurred_at\":%I64d}",
                  oldTicket, pi + 1, nowTs, oldTicket, newTicketField, JsonEscape(sym), closeLots, remLots, actualClosePrice, partialProfit, nowTs
               );
               SendPositionEvent(ev);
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
//| Lifecycle MT4                                                    |
//+------------------------------------------------------------------+
int OnInit()
{
   if(StringLen(InpConnectorToken) < 10)
   {
      Print("[ILA-MT4] InpConnectorToken kosong. Tempel token dari https://app.ilatrading.com/akun atau Load file .set.");
      return INIT_PARAMETERS_INCORRECT;
   }
   if(!IsTradeAllowed())
   {
      Print("[ILA-MT4] Aktifkan tombol AutoTrading pada toolbar MT4 dan centang Allow live trading pada tab Common.");
   }

   g_autoLocalBridge = InpAutoLocalBridge;
   MathSrand((uint)GetTickCount());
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
   Print("[ILA-MT4] Konektor MT4 aktif. DeviceID=", g_deviceID, " Server=", g_baseURL);
   return INIT_SUCCEEDED;
}

void OnDeinit(const int reason)
{
   EventKillTimer();
   FlushRetryQueue(g_baseURL, InpConnectorToken, g_deviceID);
   Print("[ILA-MT4] Konektor MT4 berhenti (reason=", reason, ")");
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
      if(now - g_lastHeartbeatAttempt >= retryWait)
         SendHeartbeat(true);
   }
   else if(now - g_lastHeartbeat >= 20 && now - g_lastHeartbeatAttempt >= retryWait)
   {
      SendHeartbeat(false);
   }

   if(g_initialSynced && (g_needImmediateSync || now - g_lastSync >= 30) && now - g_lastSyncAttempt >= 3)
   {
      SendPositionsSync();
   }

   if(g_initialSynced && now >= g_pollBackoffUntil)
   {
      PollServerCommands();
   }

   g_inTimer = false;
}
//+------------------------------------------------------------------+
