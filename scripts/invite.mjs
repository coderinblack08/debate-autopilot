#!/usr/bin/env node
/**
 * Make, list and revoke the access codes people use to reach Claude through our server.
 *
 *   pnpm invite <name> [--limit <dollars>]   make a code (default $10 of Claude usage a month)
 *   pnpm invite --list                       everyone, with what they've spent this month
 *   pnpm invite --revoke <name>              turn a code off
 *
 * Add --local to work on the database `pnpm server:dev` uses instead of the real one.
 * Needs `pnpm exec wrangler login` first. The code is printed once; only its hash is stored.
 */
import { execFileSync } from 'node:child_process'
import { createHash, randomInt } from 'node:crypto'
import { parseArgs } from 'node:util'

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    limit: { type: 'string', default: '10' },
    list: { type: 'boolean' },
    revoke: { type: 'string' },
    local: { type: 'boolean' }
  }
})

const quote = (text) => `'${String(text).replaceAll("'", "''")}'`

function query(sql) {
  const where = values.local ? '--local' : '--remote'
  const args = ['exec', 'wrangler', 'd1', 'execute', 'DB', where, '-c', 'server/wrangler.jsonc', '--json', '--command', sql]
  try {
    return JSON.parse(execFileSync('pnpm', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }))[0]
  } catch (error) {
    const output = `${error.stdout ?? ''}${error.stderr ?? ''}`
    console.error(output.includes('UNIQUE constraint') ? 'That name already has a code. Pick another name.' : output || error.message)
    process.exit(1)
  }
}

const dollars = (micros) => `$${(micros / 1e6).toFixed(2)}`
const name = positionals.join(' ').trim()

if (values.list) {
  const month = new Date().toISOString().slice(0, 7)
  const { results } = query(
    `SELECT name, revoked, monthly_limit, COALESCE(spent, 0) AS spent, COALESCE(requests, 0) AS requests
     FROM invites LEFT JOIN usage ON usage.code_hash = invites.code_hash AND month = ${quote(month)} ORDER BY name`
  )
  console.table(
    results.map((r) => ({
      name: r.name,
      spent: dollars(r.spent),
      limit: dollars(r.monthly_limit),
      requests: r.requests,
      status: r.revoked ? 'revoked' : 'active'
    }))
  )
} else if (values.revoke) {
  const { results } = query(`UPDATE invites SET revoked = 1 WHERE name = ${quote(values.revoke)} RETURNING name`)
  console.log(results.length ? `Revoked ${values.revoke}.` : `No one called ${values.revoke}.`)
  if (!results.length) process.exit(1)
} else if (name) {
  const limit = Math.round(Number(values.limit) * 1e6)
  if (!(limit > 0)) {
    console.error('--limit takes a number of dollars.')
    process.exit(1)
  }
  // 16 characters without the lookalikes (0/o, 1/i/l): about 79 bits, too many to guess.
  const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789'
  const pick = () => Array.from({ length: 4 }, () => alphabet[randomInt(alphabet.length)]).join('')
  const code = [pick(), pick(), pick(), pick()].join('-')
  const hash = createHash('sha256').update(code).digest('hex')
  query(`INSERT INTO invites (code_hash, name, monthly_limit) VALUES (${quote(hash)}, ${quote(name)}, ${limit})`)
  console.log(`${code}\n\nAccess code for ${name}, ${dollars(limit)} a month. It won't be shown again.`)
} else {
  console.error('usage: pnpm invite <name> [--limit <dollars>] | --list | --revoke <name>')
  process.exit(1)
}
