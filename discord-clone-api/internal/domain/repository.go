package domain

import (
	"context"
	"time"

	"github.com/google/uuid"
)

// UserRepository defines persistence operations for User entities.
type UserRepository interface {
	Create(ctx context.Context, user *User) error
	GetByID(ctx context.Context, id uuid.UUID) (*User, error)
	GetByLogin(ctx context.Context, login string) (*User, error)
	SearchByUsername(ctx context.Context, query string, excludeUserID uuid.UUID, limit int) ([]User, error)
	Update(ctx context.Context, id uuid.UUID, params UpdateUserParams) (*User, error)
}

// TokenStore defines ephemeral storage operations for refresh token rotation and revocation.
type TokenStore interface {
	SaveRefreshToken(ctx context.Context, tokenHash string, userID uuid.UUID, ttl time.Duration) error
	ConsumeRefreshToken(ctx context.Context, tokenHash string) (uuid.UUID, error)
	DeleteRefreshToken(ctx context.Context, tokenHash string) error
}

// RateLimiter checks and increments sliding/fixed-window request counters.
type RateLimiter interface {
	Allow(ctx context.Context, key string, limit int, window time.Duration) (allowed bool, retryAfter time.Duration, err error)
}

// PasswordHasher abstracts password hashing and verification.
type PasswordHasher interface {
	Hash(password string) (string, error)
	Compare(hash, password string) error
}

// TokenManager abstracts JWT access token and opaque refresh token operations.
type TokenManager interface {
	GenerateAccessToken(userID uuid.UUID) (string, error)
	ParseAccessToken(tokenStr string) (uuid.UUID, error)
	GenerateRefreshToken() (raw string, hash string, err error)
	HashRefreshToken(raw string) string
}

// HealthChecker verifies connectivity to an external dependency.
type HealthChecker interface {
	Ping(ctx context.Context) error
}

// GuildRepository defines persistence operations for guilds, default channel creation, and memberships.
type GuildRepository interface {
	CreateWithDefaultChannel(ctx context.Context, guild *Guild, defaultChannel *Channel, ownerMember *GuildMember) error
	ListByUser(ctx context.Context, userID uuid.UUID) ([]Guild, error)
	GetByID(ctx context.Context, guildID uuid.UUID) (*Guild, error)
	Update(ctx context.Context, guildID uuid.UUID, params UpdateGuildParams) (*Guild, error)
	Delete(ctx context.Context, guildID uuid.UUID) error
	GetMember(ctx context.Context, guildID, userID uuid.UUID) (*GuildMember, error)
	ListMembers(ctx context.Context, guildID uuid.UUID) ([]GuildMember, error)
	UpdateMemberRole(ctx context.Context, guildID, userID uuid.UUID, role Role) (*GuildMember, error)
	TransferOwnership(ctx context.Context, guildID, currentOwnerID, targetUserID uuid.UUID) (*GuildMember, error)
	RemoveMember(ctx context.Context, guildID, userID uuid.UUID) error
}

// ChannelRepository defines persistence operations for channels within guilds.
type ChannelRepository interface {
	Create(ctx context.Context, channel *Channel) error
	ListByGuild(ctx context.Context, guildID uuid.UUID) ([]Channel, error)
	GetByID(ctx context.Context, channelID uuid.UUID) (*Channel, error)
	Update(ctx context.Context, channelID uuid.UUID, params UpdateChannelParams) (*Channel, error)
	Delete(ctx context.Context, channelID uuid.UUID) error
}

// InviteRepository defines persistence operations for guild invites.
type InviteRepository interface {
	Create(ctx context.Context, invite *Invite) error
	Accept(ctx context.Context, code string, userID uuid.UUID, now time.Time) (*Guild, *GuildMember, error)
}

// GuildSubscriptionManager hooks membership changes into realtime WebSocket Hub subscriptions (ADR-007).
type GuildSubscriptionManager interface {
	Subscribe(ctx context.Context, userID, guildID uuid.UUID)
	Unsubscribe(ctx context.Context, userID, guildID uuid.UUID)
}

// PresenceReader fetches online status for a batch of user IDs.
type PresenceReader interface {
	GetOnlineMap(ctx context.Context, userIDs []uuid.UUID) (map[uuid.UUID]bool, error)
}

// PresenceStore reads and updates online presence state with TTL (presence:{userID}).
type PresenceStore interface {
	PresenceReader
	SetOnline(ctx context.Context, userID uuid.UUID, ttl time.Duration) error
	SetOffline(ctx context.Context, userID uuid.UUID) error
}

// TypingLimiter enforces per-channel typing indicator rate limits (typing:{channelID}:{userID}).
type TypingLimiter interface {
	AllowTyping(ctx context.Context, channelID, userID uuid.UUID, ttl time.Duration) (bool, error)
}

// MessageRepository defines persistence operations for channel messages, reactions, and search.
type MessageRepository interface {
	Create(ctx context.Context, msg *Message) (*Message, error)
	ListByChannel(ctx context.Context, channelID uuid.UUID, before *uuid.UUID, limit int) ([]Message, error)
	SearchByGuild(ctx context.Context, params SearchMessagesParams) ([]MessageSearchResult, error)
	GetByID(ctx context.Context, messageID uuid.UUID) (*Message, error)
	UpdateContent(ctx context.Context, messageID uuid.UUID, content string) (*Message, error)
	SoftDelete(ctx context.Context, messageID uuid.UUID) error
	AddReaction(ctx context.Context, messageID, userID uuid.UUID, emoji string) (bool, error)
	RemoveReaction(ctx context.Context, messageID, userID uuid.UUID, emoji string) (bool, error)
	ListReactionsByMessages(ctx context.Context, messageIDs []uuid.UUID, viewerUserID uuid.UUID) (map[uuid.UUID][]MessageReactionSummary, error)
}

// TicketStore manages short-lived single-use WebSocket upgrade tickets (ADR-004).
type TicketStore interface {
	SaveTicket(ctx context.Context, ticket string, userID uuid.UUID, ttl time.Duration) error
	ConsumeTicket(ctx context.Context, ticket string) (uuid.UUID, error)
}

// DMRepository defines persistence operations for 1-1 direct message channels and participants.
type DMRepository interface {
	FindOrCreateDM(ctx context.Context, userA, userB uuid.UUID) (*DMChannel, bool, error)
	ListByUser(ctx context.Context, userID uuid.UUID) ([]DMChannel, error)
	IsParticipant(ctx context.Context, channelID, userID uuid.UUID) (bool, error)
	ListParticipantIDs(ctx context.Context, channelID uuid.UUID) ([]uuid.UUID, error)
}
