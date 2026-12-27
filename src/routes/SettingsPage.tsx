import { useCallback, useEffect, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import Settings from '@/components/Settings'
import BulkImport from '@/components/BulkImport'
import NotificationSettings from '@/components/NotificationSettings'
import { InstallCard } from '@/components/InstallApp'
import { useAtlas, ATLAS_KEY } from '@/hooks/useAtlas'
import { UnauthorizedError } from '@/lib/api'
import type { Access } from '@/lib/access'
import { canEdit } from '@/lib/access'
import type { ThemeChoice } from '@/lib/theme'
import { IconAutoTheme, IconKey, IconLock, IconMoon, IconSun } from '@/components/icons'

interface SettingsPageProps {
  onLocked: () => void
  onLock: () => void
  onSignIn: () => void
  access: Access
  themeChoice: ThemeChoice
  onThemeChange: (choice: ThemeChoice) => void
}

const THEMES: { value: ThemeChoice; label: string; icon: ReactNode }[] = [
  { value: 'system', label: 'Device', icon: <IconAutoTheme size={18} /> },
  { value: 'light', label: 'Light', icon: <IconSun size={18} /> },
  { value: 'dark', label: 'Dark', icon: <IconMoon size={18} /> },
]

/**
 * Settings, as a screen of its own.
 *
 * It used to be a modal behind a gear on the passport, which hid it two levels
 * deep. Now it is a tab, ordered by how often each part is wanted: the app
 * itself (install, notifications, look), the account, then the tools for
 * looking after the diary's contents.
 */
export default function SettingsPage({
  onLocked,
  onLock,
  onSignIn,
  access,
  themeChoice,
  onThemeChange,
}: SettingsPageProps) {
  const editable = canEdit(access)
  const { index, error } = useAtlas()
  const queryClient = useQueryClient()
  const [importing, setImporting] = useState(false)
  const refresh = useCallback(() => queryClient.invalidateQueries({ queryKey: ATLAS_KEY }), [queryClient])

  useEffect(() => {
    if (error instanceof UnauthorizedError) onLocked()
  }, [error, onLocked])

  return (
    <div className="h-dvh overflow-y-auto overscroll-contain bg-void">
      <div className="mx-auto max-w-2xl px-4 pt-safe pb-nav sm:px-6">
        <header className="pt-4 pb-6 md:pt-10">
          <p className="eyebrow">My World Diary</p>
          <h1 className="font-display mt-1 text-3xl font-semibold">Settings</h1>
        </header>

        <div className="space-y-9">
          <Section title="The app">
            <InstallCard />
          </Section>

          {editable && (
            <Section title="Reminders" hint="Per device — switching it on here leaves your other devices as they are.">
              <NotificationSettings />
            </Section>
          )}

          <Section title="Appearance">
            <div className="card grid grid-cols-3 gap-1 p-1.5" role="radiogroup" aria-label="Theme">
              {THEMES.map((t) => {
                const active = themeChoice === t.value
                return (
                  <button
                    key={t.value}
                    role="radio"
                    aria-checked={active}
                    onClick={() => onThemeChange(t.value)}
                    className={`flex items-center justify-center gap-2 rounded-xl py-2.5 text-sm font-medium transition-colors ${
                      active ? 'bg-accent/15 text-accent' : 'text-ink-dim hover:bg-raise'
                    }`}
                  >
                    {t.icon}
                    {t.label}
                  </button>
                )
              })}
            </div>
          </Section>

          <Section title="Account">
            {editable ? (
              <div className="card flex items-center gap-3 p-4">
                <span className="min-w-0 flex-1">
                  <span className="block font-medium">Signed in on this device</span>
                  <span className="block text-sm text-ink-faint">
                    Locking clears the offline copy and this device's notifications.
                  </span>
                </span>
                <button className="btn btn-ghost" onClick={onLock}>
                  <IconLock size={18} />
                  Lock
                </button>
              </div>
            ) : (
              <div className="card flex items-center gap-3 p-4">
                <span className="min-w-0 flex-1">
                  <span className="block font-medium">Reading only</span>
                  <span className="block text-sm text-ink-faint">Sign in with the passcode to add and edit.</span>
                </span>
                <button className="btn btn-soft" onClick={onSignIn}>
                  <IconKey size={18} />
                  Sign in
                </button>
              </div>
            )}
          </Section>

          {editable && (
            <Section title="Your diary">
              {index ? (
                <Settings index={index} onChanged={refresh} onImportCsv={() => setImporting(true)} />
              ) : (
                <div className="space-y-2">
                  <div className="skeleton h-16 rounded-2xl" />
                  <div className="skeleton h-16 rounded-2xl" />
                </div>
              )}
            </Section>
          )}

          <p className="pb-4 text-center text-xs text-ink-faint">
            My World Diary · your travel history stays yours
          </p>
        </div>
      </div>

      {importing && index && (
        <BulkImport trips={index.payload.trips} onClose={() => setImporting(false)} onImported={refresh} />
      )}
    </div>
  )
}

function Section({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <section>
      <h2 className="text-sm font-medium text-ink-dim mb-2.5 px-1">{title}</h2>
      {children}
      {hint && <p className="mt-2 px-1 text-xs leading-relaxed text-ink-faint">{hint}</p>}
    </section>
  )
}
