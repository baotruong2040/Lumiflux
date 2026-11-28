import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'

function parseHexToken(css: string, name: string): string {
  const match = css.match(new RegExp(`${name}:\\s*(#[0-9a-fA-F]{6})`))
  assert.ok(match, `Expected CSS token ${name} in tokens.css`)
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

test('Dark theme tokens satisfy WCAG AA contrast >= 4.5:1 across all 16 UI pairs (TC-UI-04)', () => {
  const tokensPath = path.resolve(process.cwd(), 'src', 'theme', 'tokens.css')
  const css = fs.readFileSync(tokensPath, 'utf8')

  const bgPrimary = parseHexToken(css, '--bg-primary')
  const bgSecondary = parseHexToken(css, '--bg-secondary')
  const bgSecondaryAlt = parseHexToken(css, '--bg-secondary-alt')
  const bgTertiary = parseHexToken(css, '--bg-tertiary')
  const inputBg = parseHexToken(css, '--input-bg')

  const pairs: Array<[string, string, string]> = [
    ['text-primary on bg-primary', parseHexToken(css, '--text-primary'), bgPrimary],
    ['text-secondary on bg-primary', parseHexToken(css, '--text-secondary'), bgPrimary],
    ['text-muted on bg-primary', parseHexToken(css, '--text-muted'), bgPrimary],
    ['text-link on bg-primary', parseHexToken(css, '--text-link'), bgPrimary],
    ['text-primary on bg-secondary', parseHexToken(css, '--text-primary'), bgSecondary],
    ['text-secondary on bg-secondary', parseHexToken(css, '--text-secondary'), bgSecondary],
    ['text-muted on bg-secondary', parseHexToken(css, '--text-muted'), bgSecondary],
    ['text-primary on bg-secondary-alt', parseHexToken(css, '--text-primary'), bgSecondaryAlt],
    ['text-muted on bg-secondary-alt', parseHexToken(css, '--text-muted'), bgSecondaryAlt],
    ['text-primary on bg-tertiary', parseHexToken(css, '--text-primary'), bgTertiary],
    ['text-primary on input-bg', parseHexToken(css, '--text-primary'), inputBg],
    ['danger-text on bg-primary', parseHexToken(css, '--status-danger-text'), bgPrimary],
    ['warning on bg-secondary', parseHexToken(css, '--status-warning'), bgSecondary],
    ['brand-text on brand-primary', parseHexToken(css, '--brand-text'), parseHexToken(css, '--brand-primary')],
    ['brand-text on status-success-btn', parseHexToken(css, '--brand-text'), parseHexToken(css, '--status-success-btn')],
    ['brand-text on status-danger', parseHexToken(css, '--brand-text'), parseHexToken(css, '--status-danger')],
  ]

  for (const [label, fg, bg] of pairs) {
    const ratio = contrastRatio(fg, bg)
    assert.ok(
      ratio >= 4.5,
      `WCAG AA contrast violation for ${label}: ${ratio.toFixed(2)}:1 (${fg} on ${bg}) < 4.5:1`,
    )
  }
})
