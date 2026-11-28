import assert from 'node:assert/strict'
import test from 'node:test'
import { ApiError, createHttpClient } from '../src/core/api/index.ts'
import {
  createLocalStorageAdapter,
  createMemoryStorageAdapter,
  isTauriRuntime,
} from '../src/core/platform/storage.ts'
import {
  formatAuthErrorMessage,
  loginSchema,
  registerSchema,
} from '../src/features/auth/schemas/authSchemas.ts'

test('StorageAdapter works cleanly in memory and falls back safely without window', () => {
  const mem = createMemoryStorageAdapter()
  assert.equal(mem.getItem('k1'), null)
  mem.setItem('k1', 'v1')
  assert.equal(mem.getItem('k1'), 'v1')
  mem.removeItem('k1')
  assert.equal(mem.getItem('k1'), null)

  const local = createLocalStorageAdapter()
  local.setItem('access', 'tok-123')
  assert.equal(local.getItem('access'), 'tok-123')
  local.clear()
  assert.equal(local.getItem('access'), null)
  assert.equal(isTauriRuntime(), false)
})

test('authSchemas validate login/register rules including UTF-8 72-byte bcrypt password cap', () => {
  assert.equal(loginSchema.safeParse({ login: 'truong', password: 'secret' }).success, true)
  assert.equal(loginSchema.safeParse({ login: '   ', password: 'secret' }).success, false)

  const validReg = registerSchema.safeParse({
    username: 'bao_truong.1',
    email: 'truong@example.com',
    displayName: 'Nguyễn Bảo Trường',
    password: 'StrongPassword123!',
  })
  assert.equal(validReg.success, true)

  // Invalid username characters
  assert.equal(
    registerSchema.safeParse({
      username: 'bad user!',
      email: 'a@example.com',
      displayName: 'Test',
      password: 'Password123!',
    }).success,
    false,
  )

  // Multibyte Vietnamese password exceeding 72 UTF-8 bytes rejected
  const over72Bytes = 'ế'.repeat(25) // 25 * 3 = 75 UTF-8 bytes
  assert.equal(
    registerSchema.safeParse({
      username: 'valid_user',
      email: 'a@example.com',
      displayName: 'Test',
      password: over72Bytes,
    }).success,
    false,
  )

  assert.match(
    formatAuthErrorMessage(new ApiError(429, 'RATE_LIMITED', 'slow down', 45)),
    /45 giây/,
  )
  assert.match(
    formatAuthErrorMessage(new ApiError(401, 'INVALID_CREDENTIALS', 'bad')),
    /Sai tên đăng nhập/,
  )
})

test('createHttpClient single-flight refreshes once across 3 concurrent 401 requests (TC-AUTH-05)', async () => {
  let accessToken = 'expired-access'
  let refreshToken = 'refresh-v1'
  let refreshCalls = 0
  let authFailures = 0

  const fetchMock: typeof fetch = async (input, init) => {
    const url = String(input)
    if (url.endsWith('/api/v1/auth/refresh')) {
      refreshCalls += 1
      await new Promise((r) => setTimeout(r, 15))
      return new Response(
        JSON.stringify({
          accessToken: 'fresh-access',
          refreshToken: 'refresh-v2',
          user: {
            id: 'u1',
            username: 'alice',
            email: 'alice@example.com',
            displayName: 'Alice',
            avatarUrl: null,
            createdAt: '2026-11-28T00:00:00Z',
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      )
    }

    const headers = init?.headers as Record<string, string> | undefined
    if (headers?.Authorization === 'Bearer expired-access') {
      return new Response(
        JSON.stringify({ error: { code: 'UNAUTHORIZED', message: 'token expired' } }),
        { status: 401, headers: { 'Content-Type': 'application/json' } },
      )
    }
    if (headers?.Authorization === 'Bearer fresh-access') {
      return new Response(JSON.stringify({ ok: true, path: url }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    }
    return new Response(null, { status: 500 })
  }

  const client = createHttpClient({
    baseUrl: 'http://127.0.0.1:8080',
    fetchImpl: fetchMock,
    authHooks: {
      getAccessToken: () => accessToken,
      getRefreshToken: () => refreshToken,
      onTokensRefreshed: (res) => {
        accessToken = res.accessToken
        refreshToken = res.refreshToken
      },
      onAuthFailure: () => {
        authFailures += 1
      },
    },
  })

  const results = await Promise.all([
    client.get<{ ok: boolean }>('/api/v1/users/@me'),
    client.get<{ ok: boolean }>('/api/v1/guilds'),
    client.get<{ ok: boolean }>('/api/v1/channels/c1/messages'),
  ])

  assert.equal(refreshCalls, 1, 'concurrent 401s must coalesce into exactly 1 refresh call')
  assert.equal(authFailures, 0)
  assert.equal(accessToken, 'fresh-access')
  assert.equal(refreshToken, 'refresh-v2')
  assert.ok(results.every((r) => r.ok === true))
})

test('createHttpClient parses 429 Retry-After, handles 204, and invokes onAuthFailure on failed refresh', async () => {
  let authFailures = 0
  const fetchMock: typeof fetch = async (input) => {
    const url = String(input)
    if (url.endsWith('/rate-limited')) {
      return new Response(
        JSON.stringify({ error: { code: 'RATE_LIMITED', message: 'too fast' } }),
        {
          status: 429,
          headers: { 'Content-Type': 'application/json', 'Retry-After': '10' },
        },
      )
    }
    if (url.endsWith('/delete-ok')) {
      return new Response(null, { status: 204 })
    }
    return new Response(
      JSON.stringify({ error: { code: 'UNAUTHORIZED', message: 'invalid token' } }),
      { status: 401, headers: { 'Content-Type': 'application/json' } },
    )
  }

  const client = createHttpClient({
    baseUrl: 'http://127.0.0.1:8080',
    fetchImpl: fetchMock,
    authHooks: {
      getAccessToken: () => 'expired',
      getRefreshToken: () => 'revoked-refresh',
      onTokensRefreshed: () => {},
      onAuthFailure: () => {
        authFailures += 1
      },
    },
  })

  await assert.rejects(
    () => client.post('/rate-limited', { content: 'spam' }),
    (err: unknown) =>
      err instanceof ApiError &&
      err.status === 429 &&
      err.code === 'RATE_LIMITED' &&
      err.retryAfter === 10,
  )

  const delRes = await client.delete('/delete-ok')
  assert.equal(delRes, undefined)

  await assert.rejects(() => client.get('/api/v1/users/@me'), ApiError)
  assert.equal(authFailures, 1)
})
