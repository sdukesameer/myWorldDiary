/**
 * The app's icon set, as inline SVG.
 *
 * Every icon here used to be a Unicode character — `⤳` for the journey lines,
 * `⏻` for lock, `⤓` for download, `❚❚` for pause. Those are *symbols*, not
 * emoji, and almost no system font ships them: Chrome on Windows, GitHub's
 * README renderer and most Android devices draw a missing-glyph box instead,
 * which is why the controls looked broken outside macOS/iOS.
 *
 * Drawing them ourselves removes the font dependency entirely, and lets one
 * `size` prop make every icon big enough to hit on a phone and spot on a
 * laptop — a font glyph could only ever be as large as its line box allowed.
 */

interface IconProps {
  /** Edge length in px. 24 is the default; chrome buttons use 26–28. */
  size?: number
  className?: string
  /** Stroke weight. Bumped slightly at large sizes by callers if needed. */
  strokeWidth?: number
}

/**
 * Shared frame. `currentColor` everywhere, so an icon inherits the Tailwind
 * text colour of its button exactly as the old text glyphs did — the colour
 * transitions on the toggle buttons keep working untouched.
 */
function Svg({
  size = 24,
  className,
  strokeWidth = 1.9,
  filled,
  children,
}: IconProps & { filled?: boolean; children: React.ReactNode }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill={filled ? 'currentColor' : 'none'}
      stroke={filled ? 'none' : 'currentColor'}
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      // Decorative: every caller supplies its own aria-label on the button.
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  )
}

/** Journey lines: a dashed flight path rising between two pins. */
export function IconRoute(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M3 18c3.5-9.5 14-13.5 18-12" strokeDasharray="3.5 3" />
      <circle cx="3.6" cy="17.4" r="2.4" fill="currentColor" stroke="none" />
      <circle cx="20.4" cy="6.2" r="2.4" fill="currentColor" stroke="none" />
    </Svg>
  )
}

/** Passport: a booklet with a globe seal. */
export function IconPassport(props: IconProps) {
  return (
    <Svg {...props}>
      <rect x="4" y="2.5" width="16" height="19" rx="2.5" />
      <circle cx="12" cy="10" r="3.6" />
      <path d="M8.4 10h7.2M12 6.4c1.5 1.9 1.5 5.3 0 7.2-1.5-1.9-1.5-5.3 0-7.2" />
      <path d="M8.5 17.5h7" />
    </Svg>
  )
}

/** Lock the diary. A padlock reads as "lock" in a way the power glyph never did. */
export function IconLock(props: IconProps) {
  return (
    <Svg {...props}>
      <rect x="4" y="10.5" width="16" height="10.5" rx="2.5" />
      <path d="M8 10.5V7.5a4 4 0 0 1 8 0v3" />
      <circle cx="12" cy="15.7" r="1.4" fill="currentColor" stroke="none" />
    </Svg>
  )
}

export function IconDownload(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M12 3.5v11.5" />
      <path d="M7.5 10.5 12 15l4.5-4.5" />
      <path d="M4 18.5h16" />
    </Svg>
  )
}

export function IconUpload(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M12 15.5V4" />
      <path d="M7.5 8.5 12 4l4.5 4.5" />
      <path d="M4 19h16" />
    </Svg>
  )
}

/** A spreadsheet page — the entry point to the CSV wizard. */
export function IconTable(props: IconProps) {
  return (
    <Svg {...props}>
      <rect x="3.5" y="4" width="17" height="16" rx="2.5" />
      <path d="M3.5 9.5h17M3.5 15h17M9.5 9.5V20" />
    </Svg>
  )
}

export function IconPlay(props: IconProps) {
  return (
    <Svg {...props} filled>
      <path d="M8 5.2a1 1 0 0 1 1.53-.85l9 6.02a1 1 0 0 1 0 1.66l-9 6.02A1 1 0 0 1 8 17.2z" />
    </Svg>
  )
}

export function IconPause(props: IconProps) {
  return (
    <Svg {...props} filled>
      <rect x="7" y="5" width="3.6" height="14" rx="1.3" />
      <rect x="13.4" y="5" width="3.6" height="14" rx="1.3" />
    </Svg>
  )
}

export function IconChevronLeft(props: IconProps) {
  return (
    <Svg {...props} strokeWidth={props.strokeWidth ?? 2.2}>
      <path d="M15 5 8 12l7 7" />
    </Svg>
  )
}

export function IconChevronRight(props: IconProps) {
  return (
    <Svg {...props} strokeWidth={props.strokeWidth ?? 2.2}>
      <path d="M9 5l7 7-7 7" />
    </Svg>
  )
}

/** Marks a control that opens a menu. */
export function IconChevronDown(props: IconProps) {
  return (
    <Svg {...props} strokeWidth={props.strokeWidth ?? 2.2}>
      <path d="M5 9l7 7 7-7" />
    </Svg>
  )
}

/** Rating star. `filled` draws the earned state. */
export function IconStar({ filled, ...props }: IconProps & { filled?: boolean }) {
  const path =
    'M12 3.2l2.62 5.5 6.03.83-4.4 4.2 1.08 5.98L12 16.86l-5.33 2.85 1.08-5.98-4.4-4.2 6.03-.83z'
  return filled ? (
    <Svg {...props} filled>
      <path d={path} />
    </Svg>
  ) : (
    <Svg {...props}>
      <path d={path} />
    </Svg>
  )
}

/** Remove a row / close a dialog. */
export function IconX(props: IconProps) {
  return (
    <Svg {...props} strokeWidth={props.strokeWidth ?? 2.2}>
      <path d="M6 6l12 12M18 6L6 18" />
    </Svg>
  )
}

export function IconMinus(props: IconProps) {
  return (
    <Svg {...props} strokeWidth={props.strokeWidth ?? 2.4}>
      <path d="M5 12h14" />
    </Svg>
  )
}

export function IconPlus(props: IconProps) {
  return (
    <Svg {...props} strokeWidth={props.strokeWidth ?? 2.4}>
      <path d="M12 5v14M5 12h14" />
    </Svg>
  )
}

/** Map pin, for "where" fields and the dropped-pin summary. */
export function IconPin(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M12 21.5c0 0-7-6.4-7-11.5a7 7 0 1 1 14 0c0 5.1-7 11.5-7 11.5z" />
      <circle cx="12" cy="9.8" r="2.6" />
    </Svg>
  )
}

/** The app mark, used on the passcode screen and every loading state. */
export function IconGlobe(props: IconProps) {
  return (
    <Svg {...props}>
      <circle cx="12" cy="12" r="9" />
      <path d="M3.2 9.6h17.6M3.2 14.4h17.6" />
      <path d="M12 3c2.6 3 2.6 15 0 18M12 3c-2.6 3-2.6 15 0 18" />
    </Svg>
  )
}

export function IconCompass(props: IconProps) {
  return (
    <Svg {...props}>
      <circle cx="12" cy="12" r="9" />
      <path d="M15.6 8.4l-2 5.2-5.2 2 2-5.2z" fill="currentColor" stroke="none" />
    </Svg>
  )
}

export function IconCheck(props: IconProps) {
  return (
    <Svg {...props} strokeWidth={props.strokeWidth ?? 2.4}>
      <path d="M4.5 12.5l5 5L19.5 7" />
    </Svg>
  )
}

export function IconAlert(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M12 3.8 21 19.5H3z" />
      <path d="M12 9.5v4.2" />
      <circle cx="12" cy="16.6" r="1.05" fill="currentColor" stroke="none" />
    </Svg>
  )
}

export function IconSearch(props: IconProps) {
  return (
    <Svg {...props}>
      <circle cx="10.8" cy="10.8" r="6.3" />
      <path d="M15.4 15.4 20.5 20.5" />
    </Svg>
  )
}

export function IconTrash(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M4.5 7h15" />
      <path d="M9.5 7V5.2A1.2 1.2 0 0 1 10.7 4h2.6a1.2 1.2 0 0 1 1.2 1.2V7" />
      <path d="M6.5 7l.8 12.1A1.5 1.5 0 0 0 8.8 20.5h6.4a1.5 1.5 0 0 0 1.5-1.4L17.5 7" />
      <path d="M10.5 11v5.5M13.5 11v5.5" />
    </Svg>
  )
}

export function IconPencil(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M16.6 3.9a2 2 0 0 1 2.83 2.83L7.5 18.66l-4 1.17 1.17-4z" />
      <path d="M14.5 6l3.5 3.5" />
    </Svg>
  )
}

export function IconCalendar(props: IconProps) {
  return (
    <Svg {...props}>
      <rect x="3.5" y="5.5" width="17" height="15" rx="2.5" />
      <path d="M3.5 10.5h17M8.5 3.5v4M15.5 3.5v4" />
    </Svg>
  )
}

/** A flag, for the "countries collected" heading. */
export function IconFlag(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M5.5 21V4" />
      <path d="M5.5 4.8h11l-1.8 4 1.8 4h-11z" />
    </Svg>
  )
}

/** Quick sign-in. */
export function IconKey(props: IconProps) {
  return (
    <Svg {...props}>
      <circle cx="8" cy="8" r="4.2" />
      <path d="M11 11l8.5 8.5" />
      <path d="M16.5 16.5l2-2M19 19l1.8-1.8" />
    </Svg>
  )
}

/** Home — the origin every distance is measured from. */
export function IconHome(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M3.5 10.5 12 3.5l8.5 7" />
      <path d="M5.5 9.6V20h13V9.6" />
      <path d="M9.75 20v-5.5h4.5V20" />
    </Svg>
  )
}

/** A workplace, for a named pin. */
export function IconWork(props: IconProps) {
  return (
    <Svg {...props}>
      <rect x="3" y="7.5" width="18" height="12.5" rx="2.5" />
      <path d="M9 7.5V6a1.5 1.5 0 0 1 1.5-1.5h3A1.5 1.5 0 0 1 15 6v1.5" />
    </Svg>
  )
}

export function IconHeart(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M12 20s-7.5-4.7-7.5-9.6A4.4 4.4 0 0 1 12 7.6a4.4 4.4 0 0 1 7.5 2.8C19.5 15.3 12 20 12 20z" />
    </Svg>
  )
}

/** Settings. */
export function IconGear(props: IconProps) {
  return (
    <Svg {...props}>
      <circle cx="12" cy="12" r="3.2" />
      <path d="M19.6 14.3a1.7 1.7 0 0 0 .34 1.87l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.7 1.7 0 0 0-1.87-.34 1.7 1.7 0 0 0-1.03 1.56V21a2 2 0 1 1-4 0v-.11a1.7 1.7 0 0 0-1.11-1.56 1.7 1.7 0 0 0-1.87.34l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.7 1.7 0 0 0 .34-1.87 1.7 1.7 0 0 0-1.56-1.03H3a2 2 0 1 1 0-4h.11A1.7 1.7 0 0 0 4.67 8.8a1.7 1.7 0 0 0-.34-1.87l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.7 1.7 0 0 0 1.87.34H9a1.7 1.7 0 0 0 1.03-1.56V3a2 2 0 1 1 4 0v.11a1.7 1.7 0 0 0 1.03 1.56 1.7 1.7 0 0 0 1.87-.34l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.7 1.7 0 0 0-.34 1.87V9a1.7 1.7 0 0 0 1.56 1.03H21a2 2 0 1 1 0 4h-.11a1.7 1.7 0 0 0-1.56 1.03z" />
    </Svg>
  )
}

/** Reminders. */
export function IconBell({ filled, ...props }: IconProps & { filled?: boolean }) {
  return (
    <Svg {...props}>
      <path
        d="M18 8.5a6 6 0 1 0-12 0c0 5.2-2 6.5-2 6.5h16s-2-1.3-2-6.5z"
        fill={filled ? 'currentColor' : 'none'}
      />
      <path d="M13.7 19a2 2 0 0 1-3.4 0" />
    </Svg>
  )
}

/** Tag filtering. */
export function IconTag(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M11.2 3.5H19a1.5 1.5 0 0 1 1.5 1.5v7.8a1.5 1.5 0 0 1-.44 1.06l-6.2 6.2a1.5 1.5 0 0 1-2.12 0l-7.3-7.3a1.5 1.5 0 0 1 0-2.12l6.2-6.2a1.5 1.5 0 0 1 1.06-.44z" />
      <circle cx="16.2" cy="7.8" r="1.5" fill="currentColor" stroke="none" />
    </Svg>
  )
}

/** Wishlist: somewhere you intend to go. */
export function IconBookmark({ filled, ...props }: IconProps & { filled?: boolean }) {
  const path = 'M6 3.5h12v17l-6-4.3-6 4.3z'
  return filled ? (
    <Svg {...props} filled>
      <path d={path} />
    </Svg>
  ) : (
    <Svg {...props}>
      <path d={path} />
    </Svg>
  )
}

/** A named journey grouping several visits. */
export function IconSuitcase(props: IconProps) {
  return (
    <Svg {...props}>
      <rect x="3" y="7.5" width="18" height="12.5" rx="2.5" />
      <path d="M8.5 7.5V5.6A1.6 1.6 0 0 1 10.1 4h3.8a1.6 1.6 0 0 1 1.6 1.6v1.9" />
      <path d="M3 12.5h18" />
    </Svg>
  )
}

/** Light theme. */
export function IconSun(props: IconProps) {
  return (
    <Svg {...props}>
      <circle cx="12" cy="12" r="4.3" />
      <path d="M12 2.5v2.4M12 19.1v2.4M2.5 12h2.4M19.1 12h2.4M5.3 5.3l1.7 1.7M17 17l1.7 1.7M18.7 5.3 17 7M7 17l-1.7 1.7" />
    </Svg>
  )
}

/** Dark theme. */
export function IconMoon(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M20.5 14.6A8.6 8.6 0 0 1 9.4 3.5a8.7 8.7 0 1 0 11.1 11.1z" />
    </Svg>
  )
}

/** Following the device — the third state of the theme toggle. */
export function IconAutoTheme(props: IconProps) {
  return (
    <Svg {...props}>
      <circle cx="12" cy="12" r="8.6" />
      {/* Half-filled disc: the conventional "match the system" mark. */}
      <path d="M12 3.4a8.6 8.6 0 0 0 0 17.2z" fill="currentColor" stroke="none" />
    </Svg>
  )
}

/** Spinner for in-flight work — replaces the pulsing 🌍 in busy states. */
export function IconSpinner({ size = 24, className = '' }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      className={`animate-spin ${className}`}
      aria-hidden="true"
      focusable="false"
    >
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="2.2" opacity="0.22" />
      <path
        d="M21 12a9 9 0 0 0-9-9"
        stroke="currentColor"
        strokeWidth="2.2"
        strokeLinecap="round"
      />
    </svg>
  )
}

/** Journal: an open book. The app's home feed of memories. */
export function IconBook(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M12 6.5C10 5 7 4.5 3.5 5v13c3.5-.5 6.5 0 8.5 1.5 2-1.5 5-2 8.5-1.5V5C17 4.5 14 5 12 6.5Z" />
      <path d="M12 6.5v13" />
    </Svg>
  )
}

/** Install the app: a phone with an arrow coming down into it. */
export function IconInstall(props: IconProps) {
  return (
    <Svg {...props}>
      <rect x="6" y="2.5" width="12" height="19" rx="2.6" />
      <path d="M12 7v7M9 11.2l3 3 3-3" />
      <path d="M10.5 18.5h3" />
    </Svg>
  )
}

/** Something new or worth a look. */
export function IconSparkles(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M10 3.5 11.6 8a2 2 0 0 0 1.3 1.3l4.6 1.6-4.6 1.6a2 2 0 0 0-1.3 1.3L10 18.5l-1.6-4.6a2 2 0 0 0-1.3-1.3L2.5 11l4.6-1.6A2 2 0 0 0 8.4 8L10 3.5Z" />
      <path d="M18.5 3v4M16.5 5h4M18 16.5v3M16.5 18h3" />
    </Svg>
  )
}

/** The globe tab: a map pin over a meridian. */
export function IconMap(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="m3 6.5 5.5-2.5 7 3 5.5-2.5v13L15.5 20l-7-3L3 19.5Z" />
      <path d="M8.5 4v13M15.5 7v13" />
    </Svg>
  )
}

/** Share out of the app. */
export function IconShare(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M12 3v12M7.5 7.5 12 3l4.5 4.5" />
      <path d="M5 12v6.5A2.5 2.5 0 0 0 7.5 21h9a2.5 2.5 0 0 0 2.5-2.5V12" />
    </Svg>
  )
}

/** A list of rows: the every-entry editor. */
export function IconList(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M9 6h11M9 12h11M9 18h11" />
      <circle cx="4.5" cy="6" r="1.2" fill="currentColor" stroke="none" />
      <circle cx="4.5" cy="12" r="1.2" fill="currentColor" stroke="none" />
      <circle cx="4.5" cy="18" r="1.2" fill="currentColor" stroke="none" />
    </Svg>
  )
}
