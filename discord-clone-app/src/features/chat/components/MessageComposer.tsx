import { useRef, useState } from 'react'
import type { ChangeEvent, CompositionEvent, KeyboardEvent, RefObject } from 'react'
import {
  AlertCircleIcon,
  CloseIcon,
  ReplyIcon,
  SendIcon,
} from '../../workspace/components/Icons'
import type { SendMessageOptions } from '../hooks/useChannelMessages'
import type { ChatMessage } from '../types'

export interface MessageComposerProps {
  channelName: string
  isDm?: boolean
  inputRef?: RefObject<HTMLTextAreaElement | null>
  replyTarget?: ChatMessage | null
  onCancelReply?: () => void
  onSendMessage: (content: string, options?: SendMessageOptions) => Promise<void>
  onTyping?: () => void
}

const MAX_MESSAGE_LENGTH = 2000
const TYPING_THROTTLE_MS = 2500

export function MessageComposer({
  channelName,
  isDm = false,
  inputRef,
  replyTarget,
  onCancelReply,
  onSendMessage,
  onTyping,
}: MessageComposerProps) {
  const [text, setText] = useState('')
  const [validationError, setValidationError] = useState<string | null>(null)
  const isComposingRef = useRef(false)
  const lastTypingSentRef = useRef(0)
  const localTextareaRef = useRef<HTMLTextAreaElement | null>(null)

  const trimmedLength = text.trim().length
  const overLimit = trimmedLength > MAX_MESSAGE_LENGTH

  function setTextareaNode(el: HTMLTextAreaElement | null) {
    localTextareaRef.current = el
    if (inputRef) {
      inputRef.current = el
    }
  }

  function resizeTextarea(el: HTMLTextAreaElement) {
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 180)}px`
  }

  function handleChange(e: ChangeEvent<HTMLTextAreaElement>) {
    const nextValue = e.target.value
    setText(nextValue)
    if (validationError) {
      setValidationError(null)
    }
    resizeTextarea(e.currentTarget)

    if (onTyping && nextValue.trim().length > 0) {
      const now = Date.now()
      if (now - lastTypingSentRef.current >= TYPING_THROTTLE_MS) {
        lastTypingSentRef.current = now
        onTyping()
      }
    }
  }

  function handleCompositionStart(_e: CompositionEvent<HTMLTextAreaElement>) {
    isComposingRef.current = true
  }

  function handleCompositionEnd(_e: CompositionEvent<HTMLTextAreaElement>) {
    isComposingRef.current = false
  }

  async function submitMessage() {
    const trimmed = text.trim()
    if (!trimmed) {
      setValidationError('Tin nhắn không được để trống.')
      return
    }
    if ([...trimmed].length > MAX_MESSAGE_LENGTH) {
      setValidationError('Tin nhắn tối đa 2.000 ký tự.')
      return
    }

    const activeReply = replyTarget ?? null
    setValidationError(null)
    lastTypingSentRef.current = 0
    setText('')
    if (activeReply) {
      onCancelReply?.()
    }
    if (localTextareaRef.current) {
      localTextareaRef.current.style.height = 'auto'
    }

    try {
      await onSendMessage(trimmed, activeReply ? { replyTarget: activeReply } : undefined)
    } catch {
      // Failed optimistic state is surfaced inline in MessageList with Retry/Dismiss controls.
    } finally {
      localTextareaRef.current?.focus()
    }
  }

  function handleKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Escape' && replyTarget) {
      e.preventDefault()
      onCancelReply?.()
      return
    }
    if (e.key === 'Enter' && !e.shiftKey) {
      if (isComposingRef.current || e.nativeEvent.isComposing || e.keyCode === 229) {
        return
      }
      e.preventDefault()
      void submitMessage()
    }
  }

  const targetPrefix = isDm ? '@' : '#'

  return (
    <div className="chat-composer-wrap">
      {validationError && (
        <div className="chat-composer-error" role="alert">
          <AlertCircleIcon />
          <span>{validationError}</span>
        </div>
      )}

      {replyTarget && (
        <div className="chat-reply-banner" role="status" aria-live="polite">
          <div className="chat-reply-banner-meta">
            <ReplyIcon width={14} height={14} />
            <span>
              Đang trả lời <strong>@{replyTarget.author.username}</strong>:{' '}
              <span className="chat-reply-banner-preview">{replyTarget.content}</span>
            </span>
          </div>
          <button
            type="button"
            className="chat-reply-banner-close"
            onClick={() => onCancelReply?.()}
            aria-label="Hủy trả lời tin nhắn"
            title="Hủy trả lời (Esc)"
          >
            <CloseIcon width={15} height={15} />
          </button>
        </div>
      )}

      <div className="chat-composer-box">
        <textarea
          ref={setTextareaNode}
          rows={1}
          className="chat-composer-input"
          placeholder={`Nhắn tin ${isDm ? 'tới' : 'vào'} ${targetPrefix}${channelName}`}
          aria-label={`Nhắn tin ${isDm ? 'tới' : 'vào'} ${targetPrefix}${channelName}`}
          value={text}
          onChange={handleChange}
          onCompositionStart={handleCompositionStart}
          onCompositionEnd={handleCompositionEnd}
          onKeyDown={handleKeyDown}
        />

        <div className="chat-composer-right">
          {text.length >= 1600 && (
            <span className={`chat-char-count ${overLimit ? 'chat-char-count-over' : ''}`}>
              {[...text.trim()].length}/{MAX_MESSAGE_LENGTH}
            </span>
          )}
          <button
            type="button"
            className="ws-btn ws-btn-primary ws-btn-icon-text chat-send-btn"
            onClick={() => void submitMessage()}
            disabled={!trimmedLength || overLimit}
            aria-label="Gửi tin nhắn"
          >
            <SendIcon width={15} height={15} />
            <span>Gửi</span>
          </button>
        </div>
      </div>

      <p className="chat-composer-hint">
        Nhấn <kbd>Enter</kbd> để gửi, <kbd>Shift + Enter</kbd> để xuống dòng, hỗ trợ Markdown
        (**đậm**, `code`, ```khối mã```).
      </p>
    </div>
  )
}
