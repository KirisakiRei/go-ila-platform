//+------------------------------------------------------------------+
//| HttpClient.mqh — Wrapper Bridge FILE_COMMON + WebRequest (MQL4)  |
//+------------------------------------------------------------------+
#ifndef __ILA_MT4_HTTP_CLIENT_MQH__
#define __ILA_MT4_HTTP_CLIENT_MQH__

#define ILA_MT4_CLIENT_VERSION "1.00"
#define MAX_RETRY_QUEUE        64
#define REKAVIA_BRIDGE_DIR     "rekavia_bridge"

bool g_autoLocalBridge = true;
uint g_bridgeSeq       = 0;

bool IsLocalBridgeAlive()
{
   string alivePath = REKAVIA_BRIDGE_DIR + "\\bridge_alive.txt";
   if(!FileIsExist(alivePath, FILE_COMMON))
      return false;
   int h = FileOpen(alivePath, FILE_COMMON | FILE_READ | FILE_BIN | FILE_SHARE_READ);
   if(h == INVALID_HANDLE)
      return false;
   uint size = (uint)FileSize(h);
   if(size == 0 || size > 64)
   {
      FileClose(h);
      return false;
   }
   uchar buf[];
   ArrayResize(buf, (int)size);
   uint rd = FileReadArray(h, buf, 0, (int)size);
   FileClose(h);
   if(rd == 0)
      return false;
   string raw = CharArrayToString(buf, 0, (int)rd, CP_UTF8);
   raw = StringTrimLeft(raw);
   raw = StringTrimRight(raw);
   long ts = StringToInteger(raw);
   if(ts <= 0)
      return false;
   long diff = (long)TimeGMT() - ts;
   if(diff < 0)
      diff = -diff;
   return diff <= 15;
}

int ConnectorHTTPViaBridge(
   const string baseURL,
   const string token,
   const string deviceID,
   const string method,
   const string path,
   const string body,
   const int    timeoutMS,
   string       &respBody,
   int          &latencyMS
)
{
   g_bridgeSeq++;
   string loginStr = IntegerToString((long)AccountInfoInteger(ACCOUNT_LOGIN));
   string reqID    = "mt4_" + loginStr + "_" + IntegerToString((long)GetTickCount()) + "_" + IntegerToString((long)g_bridgeSeq);
   string tmpPath  = REKAVIA_BRIDGE_DIR + "\\req_" + reqID + ".tmp";
   string reqPath  = REKAVIA_BRIDGE_DIR + "\\req_" + reqID + ".req";
   string respPath = REKAVIA_BRIDGE_DIR + "\\resp_" + reqID + ".res";

   string payload =
      method + "\n" +
      baseURL + "\n" +
      path + "\n" +
      token + "\n" +
      deviceID + "\n" +
      "MT4-" + loginStr + "\n" +
      IntegerToString(timeoutMS) + "\n" +
      body;

   uchar bytes[];
   int n = StringToCharArray(payload, bytes, 0, WHOLE_ARRAY, CP_UTF8);
   if(n > 0 && bytes[n - 1] == 0)
      ArrayResize(bytes, n - 1);

   int h = FileOpen(tmpPath, FILE_COMMON | FILE_WRITE | FILE_BIN);
   if(h == INVALID_HANDLE)
      return -2;
   if(ArraySize(bytes) > 0)
      FileWriteArray(h, bytes, 0, ArraySize(bytes));
   FileClose(h);

   if(!FileMove(tmpPath, FILE_COMMON, reqPath, FILE_COMMON | FILE_REWRITE))
   {
      FileDelete(tmpPath, FILE_COMMON);
      return -2;
   }

   uint t0 = GetTickCount();
   uint maxWait = (uint)(timeoutMS > 0 ? timeoutMS + 3000 : 8000);
   while(!IsStopped())
   {
      if(FileIsExist(respPath, FILE_COMMON))
      {
         int rh = FileOpen(respPath, FILE_COMMON | FILE_READ | FILE_BIN | FILE_SHARE_READ);
         if(rh != INVALID_HANDLE)
         {
            uint rsize = (uint)FileSize(rh);
            uchar rbuf[];
            if(rsize > 0)
            {
               ArrayResize(rbuf, (int)rsize);
               FileReadArray(rh, rbuf, 0, (int)rsize);
            }
            FileClose(rh);
            FileDelete(respPath, FILE_COMMON);

            latencyMS = (int)(GetTickCount() - t0);
            string rawResp = rsize > 0 ? CharArrayToString(rbuf, 0, (int)rsize, CP_UTF8) : "";
            int nl = StringFind(rawResp, "\n");
            if(nl < 0)
            {
               respBody = rawResp;
               int codeOnly = (int)StringToInteger(rawResp);
               return codeOnly > 0 ? codeOnly : -2;
            }
            string statusLine = StringSubstr(rawResp, 0, nl);
            statusLine = StringTrimRight(statusLine);
            int code = (int)StringToInteger(statusLine);
            respBody = StringSubstr(rawResp, nl + 1);
            return code;
         }
      }
      if(GetTickCount() - t0 >= maxWait)
      {
         FileDelete(reqPath, FILE_COMMON);
         latencyMS = (int)(GetTickCount() - t0);
         respBody = "Local bridge timeout";
         return -2;
      }
      Sleep(20);
   }
   FileDelete(reqPath, FILE_COMMON);
   return -2;
}

struct RetryItem
{
   bool   used;
   string method;
   string path;
   string body;
   int    attempts;
};

RetryItem g_retryQueue[MAX_RETRY_QUEUE];

void InitRetryQueue()
{
   for(int i = 0; i < MAX_RETRY_QUEUE; i++)
      g_retryQueue[i].used = false;
}

void EnqueueRetry(const string method, const string path, const string body)
{
   for(int i = 0; i < MAX_RETRY_QUEUE; i++)
   {
      if(!g_retryQueue[i].used)
      {
         g_retryQueue[i].used     = true;
         g_retryQueue[i].method   = method;
         g_retryQueue[i].path     = path;
         g_retryQueue[i].body     = body;
         g_retryQueue[i].attempts = 0;
         return;
      }
   }
   g_retryQueue[0].used     = true;
   g_retryQueue[0].method   = method;
   g_retryQueue[0].path     = path;
   g_retryQueue[0].body     = body;
   g_retryQueue[0].attempts = 0;
}

int ConnectorHTTP(
   const string baseURL,
   const string token,
   const string deviceID,
   const string method,
   const string path,
   const string body,
   const int    timeoutMS,
   string       &respBody,
   int          &latencyMS
)
{
   if(g_autoLocalBridge && IsLocalBridgeAlive())
   {
      int bStatus = ConnectorHTTPViaBridge(baseURL, token, deviceID, method, path, body, timeoutMS, respBody, latencyMS);
      if(bStatus > 0)
         return bStatus;
   }

   string url = baseURL + path;
   string headers =
      "Authorization: Bearer " + token + "\r\n" +
      "Content-Type: application/json\r\n" +
      "Accept: application/json\r\n" +
      "X-Device-Id: " + deviceID + "\r\n" +
      "X-Client-Type: mt4_ea\r\n" +
      "X-Client-Version: " + ILA_MT4_CLIENT_VERSION + "\r\n" +
      "X-Device-Name: MT4-" + IntegerToString((long)AccountInfoInteger(ACCOUNT_LOGIN)) + "\r\n";

   // MQL4 WebRequest memerlukan char[], sedangkan konversi UTF-8 memakai uchar[].
   char postData[];
   if(StringLen(body) > 0)
   {
      uchar tmpBytes[];
      int n = StringToCharArray(body, tmpBytes, 0, WHOLE_ARRAY, CP_UTF8);
      if(n > 0 && tmpBytes[n - 1] == 0)
         n--;
      if(n > 0)
      {
         ArrayResize(postData, n);
         for(int i = 0; i < n; i++)
            postData[i] = (char)tmpBytes[i];
      }
   }

   char result[];
   string respHeaders = "";
   uint t0 = GetTickCount();
   ResetLastError();
   int status = WebRequest(method, url, headers, timeoutMS, postData, result, respHeaders);
   latencyMS = (int)(GetTickCount() - t0);

   if(status == -1)
   {
      int err = GetLastError();
      respBody = "WebRequest error " + IntegerToString(err);
      return -1;
   }

   int rLen = ArraySize(result);
   if(rLen > 0)
   {
      uchar resBytes[];
      ArrayResize(resBytes, rLen);
      for(int j = 0; j < rLen; j++)
         resBytes[j] = (uchar)result[j];
      respBody = CharArrayToString(resBytes, 0, rLen, CP_UTF8);
   }
   else
   {
      respBody = "";
   }
   return status;
}

void FlushRetryQueue(const string baseURL, const string token, const string deviceID)
{
   for(int i = 0; i < MAX_RETRY_QUEUE; i++)
   {
      if(!g_retryQueue[i].used)
         continue;
      string resp = "";
      int lat = 0;
      int code = ConnectorHTTP(baseURL, token, deviceID, g_retryQueue[i].method, g_retryQueue[i].path, g_retryQueue[i].body, 5000, resp, lat);
      if(code >= 200 && code < 300)
      {
         g_retryQueue[i].used = false;
      }
      else
      {
         g_retryQueue[i].attempts++;
         if(g_retryQueue[i].attempts >= 20)
            g_retryQueue[i].used = false;
         break;
      }
   }
}

#endif
