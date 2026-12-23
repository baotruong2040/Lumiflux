package domain

import (
	"context"
	"time"

	"github.com/google/uuid"
)

// Role represents a user's permission role within a guild.
type Role string

const (
	RoleOwner  Role = "owner"
	RoleAdmin  Role = "admin"
	RoleMember Role = "member"
)

// IsValid kiểm tra vai trò thành viên có nằm trong tập owner, admin hoặc member hay không.
func (r Role) IsValid() bool {
	return r == RoleOwner || r == RoleAdmin || r == RoleMember
}

// CanManageChannels kiểm tra vai trò có quyền tạo, sửa hoặc xóa kênh (chỉ owner và admin).
func (r Role) CanManageChannels() bool {
	return r == RoleOwner || r == RoleAdmin
}

const (
	// ChannelTypeText is a standard guild text channel.
	ChannelTypeText int16 = 0
	// ChannelTypeVoice is reserved for future voice channels.
	ChannelTypeVoice int16 = 1
	// ChannelTypeDM represents a 1-1 direct message channel with guild_id = NULL.
	ChannelTypeDM int16 = 2
)

// Guild represents a Discord-style server.
type Guild struct {
	ID        uuid.UUID
	Name      string
	IconURL   *string
	OwnerID   uuid.UUID
	CreatedAt time.Time
}

// UpdateGuildParams specifies mutable fields for a partial guild update.
type UpdateGuildParams struct {
	Name       *string
	IconURL    *string
	IconURLSet bool
}

// Channel represents a communication channel inside a guild or a 1-1 DM thread.
type Channel struct {
	ID        uuid.UUID
	GuildID   *uuid.UUID
	Name      string
	Type      int16
	Topic     *string
	Position  int
	CreatedAt time.Time
}

// DMChannel pairs a DM channel with the recipient peer profile and latest activity timestamp.
type DMChannel struct {
	Channel       Channel
	Peer          User
	LastMessageAt *time.Time
}

// UpdateChannelParams specifies mutable fields for a partial channel update.
type UpdateChannelParams struct {
	Name     *string
	Topic    *string
	TopicSet bool
}

// GuildMember links a user to a guild with role, nickname, and presence state.
type GuildMember struct {
	GuildID  uuid.UUID
	UserID   uuid.UUID
	Nickname *string
	Role     Role
	Online   bool
	JoinedAt time.Time
	User     User
}

// Invite represents a shareable code allowing users to join a guild.
type Invite struct {
	Code      string
	GuildID   uuid.UUID
	CreatedBy uuid.UUID
	MaxUses   *int
	Uses      int
	ExpiresAt *time.Time
	CreatedAt time.Time
}

// NoopGuildSubscriptionManager is a no-op GuildSubscriptionManager used before the WebSocket Hub is wired.
type NoopGuildSubscriptionManager struct{}

// Subscribe bỏ qua khi chưa nối WebSocket Hub.
func (NoopGuildSubscriptionManager) Subscribe(_ context.Context, _, _ uuid.UUID) {}

// Unsubscribe bỏ qua khi chưa nối WebSocket Hub (ADR-007).
func (NoopGuildSubscriptionManager) Unsubscribe(_ context.Context, _, _ uuid.UUID) {}
