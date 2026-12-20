import assert from 'node:assert/strict'
import test from 'node:test'
import { voiceApi } from '../src/core/api/index.ts'
import type { GatewayOutboundFrame } from '../src/core/gateway/index.ts'
import { parseGatewayFrame } from '../src/core/gateway/index.ts'
import type { SoundCue } from '../src/core/platform/index.ts'
import { isPolitePeer, VoiceManager } from '../src/features/voice/VoiceManager.ts'
import { clampPeerVolume, useVoiceStore } from '../src/features/voice/voiceStore.ts'

class MockMediaStream {
  readonly tracks: Array<{ kind: string; enabled: boolean; stopped: boolean; stop: () => void }>
  constructor() {
    const track = {
      kind: 'audio',
      enabled: true,
      stopped: false,
      stop() {
        this.stopped = true
      },
    }
    this.tracks = [track]
  }
  getAudioTracks() {
    return this.tracks
  }
  getTracks() {
    return this.tracks
  }
}

class MockPeerConnection {
  connectionState: RTCPeerConnectionState = 'new'
  iceConnectionState: RTCIceConnectionState = 'new'
  signalingState: RTCSignalingState = 'stable'
  localDescription: RTCSessionDescription | null = null
  remoteDescription: RTCSessionDescription | null = null
  onnegotiationneeded: ((ev: Event) => void) | null = null
  onicecandidate: ((ev: RTCPeerConnectionIceEvent) => void) | null = null
  ontrack: ((ev: RTCTrackEvent) => void) | null = null
  onconnectionstatechange: ((ev: Event) => void) | null = null
  oniceconnectionstatechange: ((ev: Event) => void) | null = null

  readonly addedTracks: unknown[] = []
  readonly transceivers: Array<{ direction: string; receiver: { track?: { kind: string } }; sender: { track?: { kind: string }; replaceTrack: (t: unknown) => Promise<void> } }> = []
  readonly addedCandidates: RTCIceCandidateInit[] = []
  closed = false

  constructor(readonly config: RTCConfiguration) {}

  addTrack(track: unknown): RTCRtpSender {
    this.addedTracks.push(track)
    return { track } as unknown as RTCRtpSender
  }

  addTransceiver(kind: string, init?: { direction?: string }): RTCRtpTransceiver {
    const t = {
      direction: init?.direction ?? 'sendrecv',
      receiver: { track: { kind } },
      sender: {
        track: undefined,
        async replaceTrack() {},
      },
    }
    this.transceivers.push(t)
    return t as unknown as RTCRtpTransceiver
  }

  getSenders(): RTCRtpSender[] {
    return this.addedTracks.map((t) => ({
      track: t as MediaStreamTrack,
      async replaceTrack() {},
    })) as unknown as RTCRtpSender[]
  }

  getTransceivers(): RTCRtpTransceiver[] {
    return this.transceivers as unknown as RTCRtpTransceiver[]
  }

  async setLocalDescription(desc?: RTCSessionDescriptionInit): Promise<void> {
    if (desc?.type && desc?.sdp) {
      this.localDescription = { type: desc.type, sdp: desc.sdp } as RTCSessionDescription
      return
    }
    if (this.remoteDescription?.type === 'offer') {
      this.localDescription = { type: 'answer', sdp: 'mock-answer-sdp' } as RTCSessionDescription
      this.signalingState = 'stable'
    } else {
      this.localDescription = { type: 'offer', sdp: 'mock-offer-sdp' } as RTCSessionDescription
      this.signalingState = 'have-local-offer'
    }
  }

  async setRemoteDescription(desc: RTCSessionDescriptionInit): Promise<void> {
    this.remoteDescription = {
      type: desc.type,
      sdp: desc.sdp ?? '',
    } as RTCSessionDescription
    if (desc.type === 'answer') {
      this.signalingState = 'stable'
    } else {
      this.signalingState = 'have-remote-offer'
    }
  }

  async addIceCandidate(candidate: RTCIceCandidateInit): Promise<void> {
    this.addedCandidates.push(candidate)
  }

  async getStats(): Promise<RTCStatsReport> {
    return new Map() as unknown as RTCStatsReport
  }

  close(): void {
    this.closed = true
    this.connectionState = 'closed'
  }
}

test('voice gateway Zod schemas validate READY.sessionId and all VOICE_* frames', () => {
  const ready = parseGatewayFrame(
    JSON.stringify({
      t: 'READY',
      d: { userId: 'u1', sessionId: 's1', guildIds: ['g1'], heartbeatIntervalMs: 25000 },
    }),
  )
  assert.ok(ready && ready.t === 'READY')
  assert.equal(ready.d.sessionId, 's1')

  const joined = parseGatewayFrame(
    JSON.stringify({
      t: 'VOICE_JOINED',
      d: {
        guildId: 'g1',
        channelId: 'c1',
        sessionId: 's1',
        selfState: {
          guildId: 'g1',
          channelId: 'c1',
          userId: 'u1',
          sessionId: 's1',
          username: 'alice',
          displayName: 'Alice',
          avatarUrl: null,
          selfMute: false,
          selfDeaf: false,
          joinedAt: '2026-12-16T00:00:00Z',
        },
        participants: [],
        iceServers: [{ urls: ['stun:stun.l.google.com:19302'] }],
      },
    }),
  )
  assert.ok(joined && joined.t === 'VOICE_JOINED')
  assert.equal(joined.d.iceServers[0].urls[0], 'stun:stun.l.google.com:19302')

  const leaveUpdate = parseGatewayFrame(
    JSON.stringify({
      t: 'VOICE_STATE_UPDATE',
      d: { guildId: 'g1', userId: 'u1', channelId: null, state: null },
    }),
  )
  assert.ok(leaveUpdate && leaveUpdate.t === 'VOICE_STATE_UPDATE')
  assert.equal(leaveUpdate.d.channelId, null)

  const speaking = parseGatewayFrame(
    JSON.stringify({
      t: 'VOICE_SPEAKING',
      d: { guildId: 'g1', channelId: 'c1', userId: 'u1', speaking: true },
    }),
  )
  assert.ok(speaking && speaking.t === 'VOICE_SPEAKING')
  assert.equal(speaking.d.speaking, true)

  const signal = parseGatewayFrame(
    JSON.stringify({
      t: 'VOICE_SIGNAL',
      d: {
        guildId: 'g1',
        channelId: 'c1',
        fromUserId: 'u1',
        toUserId: 'u2',
        toSessionId: 's2',
        type: 'offer',
        sdp: 'v=0...',
      },
    }),
  )
  assert.ok(signal && signal.t === 'VOICE_SIGNAL')
  assert.equal(signal.d.toSessionId, 's2')

  assert.equal(
    parseGatewayFrame(
      JSON.stringify({
        t: 'VOICE_SIGNAL',
        d: { guildId: 'g1', channelId: 'c1', fromUserId: 'u1', toUserId: 'u2', type: 'bad' },
      }),
    ),
    null,
  )
})

test('useVoiceStore manages guild states, mute-clears-speaking, clamping, and channel cleanup', () => {
  useVoiceStore.getState().clearAll()

  assert.equal(clampPeerVolume(-25), 0)
  assert.equal(clampPeerVolume(149.6), 150)
  assert.equal(clampPeerVolume(400), 200)

  const store = useVoiceStore.getState()
  store.hydrateGuildVoiceStates(
    'g1',
    [
      {
        guildId: 'g1',
        channelId: 'vc1',
        userId: 'u1',
        sessionId: 's1',
        username: 'alice',
        displayName: 'Alice',
        avatarUrl: null,
        selfMute: false,
        selfDeaf: false,
        joinedAt: '2026-12-16T00:00:00Z',
      },
    ],
    [{ urls: ['stun:stun.l.google.com:19302'] }],
  )

  useVoiceStore.getState().setUserSpeaking('u1', true)
  assert.equal(useVoiceStore.getState().speakingByUser.u1, true)

  useVoiceStore.getState().applyVoiceStateUpdate('g1', 'u1', 'vc1', {
    guildId: 'g1',
    channelId: 'vc1',
    userId: 'u1',
    sessionId: 's1',
    username: 'alice',
    displayName: 'Alice',
    avatarUrl: null,
    selfMute: true,
    selfDeaf: false,
    joinedAt: '2026-12-16T00:00:00Z',
  })
  assert.equal(useVoiceStore.getState().speakingByUser.u1, undefined)

  useVoiceStore.getState().clearChannel('g1', 'vc1')
  assert.deepEqual(useVoiceStore.getState().voiceStatesByGuild.g1, {})
  useVoiceStore.getState().clearAll()
})

test('VoiceManager handles Perfect Negotiation, ICE candidate queuing, multi-tab filtering, and listen-only fallback', async () => {
  useVoiceStore.getState().clearAll()
  assert.equal(isPolitePeer('0000-alice', '0000-bob'), true)
  assert.equal(isPolitePeer('0000-bob', '0000-alice'), false)

  const sentFrames: GatewayOutboundFrame[] = []
  const createdPCs: MockPeerConnection[] = []

  const manager = new VoiceManager({
    sendFrame: (frame) => sentFrames.push(frame),
    createPeerConnection: (cfg) => {
      const pc = new MockPeerConnection(cfg)
      createdPCs.push(pc)
      return pc as unknown as RTCPeerConnection
    },
    getUserMedia: async () => new MockMediaStream() as unknown as MediaStream,
    enumerateDevices: async () => [],
  })

  useVoiceStore.getState().setGatewaySessionId('sess-a1')
  await manager.join('g1', 'vc1', 'Voice Lounge', '0000-alice')

  const joinFrame = sentFrames.find((f) => f.t === 'VOICE_JOIN')
  assert.ok(joinFrame && joinFrame.t === 'VOICE_JOIN')
  assert.equal(joinFrame.d.channelId, 'vc1')

  manager.handleVoiceJoined(
    {
      guildId: 'g1',
      channelId: 'vc1',
      sessionId: 'sess-a1',
      selfState: {
        guildId: 'g1',
        channelId: 'vc1',
        userId: '0000-alice',
        sessionId: 'sess-a1',
        username: 'alice',
        displayName: 'Alice',
        avatarUrl: null,
        selfMute: false,
        selfDeaf: false,
        joinedAt: '2026-12-16T00:00:00Z',
      },
      participants: [
        {
          guildId: 'g1',
          channelId: 'vc1',
          userId: '0000-alice',
          sessionId: 'sess-a1',
          username: 'alice',
          displayName: 'Alice',
          avatarUrl: null,
          selfMute: false,
          selfDeaf: false,
          joinedAt: '2026-12-16T00:00:00Z',
        },
        {
          guildId: 'g1',
          channelId: 'vc1',
          userId: '0000-bob',
          sessionId: 'sess-b1',
          username: 'bob',
          displayName: 'Bob',
          avatarUrl: null,
          selfMute: false,
          selfDeaf: false,
          joinedAt: '2026-12-16T00:00:01Z',
        },
      ],
      iceServers: [{ urls: ['stun:stun.l.google.com:19302'] }],
    },
    '0000-alice',
  )

  assert.equal(createdPCs.length, 1)
  const pc = createdPCs[0]
  assert.equal(pc.addedTracks.length, 1)

  // Queue ICE candidate arriving before remoteDescription.
  await manager.handleSignal(
    {
      guildId: 'g1',
      channelId: 'vc1',
      fromUserId: '0000-bob',
      fromSessionId: 'sess-b1',
      toUserId: '0000-alice',
      toSessionId: 'sess-a1',
      type: 'candidate',
      candidate: { candidate: 'candidate:early', sdpMid: '0', sdpMLineIndex: 0 },
    },
    '0000-alice',
  )
  assert.equal(pc.addedCandidates.length, 0)

  // Ignore signal directed to another browser tab sessionId.
  await manager.handleSignal(
    {
      guildId: 'g1',
      channelId: 'vc1',
      fromUserId: '0000-bob',
      fromSessionId: 'sess-b1',
      toUserId: '0000-alice',
      toSessionId: 'sess-OTHER',
      type: 'offer',
      sdp: 'wrong-session-offer',
    },
    '0000-alice',
  )
  assert.equal(pc.remoteDescription, null)

  // Collision on polite peer (Alice) succeeds and flushes queued ICE candidate + sends answer.
  pc.signalingState = 'have-local-offer'
  await manager.handleSignal(
    {
      guildId: 'g1',
      channelId: 'vc1',
      fromUserId: '0000-bob',
      fromSessionId: 'sess-b1',
      toUserId: '0000-alice',
      toSessionId: 'sess-a1',
      type: 'offer',
      sdp: 'bob-offer-sdp',
    },
    '0000-alice',
  )
  assert.equal(pc.remoteDescription?.sdp, 'bob-offer-sdp')
  assert.equal(pc.addedCandidates.length, 1)
  const answerFrame = sentFrames.find(
    (f) => f.t === 'VOICE_SIGNAL' && f.d.type === 'answer',
  )
  assert.ok(answerFrame)

  // Toggle deafen -> forces mute & emits VOICE_STATE.
  manager.toggleDeafen()
  assert.equal(useVoiceStore.getState().selfDeaf, true)
  assert.equal(useVoiceStore.getState().selfMute, true)
  const stateFrame = sentFrames.find((f) => f.t === 'VOICE_STATE')
  assert.ok(stateFrame && stateFrame.t === 'VOICE_STATE')
  assert.equal(stateFrame.d.selfDeaf, true)

  // Session takeover by another tab stops local PC without sending VOICE_LEAVE.
  const leaveCountBefore = sentFrames.filter((f) => f.t === 'VOICE_LEAVE').length
  manager.handleVoiceStateUpdate(
    'g1',
    '0000-alice',
    'vc1',
    {
      guildId: 'g1',
      channelId: 'vc1',
      userId: '0000-alice',
      sessionId: 'sess-a2',
      username: 'alice',
      displayName: 'Alice',
      avatarUrl: null,
      selfMute: false,
      selfDeaf: false,
      joinedAt: '2026-12-16T00:00:00Z',
    },
    '0000-alice',
  )
  assert.equal(pc.closed, true)
  assert.equal(sentFrames.filter((f) => f.t === 'VOICE_LEAVE').length, leaveCountBefore)

  // Listen-only fallback when microphone permission is denied.
  const listenSent: GatewayOutboundFrame[] = []
  const listenPCs: MockPeerConnection[] = []
  const listenManager = new VoiceManager({
    sendFrame: (f) => listenSent.push(f),
    createPeerConnection: (cfg) => {
      const mpc = new MockPeerConnection(cfg)
      listenPCs.push(mpc)
      return mpc as unknown as RTCPeerConnection
    },
    getUserMedia: async () => {
      throw new DOMException('Permission denied', 'NotAllowedError')
    },
    enumerateDevices: async () => [],
  })

  await listenManager.join('g1', 'vc1', 'Voice Lounge', '0000-carol')
  assert.equal(useVoiceStore.getState().listenOnly, true)
  assert.equal(useVoiceStore.getState().selfMute, true)
  assert.ok(useVoiceStore.getState().micError)

  listenManager.handleVoiceJoined(
    {
      guildId: 'g1',
      channelId: 'vc1',
      sessionId: 'sess-c1',
      selfState: {
        guildId: 'g1',
        channelId: 'vc1',
        userId: '0000-carol',
        sessionId: 'sess-c1',
        username: 'carol',
        displayName: 'Carol',
        avatarUrl: null,
        selfMute: true,
        selfDeaf: false,
        joinedAt: '2026-12-16T00:00:02Z',
      },
      participants: [
        {
          guildId: 'g1',
          channelId: 'vc1',
          userId: '0000-bob',
          sessionId: 'sess-b1',
          username: 'bob',
          displayName: 'Bob',
          avatarUrl: null,
          selfMute: false,
          selfDeaf: false,
          joinedAt: '2026-12-16T00:00:01Z',
        },
      ],
      iceServers: [],
    },
    '0000-carol',
  )
  assert.equal(listenPCs.length, 1)
  assert.equal(listenPCs[0].transceivers[0]?.direction, 'recvonly')

  listenManager.leave({ sendFrame: true })
  assert.equal(listenSent.some((f) => f.t === 'VOICE_LEAVE'), true)
  useVoiceStore.getState().clearAll()
})

test('voiceApi.listGuildVoiceStates uses /api/v1 prefix and returns states + iceServers', async () => {
  const originalFetch = globalThis.fetch
  const requestedUrls: string[] = []
  globalThis.fetch = (async (input) => {
    requestedUrls.push(String(input))
    return new Response(
      JSON.stringify({
        states: [
          {
            guildId: 'g-123',
            channelId: 'vc-1',
            userId: 'u-1',
            sessionId: 'sess-1',
            username: 'alice',
            displayName: 'Alice',
            avatarUrl: null,
            selfMute: false,
            selfDeaf: false,
            joinedAt: '2026-12-16T00:00:00Z',
          },
        ],
        iceServers: [{ urls: ['stun:stun.l.google.com:19302'] }],
      }),
      {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      },
    )
  }) as typeof fetch

  try {
    const result = await voiceApi.listGuildVoiceStates('g-123')
    assert.equal(requestedUrls.length, 1)
    assert.equal(requestedUrls[0].endsWith('/api/v1/guilds/g-123/voice-states'), true)
    assert.equal(requestedUrls[0].includes('/api/v1/api/v1'), false)
    assert.equal(result.states.length, 1)
    assert.equal(result.states[0]?.userId, 'u-1')
    assert.equal(result.iceServers.length, 1)
    assert.deepEqual(result.iceServers[0]?.urls, ['stun:stun.l.google.com:19302'])
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('VoiceManager plays distinct join/leave cues, skips reconnect/mute/deaf repeats', () => {
  useVoiceStore.getState().clearAll()
  const cues: SoundCue[] = []
  const manager = new VoiceManager({
    sendFrame: () => {},
    createPeerConnection: () => new MockPeerConnection() as unknown as RTCPeerConnection,
    getUserMedia: null,
    enumerateDevices: null,
    playSound: (cue) => cues.push(cue),
  })

  const selfState = {
    guildId: 'g-sound',
    channelId: 'vc-sound',
    userId: 'u-self',
    sessionId: 'sess-self',
    username: 'self',
    displayName: 'Self',
    avatarUrl: null,
    selfMute: false,
    selfDeaf: false,
    joinedAt: '2026-12-20T09:00:00Z',
  }

  // Initial join plays voice_join.
  manager.handleVoiceJoined(
    {
      guildId: 'g-sound',
      channelId: 'vc-sound',
      sessionId: 'sess-self',
      selfState,
      participants: [],
      iceServers: [],
    },
    'u-self',
  )
  assert.deepEqual(cues, ['voice_join'])

  // Reconnecting to the same channel suppresses duplicate voice_join.
  useVoiceStore.getState().setConnectionMeta({ connectionState: 'reconnecting' })
  manager.handleVoiceJoined(
    {
      guildId: 'g-sound',
      channelId: 'vc-sound',
      sessionId: 'sess-self',
      selfState,
      participants: [],
      iceServers: [],
    },
    'u-self',
  )
  assert.deepEqual(cues, ['voice_join'])

  const peerState = {
    guildId: 'g-sound',
    channelId: 'vc-sound',
    userId: 'u-peer',
    sessionId: 'sess-peer',
    username: 'peer',
    displayName: 'Peer',
    avatarUrl: null,
    selfMute: false,
    selfDeaf: false,
    joinedAt: '2026-12-20T09:00:01Z',
  }

  // Remote peer joins -> voice_peer_join.
  manager.handleVoiceStateUpdate('g-sound', 'u-peer', 'vc-sound', peerState, 'u-self')
  assert.deepEqual(cues, ['voice_join', 'voice_peer_join'])

  // Mute toggle on same channel -> no sound cue.
  manager.handleVoiceStateUpdate(
    'g-sound',
    'u-peer',
    'vc-sound',
    { ...peerState, selfMute: true },
    'u-self',
  )
  assert.deepEqual(cues, ['voice_join', 'voice_peer_join'])

  // Remote peer leaves -> voice_peer_leave.
  manager.handleVoiceStateUpdate('g-sound', 'u-peer', null, null, 'u-self')
  assert.deepEqual(cues, ['voice_join', 'voice_peer_join', 'voice_peer_leave'])

  // Self deafened suppresses peer join/leave cues.
  useVoiceStore.getState().setConnectionMeta({ selfDeaf: true })
  manager.handleVoiceStateUpdate('g-sound', 'u-peer', 'vc-sound', peerState, 'u-self')
  manager.handleVoiceStateUpdate('g-sound', 'u-peer', null, null, 'u-self')
  assert.deepEqual(cues, ['voice_join', 'voice_peer_join', 'voice_peer_leave'])

  // Self leave plays voice_leave once.
  manager.leave({ sendFrame: false })
  manager.leave({ sendFrame: false })
  assert.deepEqual(cues, ['voice_join', 'voice_peer_join', 'voice_peer_leave', 'voice_leave'])
  useVoiceStore.getState().clearAll()
})

