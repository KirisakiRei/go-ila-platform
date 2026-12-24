'use client'

import { useEffect, useRef } from 'react'

declare global {
  interface Window {
    turnstile?: {
      render: (
        container: HTMLElement,
        options: {
          sitekey: string
          theme?: 'light' | 'dark' | 'auto'
          size?: 'normal' | 'compact' | 'flexible'
          callback?: (token: string) => void
          'expired-callback'?: () => void
          'error-callback'?: () => void
        },
      ) => string
      reset: (widgetId?: string) => void
      remove: (widgetId?: string) => void
    }
  }
}

const SCRIPT_ID = 'cf-turnstile-script'
const SCRIPT_SRC = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'

function ensureTurnstileScript(onReady: () => void): () => void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return () => {}
  if (window.turnstile) {
    onReady()
    return () => {}
  }

  let script = document.getElementById(SCRIPT_ID) as HTMLScriptElement | null
  if (!script) {
    script = document.createElement('script')
    script.id = SCRIPT_ID
    script.src = SCRIPT_SRC
    script.async = true
    script.defer = true
    document.head.appendChild(script)
  }

  const handleLoad = () => onReady()
  script.addEventListener('load', handleLoad)
  return () => {
    script?.removeEventListener('load', handleLoad)
  }
}

type TurnstileWidgetProps = {
  siteKey?: string
  theme?: 'light' | 'dark' | 'auto'
  resetKey?: number
  onToken: (token: string) => void
  className?: string
}

export function TurnstileWidget({
  siteKey,
  theme = 'auto',
  resetKey = 0,
  onToken,
  className,
}: TurnstileWidgetProps) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const widgetIdRef = useRef<string | null>(null)
  const onTokenRef = useRef(onToken)

  useEffect(() => {
    onTokenRef.current = onToken
  }, [onToken])

  useEffect(() => {
    const cleanKey = (siteKey ?? '').trim()
    if (!cleanKey || !containerRef.current) return

    let disposed = false
    const renderWidget = () => {
      if (disposed || !containerRef.current || !window.turnstile) return
      if (widgetIdRef.current) {
        window.turnstile.remove(widgetIdRef.current)
        widgetIdRef.current = null
      }
      widgetIdRef.current = window.turnstile.render(containerRef.current, {
        sitekey: cleanKey,
        theme,
        size: 'flexible',
        callback: (token: string) => onTokenRef.current(token),
        'expired-callback': () => onTokenRef.current(''),
        'error-callback': () => onTokenRef.current(''),
      })
    }

    const cleanupListener = ensureTurnstileScript(renderWidget)
    return () => {
      disposed = true
      cleanupListener()
      if (widgetIdRef.current && window.turnstile) {
        window.turnstile.remove(widgetIdRef.current)
        widgetIdRef.current = null
      }
    }
  }, [siteKey, theme])

  useEffect(() => {
    if (resetKey === 0) return
    onTokenRef.current('')
    if (widgetIdRef.current && window.turnstile) {
      window.turnstile.reset(widgetIdRef.current)
    }
  }, [resetKey])

  if (!siteKey?.trim()) return null

  return (
    <div className={className}>
      <div ref={containerRef} />
    </div>
  )
}
