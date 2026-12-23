package logger

import (
	"context"
	"io"
	"log/slog"
	"os"
	"strings"
)

type ctxKey struct{}

// ParseLevel chuyển chuỗi mức log sang slog.Level, mặc định là LevelInfo.
func ParseLevel(level string) slog.Level {
	switch strings.ToLower(strings.TrimSpace(level)) {
	case "debug":
		return slog.LevelDebug
	case "warn", "warning":
		return slog.LevelWarn
	case "error":
		return slog.LevelError
	default:
		return slog.LevelInfo
	}
}

// New tạo slog.Logger xuất JSON ra stdout kèm nhãn môi trường env nếu có.
func New(level, env string) *slog.Logger {
	l := NewWithWriter(os.Stdout, level)
	if strings.TrimSpace(env) != "" {
		l = l.With("env", env)
	}
	return l
}

// NewWithWriter tạo slog.Logger xuất JSON ra writer w (mặc định stdout nếu nil).
func NewWithWriter(w io.Writer, level string) *slog.Logger {
	if w == nil {
		w = os.Stdout
	}
	opts := &slog.HandlerOptions{
		Level: ParseLevel(level),
	}
	return slog.New(slog.NewJSONHandler(w, opts))
}

// IntoContext gắn logger theo request vào context để các tầng dưới dùng chung trace field.
func IntoContext(ctx context.Context, l *slog.Logger) context.Context {
	if l == nil {
		return ctx
	}
	return context.WithValue(ctx, ctxKey{}, l)
}

// FromContext lấy logger từ context, trả về slog.Default() nếu chưa được gắn.
func FromContext(ctx context.Context) *slog.Logger {
	if ctx != nil {
		if l, ok := ctx.Value(ctxKey{}).(*slog.Logger); ok && l != nil {
			return l
		}
	}
	return slog.Default()
}
