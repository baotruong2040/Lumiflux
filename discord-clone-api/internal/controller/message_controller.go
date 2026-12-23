package controller

import (
	"context"
	"net/http"
	"strconv"
	"strings"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/truong/discord-clone-api/internal/controller/dto"
	"github.com/truong/discord-clone-api/internal/domain"
	"github.com/truong/discord-clone-api/internal/service"
)

// MessageUseCase defines service operations required by MessageController.
type MessageUseCase interface {
	ListMessages(ctx context.Context, userID, channelID uuid.UUID, input service.ListMessagesInput) ([]domain.Message, error)
	SearchGuildMessages(ctx context.Context, userID, guildID uuid.UUID, channelID *uuid.UUID, query string, limit int) ([]domain.MessageSearchResult, error)
	SendMessage(ctx context.Context, userID, channelID uuid.UUID, input service.SendMessageInput) (*domain.Message, error)
	UpdateMessage(ctx context.Context, userID, channelID, messageID uuid.UUID, input service.UpdateMessageInput) (*domain.Message, error)
	DeleteMessage(ctx context.Context, userID, channelID, messageID uuid.UUID) error
	AddReaction(ctx context.Context, userID, channelID, messageID uuid.UUID, emoji string) error
	RemoveReaction(ctx context.Context, userID, channelID, messageID uuid.UUID, emoji string) error
}

// MessageController handles channel message HTTP endpoints.
type MessageController struct {
	messages      MessageUseCase
	extractUserID UserIDExtractor
}

// NewMessageController khởi tạo controller tin nhắn, reaction và tìm kiếm.
func NewMessageController(messages MessageUseCase, extractUserID UserIDExtractor) *MessageController {
	return &MessageController{
		messages:      messages,
		extractUserID: extractUserID,
	}
}

// List xử lý GET /api/v1/channels/:channelId/messages phân trang cursor UUIDv7 (before, limit 1 đến 100).
func (ctrl *MessageController) List(c *gin.Context) {
	userID, channelID, ok := ctrl.requireUserAndChannelID(c)
	if !ok {
		return
	}

	var beforeID *uuid.UUID
	if beforeRaw := strings.TrimSpace(c.Query("before")); beforeRaw != "" {
		parsed, err := uuid.Parse(beforeRaw)
		if err != nil {
			WriteErrorStatus(c, http.StatusBadRequest, "VALIDATION_ERROR", "invalid before cursor parameter")
			return
		}
		beforeID = &parsed
	}

	limit := 50
	if limitRaw := strings.TrimSpace(c.Query("limit")); limitRaw != "" {
		parsedLimit, err := strconv.Atoi(limitRaw)
		if err != nil || parsedLimit < 1 || parsedLimit > 100 {
			WriteErrorStatus(c, http.StatusBadRequest, "VALIDATION_ERROR", "limit must be an integer between 1 and 100")
			return
		}
		limit = parsedLimit
	}

	messages, err := ctrl.messages.ListMessages(c.Request.Context(), userID, channelID, service.ListMessagesInput{
		Before: beforeID,
		Limit:  limit,
	})
	if err != nil {
		WriteError(c, err)
		return
	}

	c.JSON(http.StatusOK, dto.ToMessageResponses(messages))
}

// Search xử lý GET /api/v1/guilds/:guildId/messages/search tìm toàn văn trong guild (limit 1 đến 50).
func (ctrl *MessageController) Search(c *gin.Context) {
	userID, ok := ctrl.extractUserID(c)
	if !ok {
		WriteErrorStatus(c, http.StatusUnauthorized, "UNAUTHORIZED", "authentication required")
		return
	}

	guildID, err := uuid.Parse(c.Param("guildId"))
	if err != nil {
		WriteErrorStatus(c, http.StatusBadRequest, "VALIDATION_ERROR", "invalid guildId parameter")
		return
	}

	var channelID *uuid.UUID
	if rawChannelID := strings.TrimSpace(c.Query("channelId")); rawChannelID != "" {
		parsed, parseErr := uuid.Parse(rawChannelID)
		if parseErr != nil {
			WriteErrorStatus(c, http.StatusBadRequest, "VALIDATION_ERROR", "invalid channelId parameter")
			return
		}
		channelID = &parsed
	}

	limit := 25
	if limitRaw := strings.TrimSpace(c.Query("limit")); limitRaw != "" {
		parsedLimit, convErr := strconv.Atoi(limitRaw)
		if convErr != nil || parsedLimit < 1 || parsedLimit > 50 {
			WriteErrorStatus(c, http.StatusBadRequest, "VALIDATION_ERROR", "limit must be an integer between 1 and 50")
			return
		}
		limit = parsedLimit
	}

	results, err := ctrl.messages.SearchGuildMessages(
		c.Request.Context(),
		userID,
		guildID,
		channelID,
		c.Query("q"),
		limit,
	)
	if err != nil {
		WriteError(c, err)
		return
	}

	c.JSON(http.StatusOK, dto.ToMessageSearchResultResponses(results))
}

// Send xử lý POST /api/v1/channels/:channelId/messages tạo tin nhắn mới và trả 201.
func (ctrl *MessageController) Send(c *gin.Context) {
	userID, channelID, ok := ctrl.requireUserAndChannelID(c)
	if !ok {
		return
	}

	var req dto.SendMessageRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		WriteErrorStatus(c, http.StatusBadRequest, "VALIDATION_ERROR", "invalid JSON request body")
		return
	}

	msg, err := ctrl.messages.SendMessage(c.Request.Context(), userID, channelID, service.SendMessageInput{
		Content:       req.Content,
		Nonce:         req.Nonce,
		ReplyToID:     req.ReplyToID,
		AttachmentIDs: req.AttachmentIDs,
	})
	if err != nil {
		WriteError(c, err)
		return
	}

	c.JSON(http.StatusCreated, dto.ToMessageResponse(*msg))
}

// Update xử lý PATCH /api/v1/channels/:channelId/messages/:messageId sửa tin (chỉ tác giả).
func (ctrl *MessageController) Update(c *gin.Context) {
	userID, channelID, messageID, ok := ctrl.requireUserChannelAndMessageID(c)
	if !ok {
		return
	}

	var req dto.UpdateMessageRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		WriteErrorStatus(c, http.StatusBadRequest, "VALIDATION_ERROR", "invalid JSON request body")
		return
	}

	msg, err := ctrl.messages.UpdateMessage(c.Request.Context(), userID, channelID, messageID, service.UpdateMessageInput{
		Content: req.Content,
	})
	if err != nil {
		WriteError(c, err)
		return
	}

	c.JSON(http.StatusOK, dto.ToMessageResponse(*msg))
}

// Delete xử lý DELETE /api/v1/channels/:channelId/messages/:messageId xóa mềm tin và trả 204.
func (ctrl *MessageController) Delete(c *gin.Context) {
	userID, channelID, messageID, ok := ctrl.requireUserChannelAndMessageID(c)
	if !ok {
		return
	}

	if err := ctrl.messages.DeleteMessage(c.Request.Context(), userID, channelID, messageID); err != nil {
		WriteError(c, err)
		return
	}

	c.Status(http.StatusNoContent)
}

// AddReaction xử lý PUT /api/v1/channels/:channelId/messages/:messageId/reactions/:emoji.
func (ctrl *MessageController) AddReaction(c *gin.Context) {
	userID, channelID, messageID, ok := ctrl.requireUserChannelAndMessageID(c)
	if !ok {
		return
	}

	emoji := c.Param("emoji")
	if err := ctrl.messages.AddReaction(c.Request.Context(), userID, channelID, messageID, emoji); err != nil {
		WriteError(c, err)
		return
	}

	c.Status(http.StatusNoContent)
}

// RemoveReaction xử lý DELETE /api/v1/channels/:channelId/messages/:messageId/reactions/:emoji.
func (ctrl *MessageController) RemoveReaction(c *gin.Context) {
	userID, channelID, messageID, ok := ctrl.requireUserChannelAndMessageID(c)
	if !ok {
		return
	}

	emoji := c.Param("emoji")
	if err := ctrl.messages.RemoveReaction(c.Request.Context(), userID, channelID, messageID, emoji); err != nil {
		WriteError(c, err)
		return
	}

	c.Status(http.StatusNoContent)
}

func (ctrl *MessageController) requireUserAndChannelID(c *gin.Context) (uuid.UUID, uuid.UUID, bool) {
	userID, ok := ctrl.extractUserID(c)
	if !ok {
		WriteErrorStatus(c, http.StatusUnauthorized, "UNAUTHORIZED", "authentication required")
		return uuid.Nil, uuid.Nil, false
	}

	channelID, err := uuid.Parse(c.Param("channelId"))
	if err != nil {
		WriteErrorStatus(c, http.StatusBadRequest, "VALIDATION_ERROR", "invalid channelId parameter")
		return uuid.Nil, uuid.Nil, false
	}

	return userID, channelID, true
}

func (ctrl *MessageController) requireUserChannelAndMessageID(c *gin.Context) (uuid.UUID, uuid.UUID, uuid.UUID, bool) {
	userID, channelID, ok := ctrl.requireUserAndChannelID(c)
	if !ok {
		return uuid.Nil, uuid.Nil, uuid.Nil, false
	}

	messageID, err := uuid.Parse(c.Param("messageId"))
	if err != nil {
		WriteErrorStatus(c, http.StatusBadRequest, "VALIDATION_ERROR", "invalid messageId parameter")
		return uuid.Nil, uuid.Nil, uuid.Nil, false
	}

	return userID, channelID, messageID, true
}
