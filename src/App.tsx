import { useCallback, useEffect, useState } from 'react'
import { Route, Routes } from 'react-router-dom'
import PasscodeGate from '@/components/PasscodeGate'
import GlobeRoute from '@/routes/Globe'
import PassportRoute from '@/routes/Passport'
import YearReviewRoute from '@/routes/YearReview'
import { useQueryClient } from '@tanstack/react-query'
import { api } from '@/lib/api'
import { clearCachedDiary } from '@/lib/pwa'
import { useTheme } from '@/hooks/useTheme'
import { IconSpinner } from '@/components/icons'

type AuthState = 'checking' | 'locked' | 'unlocked'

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
        if (!cancelled) setAuth(r.authenticated ? 'unlocked' : 'locked')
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
    setAuth('unlocked')
  }, [queryClient])

  const onLocked = useCallback(() => {
    queryClient.clear()
    // The offline cache holds the diary's contents — it must not survive a lock.
    clearCachedDiary()
    setAuth('locked')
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

  return (
    <Routes>
      <Route path="/" element={<GlobeRoute onLocked={onLocked} {...themeProps} />} />
      <Route path="/passport" element={<PassportRoute onLocked={onLocked} {...themeProps} />} />
      <Route path="/year/:year" element={<YearReviewRoute onLocked={onLocked} />} />
      <Route path="*" element={<GlobeRoute onLocked={onLocked} {...themeProps} />} />
    </Routes>
  )
}
