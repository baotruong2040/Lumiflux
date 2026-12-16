export type MarkdownBlock =
  | { type: 'text'; inlines: MarkdownInline[] }
  | { type: 'code-block'; language: string; code: string; tokens: CodeToken[] }

export type MarkdownInline =
  | { type: 'text'; text: string }
  | { type: 'bold'; children: MarkdownInline[] }
  | { type: 'italic'; children: MarkdownInline[] }
  | { type: 'strike'; children: MarkdownInline[] }
  | { type: 'code'; text: string }
  | { type: 'link'; label: string; href: string }

export interface CodeToken {
  kind: 'plain' | 'keyword' | 'string' | 'comment' | 'number'
  text: string
}

const KEYWORD_SET = new Set([
  'const',
  'let',
  'var',
  'function',
  'return',
  'if',
  'else',
  'for',
  'while',
  'switch',
  'case',
  'break',
  'continue',
  'import',
  'export',
  'from',
  'type',
  'interface',
  'struct',
  'func',
  'package',
  'defer',
  'go',
  'select',
  'chan',
  'async',
  'await',
  'try',
  'catch',
  'throw',
  'true',
  'false',
  'null',
  'nil',
  'undefined',
  'SELECT',
  'FROM',
  'WHERE',
  'INSERT',
  'INTO',
  'VALUES',
  'UPDATE',
  'SET',
  'DELETE',
  'JOIN',
  'LEFT',
  'INNER',
  'ON',
  'CREATE',
  'TABLE',
  'ALTER',
  'DROP',
  'INDEX',
  'PRIMARY',
  'KEY',
  'REFERENCES',
  'AND',
  'OR',
  'NOT',
  'NULL',
  'DEFAULT',
])

export function isSafeHttpUrl(raw: string): string | null {
  try {
    const parsed = new URL(raw)
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.href
    }
    return null
  } catch {
    return null
  }
}

export function tokenizeCodeBlock(code: string, _language: string): CodeToken[] {
  const tokens: CodeToken[] = []
  const pattern =
    /(\/\/[^\n]*|--[^\n]*|#[^\n]*|\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|\b\d+(?:\.\d+)?\b|\b[A-Za-z_][A-Za-z0-9_]*\b)/g

  let lastIndex = 0
  for (const match of code.matchAll(pattern)) {
    const idx = match.index ?? 0
    if (idx > lastIndex) {
      tokens.push({ kind: 'plain', text: code.slice(lastIndex, idx) })
    }
    const lexeme = match[0]
    if (
      lexeme.startsWith('//') ||
      lexeme.startsWith('--') ||
      lexeme.startsWith('#') ||
      lexeme.startsWith('/*')
    ) {
      tokens.push({ kind: 'comment', text: lexeme })
    } else if (lexeme.startsWith('"') || lexeme.startsWith("'") || lexeme.startsWith('`')) {
      tokens.push({ kind: 'string', text: lexeme })
    } else if (/^\d/.test(lexeme)) {
      tokens.push({ kind: 'number', text: lexeme })
    } else if (KEYWORD_SET.has(lexeme)) {
      tokens.push({ kind: 'keyword', text: lexeme })
    } else {
      tokens.push({ kind: 'plain', text: lexeme })
    }
    lastIndex = idx + lexeme.length
  }

  if (lastIndex < code.length) {
    tokens.push({ kind: 'plain', text: code.slice(lastIndex) })
  }

  return tokens
}

function appendTextToken(out: MarkdownInline[], text: string): void {
  if (!text) return
  const prev = out[out.length - 1]
  if (prev && prev.type === 'text') {
    prev.text += text
  } else {
    out.push({ type: 'text', text })
  }
}

export function parseInlineMarkdown(input: string, depth = 0): MarkdownInline[] {
  const out: MarkdownInline[] = []
  let i = 0

  while (i < input.length) {
    // 1. Inline code (`...`)
    if (input[i] === '`') {
      const end = input.indexOf('`', i + 1)
      if (end > i + 1) {
        out.push({ type: 'code', text: input.slice(i + 1, end) })
        i = end + 1
        continue
      }
    }

    // 2. Markdown link [label](url)
    if (input[i] === '[') {
      const closeBracket = input.indexOf(']', i + 1)
      if (closeBracket > i + 1 && input[closeBracket + 1] === '(') {
        const closeParen = input.indexOf(')', closeBracket + 2)
        if (closeParen > closeBracket + 2) {
          const label = input.slice(i + 1, closeBracket)
          const rawHref = input.slice(closeBracket + 2, closeParen).trim()
          const safeHref = isSafeHttpUrl(rawHref)
          if (safeHref) {
            out.push({ type: 'link', label, href: safeHref })
          } else {
            appendTextToken(out, `${label} (${rawHref})`)
          }
          i = closeParen + 1
          continue
        }
      }
    }

    // 3. Auto URL https://... or http://...
    if (
      (input.startsWith('https://', i) || input.startsWith('http://', i)) &&
      (i === 0 || /[\s(]/.test(input[i - 1]))
    ) {
      const rest = input.slice(i)
      const urlMatch = rest.match(/^https?:\/\/[^\s<>()]+/)
      if (urlMatch) {
        let candidate = urlMatch[0]
        let trailing = ''
        while (candidate.length > 0 && /[.,!?:;'"\]]$/.test(candidate)) {
          trailing = candidate.slice(-1) + trailing
          candidate = candidate.slice(0, -1)
        }
        const safeHref = isSafeHttpUrl(candidate)
        if (safeHref) {
          out.push({ type: 'link', label: candidate, href: safeHref })
          if (trailing) appendTextToken(out, trailing)
          i += urlMatch[0].length
          continue
        }
      }
    }

    // Limit nesting recursion to keep parser O(n) safe on adversarial inputs
    if (depth < 4) {
      // 4. Bold (**...**)
      if (input.startsWith('**', i)) {
        const end = input.indexOf('**', i + 2)
        if (end > i + 2) {
          const inner = input.slice(i + 2, end)
          out.push({ type: 'bold', children: parseInlineMarkdown(inner, depth + 1) })
          i = end + 2
          continue
        }
      }

      // 5. Strikethrough (~~...~~)
      if (input.startsWith('~~', i)) {
        const end = input.indexOf('~~', i + 2)
        if (end > i + 2) {
          const inner = input.slice(i + 2, end)
          out.push({ type: 'strike', children: parseInlineMarkdown(inner, depth + 1) })
          i = end + 2
          continue
        }
      }

      // 6. Italic (*...* or _..._)
      const marker = input[i]
      if ((marker === '*' || marker === '_') && input[i + 1] !== marker) {
        const end = input.indexOf(marker, i + 1)
        if (end > i + 1 && input[end - 1] !== ' ') {
          const inner = input.slice(i + 1, end)
          if (!inner.includes('\n')) {
            out.push({ type: 'italic', children: parseInlineMarkdown(inner, depth + 1) })
            i = end + 1
            continue
          }
        }
      }
    }

    appendTextToken(out, input[i])
    i += 1
  }

  return out
}

export function parseMarkdown(source: string): MarkdownBlock[] {
  if (!source) return []
  const blocks: MarkdownBlock[] = []
  const fenceRegex = /```([A-Za-z0-9_+-]{0,24})[ \t]*\r?\n([\s\S]*?)```/g

  let lastIndex = 0
  for (const match of source.matchAll(fenceRegex)) {
    const idx = match.index ?? 0
    if (idx > lastIndex) {
      const before = source.slice(lastIndex, idx).replace(/^\n+|\n+$/g, '')
      if (before) {
        blocks.push({ type: 'text', inlines: parseInlineMarkdown(before) })
      }
    }

    const language = (match[1] || 'text').toLowerCase()
    const rawCode = (match[2] ?? '').replace(/\r?\n$/, '')
    blocks.push({
      type: 'code-block',
      language,
      code: rawCode,
      tokens: tokenizeCodeBlock(rawCode, language),
    })
    lastIndex = idx + match[0].length
  }

  if (lastIndex < source.length) {
    const tail = source.slice(lastIndex).replace(/^\n+|\n+$/g, '')
    if (tail) {
      blocks.push({ type: 'text', inlines: parseInlineMarkdown(tail) })
    }
  }

  if (blocks.length === 0 && source.trim().length > 0) {
    blocks.push({ type: 'text', inlines: parseInlineMarkdown(source) })
  }

  return blocks
}
