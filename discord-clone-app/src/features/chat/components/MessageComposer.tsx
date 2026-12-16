import { useEffect, useRef, useState } from 'react'
import type {
  ChangeEvent,
  ClipboardEvent,
  CompositionEvent,
  DragEvent,
  KeyboardEvent,
  RefObject,
} from 'react'
import {
  attachmentApi,
  MAX_ATTACHMENTS_PER_MESSAGE,
  validateAttachmentFile,
} from '../../../core/api'
import type { MessageAttachment } from '../../../core/api'
import {
  AlertCircleIcon,
  CloseIcon,
  ImagePlusIcon,
  ReplyIcon,
  SendIcon,
} from '../../workspace/components/Icons'
import type { SendMessageOptions } from '../hooks/useChannelMessages'
import type { ChatMessage } from '../types'
import { formatChatError } from '../utils/messageHelpers'

export interface MessageComposerProps {
  channelId?: string
  channelName: string
  isDm?: boolean
  inputRef?: RefObject<HTMLTextAreaElement | null>
  replyTarget?: ChatMessage | null
  onCancelReply?: () => void
  onSendMessage: (content: string, options?: SendMessageOptions) => Promise<void>
  onTyping?: () => void
}

interface PendingAttachment {
  localId: string
  fileName: string
  previewUrl: string
  status: 'uploading' | 'ready' | 'error'
  uploaded?: MessageAttachment
  error?: string
}

const MAX_MESSAGE_LENGTH = 2000
const TYPING_THROTTLE_MS = 2500

export function MessageComposer({
  channelId,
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
  const [pendingAttachments, setPendingAttachments] = useState<PendingAttachment[]>([])
  const [isDraggingOver, setIsDraggingOver] = useState(false)

  const isComposingRef = useRef(false)
  const lastTypingSentRef = useRef(0)
  const localTextareaRef = useRef<HTMLTextAreaElement | null>(null)
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const dragDepthRef = useRef(0)
  const mountedRef = useRef(true)
  const previewUrlsRef = useRef<Set<string>>(new Set())

  useEffect(() => {
    mountedRef.current = true
    const urls = previewUrlsRef.current
    return () => {
      mountedRef.current = false
      for (const url of urls) {
        URL.revokeObjectURL(url)
      }
      urls.clear()
    }
  }, [])

  const trimmedLength = text.trim().length
  const overLimit = [...text.trim()].length > MAX_MESSAGE_LENGTH
  const readyAttachments = pendingAttachments
    .filter((item): item is PendingAttachment & { uploaded: MessageAttachment } =>
      item.status === 'ready' && Boolean(item.uploaded),
    )
    .map((item) => item.uploaded)
  const hasUploading = pendingAttachments.some((item) => item.status === 'uploading')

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

  function revokePreviewUrl(url: string) {
    if (previewUrlsRef.current.has(url)) {
      URL.revokeObjectURL(url)
      previewUrlsRef.current.delete(url)
    }
  }

  function removePendingAttachment(localId: string) {
    setPendingAttachments((prev) => {
      const target = prev.find((item) => item.localId === localId)
      if (target) {
        revokePreviewUrl(target.previewUrl)
      }
      return prev.filter((item) => item.localId !== localId)
    })
  }

  async function enqueueFiles(fileList: FileList | File[]) {
    const incoming = Array.from(fileList)
    if (incoming.length === 0) return

    if (!channelId) {
      setValidationError('Chưa chọn kênh để tải ảnh lên.')
      return
    }

    const remainingSlots = MAX_ATTACHMENTS_PER_MESSAGE - pendingAttachments.length
    if (remainingSlots <= 0) {
      setValidationError(`Mỗi tin nhắn tối đa ${MAX_ATTACHMENTS_PER_MESSAGE} ảnh đính kèm.`)
      return
    }

    const selectedFiles = incoming.slice(0, remainingSlots)
    if (incoming.length > remainingSlots) {
      setValidationError(`Chỉ thêm được tối đa ${MAX_ATTACHMENTS_PER_MESSAGE} ảnh cho mỗi tin nhắn.`)
    } else {
      setValidationError(null)
    }

    const queued: Array<{ entry: PendingAttachment; file: File }> = []
    for (const file of selectedFiles) {
      const err = validateAttachmentFile(file)
      if (err) {
        setValidationError(err)
        continue
      }
      const previewUrl = URL.createObjectURL(file)
      previewUrlsRef.current.add(previewUrl)
      const localId = `att-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`
      queued.push({
        file,
        entry: {
          localId,
          fileName: file.name || 'image.png',
          previewUrl,
          status: 'uploading',
        },
      })
    }

    if (queued.length === 0) return

    setPendingAttachments((prev) => [...prev, ...queued.map((q) => q.entry)])

    await Promise.all(
      queued.map(async ({ entry, file }) => {
        try {
          const uploaded = await attachmentApi.uploadAttachment(channelId, file)
          if (!mountedRef.current) return
          setPendingAttachments((prev) =>
            prev.map((item) =>
              item.localId === entry.localId
                ? { ...item, status: 'ready', uploaded, error: undefined }
                : item,
            ),
          )
        } catch (err) {
          if (!mountedRef.current) return
          const errorText = formatChatError(err)
          setPendingAttachments((prev) =>
            prev.map((item) =>
              item.localId === entry.localId
                ? { ...item, status: 'error', error: errorText }
                : item,
            ),
          )
        }
      }),
    )
  }

  function handleFileInputChange(e: ChangeEvent<HTMLInputElement>) {
    const files = e.target.files
    if (files && files.length > 0) {
      void enqueueFiles(files)
    }
    e.target.value = ''
  }

  function handlePaste(e: ClipboardEvent<HTMLTextAreaElement>) {
    const items = e.clipboardData?.items
    if (!items) return
    const imageFiles: File[] = []
    for (const item of items) {
      if (item.kind === 'file' && item.type.startsWith('image/')) {
        const file = item.getAsFile()
        if (file) imageFiles.push(file)
      }
    }
    if (imageFiles.length > 0) {
      e.preventDefault()
      void enqueueFiles(imageFiles)
    }
  }

  function handleDragEnter(e: DragEvent<HTMLDivElement>) {
    if (!Array.from(e.dataTransfer.types).includes('Files')) return
    e.preventDefault()
    dragDepthRef.current += 1
    setIsDraggingOver(true)
  }

  function handleDragOver(e: DragEvent<HTMLDivElement>) {
    if (!Array.from(e.dataTransfer.types).includes('Files')) return
    e.preventDefault()
    e.dataTransfer.dropEffect = 'copy'
  }

  function handleDragLeave(e: DragEvent<HTMLDivElement>) {
    if (!Array.from(e.dataTransfer.types).includes('Files')) return
    e.preventDefault()
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1)
    if (dragDepthRef.current === 0) {
      setIsDraggingOver(false)
    }
  }

  function handleDrop(e: DragEvent<HTMLDivElement>) {
    if (!Array.from(e.dataTransfer.types).includes('Files')) return
    e.preventDefault()
    dragDepthRef.current = 0
    setIsDraggingOver(false)
    if (e.dataTransfer.files.length > 0) {
      void enqueueFiles(e.dataTransfer.files)
    }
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
    if (hasUploading) {
      setValidationError('Vui lòng chờ ảnh tải lên hoàn tất trước khi gửi.')
      return
    }

    const trimmed = text.trim()
    if (!trimmed && readyAttachments.length === 0) {
      setValidationError('Tin nhắn không được để trống.')
      return
    }
    if ([...trimmed].length > MAX_MESSAGE_LENGTH) {
      setValidationError('Tin nhắn tối đa 2.000 ký tự.')
      return
    }

    const activeReply = replyTarget ?? null
    const attachmentsToSend = readyAttachments
    const currentPending = pendingAttachments

    setValidationError(null)
    lastTypingSentRef.current = 0
    setText('')
    setPendingAttachments([])
    for (const item of currentPending) {
      revokePreviewUrl(item.previewUrl)
    }
    if (activeReply) {
      onCancelReply?.()
    }
    if (localTextareaRef.current) {
      localTextareaRef.current.style.height = 'auto'
    }

    try {
      await onSendMessage(
        trimmed,
        activeReply || attachmentsToSend.length > 0
          ? {
              replyTarget: activeReply,
              attachments: attachmentsToSend.length > 0 ? attachmentsToSend : undefined,
            }
          : undefined,
      )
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
  const canSubmit = (trimmedLength > 0 || readyAttachments.length > 0) && !overLimit && !hasUploading

  return (
    <div
      className="chat-composer-wrap"
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      {isDraggingOver && (
        <div className="chat-composer-dropzone" role="status" aria-live="polite">
          <ImagePlusIcon width={20} height={20} />
          <span>Thả ảnh PNG, JPEG, WebP hoặc GIF để đính kèm (tối đa 5 MB)</span>
        </div>
      )}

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
              <span className="chat-reply-banner-preview">
                {replyTarget.content || 'Ảnh đính kèm'}
              </span>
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

      {pendingAttachments.length > 0 && (
        <ul className="chat-composer-previews" aria-label="Ảnh sắp gửi">
          {pendingAttachments.map((item) => (
            <li
              key={item.localId}
              className={`chat-preview-card ${item.status === 'error' ? 'chat-preview-card-error' : ''}`}
            >
              <img
                src={item.previewUrl}
                alt={item.fileName}
                className="chat-preview-thumb"
                width={72}
                height={72}
              />
              <div className="chat-preview-meta">
                <span className="chat-preview-name" title={item.fileName}>
                  {item.fileName}
                </span>
                <span className="chat-preview-status">
                  {item.status === 'uploading' && 'Đang tải lên...'}
                  {item.status === 'ready' && 'Sẵn sàng gửi'}
                  {item.status === 'error' && (item.error || 'Tải lên thất bại')}
                </span>
              </div>
              <button
                type="button"
                className="chat-preview-remove"
                onClick={() => removePendingAttachment(item.localId)}
                aria-label={`Gỡ ảnh ${item.fileName}`}
                title="Gỡ ảnh đính kèm"
              >
                <CloseIcon width={14} height={14} />
              </button>
            </li>
          ))}
        </ul>
      )}

      <input
        ref={fileInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif"
        multiple
        className="sr-only"
        onChange={handleFileInputChange}
        aria-label="Chọn ảnh đính kèm"
      />

      <div className="chat-composer-box">
        <button
          type="button"
          className="chat-attach-btn"
          onClick={() => fileInputRef.current?.click()}
          disabled={!channelId || pendingAttachments.length >= MAX_ATTACHMENTS_PER_MESSAGE}
          aria-label="Đính kèm hình ảnh"
          title="Đính kèm hình ảnh (PNG, JPEG, WebP, GIF tối đa 5 MB)"
        >
          <ImagePlusIcon width={18} height={18} />
        </button>

        <textarea
          ref={setTextareaNode}
          rows={1}
          className="chat-composer-input"
          placeholder={`Nhắn tin ${isDm ? 'tới' : 'vào'} ${targetPrefix}${channelName}`}
          aria-label={`Nhắn tin ${isDm ? 'tới' : 'vào'} ${targetPrefix}${channelName}`}
          value={text}
          onChange={handleChange}
          onPaste={handlePaste}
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
            disabled={!canSubmit}
            aria-label="Gửi tin nhắn"
          >
            <SendIcon width={15} height={15} />
            <span>Gửi</span>
          </button>
        </div>
      </div>

      <p className="chat-composer-hint">
        Nhấn <kbd>Enter</kbd> để gửi, <kbd>Shift + Enter</kbd> để xuống dòng, hỗ trợ dán hoặc kéo
        thả ảnh (tối đa {MAX_ATTACHMENTS_PER_MESSAGE} ảnh).
      </p>
    </div>
  )
}
