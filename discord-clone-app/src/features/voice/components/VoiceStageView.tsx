import { useMemo } from 'react'
import type { Channel, Guild, User, VoiceState } from '../../../core/api'
import {
  AlertCircleIcon,
  HeadphoneOffIcon,
  HeadphonesIcon,
  MicIcon,
  MicOffIcon,
  PhoneOffIcon,
  SlidersIcon,
  Volume2Icon,
} from '../../workspace/components/Icons'
import { getInitials } from '../../workspace/utils/workspaceHelpers'
import { voiceManager } from '../VoiceManager'
import { useVoiceStore } from '../voiceStore'
import './VoiceStyles.css'

const EMPTY_GUILD_VOICE_STATES: Record<string, VoiceState> = {}

export interface VoiceStageViewProps {
  channel: Channel
  guild: Guild | null
  currentUser: User | null
}

export function VoiceStageView({ channel, guild, currentUser }: VoiceStageViewProps) {
  const guildStatesMap = useVoiceStore((s) =>
    channel.guildId ? (s.voiceStatesByGuild[channel.guildId] ?? EMPTY_GUILD_VOICE_STATES) : EMPTY_GUILD_VOICE_STATES,
  )
  const speakingByUser = useVoiceStore((s) => s.speakingByUser)
  const connectionState = useVoiceStore((s) => s.connectionState)
  const activeChannelId = useVoiceStore((s) => s.activeChannelId)
  const selfMute = useVoiceStore((s) => s.selfMute)
  const selfDeaf = useVoiceStore((s) => s.selfDeaf)
  const listenOnly = useVoiceStore((s) => s.listenOnly)
  const micError = useVoiceStore((s) => s.micError)
  const inputDevices = useVoiceStore((s) => s.inputDevices)
  const selectedInputDeviceId = useVoiceStore((s) => s.selectedInputDeviceId)
  const peerStates = useVoiceStore((s) => s.peerStates)
  const peerVolumes = useVoiceStore((s) => s.peerVolumes)

  const participants = useMemo(() => {
    return Object.values(guildStatesMap)
      .filter((st) => st.channelId === channel.id)
      .sort((a, b) => a.joinedAt.localeCompare(b.joinedAt) || a.userId.localeCompare(b.userId))
  }, [guildStatesMap, channel.id])

  const isInThisChannel = activeChannelId === channel.id && connectionState !== 'idle'
  const isJoiningThis = activeChannelId === channel.id && connectionState === 'joining'
  const isInOtherVoice = Boolean(activeChannelId && activeChannelId !== channel.id && connectionState !== 'idle')

  function handleJoinChannel() {
    if (!guild || !currentUser) return
    void voiceManager.join(guild.id, channel.id, channel.name, currentUser.id)
  }

  function formatPeerStatus(userId: string): string {
    if (currentUser && userId === currentUser.id) {
      return connectionState === 'connected' ? 'Đã kết nối' : 'Đang kết nối'
    }
    const info = peerStates[userId]
    if (!info) return 'Đang chờ WebRTC'
    if (info.connectionState === 'connected') return 'Âm thanh P2P'
    if (info.connectionState === 'failed' || info.connectionState === 'disconnected') {
      return 'Mất kết nối P2P'
    }
    return 'Đang thiết lập'
  }

  return (
    <div className="ws-voice-stage">
      <div className="ws-voice-stage-top">
        <div className="ws-voice-stage-summary">
          <div className="ws-voice-stage-meta">
            <span
              className={`ws-voice-stage-pill ${isInThisChannel ? 'ws-voice-stage-pill-live' : ''}`}
            >
              <Volume2Icon width={14} height={14} />
              <span>{participants.length} người trong phòng</span>
            </span>

            {isInThisChannel && listenOnly && (
              <span className="ws-voice-stage-pill ws-voice-stage-pill-listen">
                Chế độ chỉ nghe
              </span>
            )}
          </div>

          {isInThisChannel && inputDevices.length > 0 && (
            <div className="ws-voice-device-wrap">
              <label className="ws-voice-device-label" htmlFor="voice-input-device">
                Thiết bị thu:
              </label>
              <select
                id="voice-input-device"
                className="ws-voice-device-select"
                aria-label="Thiết bị micro đầu vào"
                value={selectedInputDeviceId ?? ''}
                onChange={(e) => {
                  void voiceManager.switchInputDevice(e.target.value)
                }}
              >
                <option value="">Mặc định hệ thống</option>
                {inputDevices.map((dev) => (
                  <option key={dev.deviceId} value={dev.deviceId}>
                    {dev.label}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        {isInThisChannel && micError && (
          <div className="ws-alert ws-alert-danger" role="status">
            <AlertCircleIcon />
            <span>{micError}</span>
          </div>
        )}
      </div>

      {participants.length === 0 ? (
        <div className="ws-voice-empty">
          <Volume2Icon width={32} height={32} />
          <h2>Chưa có ai trong {channel.name}</h2>
          <p>
            {isInOtherVoice
              ? 'Bạn đang ở một kênh thoại khác. Chuyển sang phòng này để trò chuyện trực tiếp.'
              : 'Tham gia phòng thoại để bắt đầu cuộc trò chuyện âm thanh trực tiếp với các thành viên trong server.'}
          </p>
          {!isInThisChannel && (
            <button
              type="button"
              className="ws-voice-stage-action-btn ws-voice-stage-action-primary"
              onClick={handleJoinChannel}
              disabled={!guild || !currentUser || isJoiningThis}
            >
              <Volume2Icon width={16} height={16} />
              <span>{isInOtherVoice ? 'Chuyển sang kênh này' : 'Tham gia kênh thoại'}</span>
            </button>
          )}
        </div>
      ) : (
        <div className="ws-voice-grid" role="list" aria-label="Thành viên đang trong phòng thoại">
          {participants.map((p) => {
            const isSelf = Boolean(currentUser && p.userId === currentUser.id)
            const isSpeaking = Boolean(speakingByUser[p.userId]) && !p.selfMute && !p.selfDeaf
            const peerVol = peerVolumes[p.userId] ?? 100
            const peerInfo = peerStates[p.userId]
            const statusText = formatPeerStatus(p.userId)
            const isP2pConnected = isSelf
              ? connectionState === 'connected'
              : peerInfo?.connectionState === 'connected'

            return (
              <article
                key={p.userId}
                role="listitem"
                className={`ws-voice-card ${isSpeaking ? 'ws-voice-card-speaking' : ''}`}
              >
                <div className="ws-voice-card-body">
                  <div
                    className={`ws-voice-card-avatar ${isSpeaking ? 'ws-voice-speaking-ring' : ''}`}
                  >
                    {p.avatarUrl ? (
                      <img src={p.avatarUrl} alt={p.displayName} width={52} height={52} />
                    ) : (
                      <span>{getInitials(p.displayName || p.username)}</span>
                    )}
                  </div>

                  <div className="ws-voice-card-info">
                    <span className="ws-voice-card-name">
                      {p.displayName}
                      {isSelf ? ' (Bạn)' : ''}
                    </span>
                    <span className="ws-voice-card-handle">@{p.username}</span>

                    <div className="ws-voice-card-status">
                      {isInThisChannel && (
                        <span
                          className={`ws-voice-badge ${isP2pConnected ? 'ws-voice-badge-connected' : ''}`}
                        >
                          {statusText}
                        </span>
                      )}
                      {p.selfMute && (
                        <span className="ws-voice-badge ws-voice-badge-muted">
                          <MicOffIcon width={12} height={12} />
                          <span>Tắt mic</span>
                        </span>
                      )}
                      {p.selfDeaf && (
                        <span className="ws-voice-badge ws-voice-badge-muted">
                          <HeadphoneOffIcon width={12} height={12} />
                          <span>Tắt loa</span>
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                {isInThisChannel && !isSelf && (
                  <div className="ws-voice-volume-row">
                    <SlidersIcon width={14} height={14} />
                    <input
                      type="range"
                      min={0}
                      max={200}
                      step={5}
                      value={peerVol}
                      className="ws-voice-volume-slider"
                      aria-label={`Âm lượng của ${p.displayName}`}
                      onChange={(e) => {
                        voiceManager.setPeerVolume(p.userId, Number(e.target.value))
                      }}
                    />
                    <span className="ws-voice-volume-label">{peerVol}%</span>
                  </div>
                )}
              </article>
            )
          })}
        </div>
      )}

      <div className="ws-voice-stage-dock">
        {!isInThisChannel ? (
          <button
            type="button"
            className="ws-voice-stage-action-btn ws-voice-stage-action-primary"
            onClick={handleJoinChannel}
            disabled={!guild || !currentUser || isJoiningThis}
          >
            <Volume2Icon width={16} height={16} />
            <span>
              {isJoiningThis
                ? 'Đang kết nối...'
                : isInOtherVoice
                  ? 'Chuyển sang kênh này'
                  : 'Tham gia kênh thoại'}
            </span>
          </button>
        ) : (
          <>
            <button
              type="button"
              className={`ws-voice-stage-action-btn ${selfMute ? 'ws-voice-stage-action-muted' : ''}`}
              onClick={() => voiceManager.toggleMute()}
              disabled={listenOnly}
              aria-pressed={selfMute}
            >
              {selfMute ? <MicOffIcon width={16} height={16} /> : <MicIcon width={16} height={16} />}
              <span>{listenOnly ? 'Chỉ nghe' : selfMute ? 'Bật micro' : 'Tắt micro'}</span>
            </button>

            <button
              type="button"
              className={`ws-voice-stage-action-btn ${selfDeaf ? 'ws-voice-stage-action-muted' : ''}`}
              onClick={() => voiceManager.toggleDeafen()}
              aria-pressed={selfDeaf}
            >
              {selfDeaf ? (
                <HeadphoneOffIcon width={16} height={16} />
              ) : (
                <HeadphonesIcon width={16} height={16} />
              )}
              <span>{selfDeaf ? 'Bật âm thanh' : 'Tắt tiếng'}</span>
            </button>

            <button
              type="button"
              className="ws-voice-stage-action-btn ws-voice-stage-action-danger"
              onClick={() => voiceManager.leave({ sendFrame: true })}
            >
              <PhoneOffIcon width={16} height={16} />
              <span>Ngắt kết nối</span>
            </button>
          </>
        )}
      </div>
    </div>
  )
}
