import {
  HeadphoneOffIcon,
  HeadphonesIcon,
  MicIcon,
  MicOffIcon,
  PhoneOffIcon,
} from '../../workspace/components/Icons'
import { voiceManager } from '../VoiceManager'
import { useVoiceStore } from '../voiceStore'
import './VoiceStyles.css'

export interface VoiceConnectionBarProps {
  onOpenVoiceStage: (guildId: string, channelId: string) => void
}

export function VoiceConnectionBar({ onOpenVoiceStage }: VoiceConnectionBarProps) {
  const connectionState = useVoiceStore((s) => s.connectionState)
  const activeGuildId = useVoiceStore((s) => s.activeGuildId)
  const activeChannelId = useVoiceStore((s) => s.activeChannelId)
  const activeChannelName = useVoiceStore((s) => s.activeChannelName)
  const selfMute = useVoiceStore((s) => s.selfMute)
  const selfDeaf = useVoiceStore((s) => s.selfDeaf)
  const listenOnly = useVoiceStore((s) => s.listenOnly)

  if (connectionState === 'idle' || !activeGuildId || !activeChannelId) {
    return null
  }

  const isConnected = connectionState === 'connected'
  const statusText =
    connectionState === 'joining'
      ? 'Đang kết nối thoại...'
      : connectionState === 'reconnecting'
        ? 'Đang kết nối lại thoại...'
        : listenOnly
          ? 'Đã kết nối (Chỉ nghe)'
          : 'Đã kết nối thoại'

  return (
    <section className="ws-voice-bar" aria-label="Bảng điều khiển kết nối thoại">
      <div className="ws-voice-bar-head">
        <button
          type="button"
          className="ws-voice-bar-link"
          onClick={() => onOpenVoiceStage(activeGuildId, activeChannelId)}
          title={`Mở phòng thoại ${activeChannelName ?? 'Kênh thoại'}`}
        >
          <span
            className={`ws-voice-bar-status ${isConnected ? '' : 'ws-voice-bar-status-warn'}`}
          >
            {statusText}
          </span>
          <span className="ws-voice-bar-channel">
            {activeChannelName ?? 'Kênh thoại'}
          </span>
        </button>
      </div>

      <div className="ws-voice-bar-actions">
        <button
          type="button"
          className={`ws-voice-ctrl-btn ${selfMute ? 'ws-voice-ctrl-btn-active' : ''}`}
          onClick={() => voiceManager.toggleMute()}
          disabled={listenOnly}
          aria-pressed={selfMute}
          aria-label={listenOnly ? 'Micro không khả dụng' : selfMute ? 'Bật micro' : 'Tắt micro'}
          title={listenOnly ? 'Đang ở chế độ chỉ nghe' : selfMute ? 'Bật micro' : 'Tắt micro'}
        >
          {selfMute ? <MicOffIcon /> : <MicIcon />}
        </button>

        <button
          type="button"
          className={`ws-voice-ctrl-btn ${selfDeaf ? 'ws-voice-ctrl-btn-active' : ''}`}
          onClick={() => voiceManager.toggleDeafen()}
          aria-pressed={selfDeaf}
          aria-label={selfDeaf ? 'Bật âm thanh nghe' : 'Tắt tiếng tất cả'}
          title={selfDeaf ? 'Bật âm thanh nghe' : 'Tắt tiếng tất cả'}
        >
          {selfDeaf ? <HeadphoneOffIcon /> : <HeadphonesIcon />}
        </button>

        <button
          type="button"
          className="ws-voice-ctrl-btn ws-voice-ctrl-btn-danger"
          onClick={() => voiceManager.leave({ sendFrame: true })}
          aria-label="Ngắt kết nối thoại"
          title="Rời kênh thoại"
        >
          <PhoneOffIcon />
        </button>
      </div>
    </section>
  )
}
