package domain

import (
	"context"
	"time"

	"github.com/google/uuid"
)

// MessageAuthor carries the subset of user profile fields embedded in message payloads.
type MessageAuthor struct {
	ID          uuid.UUID
	Username    string
	DisplayName string
	AvatarURL   *string
}

// MessageReplyRef holds summary fields of a referenced parent message.
type MessageReplyRef struct {
	ID             uuid.UUID
	AuthorID       uuid.UUID
	AuthorUsername string
	DisplayName    string
	Content        string
	Deleted        bool
}

// MessageReactionSummary represents aggregated reaction counts per emoji on a message.
type MessageReactionSummary struct {
	Emoji string
	Count int
	Me    bool
}

// Message represents a text message posted inside a channel.
type Message struct {
	ID        uuid.UUID
	ChannelID uuid.UUID
	AuthorID  uuid.UUID
	Author    MessageAuthor
	Content   string
	Nonce     *string
	ReplyToID *uuid.UUID
	ReplyTo   *MessageReplyRef
	Reactions []MessageReactionSummary
	EditedAt  *time.Time
	DeletedAt *time.Time
	CreatedAt time.Time
}

// MessageEventPublisher emits realtime message lifecycle events (ADR-003).
type MessageEventPublisher interface {
	PublishMessageCreate(ctx context.Context, guildID uuid.UUID, msg Message)
	PublishMessageUpdate(ctx context.Context, guildID uuid.UUID, msg Message)
	PublishMessageDelete(ctx context.Context, guildID, channelID, messageID uuid.UUID)
	PublishMessageReactionAdd(ctx context.Context, guildID, channelID, messageID, userID uuid.UUID, emoji string)
	PublishMessageReactionRemove(ctx context.Context, guildID, channelID, messageID, userID uuid.UUID, emoji string)
}

// NoopMessageEventPublisher is used when realtime message broadcasting is disabled.
type NoopMessageEventPublisher struct{}

// PublishMessageCreate is a no-op placeholder.
func (NoopMessageEventPublisher) PublishMessageCreate(_ context.Context, _ uuid.UUID, _ Message) {}

// PublishMessageUpdate is a no-op placeholder.
func (NoopMessageEventPublisher) PublishMessageUpdate(_ context.Context, _ uuid.UUID, _ Message) {}

// PublishMessageDelete is a no-op placeholder.
func (NoopMessageEventPublisher) PublishMessageDelete(_ context.Context, _, _, _ uuid.UUID) {}

// PublishMessageReactionAdd is a no-op placeholder.
func (NoopMessageEventPublisher) PublishMessageReactionAdd(_ context.Context, _, _, _, _ uuid.UUID, _ string) {
}

// PublishMessageReactionRemove is a no-op placeholder.
func (NoopMessageEventPublisher) PublishMessageReactionRemove(_ context.Context, _, _, _, _ uuid.UUID, _ string) {
}
