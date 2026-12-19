import { create } from 'zustand'
import { storage } from '../../core/platform'

export const NOTIFICATION_PREFS_KEY = 'lumiflux.notifications.v1'

export interface NotificationPrefs {
  enabled: boolean
  dmOnly: boolean
}

export interface NotificationStoreState extends NotificationPrefs {
  setEnabled: (enabled: boolean) => void
  setDmOnly: (dmOnly: boolean) => void
  reset: () => void
}

const DEFAULT_PREFS: NotificationPrefs = {
  enabled: false,
  dmOnly: false,
}

function loadPrefs(): NotificationPrefs {
  const raw = storage.getItem(NOTIFICATION_PREFS_KEY)
  if (!raw) return DEFAULT_PREFS
  try {
    const parsed = JSON.parse(raw) as Partial<NotificationPrefs>
    return {
      enabled: typeof parsed.enabled === 'boolean' ? parsed.enabled : false,
      dmOnly: typeof parsed.dmOnly === 'boolean' ? parsed.dmOnly : false,
    }
  } catch {
    return DEFAULT_PREFS
  }
}

function savePrefs(prefs: NotificationPrefs): void {
  storage.setItem(NOTIFICATION_PREFS_KEY, JSON.stringify(prefs))
}

const initialPrefs = loadPrefs()

export const useNotificationStore = create<NotificationStoreState>((set, get) => ({
  enabled: initialPrefs.enabled,
  dmOnly: initialPrefs.dmOnly,

  setEnabled(enabled) {
    const next: NotificationPrefs = {
      enabled,
      dmOnly: get().dmOnly,
    }
    savePrefs(next)
    set(next)
  },

  setDmOnly(dmOnly) {
    const next: NotificationPrefs = {
      enabled: get().enabled,
      dmOnly,
    }
    savePrefs(next)
    set(next)
  },

  reset() {
    storage.removeItem(NOTIFICATION_PREFS_KEY)
    set(DEFAULT_PREFS)
  },
}))
