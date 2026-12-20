import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type {
  CompositionEvent,
  KeyboardEvent,
  MouseEvent as ReactMouseEvent,
  PointerEvent as ReactPointerEvent,
} from 'react'
import { getAttachmentContentUrl } from '../../../core/api'
import type { Channel, GuildRole, MessageAttachment, User } from '../../../core/api'
import { Avatar } from '../../workspace/components/Avatar'
import {
  AlertCircleIcon,
  EditIcon,
  HashIcon,
  MessageCircleIcon,
  RefreshIcon,
  ReplyIcon,
  SmileIcon,
  TrashIcon,
} from '../../workspace/components/Icons'
import { ConfirmActionModal } from '../../workspace/components/WorkspaceModals'
import type { ChatMessage } from '../types'
import {
  formatChatError,
  formatMessageTimestamp,
  shouldCancelLongPress,
} from '../utils/messageHelpers'
import { ImageLightbox } from './ImageLightbox'
import { MarkdownContent } from './MarkdownContent'

const REACTION_PRESETS = ['👍', '❤️', '😂', '🎉', '🔥', '👀', '✅', '🚀', '👏', '😮', '😢', '🙏'] as const

export interface MessageListProps {
  guildName: string
  channel: Channel
  dmPeerAvatarUrl?: string | null
  currentUser: User | null
  role: GuildRole | null
  messages: ChatMessage[]
  isLoading: boolean
  isError: boolean
  error: unknown
  hasNextPage: boolean
  isFetchingNextPage: boolean
  onFetchNextPage: () => Promise<unknown>
  onRetryLoad: () => Promise<unknown>
  onRetrySend: (msg: ChatMessage) => Promise<void>
  onDismissFailed: (idOrNonce: string) => void
  onReplyMessage?: (msg: ChatMessage) => void
  onEditMessage: (messageId: string, content: string) => Promise<unknown>
  onDeleteMessage: (messageId: string) => Promise<void>
  onToggleReaction?: (msg: ChatMessage, emoji: string) => Promise<void>
  isDeleting: boolean
  onOpenEditChannel: (channel: Channel) => void
  onFocusComposer?: () => void
  highlightMessageId?: string | null
}

const GROUP_WINDOW_MS = 5 * 60 * 1000
const LONG_PRESS_DURATION_MS = 450

function isCompactActionsViewport(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false
  }
  return window.matchMedia('(hover: none), (max-width: 719px)').matches
}

function hasTextSelection(): boolean {
  if (typeof window === 'undefined' || typeof window.getSelection !== 'function') {
    return false
  }
  return Boolean(window.getSelection()?.toString().trim())
}

function canGroupWithPrevious(prev: ChatMessage | undefined, curr: ChatMessage): boolean {
  if (!prev) return false
  if (curr.replyTo || curr.replyToId) return false
  if (prev.author.id !== curr.author.id) return false
  if (prev.optimisticStatus === 'failed' || curr.optimisticStatus === 'failed') return false

  const prevTime = Date.parse(prev.createdAt)
  const currTime = Date.parse(curr.createdAt)
  if (Number.isNaN(prevTime) || Number.isNaN(currTime)) return false

  const prevDate = new Date(prevTime)
  const currDate = new Date(currTime)
  const sameDay =
    prevDate.getFullYear() === currDate.getFullYear() &&
    prevDate.getMonth() === currDate.getMonth() &&
    prevDate.getDate() === currDate.getDate()

  return sameDay && Math.abs(currTime - prevTime) <= GROUP_WINDOW_MS
}

export function MessageList({
  guildName,
  channel,
  dmPeerAvatarUrl,
  currentUser,
  role,
  messages,
  isLoading,
  isError,
  error,
  hasNextPage,
  isFetchingNextPage,
  onFetchNextPage,
  onRetryLoad,
  onRetrySend,
  onDismissFailed,
  onReplyMessage,
  onEditMessage,
  onDeleteMessage,
  onToggleReaction,
  isDeleting,
  onOpenEditChannel,
  onFocusComposer,
  highlightMessageId,
}: MessageListProps) {
  const scrollContainerRef = useRef<HTMLDivElement | null>(null)
  const scrollSnapshotRef = useRef<{ scrollHeight: number; scrollTop: number } | null>(null)
  const initialScrolledRef = useRef(false)
  const wasAtBottomRef = useRef(true)
  const lastTailIdRef = useRef<string | null>(null)
  const fetchingLockRef = useRef(false)
  const editComposingRef = useRef(false)
  const highlightTimerRef = useRef<number | null>(null)
  const pickerContainerRef = useRef<HTMLDivElement | null>(null)
  const mobileMenuContainerRef = useRef<HTMLDivElement | null>(null)
  const messageItemRefs = useRef<Map<string, HTMLLIElement | null>>(new Map())
  const longPressTimerRef = useRef<number | null>(null)
  const longPressOriginRef = useRef<{ x: number; y: number; messageId: string } | null>(null)

  const [editingId, setEditingId] = useState<string | null>(null)
  const [editDraft, setEditDraft] = useState('')
  const [editError, setEditError] = useState<string | null>(null)
  const [savingEdit, setSavingEdit] = useState(false)
  const [deleteTarget, setDeleteTarget] = useState<ChatMessage | null>(null)
  const [jumpedMessageId, setJumpedMessageId] = useState<string | null>(null)
  const [pickerState, setPickerState] = useState<{
    messageId: string
    placement: 'above' | 'below'
  } | null>(null)
  const [mobileMenuState, setMobileMenuState] = useState<{
    messageId: string
    placement: 'above' | 'below'
  } | null>(null)
  const [pressingMessageId, setPressingMessageId] = useState<string | null>(null)
  const [reactionPendingKey, setReactionPendingKey] = useState<string | null>(null)
  const [reactionError, setReactionError] = useState<{
    messageId: string
    text: string
  } | null>(null)
  const [lightboxState, setLightboxState] = useState<{
    attachments: MessageAttachment[]
    index: number
  } | null>(null)

  const canManageChannels = role === 'owner' || role === 'admin'
  const activeHighlightId = jumpedMessageId ?? highlightMessageId ?? null

  function cancelLongPress() {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current)
      longPressTimerRef.current = null
    }
    longPressOriginRef.current = null
    setPressingMessageId(null)
  }

  useEffect(() => {
    return () => {
      if (highlightTimerRef.current !== null) {
        window.clearTimeout(highlightTimerRef.current)
      }
      if (longPressTimerRef.current !== null) {
        window.clearTimeout(longPressTimerRef.current)
      }
    }
  }, [])

  useEffect(() => {
    if (!pickerState) return
    const activeMessageId = pickerState.messageId
    function onKeyDown(e: globalThis.KeyboardEvent) {
      if (e.key === 'Escape') {
        setPickerState(null)
      }
    }
    function onPointerDown(e: PointerEvent) {
      const target = e.target
      if (pickerContainerRef.current && target instanceof Node && pickerContainerRef.current.contains(target)) {
        return
      }
      if (
        target instanceof Element &&
        target.closest(`[data-reaction-add-for="${activeMessageId}"]`)
      ) {
        return
      }
      setPickerState(null)
    }
    document.addEventListener('keydown', onKeyDown)
    document.addEventListener('pointerdown', onPointerDown)
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      document.removeEventListener('pointerdown', onPointerDown)
    }
  }, [pickerState])

  useEffect(() => {
    if (!mobileMenuState) return
    const activeMessageId = mobileMenuState.messageId
    const firstItem = mobileMenuContainerRef.current?.querySelector<HTMLButtonElement>('[role="menuitem"]')
    firstItem?.focus()

    function onKeyDown(e: globalThis.KeyboardEvent) {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        setMobileMenuState(null)
        messageItemRefs.current.get(activeMessageId)?.focus()
      }
    }
    function onPointerDown(e: PointerEvent) {
      const target = e.target
      if (
        mobileMenuContainerRef.current &&
        target instanceof Node &&
        mobileMenuContainerRef.current.contains(target)
      ) {
        return
      }
      setMobileMenuState(null)
    }
    document.addEventListener('keydown', onKeyDown)
    document.addEventListener('pointerdown', onPointerDown)
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      document.removeEventListener('pointerdown', onPointerDown)
    }
  }, [mobileMenuState])

  function openMobileMenuForRow(messageId: string, rowEl: HTMLElement) {
    setPickerState(null)
    const rect = rowEl.getBoundingClientRect()
    const containerRect = scrollContainerRef.current?.getBoundingClientRect()
    const bottomBoundary = containerRect
      ? Math.min(window.innerHeight, containerRect.bottom)
      : window.innerHeight
    const topBoundary = containerRect ? Math.max(0, containerRect.top) : 0
    const placement =
      bottomBoundary - rect.bottom < 220 && rect.top - topBoundary > 200 ? 'above' : 'below'
    setMobileMenuState({ messageId, placement })
  }

  function handleMessagePointerDown(
    e: ReactPointerEvent<HTMLLIElement>,
    messageId: string,
    canOpenMenu: boolean,
  ) {
    cancelLongPress()
    if (!canOpenMenu) return
    if (e.pointerType === 'mouse' && e.button !== 0) return
    if (!isCompactActionsViewport() && e.pointerType !== 'touch' && e.pointerType !== 'pen') {
      return
    }
    const target = e.target
    if (
      target instanceof Element &&
      target.closest(
        'a, button, input, textarea, img, [role="button"], [role="menuitem"], .chat-mobile-actions-menu, .chat-emoji-popover',
      )
    ) {
      return
    }
    const rowEl = e.currentTarget
    longPressOriginRef.current = { x: e.clientX, y: e.clientY, messageId }
    setPressingMessageId(messageId)
    longPressTimerRef.current = window.setTimeout(() => {
      longPressTimerRef.current = null
      longPressOriginRef.current = null
      setPressingMessageId(null)
      if (!hasTextSelection()) {
        openMobileMenuForRow(messageId, rowEl)
      }
    }, LONG_PRESS_DURATION_MS)
  }

  function handleMessagePointerMove(e: ReactPointerEvent<HTMLLIElement>) {
    const origin = longPressOriginRef.current
    if (!origin) return
    if (shouldCancelLongPress(origin.x, origin.y, e.clientX, e.clientY) || hasTextSelection()) {
      cancelLongPress()
    }
  }

  function handleMessageContextMenu(
    e: ReactMouseEvent<HTMLLIElement>,
    messageId: string,
    canOpenMenu: boolean,
  ) {
    if (!canOpenMenu || !isCompactActionsViewport() || hasTextSelection()) return
    const target = e.target
    if (target instanceof Element && target.closest('a, input, textarea, img')) {
      return
    }
    e.preventDefault()
    cancelLongPress()
    openMobileMenuForRow(messageId, e.currentTarget)
  }

  function handleMessageRowKeyDown(
    e: KeyboardEvent<HTMLLIElement>,
    messageId: string,
    canOpenMenu: boolean,
  ) {
    if (!canOpenMenu) return
    if (e.target !== e.currentTarget) return
    if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
      e.preventDefault()
      openMobileMenuForRow(messageId, e.currentTarget)
    }
  }

  function handleMobileMenuKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    const container = mobileMenuContainerRef.current
    if (!container) return
    const items = Array.from(container.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'))
    if (items.length === 0) return
    const currentIndex = items.findIndex((item) => item === document.activeElement)
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      items[(currentIndex + 1) % items.length]?.focus()
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      items[(currentIndex - 1 + items.length) % items.length]?.focus()
    }
  }

  function toggleEmojiPicker(messageId: string, event: ReactMouseEvent<HTMLButtonElement>) {
    const triggerEl = event.currentTarget
    setMobileMenuState(null)
    setPickerState((prev) => {
      if (prev?.messageId === messageId) return null
      const anchorEl = triggerEl.closest<HTMLElement>('[data-message-id]') ?? triggerEl
      const anchorRect = anchorEl.getBoundingClientRect()
      const containerRect = scrollContainerRef.current?.getBoundingClientRect()
      const bottomBoundary = containerRect
        ? Math.min(window.innerHeight, containerRect.bottom)
        : window.innerHeight
      const topBoundary = containerRect ? Math.max(0, containerRect.top) : 0
      const placement =
        bottomBoundary - anchorRect.top < 180 && anchorRect.top - topBoundary > 150
          ? 'above'
          : 'below'
      return { messageId, placement }
    })
  }

  async function handleReactionToggle(msg: ChatMessage, emoji: string) {
    if (!onToggleReaction) return
    const key = `${msg.id}:${emoji}`
    if (reactionPendingKey === key) return
    setPickerState(null)
    setReactionError((prev) => (prev?.messageId === msg.id ? null : prev))
    setReactionPendingKey(key)
    try {
      await onToggleReaction(msg, emoji)
    } catch (err) {
      setReactionError({
        messageId: msg.id,
        text: formatChatError(err),
      })
    } finally {
      setReactionPendingKey((prev) => (prev === key ? null : prev))
    }
  }

  useEffect(() => {
    if (!highlightMessageId) return
    const container = scrollContainerRef.current
    if (!container) return
    const target = container.querySelector<HTMLElement>(`[data-message-id="${highlightMessageId}"]`)
    if (target) {
      const reducedMotion =
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches
      target.scrollIntoView({ behavior: reducedMotion ? 'auto' : 'smooth', block: 'center' })
    }
  }, [highlightMessageId, messages.length])

  useLayoutEffect(() => {
    const el = scrollContainerRef.current
    if (!el) return

    if (scrollSnapshotRef.current !== null) {
      const snap = scrollSnapshotRef.current
      el.scrollTop = el.scrollHeight - snap.scrollHeight + snap.scrollTop
      scrollSnapshotRef.current = null
      return
    }

    if (!initialScrolledRef.current && messages.length > 0) {
      el.scrollTop = el.scrollHeight
      initialScrolledRef.current = true
      lastTailIdRef.current = messages[messages.length - 1]?.id ?? null
      return
    }

    const latest = messages[messages.length - 1]
    const latestId = latest?.id ?? null
    if (latestId && latestId !== lastTailIdRef.current) {
      if (wasAtBottomRef.current || (currentUser && latest.author.id === currentUser.id)) {
        el.scrollTop = el.scrollHeight
      }
      lastTailIdRef.current = latestId
    }
  }, [messages, currentUser])

  function jumpToMessage(targetId: string) {
    const container = scrollContainerRef.current
    if (!container) return
    const target = container.querySelector<HTMLElement>(`[data-message-id="${targetId}"]`)
    if (!target) return

    const reducedMotion =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    target.scrollIntoView({ behavior: reducedMotion ? 'auto' : 'smooth', block: 'center' })
    setJumpedMessageId(targetId)
    if (highlightTimerRef.current !== null) {
      window.clearTimeout(highlightTimerRef.current)
    }
    highlightTimerRef.current = window.setTimeout(() => {
      setJumpedMessageId(null)
      highlightTimerRef.current = null
    }, 1800)
  }

  function triggerLoadOlder() {
    const el = scrollContainerRef.current
    if (!el || !hasNextPage || isFetchingNextPage || fetchingLockRef.current) {
      return
    }
    scrollSnapshotRef.current = {
      scrollHeight: el.scrollHeight,
      scrollTop: el.scrollTop,
    }
    fetchingLockRef.current = true
    void onFetchNextPage().finally(() => {
      fetchingLockRef.current = false
    })
  }

  function handleScroll() {
    const el = scrollContainerRef.current
    if (!el) return
    cancelLongPress()

    wasAtBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 64
    if (el.scrollTop <= 80) {
      triggerLoadOlder()
    }
  }

  function startEditing(msg: ChatMessage) {
    setEditingId(msg.id)
    setEditDraft(msg.content)
    setEditError(null)
  }

  function cancelEditing() {
    setEditingId(null)
    setEditDraft('')
    setEditError(null)
  }

  async function saveEdit(msg: ChatMessage) {
    const trimmed = editDraft.trim()
    if (!trimmed) {
      setEditError('Nội dung tin nhắn không được để trống.')
      return
    }
    if ([...trimmed].length > 2000) {
      setEditError('Tin nhắn tối đa 2.000 ký tự.')
      return
    }
    if (trimmed === msg.content) {
      cancelEditing()
      return
    }

    setSavingEdit(true)
    setEditError(null)
    try {
      await onEditMessage(msg.id, trimmed)
      cancelEditing()
    } catch (err) {
      setEditError(formatChatError(err))
    } finally {
      setSavingEdit(false)
    }
  }

  function handleEditCompositionStart(_e: CompositionEvent<HTMLTextAreaElement>) {
    editComposingRef.current = true
  }

  function handleEditCompositionEnd(_e: CompositionEvent<HTMLTextAreaElement>) {
    editComposingRef.current = false
  }

  function handleEditKeyDown(e: KeyboardEvent<HTMLTextAreaElement>, msg: ChatMessage) {
    if (e.key === 'Escape') {
      e.preventDefault()
      cancelEditing()
      return
    }
    if (e.key === 'Enter' && !e.shiftKey) {
      if (editComposingRef.current || e.nativeEvent.isComposing || e.keyCode === 229) {
        return
      }
      e.preventDefault()
      void saveEdit(msg)
    }
  }

  const isDmChannel = channel.type === 2

  return (
    <>
      <div
        ref={scrollContainerRef}
        className="chat-list-scroll"
        onScroll={handleScroll}
        aria-label={
          isDmChannel
            ? `Lịch sử tin nhắn trực tiếp với ${channel.name}`
            : `Lịch sử tin nhắn kênh #${channel.name}`
        }
      >
        {hasNextPage && (
          <div className="chat-load-more-bar">
            <button
              type="button"
              className="ws-btn ws-btn-ghost chat-load-more-btn"
              onClick={triggerLoadOlder}
              disabled={isFetchingNextPage}
            >
              {isFetchingNextPage ? 'Đang tải tin nhắn cũ...' : 'Tải thêm tin nhắn cũ'}
            </button>
          </div>
        )}

        {!hasNextPage && !isLoading && (
          <div className="ws-channel-hero chat-channel-hero">
            <div className="ws-channel-hero-icon">
              {isDmChannel ? (
                dmPeerAvatarUrl ? (
                  <Avatar
                    src={dmPeerAvatarUrl}
                    label={channel.name}
                    size={56}
                    className="ws-channel-hero-avatar-img"
                  />
                ) : (
                  <MessageCircleIcon width={28} height={28} />
                )
              ) : (
                <HashIcon width={28} height={28} />
              )}
            </div>
            <h2 className="ws-channel-hero-title">
              {isDmChannel ? channel.name : `Chào mừng đến với #${channel.name}`}
            </h2>
            <p className="ws-channel-hero-desc">
              {isDmChannel
                ? channel.topic
                  ? `Đây là phần mở đầu cuộc trò chuyện trực tiếp với ${channel.name} (${channel.topic}).`
                  : `Đây là phần mở đầu cuộc trò chuyện trực tiếp với ${channel.name}.`
                : channel.topic
                  ? channel.topic
                  : `Đây là điểm khởi đầu của kênh #${channel.name} thuộc server ${guildName}.`}
            </p>
            {!isDmChannel && canManageChannels && (
              <button
                type="button"
                className="ws-inline-link-btn"
                onClick={() => onOpenEditChannel(channel)}
              >
                <EditIcon />
                <span>Chỉnh sửa kênh</span>
              </button>
            )}
          </div>
        )}

        {isLoading ? (
          <div className="chat-skeleton-stack" role="status" aria-live="polite">
            <p className="chat-skeleton-label">Đang tải lịch sử tin nhắn...</p>
            <div className="chat-skeleton-item">
              <span className="chat-skeleton-avatar" />
              <div className="chat-skeleton-lines">
                <span className="chat-skeleton-line chat-skeleton-line-sm" />
                <span className="chat-skeleton-line chat-skeleton-line-lg" />
              </div>
            </div>
            <div className="chat-skeleton-item">
              <span className="chat-skeleton-avatar" />
              <div className="chat-skeleton-lines">
                <span className="chat-skeleton-line chat-skeleton-line-sm" />
                <span className="chat-skeleton-line chat-skeleton-line-md" />
              </div>
            </div>
          </div>
        ) : isError ? (
          <div className="chat-state-banner chat-state-error" role="alert">
            <AlertCircleIcon />
            <span>{formatChatError(error)}</span>
            <button
              type="button"
              className="ws-btn ws-btn-primary ws-btn-icon-text"
              onClick={() => void onRetryLoad()}
            >
              <RefreshIcon />
              <span>Thử lại</span>
            </button>
          </div>
        ) : messages.length === 0 ? (
          <div className="chat-empty-state">
            <p className="chat-empty-hint">
              {channel.type === 2
                ? `Đây là phần mở đầu cuộc trò chuyện trực tiếp với ${channel.name}. Nội dung trao đổi riêng tư sẽ hiển thị tại đây.`
                : `Chưa có tin nhắn nào trong #${channel.name}. Nội dung trao đổi của kênh sẽ hiển thị tại đây.`}
            </p>
            {onFocusComposer && (
              <button
                type="button"
                className="ws-btn ws-btn-ghost chat-empty-cta"
                onClick={onFocusComposer}
              >
                Soạn tin nhắn đầu tiên
              </button>
            )}
          </div>
        ) : (
          <ol className="chat-message-list">
            {messages.map((msg, idx) => {
              const isAuthor = currentUser?.id === msg.author.id
              const isOptimistic = Boolean(msg.optimisticStatus)
              const canReact = Boolean(onToggleReaction) && !isOptimistic
              const canReply = Boolean(onReplyMessage) && !isOptimistic
              const canEdit = isAuthor && !isOptimistic
              const canDelete = (isAuthor || (channel.type !== 2 && canManageChannels)) && !isOptimistic
              const isEditingThis = editingId === msg.id
              const isPickerOpen = pickerState?.messageId === msg.id
              const isMobileMenuOpen = mobileMenuState?.messageId === msg.id
              const isPressing = pressingMessageId === msg.id
              const hasAnyAction = (canReact || canReply || canEdit || canDelete) && !isEditingThis
              const isGrouped = canGroupWithPrevious(messages[idx - 1], msg)
              const isHighlighted = activeHighlightId === msg.id

              const statusSuffix = (
                <>
                  {isGrouped && msg.editedAt && (
                    <span className="chat-edited-tag"> (đã chỉnh sửa)</span>
                  )}
                  {isGrouped && msg.optimisticStatus === 'sending' && (
                    <span className="chat-sending-tag"> · Đang gửi...</span>
                  )}
                </>
              )

              return (
                <li
                  key={msg.id}
                  ref={(node) => {
                    if (node) {
                      messageItemRefs.current.set(msg.id, node)
                    } else {
                      messageItemRefs.current.delete(msg.id)
                    }
                  }}
                  data-message-id={msg.id}
                  tabIndex={hasAnyAction ? 0 : undefined}
                  className={`chat-message-item ${
                    isGrouped ? 'chat-message-grouped' : ''
                  } ${isHighlighted ? 'chat-msg-highlight' : ''} ${
                    isPressing ? 'chat-message-pressing' : ''
                  } ${isMobileMenuOpen ? 'chat-message-menu-open' : ''} ${
                    msg.optimisticStatus === 'sending'
                      ? 'chat-message-pending'
                      : msg.optimisticStatus === 'failed'
                        ? 'chat-message-failed'
                        : ''
                  }`}
                  onPointerDown={(e) => handleMessagePointerDown(e, msg.id, hasAnyAction)}
                  onPointerMove={handleMessagePointerMove}
                  onPointerUp={cancelLongPress}
                  onPointerCancel={cancelLongPress}
                  onPointerLeave={cancelLongPress}
                  onContextMenu={(e) => handleMessageContextMenu(e, msg.id, hasAnyAction)}
                  onKeyDown={(e) => handleMessageRowKeyDown(e, msg.id, hasAnyAction)}
                >
                  {isGrouped ? (
                    <time className="chat-message-gutter-time" dateTime={msg.createdAt}>
                      {formatMessageTimestamp(msg.createdAt)}
                    </time>
                  ) : (
                    <div className="chat-message-avatar" aria-hidden="true">
                      <Avatar
                        src={msg.author.avatarUrl}
                        label={msg.author.displayName || msg.author.username}
                        alt={msg.author.displayName}
                        size={38}
                        className="ws-user-avatar-img"
                      />
                    </div>
                  )}

                  <div className="chat-message-body">
                    {(msg.replyTo || msg.replyToId) && (
                      <div className="chat-reply-row">
                        {msg.replyTo && !msg.replyTo.deleted ? (
                          <button
                            type="button"
                            className="chat-reply-quote"
                            onClick={() => jumpToMessage(msg.replyTo!.id)}
                            aria-label={`Đi tới tin nhắn gốc của ${msg.replyTo.displayName || msg.replyTo.authorUsername}`}
                          >
                            <ReplyIcon width={13} height={13} />
                            <span className="chat-reply-quote-author">
                              @{msg.replyTo.authorUsername}
                            </span>
                            <span className="chat-reply-quote-snippet">
                              {msg.replyTo.content || 'Đính kèm'}
                            </span>
                          </button>
                        ) : (
                          <span className="chat-reply-deleted">
                            <ReplyIcon width={13} height={13} />
                            <span>Tin nhắn gốc đã bị xóa</span>
                          </span>
                        )}
                      </div>
                    )}

                    {!isGrouped && (
                      <div className="chat-message-meta">
                        <span className="chat-message-author">{msg.author.displayName}</span>
                        <span className="chat-message-username">@{msg.author.username}</span>
                        <time className="chat-message-time" dateTime={msg.createdAt}>
                          {formatMessageTimestamp(msg.createdAt)}
                        </time>
                        {msg.editedAt && (
                          <span className="chat-edited-tag">(đã chỉnh sửa)</span>
                        )}
                        {msg.optimisticStatus === 'sending' && (
                          <span className="chat-sending-tag">Đang gửi...</span>
                        )}
                      </div>
                    )}

                    {isEditingThis ? (
                      <div className="chat-edit-box">
                        {editError && (
                          <div className="chat-composer-error" role="alert">
                            <AlertCircleIcon />
                            <span>{editError}</span>
                          </div>
                        )}
                        <textarea
                          className="ws-input ws-textarea chat-edit-input"
                          rows={2}
                          value={editDraft}
                          onChange={(e) => setEditDraft(e.target.value)}
                          onCompositionStart={handleEditCompositionStart}
                          onCompositionEnd={handleEditCompositionEnd}
                          onKeyDown={(e) => handleEditKeyDown(e, msg)}
                          aria-label="Chỉnh sửa nội dung tin nhắn"
                          autoFocus
                        />
                        <div className="chat-edit-actions">
                          <span className="chat-edit-hint">Esc để hủy · Enter để lưu</span>
                          <div className="chat-edit-btns">
                            <button
                              type="button"
                              className="ws-btn ws-btn-ghost"
                              onClick={cancelEditing}
                              disabled={savingEdit}
                            >
                              Hủy
                            </button>
                            <button
                              type="button"
                              className="ws-btn ws-btn-primary"
                              onClick={() => void saveEdit(msg)}
                              disabled={savingEdit}
                            >
                              {savingEdit ? 'Đang lưu...' : 'Lưu'}
                            </button>
                          </div>
                        </div>
                      </div>
                    ) : (
                      <MarkdownContent
                        content={msg.content}
                        suffix={
                          isGrouped && (msg.editedAt || msg.optimisticStatus === 'sending')
                            ? statusSuffix
                            : undefined
                        }
                      />
                    )}

                    {msg.attachments && msg.attachments.length > 0 && (
                      <div
                        className={`chat-attachments-grid ${
                          msg.attachments.length === 1
                            ? 'chat-attachments-single'
                            : 'chat-attachments-multi'
                        }`}
                      >
                        {msg.attachments.map((att, attIdx) => {
                          const w = att.width && att.width > 0 ? att.width : 16
                          const h = att.height && att.height > 0 ? att.height : 9
                          return (
                            <button
                              key={att.id}
                              type="button"
                              className="chat-attachment-thumb"
                              style={{ aspectRatio: `${w} / ${h}` }}
                              onClick={() =>
                                setLightboxState({
                                  attachments: msg.attachments ?? [],
                                  index: attIdx,
                                })
                              }
                              aria-label={`Xem ảnh ${att.filename}`}
                            >
                              <img
                                src={getAttachmentContentUrl(att)}
                                alt={att.filename}
                                width={att.width ?? undefined}
                                height={att.height ?? undefined}
                                loading="lazy"
                                decoding="async"
                                className="chat-attachment-img"
                              />
                            </button>
                          )
                        })}
                      </div>
                    )}

                    {msg.optimisticStatus === 'failed' && (
                      <div className="chat-failed-bar" role="alert">
                        <span>{msg.errorMessage || 'Không thể gửi tin nhắn.'}</span>
                        <div className="chat-failed-actions">
                          <button
                            type="button"
                            className="chat-inline-action"
                            onClick={() => void onRetrySend(msg)}
                          >
                            Thử lại
                          </button>
                          <button
                            type="button"
                            className="chat-inline-action chat-inline-action-danger"
                            onClick={() => onDismissFailed(msg.nonce ?? msg.id)}
                          >
                            Xóa
                          </button>
                        </div>
                      </div>
                    )}
                    {msg.reactions && msg.reactions.length > 0 && (
                      <div
                        className="chat-reaction-bar"
                        role="group"
                        aria-label="Biểu cảm trên tin nhắn"
                      >
                        {msg.reactions.map((r) => {
                          const isPending = reactionPendingKey === `${msg.id}:${r.emoji}`
                          return (
                            <button
                              key={r.emoji}
                              type="button"
                              className={`chat-reaction-chip ${r.me ? 'chat-reaction-chip-me' : ''}`}
                              aria-pressed={r.me}
                              disabled={!canReact || isPending}
                              onClick={() => void handleReactionToggle(msg, r.emoji)}
                              aria-label={`${r.emoji} (${r.count})${r.me ? ', đã chọn' : ''}`}
                            >
                              <span className="chat-reaction-emoji" aria-hidden="true">
                                {r.emoji}
                              </span>
                              <span className="chat-reaction-count">{r.count}</span>
                            </button>
                          )
                        })}
                        {canReact && (
                          <button
                            type="button"
                            className="chat-reaction-add-btn"
                            data-reaction-add-for={msg.id}
                            onClick={(e) => toggleEmojiPicker(msg.id, e)}
                            aria-label="Thêm biểu cảm"
                            aria-expanded={isPickerOpen}
                            title="Thêm biểu cảm"
                          >
                            <SmileIcon width={14} height={14} />
                          </button>
                        )}
                      </div>
                    )}

                    {reactionError?.messageId === msg.id && (
                      <p className="chat-reaction-error" role="alert">
                        {reactionError.text}
                      </p>
                    )}
                  </div>

                  {(canReact || canReply || canEdit || canDelete) && !isEditingThis && (
                    <>
                      <div
                        className={`chat-message-toolbar ${
                          isPickerOpen ? 'chat-message-toolbar-open' : ''
                        }`}
                      >
                        {canReact && (
                          <button
                            type="button"
                            className="ws-channel-icon-btn"
                            data-reaction-add-for={msg.id}
                            onClick={(e) => toggleEmojiPicker(msg.id, e)}
                            title="Thêm biểu cảm"
                            aria-label="Thêm biểu cảm"
                            aria-expanded={isPickerOpen}
                            aria-haspopup="dialog"
                          >
                            <SmileIcon />
                          </button>
                        )}
                        {canReply && (
                          <button
                            type="button"
                            className="ws-channel-icon-btn"
                            onClick={() => {
                              onReplyMessage?.(msg)
                              onFocusComposer?.()
                            }}
                            title="Trả lời tin nhắn"
                            aria-label="Trả lời tin nhắn"
                          >
                            <ReplyIcon />
                          </button>
                        )}
                        {canEdit && (
                          <button
                            type="button"
                            className="ws-channel-icon-btn"
                            onClick={() => startEditing(msg)}
                            title="Sửa tin nhắn"
                            aria-label="Sửa tin nhắn"
                          >
                            <EditIcon />
                          </button>
                        )}
                        {canDelete && (
                          <button
                            type="button"
                            className="ws-channel-icon-btn ws-channel-icon-btn-danger"
                            onClick={() => setDeleteTarget(msg)}
                            title="Xóa tin nhắn"
                            aria-label="Xóa tin nhắn"
                          >
                            <TrashIcon />
                          </button>
                        )}
                      </div>

                      {isMobileMenuOpen && (
                        <div
                          ref={mobileMenuContainerRef}
                          className={`chat-mobile-actions-menu ${
                            mobileMenuState?.placement === 'above'
                              ? 'chat-mobile-actions-menu-above'
                              : ''
                          }`}
                          role="menu"
                          aria-label="Hành động tin nhắn"
                          onKeyDown={handleMobileMenuKeyDown}
                        >
                          {canReact && (
                            <button
                              type="button"
                              role="menuitem"
                              className="chat-mobile-menu-item"
                              data-reaction-add-for={msg.id}
                              onClick={(e) => toggleEmojiPicker(msg.id, e)}
                            >
                              <SmileIcon width={16} height={16} />
                              <span>Thả biểu cảm</span>
                            </button>
                          )}
                          {canReply && (
                            <button
                              type="button"
                              role="menuitem"
                              className="chat-mobile-menu-item"
                              onClick={() => {
                                setMobileMenuState(null)
                                onReplyMessage?.(msg)
                                onFocusComposer?.()
                              }}
                            >
                              <ReplyIcon width={16} height={16} />
                              <span>Trả lời</span>
                            </button>
                          )}
                          {canEdit && (
                            <button
                              type="button"
                              role="menuitem"
                              className="chat-mobile-menu-item"
                              onClick={() => {
                                setMobileMenuState(null)
                                startEditing(msg)
                              }}
                            >
                              <EditIcon width={16} height={16} />
                              <span>Chỉnh sửa</span>
                            </button>
                          )}
                          {canDelete && (
                            <button
                              type="button"
                              role="menuitem"
                              className="chat-mobile-menu-item chat-mobile-menu-item-danger"
                              onClick={() => {
                                setMobileMenuState(null)
                                setDeleteTarget(msg)
                              }}
                            >
                              <TrashIcon width={16} height={16} />
                              <span>Xóa tin nhắn</span>
                            </button>
                          )}
                        </div>
                      )}

                      {canReact && isPickerOpen && (
                        <div
                          ref={pickerContainerRef}
                          className={`chat-emoji-popover chat-emoji-popover-floating ${
                            pickerState?.placement === 'above'
                              ? 'chat-emoji-popover-above'
                              : ''
                          }`}
                          role="dialog"
                          aria-label="Chọn biểu cảm"
                        >
                          {REACTION_PRESETS.map((emoji) => {
                            const isPending = reactionPendingKey === `${msg.id}:${emoji}`
                            return (
                              <button
                                key={emoji}
                                type="button"
                                className="chat-emoji-btn"
                                disabled={isPending}
                                onClick={() => void handleReactionToggle(msg, emoji)}
                                aria-label={`Thả biểu cảm ${emoji}`}
                              >
                                {emoji}
                              </button>
                            )
                          })}
                        </div>
                      )}
                    </>
                  )}
                </li>
              )
            })}
          </ol>
        )}
      </div>

      <ConfirmActionModal
        open={deleteTarget !== null}
        title="Xóa tin nhắn"
        description={
          deleteTarget
            ? `Bạn có chắc muốn xóa tin nhắn này của ${deleteTarget.author.displayName}?`
            : ''
        }
        confirmLabel="Xóa tin nhắn"
        isPending={isDeleting}
        onClose={() => setDeleteTarget(null)}
        onConfirm={async () => {
          if (deleteTarget) {
            await onDeleteMessage(deleteTarget.id)
          }
        }}
      />

      {lightboxState && (
        <ImageLightbox
          attachments={lightboxState.attachments}
          initialIndex={lightboxState.index}
          onClose={() => setLightboxState(null)}
        />
      )}
    </>
  )
}
