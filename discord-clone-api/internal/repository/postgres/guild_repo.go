package postgres

import (
	"context"
	"errors"
	"fmt"
	"strings"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/truong/discord-clone-api/internal/domain"
)

// GuildRepository implements domain.GuildRepository using PostgreSQL via pgxpool.
type GuildRepository struct {
	pool *pgxpool.Pool
}

// NewGuildRepository khởi tạo repository quản lý bảng guilds và guild_members.
func NewGuildRepository(pool *pgxpool.Pool) *GuildRepository {
	return &GuildRepository{pool: pool}
}

// CreateWithDefaultChannel tạo guild, kênh mặc định #general và thành viên owner trong một DB transaction.
func (r *GuildRepository) CreateWithDefaultChannel(
	ctx context.Context,
	guild *domain.Guild,
	defaultChannel *domain.Channel,
	ownerMember *domain.GuildMember,
) error {
	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return fmt.Errorf("begin create guild tx: %w", err)
	}
	defer func() {
		_ = tx.Rollback(ctx)
	}()

	const insertGuild = `
		INSERT INTO guilds (id, name, icon_url, owner_id)
		VALUES ($1, $2, $3, $4)
		RETURNING created_at`
	if err := tx.QueryRow(ctx, insertGuild, guild.ID, guild.Name, guild.IconURL, guild.OwnerID).Scan(&guild.CreatedAt); err != nil {
		return fmt.Errorf("insert guild: %w", err)
	}

	const insertChannel = `
		INSERT INTO channels (id, guild_id, name, type, topic, position)
		VALUES ($1, $2, $3, $4, $5, $6)
		RETURNING created_at`
	if err := tx.QueryRow(
		ctx,
		insertChannel,
		defaultChannel.ID,
		defaultChannel.GuildID,
		defaultChannel.Name,
		defaultChannel.Type,
		defaultChannel.Topic,
		defaultChannel.Position,
	).Scan(&defaultChannel.CreatedAt); err != nil {
		return fmt.Errorf("insert default channel: %w", err)
	}

	const insertMember = `
		INSERT INTO guild_members (guild_id, user_id, nickname, role)
		VALUES ($1, $2, $3, $4)
		RETURNING joined_at`
	if err := tx.QueryRow(
		ctx,
		insertMember,
		ownerMember.GuildID,
		ownerMember.UserID,
		ownerMember.Nickname,
		string(ownerMember.Role),
	).Scan(&ownerMember.JoinedAt); err != nil {
		return fmt.Errorf("insert owner member: %w", err)
	}

	if err := tx.Commit(ctx); err != nil {
		return fmt.Errorf("commit create guild tx: %w", err)
	}
	return nil
}

// ListByUser liệt kê các guild userID tham gia theo thứ tự thời gian vào.
func (r *GuildRepository) ListByUser(ctx context.Context, userID uuid.UUID) ([]domain.Guild, error) {
	const query = `
		SELECT g.id, g.name, g.icon_url, g.owner_id, g.created_at
		FROM guilds g
		INNER JOIN guild_members gm ON gm.guild_id = g.id
		WHERE gm.user_id = $1
		ORDER BY gm.joined_at ASC, g.id ASC`

	rows, err := r.pool.Query(ctx, query, userID)
	if err != nil {
		return nil, fmt.Errorf("list guilds by user: %w", err)
	}
	defer rows.Close()

	guilds := make([]domain.Guild, 0)
	for rows.Next() {
		var g domain.Guild
		if err := rows.Scan(&g.ID, &g.Name, &g.IconURL, &g.OwnerID, &g.CreatedAt); err != nil {
			return nil, fmt.Errorf("scan guild row: %w", err)
		}
		guilds = append(guilds, g)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate guilds: %w", err)
	}
	return guilds, nil
}

// GetByID lấy chi tiết guild theo khóa chính.
func (r *GuildRepository) GetByID(ctx context.Context, guildID uuid.UUID) (*domain.Guild, error) {
	const query = `
		SELECT id, name, icon_url, owner_id, created_at
		FROM guilds
		WHERE id = $1`

	return r.scanGuild(ctx, query, guildID)
}

// Update cập nhật một phần tên hoặc icon_url của guild và trả về bản ghi sau cập nhật.
func (r *GuildRepository) Update(ctx context.Context, guildID uuid.UUID, params domain.UpdateGuildParams) (*domain.Guild, error) {
	setClauses := make([]string, 0, 2)
	args := make([]any, 0, 3)

	if params.Name != nil {
		args = append(args, *params.Name)
		setClauses = append(setClauses, fmt.Sprintf("name = $%d", len(args)))
	}
	if params.IconURLSet {
		args = append(args, params.IconURL)
		setClauses = append(setClauses, fmt.Sprintf("icon_url = $%d", len(args)))
	}

	if len(setClauses) == 0 {
		return r.GetByID(ctx, guildID)
	}

	args = append(args, guildID)
	query := fmt.Sprintf(`
		UPDATE guilds
		SET %s
		WHERE id = $%d
		RETURNING id, name, icon_url, owner_id, created_at`,
		strings.Join(setClauses, ", "),
		len(args),
	)

	return r.scanGuild(ctx, query, args...)
}

// Delete xóa guild; khóa ngoại ON DELETE CASCADE tự dọn channels, members và invites liên quan.
func (r *GuildRepository) Delete(ctx context.Context, guildID uuid.UUID) error {
	const query = `DELETE FROM guilds WHERE id = $1`

	tag, err := r.pool.Exec(ctx, query, guildID)
	if err != nil {
		return fmt.Errorf("delete guild: %w", err)
	}
	if tag.RowsAffected() == 0 {
		return domain.NewError(domain.ErrNotFound, "GUILD_NOT_FOUND", "guild not found")
	}
	return nil
}

// GetMember lấy thông tin thành viên kèm hồ sơ user trong guild.
func (r *GuildRepository) GetMember(ctx context.Context, guildID, userID uuid.UUID) (*domain.GuildMember, error) {
	const query = `
		SELECT
			gm.guild_id, gm.user_id, gm.nickname, gm.role, gm.joined_at,
			u.id, u.username, u.email, u.display_name, u.avatar_url, u.created_at
		FROM guild_members gm
		INNER JOIN users u ON u.id = gm.user_id
		WHERE gm.guild_id = $1 AND gm.user_id = $2`

	var m domain.GuildMember
	var roleStr string
	err := r.pool.QueryRow(ctx, query, guildID, userID).Scan(
		&m.GuildID,
		&m.UserID,
		&m.Nickname,
		&roleStr,
		&m.JoinedAt,
		&m.User.ID,
		&m.User.Username,
		&m.User.Email,
		&m.User.DisplayName,
		&m.User.AvatarURL,
		&m.User.CreatedAt,
	)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, domain.NewError(domain.ErrNotFound, "MEMBER_NOT_FOUND", "member not found")
		}
		return nil, fmt.Errorf("get guild member: %w", err)
	}
	m.Role = domain.Role(roleStr)
	return &m, nil
}

// ListMembers liệt kê toàn bộ thành viên guild sắp theo thứ bậc owner, admin rồi member.
func (r *GuildRepository) ListMembers(ctx context.Context, guildID uuid.UUID) ([]domain.GuildMember, error) {
	const query = `
		SELECT
			gm.guild_id, gm.user_id, gm.nickname, gm.role, gm.joined_at,
			u.id, u.username, u.email, u.display_name, u.avatar_url, u.created_at
		FROM guild_members gm
		INNER JOIN users u ON u.id = gm.user_id
		WHERE gm.guild_id = $1
		ORDER BY CASE gm.role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 ELSE 2 END, gm.joined_at ASC, u.id ASC`

	rows, err := r.pool.Query(ctx, query, guildID)
	if err != nil {
		return nil, fmt.Errorf("list guild members: %w", err)
	}
	defer rows.Close()

	members := make([]domain.GuildMember, 0)
	for rows.Next() {
		var m domain.GuildMember
		var roleStr string
		if err := rows.Scan(
			&m.GuildID,
			&m.UserID,
			&m.Nickname,
			&roleStr,
			&m.JoinedAt,
			&m.User.ID,
			&m.User.Username,
			&m.User.Email,
			&m.User.DisplayName,
			&m.User.AvatarURL,
			&m.User.CreatedAt,
		); err != nil {
			return nil, fmt.Errorf("scan guild member: %w", err)
		}
		m.Role = domain.Role(roleStr)
		members = append(members, m)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate guild members: %w", err)
	}
	return members, nil
}

// UpdateMemberRole đổi vai trò thành viên bằng CTE UPDATE...RETURNING và trả về bản ghi kèm user.
func (r *GuildRepository) UpdateMemberRole(
	ctx context.Context,
	guildID, userID uuid.UUID,
	role domain.Role,
) (*domain.GuildMember, error) {
	const query = `
		WITH updated AS (
			UPDATE guild_members
			SET role = $3
			WHERE guild_id = $1 AND user_id = $2
			RETURNING guild_id, user_id, nickname, role, joined_at
		)
		SELECT
			up.guild_id, up.user_id, up.nickname, up.role, up.joined_at,
			u.id, u.username, u.email, u.display_name, u.avatar_url, u.created_at
		FROM updated up
		INNER JOIN users u ON u.id = up.user_id`

	var m domain.GuildMember
	var roleStr string
	err := r.pool.QueryRow(ctx, query, guildID, userID, string(role)).Scan(
		&m.GuildID,
		&m.UserID,
		&m.Nickname,
		&roleStr,
		&m.JoinedAt,
		&m.User.ID,
		&m.User.Username,
		&m.User.Email,
		&m.User.DisplayName,
		&m.User.AvatarURL,
		&m.User.CreatedAt,
	)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, domain.NewError(domain.ErrNotFound, "MEMBER_NOT_FOUND", "member not found")
		}
		return nil, fmt.Errorf("update guild member role: %w", err)
	}
	m.Role = domain.Role(roleStr)
	return &m, nil
}

// TransferOwnership khóa dòng guild và thành viên đích bằng FOR UPDATE rồi chuyển quyền owner atomically.
// Chủ cũ được hạ xuống vai trò admin trong cùng transaction.
func (r *GuildRepository) TransferOwnership(
	ctx context.Context,
	guildID, currentOwnerID, targetUserID uuid.UUID,
) (*domain.GuildMember, error) {
	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return nil, fmt.Errorf("begin transfer ownership tx: %w", err)
	}
	defer func() {
		_ = tx.Rollback(ctx)
	}()

	var ownerID uuid.UUID
	if err := tx.QueryRow(ctx, `SELECT owner_id FROM guilds WHERE id = $1 FOR UPDATE`, guildID).Scan(&ownerID); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, domain.NewError(domain.ErrNotFound, "GUILD_NOT_FOUND", "guild not found")
		}
		return nil, fmt.Errorf("lock guild for transfer: %w", err)
	}
	if ownerID != currentOwnerID {
		return nil, domain.NewError(domain.ErrForbidden, "FORBIDDEN", "only guild owner can transfer ownership")
	}

	var existingRole string
	if err := tx.QueryRow(
		ctx,
		`SELECT role FROM guild_members WHERE guild_id = $1 AND user_id = $2 FOR UPDATE`,
		guildID,
		targetUserID,
	).Scan(&existingRole); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, domain.NewError(domain.ErrNotFound, "MEMBER_NOT_FOUND", "member not found")
		}
		return nil, fmt.Errorf("lock target member for transfer: %w", err)
	}

	if _, err := tx.Exec(ctx, `UPDATE guilds SET owner_id = $2 WHERE id = $1`, guildID, targetUserID); err != nil {
		return nil, fmt.Errorf("update guild owner: %w", err)
	}
	if _, err := tx.Exec(ctx, `UPDATE guild_members SET role = 'owner' WHERE guild_id = $1 AND user_id = $2`, guildID, targetUserID); err != nil {
		return nil, fmt.Errorf("promote target owner: %w", err)
	}
	if _, err := tx.Exec(ctx, `UPDATE guild_members SET role = 'admin' WHERE guild_id = $1 AND user_id = $2`, guildID, currentOwnerID); err != nil {
		return nil, fmt.Errorf("demote previous owner: %w", err)
	}

	if err := tx.Commit(ctx); err != nil {
		return nil, fmt.Errorf("commit transfer ownership tx: %w", err)
	}

	return r.GetMember(ctx, guildID, targetUserID)
}

// RemoveMember xóa thành viên khỏi guild, trả MEMBER_NOT_FOUND nếu không tồn tại dòng nào.
func (r *GuildRepository) RemoveMember(ctx context.Context, guildID, userID uuid.UUID) error {
	const query = `DELETE FROM guild_members WHERE guild_id = $1 AND user_id = $2`

	tag, err := r.pool.Exec(ctx, query, guildID, userID)
	if err != nil {
		return fmt.Errorf("remove guild member: %w", err)
	}
	if tag.RowsAffected() == 0 {
		return domain.NewError(domain.ErrNotFound, "MEMBER_NOT_FOUND", "member not found")
	}
	return nil
}

// scanGuild quét một dòng guild và đổi pgx.ErrNoRows sang lỗi domain GUILD_NOT_FOUND.
func (r *GuildRepository) scanGuild(ctx context.Context, query string, args ...any) (*domain.Guild, error) {
	var g domain.Guild
	err := r.pool.QueryRow(ctx, query, args...).Scan(
		&g.ID,
		&g.Name,
		&g.IconURL,
		&g.OwnerID,
		&g.CreatedAt,
	)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, domain.NewError(domain.ErrNotFound, "GUILD_NOT_FOUND", "guild not found")
		}
		return nil, fmt.Errorf("query guild: %w", err)
	}
	return &g, nil
}
