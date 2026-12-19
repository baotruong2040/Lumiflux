import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { storage } from '../src/core/platform/storage.ts'
import { PRESET_THEMES } from '../src/theme/applyTheme.ts'
import {
  THEME_STORAGE_KEY,
  resolveInitialThemeState,
  useThemeStore,
} from '../src/theme/themeStore.ts'

function extractThemeBlocks(css: string): Record<string, string> {
  const blocks: Record<string, string> = {}
  const headerRegex = /([^{}]+)\{([^}]*)\}/g
  for (const match of css.matchAll(headerRegex)) {
    const selector = match[1]
    const body = match[2]
    for (const preset of PRESET_THEMES) {
      if (selector.includes(`[data-theme='${preset}']`)) {
        blocks[preset] = body
      }
    }
  }
  return blocks
}

function parseHexToken(block: string, name: string): string {
  const match = block.match(new RegExp(`${name}:\\s*(#[0-9a-fA-F]{6})`))
  assert.ok(match, `Expected CSS token ${name} in theme block`)
  return match[1]
}

function linearizeChannel(channel: number): number {
  const s = channel / 255
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
}

function relativeLuminance(hex: string): number {
  const value = Number.parseInt(hex.slice(1), 16)
  const r = linearizeChannel((value >> 16) & 255)
  const g = linearizeChannel((value >> 8) & 255)
  const b = linearizeChannel(value & 255)
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

function contrastRatio(fg: string, bg: string): number {
  const l1 = relativeLuminance(fg)
  const l2 = relativeLuminance(bg)
  const light = Math.max(l1, l2)
  const dark = Math.min(l1, l2)
  return (light + 0.05) / (dark + 0.05)
}

function verifyThemeContrast(themeName: string, block: string) {
  const bgPrimary = parseHexToken(block, '--bg-primary')
  const bgSecondary = parseHexToken(block, '--bg-secondary')
  const bgSecondaryAlt = parseHexToken(block, '--bg-secondary-alt')
  const bgTertiary = parseHexToken(block, '--bg-tertiary')
  const inputBg = parseHexToken(block, '--input-bg')

  const textPairs: Array<[string, string, string]> = [
    ['text-primary on bg-primary', parseHexToken(block, '--text-primary'), bgPrimary],
    ['text-secondary on bg-primary', parseHexToken(block, '--text-secondary'), bgPrimary],
    ['text-muted on bg-primary', parseHexToken(block, '--text-muted'), bgPrimary],
    ['text-link on bg-primary', parseHexToken(block, '--text-link'), bgPrimary],
    ['text-primary on bg-secondary', parseHexToken(block, '--text-primary'), bgSecondary],
    ['text-secondary on bg-secondary', parseHexToken(block, '--text-secondary'), bgSecondary],
    ['text-muted on bg-secondary', parseHexToken(block, '--text-muted'), bgSecondary],
    ['text-primary on bg-secondary-alt', parseHexToken(block, '--text-primary'), bgSecondaryAlt],
    ['text-muted on bg-secondary-alt', parseHexToken(block, '--text-muted'), bgSecondaryAlt],
    ['text-primary on bg-tertiary', parseHexToken(block, '--text-primary'), bgTertiary],
    ['text-primary on input-bg', parseHexToken(block, '--text-primary'), inputBg],
    ['danger-text on bg-primary', parseHexToken(block, '--status-danger-text'), bgPrimary],
    [
      'danger-text on danger-bg',
      parseHexToken(block, '--status-danger-text'),
      parseHexToken(block, '--status-danger-bg'),
    ],
    ['warning on bg-secondary', parseHexToken(block, '--status-warning'), bgSecondary],
    [
      'warning-banner-text on warning-banner-bg',
      parseHexToken(block, '--status-warning-banner-text'),
      parseHexToken(block, '--status-warning-banner-bg'),
    ],
    ['brand-text on brand-primary', parseHexToken(block, '--brand-text'), parseHexToken(block, '--brand-primary')],
    [
      'brand-text on status-success-btn',
      parseHexToken(block, '--brand-text'),
      parseHexToken(block, '--status-success-btn'),
    ],
    ['brand-text on status-danger', parseHexToken(block, '--brand-text'), parseHexToken(block, '--status-danger')],
    [
      'role-owner-text on role-owner-bg',
      parseHexToken(block, '--role-owner-text'),
      parseHexToken(block, '--role-owner-bg'),
    ],
    [
      'role-admin-text on role-admin-bg',
      parseHexToken(block, '--role-admin-text'),
      parseHexToken(block, '--role-admin-bg'),
    ],
    [
      'role-member-text on role-member-bg',
      parseHexToken(block, '--role-member-text'),
      parseHexToken(block, '--role-member-bg'),
    ],
  ]

  for (const [label, fg, bg] of textPairs) {
    const ratio = contrastRatio(fg, bg)
    assert.ok(
      ratio >= 4.5,
      `[${themeName}] WCAG AA contrast violation for ${label}: ${ratio.toFixed(2)}:1 (${fg} on ${bg}) < 4.5:1`,
    )
  }

  const nonTextPairs: Array<[string, string, string]> = [
    ['focus-color on bg-primary', parseHexToken(block, '--focus-color'), bgPrimary],
    ['focus-color on bg-secondary', parseHexToken(block, '--focus-color'), bgSecondary],
    ['focus-color on bg-tertiary', parseHexToken(block, '--focus-color'), bgTertiary],
    ['input-border on input-bg', parseHexToken(block, '--input-border'), inputBg],
    ['input-border on bg-primary', parseHexToken(block, '--input-border'), bgPrimary],
    ['status-success on bg-secondary', parseHexToken(block, '--status-success'), bgSecondary],
  ]

  for (const [label, fg, bg] of nonTextPairs) {
    const ratio = contrastRatio(fg, bg)
    assert.ok(
      ratio >= 3.0,
      `[${themeName}] WCAG 1.4.11 non-text contrast violation for ${label}: ${ratio.toFixed(2)}:1 (${fg} on ${bg}) < 3.0:1`,
    )
  }
}

function collectSourceFiles(dir: string): string[] {
  const entries = fs.readdirSync(dir, { withFileTypes: true })
  const out: string[] = []
  for (const entry of entries) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      out.push(...collectSourceFiles(full))
    } else if (/\.(ts|tsx|css|html)$/.test(entry.name)) {
      out.push(full)
    }
  }
  return out
}

test('All shipped theme presets satisfy WCAG AA text (>= 4.5:1) and non-text (>= 3.0:1) contrast', () => {
  const tokensPath = path.resolve(process.cwd(), 'src', 'theme', 'tokens.css')
  const css = fs.readFileSync(tokensPath, 'utf8')
  const blocks = extractThemeBlocks(css)

  for (const preset of PRESET_THEMES) {
    const block = blocks[preset]
    assert.ok(block, `Missing CSS block for preset "${preset}" in tokens.css`)
    verifyThemeContrast(preset, block)
  }
})

test('themeStore switches presets, toggles dark/light, and persists choice', () => {
  storage.clear()
  assert.equal(resolveInitialThemeState().theme, 'steam-blue')

  useThemeStore.getState().setTheme('lumiflux-dark')
  assert.equal(useThemeStore.getState().theme, 'lumiflux-dark')
  assert.equal(storage.getItem(THEME_STORAGE_KEY), 'lumiflux-dark')

  useThemeStore.getState().toggleTheme()
  assert.equal(useThemeStore.getState().theme, 'lumiflux-light')
  assert.equal(storage.getItem(THEME_STORAGE_KEY), 'lumiflux-light')

  useThemeStore.getState().toggleTheme()
  assert.equal(useThemeStore.getState().theme, 'steam-blue')
  assert.equal(storage.getItem(THEME_STORAGE_KEY), 'steam-blue')

  useThemeStore.getState().setTheme('neon-arcade')
  assert.equal(useThemeStore.getState().theme, 'neon-arcade')
  assert.equal(storage.getItem(THEME_STORAGE_KEY), 'neon-arcade')

  useThemeStore.getState().toggleTheme()
  assert.equal(useThemeStore.getState().theme, 'lumiflux-light')
  storage.clear()
})

test('Frontend source files contain zero em dash characters (antislop R-02)', () => {
  const srcRoot = path.resolve(process.cwd(), 'src')
  const files = collectSourceFiles(srcRoot)
  assert.ok(files.length > 0)

  for (const file of files) {
    const content = fs.readFileSync(file, 'utf8')
    assert.equal(
      content.includes('—'),
      false,
      `Found forbidden em dash (—) in ${path.relative(process.cwd(), file)}`,
    )
  }
})

test('All CSS var(--...) references in src/ are defined', () => {
  const srcRoot = path.resolve(process.cwd(), 'src')
  const files = collectSourceFiles(srcRoot)
  const defined = new Set<string>()
  const cssFiles: string[] = []

  for (const file of files) {
    const content = fs.readFileSync(file, 'utf8')
    if (file.endsWith('.css')) {
      cssFiles.push(file)
    }
    for (const match of content.matchAll(/(--[a-zA-Z0-9-]+)\s*:/g)) {
      defined.add(match[1])
    }
    for (const match of content.matchAll(/'(--[a-zA-Z0-9-]+)'/g)) {
      defined.add(match[1])
    }
  }

  const missing: string[] = []
  for (const file of cssFiles) {
    const content = fs.readFileSync(file, 'utf8')
    for (const match of content.matchAll(/var\((--[a-zA-Z0-9-]+)/g)) {
      const token = match[1]
      if (!defined.has(token)) {
        missing.push(`${path.relative(process.cwd(), file)}: ${token}`)
      }
    }
  }

  assert.deepEqual(missing, [], `Undefined CSS custom properties found:\n${missing.join('\n')}`)
})
