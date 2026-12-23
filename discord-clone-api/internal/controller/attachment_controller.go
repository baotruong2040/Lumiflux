package controller

import (
	"context"
	"errors"
	"io"
	"net/http"
	"strings"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/truong/discord-clone-api/internal/controller/dto"
	"github.com/truong/discord-clone-api/internal/domain"
	"github.com/truong/discord-clone-api/internal/service"
)

// AttachmentUseCase defines attachment operations required by AttachmentController.
type AttachmentUseCase interface {
	MaxBytes() int64
	Upload(ctx context.Context, userID, channelID uuid.UUID, filename string, data []byte) (*domain.Attachment, error)
	PresignUpload(ctx context.Context, userID, channelID uuid.UUID, filename, contentType string, sizeBytes int64) (*service.PresignedAttachment, error)
	CompleteLocalUpload(ctx context.Context, userID, attachmentID uuid.UUID, data []byte) (*domain.Attachment, error)
	GetContent(ctx context.Context, attachmentID uuid.UUID) (*domain.Attachment, io.ReadCloser, int64, error)
}

// AttachmentController handles image/file upload and retrieval endpoints.
type AttachmentController struct {
	attachments   AttachmentUseCase
	extractUserID UserIDExtractor
}

// NewAttachmentController khởi tạo controller tải lên và stream tệp ảnh đính kèm.
func NewAttachmentController(attachments AttachmentUseCase, extractUserID UserIDExtractor) *AttachmentController {
	return &AttachmentController{
		attachments:   attachments,
		extractUserID: extractUserID,
	}
}

// Upload xử lý POST /api/v1/channels/:channelId/attachments (multipart field "file", giới hạn kích thước).
func (ctrl *AttachmentController) Upload(c *gin.Context) {
	userID, ok := ctrl.extractUserID(c)
	if !ok {
		WriteErrorStatus(c, http.StatusUnauthorized, "UNAUTHORIZED", "authentication required")
		return
	}
	channelID, err := uuid.Parse(c.Param("channelId"))
	if err != nil {
		WriteErrorStatus(c, http.StatusBadRequest, "VALIDATION_ERROR", "invalid channelId parameter")
		return
	}

	maxBytes := ctrl.attachments.MaxBytes()
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, maxBytes+128*1024)

	fileHeader, err := c.FormFile("file")
	if err != nil {
		var maxErr *http.MaxBytesError
		if errors.As(err, &maxErr) {
			WriteErrorStatus(c, http.StatusRequestEntityTooLarge, "FILE_TOO_LARGE", "image exceeds maximum size limit")
			return
		}
		WriteErrorStatus(c, http.StatusBadRequest, "VALIDATION_ERROR", "multipart field 'file' is required")
		return
	}
	if fileHeader.Size > maxBytes {
		WriteErrorStatus(c, http.StatusRequestEntityTooLarge, "FILE_TOO_LARGE", "image exceeds maximum size limit")
		return
	}

	f, err := fileHeader.Open()
	if err != nil {
		WriteErrorStatus(c, http.StatusBadRequest, "VALIDATION_ERROR", "unable to read uploaded file")
		return
	}
	defer func() { _ = f.Close() }()

	data, err := io.ReadAll(io.LimitReader(f, maxBytes+1))
	if err != nil {
		WriteErrorStatus(c, http.StatusBadRequest, "VALIDATION_ERROR", "failed to read uploaded file bytes")
		return
	}
	if int64(len(data)) > maxBytes {
		WriteErrorStatus(c, http.StatusRequestEntityTooLarge, "FILE_TOO_LARGE", "image exceeds maximum size limit")
		return
	}

	att, err := ctrl.attachments.Upload(c.Request.Context(), userID, channelID, fileHeader.Filename, data)
	if err != nil {
		WriteError(c, err)
		return
	}

	c.JSON(http.StatusCreated, dto.ToAttachmentResponse(*att))
}

// Presign xử lý POST /api/v1/channels/:channelId/attachments/presign cấp URL upload trực tiếp hoặc cục bộ.
func (ctrl *AttachmentController) Presign(c *gin.Context) {
	userID, ok := ctrl.extractUserID(c)
	if !ok {
		WriteErrorStatus(c, http.StatusUnauthorized, "UNAUTHORIZED", "authentication required")
		return
	}
	channelID, err := uuid.Parse(c.Param("channelId"))
	if err != nil {
		WriteErrorStatus(c, http.StatusBadRequest, "VALIDATION_ERROR", "invalid channelId parameter")
		return
	}

	var req dto.PresignAttachmentRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		WriteErrorStatus(c, http.StatusBadRequest, "VALIDATION_ERROR", "invalid JSON request body")
		return
	}

	res, err := ctrl.attachments.PresignUpload(c.Request.Context(), userID, channelID, req.Filename, req.ContentType, req.SizeBytes)
	if err != nil {
		WriteError(c, err)
		return
	}

	c.JSON(http.StatusCreated, dto.PresignAttachmentResponse{
		Attachment: dto.ToAttachmentResponse(*res.Attachment),
		UploadURL:  res.UploadURL,
		Method:     res.Method,
		Headers:    res.Headers,
	})
}

// CompleteUpload xử lý PUT /api/v1/attachments/:attachmentId/upload hoàn tất upload khi dùng LocalStore.
func (ctrl *AttachmentController) CompleteUpload(c *gin.Context) {
	userID, ok := ctrl.extractUserID(c)
	if !ok {
		WriteErrorStatus(c, http.StatusUnauthorized, "UNAUTHORIZED", "authentication required")
		return
	}
	attachmentID, err := uuid.Parse(c.Param("attachmentId"))
	if err != nil {
		WriteErrorStatus(c, http.StatusBadRequest, "VALIDATION_ERROR", "invalid attachmentId parameter")
		return
	}

	maxBytes := ctrl.attachments.MaxBytes()
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, maxBytes+1)
	data, err := io.ReadAll(c.Request.Body)
	if err != nil {
		var maxErr *http.MaxBytesError
		if errors.As(err, &maxErr) {
			WriteErrorStatus(c, http.StatusRequestEntityTooLarge, "FILE_TOO_LARGE", "image exceeds maximum size limit")
			return
		}
		WriteErrorStatus(c, http.StatusBadRequest, "VALIDATION_ERROR", "failed to read upload payload")
		return
	}

	att, err := ctrl.attachments.CompleteLocalUpload(c.Request.Context(), userID, attachmentID, data)
	if err != nil {
		WriteError(c, err)
		return
	}
	c.JSON(http.StatusOK, dto.ToAttachmentResponse(*att))
}

// Content xử lý GET /api/v1/attachments/:attachmentId/content kèm header nosniff và CSP default-src 'none'.
func (ctrl *AttachmentController) Content(c *gin.Context) {
	attachmentID, err := uuid.Parse(c.Param("attachmentId"))
	if err != nil {
		WriteErrorStatus(c, http.StatusBadRequest, "VALIDATION_ERROR", "invalid attachmentId parameter")
		return
	}

	att, rc, size, err := ctrl.attachments.GetContent(c.Request.Context(), attachmentID)
	if err != nil {
		WriteError(c, err)
		return
	}
	defer func() { _ = rc.Close() }()

	c.Header("X-Content-Type-Options", "nosniff")
	c.Header("Content-Security-Policy", "default-src 'none'")
	c.Header("Cache-Control", "private, max-age=3600")
	safeName := strings.ReplaceAll(att.Filename, `"`, "")
	c.Header("Content-Disposition", `inline; filename="`+safeName+`"`)

	c.DataFromReader(http.StatusOK, size, att.ContentType, rc, nil)
}
