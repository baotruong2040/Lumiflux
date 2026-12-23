package service

import (
	"context"
	"strings"
	"unicode/utf8"

	"github.com/google/uuid"
	"github.com/truong/discord-clone-api/internal/domain"
)

// DMService implements user discovery and 1-1 direct message channel operations.
type DMService struct {
	users domain.UserRepository
	dms   domain.DMRepository
}

// NewDMService khởi tạo service tìm người dùng và quản lý hội thoại DM 1-1.
func NewDMService(users domain.UserRepository, dms domain.DMRepository) *DMService {
	return &DMService{
		users: users,
		dms:   dms,
	}
}

// SearchUsers tìm người dùng theo từ khóa (1 đến 64 ký tự), tự loại trừ currentUserID.
func (s *DMService) SearchUsers(ctx context.Context, currentUserID uuid.UUID, rawQuery string, limit int) ([]domain.User, error) {
	query := strings.TrimSpace(rawQuery)
	qLen := utf8.RuneCountInString(query)
	if qLen < 1 || qLen > 64 {
		return nil, domain.NewError(domain.ErrValidation, "VALIDATION_ERROR", "query must be between 1 and 64 characters")
	}

	if limit == 0 {
		limit = 15
	}
	if limit < 1 || limit > 20 {
		return nil, domain.NewError(domain.ErrValidation, "VALIDATION_ERROR", "limit must be between 1 and 20")
	}

	return s.users.SearchByUsername(ctx, query, currentUserID, limit)
}

// ListDMs liệt kê các cuộc trò chuyện DM 1-1 của currentUserID.
func (s *DMService) ListDMs(ctx context.Context, currentUserID uuid.UUID) ([]domain.DMChannel, error) {
	return s.dms.ListByUser(ctx, currentUserID)
}

// OpenDM mở lại hội thoại DM có sẵn hoặc tạo mới (chặn tự nhắn cho chính mình).
func (s *DMService) OpenDM(ctx context.Context, currentUserID, recipientID uuid.UUID) (*domain.DMChannel, bool, error) {
	if recipientID == uuid.Nil {
		return nil, false, domain.NewError(domain.ErrValidation, "VALIDATION_ERROR", "recipientId must be a valid UUID")
	}
	if recipientID == currentUserID {
		return nil, false, domain.NewError(domain.ErrValidation, "VALIDATION_ERROR", "cannot create a direct message with yourself")
	}
	return s.dms.FindOrCreateDM(ctx, currentUserID, recipientID)
}
