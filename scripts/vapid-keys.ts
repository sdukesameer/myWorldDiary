/**
 * Prints a fresh VAPID key pair for notifications.
 *
 *   npm run vapid
 *
 * Paste both lines into Netlify's environment (and your .env for local dev).
 * Generate once: a new pair silently orphans every device already subscribed,
 * and each one would have to switch notifications off and on again.
 */
import { generateVapidKeys } from '../netlify/lib/webpush.ts'

const k = generateVapidKeys()
console.log(`VAPID_PUBLIC_KEY=${k.publicKey}`)
console.log(`VAPID_PRIVATE_KEY=${k.privateKey}`)
