/**
 * Turn a flow made somewhere else (ebb, Excel) into a document for a new `.flow` file.
 * Pure: takes the file's name and bytes, so the main process and the browser preview share it.
 */
import type { DocResult, FlowDocument } from '../document'
import { importEbb } from './ebb'
import { importExcel } from './excel'

const EBB = ['ebb', 'json']
const SPREADSHEET = ['xlsx', 'xlsm', 'xls', 'ods', 'csv']

/** Extensions the import dialog offers, without dots. */
export const IMPORT_EXTENSIONS = [...EBB, ...SPREADSHEET]

export function isImportable(fileName: string): boolean {
  return IMPORT_EXTENSIONS.includes(extensionOf(fileName))
}

/** The file name without its extension, to name the new `.flow` file after. */
export function importedName(fileName: string): string {
  const base = fileName.split(/[\\/]/).pop() ?? fileName
  return base.replace(/\.[^.]+$/, '') || 'Imported flow'
}

export function importFlowFile(fileName: string, bytes: Uint8Array): DocResult<FlowDocument> {
  const ext = extensionOf(fileName)
  if (EBB.includes(ext)) return importEbb(new TextDecoder().decode(bytes))
  if (SPREADSHEET.includes(ext)) return importExcel(bytes)
  return { ok: false, error: 'Only ebb flows (.ebb) and spreadsheets (.xlsx, .xls, .csv) can be imported.' }
}

function extensionOf(fileName: string): string {
  const m = fileName.match(/\.([^.\\/]+)$/)
  return m ? m[1].toLowerCase() : ''
}
