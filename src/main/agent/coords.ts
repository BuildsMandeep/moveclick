// Screenshot pixel → global screen point.
// The model sees an image scaled to fit maxWidth×maxHeight; every coordinate it returns is in
// that image. The driver works in global display points (top-left of the primary display = 0,0).

import type { Point, Screenshot } from '../automation/driver'

export function toScreenPoint(p: Point, shot: Pick<Screenshot, 'width' | 'height' | 'display'>): Point {
  const d = shot.display
  const sx = d.width / shot.width
  const sy = d.height / shot.height
  // Aim at the centre of the screenshot pixel, then stay on the captured display.
  const x = Math.min(Math.max(d.x + (p.x + 0.5) * sx, d.x), d.x + d.width - 1)
  const y = Math.min(Math.max(d.y + (p.y + 0.5) * sy, d.y), d.y + d.height - 1)
  return { x: Math.round(x), y: Math.round(y) }
}
