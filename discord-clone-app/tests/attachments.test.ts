import assert from 'node:assert/strict'
import test from 'node:test'
import { QueryClient } from '@tanstack/react-query'
import {
  attachmentApi,
  createHttpClient,
  getAttachmentContentUrl,
  validateAttachmentFile,
} from '../src/core/api/index.ts'
import { parseGatewayFrame } from '../src/core/gateway/index.ts'
import type { MessagesInfiniteData } from '../src/features/chat/utils/messageHelpers.ts'
import { applyGatewayEventToCache } from '../src/features/realtime/realtimeHandlers.ts'

test('validateAttachmentFile enforces MIME, extension fallback, emptiness, and 5 MiB cap', () => {
  assert.equal(
    validateAttachmentFile({ name: 'photo.png', type: 'image/png', size: 1024 }),
    null,
  )
  assert.equal(
    validateAttachmentFile({ name: 'photo.jpg', type: 'image/jpeg', size: 2048 }),
    null,
  )
  assert.equal(
    validateAttachmentFile({ name: 'anim.webp', type: '', size: 512 }),
    null,
  )
  assert.equal(
    validateAttachmentFile({ name: 'clip.gif', type: 'image/gif', size: 5 * 1024 * 1024 }),
    null,
  )

  assert.match(
    validateAttachmentFile({ name: 'empty.png', type: 'image/png', size: 0 }) ?? '',
    /trống/,
  )
  assert.match(
    validateAttachmentFile({ name: 'huge.png', type: 'image/png', size: 5 * 1024 * 1024 + 1 }) ?? '',
    /5 MB/,
  )
  assert.match(
    validateAttachmentFile({ name: 'vector.svg', type: 'image/svg+xml', size: 120 }) ?? '',
    /không được hỗ trợ/,
  )
  assert.match(
    validateAttachmentFile({ name: 'doc.pdf', type: '', size: 120 }) ?? '',
    /không được hỗ trợ/,
  )
})

test('createHttpClient sends FormData without JSON Content-Type and getAttachmentContentUrl resolves fallback', async () => {
  let capturedHeaders: Record<string, string> | undefined
  let capturedBody: unknown

  const client = createHttpClient({
    baseUrl: 'https://chat.lumiflux.example',
    authHooks: {
      getAccessToken: () => 'tok-img',
      getRefreshToken: () => null,
      onTokensRefreshed: () => undefined,
      onAuthFailure: () => undefined,
    },
    fetchImpl: async (_url, init) => {
      capturedHeaders = init?.headers as Record<string, string>
      capturedBody = init?.body
      return new Response(
        JSON.stringify({
          id: 'att-1',
          channelId: 'ch-1',
          filename: 'cat.png',
          contentType: 'image/png',
          sizeBytes: 321,
          width: 400,
          height: 300,
          url: '/api/v1/attachments/att-1/content',
          createdAt: '2026-12-16T10:00:00Z',
        }),
        { status: 201, headers: { 'Content-Type': 'application/json' } },
      )
    },
  })

  const form = new FormData()
  form.append('file', new Blob(['png-bytes'], { type: 'image/png' }), 'cat.png')
  const uploaded = await client.post<{ id: string }>('/api/v1/channels/ch-1/attachments', form)

  assert.equal(uploaded.id, 'att-1')
  assert.equal(capturedHeaders?.Authorization, 'Bearer tok-img')
  assert.equal(capturedHeaders?.['Content-Type'], undefined)
  assert.ok(capturedBody instanceof FormData)

  assert.equal(typeof attachmentApi.uploadAttachment, 'function')
  assert.ok(
    getAttachmentContentUrl({ id: 'att-2', url: '' }).endsWith('/api/v1/attachments/att-2/content'),
  )
})

test('parseGatewayFrame and applyGatewayEventToCache preserve attachments on MESSAGE_CREATE', () => {
  const frame = parseGatewayFrame(
    JSON.stringify({
      t: 'MESSAGE_CREATE',
      d: {
        id: 'm-att-1',
        channelId: 'ch-att',
        guildId: 'g-1',
        author: { id: 'u-1', username: 'alice', displayName: 'Alice', avatarUrl: null },
        content: '',
        nonce: 'n-att-1',
        attachments: [
          {
            id: 'att-10',
            channelId: 'ch-att',
            messageId: 'm-att-1',
            filename: 'banner.png',
            contentType: 'image/png',
            sizeBytes: 12000,
            width: 800,
            height: 600,
            url: '/api/v1/attachments/att-10/content',
            createdAt: '2026-12-16T10:00:00Z',
          },
        ],
        createdAt: '2026-12-16T10:00:00Z',
      },
    }),
  )

  assert.ok(frame && frame.t === 'MESSAGE_CREATE')
  assert.equal(frame.d.attachments?.length, 1)
  assert.equal(frame.d.attachments?.[0]?.width, 800)

  const qc = new QueryClient()
  qc.setQueryData<MessagesInfiniteData>(['messages', 'ch-att'], {
    pages: [[]],
    pageParams: [undefined],
  })

  applyGatewayEventToCache(qc, frame, 'u-2', 'ch-att')
  const updated = qc.getQueryData<MessagesInfiniteData>(['messages', 'ch-att'])
  const msg = updated?.pages[0]?.[0]
  assert.equal(msg?.id, 'm-att-1')
  assert.equal(msg?.attachments?.length, 1)
  assert.equal(msg?.attachments?.[0]?.filename, 'banner.png')
})
