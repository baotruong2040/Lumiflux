package middleware

import (
	"log/slog"
	"strings"

	"github.com/gin-gonic/gin"
	"github.com/truong/discord-clone-api/pkg/idgen"
	"github.com/truong/discord-clone-api/pkg/logger"
)

const headerRequestID = "X-Request-ID"

// RequestID đảm bảo mọi request có trace ID qua header X-Request-ID (tự sinh UUIDv7 nếu thiếu/sai)
// và gắn slog.Logger kèm request_id vào context.
func RequestID(baseLogger *slog.Logger) gin.HandlerFunc {
	if baseLogger == nil {
		baseLogger = slog.Default()
	}

	return func(c *gin.Context) {
		reqID := strings.TrimSpace(c.GetHeader(headerRequestID))
		if !isValidRequestID(reqID) {
			reqID = idgen.MustUUIDv7().String()
		}

		c.Set(contextKeyRequestID, reqID)
		c.Header(headerRequestID, reqID)

		reqLogger := baseLogger.With("request_id", reqID)
		c.Request = c.Request.WithContext(logger.IntoContext(c.Request.Context(), reqLogger))

		c.Next()
	}
}

// isValidRequestID chỉ chấp nhận chuỗi 1 đến 128 byte ASCII in được không chứa khoảng trắng.
func isValidRequestID(id string) bool {
	if len(id) == 0 || len(id) > 128 {
		return false
	}
	for i := 0; i < len(id); i++ {
		b := id[i]
		if b < 0x21 || b > 0x7E {
			return false
		}
	}
	return true
}
