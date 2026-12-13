/**
 * Bundle entry. CardMirror evaluates plugin.js as a classic script in its renderer, so this
 * registers once at top level and exports nothing. The global is optional so a host too old
 * to have the registry leaves the bundle inert instead of throwing.
 */
import { definition } from './plugin'

window.__registerCardMirrorPlugin?.(definition)
