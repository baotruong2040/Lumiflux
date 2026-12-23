package gateway

import (
	"encoding/json"

	"github.com/google/uuid"
)

const (
	// SendBufferSize is the outbound per-client frame queue capacity (docs/architecture.md).
	SendBufferSize = 256

	// CloseNormalClosure indicates a standard WebSocket closure.
	CloseNormalClosure = 1000
	// CloseGoingAway indicates the server is shutting down.
	CloseGoingAway = 1001
	// CloseSlowConsumer indicates the client failed to drain its send queue in time.
	CloseSlowConsumer = 4002
	// CloseHeartbeatTimeout indicates the client detected missing HEARTBEAT_ACK frames.
	CloseHeartbeatTimeout = 4003
)

// WebSocket event names matching docs/architecture.md section 5.
const (
	EventReady             = "READY"
	EventHeartbeat         = "HEARTBEAT"
	EventHeartbeatAck      = "HEARTBEAT_ACK"
	EventTypingStart       = "TYPING_START"
	EventUserTyping        = "USER_TYPING"
	EventError             = "ERROR"
	EventVoiceJoin         = "VOICE_JOIN"
	EventVoiceLeave        = "VOICE_LEAVE"
	EventVoiceState        = "VOICE_STATE"
	EventVoiceSignal       = "VOICE_SIGNAL"
	EventVoiceSpeaking     = "VOICE_SPEAKING"
	EventVoiceJoined       = "VOICE_JOINED"
	EventVoiceStateUpdate  = "VOICE_STATE_UPDATE"
	EventMessageCreate         = "MESSAGE_CREATE"
	EventMessageUpdate         = "MESSAGE_UPDATE"
	EventMessageDelete         = "MESSAGE_DELETE"
	EventMessageReactionAdd    = "MESSAGE_REACTION_ADD"
	EventMessageReactionRemove = "MESSAGE_REACTION_REMOVE"
	EventPresenceUpdate        = "PRESENCE_UPDATE"
	EventGuildMemberAdd        = "GUILD_MEMBER_ADD"
	EventGuildMemberUpdate     = "GUILD_MEMBER_UPDATE"
	EventGuildMemberRemove     = "GUILD_MEMBER_REMOVE"
	EventGuildUpdate           = "GUILD_UPDATE"
	EventGuildDelete           = "GUILD_DELETE"
	EventUserUpdate            = "USER_UPDATE"
	EventChannelCreate         = "CHANNEL_CREATE"
	EventChannelUpdate         = "CHANNEL_UPDATE"
	EventChannelDelete         = "CHANNEL_DELETE"
)

// InboundFrame represents a JSON event envelope sent from client to server.
type InboundFrame struct {
	T string          `json:"t"`
	D json.RawMessage `json:"d,omitempty"`
}

// OutboundFrame represents a JSON event envelope sent from server to client.
type OutboundFrame struct {
	T string `json:"t"`
	D any    `json:"d,omitempty"`
}

// ReadyPayload is dispatched immediately upon successful WebSocket registration.
type ReadyPayload struct {
	UserID              uuid.UUID   `json:"userId"`
	SessionID           uuid.UUID   `json:"sessionId"`
	GuildIDs            []uuid.UUID `json:"guildIds"`
	HeartbeatIntervalMs int64       `json:"heartbeatIntervalMs"`
}

// VoiceJoinPayload represents a client's VOICE_JOIN request frame.
type VoiceJoinPayload struct {
	ChannelID uuid.UUID `json:"channelId"`
	SelfMute  *bool     `json:"selfMute,omitempty"`
	Muted     *bool     `json:"muted,omitempty"`
	SelfDeaf  *bool     `json:"selfDeaf,omitempty"`
	Deafened  *bool     `json:"deafened,omitempty"`
}

// VoiceStatePayload represents a client's VOICE_STATE mute/deafen update frame.
type VoiceStatePayload struct {
	SelfMute *bool `json:"selfMute,omitempty"`
	Muted    *bool `json:"muted,omitempty"`
	SelfDeaf *bool `json:"selfDeaf,omitempty"`
	Deafened *bool `json:"deafened,omitempty"`
}

// VoiceSpeakingPayload represents a client's VOICE_SPEAKING indicator frame.
type VoiceSpeakingPayload struct {
	ChannelID uuid.UUID `json:"channelId"`
	Speaking  bool      `json:"speaking"`
}

// VoiceSignalPayload represents a client's VOICE_SIGNAL SDP or ICE candidate relay frame.
type VoiceSignalPayload struct {
	ChannelID    uuid.UUID       `json:"channelId"`
	TargetUserID uuid.UUID       `json:"targetUserId"`
	ToUserID     uuid.UUID       `json:"toUserId"`
	Type         string          `json:"type"`
	SDP          *string         `json:"sdp,omitempty"`
	Candidate    json.RawMessage `json:"candidate,omitempty"`
}

// ErrorPayload describes a protocol-level error frame sent to a connected client.
type ErrorPayload struct {
	Code    string `json:"code"`
	Message string `json:"message"`
}

// TypingStartPayload is sent by clients on TYPING_START events.
type TypingStartPayload struct {
	ChannelID uuid.UUID `json:"channelId"`
}

// MarshalFrame đóng gói phong bì JSON {"t", "d"} chuẩn bị gửi qua WebSocket.
func MarshalFrame(eventType string, payload any) ([]byte, error) {
	return json.Marshal(OutboundFrame{
		T: eventType,
		D: payload,
	})
}
