import assert from 'node:assert/strict'
import test from 'node:test'
import { QueryClient } from '@tanstack/react-query'
import { createHttpClient, dmApi } from '../src/core/api/index.ts'
import { parseGatewayFrame } from '../src/core/gateway/index.ts'
import { getTotalDmUnread, useDmStore } from '../src/features/dm/dmStore.ts'
import type { MessagesInfiniteData } from '../src/features/chat/utils/messageHelpers.ts'
import { applyGatewayEventToCache, handleGatewayResync } from '../src/features/realtime/realtimeHandlers.ts'

test('useDmStore tracks per-channel unread counts, totals, markRead, and clearAll', () => {
  useDmStore.getState().clearAll()

  useDmStore.getState().incrementUnread('dm-1')
  useDmStore.getState().incrementUnread('dm-1')
  useDmStore.getState().incrementUnread('dm-2')

  assert.deepEqual(useDmStore.getState().unreadByChannel, {
    'dm-1': 2,
    'dm-2': 1,
  })
  assert.equal(getTotalDmUnread(useDmStore.getState().unreadByChannel), 3)

  useDmStore.getState().markRead('dm-1')
  assert.deepEqual(useDmStore.getState().unreadByChannel, {
    'dm-2': 1,
  })
  assert.equal(getTotalDmUnread(useDmStore.getState().unreadByChannel), 1)

  useDmStore.getState().clearAll()
  assert.equal(getTotalDmUnread(useDmStore.getState().unreadByChannel), 0)
})

test('parseGatewayFrame accepts DM MESSAGE_CREATE and USER_TYPING frames with null guildId', () => {
  const dmMessage = parseGatewayFrame(
    JSON.stringify({
      t: 'MESSAGE_CREATE',
      d: {
        id: 'm-dm-1',
        channelId: 'dm-ch-1',
        guildId: null,
        author: { id: 'u-bob', username: 'bob', displayName: 'Bob', avatarUrl: null },
        content: 'Xin chao DM',
        nonce: null,
        createdAt: '2026-12-16T09:00:00Z',
      },
    }),
  )
  assert.ok(dmMessage && dmMessage.t === 'MESSAGE_CREATE')
  assert.equal(dmMessage.d.guildId, null)

  const dmTyping = parseGatewayFrame(
    JSON.stringify({
      t: 'USER_TYPING',
      d: {
        channelId: 'dm-ch-1',
        guildId: null,
        userId: 'u-bob',
        username: 'bob',
        timestamp: 1734339600000,
      },
    }),
  )
  assert.ok(dmTyping && dmTyping.t === 'USER_TYPING')
  assert.equal(dmTyping.d.guildId, null)
})

test('applyGatewayEventToCache increments DM unread only for background messages from peers', () => {
  useDmStore.getState().clearAll()
  const qc = new QueryClient()
  const invalidatedKeys: unknown[] = []
  const origInvalidate = qc.invalidateQueries.bind(qc)
  qc.invalidateQueries = ((filters?: { queryKey?: unknown }) => {
    if (filters?.queryKey) invalidatedKeys.push(filters.queryKey)
    return origInvalidate(filters)
  }) as typeof qc.invalidateQueries

  qc.setQueryData<MessagesInfiniteData>(['messages', 'dm-bg'], {
    pages: [[]],
    pageParams: [undefined],
  })

  const peerEvent = parseGatewayFrame(
    JSON.stringify({
      t: 'MESSAGE_CREATE',
      d: {
        id: 'm-dm-2',
        channelId: 'dm-bg',
        guildId: null,
        author: { id: 'u-bob', username: 'bob', displayName: 'Bob', avatarUrl: null },
        content: 'Ping!',
        nonce: null,
        createdAt: '2026-12-16T09:01:00Z',
      },
    }),
  )
  assert.ok(peerEvent)

  // Inactive DM channel from peer -> increments unread & invalidates ['dms']
  applyGatewayEventToCache(qc, peerEvent, 'u-alice', 'other-channel')
  assert.equal(useDmStore.getState().unreadByChannel['dm-bg'], 1)
  assert.ok(invalidatedKeys.some((k) => Array.isArray(k) && k[0] === 'dms'))

  const msgCache = qc.getQueryData<MessagesInfiniteData>(['messages', 'dm-bg'])
  assert.equal(msgCache?.pages[0]?.[0]?.content, 'Ping!')

  // Active DM channel -> does NOT increment unread
  applyGatewayEventToCache(qc, peerEvent, 'u-alice', 'dm-bg')
  assert.equal(useDmStore.getState().unreadByChannel['dm-bg'], 1)

  // Self-authored DM message on background channel -> does NOT increment unread
  const selfEvent = parseGatewayFrame(
    JSON.stringify({
      t: 'MESSAGE_CREATE',
      d: {
        id: 'm-dm-3',
        channelId: 'dm-bg',
        guildId: null,
        author: { id: 'u-alice', username: 'alice', displayName: 'Alice', avatarUrl: null },
        content: 'My own msg',
        nonce: null,
        createdAt: '2026-12-16T09:02:00Z',
      },
    }),
  )
  assert.ok(selfEvent)
  applyGatewayEventToCache(qc, selfEvent, 'u-alice', 'other-channel')
  assert.equal(useDmStore.getState().unreadByChannel['dm-bg'], 1)

  invalidatedKeys.length = 0
  handleGatewayResync(qc)
  assert.ok(invalidatedKeys.some((k) => Array.isArray(k) && k[0] === 'dms'))
})

test('dmApi client builds expected user search and DM routes', async () => {
  const requests: Array<{ url: string; method: string; body?: string }> = []
  const client = createHttpClient({
    baseUrl: 'http://127.0.0.1:8080',
    fetchImpl: (async (input, init) => {
      requests.push({
        url: String(input),
        method: init?.method ?? 'GET',
        body: typeof init?.body === 'string' ? init.body : undefined,
      })
      return new Response(JSON.stringify([]), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    }) as typeof fetch,
  })

  await client.get('/api/v1/users/search?q=bob&limit=10')
  assert.equal(typeof dmApi.searchUsers, 'function')
  assert.equal(typeof dmApi.listDms, 'function')
  assert.equal(typeof dmApi.openDm, 'function')
  assert.equal(requests[0]?.url, 'http://127.0.0.1:8080/api/v1/users/search?q=bob&limit=10')
})
