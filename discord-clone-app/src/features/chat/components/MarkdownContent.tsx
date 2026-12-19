import { useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { CheckIcon, CopyIcon } from '../../workspace/components/Icons'
import { parseMarkdown } from '../markdownParser'
import type { CodeToken, MarkdownInline } from '../markdownParser'
import './MarkdownContent.css'

export interface MarkdownContentProps {
  content: string
  suffix?: ReactNode
}

function renderInlines(nodes: MarkdownInline[], keyPrefix: string): ReactNode[] {
  return nodes.map((node, index) => {
    const key = `${keyPrefix}-${index}`
    switch (node.type) {
      case 'text':
        return <span key={key}>{node.text}</span>
      case 'code':
        return (
          <code key={key} className="md-inline-code">
            {node.text}
          </code>
        )
      case 'bold':
        return <strong key={key}>{renderInlines(node.children, key)}</strong>
      case 'italic':
        return <em key={key}>{renderInlines(node.children, key)}</em>
      case 'strike':
        return <del key={key}>{renderInlines(node.children, key)}</del>
      case 'link':
        return (
          <a
            key={key}
            href={node.href}
            target="_blank"
            rel="noopener noreferrer"
            className="md-link"
          >
            {node.label}
          </a>
        )
    }
  })
}

function CodeBlockView({
  language,
  code,
  tokens,
}: {
  language: string
  code: string
  tokens: CodeToken[]
}) {
  const [copied, setCopied] = useState(false)
  const timerRef = useRef<number | null>(null)

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current)
      }
    }
  }, [])

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(code)
      setCopied(true)
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current)
      }
      timerRef.current = window.setTimeout(() => {
        setCopied(false)
        timerRef.current = null
      }, 1800)
    } catch {
      setCopied(false)
    }
  }

  return (
    <div className="md-code-block">
      <div className="md-code-header">
        <span className="md-code-lang">{language}</span>
        <button
          type="button"
          className="md-code-copy"
          onClick={() => void handleCopy()}
          aria-label={copied ? 'Đã sao chép đoạn mã' : 'Sao chép đoạn mã'}
        >
          {copied ? <CheckIcon width={13} height={13} /> : <CopyIcon width={13} height={13} />}
          <span>{copied ? 'Đã chép' : 'Sao chép'}</span>
        </button>
      </div>
      <pre className="md-code-pre">
        <code>
          {tokens.map((tok, i) =>
            tok.kind === 'plain' ? (
              <span key={i}>{tok.text}</span>
            ) : (
              <span key={i} className={`md-tok-${tok.kind}`}>
                {tok.text}
              </span>
            ),
          )}
        </code>
      </pre>
    </div>
  )
}

export function MarkdownContent({ content, suffix }: MarkdownContentProps) {
  const blocks = useMemo(() => parseMarkdown(content), [content])

  if (blocks.length === 0) {
    return suffix ? <div className="md-content">{suffix}</div> : null
  }

  return (
    <div className="md-content">
      {blocks.map((block, index) => {
        const isLast = index === blocks.length - 1
        if (block.type === 'code-block') {
          return (
            <div key={`b-${index}`}>
              <CodeBlockView language={block.language} code={block.code} tokens={block.tokens} />
              {isLast && suffix ? <div className="md-paragraph">{suffix}</div> : null}
            </div>
          )
        }
        return (
          <p key={`b-${index}`} className="md-paragraph">
            {renderInlines(block.inlines, `p-${index}`)}
            {isLast ? suffix : null}
          </p>
        )
      })}
    </div>
  )
}
