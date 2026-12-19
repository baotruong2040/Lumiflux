import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { storage } from '../src/core/platform/storage.ts'
import {
  CursorManifestSchema,
  detectCursorState,
  shouldDisablePixelCursor,
} from '../src/cursor/cursorManifest.ts'
import { CURSOR_STORAGE_KEY, normalizeCursorPack, useCursorStore } from '../src/cursor/cursorStore.ts'

test('lumiflux-pixel manifest and sprite PNGs are valid 128x32 horizontal sprite sheets', () => {
  const packDir = path.resolve(process.cwd(), 'public', 'cursors', 'lumiflux-pixel')
  const manifestPath = path.join(packDir, 'manifest.json')
  const raw = JSON.parse(fs.readFileSync(manifestPath, 'utf8'))

  const parsed = CursorManifestSchema.safeParse(raw)
  assert.equal(parsed.success, true)
  if (!parsed.success) return

  assert.equal(parsed.data.id, 'lumiflux-pixel')
  assert.equal(parsed.data.frameSize, 32)

  for (const state of ['idle', 'pointer', 'text', 'busy'] as const) {
    const spec = parsed.data.states[state]
    const spritePath = path.join(packDir, spec.sprite)
    assert.ok(fs.existsSync(spritePath), `Missing cursor sprite ${spec.sprite}`)

    const buf = fs.readFileSync(spritePath)
    // Verify PNG signature + IHDR width/height
    assert.equal(buf.subarray(0, 8).toString('hex'), '89504e470d0a1a0a')
    assert.equal(buf.subarray(12, 16).toString('ascii'), 'IHDR')
    const width = buf.readUInt32BE(16)
    const height = buf.readUInt32BE(20)
    assert.equal(width, spec.frames * parsed.data.frameSize)
    assert.equal(height, parsed.data.frameSize)
  }
})

test('shouldDisablePixelCursor disables on coarse pointer or reduced motion', () => {
  assert.equal(shouldDisablePixelCursor(false, false), false)
  assert.equal(shouldDisablePixelCursor(true, false), true)
  assert.equal(shouldDisablePixelCursor(false, true), true)
  assert.equal(shouldDisablePixelCursor(true, true), true)
})

test('useCursorStore defaults to system cursor and persists explicit selection', () => {
  storage.clear()
  assert.equal(normalizeCursorPack(storage.getItem(CURSOR_STORAGE_KEY)), 'system')

  useCursorStore.getState().setPackId('lumiflux-pixel')
  assert.equal(useCursorStore.getState().packId, 'lumiflux-pixel')
  assert.equal(storage.getItem(CURSOR_STORAGE_KEY), 'lumiflux-pixel')

  useCursorStore.getState().setPackId('system')
  assert.equal(useCursorStore.getState().packId, 'system')
  assert.equal(storage.getItem(CURSOR_STORAGE_KEY), 'system')
  storage.clear()
})

test('detectCursorState resolves Element and Text-node parentElement targets safely', () => {
  const prevElement = (globalThis as unknown as { Element?: unknown }).Element
  const prevNode = (globalThis as unknown as { Node?: unknown }).Node

  class MockElement {
    private readonly selectorMatch: string | null
    constructor(selectorMatch: string | null) {
      this.selectorMatch = selectorMatch
    }
    closest(selector: string): MockElement | null {
      if (!this.selectorMatch) return null
      return selector.split(',').some((s) => s.trim() === this.selectorMatch) ? this : null
    }
  }

  class MockNode {
    readonly parentElement: MockElement | null
    constructor(parentElement: MockElement | null) {
      this.parentElement = parentElement
    }
  }

  ;(globalThis as unknown as { Element: unknown }).Element = MockElement
  ;(globalThis as unknown as { Node: unknown }).Node = MockNode

  try {
    assert.equal(detectCursorState(new MockElement('button')), 'pointer')
    assert.equal(detectCursorState(new MockElement('textarea')), 'text')
    assert.equal(detectCursorState(new MockElement('[aria-busy="true"]')), 'busy')
    assert.equal(detectCursorState(new MockElement(null)), 'idle')
    // Text node inside a button/textarea after browser text selection
    assert.equal(detectCursorState(new MockNode(new MockElement('textarea'))), 'text')
    assert.equal(detectCursorState(new MockNode(new MockElement('button'))), 'pointer')
    assert.equal(detectCursorState(new MockNode(null)), 'idle')
    assert.equal(detectCursorState(null), 'idle')
  } finally {
    if (prevElement === undefined) {
      delete (globalThis as unknown as { Element?: unknown }).Element
    } else {
      ;(globalThis as unknown as { Element: unknown }).Element = prevElement
    }
    if (prevNode === undefined) {
      delete (globalThis as unknown as { Node?: unknown }).Node
    } else {
      ;(globalThis as unknown as { Node: unknown }).Node = prevNode
    }
  }
})
