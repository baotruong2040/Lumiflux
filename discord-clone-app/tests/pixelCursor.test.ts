import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { storage } from '../src/core/platform/storage.ts'
import {
  CursorManifestSchema,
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
