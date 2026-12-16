import assert from 'node:assert/strict'
import test from 'node:test'
import { isSafeHttpUrl, parseInlineMarkdown, parseMarkdown } from '../src/features/chat/markdownParser.ts'

test('parseInlineMarkdown handles bold, italic, strike, inline code, and safe http links', () => {
  const nodes = parseInlineMarkdown('Hello **world** and *italic* and ~~old~~ with `const x = 1`')
  assert.ok(nodes.some((n) => n.type === 'bold'))
  assert.ok(nodes.some((n) => n.type === 'italic'))
  assert.ok(nodes.some((n) => n.type === 'strike'))
  assert.ok(nodes.some((n) => n.type === 'code' && n.text === 'const x = 1'))

  const linkNodes = parseInlineMarkdown('Docs: [Lumiflux](https://example.com/docs?a=1)')
  const link = linkNodes.find((n) => n.type === 'link')
  assert.ok(link && link.type === 'link')
  assert.equal(link.label, 'Lumiflux')
  assert.equal(link.href, 'https://example.com/docs?a=1')
})

test('parseInlineMarkdown blocks unsafe XSS and javascript/data URLs', () => {
  assert.equal(isSafeHttpUrl('javascript:alert(1)'), null)
  assert.equal(isSafeHttpUrl('data:text/html,<script>alert(1)</script>'), null)
  assert.equal(isSafeHttpUrl('https://lumiflux.local/ok'), 'https://lumiflux.local/ok')

  const badLink = parseInlineMarkdown('[Click](javascript:alert(1)) <script>bad()</script>')
  assert.equal(
    badLink.some((n) => n.type === 'link'),
    false,
  )
  const textJoined = badLink.map((n) => ('text' in n ? n.text : '')).join('')
  assert.ok(textJoined.includes('<script>bad()</script>'))
})

test('parseMarkdown extracts fenced code blocks with syntax highlight tokens', () => {
  const md = [
    'Before **bold** text',
    '```ts',
    '// comment line',
    'const count = 42',
    'return "ok"',
    '```',
    'After line',
  ].join('\n')

  const blocks = parseMarkdown(md)
  assert.equal(blocks.length, 3)
  assert.equal(blocks[0]?.type, 'text')
  assert.equal(blocks[1]?.type, 'code-block')
  assert.equal(blocks[2]?.type, 'text')

  if (blocks[1]?.type === 'code-block') {
    assert.equal(blocks[1].language, 'ts')
    assert.ok(blocks[1].tokens.some((t) => t.kind === 'comment'))
    assert.ok(blocks[1].tokens.some((t) => t.kind === 'keyword' && t.text === 'const'))
    assert.ok(blocks[1].tokens.some((t) => t.kind === 'number' && t.text === '42'))
    assert.ok(blocks[1].tokens.some((t) => t.kind === 'string' && t.text === '"ok"'))
  }
})
