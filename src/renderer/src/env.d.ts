/// <reference types="vite/client" />

type DocResult<T> = import('../../shared/document').DocResult<T>
type FlowDocument = import('../../shared/document').FlowDocument
type OpenDocument = import('../../shared/document').OpenDocument
type Renamed = { path: string; name: string }

type BlockfileSummary = import('../../shared/blockfile').BlockfileSummary
type BlockJumpTarget = import('../../shared/blockfile').BlockJumpTarget
type ExportResult = import('../../shared/blockfile').ExportResult
type ExportSpeechRequest = import('../../shared/blockfile').ExportSpeechRequest
type ReadBlockResult = import('../../shared/blockfile').ReadBlockResult
type CardText = import('./lib/flows').CardText

interface BlockfileApi {
  pick(): Promise<DocResult<BlockfileSummary | null>>
  read(path: string): Promise<DocResult<BlockfileSummary>>
  readBlock(path: string, blockIndex: number, heading: string): Promise<DocResult<ReadBlockResult>>
  readCard(path: string, tag: string, cite?: string): Promise<DocResult<CardText | null>>
  exportSpeech(req: ExportSpeechRequest): Promise<DocResult<ExportResult | null>>
  open(path: string, target?: BlockJumpTarget): Promise<DocResult<void>>
}

interface DocApi {
  create(): Promise<DocResult<OpenDocument>>
  import(doc: FlowDocument, name: string): Promise<DocResult<OpenDocument>>
  openDialog(): Promise<DocResult<OpenDocument | null>>
  importDialog(): Promise<DocResult<OpenDocument | null>>
  open(path: string): Promise<DocResult<OpenDocument>>
  /** Autosave, with the file's text (see `documentSerializer`). */
  update(text: string): void
  rename(name: string): Promise<DocResult<Renamed>>
  saveAs(doc: FlowDocument): Promise<DocResult<Renamed | null>>
  reveal(): Promise<void>
  close(): Promise<void>
  recents(): Promise<import('../../shared/document').RecentDocument[]>
  removeRecent(path: string): Promise<void>
  takeQueued(): Promise<string[]>
  onOpenRequest(handler: (path: string) => void): () => void
  onMenuCommand(handler: (cmd: import('../../shared/document').MenuCommand) => void): () => void
}

interface UpdateApi {
  get(): Promise<import('../../shared/update').UpdateState>
  check(): Promise<import('../../shared/update').UpdateCheck>
  install(): Promise<DocResult<void>>
  onState(handler: (state: import('../../shared/update').UpdateState) => void): () => void
}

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
    hasAccess(): Promise<boolean>
    saveAccess(text: string): Promise<import('../../shared/ai').AiResult<import('../../shared/ai').SavedAccess>>
    update: UpdateApi
    onBridgeRequest(
      handler: (
        route: string,
        body: unknown
      ) => import('../../shared/bridge').BridgeReply | Promise<import('../../shared/bridge').BridgeReply>
    ): () => void
    jumpToSource(token: string): Promise<import('../../shared/bridge').JumpResult>
    blockfile: BlockfileApi
    pickSpeechDoc(
      speech: import('../../shared/backfill/types').BackfillSpeech
    ): Promise<DocResult<import('../../shared/backfill/types').ParsedSpeech | null>>
    onZoom(handler: (dir: import('../../shared/view').GridZoom) => void): () => void
    doc: DocApi
  }
}
