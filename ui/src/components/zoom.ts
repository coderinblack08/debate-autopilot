/*
 * Zoom math for zoomable views (the flow grid). A zoom is a scale factor: 1 is 100%.
 */

export const MIN_ZOOM = 0.5
export const MAX_ZOOM = 2

/** The stops that zoom in / zoom out (⌘= / ⌘−) and the − / + buttons step through. */
export const ZOOM_LEVELS = [0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2]

/** Clamp to the supported range and round to a whole percent, so it always displays cleanly. */
export function clampZoom(z: number): number {
  if (!Number.isFinite(z)) return 1
  return Math.round(Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z)) * 100) / 100
}

/**
 * The next stop above (dir 1) or below (dir -1) the current zoom. A zoom between stops,
 * from the slider or a pinch, goes to the nearest stop in that direction.
 */
export function stepZoom(z: number, dir: 1 | -1): number {
  const eps = 1e-6
  const next = dir > 0 ? ZOOM_LEVELS.find((l) => l > z + eps) : [...ZOOM_LEVELS].reverse().find((l) => l < z - eps)
  return next ?? (dir > 0 ? MAX_ZOOM : MIN_ZOOM)
}

// The slider is logarithmic, so 100% sits in the middle and 50% and 200% are equally far
// from it, the way Excel's zoom slider centers 100%. Positions run from -100 to 100.
const SPAN = Math.log2(MAX_ZOOM / MIN_ZOOM) / 2
const CENTER = Math.log2(MIN_ZOOM) + SPAN

export const zoomToSlider = (z: number) => Math.round(((Math.log2(z) - CENTER) / SPAN) * 100)

/** Slider position to zoom, snapped to 5% steps. */
export function sliderToZoom(pos: number): number {
  const z = 2 ** (CENTER + (pos / 100) * SPAN)
  return clampZoom(Math.round(z * 20) / 20)
}
