package controller

import (
	"context"
	"net/http"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/truong/discord-clone-api/internal/controller/dto"
	"github.com/truong/discord-clone-api/internal/domain"
	"github.com/truong/discord-clone-api/internal/service"
)

// AuthUseCase defines the service operations needed by AuthController and UserController.
type AuthUseCase interface {
	Register(ctx context.Context, input service.RegisterInput) (*domain.AuthResult, error)
	Login(ctx context.Context, input service.LoginInput) (*domain.AuthResult, error)
	Refresh(ctx context.Context, refreshToken string) (*domain.AuthResult, error)
	Logout(ctx context.Context, refreshToken string) error
	GetMe(ctx context.Context, userID uuid.UUID) (*domain.User, error)
	UpdateMe(ctx context.Context, userID uuid.UUID, input service.UpdateProfileInput) (*domain.User, error)
	MaxAvatarBytes() int64
	UploadAvatar(ctx context.Context, userID uuid.UUID, data []byte) (*domain.User, error)
}

// AuthController handles authentication HTTP endpoints.
type AuthController struct {
	auth AuthUseCase
}

// NewAuthController khởi tạo controller xử lý đăng ký, đăng nhập, refresh và đăng xuất.
func NewAuthController(auth AuthUseCase) *AuthController {
	return &AuthController{auth: auth}
}

// Register xử lý POST /api/v1/auth/register và trả 201 kèm cặp token mới.
func (ctrl *AuthController) Register(c *gin.Context) {
	var req dto.RegisterRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		WriteErrorStatus(c, http.StatusBadRequest, "VALIDATION_ERROR", "invalid JSON request body")
		return
	}

	res, err := ctrl.auth.Register(c.Request.Context(), service.RegisterInput{
		Username:    req.Username,
		Email:       req.Email,
		DisplayName: req.DisplayName,
		Password:    req.Password,
	})
	if err != nil {
		WriteError(c, err)
		return
	}

	c.JSON(http.StatusCreated, dto.ToAuthResponse(res))
}

// Login xử lý POST /api/v1/auth/login (được giới hạn 10 req/phút/IP ở tầng router).
func (ctrl *AuthController) Login(c *gin.Context) {
	var req dto.LoginRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		WriteErrorStatus(c, http.StatusBadRequest, "VALIDATION_ERROR", "invalid JSON request body")
		return
	}

	res, err := ctrl.auth.Login(c.Request.Context(), service.LoginInput{
		Login:    req.Login,
		Password: req.Password,
	})
	if err != nil {
		WriteError(c, err)
		return
	}

	c.JSON(http.StatusOK, dto.ToAuthResponse(res))
}

// Refresh xử lý POST /api/v1/auth/refresh xoay vòng refresh token qua Redis GETDEL.
func (ctrl *AuthController) Refresh(c *gin.Context) {
	var req dto.RefreshRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		WriteErrorStatus(c, http.StatusBadRequest, "VALIDATION_ERROR", "invalid JSON request body")
		return
	}

	res, err := ctrl.auth.Refresh(c.Request.Context(), req.RefreshToken)
	if err != nil {
		WriteError(c, err)
		return
	}

	c.JSON(http.StatusOK, dto.ToAuthResponse(res))
}

// Logout xử lý POST /api/v1/auth/logout thu hồi refresh token và trả 204.
func (ctrl *AuthController) Logout(c *gin.Context) {
	var req dto.LogoutRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		WriteErrorStatus(c, http.StatusBadRequest, "VALIDATION_ERROR", "invalid JSON request body")
		return
	}

	if err := ctrl.auth.Logout(c.Request.Context(), req.RefreshToken); err != nil {
		WriteError(c, err)
		return
	}

	c.Status(http.StatusNoContent)
}
