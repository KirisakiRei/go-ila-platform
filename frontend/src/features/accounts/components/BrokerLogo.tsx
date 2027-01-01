import { cn } from '@/lib/utils'

type LogoSize = 'sm' | 'md' | 'lg' | 'picker'

const ICON_SIZE: Record<LogoSize, string> = {
  sm: 'h-[18px] w-[18px]',
  md: 'h-[22px] w-[22px] sm:h-6 sm:w-6',
  lg: 'h-6 w-6 sm:h-[26px] sm:w-[26px]',
  picker: 'h-7 w-7 sm:h-9 sm:w-9',
}

// Wordmark horizontal (rasio ~3:1) membutuhkan batas lebar agar tetap proporsional
// di dalam tile seragam maupun kartu picker.
const WORDMARK_SIZE: Record<LogoSize, string> = {
  sm: 'h-2.5 w-auto max-w-[28px]',
  md: 'h-[11px] w-auto max-w-[32px] sm:h-3 sm:max-w-[36px]',
  lg: 'h-3 w-auto max-w-[36px] sm:h-[13px] sm:max-w-[40px]',
  picker: 'h-[18px] w-auto max-w-[68px] sm:h-6 sm:max-w-[92px]',
}

const TILE_SIZE: Record<Exclude<LogoSize, 'picker'>, string> = {
  sm: 'h-8 w-9 rounded-lg px-1',
  md: 'h-9 w-10 rounded-lg px-1 sm:h-10 sm:w-11',
  lg: 'h-10 w-11 rounded-xl px-1 sm:h-11 sm:w-12',
}

/** BrokerLogo merender aset logo resmi broker dengan dukungan tema terang & gelap. */
export function BrokerLogo({
  brokerType,
  size = 'md',
  className,
}: {
  brokerType: string
  size?: LogoSize
  className?: string
}) {
  const iconCls = cn('object-contain select-none', ICON_SIZE[size], className)
  const wordmarkCls = cn('object-contain select-none', WORDMARK_SIZE[size], className)

  switch (brokerType) {
    case 'ctrader':
      return <img src="/brokers/ctrader.svg" alt="" aria-hidden="true" draggable={false} className={iconCls} />
    case 'matchtrader':
      return <img src="/brokers/matchtrader.png" alt="" aria-hidden="true" draggable={false} className={iconCls} />
    case 'mt5':
      return <img src="/brokers/mt5.png" alt="" aria-hidden="true" draggable={false} className={iconCls} />
    case 'mt4':
      return <img src="/brokers/mt4.png" alt="" aria-hidden="true" draggable={false} className={iconCls} />
    case 'binance_futures':
      return <img src="/brokers/binance.svg" alt="" aria-hidden="true" draggable={false} className={iconCls} />
    case 'bybit_futures':
      return (
        <>
          <img
            src="/brokers/bybit-light.svg"
            alt=""
            aria-hidden="true"
            draggable={false}
            className={cn(wordmarkCls, 'dark:hidden')}
          />
          <img
            src="/brokers/bybit-dark.svg"
            alt=""
            aria-hidden="true"
            draggable={false}
            className={cn(wordmarkCls, 'hidden dark:block')}
          />
        </>
      )
    case 'okx_futures':
      return (
        <>
          <img
            src="/brokers/okx-light.svg"
            alt=""
            aria-hidden="true"
            draggable={false}
            className={cn(wordmarkCls, 'dark:hidden')}
          />
          <img
            src="/brokers/okx-dark.svg"
            alt=""
            aria-hidden="true"
            draggable={false}
            className={cn(wordmarkCls, 'hidden dark:block')}
          />
        </>
      )
    default:
      return (
        <span
          aria-hidden="true"
          className="text-[10px] font-bold uppercase tracking-tight text-muted-foreground"
        >
          {brokerType.slice(0, 2).toUpperCase()}
        </span>
      )
  }
}

/**
 * BrokerLogoTile membungkus logo broker dalam bingkai seragam supaya
 * judul akun di daftar tetap rata vertikal baik untuk ikon 1:1 maupun wordmark.
 */
export function BrokerLogoTile({
  brokerType,
  size = 'md',
  className,
}: {
  brokerType: string
  size?: Exclude<LogoSize, 'picker'>
  className?: string
}) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        'inline-flex shrink-0 items-center justify-center border border-border/80 bg-secondary/35',
        TILE_SIZE[size],
        className,
      )}
    >
      <BrokerLogo brokerType={brokerType} size={size} />
    </span>
  )
}
