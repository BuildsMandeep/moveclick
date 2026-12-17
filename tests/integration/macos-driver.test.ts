// REAL desktop integration tests for the macOS driver. They move the mouse, open TextEdit,
// type into a new document and close it without saving.
//
// Run with: npm run test:desktop
// Needs (for the terminal/editor running the tests): Accessibility + Screen Recording, and the
// first run asks for Automation permission to control TextEdit (used only to read back text).

import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { CELL_THRESHOLD, changedCells, Observer, regionMask } from '../../src/main/agent/observer'
import { createDesktopDriver, type DesktopDriver, type DriverPermissions } from '../../src/main/automation'

const enabled = process.env.RUN_DESKTOP_TESTS === '1' && process.platform === 'darwin'
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const osa = (script: string) => execFileSync('/usr/bin/osascript', ['-e', script], { encoding: 'utf8' }).trim()

describe.runIf(enabled)('macOS driver on the real desktop', () => {
  let driver: DesktopDriver
  let perms: DriverPermissions

  beforeAll(async () => {
    driver = createDesktopDriver({ binDir: join(__dirname, '..', '..', 'resources', 'bin') })
    perms = await driver.permissions()
    console.log('[desktop-test] permissions:', perms)
  })

  afterAll(async () => {
    await driver?.dispose()
  })

  it('lists displays with a primary display', async () => {
    const displays = await driver.displays()
    expect(displays.length).toBeGreaterThan(0)
    const primary = displays.find((d) => d.primary)
    expect(primary).toBeDefined()
    expect(primary!.x).toBe(0)
    expect(primary!.y).toBe(0)
    expect(primary!.width).toBeGreaterThan(0)
  })

  it('captures a resized JPEG screenshot of the primary display', async (ctx) => {
    if (!perms.screenRecording) ctx.skip('Screen Recording permission not granted')
    const shot = await driver.screenshot({ maxWidth: 1280, maxHeight: 800 })
    expect(shot.mimeType).toBe('image/jpeg')
    expect(shot.width).toBeLessThanOrEqual(1280)
    expect(shot.height).toBeLessThanOrEqual(800)
    // Aspect ratio of the image matches the display.
    expect(Math.abs(shot.width / shot.height - shot.display.width / shot.display.height)).toBeLessThan(0.01)
    const bytes = Buffer.from(shot.data, 'base64')
    expect(bytes[0]).toBe(0xff) // JPEG SOI marker
    expect(bytes[1]).toBe(0xd8)
    expect(shot.fingerprint).toHaveLength(96 * 60)
  })

  it('moves the mouse to an exact point and restores it', async (ctx) => {
    if (!perms.accessibility) ctx.skip('Accessibility permission not granted')
    const original = await driver.cursorPosition()
    const [primary] = (await driver.displays()).filter((d) => d.primary)
    const target = { x: Math.round(primary!.width / 3), y: Math.round(primary!.height / 3) }
    try {
      await driver.moveMouse(target)
      await sleep(100)
      const now = await driver.cursorPosition()
      expect(Math.abs(now.x - target.x)).toBeLessThanOrEqual(1)
      expect(Math.abs(now.y - target.y)).toBeLessThanOrEqual(1)
    } finally {
      await driver.moveMouse(original)
    }
  })

  it('launches TextEdit, types text, uses a key combo, and reads it back', async (ctx) => {
    if (!perms.accessibility) ctx.skip('Accessibility permission not granted')
    await withTextEditDoc(async () => {
      const front = await driver.frontmostApplication()
      expect(front?.name).toBe('TextEdit')

      await driver.typeText('Hello from the agent ✓\nsecond line')
      await sleep(300)
      expect(docText()).toBe('Hello from the agent ✓\nsecond line')

      // Select all + replace proves modifier combos reach the app.
      await driver.pressKeys(['cmd', 'a'])
      await driver.typeText('replaced')
      await sleep(300)
      expect(docText()).toBe('replaced')
    })
  })

  /**
   * Opens an empty .txt file from a private temp folder in TextEdit, runs fn, closes THAT document
   * (by name) unsaved, deletes the temp folder and restores the previous app.
   * A file-backed document matters: an "Untitled" document gets autosaved as a draft into the
   * user's iCloud TextEdit folder, and closing it "saving no" leaves that draft behind.
   * These tests need the desktop to themselves: do not use mouse/keyboard while they run.
   */
  let currentDoc = ''
  let docCounter = 0
  async function withTextEditDoc(fn: (win: { x1: number; y1: number; x2: number; y2: number }) => Promise<void>) {
    const previous = await driver.frontmostApplication()
    const dir = mkdtempSync(join(tmpdir(), 'moveclick-desktop-test-'))
    currentDoc = `agent-test-${process.pid}-${++docCounter}.txt`
    const file = join(dir, currentDoc)
    writeFileSync(file, '')
    try {
      await driver.launchApplication('TextEdit')
      osa(`tell application "TextEdit" to open POSIX file "${file}"`)
      await driver.activateApplication('TextEdit')
      await sleep(800)
      // TextEdit window bounds are {left, top, right, bottom} in global points.
      const [x1, y1, x2, y2] = osa(`tell application "TextEdit" to get bounds of window "${currentDoc}"`).split(', ').map(Number)
      await fn({ x1: x1!, y1: y1!, x2: x2!, y2: y2! })
    } finally {
      try {
        osa(`tell application "TextEdit" to close document "${currentDoc}" saving no`)
      } finally {
        rmSync(dir, { recursive: true, force: true })
        if (previous && previous.name !== 'TextEdit') await driver.activateApplication(previous.name).catch(() => {})
      }
    }
  }
  const docText = () => osa(`tell application "TextEdit" to get text of document "${currentDoc}"`)

  it('click lands where it is aimed (deselects text and moves the caret)', async (ctx) => {
    if (!perms.accessibility) ctx.skip('Accessibility permission not granted')
    await withTextEditDoc(async (w) => {
      await driver.typeText('abc')
      await driver.pressKeys(['cmd', 'a'])
      // Without a real click, typing now would REPLACE the selection ("X").
      // Clicking empty space in the document puts the caret at the end instead ("abcX").
      await driver.click({ x: Math.round((w.x1 + w.x2) / 2), y: Math.round(w.y1 + (w.y2 - w.y1) * 0.7) })
      await sleep(200)
      await driver.typeText('X')
      await sleep(300)
      expect(docText()).toBe('abcX')
    })
  })

  it('scroll changes the visible content and scrolling back restores it', async (ctx) => {
    if (!perms.accessibility || !perms.screenRecording) ctx.skip('needs Accessibility + Screen Recording')
    await withTextEditDoc(async (w) => {
      await driver.typeText(Array.from({ length: 120 }, (_, i) => `line ${i + 1}`).join('\n'))
      await driver.pressKeys(['cmd', 'up']) // caret + view to the top
      await sleep(400)
      const center = { x: Math.round((w.x1 + w.x2) / 2), y: Math.round((w.y1 + w.y2) / 2) }
      const fp = async () => (await driver.screenshot({ maxWidth: 1280, maxHeight: 800 })).fingerprint
      const diff = (a: number[], b: number[]) => a.reduce((s, v, i) => s + Math.abs(v - b[i]!), 0) / a.length

      const top = await fp()
      await driver.scroll(center, 'down', 10)
      await sleep(600)
      const scrolled = await fp()
      await driver.scroll(center, 'up', 10)
      await sleep(600)
      const back = await fp()

      expect(diff(top, scrolled)).toBeGreaterThan(diff(top, back))
      expect(diff(top, back)).toBeLessThan(1.5)
    })
  })

  it('switches applications and reports the live frontmost app (same helper process)', async () => {
    // Regression: a helper without a main run loop kept reporting the old frontmost app.
    const previous = await driver.frontmostApplication()
    try {
      await driver.activateApplication('Finder')
      expect((await driver.frontmostApplication())?.name).toBe('Finder')
    } finally {
      if (previous && previous.name !== 'Finder') {
        await driver.activateApplication(previous.name)
        expect((await driver.frontmostApplication())?.name).toBe(previous.name)
      }
    }
  })

  it('change detection: typing two characters is a change, a blinking caret is not', async (ctx) => {
    if (!perms.accessibility || !perms.screenRecording) ctx.skip('needs Accessibility + Screen Recording')
    await withTextEditDoc(async () => {
      await sleep(300)
      const front = await driver.frontmostApplication()
      expect(front?.windowBounds?.width).toBeGreaterThan(0)
      const first = await driver.screenshot({ maxWidth: 1280, maxHeight: 800 })
      // Only the TextEdit window: the rest of a live desktop may change at any time.
      const mask = regionMask(first.display, front!.windowBounds)
      expect(mask).not.toBeNull()
      const fp = async () => (await driver.screenshot({ maxWidth: 1280, maxHeight: 800 })).fingerprint

      // All "nothing happened" checks run on the untouched document: after an edit, TextEdit
      // updates its title bar ("Edited") a few seconds later, which is a real change.

      // Sample the idle editor for ~1.5 s so the caret blinks at least once.
      const idle: number[] = []
      let prev = first.fingerprint
      for (let i = 0; i < 4; i++) {
        await sleep(400)
        const next = await fp()
        idle.push(changedCells(prev, next, CELL_THRESHOLD, mask))
        prev = next
      }
      const observer = new Observer(driver, { maxWidth: 1280, maxHeight: 800, settleTimeoutMs: 2000 })
      const before = await observer.observe(null)
      expect(before.settled).toBe(true)
      expect(before.changed).toBeNull()
      const still = await observer.observe(before)

      await driver.typeText('hi')
      await sleep(300)
      const typed = changedCells(prev, await fp(), CELL_THRESHOLD, mask)
      const after = await observer.observe(still)
      console.log('[desktop-test] changed cells in window — idle:', idle, 'after typing "hi":', typed)

      expect(Math.max(...idle)).toBe(0)
      expect(still.changed).toBe(false)
      expect(typed).toBeGreaterThan(0)
      expect(after.changed).toBe(true)
      expect(after.front?.name).toBe('TextEdit')
    })
  })

  it('returns a small thumbnail when asked', async (ctx) => {
    if (!perms.screenRecording) ctx.skip('Screen Recording permission not granted')
    const shot = await driver.screenshot({ maxWidth: 1280, maxHeight: 800, thumbnailWidth: 320 })
    const thumb = Buffer.from(shot.thumbnail!, 'base64')
    expect(thumb[0]).toBe(0xff)
    expect(thumb.length).toBeLessThan(Buffer.from(shot.data, 'base64').length / 4)
  })

  it('rejects unsafe or unknown input in the helper itself', async () => {
    await expect(driver.launchApplication('../../bin/sh')).rejects.toThrow('invalid application name')
    if (perms.accessibility) {
      await expect(driver.pressKeys(['cmd', 'notakey'])).rejects.toThrow("unknown key 'notakey'")
    } else {
      await expect(driver.pressKeys(['cmd', 'a'])).rejects.toThrow('Accessibility permission not granted')
    }
  })
})
