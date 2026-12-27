import { useEffect, useRef, useState, useCallback } from 'react'
import type { ReactNode } from 'react'

export type Detent = 'peek' | 'half' | 'full'

/** Fraction of the sheet's own height that is pushed below the fold. */
const OFFSET: Record<Detent, number> = { full: 0, half: 0.44, peek: 0.7 }
const ORDER: Detent[] = ['peek', 'half', 'full']

interface BottomSheetProps {
  open: boolean
  onClose: () => void
  children: ReactNode
  /** Reports the sheet's visible height so the map can offset its centre. */
  onHeightChange?: (px: number) => void
  initialDetent?: Detent
  isDesktop: boolean
}

/**
 * A drag-to-expand sheet on phones, a slide-over panel on wide screens.
 *
 * The sheet exists because a side panel is the wrong shape for a 6.7" phone:
 * it covers the globe and puts controls out of thumb reach. Peek -> half ->
 * full is the Apple/Google Maps idiom, so the gesture needs no explanation.
 *
 * Dragging is intentionally limited to the grab handle and header. Arbitrating
 * between "scroll the content" and "move the sheet" from the same touch is the
 * usual source of jank, and this sidesteps it entirely.
 */
export default function BottomSheet({
  open,
  onClose,
  children,
  onHeightChange,
  initialDetent = 'half',
  isDesktop,
}: BottomSheetProps) {
  const sheetRef = useRef<HTMLDivElement>(null)
  const [detent, setDetent] = useState<Detent>(initialDetent)
  const [dragOffset, setDragOffset] = useState<number | null>(null)

  const dragState = useRef<{ startY: number; startOffset: number; lastY: number; lastT: number; velocity: number } | null>(
    null,
  )

  // Every opening starts at the initial detent, not wherever the last one ended.
  const openAt = open ? initialDetent : null
  const [openedAt, setOpenedAt] = useState(openAt)
  if (openedAt !== openAt) {
    setOpenedAt(openAt)
    if (openAt) setDetent(openAt)
  }

  const sheetHeight = useCallback(() => sheetRef.current?.offsetHeight ?? 0, [])

  // Tell the map how much of the viewport the sheet is covering so flyTo can
  // centre the selected place in the visible strip above it.
  useEffect(() => {
    if (!onHeightChange) return
    if (isDesktop || !open) {
      onHeightChange(0)
      return
    }
    const h = sheetHeight()
    onHeightChange(h * (1 - OFFSET[detent]))
  }, [detent, open, isDesktop, onHeightChange, sheetHeight])

  const onPointerDown = (e: React.PointerEvent) => {
    if (isDesktop) return
    ;(e.target as HTMLElement).setPointerCapture?.(e.pointerId)
    dragState.current = {
      startY: e.clientY,
      startOffset: OFFSET[detent] * sheetHeight(),
      lastY: e.clientY,
      lastT: e.timeStamp,
      velocity: 0,
    }
    setDragOffset(OFFSET[detent] * sheetHeight())
  }

  const onPointerMove = (e: React.PointerEvent) => {
    const state = dragState.current
    if (!state) return

    const dt = e.timeStamp - state.lastT
    if (dt > 0) state.velocity = (e.clientY - state.lastY) / dt
    state.lastY = e.clientY
    state.lastT = e.timeStamp

    const height = sheetHeight()
    const next = state.startOffset + (e.clientY - state.startY)
    // Rubber-banding past the top signals "this is as far as it goes".
    setDragOffset(next < 0 ? next / 4 : Math.min(next, height))
  }

  const onPointerUp = () => {
    const state = dragState.current
    const offset = dragOffset
    dragState.current = null
    setDragOffset(null)
    if (!state || offset === null) return

    const height = sheetHeight()
    const fraction = offset / height

    // A decisive flick beats proximity — otherwise a fast swipe down from
    // "full" would snap to "half" just because it stopped near the middle.
    if (state.velocity > 0.7) {
      const i = ORDER.indexOf(detent)
      if (i <= 0) return onClose()
      setDetent(ORDER[i - 1]!)
      return
    }
    if (state.velocity < -0.7) {
      const i = ORDER.indexOf(detent)
      setDetent(ORDER[Math.min(i + 1, ORDER.length - 1)]!)
      return
    }

    if (fraction > OFFSET.peek + 0.14) return onClose()

    const nearest = ORDER.reduce((best, d) =>
      Math.abs(OFFSET[d] - fraction) < Math.abs(OFFSET[best] - fraction) ? d : best,
    )
    setDetent(nearest)
  }

  // Escape closes on desktop, where there is no swipe-down gesture.
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  if (isDesktop) {
    return (
      <aside
        className={`surface fixed top-4 right-4 bottom-4 z-30 flex w-[400px] flex-col overflow-hidden rounded-2xl shadow-2xl transition-transform duration-300 ${
          open ? 'translate-x-0' : 'translate-x-[calc(100%+2rem)]'
        }`}
        style={{ transitionTimingFunction: 'var(--ease-sheet)' }}
        aria-hidden={!open}
      >
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">{children}</div>
      </aside>
    )
  }

  const translateY =
    dragOffset !== null ? `${dragOffset}px` : open ? `${OFFSET[detent] * 100}%` : '100%'

  return (
    <div
      ref={sheetRef}
      className="surface fixed inset-x-0 bottom-0 z-30 flex h-[92dvh] flex-col rounded-t-3xl shadow-2xl"
      style={{
        transform: `translateY(${translateY})`,
        // No transition mid-drag: the sheet must track the finger exactly.
        transition: dragOffset !== null ? 'none' : 'transform 380ms var(--ease-sheet)',
        willChange: 'transform',
      }}
      aria-hidden={!open}
      role="dialog"
    >
      <div
        className="shrink-0 cursor-grab touch-none px-4 pt-3 pb-1 active:cursor-grabbing"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
      >
        <div className="mx-auto h-1.5 w-10 rounded-full bg-ink-faint/60" />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain pb-safe">{children}</div>
    </div>
  )
}
