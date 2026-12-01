let installed = false

function isInsideInteractiveChart(target: EventTarget | null): boolean {
  return target instanceof Element && Boolean(target.closest('[data-chart-interactive="true"]'))
}

/**
 * Locks browser-level pinch/gesture zoom on mobile (especially iOS Safari 10+
 * where `user-scalable=no` alone is ignored for two-finger gestures).
 * Interactive candlestick chart canvases keep their own touch handling.
 */
export function installMobileZoomLock(): void {
  if (installed || typeof window === 'undefined' || typeof document === 'undefined') return
  installed = true

  const preventGesture = (event: Event) => {
    event.preventDefault()
  }

  const preventMultiTouchZoom = (event: TouchEvent) => {
    if (event.touches.length > 1 && !isInsideInteractiveChart(event.target)) {
      event.preventDefault()
    }
  }

  document.addEventListener('gesturestart', preventGesture, { passive: false })
  document.addEventListener('gesturechange', preventGesture, { passive: false })
  document.addEventListener('gestureend', preventGesture, { passive: false })
  document.addEventListener('touchmove', preventMultiTouchZoom, { passive: false })
}
