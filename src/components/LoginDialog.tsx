import { useEffect, useState } from 'react'
import { ApiError, UnauthorizedError, api } from '@/lib/api'
import { IconKey, IconSpinner, IconX } from '@/components/icons'

/**
 * The passcode prompt, as a dialog rather than a whole screen.
 *
 * The full-page gate is right when the diary is private and nothing can be shown
 * yet. Once it is published there is a page underneath worth keeping on screen, so
 * signing in becomes an overlay you can dismiss — the visitor who tapped the key
 * out of curiosity should be able to get back to reading.
 *
 * The failure messages are the same honest set the gate uses, including the
 * lockout, because "wrong passcode" and "locked out for 30 minutes" are very
 * different things to be told.
 */
export default function LoginDialog({
  onUnlocked,
  onClose,
}: {
  onUnlocked: () => void
  onClose: () => void
}) {
  const [passcode, setPasscode] = useState('')
  const [status, setStatus] = useState<'idle' | 'checking'>('idle')
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (status === 'checking' || !passcode) return

    setStatus('checking')
    setError(null)
    try {
      await api.login(passcode)
      setPasscode('')
      onUnlocked()
    } catch (err) {
      if (err instanceof UnauthorizedError) {
        setError('That passcode is not right.')
        setPasscode('')
      } else if (err instanceof ApiError && err.status === 429) {
        const minutes = Math.ceil((err.retryAfter ?? 900) / 60)
        setError(
          `Too many attempts. Locked for ${minutes} minute${minutes === 1 ? '' : 's'}. ` +
            'Each further run of three doubles the wait.',
        )
      } else if (err instanceof ApiError && err.status >= 500) {
        setError(`The server could not check it: ${err.message}`)
      } else {
        setError('Could not reach the server.')
      }
    } finally {
      setStatus('idle')
    }
  }

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-void/80 p-6 backdrop-blur-sm">
      <button aria-label="Close" onClick={onClose} className="absolute inset-0 cursor-default" />

      <div className="surface relative w-full max-w-xs rounded-2xl p-5 text-center">
        <button
          onClick={onClose}
          aria-label="Close"
          className="absolute top-2 right-2 grid h-9 w-9 place-items-center rounded-full text-ink-dim active:bg-raise"
        >
          <IconX size={19} />
        </button>

        <div className="mx-auto mb-3 grid h-12 w-12 place-items-center rounded-full bg-emerald/15 text-emerald">
          <IconKey size={24} />
        </div>
        <h2 className="font-semibold">Sign in to edit</h2>
        <p className="mt-1 text-sm text-ink-faint">
          Reading needs nothing. Changing anything needs the passcode.
        </p>

        <form onSubmit={submit} className="mt-4 space-y-2">
          <input
            type="password"
            value={passcode}
            onChange={(e) => setPasscode(e.target.value)}
            placeholder="Passcode"
            autoComplete="current-password"
            autoFocus
            aria-label="Passcode"
            className="field text-center tracking-widest"
          />
          <button
            type="submit"
            disabled={status === 'checking' || !passcode}
            className="tap-target flex w-full items-center justify-center gap-2 rounded-xl bg-emerald py-3 font-medium text-void disabled:opacity-40"
          >
            {status === 'checking' ? <IconSpinner size={18} /> : <IconKey size={18} />}
            {status === 'checking' ? 'Checking…' : 'Sign in'}
          </button>
        </form>

        {error && (
          <p role="alert" className="mt-3 text-sm leading-relaxed text-rose">
            {error}
          </p>
        )}
      </div>
    </div>
  )
}
