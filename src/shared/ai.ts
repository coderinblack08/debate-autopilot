// The contract between the renderer and the AI backend in the main process.
// Add a route by adding an entry here and a matching handler in
// src/main/ai/routes.ts; the compiler will flag whichever side is missing.
//
// Only plain, structured-cloneable data belongs in these types: they cross
// the IPC boundary. Never put credentials or SDK objects here.

export interface AiRoutes {
  ask: {
    input: { prompt: string; system?: string }
    output: { text: string }
  }
}

export type AiRouteName = keyof AiRoutes
export type AiInput<K extends AiRouteName> = AiRoutes[K]['input']
export type AiOutput<K extends AiRouteName> = AiRoutes[K]['output']

export type AiErrorCode =
  | 'not_configured'
  | 'unknown_route'
  | 'bad_request'
  | 'rate_limited'
  | 'refused'
  | 'upstream'
  | 'internal'

export type AiResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: { code: AiErrorCode; message: string } }
