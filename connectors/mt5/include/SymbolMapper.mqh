//+------------------------------------------------------------------+
//| SymbolMapper.mqh — Normalisasi simbol broker MT5 otomatis        |
//+------------------------------------------------------------------+
#ifndef __REKAVIA_SYMBOL_MAPPER_MQH__
#define __REKAVIA_SYMBOL_MAPPER_MQH__

string NormalizeCanonicalSymbol(const string raw)
{
   string s = raw;
   StringToUpper(s);
   StringTrimLeft(s);
   StringTrimRight(s);

   // Buang suffix umum seperti .r, .raw, .cash, +ec, #, _pro, -m
   string seps[5] = {".", "+", "#", "-", "_"};
   for(int i = 0; i < 5; i++)
   {
      int idx = StringFind(s, seps[i]);
      if(idx > 0)
         s = StringSubstr(s, 0, idx);
   }
   // Buang suffix satu huruf kecil di broker (mis. XAUUSDm -> XAUUSD)
   if(StringLen(s) == 7 && StringSubstr(s, 6, 1) == "M")
      s = StringSubstr(s, 0, 6);

   if(s == "GOLD" || s == "XAUUSD") return "XAUUSD";
   if(s == "SILVER" || s == "XAGUSD") return "XAGUSD";
   if(s == "USTEC" || s == "NAS100" || s == "US100" || s == "NDX100" || s == "USTECH100") return "USTEC";
   if(s == "US30" || s == "DJ30" || s == "WS30" || s == "DJI30") return "US30";
   if(s == "US500" || s == "SPX500" || s == "SP500") return "US500";
   return s;
}

// Cari nama simbol asli broker yang cocok dengan simbol kanonik Rekavia.
string ResolveBrokerSymbol(const string canonical, const bool allowPrefixSuffix)
{
   string target = NormalizeCanonicalSymbol(canonical);

   // 1. Cek kecocokan langsung di Market Watch terlebih dahulu.
   if(SymbolSelect(canonical, true))
      return canonical;

   if(!allowPrefixSuffix)
      return "";

   // 2. Pindai seluruh simbol yang tersedia di terminal MT5 (selected dulu, lalu all).
   for(int pass = 0; pass < 2; pass++)
   {
      bool selectedOnly = (pass == 0);
      int total = SymbolsTotal(selectedOnly);
      for(int i = 0; i < total; i++)
      {
         string name = SymbolName(i, selectedOnly);
         if(NormalizeCanonicalSymbol(name) == target)
         {
            SymbolSelect(name, true);
            return name;
         }
      }
   }
   return "";
}

// Bangun JSON array daftar simbol aktif di Market Watch (maks 60 simbol) untuk heartbeat.
string BuildMarketWatchSymbolsJSON()
{
   int total = SymbolsTotal(true);
   int limit = MathMin(total, 60);
   string json = "[";
   for(int i = 0; i < limit; i++)
   {
      if(i > 0)
         json += ",";
      json += "\"" + SymbolName(i, true) + "\"";
   }
   json += "]";
   return json;
}

#endif
