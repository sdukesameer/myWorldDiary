/**
 * Light / dark theming.
 *
 * Three states rather than two, because "dark" and "light" are both wrong
 * answers at some point in the day: `system` follows the phone, which is what
 * most people actually want, and the two explicit choices exist for when it is
 * not. The choice is stored per device — it is a display preference, not diary
 * data, so it never goes near the database.
 */

export type ThemeChoice = 'system' | 'light' | 'dark'
export type ResolvedTheme = 'light' | 'dark'

const STORAGE_KEY = 'mwd-theme'

/** The order the single toggle button walks through. */
export const THEME_CYCLE: ThemeChoice[] = ['system', 'light', 'dark']

/** Matches the `--color-deep` token of each theme, for the browser UI. */
const BROWSER_CHROME: Record<ResolvedTheme, string> = {
  dark: '#0b1020',
  light: '#ffffff',
}

export function readChoice(): ThemeChoice {
  try {
    const stored = localStorage.getItem(STORAGE_KEY)
    if (stored === 'light' || stored === 'dark' || stored === 'system') return stored
  } catch {
    // Safari in private mode throws on localStorage; following the OS is a fine
    // fallback and better than refusing to render.
  }
  return 'system'
}

export function writeChoice(choice: ThemeChoice): void {
  try {
    localStorage.setItem(STORAGE_KEY, choice)
  } catch {
    /* preference simply will not persist */
  }
}

export function systemTheme(): ResolvedTheme {
  return window.matchMedia?.('(prefers-color-scheme: light)').matches ? 'light' : 'dark'
}

export function resolveTheme(choice: ThemeChoice): ResolvedTheme {
  return choice === 'system' ? systemTheme() : choice
}

/**
 * Puts the resolved theme on the document.
 *
 * `data-theme` is what the CSS in index.css keys off. It is set for *both*
 * values, never left absent for "system": the stylesheet's own
 * prefers-color-scheme block handles the pre-JavaScript paint, and an explicit
 * attribute is what lets a deliberate choice override the OS afterwards.
 */
export function applyTheme(resolved: ResolvedTheme): void {
  const root = document.documentElement
  root.dataset.theme = resolved
  // Native date pickers, select popups and scrollbars are drawn by the browser
  // and only follow this property, not our custom variables.
  root.style.colorScheme = resolved

  // The status bar behind a home-screen install, and the tab strip on Android.
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute('content', BROWSER_CHROME[resolved])
}

/** Calls back whenever the OS preference changes. Returns an unsubscribe. */
export function watchSystemTheme(onChange: (theme: ResolvedTheme) => void): () => void {
  const query = window.matchMedia?.('(prefers-color-scheme: light)')
  if (!query) return () => {}

  const handler = () => onChange(query.matches ? 'light' : 'dark')
  query.addEventListener('change', handler)
  return () => query.removeEventListener('change', handler)
}

export function themeLabel(choice: ThemeChoice): string {
  if (choice === 'system') return 'Theme: following your device'
  return choice === 'light' ? 'Theme: light' : 'Theme: dark'
}
