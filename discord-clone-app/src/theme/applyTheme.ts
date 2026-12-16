import { z } from 'zod'

export const PRESET_THEMES = [
  'lumiflux-dark',
  'lumiflux-light',
  'steam-blue',
  'neon-arcade',
] as const

export type PresetThemeId = (typeof PRESET_THEMES)[number]
export type ThemeBaseMode = 'dark' | 'light'

export interface PresetThemeMeta {
  id: PresetThemeId
  label: string
  description: string
  base: ThemeBaseMode
  swatches: [string, string, string]
}

export const PRESET_THEME_METADATA: readonly PresetThemeMeta[] = [
  {
    id: 'lumiflux-dark',
    label: 'Obsidian mặc định',
    description: 'Nền than tối ấm kết hợp điểm nhấn đồng hổ phách dịu mắt.',
    base: 'dark',
    swatches: ['#1e2024', '#17191d', '#bd4f12'],
  },
  {
    id: 'lumiflux-light',
    label: 'Alabaster sáng',
    description: 'Nền giấy ngà ấm rõ chữ ban ngày và đường viền sắc nét.',
    base: 'light',
    swatches: ['#faf8f4', '#f0ede6', '#b3490e'],
  },
  {
    id: 'steam-blue',
    label: 'Steam Blue',
    description: 'Tông xanh đá phiến đậm gợi cảm hứng không gian máy tính cổ điển.',
    base: 'dark',
    swatches: ['#141b24', '#10161e', '#1b5ec9'],
  },
  {
    id: 'neon-arcade',
    label: 'Neon Arcade',
    description: 'Nền chàm sâu tương phản cao cùng sắc hồng ngọc và lục lam rõ nét.',
    base: 'dark',
    swatches: ['#14141d', '#0f0f17', '#a92379'],
  },
] as const

export const ALLOWED_THEME_TOKENS = [
  '--bg-primary',
  '--bg-secondary',
  '--bg-secondary-alt',
  '--bg-tertiary',
  '--bg-floating',
  '--input-bg',
  '--input-border',
  '--input-border-focus',
  '--text-primary',
  '--text-secondary',
  '--text-muted',
  '--text-link',
  '--brand-primary',
  '--brand-hover',
  '--brand-active',
  '--brand-text',
  '--accent-beam',
  '--focus-color',
  '--status-success',
  '--status-success-btn',
  '--status-success-btn-hover',
  '--status-warning',
  '--status-warning-banner-bg',
  '--status-warning-banner-text',
  '--status-danger',
  '--status-danger-hover',
  '--status-danger-text',
  '--status-danger-bg',
  '--status-danger-border',
  '--role-owner-bg',
  '--role-owner-text',
  '--role-admin-bg',
  '--role-admin-text',
  '--role-member-bg',
  '--role-member-text',
] as const

export type AllowedThemeToken = (typeof ALLOWED_THEME_TOKENS)[number]

const ALLOWED_TOKEN_SET = new Set<string>(ALLOWED_THEME_TOKENS)

export const HEX_COLOR_REGEX = /^#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/

export const BASE_THEME_DEFAULTS: Record<ThemeBaseMode, Record<AllowedThemeToken, string>> = {
  dark: {
    '--bg-primary': '#1e2024',
    '--bg-secondary': '#17191d',
    '--bg-secondary-alt': '#131519',
    '--bg-tertiary': '#0f1114',
    '--bg-floating': '#121418',
    '--input-bg': '#131519',
    '--input-border': '#6d7078',
    '--input-border-focus': '#f0a957',
    '--text-primary': '#f4f1ea',
    '--text-secondary': '#cbc7be',
    '--text-muted': '#9f9b92',
    '--text-link': '#f0a957',
    '--brand-primary': '#bd4f12',
    '--brand-hover': '#a3430e',
    '--brand-active': '#8c390b',
    '--brand-text': '#ffffff',
    '--accent-beam': '#f0a957',
    '--focus-color': '#f0a957',
    '--status-success': '#2fb36d',
    '--status-success-btn': '#167542',
    '--status-success-btn-hover': '#115e35',
    '--status-warning': '#f2bd4e',
    '--status-warning-banner-bg': '#9a440c',
    '--status-warning-banner-text': '#fff8eb',
    '--status-danger': '#c53035',
    '--status-danger-hover': '#a12529',
    '--status-danger-text': '#ff9498',
    '--status-danger-bg': '#311d20',
    '--status-danger-border': '#c53035',
    '--role-owner-bg': '#2c2518',
    '--role-owner-text': '#f2bd4e',
    '--role-admin-bg': '#2d2016',
    '--role-admin-text': '#f0a957',
    '--role-member-bg': '#25282e',
    '--role-member-text': '#cbc7be',
  },
  light: {
    '--bg-primary': '#faf8f4',
    '--bg-secondary': '#f0ede6',
    '--bg-secondary-alt': '#e7e3da',
    '--bg-tertiary': '#ded9ce',
    '--bg-floating': '#ffffff',
    '--input-bg': '#ffffff',
    '--input-border': '#76736b',
    '--input-border-focus': '#b3490e',
    '--text-primary': '#191b1f',
    '--text-secondary': '#43464d',
    '--text-muted': '#5c5f66',
    '--text-link': '#9e3f0b',
    '--brand-primary': '#b3490e',
    '--brand-hover': '#963c0a',
    '--brand-active': '#7d3108',
    '--brand-text': '#ffffff',
    '--accent-beam': '#b3490e',
    '--focus-color': '#b3490e',
    '--status-success': '#157347',
    '--status-success-btn': '#146c43',
    '--status-success-btn-hover': '#0f5635',
    '--status-warning': '#8a5300',
    '--status-warning-banner-bg': '#8f3d0a',
    '--status-warning-banner-text': '#fff8eb',
    '--status-danger': '#b82429',
    '--status-danger-hover': '#941c20',
    '--status-danger-text': '#9e1b20',
    '--status-danger-bg': '#fae8e8',
    '--status-danger-border': '#b82429',
    '--role-owner-bg': '#f5ead4',
    '--role-owner-text': '#7a4800',
    '--role-admin-bg': '#f7e6dc',
    '--role-admin-text': '#963c0a',
    '--role-member-bg': '#e4e0d8',
    '--role-member-text': '#43464d',
  },
}

const hexColorSchema = z
  .string()
  .trim()
  .regex(HEX_COLOR_REGEX, 'Giá trị màu phải là mã Hex (#RRGGBB hoặc #RRGGBBAA).')

const tokenRecordSchema = z
  .record(z.string(), hexColorSchema)
  .refine((obj) => Object.keys(obj).length > 0, {
    message: 'Cần cung cấp ít nhất một biến màu trong tokens.',
  })
  .superRefine((obj, ctx) => {
    for (const key of Object.keys(obj)) {
      if (!ALLOWED_TOKEN_SET.has(key)) {
        ctx.addIssue({
          code: 'custom',
          message: `Biến CSS "${key}" không nằm trong danh sách cho phép.`,
          path: [key],
        })
      }
    }
  })

export const CustomThemePayloadSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(1, 'Tên gói giao diện không được để trống.')
      .max(48, 'Tên gói giao diện tối đa 48 ký tự.'),
    base: z.enum(['dark', 'light']).optional().default('dark'),
    tokens: tokenRecordSchema,
  })
  .strict()

export interface CustomThemePayload {
  name: string
  base: ThemeBaseMode
  tokens: Partial<Record<AllowedThemeToken, string>>
}

function parseHexChannels(hex: string): [number, number, number, number] {
  const clean = hex.slice(1)
  const r = Number.parseInt(clean.slice(0, 2), 16)
  const g = Number.parseInt(clean.slice(2, 4), 16)
  const b = Number.parseInt(clean.slice(4, 6), 16)
  const a = clean.length === 8 ? Number.parseInt(clean.slice(6, 8), 16) / 255 : 1
  return [r, g, b, a]
}

function blendOver(
  fg: [number, number, number, number],
  bg: [number, number, number],
): [number, number, number] {
  const alpha = fg[3]
  if (alpha >= 1) {
    return [fg[0], fg[1], fg[2]]
  }
  return [
    fg[0] * alpha + bg[0] * (1 - alpha),
    fg[1] * alpha + bg[1] * (1 - alpha),
    fg[2] * alpha + bg[2] * (1 - alpha),
  ]
}

function linearizeChannel(channel: number): number {
  const s = channel / 255
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
}

export function relativeLuminance(hex: string, backdropHex = '#000000'): number {
  const bgRaw = parseHexChannels(backdropHex)
  const fgRaw = parseHexChannels(hex)
  const [r, g, b] = blendOver(fgRaw, [bgRaw[0], bgRaw[1], bgRaw[2]])
  return (
    0.2126 * linearizeChannel(r) +
    0.7152 * linearizeChannel(g) +
    0.0722 * linearizeChannel(b)
  )
}

export function contrastRatio(fgHex: string, bgHex: string, backdropHex = '#1e2024'): number {
  const bgRaw = parseHexChannels(bgHex)
  const backdropRaw = parseHexChannels(backdropHex)
  const resolvedBg = blendOver(bgRaw, [backdropRaw[0], backdropRaw[1], backdropRaw[2]])
  const fgRaw = parseHexChannels(fgHex)
  const resolvedFg = blendOver(fgRaw, resolvedBg)

  const lFg =
    0.2126 * linearizeChannel(resolvedFg[0]) +
    0.7152 * linearizeChannel(resolvedFg[1]) +
    0.0722 * linearizeChannel(resolvedFg[2])
  const lBg =
    0.2126 * linearizeChannel(resolvedBg[0]) +
    0.7152 * linearizeChannel(resolvedBg[1]) +
    0.0722 * linearizeChannel(resolvedBg[2])

  const lighter = Math.max(lFg, lBg)
  const darker = Math.min(lFg, lBg)
  return (lighter + 0.05) / (darker + 0.05)
}

export function resolveMergedTokens(
  theme: Pick<CustomThemePayload, 'base' | 'tokens'>,
): Record<AllowedThemeToken, string> {
  const baseDefaults = BASE_THEME_DEFAULTS[theme.base]
  return {
    ...baseDefaults,
    ...theme.tokens,
  }
}

export function validateThemeContrast(
  tokens: Record<AllowedThemeToken, string>,
  base: ThemeBaseMode = 'dark',
): string[] {
  const errors: string[] = []
  const canvasHex = base === 'light' ? '#ffffff' : '#000000'

  const textChecks: Array<[string, AllowedThemeToken, AllowedThemeToken]> = [
    ['Chữ chính trên nền chính', '--text-primary', '--bg-primary'],
    ['Chữ phụ trên nền chính', '--text-secondary', '--bg-primary'],
    ['Chữ mờ trên nền chính', '--text-muted', '--bg-primary'],
    ['Liên kết trên nền chính', '--text-link', '--bg-primary'],
    ['Chữ chính trên thanh bên', '--text-primary', '--bg-secondary'],
    ['Chữ phụ trên thanh bên', '--text-secondary', '--bg-secondary'],
    ['Chữ mờ trên thanh bên', '--text-muted', '--bg-secondary'],
    ['Chữ chính trên khung nhập', '--text-primary', '--input-bg'],
    ['Chữ nút chính trên nền brand', '--brand-text', '--brand-primary'],
    ['Chữ báo lỗi trên nền cảnh báo', '--status-danger-text', '--status-danger-bg'],
  ]

  for (const [label, fgToken, bgToken] of textChecks) {
    const fg = tokens[fgToken]
    const bg = tokens[bgToken]
    const ratio = contrastRatio(fg, bg, canvasHex)
    if (ratio < 4.5) {
      errors.push(
        `${label} (${fgToken} ${fg} trên ${bgToken} ${bg}) chỉ đạt ${ratio.toFixed(2)}:1, cần >= 4.5:1.`,
      )
    }
  }

  const nonTextChecks: Array<[string, AllowedThemeToken, AllowedThemeToken]> = [
    ['Viền focus trên nền chính', '--focus-color', '--bg-primary'],
    ['Viền focus trên thanh bên', '--focus-color', '--bg-secondary'],
    ['Viền ô nhập trên nền ô nhập', '--input-border', '--input-bg'],
  ]

  for (const [label, fgToken, bgToken] of nonTextChecks) {
    const fg = tokens[fgToken]
    const bg = tokens[bgToken]
    const ratio = contrastRatio(fg, bg, canvasHex)
    if (ratio < 3.0) {
      errors.push(
        `${label} (${fgToken} ${fg} trên ${bgToken} ${bg}) chỉ đạt ${ratio.toFixed(2)}:1, cần >= 3.0:1.`,
      )
    }
  }

  return errors
}

export type ParseCustomThemeResult =
  | { ok: true; theme: CustomThemePayload }
  | { ok: false; errors: string[] }

export function parseCustomThemeJson(rawJson: string): ParseCustomThemeResult {
  const trimmed = rawJson.trim()
  if (!trimmed) {
    return { ok: false, errors: ['Vui lòng nhập nội dung JSON cấu hình giao diện.'] }
  }

  let parsedRaw: unknown
  try {
    parsedRaw = JSON.parse(trimmed)
  } catch {
    return { ok: false, errors: ['JSON không hợp lệ. Vui lòng kiểm tra dấu ngoặc và dấu phẩy.'] }
  }

  const validated = CustomThemePayloadSchema.safeParse(parsedRaw)
  if (!validated.success) {
    return {
      ok: false,
      errors: validated.error.issues.map((issue) => issue.message),
    }
  }

  const normalizedTokens: Partial<Record<AllowedThemeToken, string>> = {}
  for (const [key, value] of Object.entries(validated.data.tokens)) {
    if (ALLOWED_TOKEN_SET.has(key) && typeof value === 'string') {
      normalizedTokens[key as AllowedThemeToken] = value.toLowerCase()
    }
  }

  const theme: CustomThemePayload = {
    name: validated.data.name,
    base: validated.data.base,
    tokens: normalizedTokens,
  }

  const merged = resolveMergedTokens(theme)
  const contrastErrors = validateThemeContrast(merged, theme.base)
  if (contrastErrors.length > 0) {
    return { ok: false, errors: contrastErrors }
  }

  return { ok: true, theme }
}

export function clearCustomThemeTokens(): void {
  if (typeof document === 'undefined') return
  const style = document.documentElement.style
  for (const token of ALLOWED_THEME_TOKENS) {
    style.removeProperty(token)
  }
}

export function applyCustomThemeTokens(
  tokens: Partial<Record<AllowedThemeToken, string>> | null,
): void {
  if (typeof document === 'undefined') return
  const style = document.documentElement.style
  clearCustomThemeTokens()
  if (!tokens) return

  for (const token of ALLOWED_THEME_TOKENS) {
    const value = tokens[token]
    if (typeof value === 'string' && HEX_COLOR_REGEX.test(value)) {
      style.setProperty(token, value)
    }
  }
}

export function exportThemeJson(
  name: string,
  base: ThemeBaseMode,
  tokens?: Partial<Record<AllowedThemeToken, string>>,
): string {
  const payload: CustomThemePayload = {
    name,
    base,
    tokens: tokens && Object.keys(tokens).length > 0
      ? tokens
      : {
          '--bg-primary': BASE_THEME_DEFAULTS[base]['--bg-primary'],
          '--bg-secondary': BASE_THEME_DEFAULTS[base]['--bg-secondary'],
          '--text-primary': BASE_THEME_DEFAULTS[base]['--text-primary'],
          '--text-secondary': BASE_THEME_DEFAULTS[base]['--text-secondary'],
          '--text-muted': BASE_THEME_DEFAULTS[base]['--text-muted'],
          '--text-link': BASE_THEME_DEFAULTS[base]['--text-link'],
          '--brand-primary': BASE_THEME_DEFAULTS[base]['--brand-primary'],
          '--brand-hover': BASE_THEME_DEFAULTS[base]['--brand-hover'],
          '--accent-beam': BASE_THEME_DEFAULTS[base]['--accent-beam'],
          '--focus-color': BASE_THEME_DEFAULTS[base]['--focus-color'],
        },
  }
  return JSON.stringify(payload, null, 2)
}
