import { themeLabel } from '@/lib/theme'
import type { ThemeChoice } from '@/lib/theme'
import { IconAutoTheme, IconMoon, IconSun } from '@/components/icons'

interface ThemeToggleProps {
  choice: ThemeChoice
  onCycle: () => void
  /** Extra classes for the button, so each surface can supply its own shape. */
  className?: string
  size?: number
}

/**
 * One button, three states: following the device, then forced light, then forced
 * dark.
 *
 * The icon shows the state you are *in*, not the one you are about to move to —
 * a toggle that previews the next state is unreadable when you arrive at the
 * screen cold and just want to know what mode you are in. The label spells it
 * out for screen readers and on hover, since a half-filled circle meaning
 * "follow the system" is a convention, not something self-evident.
 */
export default function ThemeToggle({
  choice,
  onCycle,
  className = '',
  size = 24,
}: ThemeToggleProps) {
  return (
    <button
      onClick={onCycle}
      aria-label={themeLabel(choice)}
      title={`${themeLabel(choice)} — tap to change`}
      className={`grid place-items-center rounded-xl active:scale-95 ${
        choice === 'system' ? 'text-ink-dim' : 'text-accent'
      } ${className}`}
    >
      {choice === 'system' ? (
        <IconAutoTheme size={size} />
      ) : choice === 'light' ? (
        <IconSun size={size + 1} />
      ) : (
        <IconMoon size={size} />
      )}
    </button>
  )
}
