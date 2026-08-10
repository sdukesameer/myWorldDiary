import { useEffect, useState } from 'react'
import { DESKTOP_BREAKPOINT } from '@/lib/viewport'

/**
 * Drives the sheet-vs-panel switch.
 *
 * Uses a media query rather than a resize listener so it also fires when an
 * iPhone is rotated into landscape, where 926px of width crosses the
 * breakpoint and the bottom sheet would otherwise eat most of the screen.
 */
export function useIsDesktop(): boolean {
  const [isDesktop, setIsDesktop] = useState(
    () => typeof window !== 'undefined' && window.innerWidth >= DESKTOP_BREAKPOINT,
  )

  useEffect(() => {
    const mq = window.matchMedia(`(min-width: ${DESKTOP_BREAKPOINT}px)`)
    const update = () => setIsDesktop(mq.matches)
    update()
    mq.addEventListener('change', update)
    return () => mq.removeEventListener('change', update)
  }, [])

  return isDesktop
}
