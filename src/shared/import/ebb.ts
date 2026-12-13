/**
 * ebb (https://ebb.smodi.net, github.com/shreerammodi/ebb) saves a round as `.ebb`: JSON
 * `{ version: 3, round }`, or `{ version: 3, kind: "backup", rounds }` for an old multi-round
 * export. Each sheet is a plain grid, `data[row][col]`, whose columns aren't stored: they're
 * the event's speaking order starting from the sheet side's first speech. Formatting lives in
 * a sparse `meta` map keyed "row,col".
 *
 * What carries over: every flow sheet's text, in place, and highlights. What doesn't, because
 * this app has nowhere to put it: the cross-ex sheet, scouting info and the decision, and the
 * bold / card / group / kicked / extended marks.
 */
import type { Flow, Row, Side, Speech } from '../../renderer/src/lib/flows'
import type { DocResult, FlowDocument } from '../document'
import { highlight, newSheet, putCell } from './common'

const SUPPORTED_VERSION = 3

/** ebb's speeches for the events this app can hold, by ebb's speech id, in each side's order. */
const EVENTS: Record<string, { aff: Speech[]; neg: Speech[] }> = {
  // ebb gives the 2NC and 1NR one "Block" column; it lands in our 2NC column.
  policy: { aff: ['1AC', '2AC', '1AR', '2AR'], neg: ['1NC', '2NC', '2NR'] },
  ld: { aff: ['1AC', '1AR', '2AR'], neg: ['1NC', '2NR'] }
}

const EVENT_NAMES: Record<string, string> = { pf: 'Public Forum', parli: 'Parliamentary' }

/** ebb's speech ids, as they'd appear in a sheet's `startSpeechId`. */
const EBB_IDS: Record<string, Speech> = {
  '1ac': '1AC',
  '1nc': '1NC',
  '2ac': '2AC',
  block: '2NC',
  '1ar': '1AR',
  '2nr': '2NR',
  '2ar': '2AR'
}

type Obj = Record<string, unknown>
const isObject = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v)

export function importEbb(text: string): DocResult<FlowDocument> {
  let file: unknown
  try {
    file = JSON.parse(text)
  } catch {
    return fail("This isn't an ebb flow (it isn't valid JSON).")
  }
  if (!isObject(file) || (!isObject(file.round) && !Array.isArray(file.rounds))) {
    return fail("This isn't an ebb flow.")
  }
  if (typeof file.version !== 'number' || file.version > SUPPORTED_VERSION) {
    return fail('This flow was saved by a newer version of ebb than this app can read.')
  }
  if (file.version < SUPPORTED_VERSION) {
    return fail('This flow is in an old ebb format. Open it in the current ebb once to update it, then import it here.')
  }

  const rounds = (file.kind === 'backup' && Array.isArray(file.rounds) ? file.rounds : [file.round]).filter(isObject)
  const sheets: Flow[] = []
  for (const [i, round] of rounds.entries()) {
    const event = typeof round.event === 'string' ? round.event : 'policy'
    if (!EVENTS[event]) {
      return fail(`This is a ${EVENT_NAMES[event] ?? event} round. Only policy and LD flows can be imported.`)
    }
    // A backup holds several rounds; say which round each sheet came from.
    const prefix = rounds.length > 1 ? `${roundLabel(round, i)} · ` : ''
    for (const sheet of flowSheets(round)) sheets.push(toFlow(sheet, round, event, prefix))
  }

  if (sheets.length === 0) return fail("This ebb file doesn't have any flows in it.")
  return { ok: true, value: { sheets, activeSheet: sheets[0].id } }
}

function fail(error: string): DocResult<never> {
  return { ok: false, error }
}

/** The round's argument sheets in ebb's order (by `order`, ties by id), without the cross-ex sheet. */
function flowSheets(round: Obj): Obj[] {
  const sheets = Array.isArray(round.sheets) ? round.sheets.filter(isObject) : []
  return sheets
    .filter((s) => s.kind !== 'cx' && Array.isArray(s.data))
    .sort((a, b) => num(a.order) - num(b.order) || String(a.id).localeCompare(String(b.id)))
}

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0)

/** The speech each of a sheet's columns holds, the way ebb derives it. */
export function ebbColumns(event: string, firstSide: Side, group: Side, startSpeechId?: string): Speech[] {
  const { aff, neg } = EVENTS[event]
  const [first, second] = firstSide === 'aff' ? [aff, neg] : [neg, aff]
  const order: Speech[] = []
  for (let i = 0; i < Math.max(first.length, second.length); i++) {
    if (first[i]) order.push(first[i])
    if (second[i]) order.push(second[i])
  }
  const start = (startSpeechId && EBB_IDS[startSpeechId.toLowerCase()]) || (group === 'aff' ? aff[0] : neg[0])
  const idx = order.indexOf(start)
  return idx === -1 ? order : order.slice(idx)
}

function toFlow(sheet: Obj, round: Obj, event: string, prefix: string): Flow {
  const side: Side = sheet.group === 'neg' ? 'neg' : 'aff'
  const firstSide: Side = round.firstSide === 'neg' ? 'neg' : 'aff'
  const columns = ebbColumns(event, firstSide, side, typeof sheet.startSpeechId === 'string' ? sheet.startSpeechId : undefined)
  const meta = isObject(sheet.meta) ? sheet.meta : {}

  const rows: Row[] = (sheet.data as unknown[]).map((cells, r) => {
    const row: Row = {}
    if (!Array.isArray(cells)) return row
    // Columns past the event's last speech (ebb keeps them after a speaking-order swap) are dropped.
    columns.forEach((speech, c) => {
      const text = cells[c]
      if (typeof text === 'string') putCell(row, speech, text)
      const m = meta[`${r},${c}`]
      if (isObject(m) && m.highlight === true) highlight(row, speech)
    })
    return row
  })

  const title = typeof sheet.title === 'string' ? sheet.title : ''
  return newSheet(prefix + title, side, rows)
}

/** "Round 2", "Lexington vs Glenbrook", or "Round 3 of the backup": whatever names a round best. */
function roundLabel(round: Obj, index: number): string {
  const s = isObject(round.scouting) ? round.scouting : {}
  const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '')
  const teams = [str(s.affSchool), str(s.negSchool)].filter(Boolean).join(' vs ')
  return [str(s.tournament), str(s.round)].filter(Boolean).join(' ') || teams || `Round ${index + 1}`
}
