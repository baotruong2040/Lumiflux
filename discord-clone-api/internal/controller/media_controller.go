package controller

import (
	"context"
	"io"
	"net/http"

	"github.com/gin-gonic/gin"
)

// MediaUseCase defines read operations required by MediaController.
type MediaUseCase interface {
	GetMedia(ctx context.Context, kind, ownerID, filename string) (io.ReadCloser, string, int64, error)
}

// MediaController serves validated user avatars and guild icons with strict security headers.
type MediaController struct {
	media MediaUseCase
}

// NewMediaController khởi tạo controller phục vụ avatar user và icon server.
func NewMediaController(media MediaUseCase) *MediaController {
	return &MediaController{media: media}
}

// Serve xử lý GET /api/v1/media/:kind/:ownerId/:filename kèm cache immutable và header chống XSS (ADR-016).
func (ctrl *MediaController) Serve(c *gin.Context) {
	rc, contentType, size, err := ctrl.media.GetMedia(
		c.Request.Context(),
		c.Param("kind"),
		c.Param("ownerId"),
		c.Param("filename"),
	)
	if err != nil {
		WriteError(c, err)
		return
	}
	defer func() { _ = rc.Close() }()

	if size < 0 {
		size = -1
	}

	c.Header("X-Content-Type-Options", "nosniff")
	c.Header("Content-Security-Policy", "default-src 'none'")
	c.Header("Cache-Control", "public, max-age=31536000, immutable")
	c.Header("Content-Disposition", "inline")

	c.DataFromReader(http.StatusOK, size, contentType, rc, nil)
}
