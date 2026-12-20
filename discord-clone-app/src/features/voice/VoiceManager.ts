import type { ICEServerConfig, VoiceJoinResult, VoiceSignalEvent, VoiceState } from '../../core/api'
import { gatewayClient } from '../../core/gateway'
import type { GatewayOutboundFrame } from '../../core/gateway'
import { playSoundCue } from '../../core/platform'
import type { SoundCue } from '../../core/platform'
import { useNotificationStore } from '../notifications/notificationStore'
import { clampPeerVolume, useVoiceStore } from './voiceStore'
import type { VoiceInputDevice } from './voiceStore'

const DEFAULT_ICE_SERVERS: ICEServerConfig[] = [{ urls: ['stun:stun.l.google.com:19302'] }]

export interface PeerDiagnostics {
  userId: string
  sessionId: string
  connectionState: RTCPeerConnectionState | 'new'
  iceConnectionState: RTCIceConnectionState | 'new'
  signalingState: RTCSignalingState
  packetsSent: number
  packetsReceived: number
  bytesSent: number
  bytesReceived: number
}

export interface VoiceDiagnosticsSnapshot {
  connectionState: string
  guildId: string | null
  channelId: string | null
  sessionId: string | null
  selfMute: boolean
  selfDeaf: boolean
  listenOnly: boolean
  peers: PeerDiagnostics[]
}

export interface VoiceManagerDeps {
  sendFrame?: (frame: GatewayOutboundFrame) => void
  createPeerConnection?: (config: RTCConfiguration) => RTCPeerConnection
  getUserMedia?: ((constraints: MediaStreamConstraints) => Promise<MediaStream>) | null
  enumerateDevices?: (() => Promise<MediaDeviceInfo[]>) | null
  playSound?: ((cue: SoundCue) => void) | null
}

interface ManagedPeer {
  userId: string
  sessionId: string
  pc: RTCPeerConnection
  polite: boolean
  makingOffer: boolean
  ignoreOffer: boolean
  isSettingRemoteAnswerPending: boolean
  pendingCandidates: RTCIceCandidateInit[]
  remoteStream: MediaStream | null
  audioEl: HTMLAudioElement | null
}

export function isPolitePeer(selfUserId: string, peerUserId: string): boolean {
  return selfUserId < peerUserId
}

function buildIceConfiguration(servers: ICEServerConfig[]): RTCConfiguration {
  const effective = servers.length > 0 ? servers : DEFAULT_ICE_SERVERS
  return {
    iceServers: effective.map((srv) => ({
      urls: srv.urls,
      ...(srv.username ? { username: srv.username } : {}),
      ...(srv.credential ? { credential: srv.credential } : {}),
    })),
  }
}

export class VoiceManager {
  private readonly sendFrame: (frame: GatewayOutboundFrame) => void
  private readonly createPeerConnection: (config: RTCConfiguration) => RTCPeerConnection
  private readonly getUserMediaFn: ((constraints: MediaStreamConstraints) => Promise<MediaStream>) | null
  private readonly enumerateDevicesFn: (() => Promise<MediaDeviceInfo[]>) | null
  private readonly playSoundFn: (cue: SoundCue) => void

  private selfUserId: string | null = null
  private localStream: MediaStream | null = null
  private peers = new Map<string, ManagedPeer>()
  private audioRack: HTMLDivElement | null = null
  private audioContext: AudioContext | null = null
  private analyser: AnalyserNode | null = null
  private vadSource: MediaStreamAudioSourceNode | null = null
  private vadTimer: number | null = null
  private lastSpokenAt = 0
  private localSpeaking = false
  private joinNonce = 0

  constructor(deps: VoiceManagerDeps = {}) {
    this.sendFrame = deps.sendFrame ?? ((frame) => gatewayClient.send(frame))
    this.createPeerConnection =
      deps.createPeerConnection ?? ((config) => new RTCPeerConnection(config))
    if (deps.getUserMedia !== undefined) {
      this.getUserMediaFn = deps.getUserMedia
    } else if (typeof navigator !== 'undefined' && navigator.mediaDevices?.getUserMedia) {
      this.getUserMediaFn = (constraints) => navigator.mediaDevices.getUserMedia(constraints)
    } else {
      this.getUserMediaFn = null
    }
    if (deps.enumerateDevices !== undefined) {
      this.enumerateDevicesFn = deps.enumerateDevices
    } else if (typeof navigator !== 'undefined' && navigator.mediaDevices?.enumerateDevices) {
      this.enumerateDevicesFn = () => navigator.mediaDevices.enumerateDevices()
    } else {
      this.enumerateDevicesFn = null
    }
    if (deps.playSound !== undefined) {
      this.playSoundFn = deps.playSound ?? (() => {})
    } else {
      this.playSoundFn = (cue) => {
        if (useNotificationStore.getState().voiceSoundsEnabled) {
          playSoundCue(cue)
        }
      }
    }
  }

  async join(guildId: string, channelId: string, channelName: string, currentUserId: string): Promise<void> {
    const store = useVoiceStore.getState()
    if (
      store.activeChannelId === channelId &&
      (store.connectionState === 'joining' || store.connectionState === 'connected')
    ) {
      return
    }

    const nonce = ++this.joinNonce
    this.selfUserId = currentUserId
    this.teardownPeers()
    this.stopVad()

    const prevStream = this.localStream
    this.localStream = null
    if (prevStream) {
      this.stopStreamTracks(prevStream)
    }

    const targetDeviceId = store.selectedInputDeviceId
    let stream: MediaStream | null = null
    let listenOnly = false
    let micError: string | null = null

    if (this.getUserMediaFn) {
      try {
        stream = await this.getUserMediaFn({
          audio: targetDeviceId
            ? {
                deviceId: { exact: targetDeviceId },
                echoCancellation: true,
                noiseSuppression: true,
                autoGainControl: true,
              }
            : {
                echoCancellation: true,
                noiseSuppression: true,
                autoGainControl: true,
              },
          video: false,
        })
      } catch (err) {
        listenOnly = true
        micError = this.describeMicError(err)
      }
    } else {
      listenOnly = true
      micError = 'Trình duyệt hoặc môi trường hiện tại không hỗ trợ thu âm micro. Đang vào chế độ chỉ nghe.'
    }

    if (nonce !== this.joinNonce) {
      if (stream) this.stopStreamTracks(stream)
      return
    }

    const effectiveMute = listenOnly ? true : store.selfMute || store.selfDeaf
    const effectiveDeaf = store.selfDeaf

    if (stream) {
      for (const track of stream.getAudioTracks()) {
        track.enabled = !effectiveMute && !effectiveDeaf
      }
      this.localStream = stream
      this.startVad(stream)
      void this.refreshInputDevices()
    }

    store.setConnectionMeta({
      connectionState: 'joining',
      activeGuildId: guildId,
      activeChannelId: channelId,
      activeChannelName: channelName,
      activeSessionId: store.gatewaySessionId,
      selfMute: effectiveMute,
      selfDeaf: effectiveDeaf,
      listenOnly,
      micError,
    })

    this.sendFrame({
      t: 'VOICE_JOIN',
      d: {
        channelId,
        selfMute: effectiveMute,
        selfDeaf: effectiveDeaf,
      },
    })
  }

  onGatewayReady(sessionId: string | undefined, currentUserId: string | null): void {
    const store = useVoiceStore.getState()
    if (sessionId) {
      store.setGatewaySessionId(sessionId)
    }
    if (currentUserId) {
      this.selfUserId = currentUserId
    }
    if (store.activeChannelId && store.connectionState !== 'idle') {
      this.teardownPeers()
      store.setConnectionMeta({
        connectionState: 'reconnecting',
        activeSessionId: sessionId ?? store.gatewaySessionId,
      })
      this.sendFrame({
        t: 'VOICE_JOIN',
        d: {
          channelId: store.activeChannelId,
          selfMute: store.listenOnly ? true : store.selfMute,
          selfDeaf: store.selfDeaf,
        },
      })
    }
  }

  handleVoiceJoined(payload: VoiceJoinResult, currentUserId: string | null): void {
    const store = useVoiceStore.getState()
    const wasReconnecting =
      store.connectionState === 'reconnecting' && store.activeChannelId === payload.channelId
    if (currentUserId) {
      this.selfUserId = currentUserId
    }

    const activeMap: Record<string, VoiceState> = { ...(store.voiceStatesByGuild[payload.guildId] ?? {}) }
    for (const [uid, existing] of Object.entries(activeMap)) {
      if (existing.channelId === payload.channelId) {
        delete activeMap[uid]
      }
    }
    for (const p of payload.participants) {
      activeMap[p.userId] = p
    }
    activeMap[payload.selfState.userId] = payload.selfState

    useVoiceStore.setState((prev) => ({
      voiceStatesByGuild: {
        ...prev.voiceStatesByGuild,
        [payload.guildId]: activeMap,
      },
      iceServers: payload.iceServers.length > 0 ? payload.iceServers : prev.iceServers,
      connectionState: 'connected',
      activeGuildId: payload.guildId,
      activeChannelId: payload.channelId,
      activeSessionId: payload.sessionId,
      selfMute: payload.selfState.selfMute,
      selfDeaf: payload.selfState.selfDeaf,
    }))

    const selfId = this.selfUserId ?? payload.selfState.userId
    const remoteIds = new Set<string>()
    for (const participant of payload.participants) {
      if (participant.userId === selfId) continue
      remoteIds.add(participant.userId)
      this.ensurePeer(participant.userId, participant.sessionId, payload.channelId, selfId)
    }

    for (const existingPeerId of [...this.peers.keys()]) {
      if (!remoteIds.has(existingPeerId)) {
        this.closePeer(existingPeerId)
      }
    }

    if (!wasReconnecting) {
      this.playSoundFn('voice_join')
    }
  }

  handleVoiceStateUpdate(
    guildId: string,
    userId: string,
    channelId: string | null,
    state: VoiceState | null,
    currentUserId: string | null,
  ): void {
    if (currentUserId) {
      this.selfUserId = currentUserId
    }
    const store = useVoiceStore.getState()
    const prevChannelId = store.voiceStatesByGuild[guildId]?.[userId]?.channelId ?? null
    store.applyVoiceStateUpdate(guildId, userId, channelId, state)

    const selfId = this.selfUserId
    if (selfId && userId === selfId) {
      if (!channelId || !state) {
        if (store.activeGuildId === guildId) {
          this.leave({ sendFrame: false })
        }
        return
      }
      if (
        store.activeSessionId &&
        state.sessionId &&
        state.sessionId !== store.activeSessionId &&
        store.connectionState !== 'idle'
      ) {
        // Another browser tab or session took over voice ownership; release local media without sending VOICE_LEAVE.
        this.leave({ sendFrame: false })
      }
      return
    }

    const updatedStore = useVoiceStore.getState()
    const activeChannelId = updatedStore.activeChannelId
    if (!activeChannelId || !selfId) return

    if (prevChannelId !== activeChannelId && channelId === activeChannelId && state) {
      if (!updatedStore.selfDeaf) {
        this.playSoundFn('voice_peer_join')
      }
    } else if (prevChannelId === activeChannelId && channelId !== activeChannelId) {
      if (!updatedStore.selfDeaf) {
        this.playSoundFn('voice_peer_leave')
      }
    }

    if (channelId === activeChannelId && state) {
      this.ensurePeer(userId, state.sessionId, activeChannelId, selfId)
    } else {
      this.closePeer(userId)
    }
  }

  async handleSignal(signal: VoiceSignalEvent, currentUserId: string | null): Promise<void> {
    if (currentUserId) {
      this.selfUserId = currentUserId
    }
    const store = useVoiceStore.getState()
    const selfId = this.selfUserId
    if (!selfId || !store.activeChannelId || signal.channelId !== store.activeChannelId) {
      return
    }
    const currentSessionId = store.activeSessionId ?? store.gatewaySessionId
    if (signal.toSessionId && currentSessionId && signal.toSessionId !== currentSessionId) {
      return
    }

    const entry = this.ensurePeer(
      signal.fromUserId,
      signal.fromSessionId ?? '',
      signal.channelId,
      selfId,
    )
    const pc = entry.pc

    try {
      if (signal.type === 'offer' && signal.sdp) {
        const readyForOffer =
          !entry.makingOffer &&
          (pc.signalingState === 'stable' || entry.isSettingRemoteAnswerPending)
        const offerCollision = !readyForOffer
        entry.ignoreOffer = !entry.polite && offerCollision
        if (entry.ignoreOffer) {
          return
        }

        await pc.setRemoteDescription({ type: 'offer', sdp: signal.sdp })
        await this.flushPendingCandidates(entry)
        await pc.setLocalDescription()
        if (pc.localDescription?.sdp) {
          this.sendSignal(signal.channelId, signal.fromUserId, 'answer', pc.localDescription.sdp)
        }
        return
      }

      if (signal.type === 'answer' && signal.sdp) {
        entry.isSettingRemoteAnswerPending = true
        try {
          await pc.setRemoteDescription({ type: 'answer', sdp: signal.sdp })
          await this.flushPendingCandidates(entry)
        } finally {
          entry.isSettingRemoteAnswerPending = false
        }
        return
      }

      if (signal.type === 'candidate' && signal.candidate) {
        if (!pc.remoteDescription) {
          entry.pendingCandidates.push(signal.candidate)
          return
        }
        try {
          await pc.addIceCandidate(signal.candidate)
        } catch (err) {
          if (!entry.ignoreOffer) {
            throw err
          }
        }
      }
    } catch {
      // Ignore transient signaling race failures; subsequent negotiation recovers cleanly.
    }
  }

  toggleMute(): void {
    const store = useVoiceStore.getState()
    if (store.listenOnly) return
    const nextMute = !store.selfMute
    const nextDeaf = nextMute ? store.selfDeaf : false
    this.applyLocalAudioState(nextMute, nextDeaf)
  }

  toggleDeafen(): void {
    const store = useVoiceStore.getState()
    const nextDeaf = !store.selfDeaf
    const nextMute = nextDeaf ? true : store.listenOnly ? true : false
    this.applyLocalAudioState(nextMute, nextDeaf)
  }

  setPeerVolume(peerUserId: string, volume: number): void {
    const clamped = clampPeerVolume(volume)
    const store = useVoiceStore.getState()
    store.setPeerVolume(peerUserId, clamped)
    const entry = this.peers.get(peerUserId)
    if (entry?.audioEl) {
      entry.audioEl.muted = store.selfDeaf || clamped === 0
      entry.audioEl.volume = Math.min(1, clamped / 100)
    }
  }

  async switchInputDevice(deviceId: string): Promise<void> {
    const store = useVoiceStore.getState()
    store.setConnectionMeta({ selectedInputDeviceId: deviceId || null })
    if (!store.activeChannelId || !this.getUserMediaFn) return

    try {
      const nextStream = await this.getUserMediaFn({
        audio: deviceId
          ? {
              deviceId: { exact: deviceId },
              echoCancellation: true,
              noiseSuppression: true,
              autoGainControl: true,
            }
          : {
              echoCancellation: true,
              noiseSuppression: true,
              autoGainControl: true,
            },
        video: false,
      })

      const newTrack = nextStream.getAudioTracks()[0]
      if (!newTrack) {
        this.stopStreamTracks(nextStream)
        return
      }

      const wasListenOnly = store.listenOnly
      const effectiveMute = wasListenOnly ? false : store.selfMute
      newTrack.enabled = !effectiveMute && !store.selfDeaf

      const oldStream = this.localStream
      this.localStream = nextStream
      this.stopVad()
      this.startVad(nextStream)

      for (const entry of this.peers.values()) {
        const audioSender = entry.pc.getSenders().find((s) => s.track?.kind === 'audio')
        if (audioSender) {
          await audioSender.replaceTrack(newTrack)
        } else {
          const transceiver = entry.pc.getTransceivers().find((t) => t.receiver.track?.kind === 'audio')
          if (transceiver) {
            transceiver.direction = 'sendrecv'
            await transceiver.sender.replaceTrack(newTrack)
          } else {
            entry.pc.addTrack(newTrack, nextStream)
          }
        }
      }

      if (oldStream) {
        this.stopStreamTracks(oldStream)
      }

      store.setConnectionMeta({
        listenOnly: false,
        micError: null,
        selfMute: effectiveMute,
      })
      if (wasListenOnly) {
        this.sendFrame({
          t: 'VOICE_STATE',
          d: { selfMute: effectiveMute, selfDeaf: store.selfDeaf },
        })
      }
      void this.refreshInputDevices()
    } catch (err) {
      store.setConnectionMeta({ micError: this.describeMicError(err) })
    }
  }

  leave(options: { sendFrame?: boolean } = {}): void {
    this.joinNonce++
    const sendLeave = options.sendFrame ?? true
    const store = useVoiceStore.getState()
    const channelId = store.activeChannelId
    const hadActiveChannel = Boolean(channelId)

    if (this.localSpeaking && channelId && sendLeave) {
      this.sendFrame({
        t: 'VOICE_SPEAKING',
        d: { channelId, speaking: false },
      })
    }
    this.localSpeaking = false
    this.stopVad()

    if (sendLeave && channelId) {
      this.sendFrame({ t: 'VOICE_LEAVE' })
    }

    this.teardownPeers()
    if (this.localStream) {
      this.stopStreamTracks(this.localStream)
      this.localStream = null
    }
    if (this.selfUserId) {
      store.setUserSpeaking(this.selfUserId, false)
    }
    store.resetSession()
    if (hadActiveChannel) {
      this.playSoundFn('voice_leave')
    }
  }

  async getDiagnostics(): Promise<VoiceDiagnosticsSnapshot> {
    const store = useVoiceStore.getState()
    const peerList: PeerDiagnostics[] = []

    for (const [uid, entry] of this.peers.entries()) {
      let packetsSent = 0
      let packetsReceived = 0
      let bytesSent = 0
      let bytesReceived = 0

      if (typeof entry.pc.getStats === 'function') {
        try {
          const stats = await entry.pc.getStats()
          stats.forEach((report) => {
            if (report.type === 'outbound-rtp' && report.kind === 'audio') {
              packetsSent += Number(report.packetsSent ?? 0)
              bytesSent += Number(report.bytesSent ?? 0)
            } else if (report.type === 'inbound-rtp' && report.kind === 'audio') {
              packetsReceived += Number(report.packetsReceived ?? 0)
              bytesReceived += Number(report.bytesReceived ?? 0)
            }
          })
        } catch {
          // Ignore getStats errors during teardown.
        }
      }

      peerList.push({
        userId: uid,
        sessionId: entry.sessionId,
        connectionState: entry.pc.connectionState,
        iceConnectionState: entry.pc.iceConnectionState,
        signalingState: entry.pc.signalingState,
        packetsSent,
        packetsReceived,
        bytesSent,
        bytesReceived,
      })
    }

    return {
      connectionState: store.connectionState,
      guildId: store.activeGuildId,
      channelId: store.activeChannelId,
      sessionId: store.activeSessionId,
      selfMute: store.selfMute,
      selfDeaf: store.selfDeaf,
      listenOnly: store.listenOnly,
      peers: peerList,
    }
  }

  private applyLocalAudioState(selfMute: boolean, selfDeaf: boolean): void {
    const store = useVoiceStore.getState()
    const effectiveMute = store.listenOnly ? true : selfMute || selfDeaf
    if (this.localStream) {
      for (const track of this.localStream.getAudioTracks()) {
        track.enabled = !effectiveMute && !selfDeaf
      }
    }
    if ((effectiveMute || selfDeaf) && this.localSpeaking && store.activeChannelId) {
      this.localSpeaking = false
      if (this.selfUserId) {
        store.setUserSpeaking(this.selfUserId, false)
      }
      this.sendFrame({
        t: 'VOICE_SPEAKING',
        d: { channelId: store.activeChannelId, speaking: false },
      })
    }
    for (const [peerId, entry] of this.peers.entries()) {
      if (entry.audioEl) {
        const vol = store.peerVolumes[peerId] ?? 100
        entry.audioEl.muted = selfDeaf || vol === 0
      }
    }
    store.setConnectionMeta({ selfMute: effectiveMute, selfDeaf })
    if (store.activeChannelId) {
      this.sendFrame({
        t: 'VOICE_STATE',
        d: { selfMute: effectiveMute, selfDeaf },
      })
    }
  }

  private ensurePeer(
    peerUserId: string,
    peerSessionId: string,
    channelId: string,
    selfUserId: string,
  ): ManagedPeer {
    const existing = this.peers.get(peerUserId)
    if (existing) {
      if (peerSessionId && !existing.sessionId) {
        existing.sessionId = peerSessionId
      }
      if (!peerSessionId || existing.sessionId === peerSessionId) {
        return existing
      }
      this.closePeer(peerUserId)
    }

    const store = useVoiceStore.getState()
    const pc = this.createPeerConnection(buildIceConfiguration(store.iceServers))
    const entry: ManagedPeer = {
      userId: peerUserId,
      sessionId: peerSessionId,
      pc,
      polite: isPolitePeer(selfUserId, peerUserId),
      makingOffer: false,
      ignoreOffer: false,
      isSettingRemoteAnswerPending: false,
      pendingCandidates: [],
      remoteStream: null,
      audioEl: null,
    }
    this.peers.set(peerUserId, entry)

    store.setPeerState(peerUserId, {
      connectionState: pc.connectionState ?? 'new',
      iceConnectionState: pc.iceConnectionState ?? 'new',
      hasRemoteAudio: false,
    })

    if (this.localStream && this.localStream.getAudioTracks().length > 0) {
      for (const track of this.localStream.getAudioTracks()) {
        pc.addTrack(track, this.localStream)
      }
    } else if (typeof pc.addTransceiver === 'function') {
      pc.addTransceiver('audio', { direction: 'recvonly' })
    }

    pc.onnegotiationneeded = () => {
      void this.handleNegotiationNeeded(entry, channelId)
    }

    pc.onicecandidate = (event) => {
      if (event.candidate) {
        const candJson =
          typeof event.candidate.toJSON === 'function'
            ? event.candidate.toJSON()
            : {
                candidate: event.candidate.candidate,
                sdpMid: event.candidate.sdpMid,
                sdpMLineIndex: event.candidate.sdpMLineIndex,
              }
        this.sendSignal(channelId, peerUserId, 'candidate', undefined, candJson)
      }
    }

    pc.ontrack = (event) => {
      const stream = event.streams[0] ?? (typeof MediaStream !== 'undefined' ? new MediaStream([event.track]) : null)
      entry.remoteStream = stream
      this.attachRemoteAudio(entry)
      useVoiceStore.getState().setPeerState(peerUserId, {
        connectionState: pc.connectionState,
        iceConnectionState: pc.iceConnectionState,
        hasRemoteAudio: true,
      })
    }

    const syncState = () => {
      if (this.peers.get(peerUserId) !== entry) return
      useVoiceStore.getState().setPeerState(peerUserId, {
        connectionState: pc.connectionState,
        iceConnectionState: pc.iceConnectionState,
        hasRemoteAudio: Boolean(entry.remoteStream),
      })
    }

    pc.onconnectionstatechange = syncState
    pc.oniceconnectionstatechange = syncState

    return entry
  }

  private async handleNegotiationNeeded(entry: ManagedPeer, channelId: string): Promise<void> {
    if (this.peers.get(entry.userId) !== entry) return
    try {
      entry.makingOffer = true
      await entry.pc.setLocalDescription()
      if (entry.pc.localDescription?.sdp) {
        this.sendSignal(channelId, entry.userId, 'offer', entry.pc.localDescription.sdp)
      }
    } catch {
      // Ignored; WebRTC negotiation retries if peer disconnects or resets.
    } finally {
      entry.makingOffer = false
    }
  }

  private async flushPendingCandidates(entry: ManagedPeer): Promise<void> {
    if (!entry.pc.remoteDescription || entry.pendingCandidates.length === 0) return
    const buffered = entry.pendingCandidates.splice(0, entry.pendingCandidates.length)
    for (const candidate of buffered) {
      try {
        await entry.pc.addIceCandidate(candidate)
      } catch {
        // Ignore stale candidates after renegotiation.
      }
    }
  }

  private attachRemoteAudio(entry: ManagedPeer): void {
    if (typeof document === 'undefined' || !entry.remoteStream) return
    const store = useVoiceStore.getState()
    if (!this.audioRack) {
      const rack = document.createElement('div')
      rack.setAttribute('data-lumiflux-voice-audio', 'true')
      rack.setAttribute('aria-hidden', 'true')
      rack.style.display = 'none'
      document.body.appendChild(rack)
      this.audioRack = rack
    }

    let el = entry.audioEl
    if (!el) {
      el = document.createElement('audio')
      el.autoplay = true
      el.setAttribute('playsinline', 'true')
      this.audioRack.appendChild(el)
      entry.audioEl = el
    }

    const vol = store.peerVolumes[entry.userId] ?? 100
    el.muted = store.selfDeaf || vol === 0
    el.volume = Math.min(1, vol / 100)
    el.srcObject = entry.remoteStream
    if (typeof el.play === 'function') {
      void el.play().catch(() => {
        // Autoplay restriction on background pages recovers when user interacts.
      })
    }
  }

  private closePeer(peerUserId: string): void {
    const entry = this.peers.get(peerUserId)
    if (!entry) return
    this.peers.delete(peerUserId)
    entry.pc.onnegotiationneeded = null
    entry.pc.onicecandidate = null
    entry.pc.ontrack = null
    entry.pc.onconnectionstatechange = null
    entry.pc.oniceconnectionstatechange = null
    try {
      entry.pc.close()
    } catch {
      // Ignore already closed RTCPeerConnection.
    }
    if (entry.audioEl) {
      entry.audioEl.srcObject = null
      entry.audioEl.remove()
      entry.audioEl = null
    }
    useVoiceStore.getState().removePeerState(peerUserId)
  }

  private teardownPeers(): void {
    for (const peerId of [...this.peers.keys()]) {
      this.closePeer(peerId)
    }
  }

  private sendSignal(
    channelId: string,
    targetUserId: string,
    type: 'offer' | 'answer' | 'candidate',
    sdp?: string,
    candidate?: RTCIceCandidateInit,
  ): void {
    this.sendFrame({
      t: 'VOICE_SIGNAL',
      d: {
        channelId,
        targetUserId,
        type,
        ...(sdp ? { sdp } : {}),
        ...(candidate ? { candidate } : {}),
      },
    })
  }

  private async refreshInputDevices(): Promise<void> {
    if (!this.enumerateDevicesFn) return
    try {
      const devices = await this.enumerateDevicesFn()
      const audioInputs: VoiceInputDevice[] = devices
        .filter((d) => d.kind === 'audioinput')
        .map((d, idx) => ({
          deviceId: d.deviceId,
          label: d.label.trim() || `Microphone ${idx + 1}`,
        }))
      useVoiceStore.getState().setConnectionMeta({ inputDevices: audioInputs })
    } catch {
      // Ignore device enumeration errors.
    }
  }

  private startVad(stream: MediaStream): void {
    if (typeof window === 'undefined' || typeof AudioContext === 'undefined') return
    try {
      const ctx = new AudioContext()
      const src = ctx.createMediaStreamSource(stream)
      const analyser = ctx.createAnalyser()
      analyser.fftSize = 256
      src.connect(analyser)
      this.audioContext = ctx
      this.vadSource = src
      this.analyser = analyser

      const samples = new Float32Array(analyser.fftSize)
      this.vadTimer = window.setInterval(() => {
        const store = useVoiceStore.getState()
        if (!store.activeChannelId || store.selfMute || store.selfDeaf || store.listenOnly) {
          if (this.localSpeaking && store.activeChannelId) {
            this.updateLocalSpeaking(false, store.activeChannelId)
          }
          return
        }
        analyser.getFloatTimeDomainData(samples)
        let sum = 0
        for (let i = 0; i < samples.length; i++) {
          sum += samples[i] * samples[i]
        }
        const rms = Math.sqrt(sum / samples.length)
        const now = Date.now()
        if (rms >= 0.025) {
          this.lastSpokenAt = now
          if (!this.localSpeaking) {
            this.updateLocalSpeaking(true, store.activeChannelId)
          }
        } else if (this.localSpeaking && rms < 0.014 && now - this.lastSpokenAt > 260) {
          this.updateLocalSpeaking(false, store.activeChannelId)
        }
      }, 100)
    } catch {
      // Ignore environments without Web Audio API support.
    }
  }

  private updateLocalSpeaking(speaking: boolean, channelId: string): void {
    this.localSpeaking = speaking
    if (this.selfUserId) {
      useVoiceStore.getState().setUserSpeaking(this.selfUserId, speaking)
    }
    this.sendFrame({
      t: 'VOICE_SPEAKING',
      d: { channelId, speaking },
    })
  }

  private stopVad(): void {
    if (this.vadTimer !== null && typeof window !== 'undefined') {
      window.clearInterval(this.vadTimer)
      this.vadTimer = null
    }
    try {
      this.vadSource?.disconnect()
      this.analyser?.disconnect()
    } catch {
      // Ignore disconnect errors.
    }
    this.vadSource = null
    this.analyser = null
    if (this.audioContext) {
      void this.audioContext.close().catch(() => {})
      this.audioContext = null
    }
  }

  private stopStreamTracks(stream: MediaStream): void {
    for (const track of stream.getTracks()) {
      track.stop()
    }
  }

  private describeMicError(err: unknown): string {
    if (err instanceof DOMException) {
      if (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError') {
        return 'Không có quyền truy cập micro. Đang kết nối ở chế độ chỉ nghe.'
      }
      if (err.name === 'NotFoundError' || err.name === 'DevicesNotFoundError') {
        return 'Không tìm thấy thiết bị micro. Đang kết nối ở chế độ chỉ nghe.'
      }
      if (err.name === 'NotReadableError' || err.name === 'TrackStartError') {
        return 'Micro đang được sử dụng bởi ứng dụng khác. Đang kết nối ở chế độ chỉ nghe.'
      }
    }
    return 'Không thể khởi tạo micro. Đang kết nối ở chế độ chỉ nghe.'
  }
}

export const voiceManager = new VoiceManager()

if (typeof window !== 'undefined') {
  ;(window as unknown as { __LUMIFLUX_VOICE_DEBUG__?: unknown }).__LUMIFLUX_VOICE_DEBUG__ = {
    getDiagnostics: () => voiceManager.getDiagnostics(),
  }
}
