package domain

import (
	"context"

	"github.com/google/uuid"
)

// ChannelEventPublisher emits realtime channel lifecycle events (ADR-003).
type ChannelEventPublisher interface {
	PublishChannelCreate(ctx context.Context, guildID uuid.UUID, channel Channel)
	PublishChannelUpdate(ctx context.Context, guildID uuid.UUID, channel Channel)
	PublishChannelDelete(ctx context.Context, guildID uuid.UUID, channel Channel)
}

// NoopChannelEventPublisher is used when realtime channel broadcasting is disabled.
type NoopChannelEventPublisher struct{}

// PublishChannelCreate is a no-op placeholder.
func (NoopChannelEventPublisher) PublishChannelCreate(_ context.Context, _ uuid.UUID, _ Channel) {}

// PublishChannelUpdate is a no-op placeholder.
func (NoopChannelEventPublisher) PublishChannelUpdate(_ context.Context, _ uuid.UUID, _ Channel) {}

// PublishChannelDelete is a no-op placeholder.
func (NoopChannelEventPublisher) PublishChannelDelete(_ context.Context, _ uuid.UUID, _ Channel) {}

// GuildEventPublisher emits realtime guild membership and deletion events (ADR-003, ADR-007).
type GuildEventPublisher interface {
	PublishGuildUpdate(ctx context.Context, guild Guild)
	PublishGuildMemberAdd(ctx context.Context, guildID uuid.UUID, member GuildMember)
	PublishGuildMemberUpdate(ctx context.Context, guildID, userID uuid.UUID, role Role)
	PublishGuildMemberRemove(ctx context.Context, guildID uuid.UUID, user User)
	PublishGuildDelete(ctx context.Context, guildID uuid.UUID)
}

// NoopGuildEventPublisher is used when realtime guild broadcasting is disabled.
type NoopGuildEventPublisher struct{}

// PublishGuildUpdate is a no-op placeholder.
func (NoopGuildEventPublisher) PublishGuildUpdate(_ context.Context, _ Guild) {}

// PublishGuildMemberAdd is a no-op placeholder.
func (NoopGuildEventPublisher) PublishGuildMemberAdd(_ context.Context, _ uuid.UUID, _ GuildMember) {
}

// PublishGuildMemberUpdate is a no-op placeholder.
func (NoopGuildEventPublisher) PublishGuildMemberUpdate(_ context.Context, _, _ uuid.UUID, _ Role) {}

// PublishGuildMemberRemove is a no-op placeholder.
func (NoopGuildEventPublisher) PublishGuildMemberRemove(_ context.Context, _ uuid.UUID, _ User) {}

// PublishGuildDelete is a no-op placeholder.
func (NoopGuildEventPublisher) PublishGuildDelete(_ context.Context, _ uuid.UUID) {}

// PresenceEventPublisher emits realtime PRESENCE_UPDATE events across a user's guilds.
type PresenceEventPublisher interface {
	PublishPresenceUpdate(ctx context.Context, guildIDs []uuid.UUID, userID uuid.UUID, online bool)
}

// NoopPresenceEventPublisher is used when realtime presence broadcasting is disabled.
type NoopPresenceEventPublisher struct{}

// PublishPresenceUpdate is a no-op placeholder.
func (NoopPresenceEventPublisher) PublishPresenceUpdate(_ context.Context, _ []uuid.UUID, _ uuid.UUID, _ bool) {
}

// TypingEventPublisher emits realtime USER_TYPING events in guild or DM channels.
type TypingEventPublisher interface {
	PublishUserTyping(ctx context.Context, guildID, channelID, userID uuid.UUID, username string, timestamp int64)
	PublishDMUserTyping(ctx context.Context, recipientUserIDs []uuid.UUID, channelID, userID uuid.UUID, username string, timestamp int64)
}

// NoopTypingEventPublisher is used when realtime typing broadcasting is disabled.
type NoopTypingEventPublisher struct{}

// PublishUserTyping is a no-op placeholder.
func (NoopTypingEventPublisher) PublishUserTyping(_ context.Context, _, _, _ uuid.UUID, _ string, _ int64) {
}

// PublishDMUserTyping is a no-op placeholder.
func (NoopTypingEventPublisher) PublishDMUserTyping(_ context.Context, _ []uuid.UUID, _, _ uuid.UUID, _ string, _ int64) {
}

// UserEventPublisher emits realtime user profile update events to shared guilds and DM peers.
type UserEventPublisher interface {
	PublishUserUpdate(ctx context.Context, guildIDs []uuid.UUID, userIDs []uuid.UUID, user User)
}

// NoopUserEventPublisher is used when realtime user profile broadcasting is disabled.
type NoopUserEventPublisher struct{}

// PublishUserUpdate is a no-op placeholder.
func (NoopUserEventPublisher) PublishUserUpdate(_ context.Context, _ []uuid.UUID, _ []uuid.UUID, _ User) {
}
