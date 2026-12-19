export type NotificationPermissionState = 'granted' | 'denied' | 'default' | 'unsupported'

export interface DesktopNotificationPayload {
  title: string
  body: string
  tag?: string
}

export interface NotificationFilterInput {
  enabled: boolean
  dmOnly: boolean
  isDm: boolean
  isSelf: boolean
  isDocumentHidden: boolean
}

interface TauriInternalsLike {
  invoke?: <T = unknown>(cmd: string, args?: Record<string, unknown>) => Promise<T>
}

function getTauriInvoke():
  | (<T = unknown>(cmd: string, args?: Record<string, unknown>) => Promise<T>)
  | null {
  if (typeof window === 'undefined') {
    return null
  }
  const win = window as unknown as { __TAURI_INTERNALS__?: TauriInternalsLike }
  const invoke = win.__TAURI_INTERNALS__?.invoke
  return typeof invoke === 'function' ? invoke.bind(win.__TAURI_INTERNALS__) : null
}

function hasWebNotification(): boolean {
  return typeof globalThis !== 'undefined' && typeof globalThis.Notification === 'function'
}

export function shouldNotifyForMessage(input: NotificationFilterInput): boolean {
  if (!input.enabled || input.isSelf || !input.isDocumentHidden) {
    return false
  }
  if (input.dmOnly && !input.isDm) {
    return false
  }
  return true
}

export async function getNotificationPermission(): Promise<NotificationPermissionState> {
  const invoke = getTauriInvoke()
  if (invoke) {
    try {
      const granted = await invoke<boolean | null>('plugin:notification|is_permission_granted')
      if (granted === true) return 'granted'
      if (granted === false) return 'denied'
      return 'default'
    } catch {
      // Fall through to Web Notification check.
    }
  }

  if (hasWebNotification()) {
    const perm = globalThis.Notification.permission
    if (perm === 'granted' || perm === 'denied' || perm === 'default') {
      return perm
    }
  }

  return 'unsupported'
}

export async function requestNotificationPermission(): Promise<NotificationPermissionState> {
  const invoke = getTauriInvoke()
  if (invoke) {
    try {
      const result = await invoke<string>('plugin:notification|request_permission')
      if (result === 'granted') return 'granted'
      if (result === 'denied') return 'denied'
      if (result === 'prompt' || result === 'prompt-with-rationale' || result === 'default') {
        return 'default'
      }
      const granted = await invoke<boolean | null>('plugin:notification|is_permission_granted')
      return granted === true ? 'granted' : granted === false ? 'denied' : 'default'
    } catch {
      // Fall through to Web Notification API if Tauri command fails.
    }
  }

  if (hasWebNotification() && typeof globalThis.Notification.requestPermission === 'function') {
    const perm = await globalThis.Notification.requestPermission()
    if (perm === 'granted' || perm === 'denied' || perm === 'default') {
      return perm
    }
  }

  return 'unsupported'
}

export async function sendDesktopNotification(
  payload: DesktopNotificationPayload,
): Promise<boolean> {
  const title = payload.title.trim()
  const body = payload.body.trim()
  if (!title) return false

  const invoke = getTauriInvoke()
  if (invoke) {
    try {
      const granted = await invoke<boolean | null>('plugin:notification|is_permission_granted')
      if (granted !== true) {
        return false
      }
      await invoke('plugin:notification|notify', {
        options: {
          title,
          body,
        },
      })
      return true
    } catch {
      // Fall back to Web Notification API below if available.
    }
  }

  if (hasWebNotification() && globalThis.Notification.permission === 'granted') {
    try {
      new globalThis.Notification(title, {
        body,
        tag: payload.tag,
      })
      return true
    } catch {
      return false
    }
  }

  return false
}
