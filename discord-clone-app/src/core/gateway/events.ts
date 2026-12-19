import { z } from 'zod'

const publicUserSchema = z.object({
  id: z.string(),
  username: z.string(),
  displayName: z.string(),
  avatarUrl: z.string().nullish().transform((v) => v ?? null),
})

const channelSchema = z.object({
  id: z.string(),
  guildId: z.string().nullish().transform((v) => v ?? null),
  name: z.string(),
  type: z.number(),
  topic: z.string().nullish().transform((v) => v ?? null),
  position: z.number(),
  createdAt: z.string(),
})

export const readyFrameSchema = z.object({
  t: z.literal('READY'),
  d: z.object({
    userId: z.string(),
    sessionId: z.string().optional(),
    guildIds: z.array(z.string()),
    heartbeatIntervalMs: z.number().int().positive(),
  }),
})

export const heartbeatAckFrameSchema = z.object({
  t: z.literal('HEARTBEAT_ACK'),
  d: z.record(z.string(), z.unknown()).optional(),
})

export const errorFrameSchema = z.object({
  t: z.literal('ERROR'),
  d: z.object({
    code: z.string(),
    message: z.string(),
  }),
})

const replyRefSchema = z.object({
  id: z.string(),
  authorId: z.string(),
  authorUsername: z.string(),
  displayName: z.string(),
  content: z.string(),
  deleted: z.boolean(),
})

const attachmentSchema = z.object({
  id: z.string(),
  channelId: z.string(),
  messageId: z.string().nullish().transform((v) => v ?? null),
  filename: z.string(),
  contentType: z.string(),
  sizeBytes: z.number(),
  width: z.number().nullish().transform((v) => v ?? null),
  height: z.number().nullish().transform((v) => v ?? null),
  url: z.string(),
  createdAt: z.string(),
})

export const messageCreateFrameSchema = z.object({
  t: z.literal('MESSAGE_CREATE'),
  d: z.object({
    id: z.string(),
    channelId: z.string(),
    guildId: z.string().nullish().transform((v) => v ?? null),
    author: publicUserSchema,
    content: z.string(),
    nonce: z.string().nullish().transform((v) => v ?? null),
    replyToId: z.string().nullish().transform((v) => v ?? null),
    replyTo: replyRefSchema.nullish().transform((v) => v ?? null),
    attachments: z.array(attachmentSchema).optional(),
    editedAt: z.string().nullish().transform((v) => v ?? null),
    createdAt: z.string(),
  }),
})

export const messageUpdateFrameSchema = z.object({
  t: z.literal('MESSAGE_UPDATE'),
  d: z.object({
    id: z.string(),
    channelId: z.string(),
    guildId: z.string().nullish().transform((v) => v ?? null),
    content: z.string(),
    editedAt: z.string().nullish().transform((v) => v ?? null),
  }),
})

export const messageDeleteFrameSchema = z.object({
  t: z.literal('MESSAGE_DELETE'),
  d: z.object({
    id: z.string(),
    channelId: z.string(),
    guildId: z.string().nullish().transform((v) => v ?? null),
  }),
})

export const messageReactionAddFrameSchema = z.object({
  t: z.literal('MESSAGE_REACTION_ADD'),
  d: z.object({
    channelId: z.string(),
    guildId: z.string().nullish().transform((v) => v ?? null),
    messageId: z.string(),
    userId: z.string(),
    emoji: z.string(),
  }),
})

export const messageReactionRemoveFrameSchema = z.object({
  t: z.literal('MESSAGE_REACTION_REMOVE'),
  d: z.object({
    channelId: z.string(),
    guildId: z.string().nullish().transform((v) => v ?? null),
    messageId: z.string(),
    userId: z.string(),
    emoji: z.string(),
  }),
})

export const channelCreateFrameSchema = z.object({
  t: z.literal('CHANNEL_CREATE'),
  d: z.object({
    guildId: z.string(),
    channel: channelSchema,
  }),
})

export const channelUpdateFrameSchema = z.object({
  t: z.literal('CHANNEL_UPDATE'),
  d: z.object({
    guildId: z.string(),
    channel: channelSchema,
  }),
})

export const channelDeleteFrameSchema = z.object({
  t: z.literal('CHANNEL_DELETE'),
  d: z.object({
    guildId: z.string(),
    channel: channelSchema,
  }),
})

export const guildMemberAddFrameSchema = z.object({
  t: z.literal('GUILD_MEMBER_ADD'),
  d: z.object({
    guildId: z.string(),
    user: publicUserSchema,
    role: z.enum(['owner', 'admin', 'member']).optional().default('member'),
    nickname: z.string().nullish().transform((v) => v ?? null),
    joinedAt: z.string().optional(),
  }),
})

export const guildMemberUpdateFrameSchema = z.object({
  t: z.literal('GUILD_MEMBER_UPDATE'),
  d: z.object({
    guildId: z.string(),
    userId: z.string(),
    role: z.enum(['owner', 'admin', 'member']),
  }),
})

export const guildMemberRemoveFrameSchema = z.object({
  t: z.literal('GUILD_MEMBER_REMOVE'),
  d: z.object({
    guildId: z.string(),
    user: publicUserSchema,
  }),
})

export const guildDeleteFrameSchema = z.object({
  t: z.literal('GUILD_DELETE'),
  d: z.object({
    guildId: z.string(),
  }),
})

export const guildUpdateFrameSchema = z.object({
  t: z.literal('GUILD_UPDATE'),
  d: z.object({
    guild: z.object({
      id: z.string(),
      name: z.string(),
      iconUrl: z.string().nullish().transform((v) => v ?? null),
      ownerId: z.string(),
      createdAt: z.string(),
    }),
  }),
})

export const userUpdateFrameSchema = z.object({
  t: z.literal('USER_UPDATE'),
  d: z.object({
    user: publicUserSchema,
  }),
})

export const presenceUpdateFrameSchema = z.object({
  t: z.literal('PRESENCE_UPDATE'),
  d: z.object({
    userId: z.string(),
    status: z.enum(['online', 'offline']),
  }),
})

export const userTypingFrameSchema = z.object({
  t: z.literal('USER_TYPING'),
  d: z.object({
    channelId: z.string(),
    guildId: z.string().nullish().transform((v) => v ?? null),
    userId: z.string(),
    username: z.string(),
    timestamp: z.number(),
  }),
})

const iceServerSchema = z.object({
  urls: z.array(z.string()),
  username: z.string().optional(),
  credential: z.string().optional(),
})

const voiceStateSchema = z.object({
  guildId: z.string(),
  channelId: z.string(),
  userId: z.string(),
  sessionId: z.string(),
  username: z.string(),
  displayName: z.string(),
  avatarUrl: z.string().nullish().transform((v) => v ?? null),
  selfMute: z.boolean(),
  selfDeaf: z.boolean(),
  joinedAt: z.string(),
})

export const voiceJoinedFrameSchema = z.object({
  t: z.literal('VOICE_JOINED'),
  d: z.object({
    guildId: z.string(),
    channelId: z.string(),
    sessionId: z.string(),
    selfState: voiceStateSchema,
    participants: z.array(voiceStateSchema),
    iceServers: z.array(iceServerSchema).default([]),
  }),
})

export const voiceStateUpdateFrameSchema = z.object({
  t: z.literal('VOICE_STATE_UPDATE'),
  d: z.object({
    guildId: z.string(),
    userId: z.string(),
    channelId: z.string().nullish().transform((v) => v ?? null),
    state: voiceStateSchema.nullish().transform((v) => v ?? null),
  }),
})

export const voiceSpeakingFrameSchema = z.object({
  t: z.literal('VOICE_SPEAKING'),
  d: z.object({
    guildId: z.string(),
    channelId: z.string(),
    userId: z.string(),
    speaking: z.boolean(),
  }),
})

export const voiceSignalFrameSchema = z.object({
  t: z.literal('VOICE_SIGNAL'),
  d: z.object({
    guildId: z.string(),
    channelId: z.string(),
    fromUserId: z.string(),
    fromSessionId: z.string().optional(),
    toUserId: z.string(),
    toSessionId: z.string().optional(),
    type: z.enum(['offer', 'answer', 'candidate']),
    sdp: z.string().optional(),
    candidate: z
      .object({
        candidate: z.string().optional(),
        sdpMid: z.string().nullish(),
        sdpMLineIndex: z.number().nullish(),
        usernameFragment: z.string().nullish(),
      })
      .passthrough()
      .optional(),
  }),
})

export const gatewayEventSchema = z.discriminatedUnion('t', [
  readyFrameSchema,
  heartbeatAckFrameSchema,
  errorFrameSchema,
  messageCreateFrameSchema,
  messageUpdateFrameSchema,
  messageDeleteFrameSchema,
  messageReactionAddFrameSchema,
  messageReactionRemoveFrameSchema,
  channelCreateFrameSchema,
  channelUpdateFrameSchema,
  channelDeleteFrameSchema,
  guildMemberAddFrameSchema,
  guildMemberUpdateFrameSchema,
  guildMemberRemoveFrameSchema,
  guildUpdateFrameSchema,
  guildDeleteFrameSchema,
  userUpdateFrameSchema,
  presenceUpdateFrameSchema,
  userTypingFrameSchema,
  voiceJoinedFrameSchema,
  voiceStateUpdateFrameSchema,
  voiceSpeakingFrameSchema,
  voiceSignalFrameSchema,
])

export type GatewayEvent = z.infer<typeof gatewayEventSchema>

export type GatewayOutboundFrame =
  | { t: 'HEARTBEAT' }
  | { t: 'TYPING_START'; d: { channelId: string } }
  | { t: 'VOICE_JOIN'; d: { channelId: string; selfMute: boolean; selfDeaf: boolean } }
  | { t: 'VOICE_LEAVE' }
  | { t: 'VOICE_STATE'; d: { selfMute: boolean; selfDeaf: boolean } }
  | { t: 'VOICE_SPEAKING'; d: { channelId: string; speaking: boolean } }
  | {
      t: 'VOICE_SIGNAL'
      d: {
        channelId: string
        targetUserId: string
        type: 'offer' | 'answer' | 'candidate'
        sdp?: string
        candidate?: RTCIceCandidateInit
      }
    }

export function parseGatewayFrame(raw: string): GatewayEvent | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return null
  }
  const result = gatewayEventSchema.safeParse(parsed)
  if (!result.success) {
    return null
  }
  return result.data
}
