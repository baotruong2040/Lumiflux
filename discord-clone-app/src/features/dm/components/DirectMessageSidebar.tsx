import type { DMChannel, User } from '../../../core/api'
import { isTauriRuntime } from '../../../core/platform'
import { useThemeStore } from '../../../theme/themeStore'
import { getInitials } from '../../workspace/utils/workspaceHelpers'
import { VoiceConnectionBar } from '../../voice/components/VoiceConnectionBar'
import {
  AlertCircleIcon,
  CloseIcon,
  LogOutIcon,
  MoonIcon,
  PlusIcon,
  RefreshIcon,
  SettingsIcon,
  SunIcon,
} from '../../workspace/components/Icons'

export interface DirectMessageSidebarProps {
  user: User | null
  dms: DMChannel[]
  activeChannelId: string | null
  unreadByChannel: Record<string, number>
  isLoadingDms: boolean
  dmsError: boolean
  onRetryDms: () => void
  onSelectDm: (channelId: string) => void
  onOpenStartDm: () => void
  onOpenSettings: () => void
  onOpenVoiceStage: (guildId: string, channelId: string) => void
  onLogout: () => void
  onCloseMobileNav?: () => void
}

export function DirectMessageSidebar({
  user,
  dms,
  activeChannelId,
  unreadByChannel,
  isLoadingDms,
  dmsError,
  onRetryDms,
  onSelectDm,
  onOpenStartDm,
  onOpenSettings,
  onOpenVoiceStage,
  onLogout,
  onCloseMobileNav,
}: DirectMessageSidebarProps) {
  const theme = useThemeStore((s) => s.theme)
  const customTheme = useThemeStore((s) => s.customTheme)
  const toggleTheme = useThemeStore((s) => s.toggleTheme)
  const isLight = theme === 'lumiflux-light' || (theme === 'custom' && customTheme?.base === 'light')
  const platformLabel = isTauriRuntime() ? 'Desktop' : 'Web'

  return (
    <aside className="ws-channel-sidebar" aria-label="Danh sách tin nhắn trực tiếp">
      <div className="ws-guild-header-wrap">
        <div className="ws-guild-header-row ws-dm-sidebar-head">
          <h2 className="ws-dm-sidebar-title">Tin nhắn trực tiếp</h2>

          <button
            type="button"
            className="ws-dm-head-add-btn"
            onClick={onOpenStartDm}
            title="Tin nhắn mới"
            aria-label="Tin nhắn mới"
          >
            <PlusIcon width={17} height={17} />
          </button>

          {onCloseMobileNav && (
            <button
              type="button"
              className="ws-mobile-close-btn"
              onClick={onCloseMobileNav}
              aria-label="Đóng điều hướng"
            >
              <CloseIcon />
            </button>
          )}
        </div>
      </div>

      <div className="ws-channel-scroll">
        <div className="ws-channel-group-header">
          <span>Cuộc trò chuyện</span>
        </div>

        {isLoadingDms ? (
          <div className="ws-channel-skeleton-group" role="status" aria-live="polite">
            <span className="sr-only">Đang tải danh sách tin nhắn trực tiếp...</span>
            <div className="ws-skeleton-row" />
            <div className="ws-skeleton-row ws-skeleton-row-short" />
            <div className="ws-skeleton-row" />
          </div>
        ) : dmsError ? (
          <div className="ws-sidebar-error" role="alert">
            <div className="ws-sidebar-error-msg">
              <AlertCircleIcon width={15} height={15} />
              <span>Không tải được danh sách tin nhắn trực tiếp.</span>
            </div>
            <button type="button" className="ws-sidebar-retry-btn" onClick={onRetryDms}>
              <RefreshIcon width={14} height={14} />
              <span>Thử lại</span>
            </button>
          </div>
        ) : dms.length === 0 ? (
          <div className="ws-channel-empty-hint ws-dm-empty-sidebar">
            <p>Chưa có cuộc trò chuyện trực tiếp nào.</p>
            <button type="button" className="ws-btn ws-btn-primary ws-dm-start-cta" onClick={onOpenStartDm}>
              <PlusIcon width={15} height={15} />
              <span>Bắt đầu DM</span>
            </button>
          </div>
        ) : (
          <ul className="ws-dm-list">
            {dms.map((dm) => {
              const isActive = dm.id === activeChannelId
              const unread = unreadByChannel[dm.id] ?? 0
              const peerLabel = dm.peer.displayName || dm.peer.username
              return (
                <li
                  key={dm.id}
                  className={`ws-dm-item ${isActive ? 'ws-dm-item-active' : ''}`}
                >
                  <button
                    type="button"
                    className="ws-dm-item-btn"
                    onClick={() => onSelectDm(dm.id)}
                    aria-current={isActive ? 'page' : undefined}
                  >
                    <span className="ws-dm-peer-avatar" aria-hidden="true">
                      {dm.peer.avatarUrl ? (
                        <img
                          src={dm.peer.avatarUrl}
                          alt={peerLabel}
                          width={32}
                          height={32}
                          className="ws-user-avatar-img"
                        />
                      ) : (
                        <span>{getInitials(peerLabel)}</span>
                      )}
                    </span>
                    <span className="ws-dm-peer-names">
                      <span className="ws-dm-peer-display">{peerLabel}</span>
                      <span className="ws-dm-peer-username">@{dm.peer.username}</span>
                    </span>
                    {unread > 0 && (
                      <span className="ws-dm-thread-badge" aria-label={`${unread} tin nhắn mới`}>
                        {unread > 99 ? '99+' : unread}
                      </span>
                    )}
                  </button>
                </li>
              )
            })}
          </ul>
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
