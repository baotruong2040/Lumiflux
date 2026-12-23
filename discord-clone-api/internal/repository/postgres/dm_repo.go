package postgres

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/truong/discord-clone-api/internal/domain"
	"github.com/truong/discord-clone-api/pkg/idgen"
)

// DMRepository implements domain.DMRepository using PostgreSQL via pgxpool.
type DMRepository struct {
	pool *pgxpool.Pool
}

var _ domain.DMRepository = (*DMRepository)(nil)

// NewDMRepository khởi tạo repository quản lý hội thoại DM 1-1.
func NewDMRepository(pool *pgxpool.Pool) *DMRepository {
	return &DMRepository{pool: pool}
}

// FindOrCreateDM dùng pg_advisory_xact_lock theo cặp user đã sắp xếp để chống tạo trùng DM khi gọi đồng thời.
// Trả về cờ true nếu vừa tạo thread mới, false nếu đã tồn tại.
func (r *DMRepository) FindOrCreateDM(
	ctx context.Context,
	userA, userB uuid.UUID,
) (*domain.DMChannel, bool, error) {
	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return nil, false, fmt.Errorf("begin find/create dm tx: %w", err)
	}
	defer func() {
		_ = tx.Rollback(ctx)
	}()

	first, second := userA, userB
	if bytes.Compare(second[:], first[:]) < 0 {
		first, second = second, first
	}
	lockKey := "dm:" + first.String() + ":" + second.String()
	if _, err := tx.Exec(ctx, `SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, lockKey); err != nil {
		return nil, false, fmt.Errorf("acquire dm advisory lock: %w", err)
	}

	var peer domain.User
	const peerQuery = `
		SELECT id, username, email, display_name, password_hash, avatar_url, created_at
		FROM users
		WHERE id = $1`
	if err := tx.QueryRow(ctx, peerQuery, userB).Scan(
		&peer.ID,
		&peer.Username,
		&peer.Email,
		&peer.DisplayName,
		&peer.PasswordHash,
		&peer.AvatarURL,
		&peer.CreatedAt,
	); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, false, domain.NewError(domain.ErrNotFound, "USER_NOT_FOUND", "recipient user not found")
		}
		return nil, false, fmt.Errorf("load dm peer user: %w", err)
	}

	const existingQuery = `
		SELECT c.id, c.guild_id, c.name, c.type, c.topic, c.position, c.created_at
		FROM channels c
		INNER JOIN dm_participants p1 ON p1.channel_id = c.id AND p1.user_id = $1
		INNER JOIN dm_participants p2 ON p2.channel_id = c.id AND p2.user_id = $2
		WHERE c.type = $3
		LIMIT 1`

	var ch domain.Channel
	err = tx.QueryRow(ctx, existingQuery, userA, userB, domain.ChannelTypeDM).Scan(
		&ch.ID,
		&ch.GuildID,
		&ch.Name,
		&ch.Type,
		&ch.Topic,
		&ch.Position,
		&ch.CreatedAt,
	)
	if err == nil {
		var lastMsgAt *time.Time
		_ = tx.QueryRow(
			ctx,
			`SELECT MAX(created_at) FROM messages WHERE channel_id = $1 AND deleted_at IS NULL`,
			ch.ID,
		).Scan(&lastMsgAt)

		if commitErr := tx.Commit(ctx); commitErr != nil {
			return nil, false, fmt.Errorf("commit existing dm tx: %w", commitErr)
		}
		return &domain.DMChannel{
			Channel:       ch,
			Peer:          peer,
			LastMessageAt: lastMsgAt,
		}, false, nil
	}
	if !errors.Is(err, pgx.ErrNoRows) {
		return nil, false, fmt.Errorf("query existing dm channel: %w", err)
	}

	channelID, err := idgen.NewUUIDv7()
	if err != nil {
		return nil, false, fmt.Errorf("generate dm channel id: %w", err)
	}

	ch = domain.Channel{
		ID:       channelID,
		GuildID:  nil,
		Name:     "dm-" + channelID.String()[:8],
		Type:     domain.ChannelTypeDM,
		Topic:    nil,
		Position: 0,
	}

	const insertChannel = `
		INSERT INTO channels (id, guild_id, name, type, topic, position)
		VALUES ($1, NULL, $2, $3, NULL, 0)
		RETURNING created_at`
	if err := tx.QueryRow(ctx, insertChannel, ch.ID, ch.Name, ch.Type).Scan(&ch.CreatedAt); err != nil {
		return nil, false, fmt.Errorf("insert dm channel: %w", err)
	}

	const insertParticipant = `
		INSERT INTO dm_participants (channel_id, user_id)
		VALUES ($1, $2)`
	if _, err := tx.Exec(ctx, insertParticipant, ch.ID, userA); err != nil {
		return nil, false, fmt.Errorf("insert dm participant a: %w", err)
	}
	if _, err := tx.Exec(ctx, insertParticipant, ch.ID, userB); err != nil {
		return nil, false, fmt.Errorf("insert dm participant b: %w", err)
	}

	if err := tx.Commit(ctx); err != nil {
		return nil, false, fmt.Errorf("commit new dm tx: %w", err)
	}

	return &domain.DMChannel{
		Channel:       ch,
		Peer:          peer,
		LastMessageAt: nil,
	}, true, nil
}

// ListByUser liệt kê các hội thoại DM 1-1 của userID, sắp xếp theo thời gian tin nhắn gần nhất giảm dần.
func (r *DMRepository) ListByUser(ctx context.Context, userID uuid.UUID) ([]domain.DMChannel, error) {
	const query = `
		SELECT
			c.id, c.guild_id, c.name, c.type, c.topic, c.position, c.created_at,
			peer.id, peer.username, peer.email, peer.display_name, peer.avatar_url, peer.created_at,
			lm.last_message_at
		FROM dm_participants self_p
		INNER JOIN channels c ON c.id = self_p.channel_id AND c.type = $2
		INNER JOIN dm_participants peer_p ON peer_p.channel_id = c.id AND peer_p.user_id <> $1
		INNER JOIN users peer ON peer.id = peer_p.user_id
		LEFT JOIN LATERAL (
			SELECT MAX(m.created_at) AS last_message_at
			FROM messages m
			WHERE m.channel_id = c.id AND m.deleted_at IS NULL
		) lm ON true
		WHERE self_p.user_id = $1
		ORDER BY COALESCE(lm.last_message_at, c.created_at) DESC, c.id DESC`

	rows, err := r.pool.Query(ctx, query, userID, domain.ChannelTypeDM)
	if err != nil {
		return nil, fmt.Errorf("list dm channels: %w", err)
	}
	defer rows.Close()

	dms := make([]domain.DMChannel, 0)
	for rows.Next() {
		var item domain.DMChannel
		if scanErr := rows.Scan(
			&item.Channel.ID,
			&item.Channel.GuildID,
			&item.Channel.Name,
			&item.Channel.Type,
			&item.Channel.Topic,
			&item.Channel.Position,
			&item.Channel.CreatedAt,
			&item.Peer.ID,
			&item.Peer.Username,
			&item.Peer.Email,
			&item.Peer.DisplayName,
			&item.Peer.AvatarURL,
			&item.Peer.CreatedAt,
			&item.LastMessageAt,
		); scanErr != nil {
			return nil, fmt.Errorf("scan dm channel row: %w", scanErr)
		}
		dms = append(dms, item)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate dm channels: %w", err)
	}
	return dms, nil
}

// IsParticipant kiểm tra userID có thuộc hội thoại DM channelID hay không.
func (r *DMRepository) IsParticipant(ctx context.Context, channelID, userID uuid.UUID) (bool, error) {
	const query = `SELECT EXISTS (SELECT 1 FROM dm_participants WHERE channel_id = $1 AND user_id = $2)`
	var exists bool
	if err := r.pool.QueryRow(ctx, query, channelID, userID).Scan(&exists); err != nil {
		return false, fmt.Errorf("check dm participant: %w", err)
	}
	return exists, nil
}

// ListParticipantIDs trả về danh sách userID trong hội thoại DM để phát sự kiện realtime.
func (r *DMRepository) ListParticipantIDs(ctx context.Context, channelID uuid.UUID) ([]uuid.UUID, error) {
	const query = `
		SELECT user_id
		FROM dm_participants
		WHERE channel_id = $1
		ORDER BY created_at ASC, user_id ASC`
	rows, err := r.pool.Query(ctx, query, channelID)
	if err != nil {
		return nil, fmt.Errorf("list dm participants: %w", err)
	}
	defer rows.Close()

	ids := make([]uuid.UUID, 0, 2)
	for rows.Next() {
		var id uuid.UUID
		if scanErr := rows.Scan(&id); scanErr != nil {
			return nil, fmt.Errorf("scan dm participant: %w", scanErr)
		}
		ids = append(ids, id)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate dm participants: %w", err)
	}
	return ids, nil
}
