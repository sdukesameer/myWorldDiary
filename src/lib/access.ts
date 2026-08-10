/**
 * Who is looking, and what they may do.
 *
 * The app has three states rather than two. "Locked" is a private deployment with
 * nobody signed in — the passcode screen, as before. "Visitor" only exists when
 * the deployment has been published with PUBLIC_READ: the diary renders in full,
 * and every control that would change it is visibly present but inert. "Owner" is
 * the passcode holder.
 *
 * Showing the disabled controls rather than hiding them is deliberate. A visitor
 * should be able to see that this is somebody's diary they are reading, not a
 * crippled app; and the owner arriving on their own phone should find the buttons
 * exactly where they left them, one tap from being usable again.
 */
export type Access = 'locked' | 'visitor' | 'owner'

export const canEdit = (access: Access) => access === 'owner'

/**
 * What a visitor is told when they touch something.
 *
 * One sentence, no scolding, and it names the way in — the key in the corner —
 * because a dead button with no explanation reads as a bug.
 */
export const READ_ONLY_MESSAGE = 'This diary is read-only. Tap the key to sign in.'
