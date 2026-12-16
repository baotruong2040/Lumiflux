import { create } from 'zustand'

export interface DmState {
  unreadByChannel: Record<string, number>
  incrementUnread: (channelId: string) => void
  markRead: (channelId: string | null | undefined) => void
  clearAll: () => void
}

export function getTotalDmUnread(unreadByChannel: Record<string, number>): number {
  return Object.values(unreadByChannel).reduce((sum, count) => sum + count, 0)
}

export const useDmStore = create<DmState>((set) => ({
  unreadByChannel: {},

  incrementUnread(channelId) {
    if (!channelId) return
    set((state) => ({
      unreadByChannel: {
        ...state.unreadByChannel,
        [channelId]: (state.unreadByChannel[channelId] ?? 0) + 1,
      },
    }))
  },

  markRead(channelId) {
    if (!channelId) return
    set((state) => {
      if (!(channelId in state.unreadByChannel)) {
        return state
      }
      const next = { ...state.unreadByChannel }
      delete next[channelId]
      return { unreadByChannel: next }
    })
  },

  clearAll() {
    set({ unreadByChannel: {} })
  },
}))
