import { create } from 'zustand'
import { storage } from '../core/platform/storage'

export type ThemeMode = 'lumiflux-dark' | 'lumiflux-light'

export const THEME_STORAGE_KEY = 'lumiflux_theme'

export function normalizeTheme(value: string | null | undefined): ThemeMode {
  if (value === 'lumiflux-light') {
    return 'lumiflux-light'
  }
  return 'lumiflux-dark'
}

export function resolveInitialTheme(): ThemeMode {
  const saved = storage.getItem(THEME_STORAGE_KEY)
  if (saved) {
    return normalizeTheme(saved)
  }

  return 'lumiflux-dark'
}

export function applyThemeToDocument(theme: ThemeMode): void {
  if (typeof document !== 'undefined') {
    const root = document.documentElement
    const current = root.getAttribute('data-theme')
    if (current && current !== theme) {
      root.classList.add('theme-switching')
      root.setAttribute('data-theme', theme)
      void root.getBoundingClientRect()
      root.classList.remove('theme-switching')
      return
    }
    root.setAttribute('data-theme', theme)
  }
}

export interface ThemeState {
  theme: ThemeMode
  setTheme: (theme: ThemeMode) => void
  toggleTheme: () => void
}

export const useThemeStore = create<ThemeState>((set, get) => ({
  theme: resolveInitialTheme(),

  setTheme(nextTheme) {
    const normalized = normalizeTheme(nextTheme)
    storage.setItem(THEME_STORAGE_KEY, normalized)
    applyThemeToDocument(normalized)
    set({ theme: normalized })
  },

  toggleTheme() {
    const next: ThemeMode = get().theme === 'lumiflux-dark' ? 'lumiflux-light' : 'lumiflux-dark'
    get().setTheme(next)
  },
}))
