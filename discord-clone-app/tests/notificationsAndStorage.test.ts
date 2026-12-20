import assert from 'node:assert/strict'
import test from 'node:test'
import {
  createMemoryStorageAdapter,
  createSecureTokenStorage,
  getCloseToTrayPreference,
  getNotificationPermission,
  requestNotificationPermission,
  sendDesktopNotification,
  setCloseToTrayPreference,
  setSoundCueListener,
  shouldNotifyForMessage,
} from '../src/core/platform/index.ts'
import type { SoundCue } from '../src/core/platform/index.ts'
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

test('useNotificationStore updates enabled, dmOnly, soundEnabled, and voiceSoundsEnabled cleanly', () => {
  useNotificationStore.getState().reset()
  assert.equal(useNotificationStore.getState().enabled, false)
  assert.equal(useNotificationStore.getState().dmOnly, false)
  assert.equal(useNotificationStore.getState().soundEnabled, true)
  assert.equal(useNotificationStore.getState().voiceSoundsEnabled, true)

  useNotificationStore.getState().setEnabled(true)
  useNotificationStore.getState().setDmOnly(true)
  useNotificationStore.getState().setSoundEnabled(false)
  useNotificationStore.getState().setVoiceSoundsEnabled(false)
  assert.equal(useNotificationStore.getState().enabled, true)
  assert.equal(useNotificationStore.getState().dmOnly, true)
  assert.equal(useNotificationStore.getState().soundEnabled, false)
  assert.equal(useNotificationStore.getState().voiceSoundsEnabled, false)

  useNotificationStore.getState().reset()
  assert.equal(useNotificationStore.getState().enabled, false)
  assert.equal(useNotificationStore.getState().dmOnly, false)
  assert.equal(useNotificationStore.getState().soundEnabled, true)
  assert.equal(useNotificationStore.getState().voiceSoundsEnabled, true)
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

test('desktop notification IPC invokes show_native_notification and falls back to plugin:notification', async () => {
  let permissionState = 'prompt'
  const nativeCalls: Array<Record<string, unknown>> = []
  const notified: Array<Record<string, unknown>> = []
  const cues: SoundCue[] = []
  let supportNativeCmd = true
  setSoundCueListener((cue) => cues.push(cue))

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
        if (cmd === 'show_native_notification') {
          if (!supportNativeCmd) {
            throw new Error('command not found')
          }
          nativeCalls.push(args)
          return null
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
    assert.equal(
      await sendDesktopNotification({
        title: 'Tin nhắn im lặng',
        body: 'Không phát âm',
        sound: false,
      }),
      true,
    )
    assert.deepEqual(nativeCalls, [
      { title: 'Tin nhắn mới', body: 'Xin chào từ Lumiflux', sound: true },
      { title: 'Tin nhắn im lặng', body: 'Không phát âm', sound: false },
    ])
    assert.deepEqual(notified, [])

    supportNativeCmd = false
    assert.equal(
      await sendDesktopNotification({ title: 'Fallback', body: 'Legacy plugin path' }),
      true,
    )
    assert.deepEqual(notified, [
      { title: 'Fallback', body: 'Legacy plugin path', sound: 'Default' },
    ])
    assert.deepEqual(cues, ['message_notification', 'message_notification'])
  } finally {
    setSoundCueListener(null)
    if (prevWindow === undefined) {
      delete (globalThis as unknown as { window?: unknown }).window
    } else {
      ;(globalThis as unknown as { window?: unknown }).window = prevWindow
    }
  }
})

test('desktop close-to-tray IPC reads and persists preference via Tauri commands', async () => {
  let stored = true
  const calls: Array<{ cmd: string; args?: Record<string, unknown> }> = []
  const prevWindow = (globalThis as unknown as { window?: unknown }).window
  ;(globalThis as unknown as { window: Record<string, unknown> }).window = {
    __TAURI_INTERNALS__: {
      async invoke(cmd: string, args: Record<string, unknown> = {}) {
        calls.push({ cmd, args })
        if (cmd === 'get_close_to_tray') return stored
        if (cmd === 'set_close_to_tray') {
          stored = Boolean(args.enabled)
          return null
        }
        throw new Error(`Unexpected cmd ${cmd}`)
      },
    },
  }

  try {
    assert.equal(await getCloseToTrayPreference(), true)
    assert.equal(await setCloseToTrayPreference(false), false)
    assert.equal(await getCloseToTrayPreference(), false)
    assert.deepEqual(
      calls.map((c) => c.cmd),
      ['get_close_to_tray', 'set_close_to_tray', 'get_close_to_tray'],
    )
  } finally {
    if (prevWindow === undefined) {
      delete (globalThis as unknown as { window?: unknown }).window
    } else {
      ;(globalThis as unknown as { window?: unknown }).window = prevWindow
    }
  }
})
