import { create } from 'zustand'
import { storage } from '../core/platform/storage'
import {
  DEFAULT_THEME,
  PRESET_THEMES,
  applyCustomThemeTokens,
  parseCustomThemeJson,
} from './applyTheme'
import type { CustomThemePayload, PresetThemeId } from './applyTheme'

export { DEFAULT_THEME }

export type ThemeMode = PresetThemeId | 'custom'

export const THEME_STORAGE_KEY = 'lumiflux_theme'
export const CUSTOM_THEME_STORAGE_KEY = 'lumiflux_custom_theme'

function isPresetTheme(value: string): value is PresetThemeId {
  return (PRESET_THEMES as readonly string[]).includes(value)
}

export function loadStoredCustomTheme(): CustomThemePayload | null {
  const raw = storage.getItem(CUSTOM_THEME_STORAGE_KEY)
  if (!raw) return null
  const parsed = parseCustomThemeJson(raw)
  return parsed.ok ? parsed.theme : null
}

export function normalizeTheme(
  value: string | null | undefined,
  customTheme: CustomThemePayload | null = loadStoredCustomTheme(),
): ThemeMode {
  if (value === 'custom' && customTheme) {
    return 'custom'
  }
  if (value && isPresetTheme(value)) {
    return value
  }
  return DEFAULT_THEME
}

export function resolveInitialThemeState(): {
  theme: ThemeMode
  customTheme: CustomThemePayload | null
} {
  const customTheme = loadStoredCustomTheme()
  const saved = storage.getItem(THEME_STORAGE_KEY)
  return {
    theme: normalizeTheme(saved, customTheme),
    customTheme,
  }
}

export function applyThemeToDocument(
  theme: ThemeMode,
  customTheme: CustomThemePayload | null = null,
): void {
  if (typeof document === 'undefined') return
  const root = document.documentElement
  const targetDataTheme =
    theme === 'custom'
      ? customTheme?.base === 'light'
        ? 'lumiflux-light'
        : DEFAULT_THEME
      : theme

  const current = root.getAttribute('data-theme')
  const shouldSwitchAtomically = Boolean(current)

  if (shouldSwitchAtomically) {
    root.classList.add('theme-switching')
  }

  root.setAttribute('data-theme', targetDataTheme)
  if (theme === 'custom' && customTheme) {
    applyCustomThemeTokens(customTheme.tokens)
  } else {
    applyCustomThemeTokens(null)
  }

  if (shouldSwitchAtomically) {
    void root.getBoundingClientRect()
    root.classList.remove('theme-switching')
  }
}

export interface ThemeState {
  theme: ThemeMode
  customTheme: CustomThemePayload | null
  setTheme: (theme: PresetThemeId | 'custom') => void
  toggleTheme: () => void
  applyCustomTheme: (rawJson: string) => { ok: boolean; errors: string[] }
  resetCustomTheme: () => void
}

const initialState = resolveInitialThemeState()

export const useThemeStore = create<ThemeState>((set, get) => ({
  theme: initialState.theme,
  customTheme: initialState.customTheme,

  setTheme(nextTheme) {
    const customTheme = get().customTheme ?? loadStoredCustomTheme()
    const normalized = normalizeTheme(nextTheme, customTheme)
    storage.setItem(THEME_STORAGE_KEY, normalized)
    applyThemeToDocument(normalized, customTheme)
    set({ theme: normalized, customTheme })
  },

  toggleTheme() {
    const current = get().theme
    const currentIsLight =
      current === 'lumiflux-light' ||
      (current === 'custom' && get().customTheme?.base === 'light')
    const next: PresetThemeId = currentIsLight ? DEFAULT_THEME : 'lumiflux-light'
    get().setTheme(next)
  },

  applyCustomTheme(rawJson) {
    const parsed = parseCustomThemeJson(rawJson)
    if (!parsed.ok) {
      return parsed
    }

    storage.setItem(CUSTOM_THEME_STORAGE_KEY, JSON.stringify(parsed.theme))
    storage.setItem(THEME_STORAGE_KEY, 'custom')
    applyThemeToDocument('custom', parsed.theme)
    set({ theme: 'custom', customTheme: parsed.theme })
    return { ok: true, errors: [] }
  },

  resetCustomTheme() {
    storage.removeItem(CUSTOM_THEME_STORAGE_KEY)
    storage.setItem(THEME_STORAGE_KEY, DEFAULT_THEME)
    applyThemeToDocument(DEFAULT_THEME, null)
    set({ theme: DEFAULT_THEME, customTheme: null })
  },
}))
