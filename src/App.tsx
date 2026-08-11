import { useCallback, useEffect, useState } from 'react'
import { Route, Routes } from 'react-router-dom'
import PasscodeGate from '@/components/PasscodeGate'
import GlobeRoute from '@/routes/Globe'
import PassportRoute from '@/routes/Passport'
import EntriesRoute from '@/routes/Entries'
import YearReviewRoute from '@/routes/YearReview'
import { useQueryClient } from '@tanstack/react-query'
import { api } from '@/lib/api'
import { clearCachedDiary } from '@/lib/pwa'
import { useTheme } from '@/hooks/useTheme'
import { IconSpinner } from '@/components/icons'

import type { Access } from '@/lib/access'

type AuthState = 'checking' | Access

export default function App() {
  const [auth, setAuth] = useState<AuthState>('checking')
  const queryClient = useQueryClient()

  // The theme is owned here rather than in each route, for two reasons: the
  // passcode screen needs it applied too (it renders before any route does), and
  // a single owner means the toggle cannot disagree with itself across screens.
  const { choice: themeChoice, resolved: theme, cycle: cycleTheme } = useTheme()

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
    setAuth('owner')
  }, [queryClient])

  /**
   * Signing out.
   *
   * On a published deployment this returns you to the visitor view rather than the
   * passcode screen — the diary is public, so there is nothing to hide behind a
   * gate, and dropping to a locked screen would be a worse experience than the one
   * a stranger gets. The cached copy is still cleared either way.
   */
  const onLocked = useCallback(() => {
    queryClient.clear()
    clearCachedDiary()
    setAuth((prev) => (prev === 'visitor' ? 'visitor' : 'locked'))
    void api
      .session()
      .then((r) => setAuth(r.authenticated ? 'owner' : r.publicRead ? 'visitor' : 'locked'))
      .catch(() => setAuth('locked'))
  }, [queryClient])

  if (auth === 'checking') {
    return (
      <div className="grid min-h-dvh place-items-center bg-void">
        <div className="text-accent" role="status" aria-label="Loading">
          <IconSpinner size={40} />
        </div>
      </div>
    )
  }

  if (auth === 'locked') {
    return (
      <PasscodeGate
        onUnlocked={onUnlocked}
        themeChoice={themeChoice}
        onCycleTheme={cycleTheme}
      />
    )
  }

  const themeProps = { theme, themeChoice, onCycleTheme: cycleTheme }
  const accessProps = { access: auth as Access, onSignedIn: onUnlocked }

  return (
    <Routes>
      <Route
        path="/"
        element={<GlobeRoute onLocked={onLocked} {...themeProps} {...accessProps} />}
      />
      <Route
        path="/passport"
        element={<PassportRoute onLocked={onLocked} {...themeProps} {...accessProps} />}
      />
      <Route
        path="/entries"
        element={<EntriesRoute onLocked={onLocked} {...accessProps} />}
      />
      <Route
        path="/year/:year"
        element={<YearReviewRoute onLocked={onLocked} theme={theme} />}
      />
      <Route
        path="*"
        element={<GlobeRoute onLocked={onLocked} {...themeProps} {...accessProps} />}
      />
    </Routes>
  )
}
