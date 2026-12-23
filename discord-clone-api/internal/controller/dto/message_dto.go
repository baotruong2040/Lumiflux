package dto

import (
	"time"

	"github.com/google/uuid"
	"github.com/truong/discord-clone-api/internal/domain"
)

// SendMessageRequest represents the JSON body for POST /api/v1/channels/:channelId/messages.
type SendMessageRequest struct {
	Content       string      `json:"content"`
	Nonce         *string     `json:"nonce"`
	ReplyToID     *uuid.UUID  `json:"replyToId,omitempty"`
	AttachmentIDs []uuid.UUID `json:"attachmentIds,omitempty"`
}

// UpdateMessageRequest represents the JSON body for PATCH /api/v1/channels/:channelId/messages/:messageId.
type UpdateMessageRequest struct {
	Content string `json:"content"`
}

// MessageAuthorResponse matches the MessageAuthor schema in api/openapi.yaml.
type MessageAuthorResponse struct {
	ID          uuid.UUID `json:"id"`
	Username    string    `json:"username"`
	DisplayName string    `json:"displayName"`
	AvatarURL   *string   `json:"avatarUrl"`
}

// MessageReplyRefResponse carries a summary of the referenced parent message.
type MessageReplyRefResponse struct {
	ID             uuid.UUID `json:"id"`
	AuthorID       uuid.UUID `json:"authorId"`
	AuthorUsername string    `json:"authorUsername"`
	DisplayName    string    `json:"displayName"`
	Content        string    `json:"content"`
	Deleted        bool      `json:"deleted"`
}

// MessageReactionResponse represents aggregated emoji reaction counts on a message.
type MessageReactionResponse struct {
	Emoji string `json:"emoji"`
	Count int    `json:"count"`
	Me    bool   `json:"me"`
}

// MessageResponse matches the Message schema in api/openapi.yaml.
type MessageResponse struct {
	ID          uuid.UUID                 `json:"id"`
	ChannelID   uuid.UUID                 `json:"channelId"`
	Author      MessageAuthorResponse     `json:"author"`
	Content     string                    `json:"content"`
	Nonce       *string                   `json:"nonce"`
	ReplyToID   *uuid.UUID                `json:"replyToId,omitempty"`
	ReplyTo     *MessageReplyRefResponse  `json:"replyTo,omitempty"`
	Reactions   []MessageReactionResponse `json:"reactions"`
	Attachments []AttachmentResponse      `json:"attachments,omitempty"`
	EditedAt    *time.Time                `json:"editedAt"`
	CreatedAt   time.Time                 `json:"createdAt"`
}

// ToMessageResponse chuyển entity Message (kèm reply, reaction, attachment) sang DTO MessageResponse.
func ToMessageResponse(m domain.Message) MessageResponse {
	var replyRef *MessageReplyRefResponse
	if m.ReplyTo != nil {
		replyRef = &MessageReplyRefResponse{
			ID:             m.ReplyTo.ID,
			AuthorID:       m.ReplyTo.AuthorID,
			AuthorUsername: m.ReplyTo.AuthorUsername,
			DisplayName:    m.ReplyTo.DisplayName,
			Content:        m.ReplyTo.Content,
			Deleted:        m.ReplyTo.Deleted,
		}
	}

	reactions := make([]MessageReactionResponse, 0, len(m.Reactions))
	for _, r := range m.Reactions {
		reactions = append(reactions, MessageReactionResponse{
			Emoji: r.Emoji,
			Count: r.Count,
			Me:    r.Me,
		})
	}

	return MessageResponse{
		ID:        m.ID,
		ChannelID: m.ChannelID,
		Author: MessageAuthorResponse{
			ID:          m.Author.ID,
			Username:    m.Author.Username,
			DisplayName: m.Author.DisplayName,
			AvatarURL:   m.Author.AvatarURL,
		},
		Content:     m.Content,
		Nonce:       m.Nonce,
		ReplyToID:   m.ReplyToID,
		ReplyTo:     replyRef,
		Reactions:   reactions,
		Attachments: ToAttachmentResponses(m.Attachments),
		EditedAt:    m.EditedAt,
		CreatedAt:   m.CreatedAt,
	}
}

// ToMessageResponses chuyển danh sách Message sang slice MessageResponse.
func ToMessageResponses(messages []domain.Message) []MessageResponse {
	out := make([]MessageResponse, 0, len(messages))
	for _, m := range messages {
		out = append(out, ToMessageResponse(m))
	}
	return out
}

// MessageSearchResultResponse embeds MessageResponse alongside its source channel name.
type MessageSearchResultResponse struct {
	ChannelName string `json:"channelName"`
	MessageResponse
}

// ToMessageSearchResultResponses chuyển kết quả tìm kiếm tin nhắn sang slice DTO kèm channelName.
func ToMessageSearchResultResponses(results []domain.MessageSearchResult) []MessageSearchResultResponse {
	out := make([]MessageSearchResultResponse, 0, len(results))
	for _, r := range results {
		out = append(out, MessageSearchResultResponse{
			ChannelName:     r.ChannelName,
			MessageResponse: ToMessageResponse(r.Message),
		})
	}
	return out
}
