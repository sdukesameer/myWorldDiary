/**
 * Mobile viewport and gesture plumbing, concentrated in one place.
 *
 * Everything here exists because of a specific iOS Safari behaviour — see the
 * comment on each function for which one.
 */

/**
 * Pixel ratio MapLibre should render the globe at.
 *
 * The iPhone 13 Pro Max reports devicePixelRatio 3, which means 2.25x the
 * fragment shading of DPR 2 for no visible gain on a sphere. Clamping is the
 * single biggest frame-rate win on the device and is invisible in practice.
 */
export function renderPixelRatio(): number {
  if (typeof window === 'undefined') return 1
  return Math.min(window.devicePixelRatio || 1, 2)
}

export function isTouchDevice(): boolean {
  if (typeof window === 'undefined') return false
  return window.matchMedia('(hover: none) and (pointer: coarse)').matches
}

export function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined') return false
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

/** Tailwind's `md` breakpoint — the point where the sheet becomes a side panel. */
export const DESKTOP_BREAKPOINT = 768

export function isDesktopWidth(): boolean {
  if (typeof window === 'undefined') return true
  return window.innerWidth >= DESKTOP_BREAKPOINT
}

/**
 * Stops iOS Safari from page-zooming when you pinch the map.
 *
 * iOS has ignored `user-scalable=no` in the viewport meta since iOS 10, so the
 * only reliable way to keep a pinch inside the map canvas is to cancel Safari's
 * proprietary gesture events at the document level. Without this, pinching to
 * see individual places zooms the entire UI instead of the globe.
 *
 * Returns a cleanup function.
 */
export function containSafariGestures(): () => void {
  if (typeof document === 'undefined') return () => {}

  const prevent = (e: Event) => e.preventDefault()

  // Non-standard, WebKit-only. Harmless no-ops elsewhere.
  document.addEventListener('gesturestart', prevent, { passive: false })
  document.addEventListener('gesturechange', prevent, { passive: false })
  document.addEventListener('gestureend', prevent, { passive: false })

  // Belt and braces for double-tap-to-zoom on older iOS builds.
  let lastTouchEnd = 0
  const onTouchEnd = (e: TouchEvent) => {
    const now = Date.now()
    if (now - lastTouchEnd <= 300) e.preventDefault()
    lastTouchEnd = now
  }
  document.addEventListener('touchend', onTouchEnd, { passive: false })

  return () => {
    document.removeEventListener('gesturestart', prevent)
    document.removeEventListener('gesturechange', prevent)
    document.removeEventListener('gestureend', prevent)
    document.removeEventListener('touchend', onTouchEnd)
  }
}

/**
 * A requestAnimationFrame loop driven by elapsed milliseconds rather than
 * frame count.
 *
 * The 13 Pro Max runs ProMotion at up to 120Hz, so a per-frame increment would
 * animate arcs and the globe's auto-rotate at double speed there compared with
 * a 60Hz screen. `onFrame` receives the delta in ms so motion is wall-clock
 * consistent on any display.
 */
export function startRafLoop(onFrame: (deltaMs: number, elapsedMs: number) => void): () => void {
  let raf = 0
  let last = performance.now()
  const start = last
  let stopped = false

  const tick = (now: number) => {
    if (stopped) return
    // Clamp: returning from a backgrounded tab yields a huge delta that would
    // otherwise teleport every animation forward.
    const delta = Math.min(now - last, 100)
    last = now
    onFrame(delta, now - start)
    raf = requestAnimationFrame(tick)
  }

  raf = requestAnimationFrame(tick)
  return () => {
    stopped = true
    cancelAnimationFrame(raf)
  }
}

/** True when the app is running from the iOS home screen (standalone PWA). */
export function isStandalone(): boolean {
  if (typeof window === 'undefined') return false
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    // iOS-only legacy flag, still the reliable signal on Safari.
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  )
}
