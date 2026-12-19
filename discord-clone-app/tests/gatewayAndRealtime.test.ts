import assert from 'node:assert/strict'
import test from 'node:test'
import { QueryClient } from '@tanstack/react-query'
import type { Channel, Guild, GuildMember, Message } from '../src/core/api/index.ts'
import {
  computeReconnectDelayMs,
  deriveWsUrl,
  GatewayClient,
  parseGatewayFrame,
  WS_CLOSE_HEARTBEAT_TIMEOUT,
} from '../src/core/gateway/index.ts'
import type { GatewaySocketLike } from '../src/core/gateway/index.ts'
import { upsertOptimisticMessage } from '../src/features/chat/utils/messageHelpers.ts'
import type { MessagesInfiniteData } from '../src/features/chat/utils/messageHelpers.ts'
import {
  applyGatewayEventToCache,
  handleGatewayResync,
} from '../src/features/realtime/realtimeHandlers.ts'
import { formatTypingText, useTypingStore } from '../src/features/realtime/typingStore.ts'

class MockSocket implements GatewaySocketLike {
  readyState = 1
  onopen: ((ev: unknown) => void) | null = null
  onmessage: ((ev: { data: unknown }) => void) | null = null
  onerror: ((ev: unknown) => void) | null = null
  onclose: ((ev: { code?: number; reason?: string }) => void) | null = null

  readonly sent: string[] = []
  readonly closeCalls: Array<{ code?: number; reason?: string }> = []

  constructor(readonly url: string) {}

  send(data: string): void {
    this.sent.push(data)
  }

  close(code?: number, reason?: string): void {
    this.readyState = 3
    this.closeCalls.push({ code, reason })
    this.onclose?.({ code, reason })
  }

  emitFrame(frame: unknown): void {
    this.onmessage?.({ data: JSON.stringify(frame) })
  }
}

async function waitUntil(cond: () => boolean, timeoutMs = 1500): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (cond()) return
    await new Promise((r) => setTimeout(r, 10))
  }
  throw new Error('Timed out waiting for condition')
}

test('parseGatewayFrame validates all server frame schemas with Zod and rejects malformed frames', () => {
  assert.equal(parseGatewayFrame('not json'), null)
  assert.equal(parseGatewayFrame('{"t":"UNKNOWN","d":{}}'), null)
  assert.equal(parseGatewayFrame('{"t":"READY","d":{"userId":"u1"}}'), null)

  const ready = parseGatewayFrame(
    JSON.stringify({
      t: 'READY',
      d: { userId: 'u1', guildIds: ['g1'], heartbeatIntervalMs: 25000 },
    }),
  )
  assert.ok(ready && ready.t === 'READY')
  assert.equal(ready.d.heartbeatIntervalMs, 25000)

  const msgCreate = parseGatewayFrame(
    JSON.stringify({
      t: 'MESSAGE_CREATE',
      d: {
        id: 'm1',
        channelId: 'c1',
        guildId: 'g1',
        author: { id: 'u1', username: 'alice', displayName: 'Alice', avatarUrl: null },
        content: 'hello',
        nonce: 'n1',
        createdAt: '2026-11-28T10:00:00Z',
      },
    }),
  )
  assert.ok(msgCreate && msgCreate.t === 'MESSAGE_CREATE')
  assert.equal(msgCreate.d.editedAt, null)

  const typing = parseGatewayFrame(
    JSON.stringify({
      t: 'USER_TYPING',
      d: { channelId: 'c1', guildId: 'g1', userId: 'u2', username: 'bob', timestamp: 1700000000000 },
    }),
  )
  assert.ok(typing && typing.t === 'USER_TYPING')
})

test('deriveWsUrl and computeReconnectDelayMs respect protocol mapping and backoff+jitter bounds', () => {
  assert.equal(deriveWsUrl('http://127.0.0.1:8080'), 'ws://127.0.0.1:8080/ws')
  assert.equal(deriveWsUrl('https://chat.example.com/'), 'wss://chat.example.com/ws')
  assert.equal(deriveWsUrl('ws://127.0.0.1:8080/ws'), 'ws://127.0.0.1:8080/ws')

  assert.equal(computeReconnectDelayMs(0, { baseDelayMs: 1000, maxDelayMs: 30000, random: () => 0 }), 750)
  assert.equal(computeReconnectDelayMs(0, { baseDelayMs: 1000, maxDelayMs: 30000, random: () => 1 }), 1250)
  assert.equal(computeReconnectDelayMs(10, { baseDelayMs: 1000, maxDelayMs: 30000, random: () => 1 }), 30000)
})

test('GatewayClient closes with 4003 on heartbeat ACK timeout, reconnects, and triggers RESYNC from 2nd READY (TC-WS-03)', async () => {
  const sockets: MockSocket[] = []
  let ticketNum = 0

  const client = new GatewayClient({
    wsUrl: 'http://127.0.0.1:8080',
    fetchTicket: async () => ({ ticket: `ticket-${++ticketNum}` }),
    createSocket: (url) => {
      const sock = new MockSocket(url)
      sockets.push(sock)
      return sock
    },
    heartbeatAckTimeoutMs: 70,
    baseReconnectDelayMs: 60,
    maxReconnectDelayMs: 120,
    random: () => 0.5,
  })

  try {
    let resyncCount = 0
    client.onResync(() => {
      resyncCount += 1
    })

    client.connect()
    await waitUntil(() => sockets.length === 1)
    assert.equal(sockets[0].url, 'ws://127.0.0.1:8080/ws?ticket=ticket-1')

    // First READY -> connected, NO RESYNC yet.
    sockets[0].emitFrame({
      t: 'READY',
      d: { userId: 'u1', guildIds: ['g1'], heartbeatIntervalMs: 50 },
    })
    assert.equal(client.getStatus(), 'connected')
    assert.equal(resyncCount, 0)

    // First HEARTBEAT acknowledged -> socket stays open.
    await waitUntil(() => sockets[0].sent.length >= 1)
    assert.equal(JSON.parse(sockets[0].sent[0]).t, 'HEARTBEAT')
    sockets[0].emitFrame({ t: 'HEARTBEAT_ACK', d: {} })
    assert.equal(sockets[0].closeCalls.length, 0)

    // Subsequent unacknowledged HEARTBEAT -> closes with 4003 and schedules reconnect.
    await waitUntil(() => sockets[0].closeCalls.some((c) => c.code === WS_CLOSE_HEARTBEAT_TIMEOUT))

    // Reconnect fetches a new single-use ticket and 2nd READY fires RESYNC.
    await waitUntil(() => sockets.length === 2)
    assert.equal(sockets[1].url, 'ws://127.0.0.1:8080/ws?ticket=ticket-2')
    sockets[1].emitFrame({
      t: 'READY',
      d: { userId: 'u1', guildIds: ['g1'], heartbeatIntervalMs: 50 },
    })
    assert.equal(resyncCount, 1)
  } finally {
    client.disconnect()
  }
  assert.equal(client.getStatus(), 'disconnected')
})

test('applyGatewayEventToCache deduplicates 20 nonce messages (TC-WS-02), syncs channels/guilds, and RESYNC invalidates caches', () => {
  const qc = new QueryClient()
  const guildId = 'g1'
  const channelId = 'c1'
  const userId = 'u1'

  qc.setQueryData<MessagesInfiniteData>(['messages', channelId], {
    pages: [[]],
    pageParams: [undefined],
  })
  qc.setQueryData<Guild[]>(['guilds'], [
    { id: guildId, name: 'Guild 1', iconUrl: null, ownerId: userId, createdAt: '2026-11-28T00:00:00Z' },
  ])
  qc.setQueryData<Channel[]>(['channels', guildId], [
    { id: channelId, guildId, name: 'general', type: 0, topic: null, position: 0, createdAt: '2026-11-28T00:00:00Z' },
  ])
  qc.setQueryData<GuildMember[]>(['members', guildId], [])

  for (let i = 0; i < 20; i += 1) {
    const nonce = `nonce-${i}`
    const msgId = `0196-${i}`
    qc.setQueryData<MessagesInfiniteData>(['messages', channelId], (old) =>
      upsertOptimisticMessage(old, {
        id: `optimistic-${nonce}`,
        channelId,
        author: { id: userId, username: 'alice', displayName: 'Alice', avatarUrl: null },
        content: `msg ${i}`,
        nonce,
        editedAt: null,
        createdAt: '2026-11-28T10:00:00Z',
        optimisticStatus: 'sending',
      }),
    )

    applyGatewayEventToCache(
      qc,
      {
        t: 'MESSAGE_CREATE',
        d: {
          id: msgId,
          channelId,
          guildId,
          author: { id: userId, username: 'alice', displayName: 'Alice', avatarUrl: null },
          content: `msg ${i}`,
          nonce,
          editedAt: null,
          createdAt: '2026-11-28T10:00:00Z',
        },
      },
      userId,
    )
  }

  const cachedMsgs = qc.getQueryData<MessagesInfiniteData>(['messages', channelId])
  assert.ok(cachedMsgs)
  assert.equal(cachedMsgs.pages[0].length, 20)
  assert.ok(cachedMsgs.pages[0].every((m) => !m.id.startsWith('optimistic-') && m.optimisticStatus === undefined))

  // MESSAGE_UPDATE & MESSAGE_DELETE
  applyGatewayEventToCache(
    qc,
    {
      t: 'MESSAGE_UPDATE',
      d: { id: '0196-0', channelId, guildId, content: 'edited 0', editedAt: '2026-11-28T10:01:00Z' },
    },
    userId,
  )
  assert.equal(
    qc.getQueryData<MessagesInfiniteData>(['messages', channelId])?.pages[0].find((m) => m.id === '0196-0')?.content,
    'edited 0',
  )

  applyGatewayEventToCache(qc, { t: 'MESSAGE_DELETE', d: { id: '0196-0', channelId, guildId } }, userId)
  assert.equal(qc.getQueryData<MessagesInfiniteData>(['messages', channelId])?.pages[0].length, 19)

  // CHANNEL_CREATE / UPDATE / DELETE
  applyGatewayEventToCache(
    qc,
    {
      t: 'CHANNEL_CREATE',
      d: {
        guildId,
        channel: { id: 'c2', guildId, name: 'dev', type: 0, topic: 'API', position: 1, createdAt: '2026-11-28T10:02:00Z' },
      },
    },
    userId,
  )
  assert.equal(qc.getQueryData<Channel[]>(['channels', guildId])?.length, 2)

  applyGatewayEventToCache(
    qc,
    {
      t: 'CHANNEL_UPDATE',
      d: {
        guildId,
        channel: { id: 'c2', guildId, name: 'dev-core', type: 0, topic: 'Updated', position: 1, createdAt: '2026-11-28T10:02:00Z' },
      },
    },
    userId,
  )
  assert.equal(qc.getQueryData<Channel[]>(['channels', guildId])?.find((c) => c.id === 'c2')?.name, 'dev-core')

  applyGatewayEventToCache(
    qc,
    {
      t: 'CHANNEL_DELETE',
      d: {
        guildId,
        channel: { id: 'c2', guildId, name: 'dev-core', type: 0, topic: 'Updated', position: 1, createdAt: '2026-11-28T10:02:00Z' },
      },
    },
    userId,
  )
  assert.equal(qc.getQueryData<Channel[]>(['channels', guildId])?.length, 1)

  // RESYNC invalidates all primary caches
  handleGatewayResync(qc)
  assert.equal(qc.getQueryState(['messages', channelId])?.isInvalidated, true)
  assert.equal(qc.getQueryState(['members', guildId])?.isInvalidated, true)
  assert.equal(qc.getQueryState(['guilds'])?.isInvalidated, true)
  assert.equal(qc.getQueryState(['channels', guildId])?.isInvalidated, true)

  // GUILD_DELETE removes guild & cleans dependent queries
  applyGatewayEventToCache(qc, { t: 'GUILD_DELETE', d: { guildId } }, userId)
  assert.equal(qc.getQueryData<Guild[]>(['guilds'])?.length, 0)
  assert.equal(qc.getQueryData(['channels', guildId]), undefined)

  const sample: Message | undefined = cachedMsgs.pages[0][0]
  assert.ok(sample)
})

test('typingStore and PRESENCE_UPDATE manage typing auto-expiry (TC-WS-04) and live online status (TC-WS-05)', async () => {
  const qc = new QueryClient()
  const guildId = 'g1'
  const channelId = 'c1'
  const me = 'u1'
  const bob = 'u2'
  const carol = 'u3'

  useTypingStore.getState().clearAll()
  qc.setQueryData<GuildMember[]>(['members', guildId], [
    {
      guildId,
      userId: me,
      nickname: null,
      role: 'owner',
      online: true,
      joinedAt: '2026-11-28T00:00:00Z',
      user: { id: me, username: 'alice', email: 'a@example.com', displayName: 'Alice', avatarUrl: null, createdAt: '2026-11-28T00:00:00Z' },
    },
    {
      guildId,
      userId: bob,
      nickname: null,
      role: 'member',
      online: false,
      joinedAt: '2026-11-28T00:00:00Z',
      user: { id: bob, username: 'bob', email: 'b@example.com', displayName: 'Bob', avatarUrl: null, createdAt: '2026-11-28T00:00:00Z' },
    },
  ])

  // Self typing suppressed
  applyGatewayEventToCache(
    qc,
    { t: 'USER_TYPING', d: { channelId, guildId, userId: me, username: 'alice', timestamp: Date.now() } },
    me,
  )
  assert.equal((useTypingStore.getState().byChannel[channelId] ?? []).length, 0)

  // Two remote users typing
  applyGatewayEventToCache(
    qc,
    { t: 'USER_TYPING', d: { channelId, guildId, userId: bob, username: 'bob', timestamp: Date.now() } },
    me,
  )
  assert.equal(formatTypingText(useTypingStore.getState().byChannel[channelId] ?? []), 'bob đang nhập...')

  applyGatewayEventToCache(
    qc,
    { t: 'USER_TYPING', d: { channelId, guildId, userId: carol, username: 'carol', timestamp: Date.now() } },
    me,
  )
  assert.equal(formatTypingText(useTypingStore.getState().byChannel[channelId] ?? []), 'bob và carol đang nhập...')

  // MESSAGE_CREATE clears sender's typing immediately
  applyGatewayEventToCache(
    qc,
    {
      t: 'MESSAGE_CREATE',
      d: {
        id: 'm100',
        channelId,
        guildId,
        author: { id: bob, username: 'bob', displayName: 'Bob', avatarUrl: null },
        content: 'done typing',
        nonce: null,
        editedAt: null,
        createdAt: '2026-11-28T10:05:00Z',
      },
    },
    me,
  )
  assert.equal(formatTypingText(useTypingStore.getState().byChannel[channelId] ?? []), 'carol đang nhập...')

  // Auto-expiry clears typing entry after TTL
  useTypingStore.getState().clearAll()
  useTypingStore.getState().recordTyping(channelId, bob, 'bob', 60)
  assert.equal((useTypingStore.getState().byChannel[channelId] ?? []).length, 1)
  await new Promise((r) => setTimeout(r, 95))
  assert.equal((useTypingStore.getState().byChannel[channelId] ?? []).length, 0)

  // PRESENCE_UPDATE updates member online/offline live
  applyGatewayEventToCache(qc, { t: 'PRESENCE_UPDATE', d: { userId: bob, status: 'online' } }, me)
  assert.equal(qc.getQueryData<GuildMember[]>(['members', guildId])?.find((m) => m.userId === bob)?.online, true)

  applyGatewayEventToCache(qc, { t: 'PRESENCE_UPDATE', d: { userId: bob, status: 'offline' } }, me)
  assert.equal(qc.getQueryData<GuildMember[]>(['members', guildId])?.find((m) => m.userId === bob)?.online, false)

  useTypingStore.getState().clearAll()
})

test('GUILD_UPDATE and USER_UPDATE validate via Zod and sync guilds, members, dms, and messages caches', () => {
  const qc = new QueryClient()
  const guildId = 'g-upd'
  const userId = 'u-upd'

  const guildFrame = parseGatewayFrame(
    JSON.stringify({
      t: 'GUILD_UPDATE',
      d: {
        guild: {
          id: guildId,
          name: 'Updated Guild',
          iconUrl: '/api/v1/media/guilds/01960000-0000-7000-8000-000000000001/01960000-0000-7000-8000-000000000002.png',
          ownerId: userId,
          createdAt: '2026-12-20T00:00:00Z',
        },
      },
    }),
  )
  assert.ok(guildFrame && guildFrame.t === 'GUILD_UPDATE')

  const userFrame = parseGatewayFrame(
    JSON.stringify({
      t: 'USER_UPDATE',
      d: {
        user: {
          id: userId,
          username: 'alice',
          displayName: 'Alice New',
          avatarUrl: '/api/v1/media/users/01960000-0000-7000-8000-000000000003/01960000-0000-7000-8000-000000000004.png',
        },
      },
    }),
  )
  assert.ok(userFrame && userFrame.t === 'USER_UPDATE')

  qc.setQueryData<Guild[]>(['guilds'], [
    { id: guildId, name: 'Old Guild', iconUrl: null, ownerId: userId, createdAt: '2026-12-20T00:00:00Z' },
  ])
  qc.setQueryData<GuildMember[]>(['members', guildId], [
    {
      guildId,
      userId,
      nickname: null,
      role: 'owner',
      online: true,
      joinedAt: '2026-12-20T00:00:00Z',
      user: { id: userId, username: 'alice', email: 'a@example.com', displayName: 'Alice Old', avatarUrl: null, createdAt: '2026-12-20T00:00:00Z' },
    },
  ])
  qc.setQueryData(['dms'], [
    {
      id: 'dm-1',
      type: 2,
      name: 'dm-1',
      peer: { id: userId, username: 'alice', displayName: 'Alice Old', avatarUrl: null },
      lastMessageAt: null,
      createdAt: '2026-12-20T00:00:00Z',
    },
  ])
  qc.setQueryData<MessagesInfiniteData>(['messages', 'ch-1'], {
    pages: [[
      {
        id: 'm1',
        channelId: 'ch-1',
        author: { id: userId, username: 'alice', displayName: 'Alice Old', avatarUrl: null },
        content: 'hi',
        nonce: null,
        replyTo: { id: 'm0', authorId: userId, authorUsername: 'alice', displayName: 'Alice Old', content: 'prev', deleted: false },
        editedAt: null,
        createdAt: '2026-12-20T00:00:00Z',
      },
    ]],
    pageParams: [undefined],
  })

  applyGatewayEventToCache(qc, guildFrame, 'viewer-1')
  applyGatewayEventToCache(qc, userFrame, 'viewer-1')

  const updatedGuild = qc.getQueryData<Guild[]>(['guilds'])?.[0]
  assert.equal(updatedGuild?.name, 'Updated Guild')
  assert.equal(updatedGuild?.iconUrl, guildFrame.d.guild.iconUrl)

  const updatedMember = qc.getQueryData<GuildMember[]>(['members', guildId])?.[0]
  assert.equal(updatedMember?.user.displayName, 'Alice New')
  assert.equal(updatedMember?.user.avatarUrl, userFrame.d.user.avatarUrl)

  const updatedDm = qc.getQueryData<Array<{ peer: { displayName: string; avatarUrl: string | null } }>>(['dms'])?.[0]
  assert.equal(updatedDm?.peer.displayName, 'Alice New')
  assert.equal(updatedDm?.peer.avatarUrl, userFrame.d.user.avatarUrl)

  const updatedMsg = qc.getQueryData<MessagesInfiniteData>(['messages', 'ch-1'])?.pages[0][0]
  assert.equal(updatedMsg?.author.displayName, 'Alice New')
  assert.equal(updatedMsg?.author.avatarUrl, userFrame.d.user.avatarUrl)
  assert.equal(updatedMsg?.replyTo?.displayName, 'Alice New')
})
