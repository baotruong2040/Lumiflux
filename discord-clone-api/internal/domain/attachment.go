package domain

import (
	"context"
	"io"
	"time"

	"github.com/google/uuid"
)

// Attachment represents a file or image uploaded to a channel and optionally linked to a message.
type Attachment struct {
	ID          uuid.UUID
	ChannelID   uuid.UUID
	MessageID   *uuid.UUID
	UploaderID  uuid.UUID
	Filename    string
	ContentType string
	SizeBytes   int64
	StorageKey  string
	Width       *int
	Height      *int
	CreatedAt   time.Time
}

// AttachmentRepository defines persistence operations for message attachments.
type AttachmentRepository interface {
	Create(ctx context.Context, att *Attachment) error
	GetByID(ctx context.Context, attachmentID uuid.UUID) (*Attachment, error)
	GetByIDs(ctx context.Context, ids []uuid.UUID) ([]Attachment, error)
	LinkToMessage(ctx context.Context, messageID uuid.UUID, attachmentIDs []uuid.UUID) error
	ListByMessages(ctx context.Context, messageIDs []uuid.UUID) (map[uuid.UUID][]Attachment, error)
}

// ObjectStore abstracts binary object storage operations across local disk and S3/MinIO backends.
type ObjectStore interface {
	EnsureBucket(ctx context.Context) error
	PutObject(ctx context.Context, key, contentType string, data []byte) error
	GetObject(ctx context.Context, key string) (io.ReadCloser, string, int64, error)
	DeleteObject(ctx context.Context, key string) error
	PresignPut(ctx context.Context, key, contentType string, expiry time.Duration) (string, error)
}
