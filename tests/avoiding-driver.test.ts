import { describe, expect, it } from 'vitest'
import { AvoidingDriver, boundsAt, clearCorner, contains } from '../src/main/automation/avoiding-driver'
import type { Point } from '../src/main/automation/driver'
import { FakeDriver } from './helpers/fakes'

const AREA = { x: 0, y: 25, width: 1920, height: 1000 } // below a 25 pt menu bar
const SIZE = { width: 360, height: 92 }

describe('overlay placement', () => {
  it('places the overlay in each corner of the work area', () => {
    expect(boundsAt('top-right', AREA, SIZE, 12)).toEqual({ x: 1548, y: 37, width: 360, height: 92 })
    expect(boundsAt('bottom-right', AREA, SIZE, 12)).toEqual({ x: 1548, y: 921, width: 360, height: 92 })
    expect(boundsAt('bottom-left', AREA, SIZE, 12)).toEqual({ x: 12, y: 921, width: 360, height: 92 })
    expect(boundsAt('top-left', AREA, SIZE, 12)).toEqual({ x: 12, y: 37, width: 360, height: 92 })
  })

  it('works on a display that is not at the origin', () => {
    expect(boundsAt('top-left', { x: -1440, y: -900, width: 1440, height: 875 }, SIZE, 12)).toEqual({ x: -1428, y: -888, width: 360, height: 92 })
  })

  it('contains() includes padding and excludes the far edges', () => {
    const b = { x: 100, y: 100, width: 50, height: 50 }
    expect(contains(b, { x: 100, y: 100 })).toBe(true)
    expect(contains(b, { x: 150, y: 120 })).toBe(false)
    expect(contains(b, { x: 155, y: 120 }, 10)).toBe(true)
    expect(contains(b, { x: 85, y: 120 }, 10)).toBe(false)
  })

  it('stays put when the target is elsewhere', () => {
    expect(clearCorner('top-right', [{ x: 900, y: 500 }], AREA, SIZE, 12, 16)).toBe('top-right')
  })

  it('moves to the next free corner when the target is under it', () => {
    const underTopRight: Point = { x: 1700, y: 60 }
    expect(clearCorner('top-right', [underTopRight], AREA, SIZE, 12, 16)).toBe('bottom-right')
    // Near the overlay's edge counts too (padding).
    expect(clearCorner('top-right', [{ x: 1540, y: 60 }], AREA, SIZE, 12, 16)).toBe('bottom-right')
  })

  it('skips corners that are also blocked, e.g. by the other end of a drag', () => {
    expect(clearCorner('top-right', [{ x: 1700, y: 60 }, { x: 1700, y: 950 }], AREA, SIZE, 12, 16)).toBe('bottom-left')
  })

  it('returns null when every corner is blocked', () => {
    const all = [
      { x: 1700, y: 60 },
      { x: 1700, y: 950 },
      { x: 100, y: 950 },
      { x: 100, y: 60 }
    ]
    expect(clearCorner('top-right', all, AREA, SIZE, 12, 16)).toBeNull()
  })
})

describe('AvoidingDriver', () => {
  it('clears every pointer target before acting, and nothing else', async () => {
    const inner = new FakeDriver()
    const cleared: Point[][] = []
    const d = new AvoidingDriver(inner, (pts) => {
      cleared.push(pts)
      inner.calls.push({ method: 'clear', args: [pts] })
    })
    await d.click({ x: 1, y: 2 }, 'right', 1)
    await d.moveMouse({ x: 3, y: 4 })
    await d.drag({ x: 5, y: 6 }, { x: 7, y: 8 })
    await d.scroll({ x: 9, y: 10 }, 'down', 3)
    await d.typeText('hi')
    await d.pressKeys(['cmd', 'a'])
    await d.launchApplication('Safari')
    await d.activateApplication('Safari')
    expect(cleared).toEqual([[{ x: 1, y: 2 }], [{ x: 3, y: 4 }], [{ x: 5, y: 6 }, { x: 7, y: 8 }], [{ x: 9, y: 10 }]])
    // The overlay moves first, then the action happens, with the same arguments.
    expect(inner.calls.map((c) => c.method)).toEqual([
      'clear', 'click', 'clear', 'moveMouse', 'clear', 'drag', 'clear', 'scroll', 'typeText', 'pressKeys', 'launchApplication', 'activateApplication'
    ])
    expect(inner.calls[1]!.args).toEqual([{ x: 1, y: 2 }, 'right', 1])
  })

  it('waits for the overlay to move before clicking', async () => {
    const inner = new FakeDriver()
    let moved = false
    const d = new AvoidingDriver(inner, async () => {
      await new Promise((r) => setTimeout(r, 5))
      moved = true
    })
    inner.click = async () => {
      expect(moved).toBe(true)
    }
    await d.click({ x: 1, y: 1 })
  })

  it('passes through platform, support and reads', async () => {
    const inner = new FakeDriver()
    const d = new AvoidingDriver(inner, () => {})
    expect([d.platform, d.supported]).toEqual(['darwin', true])
    expect(await d.permissions()).toEqual(inner.perms)
    expect(await d.frontmostApplication()).toEqual(inner.front)
  })
})
