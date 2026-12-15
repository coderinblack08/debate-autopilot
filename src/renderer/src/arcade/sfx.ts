/**
 * Arcade sound effects, synthesized with Web Audio so there are no sound files to ship.
 * Everything is quiet and short; `setMuted` silences all of it.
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

function tone(freq: number, at: number, dur: number, type: OscillatorType = 'square', gain = 0.04, slideTo?: number) {
  const a = audio()
  if (!a) return
  const t = a.currentTime + at
  const osc = a.createOscillator()
  const g = a.createGain()
  osc.type = type
  osc.frequency.setValueAtTime(freq, t)
  if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, t + dur)
  g.gain.setValueAtTime(gain, t)
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur)
  osc.connect(g).connect(a.destination)
  osc.start(t)
  osc.stop(t + dur + 0.02)
}

function noise(at: number, dur: number, gain = 0.05) {
  const a = audio()
  if (!a) return
  const t = a.currentTime + at
  const buffer = a.createBuffer(1, Math.ceil(a.sampleRate * dur), a.sampleRate)
  const data = buffer.getChannelData(0)
  for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / data.length)
  const src = a.createBufferSource()
  const g = a.createGain()
  src.buffer = buffer
  g.gain.setValueAtTime(gain, t)
  src.connect(g).connect(a.destination)
  src.start(t)
}

// A pentatonic scale, so a long combo climbs without ever sounding wrong.
const SCALE = [0, 2, 4, 7, 9]
const note = (step: number) => 440 * 2 ** ((SCALE[step % 5] + 12 * Math.floor(step / 5) - 9) / 12)

export const sfx = {
  key: () => tone(1800 + Math.random() * 400, 0, 0.025, 'triangle', 0.012),
  cell: (combo: number) => tone(note(Math.min(combo, 20) + 5), 0, 0.12, 'square', 0.035),
  shout: () => {
    tone(note(10), 0, 0.08, 'square', 0.03)
    tone(note(12), 0.06, 0.14, 'square', 0.03)
  },
  big: () => {
    ;[0, 2, 4, 7].forEach((s, i) => tone(note(10 + s), i * 0.055, 0.2, 'sawtooth', 0.025))
    noise(0, 0.25, 0.03)
  },
  clear: () => {
    tone(220, 0, 0.18, 'sawtooth', 0.04, 55)
    noise(0, 0.15, 0.06)
  },
  boot: () => [0, 4, 7, 12, 16].forEach((s, i) => tone(220 * 2 ** (s / 12), i * 0.09, 0.25, 'square', 0.03)),
  start: () => {
    tone(523, 0, 0.1, 'square', 0.04)
    tone(1047, 0.1, 0.3, 'square', 0.04)
  },
  ready: () => tone(660, 0, 0.12, 'square', 0.03),
  go: () => tone(1320, 0, 0.3, 'square', 0.04)
}
