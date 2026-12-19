import { useEffect, useRef, useState } from 'react'
import type { KeyboardEvent as ReactKeyboardEvent, MouseEvent as ReactMouseEvent, RefObject } from 'react'
import type { Channel, DMChannel, Guild, GuildMember, GuildRole, User } from '../../../core/api'
import { gatewayClient } from '../../../core/gateway'
import type { GatewayConnectionStatus } from '../../../core/gateway'
import { MessageComposer } from '../../chat/components/MessageComposer'
import { MessageList } from '../../chat/components/MessageList'
import '../../chat/components/ChatStyles.css'
import { useChannelMessages } from '../../chat/hooks/useChannelMessages'
import type { ChatMessage } from '../../chat/types'
import { formatTypingText, useTypingStore } from '../../realtime/typingStore'
import type { TypingEntry } from '../../realtime/typingStore'
import { Avatar } from './Avatar'
import { VoiceStageView } from '../../voice/components/VoiceStageView'
import {
  AlertCircleIcon,
  CloseIcon,
  HashIcon,
  MenuIcon,
  MoreVerticalIcon,
  PanelLeftIcon,
  PlusIcon,
  RefreshIcon,
  SearchIcon,
  UserPlusIcon,
  UsersIcon,
  Volume2Icon,
} from './Icons'

const EMPTY_TYPING_ENTRIES: TypingEntry[] = []

export interface ChatAreaProps {
  currentUser: User | null
  activeGuild: Guild | null
  activeChannel: Channel | null
  isDmMode?: boolean
  activeDm?: DMChannel | null
  isLoadingDms?: boolean
  dmsError?: boolean
  onRetryDms?: () => void
  onOpenStartDm?: () => void
  role: GuildRole | null
  members: GuildMember[]
  isLoadingGuilds: boolean
  guildsError: boolean
  onRetryGuilds: () => void
  isLoadingMembers: boolean
  membersError: boolean
  onRetryMembers: () => void
  gatewayStatus: GatewayConnectionStatus
  isMobileNavViewport: boolean
  isWideDesktop: boolean
  sidebarCollapsed: boolean
  mobileNavOpen: boolean
  isMembersVisible: boolean
  mobileNavTriggerRef: RefObject<HTMLButtonElement | null>
  membersTriggerRef: RefObject<HTMLButtonElement | null>
  composerInputRef: RefObject<HTMLTextAreaElement | null>
  onToggleSidebar: () => void
  onToggleMobileNav: () => void
  onToggleMembers: () => void
  onCloseMembersDrawer: () => void
  onOpenCreateServer: () => void
  onOpenJoinServer: () => void
  onOpenInvite: () => void
  onOpenSearch: () => void
  onOpenCreateChannel: () => void
  onOpenEditChannel: (channel: Channel) => void
  highlightMessageId?: string | null
  onUpdateMemberRole?: (member: GuildMember, targetRole: GuildRole) => void
  updatingRoleUserId?: string | null
  roleUpdateError?: string | null
}

const ROLE_LABELS: Record<GuildRole, string> = {
  owner: 'Owner',
  admin: 'Admin',
  member: 'Member',
}

export function ChatArea({
  currentUser,
  activeGuild,
  activeChannel,
  isDmMode = false,
  activeDm = null,
  isLoadingDms = false,
  dmsError = false,
  onRetryDms,
  onOpenStartDm,
  role,
  members,
  isLoadingGuilds,
  guildsError,
  onRetryGuilds,
  isLoadingMembers,
  membersError,
  onRetryMembers,
  gatewayStatus,
  isMobileNavViewport,
  isWideDesktop,
  sidebarCollapsed,
  mobileNavOpen,
  isMembersVisible,
  mobileNavTriggerRef,
  membersTriggerRef,
  composerInputRef,
  onToggleSidebar,
  onToggleMobileNav,
  onToggleMembers,
  onCloseMembersDrawer,
  onOpenCreateServer,
  onOpenJoinServer,
  onOpenInvite,
  onOpenSearch,
  onOpenCreateChannel,
  onOpenEditChannel,
  highlightMessageId,
  onUpdateMemberRole,
  updatingRoleUserId,
  roleUpdateError,
}: ChatAreaProps) {
  const canManageChannels = role === 'owner' || role === 'admin'
  const isOwner = role === 'owner'
  const activeChannelId = activeChannel?.id ?? null
  const isVoiceChannel = !isDmMode && activeChannel?.type === 1
  const [replyState, setReplyState] = useState<{
    channelId: string
    message: ChatMessage
  } | null>(null)
  const [memberMenu, setMemberMenu] = useState<{
    userId: string
    placement: 'above' | 'below'
  } | null>(null)
  const memberMenuRef = useRef<HTMLDivElement | null>(null)
  const memberTriggerRefs = useRef<Map<string, HTMLButtonElement | null>>(new Map())

  const activeReplyTarget =
    replyState && activeChannelId && replyState.channelId === activeChannelId
      ? replyState.message
      : null

  useEffect(() => {
    if (!memberMenu) return
    const activeUserId = memberMenu.userId
    const firstItem = memberMenuRef.current?.querySelector<HTMLButtonElement>('[role="menuitem"]')
    firstItem?.focus()

    function handlePointerDown(e: PointerEvent) {
      const target = e.target
      if (memberMenuRef.current && target instanceof Node && memberMenuRef.current.contains(target)) {
        return
      }
      setMemberMenu(null)
    }

    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        setMemberMenu(null)
        memberTriggerRefs.current.get(activeUserId)?.focus()
      }
    }

    document.addEventListener('pointerdown', handlePointerDown)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [memberMenu])

  function toggleMemberMenu(userId: string, event: ReactMouseEvent<HTMLButtonElement>) {
    const triggerEl = event.currentTarget
    setMemberMenu((prev) => {
      if (prev?.userId === userId) return null
      const rect = triggerEl.getBoundingClientRect()
      const placement =
        window.innerHeight - rect.bottom < 160 && rect.top > 140 ? 'above' : 'below'
      return { userId, placement }
    })
  }

  function handleMemberMenuKeyDown(e: ReactKeyboardEvent<HTMLDivElement>) {
    const container = memberMenuRef.current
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

  const chat = useChannelMessages(isVoiceChannel ? null : activeChannelId, currentUser)
  const typingEntries = useTypingStore((s) =>
    activeChannelId ? (s.byChannel[activeChannelId] ?? EMPTY_TYPING_ENTRIES) : EMPTY_TYPING_ENTRIES,
  )
  const typingText = formatTypingText(typingEntries)
  const onlineMembers = members.filter((m) => m.online)
  const offlineMembers = members.filter((m) => !m.online)

  function renderMemberItem(member: GuildMember) {
    const canEditTargetRole =
      isOwner &&
      Boolean(onUpdateMemberRole) &&
      Boolean(currentUser) &&
      member.userId !== currentUser?.id
    const isPendingRole = updatingRoleUserId === member.userId
    const memberLabel = member.nickname || member.user.displayName
    const isMenuOpen = memberMenu?.userId === member.userId

    return (
      <li
        key={member.userId}
        className={`ws-member-item-stack ${member.online ? '' : 'ws-member-item-offline'} ${
          isMenuOpen ? 'ws-member-item-menu-open' : ''
        }`}
      >
        <div className="ws-member-row">
          <div className="ws-member-avatar">
            <Avatar
              src={member.user.avatarUrl}
              label={member.user.displayName || member.user.username}
              alt={member.user.displayName}
              size={34}
              className="ws-user-avatar-img"
            />
            <span
              className={`ws-presence-dot ${
                member.online ? 'ws-presence-online' : 'ws-presence-offline'
              }`}
              title={member.online ? 'Đang trực tuyến' : 'Ngoại tuyến'}
            />
          </div>
          <div className="ws-member-info">
            <span className="ws-member-name">{memberLabel}</span>
            <span className="ws-member-username">@{member.user.username}</span>
          </div>
          <span className={`ws-role-badge ws-role-${member.role}`}>
            {ROLE_LABELS[member.role]}
          </span>

          {canEditTargetRole && (
            <div
              className="ws-member-menu-anchor"
              ref={isMenuOpen ? memberMenuRef : undefined}
            >
              <button
                ref={(node) => {
                  if (node) {
                    memberTriggerRefs.current.set(member.userId, node)
                  } else {
                    memberTriggerRefs.current.delete(member.userId)
                  }
                }}
                type="button"
                className="ws-member-menu-trigger"
                disabled={Boolean(updatingRoleUserId)}
                onClick={(e) => toggleMemberMenu(member.userId, e)}
                aria-label={`Quản lý vai trò của ${memberLabel}`}
                aria-haspopup="menu"
                aria-expanded={isMenuOpen}
                title={isPendingRole ? 'Đang lưu...' : 'Quản lý vai trò'}
              >
                <MoreVerticalIcon width={16} height={16} />
              </button>

              {isMenuOpen && (
                <div
                  className={`ws-member-menu ${
                    memberMenu?.placement === 'above' ? 'ws-member-menu-above' : ''
                  }`}
                  role="menu"
                  aria-label={`Vai trò của ${memberLabel}`}
                  onKeyDown={handleMemberMenuKeyDown}
                >
                  {member.role === 'member' ? (
                    <button
                      type="button"
                      role="menuitem"
                      className="ws-member-menu-item"
                      disabled={Boolean(updatingRoleUserId)}
                      onClick={() => {
                        setMemberMenu(null)
                        onUpdateMemberRole?.(member, 'admin')
                      }}
                    >
                      {isPendingRole ? 'Đang lưu...' : 'Thăng lên Admin'}
                    </button>
                  ) : member.role === 'admin' ? (
                    <button
                      type="button"
                      role="menuitem"
                      className="ws-member-menu-item"
                      disabled={Boolean(updatingRoleUserId)}
                      onClick={() => {
                        setMemberMenu(null)
                        onUpdateMemberRole?.(member, 'member')
                      }}
                    >
                      {isPendingRole ? 'Đang lưu...' : 'Hạ xuống Member'}
                    </button>
                  ) : null}

                  <div className="ws-guild-menu-sep" role="separator" />

                  <button
                    type="button"
                    role="menuitem"
                    className="ws-member-menu-item ws-member-menu-danger"
                    disabled={Boolean(updatingRoleUserId)}
                    onClick={() => {
                      setMemberMenu(null)
                      onUpdateMemberRole?.(member, 'owner')
                    }}
                  >
                    Chuyển quyền Owner
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </li>
    )
  }

  function renderMemberContent() {
    if (isLoadingMembers) {
      return (
        <div className="ws-channel-skeleton-group" role="status" aria-live="polite">
          <span className="sr-only">Đang tải danh sách thành viên...</span>
          <div className="ws-skeleton-row" />
          <div className="ws-skeleton-row ws-skeleton-row-short" />
          <div className="ws-skeleton-row" />
        </div>
      )
    }

    if (membersError) {
      return (
        <div className="ws-sidebar-error" role="alert">
          <div className="ws-sidebar-error-msg">
            <AlertCircleIcon width={15} height={15} />
            <span>Không tải được danh sách thành viên.</span>
          </div>
          <button type="button" className="ws-sidebar-retry-btn" onClick={onRetryMembers}>
            <RefreshIcon width={14} height={14} />
            <span>Thử lại</span>
          </button>
        </div>
      )
    }

    if (members.length === 0) {
      return <p className="ws-member-loading">Chưa có thành viên nào.</p>
    }

    return (
      <div className="ws-member-groups">
        {roleUpdateError && (
          <p className="ws-member-role-error" role="alert">
            {roleUpdateError}
          </p>
        )}
        {onlineMembers.length > 0 && (
          <section aria-label="Thành viên đang trực tuyến">
            <h3 className="ws-member-group-heading">
              Trực tuyến ({onlineMembers.length})
            </h3>
            <ul className="ws-member-list">{onlineMembers.map(renderMemberItem)}</ul>
          </section>
        )}

        {offlineMembers.length > 0 && (
          <section aria-label="Thành viên ngoại tuyến">
            <h3 className="ws-member-group-heading">
              Ngoại tuyến ({offlineMembers.length})
            </h3>
            <ul className="ws-member-list">{offlineMembers.map(renderMemberItem)}</ul>
          </section>
        )}
      </div>
    )
  }

  if (isDmMode && !activeDm) {
    return (
      <main id="main-content" tabIndex={-1} className="ws-chat-area ws-chat-empty-state-wrap">
        {isMobileNavViewport && (
          <header className="ws-chat-header">
            <div className="ws-chat-header-left">
              <button
                ref={mobileNavTriggerRef}
                type="button"
                className="ws-mobile-nav-btn"
                onClick={onToggleMobileNav}
                aria-expanded={mobileNavOpen}
                aria-label="Mở danh sách tin nhắn trực tiếp"
              >
                <MenuIcon />
                <span>Tin nhắn</span>
              </button>
              <span className="ws-chat-channel-title">Tin nhắn trực tiếp</span>
            </div>
          </header>
        )}

        <div className="ws-chat-empty-state">
          <div className="ws-welcome-card">
            {dmsError ? (
              <>
                <div className="ws-welcome-error-head">
                  <AlertCircleIcon width={22} height={22} />
                  <h1 className="ws-welcome-title">Không tải được tin nhắn trực tiếp</h1>
                </div>
                <p className="ws-welcome-desc">
                  Đã xảy ra lỗi khi tải danh sách trò chuyện riêng tư của bạn. Vui lòng thử lại.
                </p>
                {onRetryDms && (
                  <div className="ws-welcome-actions">
                    <button type="button" className="ws-btn ws-btn-primary ws-btn-icon-text" onClick={onRetryDms}>
                      <RefreshIcon />
                      <span>Tải lại danh sách</span>
                    </button>
                  </div>
                )}
              </>
            ) : (
              <>
                <h1 className="ws-welcome-title">
                  {isLoadingDms ? 'Đang tải tin nhắn trực tiếp...' : 'Chưa có cuộc trò chuyện nào'}
                </h1>
                <p className="ws-welcome-desc">
                  {isLoadingDms
                    ? 'Đang đồng bộ danh sách cuộc trò chuyện 1-1 của bạn.'
                    : 'Tìm một người bạn theo username để bắt đầu nhắn tin riêng tư ngay trong thời gian thực.'}
                </p>
                {!isLoadingDms && onOpenStartDm && (
                  <div className="ws-welcome-actions">
                    <button type="button" className="ws-btn ws-btn-primary" onClick={onOpenStartDm}>
                      Bắt đầu cuộc trò chuyện
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      </main>
    )
  }

  if (!isDmMode && !activeGuild) {
    return (
      <main id="main-content" tabIndex={-1} className="ws-chat-area ws-chat-empty-state-wrap">
        {isMobileNavViewport && (
          <header className="ws-chat-header">
            <div className="ws-chat-header-left">
              <button
                ref={mobileNavTriggerRef}
                type="button"
                className="ws-mobile-nav-btn"
                onClick={onToggleMobileNav}
                aria-expanded={mobileNavOpen}
                aria-label="Mở danh sách server và kênh"
              >
                <MenuIcon />
                <span>Kênh</span>
              </button>
              <span className="ws-chat-channel-title">Lumiflux</span>
            </div>
          </header>
        )}

        <div className="ws-chat-empty-state">
          <div className="ws-welcome-card">
            {guildsError ? (
              <>
                <div className="ws-welcome-error-head">
                  <AlertCircleIcon width={22} height={22} />
                  <h1 className="ws-welcome-title">Không tải được danh sách server</h1>
                </div>
                <p className="ws-welcome-desc">
                  Đã xảy ra lỗi khi đồng bộ không gian làm việc của bạn. Vui lòng kiểm tra kết nối
                  và thử tải lại.
                </p>
                <div className="ws-welcome-actions">
                  <button type="button" className="ws-btn ws-btn-primary ws-btn-icon-text" onClick={onRetryGuilds}>
                    <RefreshIcon />
                    <span>Tải lại server</span>
                  </button>
                </div>
              </>
            ) : (
              <>
                <h1 className="ws-welcome-title">
                  {isLoadingGuilds ? 'Đang tải không gian làm việc...' : 'Chào mừng đến với Lumiflux'}
                </h1>
                <p className="ws-welcome-desc">
                  {isLoadingGuilds
                    ? 'Đang đồng bộ danh sách máy chủ và kênh của bạn.'
                    : 'Bạn chưa tham gia server nào. Hãy tạo server mới hoặc nhập mã mời để bắt đầu trò chuyện cùng nhóm.'}
                </p>
                {!isLoadingGuilds && (
                  <div className="ws-welcome-actions">
                    <button type="button" className="ws-btn ws-btn-primary" onClick={onOpenCreateServer}>
                      Tạo server mới
                    </button>
                    <button type="button" className="ws-btn ws-btn-success" onClick={onOpenJoinServer}>
                      Tham gia bằng mã mời
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      </main>
    )
  }

  const connectionLabel =
    gatewayStatus === 'connecting'
      ? 'Đang kết nối...'
      : gatewayStatus === 'reconnecting'
        ? 'Đang kết nối lại'
        : gatewayStatus === 'disconnected'
          ? 'Ngoại tuyến'
          : null

  const dmDisplayLabel = activeDm ? activeDm.peer.displayName || activeDm.peer.username : ''
  const headerTitle = isDmMode
    ? dmDisplayLabel
    : activeChannel
      ? activeChannel.name
      : activeGuild?.name ?? 'Lumiflux'
  const listGuildLabel = isDmMode ? dmDisplayLabel : activeGuild?.name ?? 'Lumiflux'

  return (
    <main id="main-content" tabIndex={-1} className="ws-chat-area">
      <header className="ws-chat-header">
        <div className="ws-chat-header-left">
          {isMobileNavViewport ? (
            <button
              ref={mobileNavTriggerRef}
              type="button"
              className="ws-mobile-nav-btn"
              onClick={onToggleMobileNav}
              aria-expanded={mobileNavOpen}
              aria-label={isDmMode ? 'Mở danh sách tin nhắn trực tiếp' : 'Mở danh sách server và kênh'}
            >
              <MenuIcon />
              <span>{isDmMode ? 'Tin nhắn' : 'Kênh'}</span>
            </button>
          ) : (
            <button
              type="button"
              className="ws-header-btn ws-header-icon-only"
              onClick={onToggleSidebar}
              aria-expanded={!sidebarCollapsed}
              title={sidebarCollapsed ? 'Hiện thanh bên' : 'Thu gọn thanh bên'}
              aria-label={sidebarCollapsed ? 'Hiện thanh bên' : 'Thu gọn thanh bên'}
            >
              <PanelLeftIcon />
            </button>
          )}

          {isDmMode ? (
            activeDm ? (
              <div className="ws-dm-header-avatar" aria-hidden="true">
                <Avatar
                  src={activeDm.peer.avatarUrl}
                  label={dmDisplayLabel}
                  alt={dmDisplayLabel}
                  size={26}
                  className="ws-user-avatar-img"
                />
              </div>
            ) : (
              <span className="ws-dm-header-at" aria-hidden="true">
                @
              </span>
            )
          ) : isVoiceChannel ? (
            <Volume2Icon className="ws-chat-header-hash" width={18} height={18} />
          ) : (
            <HashIcon className="ws-chat-header-hash" />
          )}

          <h1 className="ws-chat-channel-title">{headerTitle}</h1>

          {isDmMode && activeDm ? (
            <>
              <span className="ws-chat-topic-sep" aria-hidden="true" />
              <p className="ws-chat-topic" title={`@${activeDm.peer.username}`}>
                @{activeDm.peer.username}
              </p>
            </>
          ) : (
            activeChannel?.topic && (
              <>
                <span className="ws-chat-topic-sep" aria-hidden="true" />
                <p className="ws-chat-topic" title={activeChannel.topic}>
                  {activeChannel.topic}
                </p>
              </>
            )
          )}
        </div>

        <div className="ws-chat-header-actions">
          {connectionLabel && (
            <span className="ws-gateway-status" role="status">
              {connectionLabel}
            </span>
          )}

          {!isDmMode && (
            <>
              <button
                type="button"
                className="ws-header-btn"
                onClick={onOpenSearch}
                title="Tìm kiếm tin nhắn (Ctrl+K)"
                aria-label="Tìm kiếm tin nhắn"
              >
                <SearchIcon />
                <span className="ws-header-btn-label">Tìm kiếm</span>
              </button>

              <button
                type="button"
                className="ws-header-btn"
                onClick={onOpenInvite}
                title="Tạo mã mời"
                aria-label="Mời bạn bè"
              >
                <UserPlusIcon />
                <span className="ws-header-btn-label">Mời bạn bè</span>
              </button>

              <button
                ref={membersTriggerRef}
                type="button"
                className={`ws-header-btn ${isMembersVisible ? 'ws-header-btn-active' : ''}`}
                onClick={onToggleMembers}
                aria-pressed={isMembersVisible}
                aria-expanded={isMembersVisible}
                title="Ẩn hoặc hiện danh sách thành viên"
                aria-label={`Thành viên (${members.length})`}
              >
                <UsersIcon />
                <span className="ws-header-btn-label">Thành viên ({members.length})</span>
              </button>
            </>
          )}
        </div>
      </header>

      <div className="ws-chat-body-split">
        <section
          className="ws-chat-content"
          aria-label={
            isDmMode
              ? 'Khung nội dung tin nhắn trực tiếp'
              : isVoiceChannel
                ? 'Khung phòng thoại'
                : 'Khung nội dung kênh'
          }
        >
          {!activeChannel ? (
            <div className="ws-channel-placeholder">
              <h2>Server chưa có kênh nào</h2>
              <p>
                {canManageChannels
                  ? 'Hãy tạo kênh văn bản đầu tiên để các thành viên có thể giao tiếp.'
                  : 'Vui lòng chờ Owner hoặc Admin tạo kênh trong server này.'}
              </p>
              {canManageChannels && (
                <button
                  type="button"
                  className="ws-btn ws-btn-primary ws-btn-icon-text"
                  onClick={onOpenCreateChannel}
                >
                  <PlusIcon width={16} height={16} />
                  <span>Tạo kênh văn bản</span>
                </button>
              )}
            </div>
          ) : isVoiceChannel ? (
            <VoiceStageView
              channel={activeChannel}
              guild={activeGuild}
              currentUser={currentUser}
            />
          ) : (
            <>
              <MessageList
                key={activeChannel.id}
                guildName={listGuildLabel}
                channel={activeChannel}
                dmPeerAvatarUrl={isDmMode ? activeDm?.peer.avatarUrl ?? null : null}
                currentUser={currentUser}
                role={role}
                messages={chat.messages}
                isLoading={chat.isLoading}
                isError={chat.isError}
                error={chat.error}
                hasNextPage={chat.hasNextPage}
                isFetchingNextPage={chat.isFetchingNextPage}
                onFetchNextPage={chat.fetchNextPage}
                onRetryLoad={chat.refetch}
                onRetrySend={chat.retryMessage}
                onDismissFailed={chat.dismissFailedMessage}
                onReplyMessage={(msg) => {
                  if (activeChannelId) {
                    setReplyState({ channelId: activeChannelId, message: msg })
                  }
                }}
                onEditMessage={chat.editMessage}
                onDeleteMessage={chat.deleteMessage}
                onToggleReaction={chat.toggleReaction}
                isDeleting={chat.isDeleting}
                onOpenEditChannel={onOpenEditChannel}
                onFocusComposer={() => composerInputRef.current?.focus()}
                highlightMessageId={highlightMessageId}
              />

              <div className="chat-typing-slot" aria-live="polite">
                {typingText && (
                  <div className="chat-typing-bar">
                    <span>{typingText}</span>
                  </div>
                )}
              </div>

              <MessageComposer
                key={`composer-${activeChannel.id}`}
                channelId={activeChannel.id}
                channelName={activeChannel.name}
                isDm={isDmMode}
                inputRef={composerInputRef}
                replyTarget={activeReplyTarget}
                onCancelReply={() => setReplyState(null)}
                onSendMessage={chat.sendMessage}
                onTyping={() => {
                  gatewayClient.send({
                    t: 'TYPING_START',
                    d: { channelId: activeChannel.id },
                  })
                }}
              />
            </>
          )}
        </section>

        {!isDmMode && isMembersVisible && isWideDesktop && (
          <aside className="ws-member-panel" aria-label="Danh sách thành viên server">
            <h2 className="ws-member-heading">Thành viên ({members.length})</h2>
            {renderMemberContent()}
          </aside>
        )}

        {!isDmMode && isMembersVisible && !isWideDesktop && (
          <>
            <div
              className="ws-drawer-backdrop"
              role="presentation"
              onMouseDown={onCloseMembersDrawer}
            />
            <aside
              className="ws-member-panel ws-member-drawer"
              aria-label="Danh sách thành viên server"
            >
              <div className="ws-drawer-header">
                <h2 className="ws-member-heading">Thành viên ({members.length})</h2>
                <button
                  type="button"
                  className="ws-mobile-close-btn"
                  onClick={onCloseMembersDrawer}
                  aria-label="Đóng danh sách thành viên"
                >
                  <CloseIcon />
                </button>
              </div>
              {renderMemberContent()}
            </aside>
          </>
        )}
      </div>
    </main>
  )
}
