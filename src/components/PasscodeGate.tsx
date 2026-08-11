import { useState } from 'react'
import { ApiError, UnauthorizedError, api } from '@/lib/api'
import ThemeToggle from '@/components/ThemeToggle'
import type { ThemeChoice } from '@/lib/theme'
import { IconGlobe } from '@/components/icons'

/**
 * Turns a failed login into a message that says what actually went wrong.
 *
 * This used to report "That passcode is not right." for *every* failure, which
 * made a correct passcode look wrong whenever the API simply was not there —
 * the exact situation on `vite` alone (port 5173), where Netlify Functions do
 * not run, so POST /api/login 404s. Hours can go into re-checking a passcode
 * that was never the problem, so each failure mode now names itself.
 */
function describe(err: unknown): string {
  // 401 from /api/login means one thing only: the passcode did not match.
  if (err instanceof UnauthorizedError) return 'That passcode is not right.'

  if (err instanceof ApiError) {
    if (err.status === 429) {
      const mins = Math.ceil((err.retryAfter ?? 60) / 60)
      return `Too many attempts. Try again in ${mins} minute${mins === 1 ? '' : 's'}.`
    }
    if (err.status === 404) {
      return (
        'The login endpoint is missing (404). The functions are not running — ' +
        'start the app with `npm run dev` and open http://localhost:8888, not the ' +
        'plain Vite port.'
      )
    }
    // Outside production the server echoes its own message, which for the usual
    // cause reads "Missing required environment variable ADMIN_PASSCODE".
    if (err.status >= 500) return `The server could not check it: ${err.message}`
    return `Login failed (${err.status}): ${err.message}`
  }

  return 'Could not reach the server. Check that it is running and you are online.'
}

/**
 * The whole app sits behind this — reads included.
 *
 * A personal diary that anyone could load would also be an open proxy to the
 * geocoding and photo services, which rate-limit by IP and would eventually
 * block this deployment. Gating everything solves both at once.
 */
export default function PasscodeGate({
  onUnlocked,
  themeChoice,
  onCycleTheme,
}: {
  onUnlocked: () => void
  themeChoice: ThemeChoice
  onCycleTheme: () => void
}) {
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
      setError(describe(err))
      // Only clear the box when the passcode itself was rejected. If the API
      // was unreachable, retyping a long passcode to retry is a pointless tax.
      if (err instanceof UnauthorizedError) setPasscode('')
    } finally {
      setStatus('idle')
    }
  }

  return (
    <main className="relative grid min-h-dvh place-items-center bg-void px-6 pt-safe pb-safe">
      {/* Reachable before unlocking: someone opening this at night should not
          have to type a passcode into a white screen to get to the setting. */}
      <div className="absolute top-0 right-0 p-3 pt-safe px-safe">
        <ThemeToggle choice={themeChoice} onCycle={onCycleTheme} className="h-11 w-11" />
      </div>

      <div className="w-full max-w-xs text-center">
        <div className="mb-6 grid place-items-center text-accent">
          <IconGlobe size={64} strokeWidth={1.4} />
        </div>
        <h1 className="text-2xl font-semibold tracking-tight">My World Diary</h1>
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
            className="field bg-slate-veil py-3.5 text-center tracking-widest"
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
          <p role="alert" className="mt-4 text-sm leading-relaxed text-rose">
            {error}
          </p>
        )}
      </div>
    </main>
  )
}
