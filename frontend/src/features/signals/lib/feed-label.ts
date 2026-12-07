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

const FEED_LOGOS: Record<string, string> = {
  FOREXCOM: '/brokers/forexcom.svg',
  OANDA: '/brokers/oanda.svg',
  ICMARKETS: '/brokers/icmarkets.svg',
  PEPPERSTONE: '/brokers/pepperstone.svg',
  CAPITALCOM: '/brokers/capitalcom.svg',
  FPMARKETS: '/brokers/fpmarkets.svg',
  BINANCE_FUTURES: '/brokers/binance.svg',
  BINANCE: '/brokers/binance.svg',
}

/** formatFeedLabel merapikan kode server feed untuk ditampilkan pada UI. */
export function formatFeedLabel(feed?: string): string {
  const key = (feed ?? '').trim().toUpperCase()
  if (!key) return ''
  return FEED_LABELS[key] ?? key.replace(/_/g, ' ')
}

/** getFeedLogo mengembalikan path ikon SVG lokal untuk server feed tertentu. */
export function getFeedLogo(feed?: string): string | null {
  const key = (feed ?? '').trim().toUpperCase()
  if (!key) return null
  return FEED_LOGOS[key] ?? null
}
