package dto

import (
	"time"

	"github.com/google/uuid"
	"github.com/truong/discord-clone-api/internal/domain"
)

// OpenDMRequest represents the JSON body for POST /api/v1/dms.
type OpenDMRequest struct {
	RecipientID uuid.UUID `json:"recipientId"`
}

// PublicUserResponse exposes safe profile fields returned by user search and DM peer metadata.
type PublicUserResponse struct {
	ID          uuid.UUID `json:"id"`
	Username    string    `json:"username"`
	DisplayName string    `json:"displayName"`
	AvatarURL   *string   `json:"avatarUrl"`
}

// DMChannelResponse represents a 1-1 DM thread with its peer user profile.
type DMChannelResponse struct {
	ID            uuid.UUID          `json:"id"`
	Type          int16              `json:"type"`
	Name          string             `json:"name"`
	Peer          PublicUserResponse `json:"peer"`
	LastMessageAt *time.Time         `json:"lastMessageAt"`
	CreatedAt     time.Time          `json:"createdAt"`
}

// ToPublicUserResponse chuyển entity User sang DTO công khai (không trả email).
func ToPublicUserResponse(u domain.User) PublicUserResponse {
	return PublicUserResponse{
		ID:          u.ID,
		Username:    u.Username,
		DisplayName: u.DisplayName,
		AvatarURL:   u.AvatarURL,
	}
}

// ToPublicUserResponses chuyển danh sách User sang slice PublicUserResponse.
func ToPublicUserResponses(users []domain.User) []PublicUserResponse {
	out := make([]PublicUserResponse, 0, len(users))
	for _, u := range users {
		out = append(out, ToPublicUserResponse(u))
	}
	return out
}

// ToDMChannelResponse chuyển entity DMChannel sang DTO DMChannelResponse.
func ToDMChannelResponse(dm domain.DMChannel) DMChannelResponse {
	return DMChannelResponse{
		ID:            dm.Channel.ID,
		Type:          dm.Channel.Type,
		Name:          dm.Channel.Name,
		Peer:          ToPublicUserResponse(dm.Peer),
		LastMessageAt: dm.LastMessageAt,
		CreatedAt:     dm.Channel.CreatedAt,
	}
}

// ToDMChannelResponses chuyển danh sách DMChannel sang slice DMChannelResponse.
func ToDMChannelResponses(dms []domain.DMChannel) []DMChannelResponse {
	out := make([]DMChannelResponse, 0, len(dms))
	for _, dm := range dms {
		out = append(out, ToDMChannelResponse(dm))
	}
	return out
}
