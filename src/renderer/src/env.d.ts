/// <reference types="vite/client" />

type AiInput<K extends import('../../shared/ai').AiRouteName> = import('../../shared/ai').AiInput<K>
type AiOutput<K extends import('../../shared/ai').AiRouteName> = import('../../shared/ai').AiOutput<K>

interface Window {
  api: {
    readClipboard(): Promise<string>
    writeClipboard(text: string): Promise<void>
    ai<K extends import('../../shared/ai').AiRouteName>(
      route: K,
      input: AiInput<K>
    ): Promise<import('../../shared/ai').AiResult<AiOutput<K>>>
    onBridgeRequest(
      handler: (
        route: string,
        body: unknown
      ) => import('../../shared/bridge').BridgeReply | Promise<import('../../shared/bridge').BridgeReply>
    ): () => void
    jumpToSource(token: string): Promise<import('../../shared/bridge').JumpResult>
    onZoom(handler: (dir: import('../../shared/view').GridZoom) => void): () => void
  }
}
