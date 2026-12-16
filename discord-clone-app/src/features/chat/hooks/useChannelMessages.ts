import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useMemo } from 'react'
import { messageApi } from '../../../core/api'
import type { Message, MessageAttachment, MessageReplyRef, User } from '../../../core/api'
import type { ChatMessage } from '../types'
import {
  applyReactionAdd,
  applyReactionRemove,
  flattenPagesChronologically,
  formatChatError,
  generateNonce,
  markOptimisticFailed,
  removeMessageFromPages,
  resolveOptimisticMessage,
  updateMessageInPages,
  upsertOptimisticMessage,
} from '../utils/messageHelpers'
import type { MessagesInfiniteData } from '../utils/messageHelpers'

const PAGE_LIMIT = 50

export interface SendMessageOptions {
  replyTarget?: Message | null
  attachments?: MessageAttachment[]
}

function toOptimisticReplyRef(target: Message | null | undefined): MessageReplyRef | null {
  if (!target) return null
  return {
    id: target.id,
    authorId: target.author.id,
    authorUsername: target.author.username,
    displayName: target.author.displayName,
    content: target.content.slice(0, 160),
    deleted: false,
  }
}

export function useChannelMessages(channelId: string | null, currentUser: User | null) {
  const queryClient = useQueryClient()
  const queryKey = useMemo(() => ['messages', channelId] as const, [channelId])

  const messagesQuery = useInfiniteQuery({
    queryKey,
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ pageParam }) => {
      if (!channelId) return []
      return messageApi.listMessages(channelId, {
        before: pageParam,
        limit: PAGE_LIMIT,
      })
    },
    getNextPageParam: (lastPage) => {
      if (lastPage.length < PAGE_LIMIT) {
        return undefined
      }
      return lastPage[lastPage.length - 1]?.id
    },
    enabled: Boolean(channelId && currentUser),
  })

  const messages = useMemo(
    () => flattenPagesChronologically(messagesQuery.data?.pages),
    [messagesQuery.data?.pages],
  )

  async function sendWithNonce(
    trimmedContent: string,
    existingNonce?: string,
    replyToId?: string | null,
    replyRef?: MessageReplyRef | null,
    attachments?: MessageAttachment[],
  ): Promise<void> {
    if (!channelId || !currentUser) return
    const nonce = existingNonce ?? generateNonce()

    const optimisticMsg: ChatMessage = {
      id: `optimistic-${nonce}`,
      channelId,
      author: {
        id: currentUser.id,
        username: currentUser.username,
        displayName: currentUser.displayName,
        avatarUrl: currentUser.avatarUrl,
      },
      content: trimmedContent,
      nonce,
      replyToId: replyToId ?? null,
      replyTo: replyRef ?? null,
      attachments: attachments ?? [],
      editedAt: null,
      createdAt: new Date().toISOString(),
      optimisticStatus: 'sending',
    }

    queryClient.setQueryData<MessagesInfiniteData>(queryKey, (old) =>
      upsertOptimisticMessage(old, optimisticMsg),
    )

    try {
      const created = await messageApi.sendMessage(channelId, {
        content: trimmedContent,
        nonce,
        replyToId: replyToId ?? undefined,
        attachmentIds:
          attachments && attachments.length > 0 ? attachments.map((a) => a.id) : undefined,
      })
      queryClient.setQueryData<MessagesInfiniteData>(queryKey, (old) =>
        resolveOptimisticMessage(old, nonce, created),
      )
    } catch (err) {
      const errorMessage = formatChatError(err)
      queryClient.setQueryData<MessagesInfiniteData>(queryKey, (old) =>
        markOptimisticFailed(old, nonce, errorMessage),
      )
      throw err
    }
  }

  const editMutation = useMutation({
    mutationFn: ({ messageId, content }: { messageId: string; content: string }) => {
      if (!channelId) {
        return Promise.reject(new Error('Missing active channel'))
      }
      return messageApi.updateMessage(channelId, messageId, { content })
    },
    onSuccess: (updated) => {
      queryClient.setQueryData<MessagesInfiniteData>(queryKey, (old) =>
        updateMessageInPages(old, updated),
      )
    },
  })

  const deleteMutation = useMutation({
    mutationFn: (messageId: string) => {
      if (!channelId) {
        return Promise.reject(new Error('Missing active channel'))
      }
      return messageApi.deleteMessage(channelId, messageId)
    },
    onSuccess: (_, messageId) => {
      queryClient.setQueryData<MessagesInfiniteData>(queryKey, (old) =>
        removeMessageFromPages(old, messageId),
      )
    },
  })

  function dismissFailedMessage(idOrNonce: string) {
    queryClient.setQueryData<MessagesInfiniteData>(queryKey, (old) =>
      removeMessageFromPages(old, idOrNonce),
    )
  }

  async function toggleReaction(msg: ChatMessage, emoji: string): Promise<void> {
    if (!channelId || !currentUser || msg.optimisticStatus) return
    const alreadyReacted = Boolean(msg.reactions?.some((r) => r.emoji === emoji && r.me))

    if (alreadyReacted) {
      queryClient.setQueryData<MessagesInfiniteData>(queryKey, (old) =>
        applyReactionRemove(old, msg.id, emoji, true),
      )
      try {
        await messageApi.removeReaction(channelId, msg.id, emoji)
      } catch (err) {
        queryClient.setQueryData<MessagesInfiniteData>(queryKey, (old) =>
          applyReactionAdd(old, msg.id, emoji, true),
        )
        throw err
      }
    } else {
      queryClient.setQueryData<MessagesInfiniteData>(queryKey, (old) =>
        applyReactionAdd(old, msg.id, emoji, true),
      )
      try {
        await messageApi.addReaction(channelId, msg.id, emoji)
      } catch (err) {
        queryClient.setQueryData<MessagesInfiniteData>(queryKey, (old) =>
          applyReactionRemove(old, msg.id, emoji, true),
        )
        throw err
      }
    }
  }

  return {
    messages,
    isLoading: messagesQuery.isLoading,
    isError: messagesQuery.isError,
    error: messagesQuery.error,
    hasNextPage: Boolean(messagesQuery.hasNextPage),
    isFetchingNextPage: messagesQuery.isFetchingNextPage,
    fetchNextPage: messagesQuery.fetchNextPage,
    refetch: messagesQuery.refetch,
    sendMessage: (content: string, options?: SendMessageOptions) =>
      sendWithNonce(
        content,
        undefined,
        options?.replyTarget?.id ?? null,
        toOptimisticReplyRef(options?.replyTarget),
        options?.attachments,
      ),
    retryMessage: (msg: ChatMessage) =>
      sendWithNonce(
        msg.content,
        msg.nonce ?? undefined,
        msg.replyToId ?? null,
        msg.replyTo ?? null,
        msg.attachments,
      ),
    dismissFailedMessage,
    editMessage: (messageId: string, content: string) =>
      editMutation.mutateAsync({ messageId, content }),
    isEditing: editMutation.isPending,
    deleteMessage: (messageId: string) => deleteMutation.mutateAsync(messageId),
    isDeleting: deleteMutation.isPending,
    toggleReaction,
  }
}
