package service

import (
	"context"
	"fmt"
	"io"
	"net/url"
	"path/filepath"
	"regexp"
	"strings"

	"github.com/google/uuid"
	"github.com/truong/discord-clone-api/internal/domain"
	"github.com/truong/discord-clone-api/pkg/idgen"
)

const (
	// MediaKindUsers identifies user avatar objects stored under avatars/users/.
	MediaKindUsers = "users"
	// MediaKindGuilds identifies guild icon objects stored under avatars/guilds/.
	MediaKindGuilds = "guilds"
	// MediaURLPrefix is the public API prefix for managed avatar and icon assets.
	MediaURLPrefix = "/api/v1/media/"
)

var managedMediaFilenameRegex = regexp.MustCompile(`^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}\.(png|jpg|webp|gif)$`)

var mediaExtContentTypes = map[string]string{
	".png":  "image/png",
	".jpg":  "image/jpeg",
	".webp": "image/webp",
	".gif":  "image/gif",
}

// MediaService handles validated avatar and guild icon uploads, serving, and cleanup via ObjectStore.
type MediaService struct {
	store    domain.ObjectStore
	maxBytes int64
}

// NewMediaService khởi tạo service lưu trữ và phục vụ avatar người dùng cùng icon server.
func NewMediaService(store domain.ObjectStore, maxBytes int64) *MediaService {
	if maxBytes <= 0 {
		maxBytes = defaultAttachmentMaxBytes
	}
	return &MediaService{
		store:    store,
		maxBytes: maxBytes,
	}
}

// MaxBytes trả về giới hạn dung lượng tệp ảnh avatar/icon theo byte.
func (s *MediaService) MaxBytes() int64 {
	if s == nil || s.maxBytes <= 0 {
		return defaultAttachmentMaxBytes
	}
	return s.maxBytes
}

// StoreAvatar kiểm tra magic bytes (PNG/JPEG/WebP/GIF) và lưu tệp bất biến dưới avatars/<kind>/<ownerID>/.
func (s *MediaService) StoreAvatar(ctx context.Context, kind string, ownerID uuid.UUID, data []byte) (string, string, error) {
	if s == nil || s.store == nil {
		return "", "", domain.NewError(domain.ErrValidation, "VALIDATION_ERROR", "media storage is not configured")
	}
	if kind != MediaKindUsers && kind != MediaKindGuilds {
		return "", "", domain.NewError(domain.ErrValidation, "VALIDATION_ERROR", "invalid media kind")
	}
	if ownerID == uuid.Nil {
		return "", "", domain.NewError(domain.ErrValidation, "VALIDATION_ERROR", "invalid media owner id")
	}
	if len(data) == 0 {
		return "", "", domain.NewError(domain.ErrValidation, "VALIDATION_ERROR", "image file cannot be empty")
	}
	if int64(len(data)) > s.maxBytes {
		return "", "", domain.NewError(domain.ErrPayloadTooLarge, "FILE_TOO_LARGE", "image exceeds maximum size limit")
	}

	contentType, _, _, err := detectAllowedImage(data)
	if err != nil {
		return "", "", err
	}
	ext, ok := allowedImageContentTypes[contentType]
	if !ok {
		return "", "", domain.NewError(domain.ErrValidation, "UNSUPPORTED_MEDIA_TYPE", "only PNG, JPEG, WebP, and GIF images are supported")
	}

	assetID, err := idgen.NewUUIDv7()
	if err != nil {
		return "", "", fmt.Errorf("generate media asset id: %w", err)
	}

	filename := assetID.String() + ext
	storageKey := fmt.Sprintf("avatars/%s/%s/%s", kind, ownerID.String(), filename)
	if err := s.store.PutObject(ctx, storageKey, contentType, data); err != nil {
		return "", "", fmt.Errorf("store media object: %w", err)
	}

	publicURL := fmt.Sprintf("%s%s/%s/%s", MediaURLPrefix, kind, ownerID.String(), filename)
	return publicURL, storageKey, nil
}

// DeleteObject xóa object best-effort (thường dùng rollback khi ghi DB thất bại).
func (s *MediaService) DeleteObject(ctx context.Context, storageKey string) {
	if s == nil || s.store == nil || storageKey == "" {
		return
	}
	_ = s.store.DeleteObject(ctx, storageKey)
}

// DeleteManagedURL xóa ảnh cũ best-effort nếu URL trỏ về đường dẫn nội bộ /api/v1/media/...
func (s *MediaService) DeleteManagedURL(ctx context.Context, rawURL *string) {
	if s == nil || s.store == nil || rawURL == nil {
		return
	}
	key, ok := managedMediaKeyFromURL(*rawURL)
	if !ok {
		return
	}
	_ = s.store.DeleteObject(ctx, key)
}

// GetMedia đối chiếu chặt kind, UUID chủ sở hữu và regex tên tệp trước khi stream ảnh từ ObjectStore.
func (s *MediaService) GetMedia(ctx context.Context, kind, rawOwnerID, filename string) (io.ReadCloser, string, int64, error) {
	if s == nil || s.store == nil {
		return nil, "", 0, domain.NewError(domain.ErrNotFound, "MEDIA_NOT_FOUND", "media storage is not configured")
	}
	if kind != MediaKindUsers && kind != MediaKindGuilds {
		return nil, "", 0, domain.NewError(domain.ErrValidation, "VALIDATION_ERROR", "invalid media kind")
	}
	ownerID, err := uuid.Parse(strings.TrimSpace(rawOwnerID))
	if err != nil {
		return nil, "", 0, domain.NewError(domain.ErrValidation, "VALIDATION_ERROR", "invalid ownerId parameter")
	}
	name := strings.TrimSpace(filename)
	if !managedMediaFilenameRegex.MatchString(name) {
		return nil, "", 0, domain.NewError(domain.ErrValidation, "VALIDATION_ERROR", "invalid media filename")
	}

	ext := strings.ToLower(filepath.Ext(name))
	contentType, ok := mediaExtContentTypes[ext]
	if !ok {
		return nil, "", 0, domain.NewError(domain.ErrValidation, "VALIDATION_ERROR", "unsupported media extension")
	}

	storageKey := fmt.Sprintf("avatars/%s/%s/%s", kind, ownerID.String(), name)
	rc, _, objSize, err := s.store.GetObject(ctx, storageKey)
	if err != nil {
		return nil, "", 0, err
	}
	return rc, contentType, objSize, nil
}

// managedMediaKeyFromURL chỉ trích storage key khi URL khớp đúng format nội bộ để tránh xóa nhầm key lạ.
func managedMediaKeyFromURL(rawURL string) (string, bool) {
	trimmed := strings.TrimSpace(rawURL)
	if !strings.HasPrefix(trimmed, MediaURLPrefix) {
		return "", false
	}
	rest := strings.TrimPrefix(trimmed, MediaURLPrefix)
	parts := strings.Split(rest, "/")
	if len(parts) != 3 {
		return "", false
	}
	kind, rawOwnerID, filename := parts[0], parts[1], parts[2]
	if kind != MediaKindUsers && kind != MediaKindGuilds {
		return "", false
	}
	ownerID, err := uuid.Parse(rawOwnerID)
	if err != nil {
		return "", false
	}
	if !managedMediaFilenameRegex.MatchString(filename) {
		return "", false
	}
	return fmt.Sprintf("avatars/%s/%s/%s", kind, ownerID.String(), filename), true
}

// isValidMediaOrHTTPURL chấp nhận URL http/https hoặc đường dẫn media nội bộ đúng loại expectedKind.
func isValidMediaOrHTTPURL(raw, expectedKind string) bool {
	if raw == "" || len(raw) > 2048 {
		return false
	}
	if strings.HasPrefix(raw, MediaURLPrefix) {
		key, ok := managedMediaKeyFromURL(raw)
		return ok && strings.HasPrefix(key, "avatars/"+expectedKind+"/")
	}
	u, err := url.ParseRequestURI(raw)
	if err != nil {
		return false
	}
	return (u.Scheme == "http" || u.Scheme == "https") && u.Host != ""
}
