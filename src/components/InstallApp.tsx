import { useState } from 'react'
import { dismissInstallNudge, installNudgeDismissed, promptInstall, usePwa } from '@/lib/pwa'
import { IconCheck, IconInstall, IconShare, IconX } from './icons'

/**
 * "Get the app" — the diary installed to the home screen or dock.
 *
 * It is the same web app, but installed it opens full screen in its own window,
 * starts instantly from the cache, keeps working offline for reading, gets a
 * home-screen icon with shortcuts (long-press it), can receive places shared
 * from Maps, and — on iPhone — is the only way to receive notifications at all.
 */
export function InstallCard() {
  const { install } = usePwa()
  const [busy, setBusy] = useState(false)

  if (install === 'installed') {
    return (
      <div className="card flex items-center gap-3 p-4">
        <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-emerald/15 text-emerald">
          <IconCheck size={22} />
        </span>
        <span className="min-w-0">
          <span className="block font-medium">You are using the app</span>
          <span className="block text-sm text-ink-faint">
            Long-press its icon for shortcuts to add a place, search or the passport.
          </span>
        </span>
      </div>
    )
  }

  return (
    <div className="card overflow-hidden">
      <div className="aurora flex items-start gap-3 p-4">
        <span className="bg-brand grid h-11 w-11 shrink-0 place-items-center rounded-xl text-white shadow-lg shadow-brand-2/30">
          <IconInstall size={22} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block font-medium">Install My World Diary</span>
          <span className="block text-sm leading-snug text-ink-dim">
            Opens full screen from your home screen or dock, starts instantly, reads offline, and can
            receive notifications and places shared from Maps.
          </span>
        </span>
      </div>
      <div className="border-t border-line-soft p-4">
        {install === 'prompt' && (
          <button
            className="btn btn-primary w-full"
            disabled={busy}
            onClick={async () => {
              setBusy(true)
              await promptInstall().catch(() => false)
              setBusy(false)
            }}
          >
            <IconInstall size={18} />
            Install the app
          </button>
        )}
        {install === 'ios' && <IosSteps />}
        {install === 'manual' && (
          <p className="text-sm leading-relaxed text-ink-dim">
            Open your browser's menu and choose <b className="text-ink">Install app</b> or{' '}
            <b className="text-ink">Add to Home screen</b>. In Chrome and Edge on a computer, it is
            the install icon at the right of the address bar.
          </p>
        )}
      </div>
    </div>
  )
}

function IosSteps() {
  return (
    <ol className="space-y-2.5 text-sm text-ink-dim">
      <li className="flex items-center gap-3">
        <Step n={1} />
        <span>
          Tap <IconShare size={17} className="mx-0.5 inline -translate-y-0.5 text-accent" />{' '}
          <b className="text-ink">Share</b> in Safari's toolbar
        </span>
      </li>
      <li className="flex items-center gap-3">
        <Step n={2} />
        <span>
          Choose <b className="text-ink">Add to Home Screen</b>
        </span>
      </li>
      <li className="flex items-center gap-3">
        <Step n={3} />
        <span>Open it from the new icon — notifications can be switched on from there</span>
      </li>
    </ol>
  )
}

function Step({ n }: { n: number }) {
  return (
    <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-accent/15 text-xs font-semibold text-accent">
      {n}
    </span>
  )
}

/**
 * A slim, dismissible "install" prompt for the journal. Shown only where
 * installing is one tap (or, on iPhone, two), and never again once dismissed.
 */
export function InstallNudge() {
  const { install } = usePwa()
  const [hidden, setHidden] = useState(installNudgeDismissed())
  const [showSteps, setShowSteps] = useState(false)

  if (hidden || (install !== 'prompt' && install !== 'ios')) return null

  const dismiss = () => {
    dismissInstallNudge()
    setHidden(true)
  }

  return (
    <div className="card animate-rise overflow-hidden">
      <div className="aurora flex items-center gap-3 p-3 pl-4">
        <span className="bg-brand grid h-10 w-10 shrink-0 place-items-center rounded-xl text-white">
          <IconInstall size={20} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold">Get the app</span>
          <span className="block text-xs text-ink-dim">Full screen, offline, with reminders</span>
        </span>
        <button
          className="btn btn-primary min-h-0 px-3.5 py-2"
          onClick={async () => {
            if (install === 'ios') setShowSteps((v) => !v)
            else if (await promptInstall().catch(() => false)) dismiss()
          }}
        >
          Install
        </button>
        <button onClick={dismiss} aria-label="Not now" className="icon-btn h-9 w-9">
          <IconX size={18} />
        </button>
      </div>
      {showSteps && (
        <div className="border-t border-line-soft p-4">
          <IosSteps />
        </div>
      )}
    </div>
  )
}
