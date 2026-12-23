package postgres

import (
	"context"
	"errors"
	"fmt"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/truong/discord-clone-api/internal/domain"
)

// AttachmentRepository implements domain.AttachmentRepository using PostgreSQL via pgxpool.
type AttachmentRepository struct {
	pool *pgxpool.Pool
}

var _ domain.AttachmentRepository = (*AttachmentRepository)(nil)

// NewAttachmentRepository khởi tạo repository quản lý metadata bảng message_attachments.
func NewAttachmentRepository(pool *pgxpool.Pool) *AttachmentRepository {
	return &AttachmentRepository{pool: pool}
}

// Create lưu bản ghi metadata tệp ảnh đính kèm mới.
func (r *AttachmentRepository) Create(ctx context.Context, att *domain.Attachment) error {
	const query = `
		INSERT INTO message_attachments (
			id, channel_id, message_id, uploader_id, filename, content_type, size_bytes, storage_key, width, height
		)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
		RETURNING created_at`

	if err := r.pool.QueryRow(
		ctx,
		query,
		att.ID,
		att.ChannelID,
		att.MessageID,
		att.UploaderID,
		att.Filename,
		att.ContentType,
		att.SizeBytes,
		att.StorageKey,
		att.Width,
		att.Height,
	).Scan(&att.CreatedAt); err != nil {
		return fmt.Errorf("insert attachment: %w", err)
	}
	return nil
}

// GetByID lấy metadata của một ảnh đính kèm theo UUID.
func (r *AttachmentRepository) GetByID(ctx context.Context, attachmentID uuid.UUID) (*domain.Attachment, error) {
	const query = `
		SELECT id, channel_id, message_id, uploader_id, filename, content_type, size_bytes, storage_key, width, height, created_at
		FROM message_attachments
		WHERE id = $1`

	var att domain.Attachment
	if err := r.pool.QueryRow(ctx, query, attachmentID).Scan(
		&att.ID,
		&att.ChannelID,
		&att.MessageID,
		&att.UploaderID,
		&att.Filename,
		&att.ContentType,
		&att.SizeBytes,
		&att.StorageKey,
		&att.Width,
		&att.Height,
		&att.CreatedAt,
	); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, domain.NewError(domain.ErrNotFound, "ATTACHMENT_NOT_FOUND", "attachment not found")
		}
		return nil, fmt.Errorf("get attachment by id: %w", err)
	}
	return &att, nil
}

// GetByIDs tải nhiều bản ghi ảnh đính kèm cùng lúc bằng ANY($1).
func (r *AttachmentRepository) GetByIDs(ctx context.Context, ids []uuid.UUID) ([]domain.Attachment, error) {
	if len(ids) == 0 {
		return nil, nil
	}
	const query = `
		SELECT id, channel_id, message_id, uploader_id, filename, content_type, size_bytes, storage_key, width, height, created_at
		FROM message_attachments
		WHERE id = ANY($1)
		ORDER BY created_at ASC, id ASC`

	rows, err := r.pool.Query(ctx, query, ids)
	if err != nil {
		return nil, fmt.Errorf("get attachments by ids: %w", err)
	}
	defer rows.Close()

	out := make([]domain.Attachment, 0, len(ids))
	for rows.Next() {
		var att domain.Attachment
		if scanErr := rows.Scan(
			&att.ID,
			&att.ChannelID,
			&att.MessageID,
			&att.UploaderID,
			&att.Filename,
			&att.ContentType,
			&att.SizeBytes,
			&att.StorageKey,
			&att.Width,
			&att.Height,
			&att.CreatedAt,
		); scanErr != nil {
			return nil, fmt.Errorf("scan attachment row: %w", scanErr)
		}
		out = append(out, att)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate attachment rows: %w", err)
	}
	return out, nil
}

// LinkToMessage gắn message_id cho các ảnh chưa thuộc tin nhắn nào trong một câu UPDATE.
func (r *AttachmentRepository) LinkToMessage(ctx context.Context, messageID uuid.UUID, attachmentIDs []uuid.UUID) error {
	if len(attachmentIDs) == 0 {
		return nil
	}
	const query = `
		UPDATE message_attachments
		SET message_id = $1
		WHERE id = ANY($2) AND message_id IS NULL`
	if _, err := r.pool.Exec(ctx, query, messageID, attachmentIDs); err != nil {
		return fmt.Errorf("link attachments to message: %w", err)
	}
	return nil
}

// ListByMessages tải theo lô toàn bộ ảnh đính kèm của danh sách messageIDs để tránh truy vấn N+1.
func (r *AttachmentRepository) ListByMessages(ctx context.Context, messageIDs []uuid.UUID) (map[uuid.UUID][]domain.Attachment, error) {
	out := make(map[uuid.UUID][]domain.Attachment)
	if len(messageIDs) == 0 {
		return out, nil
	}
	const query = `
		SELECT id, channel_id, message_id, uploader_id, filename, content_type, size_bytes, storage_key, width, height, created_at
		FROM message_attachments
		WHERE message_id = ANY($1)
		ORDER BY created_at ASC, id ASC`

	rows, err := r.pool.Query(ctx, query, messageIDs)
	if err != nil {
		return nil, fmt.Errorf("list attachments by messages: %w", err)
	}
	defer rows.Close()

	for rows.Next() {
		var att domain.Attachment
		if scanErr := rows.Scan(
			&att.ID,
			&att.ChannelID,
			&att.MessageID,
			&att.UploaderID,
			&att.Filename,
			&att.ContentType,
			&att.SizeBytes,
			&att.StorageKey,
			&att.Width,
			&att.Height,
			&att.CreatedAt,
		); scanErr != nil {
			return nil, fmt.Errorf("scan batched attachment: %w", scanErr)
		}
		if att.MessageID != nil {
			out[*att.MessageID] = append(out[*att.MessageID], att)
		}
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate batched attachments: %w", err)
	}
	return out, nil
}
