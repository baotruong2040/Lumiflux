package dto

import (
	"time"

	"github.com/google/uuid"
	"github.com/truong/discord-clone-api/internal/domain"
)

// ICEServerResponse maps a configured STUN/TURN server for WebRTC peer setup.
type ICEServerResponse struct {
	URLs       []string `json:"urls"`
	Username   string   `json:"username,omitempty"`
	Credential string   `json:"credential,omitempty"`
}

// VoiceStateResponse represents an active participant in a guild voice channel.
type VoiceStateResponse struct {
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

// GuildVoiceStatesResponse represents GET /api/v1/guilds/:guildId/voice-states.
type GuildVoiceStatesResponse struct {
	States     []VoiceStateResponse `json:"states"`
	ICEServers []ICEServerResponse  `json:"iceServers"`
}

// ToGuildVoiceStatesResponse chuyển danh sách trạng thái thoại và ICE servers sang JSON DTO.
func ToGuildVoiceStatesResponse(states []domain.VoiceState, iceServers []domain.ICEServer) GuildVoiceStatesResponse {
	outStates := make([]VoiceStateResponse, len(states))
	for i, st := range states {
		outStates[i] = VoiceStateResponse{
			GuildID:     st.GuildID,
			ChannelID:   st.ChannelID,
			UserID:      st.UserID,
			SessionID:   st.SessionID,
			Username:    st.Username,
			DisplayName: st.DisplayName,
			AvatarURL:   st.AvatarURL,
			SelfMute:    st.SelfMute,
			SelfDeaf:    st.SelfDeaf,
			JoinedAt:    st.JoinedAt,
		}
	}
	outICE := make([]ICEServerResponse, len(iceServers))
	for i, srv := range iceServers {
		outICE[i] = ICEServerResponse{
			URLs:       append([]string(nil), srv.URLs...),
			Username:   srv.Username,
			Credential: srv.Credential,
		}
	}
	return GuildVoiceStatesResponse{
		States:     outStates,
		ICEServers: outICE,
	}
}
