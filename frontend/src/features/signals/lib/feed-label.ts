const FEED_LABELS: Record<string, string> = {
  FOREXCOM: 'FOREX.COM',
  OANDA: 'OANDA',
  ICMARKETS: 'IC MARKETS',
  PEPPERSTONE: 'PEPPERSTONE',
  CAPITALCOM: 'CAPITAL.COM',
  FPMARKETS: 'FP MARKETS',
  BINANCE_FUTURES: 'BINANCE FUTURES',
  BINANCE: 'BINANCE SPOT',
}

/** formatFeedLabel merapikan kode server feed untuk ditampilkan pada UI. */
export function formatFeedLabel(feed?: string): string {
  const key = (feed ?? '').trim().toUpperCase()
  if (!key) return ''
  return FEED_LABELS[key] ?? key.replace(/_/g, ' ')
}
