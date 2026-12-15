/**
 * The plugin definition: extract the selection, post it to Debate Autopilot, toast the result.
 *
 * The command ids are frozen once shipped. CardMirror accepts a re-registration only when
 * the id set is identical, so a rename or an addition leaves the plugin dead until restart,
 * and user key overrides are stored against these ids.
 */
import { createCardReader, headerAtCursor, type CardText, type HeaderKind } from './card'
import { EXTRACT_ERRORS, revealToast, sendToast } from './toasts'
import { APP_ID, countMissingEvidence, flowPayload, revealPayload, type SendMode } from './wire'

const LAYOUT_KEY = 'layout'
const SPACE_KEY = 'space'
/** A select setting stores the option text itself, so these are both labels and stored values. */
const LAYOUT_COLUMN = 'One cell per line'
const LAYOUT_CELL = 'Everything in one cell'
/** The app clamps to this as well. */
const MAX_SPACE = 10

const layout = (api: CardMirrorPluginApi): SendMode =>
  api.settings.get(LAYOUT_KEY) === LAYOUT_CELL ? 'cell' : 'column'

function space(api: CardMirrorPluginApi): number {
  const value = api.settings.get(SPACE_KEY)
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0
  return Math.min(MAX_SPACE, Math.max(0, Math.round(value)))
}

/** Run `then` on the extracted selection, or toast why there isn't one. */
async function withSelection(api: CardMirrorPluginApi, then: (extract: ExtractResult) => Promise<string>) {
  const extract = api.extractSelection()
  api.showToast(extract.ok ? await then(extract) : EXTRACT_ERRORS[extract.error])
}

/**
 * Build a stateful reader for one send. Never lets a markup surprise break a send:
 * without a body the card still lands, it just can't be extended.
 */
function cardReader(): (tag: string) => CardText | null {
  try {
    if (typeof document === 'undefined') return () => null
    const read = createCardReader(document)
    return (tag: string) => {
      try {
        return read(tag)
      } catch {
        return null
      }
    }
  } catch {
    return () => null
  }
}

/** Whether the caret is sitting directly on a pocket, hat or block header. */
function cursorHeader(): HeaderKind | null {
  try {
    return typeof document === 'undefined' ? null : headerAtCursor(document)
  } catch {
    return null
  }
}

const send = (api: CardMirrorPluginApi, mode: SendMode) =>
  withSelection(api, async (extract) => {
    const payload = flowPayload(extract, mode, space(api), cardReader(), cursorHeader())
    const missing = typeof document === 'undefined' ? 0 : countMissingEvidence(payload.items)
    return sendToast(await api.flowPost(APP_ID, '/flow', payload), missing)
  })

const reveal = (api: CardMirrorPluginApi) =>
  withSelection(api, async (extract) => revealToast(await api.flowPost(APP_ID, '/reveal', revealPayload(extract))))

export const definition: PluginDefinition = {
  id: 'cardmirror-autopilot',
  name: 'Autopilot Flow Integration',
  apiVersion: 1,
  settings: [
    {
      key: LAYOUT_KEY,
      label: 'Layout',
      type: 'select',
      options: [LAYOUT_COLUMN, LAYOUT_CELL],
      default: LAYOUT_COLUMN,
      description:
        'How Send to Autopilot lays out what it sends. One cell per line keeps a cite in the same cell as its tag.'
    },
    {
      key: SPACE_KEY,
      label: 'Empty cells after a send',
      type: 'number',
      default: 0,
      description: 'Blank cells left below each send, so one send reads as separate from the next. 0 to 10.'
    }
  ],
  commands: [
    {
      id: 'cardmirror-autopilot.send',
      label: 'Send to Autopilot',
      keywords: ['autopilot', 'flow', 'send', 'debate'],
      defaultKey: 'Mod-Alt-f',
      run: (api) => send(api, layout(api))
    },
    {
      id: 'cardmirror-autopilot.sendAsOneCell',
      label: 'Send to Autopilot as One Cell',
      keywords: ['autopilot', 'flow', 'send', 'cell'],
      defaultKey: null,
      run: (api) => send(api, 'cell')
    },
    {
      id: 'cardmirror-autopilot.reveal',
      label: 'Reveal in Autopilot',
      keywords: ['autopilot', 'flow', 'reveal', 'find', 'search'],
      defaultKey: 'Mod-Alt-e',
      run: (api) => reveal(api)
    }
  ]
}
