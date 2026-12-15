import { useRef, useState } from 'react'

/**
 * Work in progress, keyed: readable synchronously (to skip a duplicate request before React
 * re-renders) and as state (to render progress).
 */
export function useInflight<K, V = true>() {
  const live = useRef(new Map<K, V>())
  const [current, setCurrent] = useState<ReadonlyMap<K, V>>(() => new Map())

  /** Start (with a value) or finish (with null) the work under `key`. */
  const set = (key: K, value: V | null) => {
    if (value === null) live.current.delete(key)
    else live.current.set(key, value)
    setCurrent(new Map(live.current))
  }

  return { has: (key: K) => live.current.has(key), set, current }
}
