import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import { NavLink, useLocation, useNavigate } from 'react-router-dom'
import type { Access } from '@/lib/access'
import { canEdit } from '@/lib/access'
import type { ThemeChoice } from '@/lib/theme'
import { themeLabel } from '@/lib/theme'
import { usePwa } from '@/lib/pwa'
import { LogoMark } from './Logo'
import ThemeToggle from './ThemeToggle'
import Toast from './Toast'
import {
  IconBook,
  IconGear,
  IconGlobe,
  IconKey,
  IconList,
  IconLock,
  IconPassport,
  IconPlus,
  IconSearch,
} from './icons'

/**
 * The app's frame: how you get from one screen to another.
 *
 * Before this, every screen was reached from buttons on the globe, and every
 * other screen had a back arrow to it — a hub with spokes, which is fine for
 * two screens and a maze at five. Now there is one navigation that is always
 * in the same place:
 *
 *  - phones     a bottom tab bar, thumb-reachable, with Add in the middle
 *  - wider      a rail down the left, with labels, plus search and the lock
 *
 * The globe still runs edge to edge underneath; it just reserves the bar's
 * height (`--nav-h`) for its own floating controls.
 */

interface ShellContextValue {
  /** Hides the phone tab bar while something covers the screen (a sheet, a form). */
  setNavHidden: (hidden: boolean) => void
  /** Opens the sign-in dialog. */
  signIn: () => void
  access: Access
}

const ShellContext = createContext<ShellContextValue>({
  setNavHidden: () => {},
  signIn: () => {},
  access: 'owner',
})

export function useShell() {
  return useContext(ShellContext)
}

/** Hides the tab bar for as long as `hidden` is true and the caller is mounted. */
export function useHideNav(hidden: boolean) {
  const { setNavHidden } = useShell()
  useEffect(() => {
    if (!hidden) return
    setNavHidden(true)
    return () => setNavHidden(false)
  }, [hidden, setNavHidden])
}

const TABS = [
  { to: '/', label: 'Globe', icon: IconGlobe, end: true },
  { to: '/journal', label: 'Journal', icon: IconBook },
  { to: '/passport', label: 'Passport', icon: IconPassport },
  { to: '/settings', label: 'Settings', icon: IconGear },
] as const

interface ShellProps {
  access: Access
  themeChoice: ThemeChoice
  onCycleTheme: () => void
  onLock: () => void
  onSignIn: () => void
  children: ReactNode
}

export default function Shell({ access, themeChoice, onCycleTheme, onLock, onSignIn, children }: ShellProps) {
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const [hiddenCount, setHiddenCount] = useState(0)
  const { updateReady } = usePwa()
  const [updateDismissed, setUpdateDismissed] = useState(false)
  const editable = canEdit(access)

  const setNavHidden = useCallback((hidden: boolean) => {
    // A counter, not a boolean: a sheet and a form can both ask at once, and the
    // first to close must not bring the bar back under the second.
    setHiddenCount((n) => Math.max(0, n + (hidden ? 1 : -1)))
  }, [])

  const navHidden = hiddenCount > 0
  useEffect(() => {
    const root = document.documentElement
    if (navHidden) root.dataset.nav = 'hidden'
    else delete root.dataset.nav
  }, [navHidden])

  const value = useMemo(() => ({ setNavHidden, signIn: onSignIn, access }), [setNavHidden, onSignIn, access])

  const add = () => navigate('/?add=1')
  const search = () => navigate('/?search=1')
  const onGlobe = pathname === '/'

  return (
    <ShellContext.Provider value={value}>
      <div className="h-dvh md:pl-[var(--rail-w)]">{children}</div>

      {/* --- desktop / tablet rail --- */}
      <nav
        aria-label="Main"
        className="fixed inset-y-0 left-0 z-40 hidden w-[var(--rail-w)] flex-col items-center gap-1 border-r border-line-soft bg-deep/85 py-4 pt-safe backdrop-blur-xl md:flex"
      >
        <NavLink to="/journal" aria-label="My World Diary — journal" className="mb-3 active:scale-95">
          <LogoMark size={40} />
        </NavLink>

        <RailButton label="Search" onClick={search} shortcut="Ctrl K">
          <IconSearch size={22} />
        </RailButton>

        {TABS.map((t) => (
          <RailLink key={t.to} {...t} />
        ))}
        <RailLink to="/entries" label="Entries" icon={IconList} />

        {editable && (
          <button
            onClick={add}
            aria-label="Add a place"
            title="Add a place"
            className="mt-2 grid h-12 w-12 place-items-center rounded-2xl bg-accent text-void transition-transform active:scale-95"
          >
            <IconPlus size={26} />
          </button>
        )}

        <div className="mt-auto flex flex-col items-center gap-1">
          <ThemeToggle
            choice={themeChoice}
            onCycle={onCycleTheme}
            className="icon-btn h-11 w-11 text-ink-dim"
            size={21}
          />
          <span className="sr-only">Theme: {themeLabel(themeChoice)}</span>
          {editable ? (
            <button onClick={onLock} aria-label="Lock the diary" title="Lock" className="icon-btn">
              <IconLock size={21} />
            </button>
          ) : (
            <button onClick={onSignIn} aria-label="Sign in to edit" title="Sign in to edit" className="icon-btn text-emerald">
              <IconKey size={21} />
            </button>
          )}
        </div>
      </nav>

      {/* --- phone tab bar --- */}
      <nav
        aria-label="Main"
        aria-hidden={navHidden || undefined}
        className={`glass fixed inset-x-0 bottom-0 z-40 rounded-none border-x-0 border-b-0 pb-[max(env(safe-area-inset-bottom),0px)] transition-transform duration-300 ease-[var(--ease-sheet)] md:hidden ${
          // Further than its own height: the add button stands above the bar.
          navHidden ? 'pointer-events-none translate-y-[calc(100%+2.5rem)]' : ''
        } ${onGlobe ? 'bg-deep/75' : ''}`}
      >
        <div className="mx-auto grid h-16 max-w-lg grid-cols-5 items-center px-1">
          {TABS.slice(0, 2).map((t) => (
            <Tab key={t.to} {...t} />
          ))}
          <div className="flex justify-center">
            {editable ? (
              <button
                onClick={add}
                aria-label="Add a place"
                className="-mt-7 grid h-14 w-14 place-items-center rounded-2xl bg-accent text-void ring-4 ring-void transition-transform active:scale-95"
              >
                <IconPlus size={28} />
              </button>
            ) : (
              <button
                onClick={onSignIn}
                aria-label="Sign in to edit"
                className="grid h-12 w-12 place-items-center rounded-2xl text-emerald active:bg-raise"
              >
                <IconKey size={24} />
              </button>
            )}
          </div>
          {TABS.slice(2).map((t) => (
            <Tab key={t.to} {...t} />
          ))}
        </div>
      </nav>

      {updateReady && !updateDismissed && (
        <Toast
          message="A new version of the app is ready."
          actionLabel="Reload"
          onAction={() => window.location.reload()}
          duration={12000}
          onExpire={() => setUpdateDismissed(true)}
        />
      )}
    </ShellContext.Provider>
  )
}

type TabDef = { to: string; label: string; icon: (p: { size?: number; strokeWidth?: number }) => ReactNode; end?: boolean }

function Tab({ to, label, icon: Icon, end }: TabDef) {
  return (
    <NavLink
      to={to}
      end={end}
      className={({ isActive }) =>
        `flex flex-col items-center gap-0.5 py-1.5 text-[11px] font-medium transition-colors ${
          isActive ? 'text-ink' : 'text-ink-faint'
        }`
      }
    >
      {({ isActive }) => (
        <>
          <span
            className={`grid h-8 w-14 place-items-center rounded-full transition-colors ${
              isActive ? 'bg-accent/15 text-accent' : ''
            }`}
          >
            <Icon size={23} strokeWidth={isActive ? 2.2 : 1.9} />
          </span>
          {label}
        </>
      )}
    </NavLink>
  )
}

function RailLink({ to, label, icon: Icon, end }: TabDef) {
  return (
    <NavLink
      to={to}
      end={end}
      title={label}
      className={({ isActive }) =>
        `group flex w-[4.25rem] flex-col items-center gap-1 rounded-2xl py-2 text-[11px] font-medium transition-colors ${
          isActive ? 'text-ink' : 'text-ink-faint hover:text-ink'
        }`
      }
    >
      {({ isActive }) => (
        <>
          <span
            className={`grid h-9 w-12 place-items-center rounded-full transition-colors ${
              isActive ? 'bg-accent/15 text-accent' : 'group-hover:bg-raise'
            }`}
          >
            <Icon size={22} strokeWidth={isActive ? 2.2 : 1.9} />
          </span>
          {label}
        </>
      )}
    </NavLink>
  )
}

function RailButton({
  label,
  onClick,
  shortcut,
  children,
}: {
  label: string
  onClick: () => void
  shortcut?: string
  children: ReactNode
}) {
  return (
    <button
      onClick={onClick}
      aria-label={label}
      title={shortcut ? `${label} — ${shortcut}` : label}
      className="group flex w-[4.25rem] flex-col items-center gap-1 rounded-2xl py-2 text-[11px] font-medium text-ink-faint transition-colors hover:text-ink"
    >
      <span className="grid h-9 w-12 place-items-center rounded-full group-hover:bg-raise">{children}</span>
      {label}
    </button>
  )
}
