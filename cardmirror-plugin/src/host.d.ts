/**
 * The slice of CardMirror's plugin API v1 this plugin uses, declared from the published
 * contract (reference-docs/cardmirror-plugin-api.md in ant981228/cardmirror, sections 2
 * and 3). Check that document before changing anything here.
 *
 * Ambient on purpose: CardMirror evaluates plugin.js as a classic script in its renderer,
 * so these types must never become a runtime import.
 */

type ExtractedKind = 'pocket' | 'hat' | 'block' | 'tag' | 'analytic' | 'undertag' | 'cite'

interface ExtractedItem {
  kind: ExtractedKind
  text: string
  /** Opaque provenance token. Stored and passed back verbatim, never parsed. */
  source: string
}

interface ExtractResult {
  ok: true
  docId: string
  docTitle: string
  items: ExtractedItem[]
}

interface ExtractError {
  ok: false
  error: 'no-heading-at-cursor' | 'no-active-doc' | 'empty-selection'
}

/** `ok` is transport success only; `status` and `body` are the flow app's HTTP answer. */
type FlowPostResult =
  | { ok: true; status: number; body: unknown }
  | { ok: false; error: 'no-such-app' | 'app-not-running' | 'timeout' | 'bad-response' | 'unsupported' }

type PluginSettingValue = boolean | string | number

interface PluginSettingDef {
  key: string
  label: string
  type: 'boolean' | 'text' | 'number' | 'select'
  default: PluginSettingValue
  options?: readonly string[]
  description?: string
}

interface CardMirrorPluginApi {
  readonly appVersion: string
  extractSelection(): ExtractResult | ExtractError
  flowPost(appId: string, route: string, body: unknown): Promise<FlowPostResult>
  showToast(message: string): void
  settings: { get(key: string): PluginSettingValue | undefined }
}

interface PluginCommandDef {
  /** Must start with `<pluginId>.` */
  id: string
  label: string
  keywords?: readonly string[]
  defaultKey?: string | string[] | null
  run: (api: CardMirrorPluginApi) => void | Promise<void>
}

interface PluginDefinition {
  id: string
  name: string
  apiVersion: number
  commands: PluginCommandDef[]
  settings?: PluginSettingDef[]
}

interface Window {
  __registerCardMirrorPlugin?: (def: PluginDefinition) => void
}
