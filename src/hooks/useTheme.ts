import { useCallback, useEffect, useState } from 'react'
import {
  THEME_CYCLE,
  applyTheme,
  readChoice,
  resolveTheme,
  watchSystemTheme,
  writeChoice,
} from '@/lib/theme'
import type { ResolvedTheme, ThemeChoice } from '@/lib/theme'

/**
 * The app's theme, as a single source of truth.
 *
 * Read once from storage on mount, then owned here. The map needs the *resolved*
 * value (it swaps basemap styles), while the toggle button needs the *choice* so
 * it can show that "system" is what is selected rather than whichever of the two
 * that currently means.
 */
export function useTheme(): {
  choice: ThemeChoice
  resolved: ResolvedTheme
  setChoice: (choice: ThemeChoice) => void
  cycle: () => void
} {
  const [choice, setChoiceState] = useState<ThemeChoice>(() => readChoice())
  const [resolved, setResolved] = useState<ResolvedTheme>(() => resolveTheme(readChoice()))

  // Applied in an effect rather than during render: touching documentElement is
  // a side effect, and in development React renders twice.
  useEffect(() => {
    applyTheme(resolved)
  }, [resolved])

  // Only relevant while the choice is 'system', but the listener is cheap and
  // unsubscribing on every choice change would be more code for less clarity.
  useEffect(() => {
    return watchSystemTheme((next) => {
      if (choice === 'system') setResolved(next)
    })
  }, [choice])

  const setChoice = useCallback((next: ThemeChoice) => {
    setChoiceState(next)
    setResolved(resolveTheme(next))
    writeChoice(next)
  }, [])

  const cycle = useCallback(() => {
    setChoice(THEME_CYCLE[(THEME_CYCLE.indexOf(readChoice()) + 1) % THEME_CYCLE.length]!)
  }, [setChoice])

  return { choice, resolved, setChoice, cycle }
}
