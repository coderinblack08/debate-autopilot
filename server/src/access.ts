/** Access codes and monthly allowances, kept in D1. Amounts are whole micro-dollars (1,000,000 = $1). */

export interface Invite {
  hash: string
  name: string
  limit: number
}

export async function hashCode(code: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(code))
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

/** The invite a request's `Authorization: Bearer <code>` belongs to, or null if it isn't good. */
export async function findInvite(db: D1Database, request: Request): Promise<Invite | null> {
  const code = /^Bearer ([a-z0-9-]{8,64})$/.exec(request.headers.get('authorization') ?? '')?.[1]
  if (!code) return null
  const hash = await hashCode(code)
  const row = await db
    .prepare('SELECT name, monthly_limit FROM invites WHERE code_hash = ? AND revoked = 0')
    .bind(hash)
    .first<{ name: string; monthly_limit: number }>()
  return row && { hash, name: row.name, limit: row.monthly_limit }
}

/** The allowance period a moment falls in: YYYY-MM, UTC. */
export const monthOf = (date: Date) => date.toISOString().slice(0, 7)

/**
 * Hold `amount` of this month's allowance before calling Claude, so several requests at once
 * can't each see the same money left. False, holding nothing, when there isn't enough.
 */
export async function hold(db: D1Database, invite: Invite, month: string, amount: number): Promise<boolean> {
  const [, held] = await db.batch([
    db.prepare('INSERT OR IGNORE INTO usage (code_hash, month) VALUES (?, ?)').bind(invite.hash, month),
    db
      .prepare(
        'UPDATE usage SET spent = spent + ?1, requests = requests + 1 WHERE code_hash = ?2 AND month = ?3 AND spent + ?1 <= ?4'
      )
      .bind(amount, invite.hash, month, invite.limit)
  ])
  return held!.meta.changes > 0
}

/** Replace a hold with what the request really cost. */
export async function settle(db: D1Database, invite: Invite, month: string, held: number, cost: number): Promise<void> {
  await db
    .prepare('UPDATE usage SET spent = MAX(0, spent + ?) WHERE code_hash = ? AND month = ?')
    .bind(cost - held, invite.hash, month)
    .run()
}
