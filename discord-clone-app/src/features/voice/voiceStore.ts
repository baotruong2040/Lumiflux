import { create } from 'zustand'
import type { ICEServerConfig, VoiceState } from '../../core/api'

export type VoiceConnectionStatus = 'idle' | 'joining' | 'connected' | 'reconnecting' | 'error'

export interface VoiceInputDevice {
  deviceId: string
  label: string
}

export interface VoicePeerConnectionInfo {
  connectionState: RTCPeerConnectionState | 'new'
  iceConnectionState: RTCIceConnectionState | 'new'
  hasRemoteAudio: boolean
}

export interface VoiceStoreState {
  gatewaySessionId: string | null
  voiceStatesByGuild: Record<string, Record<string, VoiceState>>
  speakingByUser: Record<string, boolean>
  iceServers: ICEServerConfig[]
  connectionState: VoiceConnectionStatus
  activeGuildId: string | null
  activeChannelId: string | null
  activeChannelName: string | null
  activeSessionId: string | null
  selfMute: boolean
  selfDeaf: boolean
  listenOnly: boolean
  micError: string | null
  selectedInputDeviceId: string | null
  inputDevices: VoiceInputDevice[]
  peerStates: Record<string, VoicePeerConnectionInfo>
  peerVolumes: Record<string, number>

  setGatewaySessionId: (sessionId: string | null) => void
  hydrateGuildVoiceStates: (
    guildId: string,
    states: VoiceState[],
    iceServers?: ICEServerConfig[],
  ) => void
  applyVoiceStateUpdate: (
    guildId: string,
    userId: string,
    channelId: string | null,
    state: VoiceState | null,
  ) => void
  setUserSpeaking: (userId: string, speaking: boolean) => void
  setConnectionMeta: (
    partial: Partial<
      Pick<
        VoiceStoreState,
        | 'connectionState'
        | 'activeGuildId'
        | 'activeChannelId'
        | 'activeChannelName'
        | 'activeSessionId'
        | 'selfMute'
        | 'selfDeaf'
        | 'listenOnly'
        | 'micError'
        | 'selectedInputDeviceId'
        | 'inputDevices'
        | 'iceServers'
      >
    >,
  ) => void
  setPeerState: (userId: string, info: VoicePeerConnectionInfo) => void
  removePeerState: (userId: string) => void
  setPeerVolume: (userId: string, volume: number) => void
  clearChannel: (guildId: string, channelId: string) => void
  clearGuild: (guildId: string) => void
  resetSession: () => void
  clearAll: () => void
}

export function clampPeerVolume(volume: number): number {
  if (!Number.isFinite(volume)) return 100
  return Math.max(0, Math.min(200, Math.round(volume)))
}

export const useVoiceStore = create<VoiceStoreState>((set) => ({
  gatewaySessionId: null,
  voiceStatesByGuild: {},
  speakingByUser: {},
  iceServers: [],
  connectionState: 'idle',
  activeGuildId: null,
  activeChannelId: null,
  activeChannelName: null,
  activeSessionId: null,
  selfMute: false,
  selfDeaf: false,
  listenOnly: false,
  micError: null,
  selectedInputDeviceId: null,
  inputDevices: [],
  peerStates: {},
  peerVolumes: {},

  setGatewaySessionId: (sessionId) => set({ gatewaySessionId: sessionId }),

  hydrateGuildVoiceStates: (guildId, states, iceServers) =>
    set((prev) => {
      const nextGuildMap: Record<string, VoiceState> = {}
      for (const st of states) {
        nextGuildMap[st.userId] = st
      }
      const nextSpeaking = { ...prev.speakingByUser }
      const existingGuildMap = prev.voiceStatesByGuild[guildId]
      if (existingGuildMap) {
        for (const oldUserId of Object.keys(existingGuildMap)) {
          if (!nextGuildMap[oldUserId]) {
            delete nextSpeaking[oldUserId]
          }
        }
      }
      return {
        voiceStatesByGuild: {
          ...prev.voiceStatesByGuild,
          [guildId]: nextGuildMap,
        },
        speakingByUser: nextSpeaking,
        iceServers: iceServers && iceServers.length > 0 ? iceServers : prev.iceServers,
      }
    }),

  applyVoiceStateUpdate: (guildId, userId, channelId, state) =>
    set((prev) => {
      const currentGuildMap = prev.voiceStatesByGuild[guildId] ?? {}
      const nextGuildMap = { ...currentGuildMap }
      const nextSpeaking = { ...prev.speakingByUser }

      if (!channelId || !state) {
        delete nextGuildMap[userId]
        delete nextSpeaking[userId]
      } else {
        const oldChannelId = nextGuildMap[userId]?.channelId
        nextGuildMap[userId] = state
        if ((oldChannelId && oldChannelId !== channelId) || state.selfMute || state.selfDeaf) {
          delete nextSpeaking[userId]
        }
      }

      return {
        voiceStatesByGuild: {
          ...prev.voiceStatesByGuild,
          [guildId]: nextGuildMap,
        },
        speakingByUser: nextSpeaking,
      }
    }),

  setUserSpeaking: (userId, speaking) =>
    set((prev) => {
      const current = Boolean(prev.speakingByUser[userId])
      if (current === speaking) {
        return prev
      }
      const nextSpeaking = { ...prev.speakingByUser }
      if (speaking) {
        nextSpeaking[userId] = true
      } else {
        delete nextSpeaking[userId]
      }
      return { speakingByUser: nextSpeaking }
    }),

  setConnectionMeta: (partial) => set(partial),

  setPeerState: (userId, info) =>
    set((prev) => ({
      peerStates: {
        ...prev.peerStates,
        [userId]: info,
      },
    })),

  removePeerState: (userId) =>
    set((prev) => {
      if (!prev.peerStates[userId]) return prev
      const next = { ...prev.peerStates }
      delete next[userId]
      return { peerStates: next }
    }),

  setPeerVolume: (userId, volume) =>
    set((prev) => ({
      peerVolumes: {
        ...prev.peerVolumes,
        [userId]: clampPeerVolume(volume),
      },
    })),

  clearChannel: (guildId, channelId) =>
    set((prev) => {
      const guildMap = prev.voiceStatesByGuild[guildId]
      if (!guildMap) return prev
      const nextGuildMap: Record<string, VoiceState> = {}
      const nextSpeaking = { ...prev.speakingByUser }
      let changed = false
      for (const [uid, st] of Object.entries(guildMap)) {
        if (st.channelId === channelId) {
          delete nextSpeaking[uid]
          changed = true
        } else {
          nextGuildMap[uid] = st
        }
      }
      if (!changed) return prev
      return {
        voiceStatesByGuild: {
          ...prev.voiceStatesByGuild,
          [guildId]: nextGuildMap,
        },
        speakingByUser: nextSpeaking,
      }
    }),

  clearGuild: (guildId) =>
    set((prev) => {
      const guildMap = prev.voiceStatesByGuild[guildId]
      if (!guildMap) return prev
      const nextGuilds = { ...prev.voiceStatesByGuild }
      delete nextGuilds[guildId]
      const nextSpeaking = { ...prev.speakingByUser }
      for (const uid of Object.keys(guildMap)) {
        delete nextSpeaking[uid]
      }
      return {
        voiceStatesByGuild: nextGuilds,
        speakingByUser: nextSpeaking,
      }
    }),

  resetSession: () =>
    set({
      connectionState: 'idle',
      activeGuildId: null,
      activeChannelId: null,
      activeChannelName: null,
      activeSessionId: null,
      listenOnly: false,
      micError: null,
      peerStates: {},
    }),

  clearAll: () =>
    set({
      gatewaySessionId: null,
      voiceStatesByGuild: {},
      speakingByUser: {},
      iceServers: [],
      connectionState: 'idle',
      activeGuildId: null,
      activeChannelId: null,
      activeChannelName: null,
      activeSessionId: null,
      selfMute: false,
      selfDeaf: false,
      listenOnly: false,
      micError: null,
      selectedInputDeviceId: null,
      inputDevices: [],
      peerStates: {},
      peerVolumes: {},
    }),
}))
