import assert from 'node:assert/strict'
import test from 'node:test'
import {
  createMemoryStorageAdapter,
  createSecureTokenStorage,
  getNotificationPermission,
  requestNotificationPermission,
  sendDesktopNotification,
  shouldNotifyForMessage,
} from '../src/core/platform/index.ts'
import { useNotificationStore } from '../src/features/notifications/notificationStore.ts'

test('shouldNotifyForMessage enforces enabled, visibility, self, and dmOnly rules', () => {
  assert.equal(
    shouldNotifyForMessage({
      enabled: false,
      dmOnly: false,
      isDm: true,
      isSelf: false,
      isDocumentHidden: true,
    }),
    false,
  )
  assert.equal(
    shouldNotifyForMessage({
      enabled: true,
      dmOnly: false,
      isDm: false,
      isSelf: true,
      isDocumentHidden: true,
    }),
    false,
  )
  assert.equal(
    shouldNotifyForMessage({
      enabled: true,
      dmOnly: false,
      isDm: false,
      isSelf: false,
      isDocumentHidden: false,
    }),
    false,
  )
  assert.equal(
    shouldNotifyForMessage({
      enabled: true,
      dmOnly: true,
      isDm: false,
      isSelf: false,
      isDocumentHidden: true,
    }),
    false,
  )
  assert.equal(
    shouldNotifyForMessage({
      enabled: true,
      dmOnly: true,
      isDm: true,
      isSelf: false,
      isDocumentHidden: true,
    }),
    true,
  )
  assert.equal(
    shouldNotifyForMessage({
      enabled: true,
      dmOnly: false,
      isDm: false,
      isSelf: false,
      isDocumentHidden: true,
    }),
    true,
  )
  // Unfocused window (not minimized, e.g. Windows WebView2 switched to browser)
  assert.equal(
    shouldNotifyForMessage({
      enabled: true,
      dmOnly: false,
      isDm: true,
      isSelf: false,
      isDocumentHidden: false,
      isWindowFocused: false,
      isActiveChannel: true,
    }),
    true,
  )
  // Focused window on active channel -> suppress notification
  assert.equal(
    shouldNotifyForMessage({
      enabled: true,
      dmOnly: false,
      isDm: true,
      isSelf: false,
      isDocumentHidden: false,
      isWindowFocused: true,
      isActiveChannel: true,
    }),
    false,
  )
  // Focused window but message arrives in a different channel -> notify
  assert.equal(
    shouldNotifyForMessage({
      enabled: true,
      dmOnly: false,
      isDm: false,
      isSelf: false,
      isDocumentHidden: false,
      isWindowFocused: true,
      isActiveChannel: false,
    }),
    true,
  )
  // dmOnly still suppresses non-DM even when unfocused
  assert.equal(
    shouldNotifyForMessage({
      enabled: true,
      dmOnly: true,
      isDm: false,
      isSelf: false,
      isDocumentHidden: false,
      isWindowFocused: false,
      isActiveChannel: false,
    }),
    false,
  )
})

test('useNotificationStore updates enabled and dmOnly preferences cleanly', () => {
  useNotificationStore.getState().reset()
  assert.equal(useNotificationStore.getState().enabled, false)
  assert.equal(useNotificationStore.getState().dmOnly, false)

  useNotificationStore.getState().setEnabled(true)
  useNotificationStore.getState().setDmOnly(true)
  assert.equal(useNotificationStore.getState().enabled, true)
  assert.equal(useNotificationStore.getState().dmOnly, true)

  useNotificationStore.getState().reset()
  assert.equal(useNotificationStore.getState().enabled, false)
  assert.equal(useNotificationStore.getState().dmOnly, false)
})

test('createSecureTokenStorage uses Tauri plugin:store IPC when present and migrates legacy tokens', async () => {
  const fallback = createMemoryStorageAdapter()
  fallback.setItem('lumiflux.refreshToken', 'legacy-refresh')

  const storeBacking = new Map<string, unknown>()
  const commands: string[] = []

  const prevWindow = (globalThis as unknown as { window?: unknown }).window
  ;(globalThis as unknown as { window: Record<string, unknown> }).window = {
    __TAURI_INTERNALS__: {
      async invoke(cmd: string, args: Record<string, unknown> = {}) {
        commands.push(cmd)
        if (cmd === 'plugin:store|load') return 42
        if (cmd === 'plugin:store|get') {
          const key = String(args.key)
          return storeBacking.has(key) ? [storeBacking.get(key), true] : [null, false]
        }
        if (cmd === 'plugin:store|set') {
          storeBacking.set(String(args.key), args.value)
          return null
        }
        if (cmd === 'plugin:store|delete') {
          return storeBacking.delete(String(args.key))
        }
        if (cmd === 'plugin:store|save') {
          return null
        }
        throw new Error(`Unexpected cmd ${cmd}`)
      },
    },
  }

  try {
    const sec = createSecureTokenStorage({ fallbackStorage: fallback })
    const migrated = await sec.getItem('lumiflux.refreshToken')
    assert.equal(migrated, 'legacy-refresh')
    assert.equal(fallback.getItem('lumiflux.refreshToken'), null)
    assert.equal(storeBacking.get('lumiflux.refreshToken'), 'legacy-refresh')

    await sec.setItem('lumiflux.accessToken', 'jwt-tauri-1')
    assert.equal(sec.getItemSync('lumiflux.accessToken'), 'jwt-tauri-1')
    assert.equal(storeBacking.get('lumiflux.accessToken'), 'jwt-tauri-1')
    assert.equal(fallback.getItem('lumiflux.accessToken'), null)

    await sec.removeItem('lumiflux.accessToken')
    assert.equal(sec.getItemSync('lumiflux.accessToken'), null)
    assert.equal(storeBacking.has('lumiflux.accessToken'), false)
    assert.ok(commands.includes('plugin:store|save'))
  } finally {
    if (prevWindow === undefined) {
      delete (globalThis as unknown as { window?: unknown }).window
    } else {
      ;(globalThis as unknown as { window?: unknown }).window = prevWindow
    }
  }
})

test('desktop notification IPC invokes Tauri plugin:notification commands when granted', async () => {
  let permissionState = 'prompt'
  const notified: Array<Record<string, unknown>> = []

  const prevWindow = (globalThis as unknown as { window?: unknown }).window
  ;(globalThis as unknown as { window: Record<string, unknown> }).window = {
    __TAURI_INTERNALS__: {
      async invoke(cmd: string, args: Record<string, unknown> = {}) {
        if (cmd === 'plugin:notification|is_permission_granted') {
          return permissionState === 'granted' ? true : permissionState === 'denied' ? false : null
        }
        if (cmd === 'plugin:notification|request_permission') {
          permissionState = 'granted'
          return 'granted'
        }
        if (cmd === 'plugin:notification|notify') {
          notified.push((args.options as Record<string, unknown>) ?? {})
          return null
        }
        throw new Error(`Unexpected cmd ${cmd}`)
      },
    },
  }

  try {
    assert.equal(await getNotificationPermission(), 'default')
    assert.equal(
      await sendDesktopNotification({ title: 'Lumiflux', body: 'Should skip before grant' }),
      false,
    )
    assert.equal(await requestNotificationPermission(), 'granted')
    assert.equal(await getNotificationPermission(), 'granted')
    assert.equal(
      await sendDesktopNotification({ title: 'Tin nhắn mới', body: 'Xin chào từ Lumiflux' }),
      true,
    )
    assert.deepEqual(notified, [{ title: 'Tin nhắn mới', body: 'Xin chào từ Lumiflux' }])
  } finally {
    if (prevWindow === undefined) {
      delete (globalThis as unknown as { window?: unknown }).window
    } else {
      ;(globalThis as unknown as { window?: unknown }).window = prevWindow
    }
  }
})
