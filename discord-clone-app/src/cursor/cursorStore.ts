import { create } from 'zustand'
import { storage } from '../core/platform/storage'
import type { CursorPackId } from './cursorManifest'

export const CURSOR_STORAGE_KEY = 'lumiflux_cursor_pack'

export function normalizeCursorPack(value: string | null | undefined): CursorPackId {
  if (value === 'lumiflux-pixel') {
    return 'lumiflux-pixel'
  }
  return 'system'
}

export interface CursorState {
  packId: CursorPackId
  setPackId: (packId: CursorPackId) => void
}

export const useCursorStore = create<CursorState>((set) => ({
  packId: normalizeCursorPack(storage.getItem(CURSOR_STORAGE_KEY)),

  setPackId(packId) {
    const normalized = normalizeCursorPack(packId)
    storage.setItem(CURSOR_STORAGE_KEY, normalized)
    set({ packId: normalized })
  },
}))
