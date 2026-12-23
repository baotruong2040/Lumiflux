package controller

import (
	"errors"
	"io"
	"net/http"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/truong/discord-clone-api/internal/controller/dto"
	"github.com/truong/discord-clone-api/internal/service"
)

// UserIDExtractor retrieves the authenticated user ID from a Gin context.
type UserIDExtractor func(c *gin.Context) (uuid.UUID, bool)

// UserController handles authenticated user profile endpoints.
type UserController struct {
	auth          AuthUseCase
	extractUserID UserIDExtractor
}

// NewUserController khởi tạo controller quản lý hồ sơ người dùng hiện tại.
func NewUserController(auth AuthUseCase, extractUserID UserIDExtractor) *UserController {
	return &UserController{
		auth:          auth,
		extractUserID: extractUserID,
	}
}

// GetMe xử lý GET /api/v1/users/@me trả hồ sơ người dùng đang đăng nhập.
func (ctrl *UserController) GetMe(c *gin.Context) {
	userID, ok := ctrl.extractUserID(c)
	if !ok {
		WriteErrorStatus(c, http.StatusUnauthorized, "UNAUTHORIZED", "authentication required")
		return
	}

	user, err := ctrl.auth.GetMe(c.Request.Context(), userID)
	if err != nil {
		WriteError(c, err)
		return
	}

	c.JSON(http.StatusOK, dto.ToUserResponse(*user))
}

// UpdateMe xử lý PATCH /api/v1/users/@me, phân biệt trường avatarUrl bỏ qua và xóa về null.
func (ctrl *UserController) UpdateMe(c *gin.Context) {
	userID, ok := ctrl.extractUserID(c)
	if !ok {
		WriteErrorStatus(c, http.StatusUnauthorized, "UNAUTHORIZED", "authentication required")
		return
	}

	var req dto.UpdateMeRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		WriteErrorStatus(c, http.StatusBadRequest, "VALIDATION_ERROR", "invalid JSON request body")
		return
	}

	user, err := ctrl.auth.UpdateMe(c.Request.Context(), userID, service.UpdateProfileInput{
		DisplayName:  req.DisplayName,
		AvatarURL:    req.AvatarURL.Value,
		AvatarURLSet: req.AvatarURL.Set,
	})
	if err != nil {
		WriteError(c, err)
		return
	}

	c.JSON(http.StatusOK, dto.ToUserResponse(*user))
}

// UploadAvatar xử lý POST /api/v1/users/@me/avatar (multipart field "file").
func (ctrl *UserController) UploadAvatar(c *gin.Context) {
	userID, ok := ctrl.extractUserID(c)
	if !ok {
		WriteErrorStatus(c, http.StatusUnauthorized, "UNAUTHORIZED", "authentication required")
		return
	}

	data, ok := readMultipartImage(c, ctrl.auth.MaxAvatarBytes())
	if !ok {
		return
	}

	user, err := ctrl.auth.UploadAvatar(c.Request.Context(), userID, data)
	if err != nil {
		WriteError(c, err)
		return
	}

	c.JSON(http.StatusOK, dto.ToUserResponse(*user))
}

// readMultipartImage giới hạn kích thước body bằng MaxBytesReader và LimitReader để tránh tràn RAM khi tải ảnh.
func readMultipartImage(c *gin.Context, maxBytes int64) ([]byte, bool) {
	if maxBytes <= 0 {
		maxBytes = 5 * 1024 * 1024
	}
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, maxBytes+128*1024)

	fileHeader, err := c.FormFile("file")
	if err != nil {
		var maxErr *http.MaxBytesError
		if errors.As(err, &maxErr) {
			WriteErrorStatus(c, http.StatusRequestEntityTooLarge, "FILE_TOO_LARGE", "image exceeds maximum size limit")
			return nil, false
		}
		WriteErrorStatus(c, http.StatusBadRequest, "VALIDATION_ERROR", "multipart field 'file' is required")
		return nil, false
	}
	if fileHeader.Size > maxBytes {
		WriteErrorStatus(c, http.StatusRequestEntityTooLarge, "FILE_TOO_LARGE", "image exceeds maximum size limit")
		return nil, false
	}

	f, err := fileHeader.Open()
	if err != nil {
		WriteErrorStatus(c, http.StatusBadRequest, "VALIDATION_ERROR", "unable to read uploaded file")
		return nil, false
	}
	defer func() { _ = f.Close() }()

	data, err := io.ReadAll(io.LimitReader(f, maxBytes+1))
	if err != nil {
		WriteErrorStatus(c, http.StatusBadRequest, "VALIDATION_ERROR", "failed to read uploaded file bytes")
		return nil, false
	}
	if int64(len(data)) > maxBytes {
		WriteErrorStatus(c, http.StatusRequestEntityTooLarge, "FILE_TOO_LARGE", "image exceeds maximum size limit")
		return nil, false
	}
	return data, true
}
