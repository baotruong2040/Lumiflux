/**
 * Platform-agnostic key-value storage abstraction shared between Web and Tauri 2 (ADR-008).
 */
export interface StorageAdapter {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
  clear(): void
}

export function createMemoryStorageAdapter(): StorageAdapter {
  const store = new Map<string, string>()
  return {
    getItem(key) {
      return store.get(key) ?? null
    },
    setItem(key, value) {
      store.set(key, value)
    },
    removeItem(key) {
      store.delete(key)
    },
    clear() {
      store.clear()
    },
  }
}

export function createLocalStorageAdapter(): StorageAdapter {
  const fallback = createMemoryStorageAdapter()

  const getNativeStorage = (): Storage | null => {
    if (typeof window === 'undefined') {
      return null
    }
    try {
      return window.localStorage
    } catch {
      return null
    }
  }

  return {
    getItem(key) {
      const native = getNativeStorage()
      if (!native) return fallback.getItem(key)
      try {
        return native.getItem(key)
      } catch {
        return fallback.getItem(key)
      }
    },
    setItem(key, value) {
      const native = getNativeStorage()
      if (!native) {
        fallback.setItem(key, value)
        return
      }
      try {
        native.setItem(key, value)
      } catch {
        fallback.setItem(key, value)
      }
    },
    removeItem(key) {
      const native = getNativeStorage()
      if (!native) {
        fallback.removeItem(key)
        return
      }
      try {
        native.removeItem(key)
      } catch {
        fallback.removeItem(key)
      }
    },
    clear() {
      const native = getNativeStorage()
      if (!native) {
        fallback.clear()
        return
      }
      try {
        native.clear()
      } catch {
        fallback.clear()
      }
    },
  }
}

export interface SecureTokenStorage {
  getItemSync(key: string): string | null
  getItem(key: string): Promise<string | null>
  setItem(key: string, value: string): Promise<void>
  removeItem(key: string): Promise<void>
}

interface TauriInternalsLike {
  invoke?: <T = unknown>(cmd: string, args?: Record<string, unknown>) => Promise<T>
}

export interface CreateSecureTokenStorageOptions {
  storePath?: string
  fallbackStorage?: StorageAdapter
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

export function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window
}

export const storage: StorageAdapter = createLocalStorageAdapter()

export function createSecureTokenStorage(
  options?: CreateSecureTokenStorageOptions,
): SecureTokenStorage {
  const storePath = options?.storePath ?? 'auth.secure.json'
  const fallback = options?.fallbackStorage ?? storage
  const memoryMirror = new Map<string, string | null>()
  let ridPromise: Promise<number> | null = null

  async function resolveStoreRid(
    invoke: <T = unknown>(cmd: string, args?: Record<string, unknown>) => Promise<T>,
  ): Promise<number> {
    if (!ridPromise) {
      ridPromise = invoke<number>('plugin:store|load', { path: storePath }).catch((err) => {
        ridPromise = null
        throw err
      })
    }
    return ridPromise
  }

  return {
    getItemSync(key) {
      if (memoryMirror.has(key)) {
        return memoryMirror.get(key) ?? null
      }
      return fallback.getItem(key)
    },

    async getItem(key) {
      const invoke = getTauriInvoke()
      if (!invoke) {
        return fallback.getItem(key)
      }

      try {
        const rid = await resolveStoreRid(invoke)
        const result = await invoke<[unknown, boolean]>('plugin:store|get', { rid, key })
        const exists = Array.isArray(result) && result[1] === true
        const value = exists && typeof result[0] === 'string' ? result[0] : null
        if (value !== null) {
          memoryMirror.set(key, value)
          if (fallback.getItem(key) !== null) {
            fallback.removeItem(key)
          }
          return value
        }

        const legacy = fallback.getItem(key)
        if (legacy !== null) {
          await invoke('plugin:store|set', { rid, key, value: legacy })
          await invoke('plugin:store|save', { rid })
          fallback.removeItem(key)
          memoryMirror.set(key, legacy)
          return legacy
        }

        memoryMirror.set(key, null)
        return null
      } catch {
        return memoryMirror.get(key) ?? fallback.getItem(key)
      }
    },

    async setItem(key, value) {
      memoryMirror.set(key, value)
      const invoke = getTauriInvoke()
      if (!invoke) {
        fallback.setItem(key, value)
        return
      }

      try {
        const rid = await resolveStoreRid(invoke)
        await invoke('plugin:store|set', { rid, key, value })
        await invoke('plugin:store|save', { rid })
        if (fallback.getItem(key) !== null) {
          fallback.removeItem(key)
        }
      } catch {
        fallback.setItem(key, value)
      }
    },

    async removeItem(key) {
      memoryMirror.set(key, null)
      fallback.removeItem(key)
      const invoke = getTauriInvoke()
      if (!invoke) {
        return
      }

      try {
        const rid = await resolveStoreRid(invoke)
        await invoke('plugin:store|delete', { rid, key })
        await invoke('plugin:store|save', { rid })
      } catch {
        // Fallback cleanup already performed above.
      }
    },
  }
}

export const secureTokenStorage: SecureTokenStorage = createSecureTokenStorage()

