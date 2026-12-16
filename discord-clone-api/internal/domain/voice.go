package domain

import (
	"context"
	"encoding/json"
	"time"

	"github.com/google/uuid"
)

// ICEServer describes a STUN or TURN server returned to WebRTC clients.
type ICEServer struct {
	URLs       []string `json:"urls"`
	Username   string   `json:"username,omitempty"`
	Credential string   `json:"credential,omitempty"`
}

// VoiceState captures an active user's ephemeral session state in a guild voice channel.
type VoiceState struct {
	GuildID     uuid.UUID `json:"guildId"`
	ChannelID   uuid.UUID `json:"channelId"`
	UserID      uuid.UUID `json:"userId"`
	SessionID   uuid.UUID `json:"sessionId"`
	Username    string    `json:"username"`
	DisplayName string    `json:"displayName"`
	AvatarURL   *string   `json:"avatarUrl"`
	SelfMute    bool      `json:"selfMute"`
	SelfDeaf    bool      `json:"selfDeaf"`
	JoinedAt    time.Time `json:"joinedAt"`
}

// VoiceSignal carries an opaque WebRTC SDP offer/answer or ICE candidate relayed between peers.
type VoiceSignal struct {
	GuildID       uuid.UUID       `json:"guildId"`
	ChannelID     uuid.UUID       `json:"channelId"`
	FromUserID    uuid.UUID       `json:"fromUserId"`
	FromSessionID uuid.UUID       `json:"fromSessionId,omitempty"`
	ToUserID      uuid.UUID       `json:"toUserId"`
	ToSessionID   uuid.UUID       `json:"toSessionId,omitempty"`
	Type          string          `json:"type"`
	SDP           *string         `json:"sdp,omitempty"`
	Candidate     json.RawMessage `json:"candidate,omitempty"`
}

// VoiceJoinResult returns the authoritative room occupancy and ICE servers after joining a voice channel.
type VoiceJoinResult struct {
	GuildID      uuid.UUID    `json:"guildId"`
	ChannelID    uuid.UUID    `json:"channelId"`
	SessionID    uuid.UUID    `json:"sessionId"`
	SelfState    VoiceState   `json:"selfState"`
	Participants []VoiceState `json:"participants"`
	ICEServers   []ICEServer  `json:"iceServers"`
}

// VoiceStateStore manages ephemeral guild voice room states with TTL expiration.
type VoiceStateStore interface {
	SetUserState(ctx context.Context, state VoiceState, ttl time.Duration) (*VoiceState, error)
	GetUserState(ctx context.Context, userID uuid.UUID) (*VoiceState, error)
	RefreshUserStateTTL(ctx context.Context, state VoiceState, ttl time.Duration) error
	RemoveUserState(ctx context.Context, userID uuid.UUID) (*VoiceState, error)
	RemoveChannelStates(ctx context.Context, guildID, channelID uuid.UUID) ([]VoiceState, error)
	RemoveGuildStates(ctx context.Context, guildID uuid.UUID) ([]VoiceState, error)
	ListByGuild(ctx context.Context, guildID uuid.UUID) ([]VoiceState, error)
	ListByChannel(ctx context.Context, channelID uuid.UUID) ([]VoiceState, error)
}

// VoiceEventPublisher broadcasts realtime voice occupancy, speaking, and WebRTC signaling events.
type VoiceEventPublisher interface {
	PublishVoiceStateUpdate(ctx context.Context, guildID, userID uuid.UUID, channelID *uuid.UUID, state *VoiceState)
	PublishVoiceSpeaking(ctx context.Context, guildID, channelID, userID uuid.UUID, speaking bool)
	PublishVoiceSignal(ctx context.Context, signal VoiceSignal)
}

// VoiceLifecycleCleaner cleans up ephemeral voice states when channels or guild memberships change.
type VoiceLifecycleCleaner interface {
	HandleChannelDelete(ctx context.Context, guildID, channelID uuid.UUID)
	HandleGuildDelete(ctx context.Context, guildID uuid.UUID)
	HandleGuildMemberRemove(ctx context.Context, guildID, userID uuid.UUID)
}

// NoopVoiceEventPublisher satisfies VoiceEventPublisher without emitting events.
type NoopVoiceEventPublisher struct{}

func (NoopVoiceEventPublisher) PublishVoiceStateUpdate(context.Context, uuid.UUID, uuid.UUID, *uuid.UUID, *VoiceState) {
}

func (NoopVoiceEventPublisher) PublishVoiceSpeaking(context.Context, uuid.UUID, uuid.UUID, uuid.UUID, bool) {
}

func (NoopVoiceEventPublisher) PublishVoiceSignal(context.Context, VoiceSignal) {}
