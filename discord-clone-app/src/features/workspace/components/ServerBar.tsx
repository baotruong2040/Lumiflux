import type { Guild } from '../../../core/api'
import { getInitials } from '../utils/workspaceHelpers'
import { InviteCodeIcon, MessageCircleIcon, PlusIcon } from './Icons'

export interface ServerBarProps {
  guilds: Guild[]
  activeGuildId: string | null
  isDmMode: boolean
  dmUnreadCount: number
  onSelectDms: () => void
  onSelectGuild: (guildId: string) => void
  onOpenCreateServer: () => void
  onOpenJoinServer: () => void
}

export function ServerBar({
  guilds,
  activeGuildId,
  isDmMode,
  dmUnreadCount,
  onSelectDms,
  onSelectGuild,
  onOpenCreateServer,
  onOpenJoinServer,
}: ServerBarProps) {
  const unreadLabel = dmUnreadCount > 99 ? '99+' : String(dmUnreadCount)

  return (
    <nav className="ws-server-bar" aria-label="Danh sách server và tin nhắn trực tiếp">
      <div className="ws-server-item">
        <span
          className={`ws-server-pill ${isDmMode ? 'ws-server-pill-active' : ''}`}
          aria-hidden="true"
        />
        <button
          type="button"
          className={`ws-server-btn ws-dm-nav-btn ${isDmMode ? 'ws-server-btn-active' : ''}`}
          onClick={onSelectDms}
          title="Tin nhắn trực tiếp (DM)"
          aria-label={
            dmUnreadCount > 0
              ? `Tin nhắn trực tiếp, ${dmUnreadCount} tin nhắn chưa đọc`
              : 'Tin nhắn trực tiếp'
          }
          aria-current={isDmMode ? 'page' : undefined}
          aria-pressed={isDmMode}
        >
          <MessageCircleIcon width={20} height={20} />
          {dmUnreadCount > 0 && (
            <span className="ws-dm-unread-badge" aria-hidden="true">
              {unreadLabel}
            </span>
          )}
        </button>
      </div>

      <div className="ws-server-divider" role="separator" />

      <div className="ws-server-list">
        {guilds.map((guild) => {
          const isActive = !isDmMode && guild.id === activeGuildId
          return (
            <div key={guild.id} className="ws-server-item">
              <span
                className={`ws-server-pill ${isActive ? 'ws-server-pill-active' : ''}`}
                aria-hidden="true"
              />
              <button
                type="button"
                className={`ws-server-btn ${isActive ? 'ws-server-btn-active' : ''}`}
                onClick={() => onSelectGuild(guild.id)}
                title={guild.name}
                aria-label={`Chọn server ${guild.name}`}
                aria-current={isActive ? 'true' : undefined}
                aria-pressed={isActive}
              >
                {guild.iconUrl ? (
                  <img
                    src={guild.iconUrl}
                    alt={guild.name}
                    width={44}
                    height={44}
                    className="ws-server-avatar"
                  />
                ) : (
                  <span>{getInitials(guild.name)}</span>
                )}
              </button>
            </div>
          )
        })}
      </div>

      <div className="ws-server-divider" role="separator" />

      <button
        type="button"
        className="ws-server-action ws-server-action-add"
        onClick={onOpenCreateServer}
        title="Tạo server mới"
        aria-label="Tạo server mới"
      >
        <PlusIcon width={20} height={20} />
      </button>

      <button
        type="button"
        className="ws-server-action ws-server-action-join"
        onClick={onOpenJoinServer}
        title="Tham gia server bằng mã mời"
        aria-label="Tham gia server bằng mã mời"
      >
        <InviteCodeIcon width={19} height={19} />
      </button>
    </nav>
  )
}
