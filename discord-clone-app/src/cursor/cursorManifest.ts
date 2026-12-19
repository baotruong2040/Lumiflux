import { z } from 'zod'

export type CursorPackId = 'system' | 'lumiflux-pixel'
export type CursorVisualState = 'idle' | 'pointer' | 'text' | 'busy'

const safeSpriteFilename = z
  .string()
  .trim()
  .regex(/^[a-zA-Z0-9_-]+\.png$/, 'Tên sprite phải là tệp .png cục bộ hợp lệ.')

export const cursorStateSpecSchema = z.object({
  sprite: safeSpriteFilename,
  frames: z.number().int().min(1).max(32),
  durationMs: z.number().int().min(120).max(5000),
  hotspotX: z.number().int().min(0).max(64),
  hotspotY: z.number().int().min(0).max(64),
})

export const CursorManifestSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]+$/),
  name: z.string().min(1).max(64),
  frameSize: z.number().int().min(16).max(64),
  states: z.object({
    idle: cursorStateSpecSchema,
    pointer: cursorStateSpecSchema,
    text: cursorStateSpecSchema,
    busy: cursorStateSpecSchema,
  }),
})

export type CursorStateSpec = z.infer<typeof cursorStateSpecSchema>
export type CursorManifest = z.infer<typeof CursorManifestSchema>

export function shouldDisablePixelCursor(
  isCoarsePointer: boolean,
  prefersReducedMotion: boolean,
): boolean {
  return isCoarsePointer || prefersReducedMotion
}

const INTERACTIVE_SELECTOR = [
  'a[href]',
  'button',
  'summary',
  'select',
  'label[for]',
  '[role="button"]',
  '[role="tab"]',
  '[role="link"]',
  '[role="menuitem"]',
  '[role="switch"]',
  'input[type="checkbox"]',
  'input[type="radio"]',
  'input[type="file"]',
].join(', ')

const TEXT_SELECTOR = [
  'textarea',
  '[contenteditable="true"]',
  'input:not([type="checkbox"]):not([type="radio"]):not([type="button"]):not([type="submit"]):not([type="reset"]):not([type="file"]):not([type="range"]):not([type="color"])',
].join(', ')

export function detectCursorState(target: EventTarget | null): CursorVisualState {
  if (!target || typeof Element === 'undefined') {
    return 'idle'
  }
  const el =
    target instanceof Element
      ? target
      : typeof Node !== 'undefined' && target instanceof Node
        ? target.parentElement
        : null
  if (!el) {
    return 'idle'
  }

  if (el.closest('[aria-busy="true"], [data-cursor-busy="true"]')) {
    return 'busy'
  }
  if (el.closest(TEXT_SELECTOR)) {
    return 'text'
  }
  if (el.closest(INTERACTIVE_SELECTOR)) {
    return 'pointer'
  }
  return 'idle'
}
