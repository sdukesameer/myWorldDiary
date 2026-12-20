import { lazy, Suspense, useCallback, useEffect, useState } from 'react'
import { Navigate, Route, Routes, useSearchParams } from 'react-router-dom'
import PasscodeGate from '@/components/PasscodeGate'
import Shell from '@/components/Shell'
import LoginDialog from '@/components/LoginDialog'
import GlobeRoute from '@/routes/Globe'
import { useQueryClient } from '@tanstack/react-query'
import { api } from '@/lib/api'
import { clearCachedDiary } from '@/lib/pwa'
import { forgetDevice, touchDevice } from '@/lib/push'
import { sharedPlace } from '@/lib/share'
import { useTheme } from '@/hooks/useTheme'
import { IconSpinner } from '@/components/icons'

import type { Access } from '@/lib/access'

// Everything but the globe is split out: the globe is what opens first, and the
// passport, journal and year pages are only downloaded when visited.
const JournalRoute = lazy(() => import('@/routes/Journal'))
const PassportRoute = lazy(() => import('@/routes/Passport'))
const EntriesRoute = lazy(() => import('@/routes/Entries'))
const YearReviewRoute = lazy(() => import('@/routes/YearReview'))
const SettingsRoute = lazy(() => import('@/routes/SettingsPage'))
const StampsRoute = lazy(() => import('@/routes/Stamps'))

type AuthState = 'checking' | Access

function Spinner() {
  return (
    <div className="grid h-dvh place-items-center bg-void">
      <div className="text-accent" role="status" aria-label="Loading">
        <IconSpinner size={40} />
      </div>
    </div>
  )
}

/**
 * Something was shared into the app from another one (Maps, a browser): open
 * "add a place" with it already typed in. See src/lib/share.ts.
 */
function ShareTarget() {
  const [params] = useSearchParams()
  const shared = sharedPlace({ title: params.get('title'), text: params.get('text'), url: params.get('url') })
  const next = new URLSearchParams({ add: '1' })
  if (shared?.query) next.set('q', shared.query)
  if (shared?.coordinate) {
    next.set('lat', String(shared.coordinate.lat))
    next.set('lng', String(shared.coordinate.lng))
  }
  return <Navigate to={`/?${next}`} replace />
}

export default function App() {
  const [auth, setAuth] = useState<AuthState>('checking')
  const [signingIn, setSigningIn] = useState(false)
  const queryClient = useQueryClient()

  // The theme is owned here rather than in each route: the passcode screen needs
  // it applied too, and a single owner means the toggle cannot disagree with
  // itself across screens.
  const { choice: themeChoice, resolved: theme, cycle: cycleTheme, setChoice: setTheme } = useTheme()

  useEffect(() => {
    let cancelled = false
    api
      .session()
      .then((r) => {
        if (cancelled) return
        // A published deployment shows the diary to everyone; a private one still
        // shows the passcode screen and nothing else.
        setAuth(r.authenticated ? 'owner' : r.publicRead ? 'visitor' : 'locked')
      })
      .catch(() => {
        if (!cancelled) setAuth('locked')
      })
    return () => {
      cancelled = true
    }
  }, [])

  const onUnlocked = useCallback(() => {
    // Anything cached from a previous session belongs to a stale login.
    queryClient.clear()
    setSigningIn(false)
    setAuth('owner')
  }, [queryClient])

  /**
   * The session has gone (expired, or locked elsewhere).
   *
   * On a published deployment this returns you to the visitor view rather than
   * the passcode screen — the diary is public, so there is nothing to hide
   * behind a gate. The cached copy is cleared either way.
   */
  const onLocked = useCallback(() => {
    // The session is gone, so this device should stop receiving the diary too.
    // The server call may be refused now, but dropping the browser's own
    // subscription makes the push service report it gone on the next send.
    void forgetDevice()
    queryClient.clear()
    clearCachedDiary()
    setAuth((prev) => (prev === 'visitor' ? 'visitor' : 'locked'))
    void api
      .session()
      .then((r) => setAuth(r.authenticated ? 'owner' : r.publicRead ? 'visitor' : 'locked'))
      .catch(() => setAuth('locked'))
  }, [queryClient])

  /**
   * Locking this device on purpose. Notifications go too: they carry the
   * diary's places, and a locked phone should not keep receiving them. That has
   * to happen *before* logout, while the session can still say so.
   */
  const lock = useCallback(async () => {
    await forgetDevice()
    await api.logout().catch(() => {})
    onLocked()
  }, [onLocked])

  const openSignIn = useCallback(() => setSigningIn(true), [])

  useEffect(() => {
    if (auth === 'owner') void touchDevice()
  }, [auth])

  if (auth === 'checking') return <Spinner />

  if (auth === 'locked') {
    return <PasscodeGate onUnlocked={onUnlocked} themeChoice={themeChoice} onCycleTheme={cycleTheme} />
  }

  const themeProps = { theme, themeChoice, onCycleTheme: cycleTheme }
  const accessProps = { access: auth as Access, onSignedIn: onUnlocked }

  return (
    <Shell
      access={auth as Access}
      themeChoice={themeChoice}
      onCycleTheme={cycleTheme}
      onLock={lock}
      onSignIn={openSignIn}
    >
      <Suspense fallback={<Spinner />}>
        <Routes>
          <Route path="/" element={<GlobeRoute onLocked={onLocked} {...themeProps} {...accessProps} />} />
          <Route path="/journal" element={<JournalRoute onLocked={onLocked} access={auth as Access} />} />
          <Route
            path="/passport"
            element={<PassportRoute onLocked={onLocked} {...themeProps} {...accessProps} />}
          />
          <Route path="/stamps" element={<StampsRoute onLocked={onLocked} />} />
          <Route path="/entries" element={<EntriesRoute onLocked={onLocked} {...accessProps} />} />
          <Route path="/year/:year" element={<YearReviewRoute onLocked={onLocked} theme={theme} />} />
          <Route
            path="/settings"
            element={
              <SettingsRoute
                onLocked={onLocked}
                onLock={lock}
                onSignIn={openSignIn}
                access={auth as Access}
                themeChoice={themeChoice}
                onThemeChange={setTheme}
              />
            }
          />
          <Route path="/share" element={<ShareTarget />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Suspense>

      {signingIn && <LoginDialog onUnlocked={onUnlocked} onClose={() => setSigningIn(false)} />}
    </Shell>
  )
}
