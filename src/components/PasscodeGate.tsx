import { useState } from 'react'
import { ApiError, api } from '@/lib/api'

/**
 * The whole app sits behind this — reads included.
 *
 * A personal diary that anyone could load would also be an open proxy to the
 * geocoding and photo services, which rate-limit by IP and would eventually
 * block this deployment. Gating everything solves both at once.
 */
export default function PasscodeGate({ onUnlocked }: { onUnlocked: () => void }) {
  const [passcode, setPasscode] = useState('')
  const [status, setStatus] = useState<'idle' | 'checking'>('idle')
  const [error, setError] = useState<string | null>(null)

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
      if (err instanceof ApiError && err.code === 'too_many_attempts') {
        const mins = Math.ceil((err.retryAfter ?? 60) / 60)
        setError(`Too many attempts. Try again in ${mins} minute${mins === 1 ? '' : 's'}.`)
      } else {
        setError('That passcode is not right.')
      }
      setPasscode('')
    } finally {
      setStatus('idle')
    }
  }

  return (
    <main className="grid min-h-dvh place-items-center bg-void px-6 pt-safe pb-safe">
      <div className="w-full max-w-xs text-center">
        <div className="mb-6 text-5xl" aria-hidden>
          🌍
        </div>
        <h1 className="text-2xl font-semibold tracking-tight">myWorldDiary</h1>
        <p className="mt-1.5 text-sm text-ink-dim">Every place I have ever been.</p>

        <form onSubmit={submit} className="mt-8 space-y-3">
          <input
            type="password"
            value={passcode}
            onChange={(e) => setPasscode(e.target.value)}
            placeholder="Passcode"
            autoComplete="current-password"
            autoFocus
            aria-label="Passcode"
            className="w-full rounded-xl border border-white/10 bg-slate-veil px-4 py-3.5 text-center tracking-widest outline-none focus:border-accent"
          />

          <button
            type="submit"
            disabled={status === 'checking' || !passcode}
            className="tap-target w-full rounded-xl bg-accent py-3.5 font-medium text-void transition-opacity disabled:opacity-40"
          >
            {status === 'checking' ? 'Checking…' : 'Unlock'}
          </button>
        </form>

        {error && (
          <p role="alert" className="mt-4 text-sm text-rose">
            {error}
          </p>
        )}
      </div>
    </main>
  )
}
