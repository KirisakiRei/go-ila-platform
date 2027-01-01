//+------------------------------------------------------------------+
//| JsonLite.mqh — Parser/serializer JSON ringan tanpa alokasi heap  |
//+------------------------------------------------------------------+
#ifndef __REKAVIA_JSON_LITE_MQH__
#define __REKAVIA_JSON_LITE_MQH__

string JsonEscape(const string s)
{
   string out = s;
   StringReplace(out, "\\", "\\\\");
   StringReplace(out, "\"", "\\\"");
   StringReplace(out, "\r", "");
   StringReplace(out, "\n", " ");
   return out;
}

// Ambil nilai string untuk kunci JSON ("key":"value").
string JsonGetString(const string json, const string key, const string fallback = "")
{
   string needle = "\"" + key + "\"";
   int pos = StringFind(json, needle);
   if(pos < 0)
      return fallback;
   int colon = StringFind(json, ":", pos + StringLen(needle));
   if(colon < 0)
      return fallback;
   int len = StringLen(json);
   int i = colon + 1;
   while(i < len && (StringGetCharacter(json, i) == ' ' || StringGetCharacter(json, i) == '\t'))
      i++;
   if(i >= len || StringGetCharacter(json, i) != '"')
      return fallback;
   i++;
   string val = "";
   while(i < len)
   {
      ushort ch = StringGetCharacter(json, i);
      if(ch == '\\' && i + 1 < len)
      {
         ushort next = StringGetCharacter(json, i + 1);
         val += ShortToString(next);
         i += 2;
         continue;
      }
      if(ch == '"')
         break;
      val += ShortToString(ch);
      i++;
   }
   return val;
}

// Ambil nilai numerik (double) untuk kunci JSON ("key":123.45).
double JsonGetDouble(const string json, const string key, const double fallback = 0.0)
{
   string needle = "\"" + key + "\"";
   int pos = StringFind(json, needle);
   if(pos < 0)
      return fallback;
   int colon = StringFind(json, ":", pos + StringLen(needle));
   if(colon < 0)
      return fallback;
   int len = StringLen(json);
   int i = colon + 1;
   while(i < len && (StringGetCharacter(json, i) == ' ' || StringGetCharacter(json, i) == '\t'))
      i++;
   int start = i;
   while(i < len)
   {
      ushort ch = StringGetCharacter(json, i);
      bool ok = (ch >= '0' && ch <= '9') || ch == '.' || ch == '-' || ch == '+' || ch == 'e' || ch == 'E';
      if(!ok)
         break;
      i++;
   }
   if(i <= start)
      return fallback;
   return StringToDouble(StringSubstr(json, start, i - start));
}

long JsonGetLong(const string json, const string key, const long fallback = 0)
{
   return (long)MathRound(JsonGetDouble(json, key, (double)fallback));
}

bool JsonGetBool(const string json, const string key, const bool fallback = false)
{
   string needle = "\"" + key + "\"";
   int pos = StringFind(json, needle);
   if(pos < 0)
      return fallback;
   int colon = StringFind(json, ":", pos + StringLen(needle));
   if(colon < 0)
      return fallback;
   int len = StringLen(json);
   int i = colon + 1;
   while(i < len && (StringGetCharacter(json, i) == ' ' || StringGetCharacter(json, i) == '\t'))
      i++;
   if(StringSubstr(json, i, 4) == "true")
      return true;
   if(StringSubstr(json, i, 5) == "false")
      return false;
   return fallback;
}

// Ambil sub-objek JSON untuk sebuah kunci ("key":{...}).
string JsonGetObject(const string json, const string key)
{
   string needle = "\"" + key + "\"";
   int pos = StringFind(json, needle);
   if(pos < 0)
      return "";
   int brace = StringFind(json, "{", pos + StringLen(needle));
   if(brace < 0)
      return "";
   int depth = 0;
   int len = StringLen(json);
   bool inStr = false;
   for(int i = brace; i < len; i++)
   {
      ushort ch = StringGetCharacter(json, i);
      if(ch == '"' && (i == 0 || StringGetCharacter(json, i - 1) != '\\'))
         inStr = !inStr;
      if(inStr)
         continue;
      if(ch == '{')
         depth++;
      else if(ch == '}')
      {
         depth--;
         if(depth == 0)
            return StringSubstr(json, brace, i - brace + 1);
      }
   }
   return "";
}

// Ekstrak elemen objek ke-0..N dari array "key":[{...},{...}].
int JsonSplitObjectArray(const string json, const string key, string &items[], const int maxItems)
{
   ArrayResize(items, 0);
   string needle = "\"" + key + "\"";
   int keyPos = StringFind(json, needle);
   if(keyPos < 0)
      return 0;
   int colon = StringFind(json, ":", keyPos + StringLen(needle));
   if(colon < 0)
      return 0;
   int len = StringLen(json);
   int i = colon + 1;
   while(i < len && (StringGetCharacter(json, i) == ' ' || StringGetCharacter(json, i) == '\t'))
      i++;
   if(i >= len || StringGetCharacter(json, i) != '[')
      return 0;

   int count = 0;
   i++;
   bool inStr = false;
   while(i < len && count < maxItems)
   {
      ushort ch = StringGetCharacter(json, i);
      if(ch == '"' && (i == 0 || StringGetCharacter(json, i - 1) != '\\'))
         inStr = !inStr;
      if(!inStr && ch == ']')
         break;
      if(!inStr && ch == '{')
      {
         int depth = 0;
         int objStart = i;
         for(; i < len; i++)
         {
            ushort c2 = StringGetCharacter(json, i);
            if(c2 == '"' && (i == 0 || StringGetCharacter(json, i - 1) != '\\'))
               inStr = !inStr;
            if(inStr)
               continue;
            if(c2 == '{')
               depth++;
            else if(c2 == '}')
            {
               depth--;
               if(depth == 0)
               {
                  ArrayResize(items, count + 1);
                  items[count] = StringSubstr(json, objStart, i - objStart + 1);
                  count++;
                  break;
               }
            }
         }
      }
      i++;
   }
   return count;
}

// Ekstrak elemen objek ke-0..N dari array "data":[{...},{...}].
int JsonSplitDataArray(const string json, string &items[], const int maxItems)
{
   return JsonSplitObjectArray(json, "data", items, maxItems);
}

#endif
