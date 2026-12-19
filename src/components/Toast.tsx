import { useEffect, useState } from 'react'
import { IconSpinner, IconTrash } from '@/components/icons'

interface ToastProps {
  message: string
  /** Label for the action; omit for a message with no action. */
  actionLabel?: string
  onAction?: () => void
  /** Milliseconds until it disappears and the pending work is committed. */
  duration?: number
  onExpire: () => void
  busy?: boolean
}

/**
 * A transient message with one action, used for undoable deletes.
 *
 * This exists so deleting does not need a confirmation dialog. A dialog asks you
 * to be certain *before* acting, which is the wrong moment — you find out you were
 * wrong afterwards. Acting immediately and offering to undo puts the decision
 * where the information is, and it is one tap instead of two for the common case
 * where you did mean it.
 *
 * The countdown bar is not decoration: an undo window you cannot see the end of is
 * one you have to rush.
 */
export default function Toast({
  message,
  actionLabel,
  onAction,
  duration = 5000,
  onExpire,
  busy,
}: ToastProps) {
  // Drives the countdown bar. Starts full and is set to zero on the next frame so
  // the CSS transition has two values to move between.
  const [running, setRunning] = useState(false)

  useEffect(() => {
    const frame = requestAnimationFrame(() => setRunning(true))
    const timer = window.setTimeout(onExpire, duration)
    return () => {
      cancelAnimationFrame(frame)
      window.clearTimeout(timer)
    }
  }, [duration, onExpire])

  return (
    <div
      role="status"
      aria-live="polite"
      className="pointer-events-none fixed inset-x-0 bottom-[var(--nav-h)] z-[45] flex justify-center px-3 pb-safe md:left-[var(--rail-w)]"
    >
      <div className="glass pointer-events-auto mb-3 w-full max-w-sm overflow-hidden rounded-2xl">
        <div className="flex items-center gap-3 px-3.5 py-3">
          <span className="shrink-0 text-ink-faint">
            {busy ? <IconSpinner size={18} /> : <IconTrash size={18} />}
          </span>
          <p className="min-w-0 flex-1 truncate text-sm">{message}</p>
          {actionLabel && onAction && (
            <button
              onClick={onAction}
              disabled={busy}
              className="shrink-0 rounded-lg px-3 py-1.5 text-sm font-medium text-accent active:bg-accent/15 disabled:opacity-40"
            >
              {actionLabel}
            </button>
          )}
        </div>
        <div
          className="h-0.5 bg-accent/70 transition-[width] ease-linear"
          style={{ width: running ? '0%' : '100%', transitionDuration: `${duration}ms` }}
        />
      </div>
    </div>
  )
}
