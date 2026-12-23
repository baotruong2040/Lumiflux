package domain

import (
	"errors"
	"fmt"
	"time"
)

// Sentinel errors representing domain-level failure categories.
var (
	ErrValidation         = errors.New("validation error")
	ErrUnauthorized       = errors.New("unauthorized")
	ErrInvalidCredentials = errors.New("invalid credentials")
	ErrInvalidToken       = errors.New("invalid token")
	ErrForbidden          = errors.New("forbidden")
	ErrNotFound           = errors.New("not found")
	ErrConflict           = errors.New("conflict")
	ErrPayloadTooLarge    = errors.New("payload too large")
	ErrRateLimited        = errors.New("rate limited")
	ErrInternal           = errors.New("internal error")
)

// Error pairs a machine-readable API error code and message with a sentinel error.
type Error struct {
	Code       string
	Message    string
	RetryAfter time.Duration
	Err        error
}

// Error cài đặt interface error theo dạng "CODE: message" kèm lỗi gốc nếu có.
func (e *Error) Error() string {
	if e.Err != nil {
		return fmt.Sprintf("%s: %s (%v)", e.Code, e.Message, e.Err)
	}
	return fmt.Sprintf("%s: %s", e.Code, e.Message)
}

// Unwrap trả về sentinel error gốc để tương thích với errors.Is và errors.As.
func (e *Error) Unwrap() error {
	return e.Err
}

// NewError tạo lỗi nghiệp vụ kèm mã lỗi máy đọc được và nhóm sentinel error.
func NewError(sentinel error, code, message string) *Error {
	return &Error{
		Code:    code,
		Message: message,
		Err:     sentinel,
	}
}

// NewRateLimitError tạo lỗi vượt giới hạn tần suất (429) kèm thời gian chờ RetryAfter.
func NewRateLimitError(retryAfter time.Duration, message string) *Error {
	return &Error{
		Code:       "RATE_LIMITED",
		Message:    message,
		RetryAfter: retryAfter,
		Err:        ErrRateLimited,
	}
}
