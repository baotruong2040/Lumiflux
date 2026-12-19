export interface User {
  id: string
  username: string
  email: string
  displayName: string
  avatarUrl: string | null
  createdAt: string
}

export interface AuthResponse {
  accessToken: string
  refreshToken: string
  user: User
}

export interface RegisterRequest {
  username: string
  email: string
  displayName: string
  password: string
}

export interface LoginRequest {
  login: string
  password: string
}

export interface RefreshRequest {
  refreshToken: string
}

export interface LogoutRequest {
  refreshToken: string
}

export interface UpdateMeRequest {
  displayName?: string
  avatarUrl?: string | null
}

export interface Guild {
  id: string
  name: string
  iconUrl: string | null
  ownerId: string
  createdAt: string
}

export type GuildRole = 'owner' | 'admin' | 'member'

export interface GuildMember {
  guildId: string
  userId: string
  nickname: string | null
  role: GuildRole
  online: boolean
  joinedAt: string
  user: User
}

export interface Invite {
  code: string
  guildId: string
  createdBy: string
  maxUses: number | null
  uses: number
  expiresAt: string | null
  createdAt: string
}

export interface PublicUser {
  id: string
  username: string
  displayName: string
  avatarUrl: string | null
}

export interface Channel {
  id: string
  guildId: string | null
  name: string
  type: number
  topic: string | null
  position: number
  createdAt: string
}

export interface DMChannel {
  id: string
  type: number
  name: string
  peer: PublicUser
  lastMessageAt: string | null
  createdAt: string
}

export interface OpenDMRequest {
  recipientId: string
}

export interface CreateGuildRequest {
  name: string
  iconUrl?: string | null
}

export interface UpdateGuildRequest {
  name?: string
  iconUrl?: string | null
}

export interface CreateInviteRequest {
  maxUses?: number | null
  expiresInHours?: number | null
}

export interface CreateChannelRequest {
  name: string
  type?: number
  topic?: string | null
}

export interface UpdateChannelRequest {
  name?: string
  topic?: string | null
}

export interface MessageAuthor {
  id: string
  username: string
  displayName: string
  avatarUrl: string | null
}

export interface MessageReplyRef {
  id: string
  authorId: string
  authorUsername: string
  displayName: string
  content: string
  deleted: boolean
}

export interface MessageReaction {
  emoji: string
  count: number
  me: boolean
}

export interface MessageAttachment {
  id: string
  channelId: string
  messageId?: string | null
  filename: string
  contentType: string
  sizeBytes: number
  width?: number | null
  height?: number | null
  url: string
  createdAt: string
}

export interface Message {
  id: string
  channelId: string
  author: MessageAuthor
  content: string
  nonce: string | null
  replyToId?: string | null
  replyTo?: MessageReplyRef | null
  reactions?: MessageReaction[]
  attachments?: MessageAttachment[]
  editedAt: string | null
  createdAt: string
}

export interface ListMessagesParams {
  before?: string
  limit?: number
}

export interface SendMessageRequest {
  content: string
  nonce?: string
  replyToId?: string | null
  attachmentIds?: string[]
}

export interface UpdateMessageRequest {
  content: string
}

export interface UpdateMemberRoleRequest {
  role: GuildRole
}

export interface MessageSearchResult extends Message {
  channelName: string
}

export interface SearchGuildMessagesParams {
  q: string
  channelId?: string
  limit?: number
}

export interface WSTicketResponse {
  ticket: string
}

export interface ApiErrorEnvelope {
  error: {
    code: string
    message: string
  }
}

export class ApiError extends Error {
  readonly status: number
  readonly code: string
  readonly retryAfter?: number

  constructor(status: number, code: string, message: string, retryAfter?: number) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
    this.retryAfter = retryAfter
  }
}

export interface ICEServerConfig {
  urls: string[]
  username?: string
  credential?: string
}

export interface VoiceState {
  guildId: string
  channelId: string
  userId: string
  sessionId: string
  username: string
  displayName: string
  avatarUrl: string | null
  selfMute: boolean
  selfDeaf: boolean
  joinedAt: string
}

export interface VoiceJoinResult {
  guildId: string
  channelId: string
  sessionId: string
  selfState: VoiceState
  participants: VoiceState[]
  iceServers: ICEServerConfig[]
}

export interface GuildVoiceStatesResponse {
  states: VoiceState[]
  iceServers: ICEServerConfig[]
}

export interface VoiceSignalEvent {
  guildId: string
  channelId: string
  fromUserId: string
  fromSessionId?: string
  toUserId: string
  toSessionId?: string
  type: 'offer' | 'answer' | 'candidate'
  sdp?: string
  candidate?: RTCIceCandidateInit
}
