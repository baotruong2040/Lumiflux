type TauriInvokeFn = <T = unknown>(
  cmd: string,
  args?: Record<string, unknown>,
) => Promise<T>

function getTauriInvoke(): TauriInvokeFn | null {
  if (typeof window === 'undefined') return null
  const internals = (
    window as unknown as {
      __TAURI_INTERNALS__?: { invoke?: TauriInvokeFn }
    }
  ).__TAURI_INTERNALS__
  return typeof internals?.invoke === 'function' ? internals.invoke : null
}

export async function getCloseToTrayPreference(): Promise<boolean> {
  const invoke = getTauriInvoke()
  if (!invoke) return true
  try {
    const enabled = await invoke<boolean>('get_close_to_tray')
    return typeof enabled === 'boolean' ? enabled : true
  } catch {
    return true
  }
}

export async function setCloseToTrayPreference(enabled: boolean): Promise<boolean> {
  const invoke = getTauriInvoke()
  if (!invoke) return enabled
  try {
    await invoke('set_close_to_tray', { enabled })
    return enabled
  } catch {
    return !enabled
  }
}
