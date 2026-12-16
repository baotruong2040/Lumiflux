import assert from 'node:assert/strict'
import test from 'node:test'
import { storage } from '../src/core/platform/storage.ts'
import { exportThemeJson, parseCustomThemeJson } from '../src/theme/applyTheme.ts'
import {
  CUSTOM_THEME_STORAGE_KEY,
  THEME_STORAGE_KEY,
  useThemeStore,
} from '../src/theme/themeStore.ts'

test('parseCustomThemeJson accepts valid WCAG AA hex theme JSON', () => {
  const raw = JSON.stringify({
    name: 'Midnight Brass',
    base: 'dark',
    tokens: {
      '--bg-primary': '#181a20',
      '--bg-secondary': '#12141a',
      '--text-primary': '#f2f0ea',
      '--brand-primary': '#22577a',
      '--focus-color': '#80ed99',
    },
  })

  const res = parseCustomThemeJson(raw)
  assert.equal(res.ok, true)
  if (res.ok) {
    assert.equal(res.theme.name, 'Midnight Brass')
    assert.equal(res.theme.base, 'dark')
    assert.equal(res.theme.tokens['--brand-primary'], '#22577a')
  }
})

test('parseCustomThemeJson blocks CSS injection payloads and non-allowlisted properties', () => {
  const urlInjection = JSON.stringify({
    name: 'Evil',
    tokens: {
      '--bg-primary': 'url(https://evil.example/track.png)',
    },
  })
  const r1 = parseCustomThemeJson(urlInjection)
  assert.equal(r1.ok, false)

  const semicolonInjection = JSON.stringify({
    name: 'Evil 2',
    tokens: {
      '--bg-primary': '#111111; background: red',
    },
  })
  const r2 = parseCustomThemeJson(semicolonInjection)
  assert.equal(r2.ok, false)

  const unknownVar = JSON.stringify({
    name: 'Evil 3',
    tokens: {
      '--font-sans': '#ffffff',
    },
  })
  const r3 = parseCustomThemeJson(unknownVar)
  assert.equal(r3.ok, false)

  const extraTopKey = JSON.stringify({
    name: 'Evil 4',
    tokens: {
      '--bg-primary': '#1e2024',
    },
    __proto__: {},
    injected: true,
  })
  const r4 = parseCustomThemeJson(extraTopKey)
  assert.equal(r4.ok, false)
})

test('parseCustomThemeJson rejects low-contrast combinations failing WCAG AA', () => {
  const lowContrast = JSON.stringify({
    name: 'Hard to read',
    base: 'dark',
    tokens: {
      '--bg-primary': '#1e2024',
      '--text-primary': '#4a4d54',
    },
  })

  const res = parseCustomThemeJson(lowContrast)
  assert.equal(res.ok, false)
  if (!res.ok) {
    assert.ok(res.errors.some((msg) => msg.includes('4.5:1')))
  }
})

test('useThemeStore applies, persists, and resets custom JSON themes', () => {
  storage.clear()

  const validJson = exportThemeJson('Custom Obsidian', 'dark', {
    '--bg-primary': '#191c22',
    '--brand-primary': '#1b5ec9',
    '--focus-color': '#68b5ff',
  })

  const result = useThemeStore.getState().applyCustomTheme(validJson)
  assert.equal(result.ok, true)
  assert.equal(useThemeStore.getState().theme, 'custom')
  assert.equal(useThemeStore.getState().customTheme?.name, 'Custom Obsidian')
  assert.equal(storage.getItem(THEME_STORAGE_KEY), 'custom')
  assert.ok(storage.getItem(CUSTOM_THEME_STORAGE_KEY)?.includes('Custom Obsidian'))

  useThemeStore.getState().resetCustomTheme()
  assert.equal(useThemeStore.getState().theme, 'lumiflux-dark')
  assert.equal(useThemeStore.getState().customTheme, null)
  assert.equal(storage.getItem(THEME_STORAGE_KEY), 'lumiflux-dark')
  assert.equal(storage.getItem(CUSTOM_THEME_STORAGE_KEY), null)

  storage.clear()
})
