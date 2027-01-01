//+------------------------------------------------------------------+
//| LotCalculator.mqh — Perhitungan lot presisi dari ekuitas lokal   |
//+------------------------------------------------------------------+
#ifndef __REKAVIA_LOT_CALCULATOR_MQH__
#define __REKAVIA_LOT_CALCULATOR_MQH__

double ClampVolume(const string symbol, double lots)
{
   double minVol  = SymbolInfoDouble(symbol, SYMBOL_VOLUME_MIN);
   double maxVol  = SymbolInfoDouble(symbol, SYMBOL_VOLUME_MAX);
   double stepVol = SymbolInfoDouble(symbol, SYMBOL_VOLUME_STEP);

   if(stepVol <= 0.0)
      stepVol = 0.01;
   if(minVol <= 0.0)
      minVol = stepVol;
   if(maxVol <= 0.0)
      maxVol = 100.0;

   double steps = MathFloor((lots / stepVol) + 1e-9);
   lots = steps * stepVol;
   if(lots < minVol)
      lots = minVol;
   if(lots > maxVol)
      lots = maxVol;

   int digits = 2;
   if(stepVol < 0.01)
      digits = 3;
   else if(stepVol >= 1.0)
      digits = 0;
   else if(stepVol >= 0.1)
      digits = 1;

   return NormalizeDouble(lots, digits);
}

// Hitung ukuran lot dari risk_mode ("percent" / "lot"), risk_basis ("dynamic" / "initial_equity"), dan jarak SL aktual.
double CalculateOrderLots(
   const string symbol,
   const string riskMode,
   const double riskPercent,
   const double fixedLot,
   const double entryPrice,
   const double stopLoss,
   const string riskBasis = "dynamic",
   const double riskBaseEquity = 0.0
)
{
   if(riskMode == "lot" && fixedLot > 0.0)
      return ClampVolume(symbol, fixedLot);

   double equity = 0.0;
   if(riskBasis == "initial_equity" && riskBaseEquity > 0.0)
   {
      equity = riskBaseEquity;
   }
   else
   {
      equity = AccountInfoDouble(ACCOUNT_EQUITY);
      if(equity <= 0.0)
         equity = AccountInfoDouble(ACCOUNT_BALANCE);
   }
   double riskAmount = equity * (riskPercent / 100.0);
   double slDist = MathAbs(entryPrice - stopLoss);
   double tickSize = SymbolInfoDouble(symbol, SYMBOL_TRADE_TICK_SIZE);
   double tickValue = SymbolInfoDouble(symbol, SYMBOL_TRADE_TICK_VALUE);

   if(riskAmount <= 0.0 || slDist <= 0.0 || tickSize <= 0.0 || tickValue <= 0.0)
      return ClampVolume(symbol, fixedLot > 0.0 ? fixedLot : 0.01);

   double lossPerLot = (slDist / tickSize) * tickValue;
   if(lossPerLot <= 0.0)
      return ClampVolume(symbol, 0.01);

   double rawLots = riskAmount / lossPerLot;
   return ClampVolume(symbol, rawLots);
}

// Hitung pip size sederhana untuk cek slippage (5/3 digit -> 10*point, lainnya -> point).
double PipSizeOf(const string symbol)
{
   int digits = (int)SymbolInfoInteger(symbol, SYMBOL_DIGITS);
   double point = SymbolInfoDouble(symbol, SYMBOL_POINT);
   if(digits == 5 || digits == 3)
      return point * 10.0;
   return point;
}

#endif
