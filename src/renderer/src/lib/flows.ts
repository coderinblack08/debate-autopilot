export type Side = 'aff' | 'neg'

export type Speech = '1AC' | '1NC' | '2AC' | '2NC' | '1NR' | '1AR' | '2NR' | '2AR'

export interface Flow {
  id: string
  name: string
  side: Side
  /** Spreadsheet rows; each row maps a speech column to that cell's text. */
  rows: Row[]
}

export type Row = Partial<Record<Speech, string>>

export const SPEECHES: Speech[] = ['1AC', '1NC', '2AC', '2NC', '1NR', '1AR', '2NR', '2AR']

/** Which team gives a speech: constructives/rebuttals ending in A are aff, N are neg. */
export function speechSide(speech: Speech): Side {
  return speech[1] === 'A' ? 'aff' : 'neg'
}

/** Aff flows (case) start at the 1AC; neg flows (off-case) start at the 1NC. */
export function speechesFor(side: Side): Speech[] {
  return side === 'aff' ? SPEECHES : SPEECHES.slice(1)
}

export function newFlow(side: Side, existing: Flow[]): Flow {
  const count = existing.filter((f) => f.side === side).length + 1
  return {
    id: crypto.randomUUID(),
    name: side === 'aff' ? `Aff ${count}` : `Off ${count}`,
    side,
    rows: []
  }
}
