import { useCallback, useEffect, useState } from 'react'
import type { PushKind, PushPrefs } from '@shared/types'
import { PUSH_KINDS } from '@shared/types'
import {
  DEFAULT_PREFS,
  KIND_LABELS,
  devicePrefs,
  deviceTimeZone,
  disablePush,
  enablePush,
  listDevices,
  pushStatus,
  revokeDevice,
  sendTestPush,
} from '@/lib/push'
import type { PushDevice, PushStatus } from '@/lib/push'
import {
  disableOnThisDay,
  enableOnThisDay,
  notificationPermission,
  onThisDayEnabled,
} from '@/lib/notify'
import { IconBell, IconCheck, IconSpinner } from './icons'

const STATUS_TEXT: Record<PushStatus, string> = {
  on: 'On for this device',
  off: 'Off on this device',
  denied: 'Blocked — allow notifications for this app in your browser or phone settings, then come back',
  'ios-install': 'On iPhone and iPad, install the app first (above), then open it from the Home Screen',
  unsupported: 'This browser cannot receive notifications',
  'not-configured': 'Server notifications are not set up on this deployment yet',
}

function hourLabel(h: number): string {
  const d = new Date(2000, 0, 1, h)
  return d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
}

/**
 * Reminders that arrive with the app closed.
 *
 * One master switch per device, then what to be reminded of, when, and whether
 * the lock screen may show where. Changes save as they are made. Where the
 * deployment has no push keys, the older on-open reminder is offered instead so
 * the feature degrades rather than disappears.
 */
export default function NotificationSettings() {
  const [status, setStatus] = useState<PushStatus | 'loading'>('loading')
  const [prefs, setPrefs] = useState<PushPrefs>({ ...DEFAULT_PREFS, timezone: deviceTimeZone() })
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null)
  const [localOn, setLocalOn] = useState(onThisDayEnabled())

  const refresh = useCallback(
    () =>
      pushStatus().then(async (s) => {
        setStatus(s)
        if (s === 'on') setPrefs(await devicePrefs())
      }),
    [],
  )

  useEffect(() => {
    void refresh()
  }, [refresh])

  async function run(action: () => Promise<void>, ok?: string) {
    setBusy(true)
    setMessage(null)
    try {
      await action()
      if (ok) setMessage({ tone: 'ok', text: ok })
    } catch (err) {
      setMessage({ tone: 'error', text: err instanceof Error ? err.message : 'That did not work.' })
    } finally {
      setBusy(false)
      await refresh()
    }
  }

  const on = status === 'on'
  const canToggle = status === 'on' || status === 'off'

  /** Saves immediately when already on; otherwise held until switched on. */
  function update(next: PushPrefs) {
    setPrefs(next)
    if (on) void run(() => enablePush(next))
  }

  function toggleKind(kind: PushKind) {
    const kinds = prefs.kinds.includes(kind) ? prefs.kinds.filter((k) => k !== kind) : [...prefs.kinds, kind]
    update({ ...prefs, kinds })
  }

  if (status === 'loading') {
    return <div className="skeleton h-24 rounded-2xl" />
  }

  if (status === 'not-configured') {
    return (
      <div className="card space-y-3 p-4">
        <button
          onClick={async () => {
            if (localOn) {
              disableOnThisDay()
              setLocalOn(false)
            } else {
              const ok = await enableOnThisDay()
              setLocalOn(ok)
              if (!ok)
                setMessage({
                  tone: 'error',
                  text:
                    notificationPermission() === 'denied'
                      ? 'Notifications are blocked for this site.'
                      : 'This browser will not allow notifications here.',
                })
            }
          }}
          role="switch"
          aria-checked={localOn}
          className="flex w-full items-center gap-3 text-left"
        >
          <span className={localOn ? 'text-accent' : 'text-ink-faint'}>
            <IconBell size={22} filled={localOn} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block font-medium">On this day — when I open the app</span>
            <span className="block text-sm text-ink-faint">Once a day, if something happened on this date</span>
          </span>
          <span className="switch" data-on={localOn} aria-hidden />
        </button>
        <p className="text-xs leading-relaxed text-ink-faint">
          For reminders that arrive while the app is closed, the site owner runs{' '}
          <code className="rounded bg-raise px-1">npm run vapid</code> and adds the two keys to the
          deployment's environment.
        </p>
        {message && <Feedback {...message} />}
      </div>
    )
  }

  return (
    <div className="card divide-y divide-line-soft">
      <div className="flex items-center gap-3 p-4">
        <span
          className={`grid h-11 w-11 shrink-0 place-items-center rounded-xl ${
            on ? 'bg-accent/15 text-accent' : 'bg-raise text-ink-faint'
          }`}
        >
          <IconBell size={22} filled={on} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block font-medium">Notifications</span>
          <span className="block text-sm leading-snug text-ink-faint">{STATUS_TEXT[status]}</span>
        </span>
        {canToggle && (
          <button
            role="switch"
            aria-checked={on}
            aria-label="Notifications on this device"
            disabled={busy}
            className="switch"
            onClick={() =>
              void run(
                on ? disablePush : () => enablePush(prefs),
                on ? 'Notifications are off for this device.' : 'Notifications are on. Try “Send a test”.',
              )
            }
          />
        )}
      </div>

      {canToggle && (
        <>
          <fieldset className="space-y-1 p-2" disabled={busy}>
            <legend className="sr-only">What to be reminded of</legend>
            {PUSH_KINDS.map((kind) => {
              const checked = prefs.kinds.includes(kind)
              return (
                <label
                  key={kind}
                  className="flex cursor-pointer items-center gap-3 rounded-xl p-2.5 hover:bg-raise"
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => toggleKind(kind)}
                    className="h-5 w-5 shrink-0 accent-[var(--color-accent)]"
                  />
                  <span className="min-w-0">
                    <span className="block text-sm font-medium">{KIND_LABELS[kind].title}</span>
                    <span className="block text-xs text-ink-faint">{KIND_LABELS[kind].detail}</span>
                  </span>
                </label>
              )
            })}
          </fieldset>

          <div className="flex flex-wrap items-center gap-3 p-4">
            <label className="flex min-w-0 flex-1 items-center gap-3 text-sm">
              <span className="text-ink-dim">Send at</span>
              <select
                value={prefs.notifyHour}
                disabled={busy}
                onChange={(e) => update({ ...prefs, notifyHour: Number(e.target.value) })}
                className="field field-sm w-auto py-1.5"
              >
                {Array.from({ length: 24 }, (_, h) => (
                  <option key={h} value={h}>
                    {hourLabel(h)}
                  </option>
                ))}
              </select>
            </label>
            <span className="text-xs text-ink-faint">{prefs.timezone || deviceTimeZone()}</span>
          </div>

          <label className="flex cursor-pointer items-center gap-3 p-4">
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-medium">Keep the lock screen discreet</span>
              <span className="block text-xs text-ink-faint">
                Say only that there is a memory — not where it was
              </span>
            </span>
            <button
              role="switch"
              aria-checked={prefs.discreet}
              aria-label="Discreet notifications"
              disabled={busy}
              className="switch"
              onClick={() => update({ ...prefs, discreet: !prefs.discreet })}
            />
          </label>

          {on && (
            <div className="flex items-center gap-3 p-4">
              <button
                className="btn btn-soft"
                disabled={busy}
                onClick={() => void run(sendTestPush, 'Sent. It should arrive within a few seconds.')}
              >
                {busy ? <IconSpinner size={16} /> : <IconBell size={16} />}
                Send a test
              </button>
              <p className="text-xs leading-snug text-ink-faint">
                Locking the diary on this device turns its notifications off.
              </p>
            </div>
          )}
        </>
      )}

      {canToggle && <DeviceList refreshKey={status} />}

      {message && (
        <div className="p-4">
          <Feedback {...message} />
        </div>
      )}
    </div>
  )
}

/**
 * Every device receiving reminders, with an off switch for each — the answer
 * to "my phone was stolen": open the diary anywhere and turn it off from here.
 */
function DeviceList({ refreshKey }: { refreshKey: string }) {
  const [devices, setDevices] = useState<PushDevice[] | null>(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(() => {
    listDevices()
      .then(setDevices)
      .catch(() => setDevices([]))
  }, [])
  useEffect(load, [load, refreshKey])

  if (!devices?.length) return null

  async function revoke(id: string | 'all') {
    if (id === 'all' && !window.confirm('Turn notifications off on every device, including this one?')) return
    setBusy(true)
    try {
      await revokeDevice(id)
    } finally {
      setBusy(false)
      load()
    }
  }

  return (
    <div className="p-4">
      <p className="eyebrow mb-2">Receiving reminders</p>
      <ul className="space-y-1">
        {devices.map((d) => (
          <li key={d.id} className="flex items-center gap-3 rounded-xl py-1.5">
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium">
                {d.label ?? 'A device'}
                {d.current && <span className="ml-2 text-xs font-normal text-accent">this device</span>}
              </span>
              <span className="block text-xs text-ink-faint">
                Last opened {new Date(d.lastSeenAt * 1000).toLocaleDateString()}
              </span>
            </span>
            {!d.current && (
              <button className="btn btn-ghost min-h-0 px-3 py-1.5 text-xs" disabled={busy} onClick={() => revoke(d.id)}>
                Turn off
              </button>
            )}
          </li>
        ))}
      </ul>
      {devices.length > 1 && (
        <button className="btn btn-danger mt-2 min-h-0 px-3 py-1.5 text-xs" disabled={busy} onClick={() => revoke('all')}>
          Turn off everywhere
        </button>
      )}
      <p className="mt-2 text-xs leading-relaxed text-ink-faint">
        A device that has not opened the diary for a month stops receiving reminders until it does.
      </p>
    </div>
  )
}

function Feedback({ tone, text }: { tone: 'ok' | 'error'; text: string }) {
  return (
    <p
      role={tone === 'error' ? 'alert' : 'status'}
      className={`flex items-start gap-2 text-sm ${tone === 'ok' ? 'text-emerald' : 'text-rose'}`}
    >
      {tone === 'ok' && <IconCheck size={17} className="mt-0.5 shrink-0" />}
      {text}
    </p>
  )
}
