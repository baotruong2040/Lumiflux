import { useEffect, useRef, useState } from 'react'
import type { KeyboardEvent as ReactKeyboardEvent } from 'react'
import type { Channel, Guild, GuildRole, User, VoiceState } from '../../../core/api'
import { isTauriRuntime } from '../../../core/platform'
import { useThemeStore } from '../../../theme/themeStore'
import { VoiceConnectionBar } from '../../voice/components/VoiceConnectionBar'
import { useVoiceStore } from '../../voice/voiceStore'
import { getInitials } from '../utils/workspaceHelpers'
import {
  AlertCircleIcon,
  ChevronDownIcon,
  CloseIcon,
  EditIcon,
  HashIcon,
  HeadphoneOffIcon,
  LogOutIcon,
  MicOffIcon,
  MoonIcon,
  PlusIcon,
  RefreshIcon,
  SettingsIcon,
  SunIcon,
  TrashIcon,
  UserPlusIcon,
  Volume2Icon,
} from './Icons'

const EMPTY_VOICE_MAP: Record<string, VoiceState> = {}

export interface ChannelSidebarProps {
  user: User | null
  activeGuild: Guild | null
  role: GuildRole | null
  channels: Channel[]
  activeChannelId: string | null
  isLoadingChannels: boolean
  channelsError: boolean
  onRetryChannels: () => void
  onSelectChannel: (channel: Channel) => void
  onOpenCreateChannel: (defaultType?: 0 | 1) => void
  onOpenEditChannel: (channel: Channel) => void
  onOpenDeleteChannel: (channel: Channel) => void
  onOpenInvite: () => void
  onOpenEditServer: () => void
  onOpenLeaveServer: () => void
  onOpenDeleteServer: () => void
  onOpenSettings: () => void
  onOpenVoiceStage: (guildId: string, channelId: string) => void
  onLogout: () => void
  onCloseMobileNav?: () => void
}

export function ChannelSidebar({
  user,
  activeGuild,
  role,
  channels,
  activeChannelId,
  isLoadingChannels,
  channelsError,
  onRetryChannels,
  onSelectChannel,
  onOpenCreateChannel,
  onOpenEditChannel,
  onOpenDeleteChannel,
  onOpenInvite,
  onOpenEditServer,
  onOpenLeaveServer,
  onOpenDeleteServer,
  onOpenSettings,
  onOpenVoiceStage,
  onLogout,
  onCloseMobileNav,
}: ChannelSidebarProps) {
  const [menuGuildId, setMenuGuildId] = useState<string | null>(null)
  const menuWrapRef = useRef<HTMLDivElement | null>(null)
  const menuTriggerRef = useRef<HTMLButtonElement | null>(null)
  const menuListRef = useRef<HTMLDivElement | null>(null)

  const theme = useThemeStore((s) => s.theme)
  const customTheme = useThemeStore((s) => s.customTheme)
  const toggleTheme = useThemeStore((s) => s.toggleTheme)
  const isLight = theme === 'lumiflux-light' || (theme === 'custom' && customTheme?.base === 'light')

  const menuOpen = Boolean(activeGuild && menuGuildId === activeGuild.id)
  const canManageChannels = role === 'owner' || role === 'admin'
  const isOwner = role === 'owner'
  const platformLabel = isTauriRuntime() ? 'Desktop' : 'Web'

  const guildVoiceMap = useVoiceStore((s) =>
    activeGuild ? (s.voiceStatesByGuild[activeGuild.id] ?? EMPTY_VOICE_MAP) : EMPTY_VOICE_MAP,
  )
  const speakingByUser = useVoiceStore((s) => s.speakingByUser)
  const activeVoiceChannelId = useVoiceStore((s) => s.activeChannelId)
  const voiceConnectionState = useVoiceStore((s) => s.connectionState)

  const textChannels = channels.filter((c) => c.type !== 1)
  const voiceChannels = channels.filter((c) => c.type === 1)
  const voiceOccupantsByChannel = new Map<string, VoiceState[]>()
  for (const occ of Object.values(guildVoiceMap)) {
    const list = voiceOccupantsByChannel.get(occ.channelId) ?? []
    list.push(occ)
    voiceOccupantsByChannel.set(occ.channelId, list)
  }
  for (const list of voiceOccupantsByChannel.values()) {
    list.sort((a, b) => a.joinedAt.localeCompare(b.joinedAt) || a.userId.localeCompare(b.userId))
  }

  useEffect(() => {
    if (!menuOpen) return

    const firstItem = menuListRef.current?.querySelector<HTMLButtonElement>('[role="menuitem"]')
    firstItem?.focus()

    function handleClickOutside(e: MouseEvent) {
      if (menuWrapRef.current && !menuWrapRef.current.contains(e.target as Node)) {
        setMenuGuildId(null)
      }
    }

    function handleEscape(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        setMenuGuildId(null)
        menuTriggerRef.current?.focus()
      }
    }

    window.addEventListener('mousedown', handleClickOutside)
    window.addEventListener('keydown', handleEscape)
    return () => {
      window.removeEventListener('mousedown', handleClickOutside)
      window.removeEventListener('keydown', handleEscape)
    }
  }, [menuOpen])

  function handleMenuKeyDown(e: ReactKeyboardEvent<HTMLDivElement>) {
    if (!menuListRef.current) return
    const items = Array.from(menuListRef.current.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'))
    if (items.length === 0) return

    const currentIndex = items.findIndex((item) => item === document.activeElement)
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      const next = items[(currentIndex + 1) % items.length]
      next?.focus()
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      const prev = items[(currentIndex - 1 + items.length) % items.length]
      prev?.focus()
    }
  }

  return (
    <aside className="ws-channel-sidebar" aria-label="Thanh bên kênh">
      <div className="ws-guild-header-wrap" ref={menuWrapRef}>
        <div className="ws-guild-header-row">
          {activeGuild ? (
            <button
              ref={menuTriggerRef}
              type="button"
              className="ws-guild-header"
              onClick={() => setMenuGuildId((prev) => (prev === activeGuild.id ? null : activeGuild.id))}
              aria-expanded={menuOpen}
              aria-haspopup="menu"
            >
              <span className="ws-guild-header-name">{activeGuild.name}</span>
              <ChevronDownIcon className={`ws-guild-chevron ${menuOpen ? 'ws-guild-chevron-open' : ''}`} />
            </button>
          ) : (
            <div className="ws-guild-header ws-guild-header-empty">
              <span className="ws-guild-header-name">Lumiflux</span>
            </div>
          )}

          {onCloseMobileNav && (
            <button
              type="button"
              className="ws-mobile-close-btn"
              onClick={onCloseMobileNav}
              aria-label="Đóng thanh điều hướng"
            >
              <CloseIcon />
            </button>
          )}
        </div>

        {menuOpen && activeGuild && (
          <div
            ref={menuListRef}
            className="ws-guild-menu"
            role="menu"
            onKeyDown={handleMenuKeyDown}
          >
            <button
              type="button"
              className="ws-guild-menu-item ws-guild-menu-accent"
              role="menuitem"
              onClick={() => {
                setMenuGuildId(null)
                onOpenInvite()
              }}
            >
              <span>Mời mọi người</span>
              <UserPlusIcon />
            </button>

            {canManageChannels && (
              <button
                type="button"
                className="ws-guild-menu-item"
                role="menuitem"
                onClick={() => {
                  setMenuGuildId(null)
                  onOpenCreateChannel()
                }}
              >
                <span>Tạo kênh mới</span>
                <PlusIcon width={16} height={16} />
              </button>
            )}

            {isOwner && (
              <button
                type="button"
                className="ws-guild-menu-item"
                role="menuitem"
                onClick={() => {
                  setMenuGuildId(null)
                  onOpenEditServer()
                }}
              >
                <span>Chỉnh sửa server</span>
                <SettingsIcon />
              </button>
            )}

            <div className="ws-guild-menu-sep" role="separator" />

            {isOwner ? (
              <button
                type="button"
                className="ws-guild-menu-item ws-guild-menu-danger"
                role="menuitem"
                onClick={() => {
                  setMenuGuildId(null)
                  onOpenDeleteServer()
                }}
              >
                <span>Xóa server</span>
                <TrashIcon />
              </button>
            ) : (
              <button
                type="button"
                className="ws-guild-menu-item ws-guild-menu-danger"
                role="menuitem"
                onClick={() => {
                  setMenuGuildId(null)
                  onOpenLeaveServer()
                }}
              >
                <span>Rời server</span>
                <LogOutIcon />
              </button>
            )}
          </div>
        )}
      </div>

      <div className="ws-channel-scroll">
        {!activeGuild ? (
          <div className="ws-channel-empty-hint">
            <p>Hãy tạo hoặc tham gia một server ở thanh bên trái để bắt đầu.</p>
          </div>
        ) : (
          <>
            <section className="ws-channel-group" aria-label="Danh sách kênh văn bản">
              <div className="ws-channel-group-header">
                <span>Kênh văn bản</span>
                {canManageChannels && (
                  <button
                    type="button"
                    className="ws-channel-add-btn"
                    onClick={() => onOpenCreateChannel(0)}
                    title="Tạo kênh văn bản"
                    aria-label="Tạo kênh văn bản"
                  >
                    <PlusIcon width={16} height={16} />
                  </button>
                )}
              </div>

              {isLoadingChannels ? (
                <div className="ws-channel-skeleton-group" role="status" aria-live="polite">
                  <span className="sr-only">Đang tải danh sách kênh...</span>
                  <div className="ws-skeleton-row" />
                  <div className="ws-skeleton-row ws-skeleton-row-short" />
                  <div className="ws-skeleton-row" />
                </div>
              ) : channelsError ? (
                <div className="ws-sidebar-error" role="alert">
                  <div className="ws-sidebar-error-msg">
                    <AlertCircleIcon width={15} height={15} />
                    <span>Không tải được danh sách kênh.</span>
                  </div>
                  <button
                    type="button"
                    className="ws-sidebar-retry-btn"
                    onClick={onRetryChannels}
                  >
                    <RefreshIcon width={14} height={14} />
                    <span>Thử lại</span>
                  </button>
                </div>
              ) : textChannels.length === 0 ? (
                <div className="ws-channel-empty-hint">
                  <p>Server này chưa có kênh văn bản nào.</p>
                </div>
              ) : (
                <ul className="ws-channel-list">
                  {textChannels.map((channel) => {
                    const isActive = channel.id === activeChannelId
                    return (
                      <li
                        key={channel.id}
                        className={`ws-channel-row ${isActive ? 'ws-channel-row-active' : ''}`}
                      >
                        <button
                          type="button"
                          className="ws-channel-btn"
                          onClick={() => onSelectChannel(channel)}
                          aria-current={isActive ? 'page' : undefined}
                        >
                          <HashIcon className="ws-channel-hash" width={16} height={16} />
                          <span className="ws-channel-name">{channel.name}</span>
                        </button>

                        {canManageChannels && (
                          <div className="ws-channel-actions">
                            <button
                              type="button"
                              className="ws-channel-icon-btn"
                              onClick={() => onOpenEditChannel(channel)}
                              title={`Sửa kênh #${channel.name}`}
                              aria-label={`Sửa kênh #${channel.name}`}
                            >
                              <EditIcon />
                            </button>
                            <button
                              type="button"
                              className="ws-channel-icon-btn ws-channel-icon-btn-danger"
                              onClick={() => onOpenDeleteChannel(channel)}
                              title={`Xóa kênh #${channel.name}`}
                              aria-label={`Xóa kênh #${channel.name}`}
                            >
                              <TrashIcon />
                            </button>
                          </div>
                        )}
                      </li>
                    )
                  })}
                </ul>
              )}
            </section>

            {!isLoadingChannels && !channelsError && (
              <section
                className="ws-channel-group ws-voice-section-gap"
                aria-label="Danh sách kênh thoại"
              >
                <div className="ws-channel-group-header">
                  <span>Kênh thoại</span>
                  {canManageChannels && (
                    <button
                      type="button"
                      className="ws-channel-add-btn"
                      onClick={() => onOpenCreateChannel(1)}
                      title="Tạo kênh thoại"
                      aria-label="Tạo kênh thoại"
                    >
                      <PlusIcon width={16} height={16} />
                    </button>
                  )}
                </div>

                {voiceChannels.length === 0 ? (
                  <div className="ws-channel-empty-hint">
                    <p>Chưa có kênh thoại nào.</p>
                  </div>
                ) : (
                  <ul className="ws-channel-list">
                    {voiceChannels.map((channel) => {
                      const isActive = channel.id === activeChannelId
                      const isConnectedHere =
                        activeVoiceChannelId === channel.id && voiceConnectionState !== 'idle'
                      const occupants = voiceOccupantsByChannel.get(channel.id) ?? []

                      return (
                        <li key={channel.id} className="ws-voice-channel-wrap">
                          <div
                            className={`ws-channel-row ${isActive ? 'ws-channel-row-active' : ''} ${
                              isConnectedHere ? 'ws-voice-row-connected' : ''
                            }`}
                          >
                            <button
                              type="button"
                              className="ws-channel-btn"
                              onClick={() => onSelectChannel(channel)}
                              aria-current={isActive ? 'page' : undefined}
                            >
                              <Volume2Icon className="ws-channel-hash" width={16} height={16} />
                              <span className="ws-channel-name">{channel.name}</span>
                              {occupants.length > 0 && (
                                <span
                                  className="ws-voice-count-badge"
                                  aria-label={`${occupants.length} người đang nói chuyện`}
                                >
                                  {occupants.length}
                                </span>
                              )}
                            </button>

                            {canManageChannels && (
                              <div className="ws-channel-actions">
                                <button
                                  type="button"
                                  className="ws-channel-icon-btn"
                                  onClick={() => onOpenEditChannel(channel)}
                                  title={`Sửa kênh thoại ${channel.name}`}
                                  aria-label={`Sửa kênh thoại ${channel.name}`}
                                >
                                  <EditIcon />
                                </button>
                                <button
                                  type="button"
                                  className="ws-channel-icon-btn ws-channel-icon-btn-danger"
                                  onClick={() => onOpenDeleteChannel(channel)}
                                  title={`Xóa kênh thoại ${channel.name}`}
                                  aria-label={`Xóa kênh thoại ${channel.name}`}
                                >
                                  <TrashIcon />
                                </button>
                              </div>
                            )}
                          </div>

                          {occupants.length > 0 && (
                            <ul className="ws-voice-occupants" aria-label={`Thành viên trong ${channel.name}`}>
                              {occupants.map((occ) => {
                                const isSpeaking =
                                  Boolean(speakingByUser[occ.userId]) && !occ.selfMute && !occ.selfDeaf
                                return (
                                  <li
                                    key={occ.userId}
                                    className={`ws-voice-occupant ${isSpeaking ? 'ws-voice-occupant-speaking' : ''}`}
                                  >
                                    <span className="ws-voice-occupant-main">
                                      <span
                                        className={`ws-voice-occupant-avatar ${
                                          isSpeaking ? 'ws-voice-speaking-ring' : ''
                                        }`}
                                      >
                                        {occ.avatarUrl ? (
                                          <img
                                            src={occ.avatarUrl}
                                            alt={occ.displayName}
                                            width={22}
                                            height={22}
                                          />
                                        ) : (
                                          <span>{getInitials(occ.displayName || occ.username)}</span>
                                        )}
                                      </span>
                                      <span className="ws-voice-occupant-name">{occ.displayName}</span>
                                    </span>

                                    {(occ.selfMute || occ.selfDeaf) && (
                                      <span className="ws-voice-occupant-flags" aria-hidden="true">
                                        {occ.selfMute && <MicOffIcon width={12} height={12} />}
                                        {occ.selfDeaf && <HeadphoneOffIcon width={12} height={12} />}
                                      </span>
                                    )}
                                  </li>
                                )
                              })}
                            </ul>
                          )}
                        </li>
                      )
                    })}
                  </ul>
                )}
              </section>
            )}
          </>
        )}
      </div>

      <VoiceConnectionBar onOpenVoiceStage={onOpenVoiceStage} />

      <footer className="ws-user-panel">
        <div className="ws-user-meta">
          <div className="ws-user-avatar" aria-hidden="true">
            {user?.avatarUrl ? (
              <img
                src={user.avatarUrl}
                alt={user.displayName}
                width={34}
                height={34}
                className="ws-user-avatar-img"
              />
            ) : (
              <span>{getInitials(user?.displayName ?? user?.username ?? 'U')}</span>
            )}
            <span className="ws-presence-dot ws-presence-online" />
          </div>
          <div className="ws-user-names">
            <span className="ws-user-display">{user?.displayName ?? 'Người dùng'}</span>
            <span className="ws-user-sub">
              @{user?.username ?? 'unknown'} · {platformLabel}
            </span>
          </div>
        </div>

        <div className="ws-user-controls">
          <button
            type="button"
            className="ws-user-icon-btn"
            onClick={onOpenSettings}
            title="Cài đặt ứng dụng"
            aria-label="Cài đặt ứng dụng"
          >
            <SettingsIcon />
          </button>

          <button
            type="button"
            className="ws-user-icon-btn"
            onClick={toggleTheme}
            aria-pressed={isLight}
            title={isLight ? 'Chuyển sang giao diện tối' : 'Chuyển sang giao diện sáng'}
            aria-label={isLight ? 'Chuyển sang giao diện tối' : 'Chuyển sang giao diện sáng'}
          >
            {isLight ? <MoonIcon /> : <SunIcon />}
          </button>

          <button
            type="button"
            className="ws-user-icon-btn ws-logout-btn"
            onClick={onLogout}
            title="Đăng xuất"
            aria-label="Đăng xuất"
          >
            <LogOutIcon />
          </button>
        </div>
      </footer>
    </aside>
  )
}
