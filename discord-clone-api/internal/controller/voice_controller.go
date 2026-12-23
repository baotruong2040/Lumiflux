package controller

import (
	"context"
	"net/http"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/truong/discord-clone-api/internal/controller/dto"
	"github.com/truong/discord-clone-api/internal/domain"
)

// VoiceUseCase defines voice query operations required by VoiceController.
type VoiceUseCase interface {
	ListGuildVoiceStates(ctx context.Context, userID, guildID uuid.UUID) ([]domain.VoiceState, []domain.ICEServer, error)
}

// VoiceController handles HTTP endpoints for guild voice state queries and ICE configuration.
type VoiceController struct {
	voice         VoiceUseCase
	extractUserID UserIDExtractor
}

// NewVoiceController khởi tạo controller truy vấn trạng thái kênh thoại và cấu hình STUN/TURN.
func NewVoiceController(voice VoiceUseCase, extractUserID UserIDExtractor) *VoiceController {
	return &VoiceController{
		voice:         voice,
		extractUserID: extractUserID,
	}
}

// ListGuildStates xử lý GET /api/v1/guilds/:guildId/voice-states trả người trong phòng thoại và ICE servers.
func (ctrl *VoiceController) ListGuildStates(c *gin.Context) {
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

	states, iceServers, err := ctrl.voice.ListGuildVoiceStates(c.Request.Context(), userID, guildID)
	if err != nil {
		WriteError(c, err)
		return
	}

	c.JSON(http.StatusOK, dto.ToGuildVoiceStatesResponse(states, iceServers))
}
