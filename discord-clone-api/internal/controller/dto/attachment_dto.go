package dto

import (
	"time"

	"github.com/google/uuid"
	"github.com/truong/discord-clone-api/internal/domain"
)

// AttachmentResponse represents an uploaded file/image metadata record in JSON responses.
type AttachmentResponse struct {
	ID          uuid.UUID  `json:"id"`
	ChannelID   uuid.UUID  `json:"channelId"`
	MessageID   *uuid.UUID `json:"messageId,omitempty"`
	Filename    string     `json:"filename"`
	ContentType string     `json:"contentType"`
	SizeBytes   int64      `json:"sizeBytes"`
	Width       *int       `json:"width,omitempty"`
	Height      *int       `json:"height,omitempty"`
	URL         string     `json:"url"`
	CreatedAt   time.Time  `json:"createdAt"`
}

// PresignAttachmentRequest describes POST /api/v1/channels/:channelId/attachments/presign.
type PresignAttachmentRequest struct {
	Filename    string `json:"filename"`
	ContentType string `json:"contentType"`
	SizeBytes   int64  `json:"sizeBytes"`
}

// PresignAttachmentResponse returns metadata plus direct upload target details.
type PresignAttachmentResponse struct {
	Attachment AttachmentResponse `json:"attachment"`
	UploadURL  string             `json:"uploadUrl"`
	Method     string             `json:"method"`
	Headers    map[string]string  `json:"headers"`
}

// ToAttachmentResponse chuyển entity Attachment sang DTO AttachmentResponse kèm đường dẫn /content.
func ToAttachmentResponse(att domain.Attachment) AttachmentResponse {
	return AttachmentResponse{
		ID:          att.ID,
		ChannelID:   att.ChannelID,
		MessageID:   att.MessageID,
		Filename:    att.Filename,
		ContentType: att.ContentType,
		SizeBytes:   att.SizeBytes,
		Width:       att.Width,
		Height:      att.Height,
		URL:         "/api/v1/attachments/" + att.ID.String() + "/content",
		CreatedAt:   att.CreatedAt,
	}
}

// ToAttachmentResponses chuyển danh sách Attachment sang slice AttachmentResponse (trả nil nếu rỗng).
func ToAttachmentResponses(list []domain.Attachment) []AttachmentResponse {
	if len(list) == 0 {
		return nil
	}
	out := make([]AttachmentResponse, 0, len(list))
	for _, a := range list {
		out = append(out, ToAttachmentResponse(a))
	}
	return out
}
