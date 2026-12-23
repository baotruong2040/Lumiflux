package postgres

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/truong/discord-clone-api/internal/domain"
)

const replyPreviewMaxRunes = 160

// MessageRepository implements domain.MessageRepository using PostgreSQL via pgxpool.
type MessageRepository struct {
	pool *pgxpool.Pool
}

// NewMessageRepository khởi tạo repository quản lý tin nhắn và emoji reaction.
func NewMessageRepository(pool *pgxpool.Pool) *MessageRepository {
	return &MessageRepository{pool: pool}
}

// Create lưu tin nhắn bằng CTE INSERT...RETURNING rồi join tác giả và bản xem trước tin được trả lời.
func (r *MessageRepository) Create(ctx context.Context, msg *domain.Message) (*domain.Message, error) {
	const query = `
		WITH inserted AS (
			INSERT INTO messages (id, channel_id, author_id, content, reply_to_id)
			VALUES ($1, $2, $3, $4, $5)
			RETURNING id, channel_id, author_id, content, reply_to_id, edited_at, deleted_at, created_at
		)
		SELECT
			i.id, i.channel_id, i.author_id, i.content, i.reply_to_id, i.edited_at, i.deleted_at, i.created_at,
			u.id, u.username, u.display_name, u.avatar_url,
			rm.id, rm.author_id, ru.username, ru.display_name, rm.content, rm.deleted_at
		FROM inserted i
		INNER JOIN users u ON u.id = i.author_id
		LEFT JOIN messages rm ON rm.id = i.reply_to_id
		LEFT JOIN users ru ON ru.id = rm.author_id`

	created, err := r.scanMessage(r.pool.QueryRow(ctx, query, msg.ID, msg.ChannelID, msg.AuthorID, msg.Content, msg.ReplyToID))
	if err != nil {
		return nil, fmt.Errorf("insert message: %w", err)
	}
	created.Nonce = msg.Nonce
	return created, nil
}

// ListByChannel phân trang cursor theo UUIDv7 giảm dần (id < before) trên index (channel_id, id DESC) (ADR-002).
func (r *MessageRepository) ListByChannel(
	ctx context.Context,
	channelID uuid.UUID,
	before *uuid.UUID,
	limit int,
) ([]domain.Message, error) {
	var (
		rows pgx.Rows
		err  error
	)

	if before != nil {
		const queryWithCursor = `
			SELECT
				m.id, m.channel_id, m.author_id, m.content, m.reply_to_id, m.edited_at, m.deleted_at, m.created_at,
				u.id, u.username, u.display_name, u.avatar_url,
				rm.id, rm.author_id, ru.username, ru.display_name, rm.content, rm.deleted_at
			FROM messages m
			INNER JOIN users u ON u.id = m.author_id
			LEFT JOIN messages rm ON rm.id = m.reply_to_id
			LEFT JOIN users ru ON ru.id = rm.author_id
			WHERE m.channel_id = $1 AND m.id < $2 AND m.deleted_at IS NULL
			ORDER BY m.id DESC
			LIMIT $3`
		rows, err = r.pool.Query(ctx, queryWithCursor, channelID, *before, limit)
	} else {
		const queryFirstPage = `
			SELECT
				m.id, m.channel_id, m.author_id, m.content, m.reply_to_id, m.edited_at, m.deleted_at, m.created_at,
				u.id, u.username, u.display_name, u.avatar_url,
				rm.id, rm.author_id, ru.username, ru.display_name, rm.content, rm.deleted_at
			FROM messages m
			INNER JOIN users u ON u.id = m.author_id
			LEFT JOIN messages rm ON rm.id = m.reply_to_id
			LEFT JOIN users ru ON ru.id = rm.author_id
			WHERE m.channel_id = $1 AND m.deleted_at IS NULL
			ORDER BY m.id DESC
			LIMIT $2`
		rows, err = r.pool.Query(ctx, queryFirstPage, channelID, limit)
	}
	if err != nil {
		return nil, fmt.Errorf("list channel messages: %w", err)
	}
	defer rows.Close()

	messages := make([]domain.Message, 0)
	for rows.Next() {
		m, scanErr := r.scanMessage(rows)
		if scanErr != nil {
			return nil, fmt.Errorf("scan message row: %w", scanErr)
		}
		messages = append(messages, *m)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate messages: %w", err)
	}
	return messages, nil
}

// SearchByGuild tìm tin chưa xóa trong guild bằng chỉ mục GIN trên cột search_tsv (ADR-017).
func (r *MessageRepository) SearchByGuild(
	ctx context.Context,
	params domain.SearchMessagesParams,
) ([]domain.MessageSearchResult, error) {
	const query = `
		SELECT
			m.id, m.channel_id, m.author_id, m.content, m.reply_to_id, m.edited_at, m.deleted_at, m.created_at,
			u.id, u.username, u.display_name, u.avatar_url,
			rm.id, rm.author_id, ru.username, ru.display_name, rm.content, rm.deleted_at,
			c.name
		FROM messages m
		INNER JOIN channels c ON c.id = m.channel_id
		INNER JOIN users u ON u.id = m.author_id
		LEFT JOIN messages rm ON rm.id = m.reply_to_id
		LEFT JOIN users ru ON ru.id = rm.author_id
		WHERE c.guild_id = $1
			AND m.deleted_at IS NULL
			AND ($2::uuid IS NULL OR m.channel_id = $2)
			AND m.search_tsv @@ plainto_tsquery('simple', $3)
		ORDER BY m.id DESC
		LIMIT $4`

	rows, err := r.pool.Query(ctx, query, params.GuildID, params.ChannelID, params.Query, params.Limit)
	if err != nil {
		return nil, fmt.Errorf("search guild messages: %w", err)
	}
	defer rows.Close()

	results := make([]domain.MessageSearchResult, 0)
	for rows.Next() {
		var channelName string
		m, scanErr := r.scanMessageWithExtra(rows, &channelName)
		if scanErr != nil {
			return nil, fmt.Errorf("scan search result: %w", scanErr)
		}
		results = append(results, domain.MessageSearchResult{
			Message:     *m,
			ChannelName: channelName,
		})
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate search results: %w", err)
	}
	return results, nil
}

// GetByID lấy tin nhắn chưa bị xóa mềm kèm thông tin tác giả và tin gốc trả lời.
func (r *MessageRepository) GetByID(ctx context.Context, messageID uuid.UUID) (*domain.Message, error) {
	const query = `
		SELECT
			m.id, m.channel_id, m.author_id, m.content, m.reply_to_id, m.edited_at, m.deleted_at, m.created_at,
			u.id, u.username, u.display_name, u.avatar_url,
			rm.id, rm.author_id, ru.username, ru.display_name, rm.content, rm.deleted_at
		FROM messages m
		INNER JOIN users u ON u.id = m.author_id
		LEFT JOIN messages rm ON rm.id = m.reply_to_id
		LEFT JOIN users ru ON ru.id = rm.author_id
		WHERE m.id = $1 AND m.deleted_at IS NULL`

	msg, err := r.scanMessage(r.pool.QueryRow(ctx, query, messageID))
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, domain.NewError(domain.ErrNotFound, "MESSAGE_NOT_FOUND", "message not found")
		}
		return nil, fmt.Errorf("get message: %w", err)
	}
	return msg, nil
}

// UpdateContent cập nhật nội dung tin chưa xóa và gắn mốc thời gian edited_at = now().
func (r *MessageRepository) UpdateContent(ctx context.Context, messageID uuid.UUID, content string) (*domain.Message, error) {
	const query = `
		WITH updated AS (
			UPDATE messages
			SET content = $1, edited_at = now()
			WHERE id = $2 AND deleted_at IS NULL
			RETURNING id, channel_id, author_id, content, reply_to_id, edited_at, deleted_at, created_at
		)
		SELECT
			up.id, up.channel_id, up.author_id, up.content, up.reply_to_id, up.edited_at, up.deleted_at, up.created_at,
			u.id, u.username, u.display_name, u.avatar_url,
			rm.id, rm.author_id, ru.username, ru.display_name, rm.content, rm.deleted_at
		FROM updated up
		INNER JOIN users u ON u.id = up.author_id
		LEFT JOIN messages rm ON rm.id = up.reply_to_id
		LEFT JOIN users ru ON ru.id = rm.author_id`

	msg, err := r.scanMessage(r.pool.QueryRow(ctx, query, content, messageID))
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, domain.NewError(domain.ErrNotFound, "MESSAGE_NOT_FOUND", "message not found")
		}
		return nil, fmt.Errorf("update message: %w", err)
	}
	return msg, nil
}

// SoftDelete xóa mềm tin nhắn bằng cách đặt deleted_at = now() thay vì xóa vật lý khỏi bảng.
func (r *MessageRepository) SoftDelete(ctx context.Context, messageID uuid.UUID) error {
	const query = `UPDATE messages SET deleted_at = now() WHERE id = $1 AND deleted_at IS NULL`

	tag, err := r.pool.Exec(ctx, query, messageID)
	if err != nil {
		return fmt.Errorf("soft delete message: %w", err)
	}
	if tag.RowsAffected() == 0 {
		return domain.NewError(domain.ErrNotFound, "MESSAGE_NOT_FOUND", "message not found")
	}
	return nil
}

// AddReaction thêm reaction bằng ON CONFLICT DO NOTHING (idempotent), trả true nếu vừa chèn dòng mới.
func (r *MessageRepository) AddReaction(ctx context.Context, messageID, userID uuid.UUID, emoji string) (bool, error) {
	const query = `
		INSERT INTO message_reactions (message_id, user_id, emoji)
		VALUES ($1, $2, $3)
		ON CONFLICT (message_id, user_id, emoji) DO NOTHING`

	tag, err := r.pool.Exec(ctx, query, messageID, userID, emoji)
	if err != nil {
		return false, fmt.Errorf("add message reaction: %w", err)
	}
	return tag.RowsAffected() > 0, nil
}

// RemoveReaction gỡ reaction của user, trả true nếu thực sự có dòng bị xóa.
func (r *MessageRepository) RemoveReaction(ctx context.Context, messageID, userID uuid.UUID, emoji string) (bool, error) {
	const query = `
		DELETE FROM message_reactions
		WHERE message_id = $1 AND user_id = $2 AND emoji = $3`

	tag, err := r.pool.Exec(ctx, query, messageID, userID, emoji)
	if err != nil {
		return false, fmt.Errorf("remove message reaction: %w", err)
	}
	return tag.RowsAffected() > 0, nil
}

// ListReactionsByMessages gom số lượng reaction và cờ me cho nhiều tin nhắn trong một truy vấn SQL duy nhất.
func (r *MessageRepository) ListReactionsByMessages(
	ctx context.Context,
	messageIDs []uuid.UUID,
	viewerUserID uuid.UUID,
) (map[uuid.UUID][]domain.MessageReactionSummary, error) {
	out := make(map[uuid.UUID][]domain.MessageReactionSummary)
	if len(messageIDs) == 0 {
		return out, nil
	}

	const query = `
		SELECT
			mr.message_id,
			mr.emoji,
			COUNT(*)::INT AS reaction_count,
			BOOL_OR(mr.user_id = $2) AS reacted_by_viewer
		FROM message_reactions mr
		WHERE mr.message_id = ANY($1)
		GROUP BY mr.message_id, mr.emoji
		ORDER BY MIN(mr.created_at) ASC, mr.emoji ASC`

	rows, err := r.pool.Query(ctx, query, messageIDs, viewerUserID)
	if err != nil {
		return nil, fmt.Errorf("list message reactions: %w", err)
	}
	defer rows.Close()

	for rows.Next() {
		var (
			msgID   uuid.UUID
			summary domain.MessageReactionSummary
		)
		if scanErr := rows.Scan(&msgID, &summary.Emoji, &summary.Count, &summary.Me); scanErr != nil {
			return nil, fmt.Errorf("scan message reaction: %w", scanErr)
		}
		out[msgID] = append(out[msgID], summary)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate message reactions: %w", err)
	}
	return out, nil
}

type rowScanner interface {
	Scan(dest ...any) error
}

// truncateReplyPreview cắt bản xem trước tin được trả lời theo số ký tự rune để không đứt ký tự UTF-8 tiếng Việt.
func truncateReplyPreview(content string, maxRunes int) string {
	runes := []rune(content)
	if len(runes) <= maxRunes {
		return content
	}
	return string(runes[:maxRunes]) + "..."
}

func (r *MessageRepository) scanMessage(row rowScanner) (*domain.Message, error) {
	return r.scanMessageWithExtra(row)
}

// scanMessageWithExtra quét một dòng tin nhắn kèm các cột phụ tùy chọn (như channelName) và dựng ReplyTo nếu có.
func (r *MessageRepository) scanMessageWithExtra(row rowScanner, extra ...any) (*domain.Message, error) {
	var (
		m                domain.Message
		replyMsgID       *uuid.UUID
		replyAuthorID    *uuid.UUID
		replyUsername    *string
		replyDisplayName *string
		replyContent     *string
		replyDeletedAt   *time.Time
	)
	dest := []any{
		&m.ID,
		&m.ChannelID,
		&m.AuthorID,
		&m.Content,
		&m.ReplyToID,
		&m.EditedAt,
		&m.DeletedAt,
		&m.CreatedAt,
		&m.Author.ID,
		&m.Author.Username,
		&m.Author.DisplayName,
		&m.Author.AvatarURL,
		&replyMsgID,
		&replyAuthorID,
		&replyUsername,
		&replyDisplayName,
		&replyContent,
		&replyDeletedAt,
	}
	dest = append(dest, extra...)

	err := row.Scan(dest...)
	if err != nil {
		return nil, err
	}

	if replyMsgID != nil {
		ref := &domain.MessageReplyRef{
			ID:      *replyMsgID,
			Deleted: replyDeletedAt != nil,
		}
		if replyAuthorID != nil {
			ref.AuthorID = *replyAuthorID
		}
		if replyUsername != nil {
			ref.AuthorUsername = *replyUsername
		}
		if replyDisplayName != nil {
			ref.DisplayName = *replyDisplayName
		}
		if !ref.Deleted && replyContent != nil {
			ref.Content = truncateReplyPreview(*replyContent, replyPreviewMaxRunes)
		}
		m.ReplyTo = ref
	}

	return &m, nil
}
