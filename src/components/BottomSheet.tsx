import { useEffect, useRef, useState, useCallback } from 'react'
import type { ReactNode } from 'react'
import { OFFSET, landing, type Detent } from '../lib/sheet'

const SLIDE = 'transform 380ms var(--ease-sheet)'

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

  const drag = useRef<{ id: number; startY: number; startOffset: number; offset: number; lastY: number; lastT: number; velocity: number } | null>(null)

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

  // The sheet follows the finger directly: a render for every move would redo
  // the whole place panel and drop frames.
  const place = (y: string, transition: string) => {
    if (!sheetRef.current) return
    sheetRef.current.style.transform = `translateY(${y})`
    sheetRef.current.style.transition = transition
  }

  const onPointerDown = (e: React.PointerEvent<HTMLElement>) => {
    const sheet = sheetRef.current
    // The first finger always starts afresh: an earlier one may have lifted
    // somewhere this could not see.
    if (!open || isDesktop || !sheet || !e.isPrimary || e.button) return
    e.currentTarget.setPointerCapture(e.pointerId)
    // Where it is now, not where it is heading, so it can be caught mid-slide.
    const offset = new DOMMatrixReadOnly(getComputedStyle(sheet).transform).m42
    drag.current = { id: e.pointerId, startY: e.clientY, startOffset: offset, offset, lastY: e.clientY, lastT: e.timeStamp, velocity: 0 }
    place(`${offset}px`, 'none')
  }

  const onPointerMove = (e: React.PointerEvent) => {
    const d = drag.current
    if (!d || e.pointerId !== d.id) return

    if (e.clientY !== d.lastY) {
      d.velocity = (e.clientY - d.lastY) / Math.max(e.timeStamp - d.lastT, 1)
      d.lastY = e.clientY
      d.lastT = e.timeStamp
    }

    const next = d.startOffset + (e.clientY - d.startY)
    // It stops at the top: pulled higher, the globe would show below it.
    d.offset = Math.max(0, Math.min(next, sheetHeight()))
    place(`${d.offset}px`, 'none')
  }

  const release = (e: React.PointerEvent, cancelled: boolean) => {
    const d = drag.current
    if (!d || e.pointerId !== d.id) return
    drag.current = null
    // Closed meanwhile, by a tap on the map for example: finish closing.
    if (!open) return place('100%', SLIDE)

    // A finger that rested before lifting is not a flick, however fast it came.
    const velocity = e.timeStamp - d.lastT > 50 ? 0 : d.velocity
    // A tap that did not move it lets it carry on to where it was going.
    const still = Math.abs(d.offset - d.startOffset) < 4
    const next = cancelled || still ? detent : landing(detent, d.offset / sheetHeight(), velocity)
    place(`${OFFSET[next ?? detent] * 100}%`, SLIDE)
    if (next) setDetent(next)
    else onClose()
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

  const translateY = open ? `${OFFSET[detent] * 100}%` : '100%'

  return (
    <div
      ref={sheetRef}
      className="surface fixed inset-x-0 bottom-0 z-30 flex h-[92dvh] flex-col rounded-t-3xl shadow-2xl"
      style={{
        transform: `translateY(${translateY})`,
        transition: SLIDE,
        willChange: 'transform',
      }}
      aria-hidden={!open}
      role="dialog"
    >
      <div
        className="relative shrink-0 cursor-grab touch-none px-4 pt-3 pb-1 active:cursor-grabbing before:absolute before:inset-x-0 before:-top-5 before:h-5"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={(e) => release(e, false)}
        onPointerCancel={(e) => release(e, true)}
      >
        <div className="mx-auto h-1.5 w-10 rounded-full bg-ink-faint/60" />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain pb-safe">{children}</div>
    </div>
  )
}
