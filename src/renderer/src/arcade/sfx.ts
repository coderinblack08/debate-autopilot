/**
 * Synthwave mode's sounds, synthesized with Web Audio so there are no files to ship: a soft
 * tick per keystroke and a low, quiet pluck when a cell fills in. `setMuted` silences both.
 */

let ctx: AudioContext | null = null
let muted = false

export function setMuted(value: boolean) {
  muted = value
}

function audio(): AudioContext | null {
  if (muted || typeof AudioContext === 'undefined') return null
  ctx ??= new AudioContext()
  if (ctx.state === 'suspended') void ctx.resume()
  return ctx
}

function tone(freq: number, dur: number, gain: number) {
  const a = audio()
  if (!a) return
  const t = a.currentTime
  const osc = a.createOscillator()
  const g = a.createGain()
  osc.type = 'sine'
  osc.frequency.setValueAtTime(freq, t)
  g.gain.setValueAtTime(0, t)
  g.gain.linearRampToValueAtTime(gain, t + 0.004)
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur)
  osc.connect(g).connect(a.destination)
  osc.start(t)
  osc.stop(t + dur + 0.02)
}

// Notes of a minor pentatonic, so cells landing in a row sound like they belong together.
const NOTES = [220, 261.63, 293.66, 329.63, 392]

export const sfx = {
  key: () => tone(2400 + Math.random() * 300, 0.02, 0.006),
  cell: () => tone(NOTES[Math.floor(Math.random() * NOTES.length)], 0.35, 0.025)
}
