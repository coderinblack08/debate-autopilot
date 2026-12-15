import type { Abomination } from './sprites'

/** Paint one frame of an abomination with its top-left at (x, y), each pixel `scale` px. */
export function drawAbomination(
  g: CanvasRenderingContext2D,
  a: Abomination,
  frame: 0 | 1,
  x: number,
  y: number,
  scale: number,
  alpha = 1
) {
  const colors = [
    '',
    `hsla(${a.hue}, 85%, 58%, ${alpha})`,
    `hsla(${a.hue}, 70%, 22%, ${alpha})`,
    `rgba(255, 255, 255, ${alpha})`
  ]
  const px = a.frames[frame]
  for (let r = 0; r < px.length; r++) {
    for (let c = 0; c < px[r].length; c++) {
      const v = px[r][c]
      if (!v) continue
      g.fillStyle = colors[v]
      g.fillRect(Math.round(x + c * scale), Math.round(y + r * scale), Math.ceil(scale), Math.ceil(scale))
    }
  }
}
