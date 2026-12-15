/**
 * Procedural pixel abominations: every dropped argument spawns one. Each is a seeded 12×12
 * sprite, mostly mirror-symmetric like an old arcade invader, then made wrong on purpose:
 * extra eyes in odd places, a mouth full of teeth, and legs that don't match.
 */

export const SPRITE = 12

/** 0 empty, 1 body, 2 dark (shade/pupil), 3 white (eye/tooth). Two frames for a walk cycle. */
export type Pixels = number[][]

export interface Abomination {
  seed: number
  hue: number
  frames: [Pixels, Pixels]
}

/** Small deterministic PRNG (mulberry32), so a seed always draws the same monster. */
export function rng(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export function makeAbomination(seed: number): Abomination {
  const rand = rng(seed)
  const g: Pixels = Array.from({ length: SPRITE }, () => Array(SPRITE).fill(0))
  const half = SPRITE / 2
  // Body: a blob that's denser toward the middle, mirrored left to right. Rows 1-9.
  for (let y = 1; y < 10; y++) {
    for (let x = 0; x < half; x++) {
      const dx = (half - 1 - x) / half
      const dy = Math.abs(y - 5) / 5
      const p = 1.05 - (dx * dx + dy * dy) * 1.1
      if (rand() < p) g[y][x] = g[y][SPRITE - 1 - x] = 1
    }
  }
  // Solid core so it never comes out as scattered dust.
  for (let y = 3; y < 8; y++) for (let x = 3; x < 9; x++) g[y][x] = 1
  // Shading along the bottom of the body.
  for (let x = 0; x < SPRITE; x++) for (let y = 9; y > 0; y--) if (g[y][x] === 1) { g[y][x] = 2; break }

  // Eyes: one to four, deliberately not symmetric.
  const eyes = 1 + Math.floor(rand() * 4)
  for (let i = 0; i < eyes; i++) {
    const x = 2 + Math.floor(rand() * 7)
    const y = 2 + Math.floor(rand() * 3)
    g[y][x] = 3
    g[y][x + 1] = 3
    g[y + 1][x] = 3
    g[y + 1][x + 1] = 2
  }
  // A mouth full of teeth.
  const mouthY = 6 + Math.floor(rand() * 2)
  const mouthW = 2 + Math.floor(rand() * 3)
  for (let x = half - mouthW; x < half + mouthW; x++) g[mouthY][x] = (x + mouthY) % 2 ? 3 : 2
  // Horns, sometimes.
  if (rand() < 0.6) {
    const hx = 2 + Math.floor(rand() * 2)
    g[0][hx] = g[0][SPRITE - 1 - hx] = 1
  }

  // Legs: two frames that alternate, one side out of step with the other.
  const legs = 2 + Math.floor(rand() * 3)
  const frames: [Pixels, Pixels] = [g.map((r) => [...r]), g.map((r) => [...r])]
  for (let i = 0; i < legs; i++) {
    const x = Math.round(1 + (i * (SPRITE - 3)) / Math.max(1, legs - 1))
    frames[0][10][x] = frames[0][11][x + (i % 2 ? 1 : -1)] = 1
    frames[1][10][x] = frames[1][11][x] = 1
  }
  return { seed, hue: Math.floor(rand() * 360), frames }
}
