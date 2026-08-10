import { useCallback, useEffect, useState } from 'react'
import { Route, Routes } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import PasscodeGate from '@/components/PasscodeGate'
import GlobeRoute from '@/routes/Globe'
import PassportRoute from '@/routes/Passport'
import { api } from '@/lib/api'
import { clearCachedDiary } from '@/lib/pwa'

type AuthState = 'checking' | 'locked' | 'unlocked'

export default function App() {
  const [auth, setAuth] = useState<AuthState>('checking')
  const queryClient = useQueryClient()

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
        <div className="animate-pulse text-3xl" aria-label="Loading">
          🌍
        </div>
      </div>
    )
  }

  if (auth === 'locked') return <PasscodeGate onUnlocked={onUnlocked} />

  return (
    <Routes>
      <Route path="/" element={<GlobeRoute onLocked={onLocked} />} />
      <Route path="/passport" element={<PassportRoute onLocked={onLocked} />} />
      <Route path="*" element={<GlobeRoute onLocked={onLocked} />} />
    </Routes>
  )
}
