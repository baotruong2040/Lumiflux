import assert from 'node:assert/strict'
import test from 'node:test'
import type { ChatMessage } from '../src/features/chat/types.ts'
import {
  applyReactionAdd,
  applyReactionRemove,
} from '../src/features/chat/utils/messageHelpers.ts'
import type { MessagesInfiniteData } from '../src/features/chat/utils/messageHelpers.ts'

function makeSamplePages(): MessagesInfiniteData {
  const msg: ChatMessage = {
    id: 'msg-1',
    channelId: 'ch-1',
    author: {
      id: 'user-a',
      username: 'alice',
      displayName: 'Alice',
      avatarUrl: null,
    },
    content: 'Hello reactions',
    nonce: null,
    reactions: [],
    editedAt: null,
    createdAt: '2026-12-16T00:00:00Z',
  }
  return {
    pages: [[msg]],
    pageParams: [undefined],
  }
}

test('applyReactionAdd and applyReactionRemove handle self optimistic + WS echo without double counting', () => {
  let state = makeSamplePages()

  // 1. Optimistic self add
  state = applyReactionAdd(state, 'msg-1', '👍', true)!
  assert.deepEqual(state.pages[0][0].reactions, [{ emoji: '👍', count: 1, me: true }])

  // 2. Self WS echo arrives -> idempotent, must NOT increment count to 2
  state = applyReactionAdd(state, 'msg-1', '👍', true)!
  assert.deepEqual(state.pages[0][0].reactions, [{ emoji: '👍', count: 1, me: true }])

  // 3. Another user reacts with 👍 -> increments count, keeps me=true
  state = applyReactionAdd(state, 'msg-1', '👍', false)!
  assert.deepEqual(state.pages[0][0].reactions, [{ emoji: '👍', count: 2, me: true }])

  // 4. Self optimistically removes -> count 1, me=false
  state = applyReactionRemove(state, 'msg-1', '👍', true)!
  assert.deepEqual(state.pages[0][0].reactions, [{ emoji: '👍', count: 1, me: false }])

  // 5. Self WS remove echo arrives -> idempotent, count stays 1
  state = applyReactionRemove(state, 'msg-1', '👍', true)!
  assert.deepEqual(state.pages[0][0].reactions, [{ emoji: '👍', count: 1, me: false }])

  // 6. Remote user removes last 👍 -> chip disappears
  state = applyReactionRemove(state, 'msg-1', '👍', false)!
  assert.deepEqual(state.pages[0][0].reactions, [])
})
