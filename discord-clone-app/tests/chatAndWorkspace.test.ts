import assert from 'node:assert/strict'
import test from 'node:test'
import { ApiError } from '../src/core/api/index.ts'
import type { Message } from '../src/core/api/index.ts'
import {
  flattenPagesChronologically,
  formatChatError,
  markOptimisticFailed,
  patchMessageInPages,
  removeMessageFromPages,
  resolveOptimisticMessage,
  shouldCancelLongPress,
  upsertIncomingMessage,
  upsertOptimisticMessage,
} from '../src/features/chat/utils/messageHelpers.ts'
import type { MessagesInfiniteData } from '../src/features/chat/utils/messageHelpers.ts'
import {
  channelFormSchema,
  createGuildSchema,
  extractInviteCode,
  formatWorkspaceError,
  getInitials,
  optionalUrlSchema,
} from '../src/features/workspace/utils/workspaceHelpers.ts'

function makeMsg(id: string, content: string, nonce: string | null = null): Message {
  return {
    id,
    channelId: 'ch-1',
    author: {
      id: 'u-1',
      username: 'alice',
      displayName: 'Alice',
      avatarUrl: null,
    },
    content,
    nonce,
    editedAt: null,
    createdAt: '2026-11-28T10:00:00Z',
  }
}

test('workspaceHelpers validate schemas, reject unsafe URL schemes, extract invites, and format errors', () => {
  assert.equal(createGuildSchema.safeParse({ name: 'Lumiflux HQ', iconUrl: '' }).success, true)
  assert.equal(createGuildSchema.safeParse({ name: '   ', iconUrl: '' }).success, false)
  assert.equal(optionalUrlSchema.safeParse('https://cdn.example.com/a.png').success, true)
  assert.equal(
    optionalUrlSchema.safeParse(
      '/api/v1/media/guilds/01960000-0000-7000-8000-000000000001/01960000-0000-7000-8000-000000000002.png',
    ).success,
    true,
  )
  assert.equal(optionalUrlSchema.safeParse('/api/v1/media/guilds/../secret.png').success, false)
  assert.equal(optionalUrlSchema.safeParse('javascript:alert(1)').success, false)
  assert.equal(optionalUrlSchema.safeParse('ftp://files.example.com/a.png').success, false)

  assert.equal(channelFormSchema.safeParse({ name: 'general', topic: 'Thảo luận' }).success, true)
  assert.equal(channelFormSchema.safeParse({ name: '', topic: '' }).success, false)

  assert.equal(getInitials('Lumiflux Team'), 'LT')
  assert.equal(getInitials('Dev'), 'DE')
  assert.equal(getInitials('   '), '?')

  assert.equal(extractInviteCode('AbC12345'), 'AbC12345')
  assert.equal(extractInviteCode('https://lumiflux.local/invite/AbC12345'), 'AbC12345')

  assert.match(
    formatWorkspaceError(new ApiError(409, 'CHANNEL_NAME_TAKEN', 'dup')),
    /Tên kênh đã tồn tại/,
  )
  assert.match(
    formatWorkspaceError(new ApiError(400, 'INVITE_EXPIRED', 'exp')),
    /hết hạn/,
  )
})

test('messageHelpers preserve optimistic nonce deduplication regardless of REST/WS arrival order', () => {
  let cache: MessagesInfiniteData = {
    pages: [[makeMsg('0196-02', 'second'), makeMsg('0196-01', 'first')]],
    pageParams: [undefined],
  }

  // Optimistic message inserted on send
  cache = upsertOptimisticMessage(cache, {
    ...makeMsg('optimistic-n1', 'hello world', 'n1'),
    optimisticStatus: 'sending',
  })
  assert.equal(cache.pages[0].length, 3)

  // WS arrives FIRST -> replaces optimistic-n1 in place
  const confirmed = makeMsg('0196-03', 'hello world', 'n1')
  const afterWs = upsertIncomingMessage(cache, confirmed)
  assert.ok(afterWs)
  assert.equal(afterWs.pages[0].length, 3)
  assert.equal(afterWs.pages[0][0].id, '0196-03')
  assert.equal(afterWs.pages[0][0].optimisticStatus, undefined)

  // REST 201 arrives SECOND -> still 3 messages, zero duplicates
  const afterRest = resolveOptimisticMessage(afterWs, 'n1', confirmed)
  assert.equal(afterRest.pages[0].length, 3)

  // Unvisited channel cache (undefined) must NOT be mutated by incoming WS frame
  assert.equal(upsertIncomingMessage(undefined, confirmed), undefined)
})

test('messageHelpers handle failure states, partial WS patches, deletion, and multi-page chronological flatten', () => {
  let cache: MessagesInfiniteData | undefined = {
    // Pages ordered newest-first, each page DESC (matching backend cursor pagination)
    pages: [
      [makeMsg('0196-04', 'msg 4'), makeMsg('0196-03', 'msg 3')],
      [makeMsg('0196-03', 'msg 3 dup'), makeMsg('0196-02', 'msg 2'), makeMsg('0196-01', 'msg 1')],
    ],
    pageParams: [undefined, '0196-03'],
  }

  const ordered = flattenPagesChronologically(cache.pages)
  assert.deepEqual(
    ordered.map((m) => m.id),
    ['0196-01', '0196-02', '0196-03', '0196-04'],
  )

  cache = patchMessageInPages(cache, '0196-02', {
    content: 'msg 2 edited',
    editedAt: '2026-11-28T10:05:00Z',
  })
  assert.equal(cache?.pages[1][1].content, 'msg 2 edited')
  assert.equal(cache?.pages[1][1].editedAt, '2026-11-28T10:05:00Z')

  cache = removeMessageFromPages(cache, '0196-04')
  assert.equal(flattenPagesChronologically(cache?.pages).length, 3)

  cache = upsertOptimisticMessage(cache, {
    ...makeMsg('optimistic-fail', 'rate limited', 'fail-nonce'),
    optimisticStatus: 'sending',
  })
  cache = markOptimisticFailed(cache, 'fail-nonce', 'Quá nhanh')
  assert.equal(cache?.pages[0][0].optimisticStatus, 'failed')
  assert.equal(cache?.pages[0][0].errorMessage, 'Quá nhanh')

  assert.match(
    formatChatError(new ApiError(429, 'RATE_LIMITED', 'limit', 8)),
    /30 tin\/10 giây.*8 giây/,
  )
})

test('shouldCancelLongPress respects 10px movement threshold', () => {
  assert.equal(shouldCancelLongPress(100, 100, 100, 100), false)
  assert.equal(shouldCancelLongPress(100, 100, 106, 108), false)
  assert.equal(shouldCancelLongPress(100, 100, 111, 100), true)
  assert.equal(shouldCancelLongPress(100, 100, 100, 111), true)
})
