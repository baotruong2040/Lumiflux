import type { QueryClient } from '@tanstack/react-query'
import type { Channel, DMChannel, Guild, GuildMember, Message } from '../../core/api'
import type { GatewayEvent } from '../../core/gateway'
import { isAppWindowFocused, sendDesktopNotification, shouldNotifyForMessage } from '../../core/platform'
import { useAuthStore } from '../auth/store/authStore'
import {
  applyReactionAdd,
  applyReactionRemove,
  patchMessageInPages,
  removeMessageFromPages,
  upsertIncomingMessage,
} from '../chat/utils/messageHelpers'
import type { MessagesInfiniteData } from '../chat/utils/messageHelpers'
import { useDmStore } from '../dm/dmStore'
import { useNotificationStore } from '../notifications/notificationStore'
import { voiceManager } from '../voice/VoiceManager'
import { useVoiceStore } from '../voice/voiceStore'
import { useWorkspaceStore } from '../workspace/store/workspaceStore'
import { useTypingStore } from './typingStore'

function sortChannels(list: Channel[]): Channel[] {
  return [...list].sort((a, b) => a.position - b.position || a.id.localeCompare(b.id))
}

export function applyGatewayEventToCache(
  queryClient: QueryClient,
  event: GatewayEvent,
  currentUserId: string | null,
  activeChannelId?: string | null,
): void {
  switch (event.t) {
    case 'MESSAGE_CREATE': {
      const msg: Message = {
        id: event.d.id,
        channelId: event.d.channelId,
        author: event.d.author,
        content: event.d.content,
        nonce: event.d.nonce,
        replyToId: event.d.replyToId ?? null,
        replyTo: event.d.replyTo ?? null,
        reactions: [],
        attachments: event.d.attachments ?? [],
        editedAt: event.d.editedAt,
        createdAt: event.d.createdAt,
      }
      queryClient.setQueryData<MessagesInfiniteData>(['messages', event.d.channelId], (old) =>
        upsertIncomingMessage(old, msg),
      )
      useTypingStore.getState().clearUserTyping(event.d.channelId, event.d.author.id)
      const currentChannelId =
        activeChannelId !== undefined
          ? activeChannelId
          : useWorkspaceStore.getState().activeChannelId
      const isDm = event.d.guildId === null
      if (isDm) {
        void queryClient.invalidateQueries({ queryKey: ['dms'] })
        if (
          event.d.channelId !== currentChannelId &&
          (!currentUserId || event.d.author.id !== currentUserId)
        ) {
          useDmStore.getState().incrementUnread(event.d.channelId)
        }
      }

      const notifPrefs = useNotificationStore.getState()
      const isSelf = Boolean(currentUserId && event.d.author.id === currentUserId)
      const isDocumentHidden = typeof document !== 'undefined' && document.hidden
      const isWindowFocused = isAppWindowFocused()
      const isActiveChannel = Boolean(currentChannelId && event.d.channelId === currentChannelId)
      if (
        shouldNotifyForMessage({
          enabled: notifPrefs.enabled,
          dmOnly: notifPrefs.dmOnly,
          isDm,
          isSelf,
          isDocumentHidden,
          isWindowFocused,
          isActiveChannel,
        })
      ) {
        const sender = event.d.author.displayName || event.d.author.username
        const trimmed = event.d.content.trim()
        const body = trimmed
          ? trimmed.slice(0, 140)
          : event.d.attachments && event.d.attachments.length > 0
            ? 'Đã gửi một hình ảnh đính kèm.'
            : 'Đã gửi một tin nhắn mới.'
        void sendDesktopNotification({
          title: isDm ? `Tin nhắn riêng từ ${sender}` : `Tin nhắn mới từ ${sender}`,
          body,
          tag: `msg-${event.d.channelId}`,
          sound: notifPrefs.soundEnabled,
        })
      }
      return
    }

    case 'MESSAGE_UPDATE': {
      queryClient.setQueryData<MessagesInfiniteData>(['messages', event.d.channelId], (old) =>
        patchMessageInPages(old, event.d.id, {
          content: event.d.content,
          editedAt: event.d.editedAt,
        }),
      )
      return
    }

    case 'MESSAGE_DELETE': {
      queryClient.setQueryData<MessagesInfiniteData>(['messages', event.d.channelId], (old) =>
        removeMessageFromPages(old, event.d.id),
      )
      return
    }

    case 'MESSAGE_REACTION_ADD': {
      const isSelf = Boolean(currentUserId && event.d.userId === currentUserId)
      queryClient.setQueryData<MessagesInfiniteData>(['messages', event.d.channelId], (old) =>
        applyReactionAdd(old, event.d.messageId, event.d.emoji, isSelf),
      )
      return
    }

    case 'MESSAGE_REACTION_REMOVE': {
      const isSelf = Boolean(currentUserId && event.d.userId === currentUserId)
      queryClient.setQueryData<MessagesInfiniteData>(['messages', event.d.channelId], (old) =>
        applyReactionRemove(old, event.d.messageId, event.d.emoji, isSelf),
      )
      return
    }

    case 'CHANNEL_CREATE': {
      const { guildId, channel } = event.d
      queryClient.setQueryData<Channel[]>(['channels', guildId], (old) => {
        if (!old) return old
        if (old.some((c) => c.id === channel.id)) {
          return sortChannels(old.map((c) => (c.id === channel.id ? channel : c)))
        }
        return sortChannels([...old, channel])
      })
      return
    }

    case 'CHANNEL_UPDATE': {
      const { guildId, channel } = event.d
      queryClient.setQueryData<Channel[]>(['channels', guildId], (old) => {
        if (!old) return old
        if (!old.some((c) => c.id === channel.id)) {
          return sortChannels([...old, channel])
        }
        return sortChannels(old.map((c) => (c.id === channel.id ? channel : c)))
      })
      return
    }

    case 'CHANNEL_DELETE': {
      const { guildId, channel } = event.d
      queryClient.setQueryData<Channel[]>(['channels', guildId], (old) =>
        old ? old.filter((c) => c.id !== channel.id) : old,
      )
      queryClient.removeQueries({ queryKey: ['messages', channel.id] })
      useTypingStore.getState().clearChannel(channel.id)
      useVoiceStore.getState().clearChannel(guildId, channel.id)
      if (useVoiceStore.getState().activeChannelId === channel.id) {
        voiceManager.leave({ sendFrame: false })
      }
      return
    }

    case 'GUILD_MEMBER_ADD': {
      const { guildId, user, role, nickname, joinedAt } = event.d
      queryClient.setQueryData<GuildMember[]>(['members', guildId], (old) => {
        if (!old) return old
        if (old.some((m) => m.userId === user.id)) {
          return old
        }
        const added: GuildMember = {
          guildId,
          userId: user.id,
          nickname: nickname ?? null,
          role,
          online: true,
          joinedAt: joinedAt ?? new Date().toISOString(),
          user: {
            id: user.id,
            username: user.username,
            email: '',
            displayName: user.displayName,
            avatarUrl: user.avatarUrl,
            createdAt: joinedAt ?? new Date().toISOString(),
          },
        }
        return [...old, added]
      })
      void queryClient.invalidateQueries({ queryKey: ['members', guildId] })
      if (currentUserId && user.id === currentUserId) {
        void queryClient.invalidateQueries({ queryKey: ['guilds'] })
      }
      return
    }

    case 'GUILD_MEMBER_UPDATE': {
      const { guildId, userId, role } = event.d
      const roleRank = { owner: 0, admin: 1, member: 2 } as const
      queryClient.setQueryData<GuildMember[]>(['members', guildId], (old) => {
        if (!old) return old
        return old
          .map((m) => (m.userId === userId ? { ...m, role } : m))
          .sort((a, b) => roleRank[a.role] - roleRank[b.role] || a.joinedAt.localeCompare(b.joinedAt))
      })
      if (role === 'owner') {
        queryClient.setQueryData<Guild[]>(['guilds'], (old) =>
          old ? old.map((g) => (g.id === guildId ? { ...g, ownerId: userId } : g)) : old,
        )
      }
      return
    }

    case 'GUILD_MEMBER_REMOVE': {
      const { guildId, user } = event.d
      queryClient.setQueryData<GuildMember[]>(['members', guildId], (old) =>
        old ? old.filter((m) => m.userId !== user.id) : old,
      )
      useVoiceStore.getState().applyVoiceStateUpdate(guildId, user.id, null, null)
      if (currentUserId && user.id === currentUserId) {
        useVoiceStore.getState().clearGuild(guildId)
        if (useVoiceStore.getState().activeGuildId === guildId) {
          voiceManager.leave({ sendFrame: false })
        }
        queryClient.setQueryData<Guild[]>(['guilds'], (old) =>
          old ? old.filter((g) => g.id !== guildId) : old,
        )
        queryClient.removeQueries({ queryKey: ['channels', guildId] })
        queryClient.removeQueries({ queryKey: ['members', guildId] })
        queryClient.removeQueries({ queryKey: ['voice-states', guildId] })
      }
      return
    }

    case 'GUILD_UPDATE': {
      const { guild } = event.d
      queryClient.setQueryData<Guild[]>(['guilds'], (old) =>
        old ? old.map((g) => (g.id === guild.id ? { ...g, ...guild } : g)) : old,
      )
      return
    }

    case 'USER_UPDATE': {
      const { user } = event.d
      const currentAuthUser = useAuthStore.getState().user
      if (currentAuthUser && currentAuthUser.id === user.id) {
        useAuthStore.getState().setUser({
          ...currentAuthUser,
          displayName: user.displayName,
          avatarUrl: user.avatarUrl,
        })
      }
      queryClient.setQueriesData<GuildMember[]>({ queryKey: ['members'] }, (old) =>
        old
          ? old.map((m) =>
              m.userId === user.id
                ? {
                    ...m,
                    user: {
                      ...m.user,
                      displayName: user.displayName,
                      avatarUrl: user.avatarUrl,
                    },
                  }
                : m,
            )
          : old,
      )
      queryClient.setQueryData<DMChannel[]>(['dms'], (old) =>
        old
          ? old.map((dm) =>
              dm.peer.id === user.id
                ? {
                    ...dm,
                    peer: {
                      ...dm.peer,
                      displayName: user.displayName,
                      avatarUrl: user.avatarUrl,
                    },
                  }
                : dm,
            )
          : old,
      )
      queryClient.setQueriesData<MessagesInfiniteData>({ queryKey: ['messages'] }, (old) => {
        if (!old) return old
        let changed = false
        const nextPages = old.pages.map((page) =>
          page.map((msg) => {
            const matchAuthor = msg.author.id === user.id
            const matchReply = msg.replyTo && msg.replyTo.authorId === user.id
            if (!matchAuthor && !matchReply) return msg
            changed = true
            return {
              ...msg,
              author: matchAuthor
                ? { ...msg.author, displayName: user.displayName, avatarUrl: user.avatarUrl }
                : msg.author,
              replyTo:
                matchReply && msg.replyTo
                  ? { ...msg.replyTo, displayName: user.displayName }
                  : msg.replyTo,
            }
          }),
        )
        return changed ? { ...old, pages: nextPages } : old
      })
      return
    }

    case 'GUILD_DELETE': {
      const { guildId } = event.d
      useVoiceStore.getState().clearGuild(guildId)
      if (useVoiceStore.getState().activeGuildId === guildId) {
        voiceManager.leave({ sendFrame: false })
      }
      queryClient.setQueryData<Guild[]>(['guilds'], (old) =>
        old ? old.filter((g) => g.id !== guildId) : old,
      )
      queryClient.removeQueries({ queryKey: ['channels', guildId] })
      queryClient.removeQueries({ queryKey: ['members', guildId] })
      queryClient.removeQueries({ queryKey: ['voice-states', guildId] })
      return
    }

    case 'PRESENCE_UPDATE': {
      const online = event.d.status === 'online'
      queryClient.setQueriesData<GuildMember[]>({ queryKey: ['members'] }, (old) =>
        old
          ? old.map((m) => (m.userId === event.d.userId ? { ...m, online } : m))
          : old,
      )
      return
    }

    case 'USER_TYPING': {
      if (!currentUserId || event.d.userId !== currentUserId) {
        useTypingStore
          .getState()
          .recordTyping(event.d.channelId, event.d.userId, event.d.username)
      }
      return
    }

    case 'VOICE_JOINED': {
      voiceManager.handleVoiceJoined(event.d, currentUserId)
      return
    }

    case 'VOICE_STATE_UPDATE': {
      voiceManager.handleVoiceStateUpdate(
        event.d.guildId,
        event.d.userId,
        event.d.channelId,
        event.d.state,
        currentUserId,
      )
      return
    }

    case 'VOICE_SPEAKING': {
      useVoiceStore.getState().setUserSpeaking(event.d.userId, event.d.speaking)
      return
    }

    case 'VOICE_SIGNAL': {
      void voiceManager.handleSignal(event.d, currentUserId)
      return
    }

    case 'READY': {
      voiceManager.onGatewayReady(event.d.sessionId, currentUserId)
      return
    }

    case 'HEARTBEAT_ACK':
    case 'ERROR':
      return
  }
}

export function handleGatewayResync(queryClient: QueryClient): void {
  void queryClient.invalidateQueries({ queryKey: ['guilds'] })
  void queryClient.invalidateQueries({ queryKey: ['channels'] })
  void queryClient.invalidateQueries({ queryKey: ['members'] })
  void queryClient.invalidateQueries({ queryKey: ['messages'] })
  void queryClient.invalidateQueries({ queryKey: ['dms'] })
  void queryClient.invalidateQueries({ queryKey: ['voice-states'] })
}
