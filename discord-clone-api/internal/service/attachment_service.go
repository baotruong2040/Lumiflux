package service

import (
	"bytes"
	"context"
	"fmt"
	"image"
	_ "image/gif"
	_ "image/jpeg"
	_ "image/png"
	"io"
	"net/http"
	"path/filepath"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/google/uuid"
	"github.com/truong/discord-clone-api/internal/domain"
	"github.com/truong/discord-clone-api/pkg/idgen"
)

const defaultAttachmentMaxBytes int64 = 5 * 1024 * 1024

var allowedImageContentTypes = map[string]string{
	"image/png":  ".png",
	"image/jpeg": ".jpg",
	"image/webp": ".webp",
	"image/gif":  ".gif",
}

// PresignedAttachment describes a pending upload target returned to clients.
type PresignedAttachment struct {
	Attachment *domain.Attachment
	UploadURL  string
	Method     string
	Headers    map[string]string
}

// AttachmentService handles validated image uploads, channel access checks, presigning, and retrieval.
type AttachmentService struct {
	guilds      domain.GuildRepository
	channels    domain.ChannelRepository
	dms         domain.DMRepository
	attachments domain.AttachmentRepository
	store       domain.ObjectStore
	maxBytes    int64
}

// NewAttachmentService constructs an AttachmentService.
func NewAttachmentService(
	guilds domain.GuildRepository,
	channels domain.ChannelRepository,
	dms domain.DMRepository,
	attachments domain.AttachmentRepository,
	store domain.ObjectStore,
	maxBytes int64,
) *AttachmentService {
	if maxBytes <= 0 {
		maxBytes = defaultAttachmentMaxBytes
	}
	return &AttachmentService{
		guilds:      guilds,
		channels:    channels,
		dms:         dms,
		attachments: attachments,
		store:       store,
		maxBytes:    maxBytes,
	}
}

// MaxBytes returns the configured maximum upload size in bytes.
func (s *AttachmentService) MaxBytes() int64 {
	return s.maxBytes
}

func (s *AttachmentService) authorizeChannel(ctx context.Context, userID, channelID uuid.UUID) error {
	ch, err := s.channels.GetByID(ctx, channelID)
	if err != nil {
		return err
	}
	if ch.Type == domain.ChannelTypeDM {
		if s.dms == nil {
			return domain.NewError(domain.ErrForbidden, "FORBIDDEN", "direct messages are not enabled")
		}
		ok, pErr := s.dms.IsParticipant(ctx, ch.ID, userID)
		if pErr != nil {
			return pErr
		}
		if !ok {
			return domain.NewError(domain.ErrForbidden, "FORBIDDEN", "you are not a participant of this conversation")
		}
		return nil
	}
	if ch.Type == domain.ChannelTypeVoice {
		return domain.NewError(domain.ErrValidation, "INVALID_CHANNEL_TYPE", "voice channels do not support file attachments")
	}
	if ch.GuildID == nil {
		return domain.NewError(domain.ErrNotFound, "CHANNEL_NOT_FOUND", "channel not found")
	}
	_, _, err = loadGuildAndMember(ctx, s.guilds, userID, *ch.GuildID)
	return err
}

// Upload validates an image payload by magic bytes and byte size, stores it in ObjectStore, and persists metadata.
func (s *AttachmentService) Upload(
	ctx context.Context,
	userID, channelID uuid.UUID,
	rawFilename string,
	data []byte,
) (*domain.Attachment, error) {
	if err := s.authorizeChannel(ctx, userID, channelID); err != nil {
		return nil, err
	}
	if len(data) == 0 {
		return nil, domain.NewError(domain.ErrValidation, "VALIDATION_ERROR", "attachment file cannot be empty")
	}
	if int64(len(data)) > s.maxBytes {
		return nil, domain.NewError(domain.ErrPayloadTooLarge, "FILE_TOO_LARGE", "image exceeds maximum size limit")
	}

	contentType, width, height, err := detectAllowedImage(data)
	if err != nil {
		return nil, err
	}

	attID, err := idgen.NewUUIDv7()
	if err != nil {
		return nil, fmt.Errorf("generate attachment id: %w", err)
	}
	filename := sanitizeAttachmentFilename(rawFilename, allowedImageContentTypes[contentType])
	storageKey := fmt.Sprintf("channels/%s/%s/%s", channelID.String(), attID.String(), filename)

	if err := s.store.PutObject(ctx, storageKey, contentType, data); err != nil {
		return nil, fmt.Errorf("store attachment object: %w", err)
	}

	att := &domain.Attachment{
		ID:          attID,
		ChannelID:   channelID,
		UploaderID:  userID,
		Filename:    filename,
		ContentType: contentType,
		SizeBytes:   int64(len(data)),
		StorageKey:  storageKey,
		Width:       width,
		Height:      height,
	}
	if err := s.attachments.Create(ctx, att); err != nil {
		_ = s.store.DeleteObject(ctx, storageKey)
		return nil, err
	}
	return att, nil
}

// PresignUpload allocates attachment metadata and returns either a presigned MinIO URL or local API upload target.
func (s *AttachmentService) PresignUpload(
	ctx context.Context,
	userID, channelID uuid.UUID,
	rawFilename, rawContentType string,
	sizeBytes int64,
) (*PresignedAttachment, error) {
	if err := s.authorizeChannel(ctx, userID, channelID); err != nil {
		return nil, err
	}

	ct := strings.ToLower(strings.TrimSpace(rawContentType))
	ext, ok := allowedImageContentTypes[ct]
	if !ok {
		return nil, domain.NewError(domain.ErrValidation, "UNSUPPORTED_MEDIA_TYPE", "only PNG, JPEG, WebP, and GIF images are supported")
	}
	if sizeBytes < 1 {
		return nil, domain.NewError(domain.ErrValidation, "VALIDATION_ERROR", "image size must be positive")
	}
	if sizeBytes > s.maxBytes {
		return nil, domain.NewError(domain.ErrPayloadTooLarge, "FILE_TOO_LARGE", "image exceeds maximum size limit")
	}

	attID, err := idgen.NewUUIDv7()
	if err != nil {
		return nil, fmt.Errorf("generate attachment id: %w", err)
	}
	filename := sanitizeAttachmentFilename(rawFilename, ext)
	storageKey := fmt.Sprintf("channels/%s/%s/%s", channelID.String(), attID.String(), filename)

	uploadURL, err := s.store.PresignPut(ctx, storageKey, ct, 5*time.Minute)
	if err != nil {
		return nil, fmt.Errorf("presign attachment upload: %w", err)
	}
	if uploadURL == "" {
		uploadURL = "/api/v1/attachments/" + attID.String() + "/upload"
	}

	att := &domain.Attachment{
		ID:          attID,
		ChannelID:   channelID,
		UploaderID:  userID,
		Filename:    filename,
		ContentType: ct,
		SizeBytes:   sizeBytes,
		StorageKey:  storageKey,
	}
	if err := s.attachments.Create(ctx, att); err != nil {
		return nil, err
	}

	return &PresignedAttachment{
		Attachment: att,
		UploadURL:  uploadURL,
		Method:     http.MethodPut,
		Headers: map[string]string{
			"Content-Type": ct,
		},
	}, nil
}

// CompleteLocalUpload writes bytes for an attachment created via local presign flow.
func (s *AttachmentService) CompleteLocalUpload(
	ctx context.Context,
	userID, attachmentID uuid.UUID,
	data []byte,
) (*domain.Attachment, error) {
	att, err := s.attachments.GetByID(ctx, attachmentID)
	if err != nil {
		return nil, err
	}
	if att.UploaderID != userID {
		return nil, domain.NewError(domain.ErrForbidden, "FORBIDDEN", "only the uploader may upload bytes for this attachment")
	}
	if att.MessageID != nil {
		return nil, domain.NewError(domain.ErrValidation, "VALIDATION_ERROR", "attachment is already linked to a message")
	}
	if len(data) == 0 {
		return nil, domain.NewError(domain.ErrValidation, "VALIDATION_ERROR", "attachment file cannot be empty")
	}
	if int64(len(data)) > s.maxBytes {
		return nil, domain.NewError(domain.ErrPayloadTooLarge, "FILE_TOO_LARGE", "image exceeds maximum size limit")
	}
	detectedType, _, _, err := detectAllowedImage(data)
	if err != nil {
		return nil, err
	}
	if detectedType != att.ContentType {
		return nil, domain.NewError(domain.ErrValidation, "UNSUPPORTED_MEDIA_TYPE", "uploaded payload content type does not match presign declaration")
	}
	if err := s.store.PutObject(ctx, att.StorageKey, detectedType, data); err != nil {
		return nil, fmt.Errorf("store presigned local attachment: %w", err)
	}
	return att, nil
}

// GetContent retrieves attachment metadata, an open object stream, and byte length from ObjectStore.
func (s *AttachmentService) GetContent(ctx context.Context, attachmentID uuid.UUID) (*domain.Attachment, io.ReadCloser, int64, error) {
	att, err := s.attachments.GetByID(ctx, attachmentID)
	if err != nil {
		return nil, nil, 0, err
	}
	rc, _, objSize, err := s.store.GetObject(ctx, att.StorageKey)
	if err != nil {
		return nil, nil, 0, err
	}
	size := objSize
	if size <= 0 {
		size = att.SizeBytes
	}
	return att, rc, size, nil
}

func detectAllowedImage(data []byte) (string, *int, *int, error) {
	detected := strings.ToLower(strings.TrimSpace(http.DetectContentType(data)))
	if semi := strings.IndexByte(detected, ';'); semi >= 0 {
		detected = strings.TrimSpace(detected[:semi])
	}
	if _, ok := allowedImageContentTypes[detected]; !ok {
		if len(data) >= 12 && bytes.Equal(data[:4], []byte("RIFF")) && bytes.Equal(data[8:12], []byte("WEBP")) {
			detected = "image/webp"
		} else {
			return "", nil, nil, domain.NewError(domain.ErrValidation, "UNSUPPORTED_MEDIA_TYPE", "only PNG, JPEG, WebP, and GIF images are supported")
		}
	}

	var widthPtr *int
	var heightPtr *int
	if detected != "image/webp" {
		if cfg, _, err := image.DecodeConfig(bytes.NewReader(data)); err == nil && cfg.Width > 0 && cfg.Height > 0 {
			w := cfg.Width
			h := cfg.Height
			widthPtr = &w
			heightPtr = &h
		}
	}
	return detected, widthPtr, heightPtr, nil
}

func sanitizeAttachmentFilename(raw, fallbackExt string) string {
	base := filepath.Base(strings.ReplaceAll(strings.TrimSpace(raw), "\\", "/"))
	base = strings.Map(func(r rune) rune {
		if unicode.IsControl(r) || r == '/' || r == '\\' {
			return -1
		}
		return r
	}, base)
	base = strings.TrimSpace(base)
	if base == "" || base == "." || base == ".." {
		return "image" + fallbackExt
	}
	if utf8.RuneCountInString(base) > 120 {
		runes := []rune(base)
		base = string(runes[len(runes)-120:])
	}
	return base
}
