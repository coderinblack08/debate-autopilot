import { useEffect, useRef, useState } from 'react'
import type { Pos } from './grid'
import { chordOf, type Keybinds } from './keybinds'
import {
  BACK_CHORD,
  CHAPTERS,
  keySignals,
  NEXT_CHORD,
  stateSignals,
  tasksDone,
  type Chapter,
  type KeyTarget,
  type Signal,
  type TourState
} from './walkthrough'

interface Options {
  /** Off, the hook watches nothing and `note` does nothing. */
  enabled: boolean
  keybinds: Keybinds
  /** The app's state right now, rebuilt every render. */
  state: TourState
  /** Put the cursor on a cell, opening its flow. */
  onGoTo: (flowId: string, pos: Pos) => void
  /** Next on the last chapter. */
  onFinish: () => void
}

export interface Walkthrough {
  index: number
  chapter: Chapter
  /** Whether each of the chapter's tasks is done, in order. */
  done: boolean[]
  last: boolean
  next(): void
  back(): void
  /** Count something done without its key, like a grid command run from the palette. */
  note(signal: Signal): void
}

/** Where a key press landed, as the grid would see it. */
function keyTarget(target: EventTarget | null): KeyTarget {
  if (!(target instanceof HTMLTextAreaElement) || !target.matches('[data-grid-editor]')) return 'elsewhere'
  // The grid's one input is empty until a cell is being typed into.
  return target.value ? 'editing' : 'grid'
}

/**
 * Runs the walkthrough: which chapter is open, and which of its tasks the user has done,
 * worked out by watching key presses and the app's state for the signals each task needs.
 */
export function useWalkthrough({ enabled, keybinds, state, onGoTo, onFinish }: Options): Walkthrough {
  const [index, setIndex] = useState(0)
  /** The signals seen in each chapter while it was the open one. */
  const [seen, setSeen] = useState<Signal[][]>(() => CHAPTERS.map(() => []))
  const indexRef = useRef(index)
  indexRef.current = index
  const latest = useRef({ state, onGoTo, onFinish })
  latest.current = { state, onGoTo, onFinish }

  const record = (signals: Signal[]) => {
    if (!enabled || !signals.length) return
    setSeen((all) => {
      const current = all[indexRef.current]
      const added = signals.filter((s) => !current.includes(s))
      return added.length ? all.map((list, i) => (i === indexRef.current ? [...list, ...added] : list)) : all
    })
  }

  const next = () => {
    if (indexRef.current === CHAPTERS.length - 1) latest.current.onFinish()
    else setIndex(indexRef.current + 1)
  }
  const back = () => setIndex(Math.max(0, indexRef.current - 1))

  // Changes in the app's state. Opening a chapter moves the cursor itself, which isn't the
  // user's doing, so the render that follows only catches up.
  const prev = useRef(state)
  const catchUp = useRef(false)
  useEffect(() => {
    const signals = catchUp.current ? [] : stateSignals(prev.current, state)
    prev.current = state
    catchUp.current = false
    record(signals)
  })

  // Set the scene when a chapter opens.
  useEffect(() => {
    if (!enabled) return
    const target = CHAPTERS[index].scene?.(latest.current.state.flows)
    if (!target) return
    catchUp.current = true
    latest.current.onGoTo(target.flowId, target.pos)
  }, [enabled, index])

  // Key presses. Capture phase, so they're read before the grid acts on them.
  useEffect(() => {
    if (!enabled) return
    const onKey = (e: KeyboardEvent) => {
      const chord = chordOf(e)
      // Dialogs own their keys; the chapter doesn't change underneath one.
      if ((chord === NEXT_CHORD || chord === BACK_CHORD) && !document.querySelector('[role="dialog"]')) {
        e.preventDefault()
        e.stopPropagation()
        if (!e.repeat) (chord === NEXT_CHORD ? next : back)()
        return
      }
      record(keySignals(e, keybinds, keyTarget(e.target)))
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [enabled, keybinds])

  const chapter = CHAPTERS[index]
  return {
    index,
    chapter,
    done: tasksDone(chapter, seen[index]),
    last: index === CHAPTERS.length - 1,
    next,
    back,
    note: (signal) => record([signal])
  }
}
