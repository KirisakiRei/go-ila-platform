//+------------------------------------------------------------------+
//| HttpClient.mqh — Wrapper WebRequest tanpa DLL + Retry Queue      |
//+------------------------------------------------------------------+
#ifndef __REKAVIA_HTTP_CLIENT_MQH__
#define __REKAVIA_HTTP_CLIENT_MQH__

#define REKAVIA_CLIENT_VERSION "1.0.0"
#define MAX_RETRY_QUEUE        64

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
   // Ring overwrite slot terlama (index 0) agar memori tetap bounded.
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
   string url = baseURL + path;
   string headers =
      "Authorization: Bearer " + token + "\r\n" +
      "Content-Type: application/json\r\n" +
      "Accept: application/json\r\n" +
      "X-Device-Id: " + deviceID + "\r\n" +
      "X-Client-Type: mt5_ea\r\n" +
      "X-Client-Version: " + REKAVIA_CLIENT_VERSION + "\r\n" +
      "X-Device-Name: MT5-" + IntegerToString((long)AccountInfoInteger(ACCOUNT_LOGIN)) + "\r\n";

   uchar postData[];
   if(StringLen(body) > 0)
   {
      int n = StringToCharArray(body, postData, 0, WHOLE_ARRAY, CP_UTF8);
      if(n > 0 && postData[n - 1] == 0)
         ArrayResize(postData, n - 1);
   }

   uchar result[];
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
   respBody = CharArrayToString(result, 0, WHOLE_ARRAY, CP_UTF8);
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
         break; // Tunggu siklus berikutnya bila jaringan masih turun.
      }
   }
}

#endif
