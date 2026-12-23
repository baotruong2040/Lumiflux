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
)

// DMUseCase defines service operations required by DMController.
type DMUseCase interface {
	SearchUsers(ctx context.Context, currentUserID uuid.UUID, query string, limit int) ([]domain.User, error)
	ListDMs(ctx context.Context, currentUserID uuid.UUID) ([]domain.DMChannel, error)
	OpenDM(ctx context.Context, currentUserID, recipientID uuid.UUID) (*domain.DMChannel, bool, error)
}

// DMController handles user search and 1-1 direct message HTTP endpoints.
type DMController struct {
	dms           DMUseCase
	extractUserID UserIDExtractor
}

// NewDMController khởi tạo controller tìm user và quản lý hội thoại DM 1-1.
func NewDMController(dms DMUseCase, extractUserID UserIDExtractor) *DMController {
	return &DMController{
		dms:           dms,
		extractUserID: extractUserID,
	}
}

// SearchUsers xử lý GET /api/v1/users/search (limit 1 đến 20, không lộ email).
func (ctrl *DMController) SearchUsers(c *gin.Context) {
	userID, ok := ctrl.extractUserID(c)
	if !ok {
		WriteErrorStatus(c, http.StatusUnauthorized, "UNAUTHORIZED", "authentication required")
		return
	}

	limit := 15
	if rawLimit := strings.TrimSpace(c.Query("limit")); rawLimit != "" {
		parsed, err := strconv.Atoi(rawLimit)
		if err != nil || parsed < 1 || parsed > 20 {
			WriteErrorStatus(c, http.StatusBadRequest, "VALIDATION_ERROR", "limit must be an integer between 1 and 20")
			return
		}
		limit = parsed
	}

	users, err := ctrl.dms.SearchUsers(c.Request.Context(), userID, c.Query("q"), limit)
	if err != nil {
		WriteError(c, err)
		return
	}

	c.JSON(http.StatusOK, dto.ToPublicUserResponses(users))
}

// List xử lý GET /api/v1/dms liệt kê các hội thoại DM 1-1 của người dùng.
func (ctrl *DMController) List(c *gin.Context) {
	userID, ok := ctrl.extractUserID(c)
	if !ok {
		WriteErrorStatus(c, http.StatusUnauthorized, "UNAUTHORIZED", "authentication required")
		return
	}

	dms, err := ctrl.dms.ListDMs(c.Request.Context(), userID)
	if err != nil {
		WriteError(c, err)
		return
	}

	c.JSON(http.StatusOK, dto.ToDMChannelResponses(dms))
}

// Open xử lý POST /api/v1/dms, trả 201 nếu vừa tạo mới hoặc 200 nếu thread đã tồn tại.
func (ctrl *DMController) Open(c *gin.Context) {
	userID, ok := ctrl.extractUserID(c)
	if !ok {
		WriteErrorStatus(c, http.StatusUnauthorized, "UNAUTHORIZED", "authentication required")
		return
	}

	var req dto.OpenDMRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		WriteErrorStatus(c, http.StatusBadRequest, "VALIDATION_ERROR", "invalid JSON request body")
		return
	}

	dm, created, err := ctrl.dms.OpenDM(c.Request.Context(), userID, req.RecipientID)
	if err != nil {
		WriteError(c, err)
		return
	}

	status := http.StatusOK
	if created {
		status = http.StatusCreated
	}
	c.JSON(status, dto.ToDMChannelResponse(*dm))
}
