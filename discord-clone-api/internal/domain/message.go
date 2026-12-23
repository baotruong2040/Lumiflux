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
	Content     string
	Nonce       *string
	ReplyToID   *uuid.UUID
	ReplyTo     *MessageReplyRef
	Reactions   []MessageReactionSummary
	Attachments []Attachment
	EditedAt    *time.Time
	DeletedAt   *time.Time
	CreatedAt   time.Time
}

// SearchMessagesParams defines full-text search filters within a guild.
type SearchMessagesParams struct {
	GuildID   uuid.UUID
	ChannelID *uuid.UUID
	Query     string
	Limit     int
}

// MessageSearchResult pairs a matched message with its source channel name.
type MessageSearchResult struct {
	Message     Message
	ChannelName string
}

// MessageEventPublisher emits realtime message lifecycle events (ADR-003).
type MessageEventPublisher interface {
	PublishMessageCreate(ctx context.Context, guildID uuid.UUID, msg Message)
	PublishMessageUpdate(ctx context.Context, guildID uuid.UUID, msg Message)
	PublishMessageDelete(ctx context.Context, guildID, channelID, messageID uuid.UUID)
	PublishMessageReactionAdd(ctx context.Context, guildID, channelID, messageID, userID uuid.UUID, emoji string)
	PublishMessageReactionRemove(ctx context.Context, guildID, channelID, messageID, userID uuid.UUID, emoji string)
	PublishDMMessageCreate(ctx context.Context, recipientUserIDs []uuid.UUID, msg Message)
	PublishDMMessageUpdate(ctx context.Context, recipientUserIDs []uuid.UUID, msg Message)
	PublishDMMessageDelete(ctx context.Context, recipientUserIDs []uuid.UUID, channelID, messageID uuid.UUID)
	PublishDMMessageReactionAdd(ctx context.Context, recipientUserIDs []uuid.UUID, channelID, messageID, actorUserID uuid.UUID, emoji string)
	PublishDMMessageReactionRemove(ctx context.Context, recipientUserIDs []uuid.UUID, channelID, messageID, actorUserID uuid.UUID, emoji string)
}

// NoopMessageEventPublisher is used when realtime message broadcasting is disabled.
type NoopMessageEventPublisher struct{}

// PublishMessageCreate bỏ qua phát sự kiện khi tắt realtime.
func (NoopMessageEventPublisher) PublishMessageCreate(_ context.Context, _ uuid.UUID, _ Message) {}

// PublishMessageUpdate bỏ qua phát sự kiện khi tắt realtime.
func (NoopMessageEventPublisher) PublishMessageUpdate(_ context.Context, _ uuid.UUID, _ Message) {}

// PublishMessageDelete bỏ qua phát sự kiện khi tắt realtime.
func (NoopMessageEventPublisher) PublishMessageDelete(_ context.Context, _, _, _ uuid.UUID) {}

// PublishMessageReactionAdd bỏ qua phát sự kiện khi tắt realtime.
func (NoopMessageEventPublisher) PublishMessageReactionAdd(_ context.Context, _, _, _, _ uuid.UUID, _ string) {
}

// PublishMessageReactionRemove bỏ qua phát sự kiện khi tắt realtime.
func (NoopMessageEventPublisher) PublishMessageReactionRemove(_ context.Context, _, _, _, _ uuid.UUID, _ string) {
}

// PublishDMMessageCreate bỏ qua phát sự kiện khi tắt realtime.
func (NoopMessageEventPublisher) PublishDMMessageCreate(_ context.Context, _ []uuid.UUID, _ Message) {}

// PublishDMMessageUpdate bỏ qua phát sự kiện khi tắt realtime.
func (NoopMessageEventPublisher) PublishDMMessageUpdate(_ context.Context, _ []uuid.UUID, _ Message) {}

// PublishDMMessageDelete bỏ qua phát sự kiện khi tắt realtime.
func (NoopMessageEventPublisher) PublishDMMessageDelete(_ context.Context, _ []uuid.UUID, _, _ uuid.UUID) {
}

// PublishDMMessageReactionAdd bỏ qua phát sự kiện khi tắt realtime.
func (NoopMessageEventPublisher) PublishDMMessageReactionAdd(_ context.Context, _ []uuid.UUID, _, _, _ uuid.UUID, _ string) {
}

// PublishDMMessageReactionRemove bỏ qua phát sự kiện khi tắt realtime.
func (NoopMessageEventPublisher) PublishDMMessageReactionRemove(_ context.Context, _ []uuid.UUID, _, _, _ uuid.UUID, _ string) {
}
