//+------------------------------------------------------------------+
//| SymbolMapper.mqh — Normalisasi & Resolusi Simbol MT5 Dinamis     |
//+------------------------------------------------------------------+
#ifndef __REKAVIA_SYMBOL_MAPPER_MQH__
#define __REKAVIA_SYMBOL_MAPPER_MQH__

bool IsAsciiUpperLetter(const ushort ch)
{
   return (ch >= 'A' && ch <= 'Z');
}

bool IsAsciiUpperAlnum(const ushort ch)
{
   return (ch >= 'A' && ch <= 'Z') || (ch >= '0' && ch <= '9');
}

bool IsAllLettersUpper(const string s)
{
   int n = StringLen(s);
   if(n <= 0)
      return false;
   for(int i = 0; i < n; i++)
      if(!IsAsciiUpperLetter(StringGetCharacter(s, i)))
         return false;
   return true;
}

bool IsAllAlnumUpper(const string s)
{
   int n = StringLen(s);
   if(n <= 0)
      return false;
   for(int i = 0; i < n; i++)
      if(!IsAsciiUpperAlnum(StringGetCharacter(s, i)))
         return false;
   return true;
}

string LookupAliasFamily(const string core)
{
   // Nasdaq 100
   if(core == "USTEC" || core == "NAS100" || core == "US100" || core == "NDX" ||
      core == "NDX100" || core == "NASDAQ" || core == "NASDAQ100" ||
      core == "USTECH" || core == "USTECH100" || core == "USATEC" ||
      core == "USATECH" || core == "UT100" || core == "NQ100" ||
      core == "TECH100" || core == "NAS" || core == "USNDAQ100" ||
      core == "NAS100USD" || core == "USTECUSD" || core == "US100USD")
      return "USTEC";

   // Gold & Silver
   if(core == "GOLD" || core == "XAUUSD" || core == "XAU")
      return "XAUUSD";
   if(core == "SILVER" || core == "XAGUSD" || core == "XAG")
      return "XAGUSD";

   // Dow Jones 30
   if(core == "US30" || core == "DJ30" || core == "DJI30" || core == "WS30" ||
      core == "WALLST30" || core == "USA30" || core == "DOW30" ||
      core == "US30USD" || core == "DJIA")
      return "US30";

   // S&P 500
   if(core == "US500" || core == "SPX500" || core == "SP500" || core == "SPX" ||
      core == "USA500" || core == "US500USD")
      return "US500";

   // Germany 40 / DAX
   if(core == "GER40" || core == "DE40" || core == "DAX40" || core == "DAX" ||
      core == "GER30" || core == "DE30" || core == "GERMANY40" ||
      core == "GER40EUR" || core == "DE40EUR")
      return "GER40";

   // Oil
   if(core == "USOIL" || core == "WTI" || core == "XTIUSD" || core == "WTIUSD" ||
      core == "USOUSD" || core == "CRUDE" || core == "CRUDEOIL" || core == "CL")
      return "USOIL";
   if(core == "UKOIL" || core == "BRENT" || core == "XBRUSD" || core == "UKOUSD")
      return "UKOIL";

   return "";
}

bool IsRecognizedCore(const string s)
{
   int n = StringLen(s);
   if(n <= 0)
      return false;
   if(LookupAliasFamily(s) != "")
      return true;

   string quotes[12] = {"USDT", "USDC", "USD", "EUR", "GBP", "JPY", "CHF", "CAD", "AUD", "NZD", "BTC", "ETH"};
   for(int i = 0; i < 12; i++)
   {
      int qLen = StringLen(quotes[i]);
      if(n > qLen && StringSubstr(s, n - qLen, qLen) == quotes[i])
      {
         int baseLen = n - qLen;
         string base = StringSubstr(s, 0, baseLen);
         if(quotes[i] == "USDT" || quotes[i] == "USDC")
         {
            if(baseLen >= 2 && baseLen <= 6 && IsAllAlnumUpper(base))
               return true;
         }
         else if(baseLen == 3 && IsAllLettersUpper(base))
         {
            return true;
         }
      }
   }
   return false;
}

bool IsSingleLetterBrokerSuffix(const ushort ch)
{
   // Sengaja tidak memuat D, T, Y agar tidak memotong USD, USDT, atau JPY.
   return (ch == 'C' || ch == 'M' || ch == 'S' || ch == 'I' || ch == 'E' ||
           ch == 'F' || ch == 'R' || ch == 'X' || ch == 'P' || ch == 'Z' ||
           ch == 'K' || ch == 'V' || ch == 'Q' || ch == 'W' || ch == 'L' ||
           ch == 'N' || ch == 'O');
}

string StripSymbolCore(const string raw)
{
   string s = raw;
   StringToUpper(s);
   StringTrimLeft(s);
   StringTrimRight(s);
   if(s == "")
      return "";

   // Slash pada pair ("EUR/USD", "BTC/USDT") bukan suffix broker.
   StringReplace(s, "/", "");

   // Buang prefix broker (#, ., _, $).
   while(StringLen(s) > 0)
   {
      ushort c = StringGetCharacter(s, 0);
      if(c == '#' || c == '.' || c == '_' || c == '$')
         s = StringSubstr(s, 1);
      else
         break;
   }

   // Buang suffix setelah pemisah umum (".r", ".cash", "+ec", "#pro", "-m", "_raw", spasi).
   string seps[6] = {".", "+", "#", "-", "_", " "};
   for(int i = 0; i < 6; i++)
   {
      int idx = StringFind(s, seps[i]);
      if(idx > 0)
         s = StringSubstr(s, 0, idx);
   }

   // Buang akhiran kata broker berulang selama inti depannya dikenali.
   string words[21] = {
      "MICRO", "CASH", "CENT", "MINI", "PRIME", "ZERO", "SPOT", "PERP",
      "PRO", "RAW", "ECN", "STD", "VIP", "STP", "SBX", "CFD", "MKT",
      "SB", "FX", "EC", "LS"
   };
   bool changed = true;
   while(changed)
   {
      changed = false;
      int curLen = StringLen(s);
      for(int i = 0; i < 21; i++)
      {
         int wLen = StringLen(words[i]);
         if(curLen > wLen + 2 && StringSubstr(s, curLen - wLen, wLen) == words[i])
         {
            string prefix = StringSubstr(s, 0, curLen - wLen);
            if(IsRecognizedCore(prefix))
            {
               s = prefix;
               changed = true;
               break;
            }
         }
      }
   }

   // Buang 1 huruf suffix broker (mis. XAUUSDc, BTCUSDTc, USTECc, EURUSDm)
   // hanya bila inti depannya dikenali.
   int len = StringLen(s);
   if(len >= 4 && IsSingleLetterBrokerSuffix(StringGetCharacter(s, len - 1)))
   {
      string prefix = StringSubstr(s, 0, len - 1);
      if(IsRecognizedCore(prefix))
         s = prefix;
   }

   return s;
}

string NormalizeCanonicalSymbol(const string raw)
{
   string core = StripSymbolCore(raw);
   if(core == "")
      return "";
   string fam = LookupAliasFamily(core);
   if(fam != "")
      return fam;
   return core;
}

string CryptoCrossFallback(const string core)
{
   int n = StringLen(core);
   if(n > 4 && StringSubstr(core, n - 4, 4) == "USDT")
   {
      string base = StringSubstr(core, 0, n - 4);
      if(StringLen(base) >= 2 && StringLen(base) <= 6)
         return base + "USD";
   }
   if(n > 3 && StringSubstr(core, n - 3, 3) == "USD")
   {
      string base = StringSubstr(core, 0, n - 3);
      if(base == "BTC" || base == "ETH" || base == "SOL" || base == "BNB" ||
         base == "XRP" || base == "ADA" || base == "DOGE" || base == "LTC" ||
         base == "AVAX" || base == "LINK" || base == "DOT")
         return base + "USDT";
   }
   return "";
}

bool LooksLikeExpiryContract(const string rawUpper)
{
   int n = StringLen(rawUpper);
   if(n < 5)
      return false;
   ushort sep = StringGetCharacter(rawUpper, n - 4);
   if(sep != '_' && sep != '-' && sep != '.')
      return false;
   ushort m = StringGetCharacter(rawUpper, n - 3);
   ushort d1 = StringGetCharacter(rawUpper, n - 2);
   ushort d2 = StringGetCharacter(rawUpper, n - 1);
   if(d1 < '0' || d1 > '9' || d2 < '0' || d2 > '9')
      return false;
   return (m == 'F' || m == 'G' || m == 'H' || m == 'J' || m == 'K' || m == 'M' ||
           m == 'N' || m == 'Q' || m == 'U' || m == 'V' || m == 'X' || m == 'Z');
}

bool IsSymbolTradeable(const string name)
{
   long mode = SymbolInfoInteger(name, SYMBOL_TRADE_MODE);
   return (mode == SYMBOL_TRADE_MODE_FULL);
}

int ScoreBrokerSymbol(
   const string name,
   const string targetRaw,
   const string targetCore,
   const string targetCanon,
   const string targetCross
)
{
   string candRaw = name;
   StringToUpper(candRaw);
   StringTrimLeft(candRaw);
   StringTrimRight(candRaw);
   if(candRaw == "")
      return 0;

   int score = 0;
   if(candRaw == targetRaw)
   {
      score = 100;
   }
   else
   {
      string core = StripSymbolCore(candRaw);
      string canon = NormalizeCanonicalSymbol(candRaw);
      if(core != "" && core == targetCore)
         score = 90;
      else if(canon != "" && canon == targetCanon)
         score = 80;
      else if(targetCross != "" && core == targetCross)
         score = 60;
   }

   // Fallback metadata resmi MT5 (SYMBOL_CURRENCY_BASE + SYMBOL_CURRENCY_PROFIT).
   if(score < 70)
   {
      string baseCur = SymbolInfoString(name, SYMBOL_CURRENCY_BASE);
      string profCur = SymbolInfoString(name, SYMBOL_CURRENCY_PROFIT);
      StringToUpper(baseCur);
      StringToUpper(profCur);
      if(profCur == "USC" || profCur == "USX")
         profCur = "USD";
      if(baseCur != "" && profCur != "")
      {
         string pair = baseCur + profCur;
         if(pair == targetCore || NormalizeCanonicalSymbol(pair) == targetCanon)
            score = 70;
         else if(targetCross != "" && pair == targetCross && score < 55)
            score = 55;
      }
   }

   if(score > 0 && LooksLikeExpiryContract(candRaw))
      score -= 15;

   return score;
}

// Cari nama simbol asli broker yang benar-benar bisa di-trade (TRADE_MODE_FULL).
string ResolveBrokerSymbol(const string canonical, const bool allowPrefixSuffix)
{
   string targetRaw = canonical;
   StringToUpper(targetRaw);
   StringTrimLeft(targetRaw);
   StringTrimRight(targetRaw);
   string targetCore = StripSymbolCore(targetRaw);
   string targetCanon = NormalizeCanonicalSymbol(targetRaw);
   if(targetCanon == "")
      return "";
   string targetCross = CryptoCrossFallback(targetCore);

   // 1. Cek kecocokan langsung dan pastikan benar-benar TRADE_MODE_FULL (bukan view-only).
   if(SymbolSelect(canonical, true) && IsSymbolTradeable(canonical))
      return canonical;

   if(!allowPrefixSuffix)
      return "";

   // 2. Pindai seluruh simbol yang tersedia di terminal MT5 (Market Watch dulu, lalu semua).
   string bestName = "";
   int bestScore = 0;
   bool bestPreferred = false;

   for(int pass = 0; pass < 2; pass++)
   {
      bool selectedOnly = (pass == 0);
      int total = SymbolsTotal(selectedOnly);
      for(int i = 0; i < total; i++)
      {
         string name = SymbolName(i, selectedOnly);
         if(!IsSymbolTradeable(name))
            continue;

         int sc = ScoreBrokerSymbol(name, targetRaw, targetCore, targetCanon, targetCross);
         if(sc <= 0)
            continue;

         bool better = false;
         if(sc > bestScore)
            better = true;
         else if(sc == bestScore)
         {
            if(selectedOnly && !bestPreferred)
               better = true;
            else if(selectedOnly == bestPreferred && StringLen(name) < StringLen(bestName))
               better = true;
         }

         if(better)
         {
            bestName = name;
            bestScore = sc;
            bestPreferred = selectedOnly;
         }
      }
      // Jika sudah ketemu kecocokan langsung/core/alias di Market Watch, langsung pakai.
      if(pass == 0 && bestScore >= 80)
         break;
   }

   if(bestName != "")
   {
      SymbolSelect(bestName, true);
      return bestName;
   }
   return "";
}

// Bangun JSON array daftar simbol tradeable (maks 120 simbol) untuk heartbeat.
// Pass 1 membaca Market Watch; Pass 2 melengkapi dari seluruh simbol broker tanpa
// memaksa Show All agar terminal tetap ringan namun ILA tetap mengetahui ketersediaan pair.
string BuildMarketWatchSymbolsJSON()
{
   int totalSelected = SymbolsTotal(true);
   int added = 0;
   string json = "[";
   for(int i = 0; i < totalSelected && added < 120; i++)
   {
      string sym = SymbolName(i, true);
      if(!IsSymbolTradeable(sym))
         continue;
      if(added > 0)
         json += ",";
      json += "\"" + sym + "\"";
      added++;
   }

   if(added < 120)
   {
      int totalAll = SymbolsTotal(false);
      for(int i = 0; i < totalAll && added < 120; i++)
      {
         string sym = SymbolName(i, false);
         if(SymbolInfoInteger(sym, SYMBOL_SELECT))
            continue;
         if(!IsSymbolTradeable(sym))
            continue;
         if(!IsRecognizedCore(StripSymbolCore(sym)))
            continue;
         if(added > 0)
            json += ",";
         json += "\"" + sym + "\"";
         added++;
      }
   }

   json += "]";
   return json;
}

#endif
