package service

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"unicode/utf8"

	"github.com/google/uuid"
	"github.com/truong/discord-clone-api/internal/domain"
	"github.com/truong/discord-clone-api/pkg/idgen"
)

// CreateGuildInput carries validated fields for creating a guild.
type CreateGuildInput struct {
	Name    string
	IconURL *string
}

// UpdateGuildInput carries mutable guild fields for partial updates.
type UpdateGuildInput struct {
	Name       *string
	IconURL    *string
	IconURLSet bool
}

// GuildService implements guild management, membership, and leave workflows.
type GuildService struct {
	guilds        domain.GuildRepository
	presence      domain.PresenceReader
	subscriptions domain.GuildSubscriptionManager
	publisher     domain.GuildEventPublisher
	media         *MediaService
	voiceCleaner  domain.VoiceLifecycleCleaner
}

// NewGuildService khởi tạo service quản lý server, thành viên và phân quyền.
func NewGuildService(
	guilds domain.GuildRepository,
	presence domain.PresenceReader,
	subscriptions domain.GuildSubscriptionManager,
	publisher domain.GuildEventPublisher,
) *GuildService {
	if subscriptions == nil {
		subscriptions = domain.NoopGuildSubscriptionManager{}
	}
	if publisher == nil {
		publisher = domain.NoopGuildEventPublisher{}
	}
	return &GuildService{
		guilds:        guilds,
		presence:      presence,
		subscriptions: subscriptions,
		publisher:     publisher,
	}
}

// WithMedia gắn MediaService để hỗ trợ tải lên và dọn icon server cũ.
func (s *GuildService) WithMedia(media *MediaService) *GuildService {
	s.media = media
	return s
}

// MaxIconBytes trả về giới hạn dung lượng icon server theo byte.
func (s *GuildService) MaxIconBytes() int64 {
	return s.media.MaxBytes()
}

// WithVoiceCleaner gắn bộ dọn trạng thái voice khi xóa guild hoặc có thành viên rời đi.
func (s *GuildService) WithVoiceCleaner(cleaner domain.VoiceLifecycleCleaner) *GuildService {
	s.voiceCleaner = cleaner
	return s
}
// CreateGuild tạo server mới kèm kênh #general và vai trò owner trong một DB transaction rồi subscribe WS.
func (s *GuildService) CreateGuild(ctx context.Context, ownerID uuid.UUID, input CreateGuildInput) (*domain.Guild, error) {
	name, err := validateGuildName(input.Name)
	if err != nil {
		return nil, err
	}

	iconURL, err := validateOptionalMediaOrHTTPURL(input.IconURL, "iconUrl", MediaKindGuilds)
	if err != nil {
		return nil, err
	}

	guildID, err := idgen.NewUUIDv7()
	if err != nil {
		return nil, fmt.Errorf("generate guild id: %w", err)
	}

	channelID, err := idgen.NewUUIDv7()
	if err != nil {
		return nil, fmt.Errorf("generate default channel id: %w", err)
	}

	guild := &domain.Guild{
		ID:      guildID,
		Name:    name,
		IconURL: iconURL,
		OwnerID: ownerID,
	}
	defaultChannel := &domain.Channel{
		ID:       channelID,
		GuildID:  &guildID,
		Name:     "general",
		Type:     domain.ChannelTypeText,
		Position: 0,
	}
	ownerMember := &domain.GuildMember{
		GuildID: guildID,
		UserID:  ownerID,
		Role:    domain.RoleOwner,
	}

	if err := s.guilds.CreateWithDefaultChannel(ctx, guild, defaultChannel, ownerMember); err != nil {
		return nil, err
	}

	s.subscriptions.Subscribe(ctx, ownerID, guild.ID)
	return guild, nil
}

// ListMyGuilds trả về danh sách server mà userID đang tham gia.
func (s *GuildService) ListMyGuilds(ctx context.Context, userID uuid.UUID) ([]domain.Guild, error) {
	return s.guilds.ListByUser(ctx, userID)
}

// GetGuild lấy chi tiết server sau khi xác minh userID là thành viên.
func (s *GuildService) GetGuild(ctx context.Context, userID, guildID uuid.UUID) (*domain.Guild, error) {
	guild, _, err := loadGuildAndMember(ctx, s.guilds, userID, guildID)
	if err != nil {
		return nil, err
	}
	return guild, nil
}

// UpdateGuild cập nhật tên/icon server (chỉ owner), dọn icon cũ best-effort và phát GUILD_UPDATE.
func (s *GuildService) UpdateGuild(ctx context.Context, userID, guildID uuid.UUID, input UpdateGuildInput) (*domain.Guild, error) {
	existing, member, err := loadGuildAndMember(ctx, s.guilds, userID, guildID)
	if err != nil {
		return nil, err
	}
	if member.Role != domain.RoleOwner {
		return nil, domain.NewError(domain.ErrForbidden, "FORBIDDEN", "only guild owner can update the guild")
	}

	params := domain.UpdateGuildParams{
		IconURLSet: input.IconURLSet,
	}
	if input.Name != nil {
		name, err := validateGuildName(*input.Name)
		if err != nil {
			return nil, err
		}
		params.Name = &name
	}
	if input.IconURLSet {
		iconURL, err := validateOptionalMediaOrHTTPURL(input.IconURL, "iconUrl", MediaKindGuilds)
		if err != nil {
			return nil, err
		}
		params.IconURL = iconURL
	}

	updated, err := s.guilds.Update(ctx, guildID, params)
	if err != nil {
		return nil, err
	}

	if input.IconURLSet && existing.IconURL != nil {
		if updated.IconURL == nil || *updated.IconURL != *existing.IconURL {
			s.media.DeleteManagedURL(ctx, existing.IconURL)
		}
	}

	s.publisher.PublishGuildUpdate(ctx, *updated)
	return updated, nil
}

// UploadGuildIcon tải icon mới (chỉ owner, rollback object nếu DB lỗi), xóa icon cũ và phát GUILD_UPDATE.
func (s *GuildService) UploadGuildIcon(ctx context.Context, userID, guildID uuid.UUID, data []byte) (*domain.Guild, error) {
	if s.media == nil {
		return nil, domain.NewError(domain.ErrValidation, "VALIDATION_ERROR", "guild icon uploads are not enabled")
	}

	existing, member, err := loadGuildAndMember(ctx, s.guilds, userID, guildID)
	if err != nil {
		return nil, err
	}
	if member.Role != domain.RoleOwner {
		return nil, domain.NewError(domain.ErrForbidden, "FORBIDDEN", "only guild owner can update the guild icon")
	}

	publicURL, storageKey, err := s.media.StoreAvatar(ctx, MediaKindGuilds, guildID, data)
	if err != nil {
		return nil, err
	}

	updated, err := s.guilds.Update(ctx, guildID, domain.UpdateGuildParams{
		IconURL:    &publicURL,
		IconURLSet: true,
	})
	if err != nil {
		s.media.DeleteObject(ctx, storageKey)
		return nil, err
	}

	if existing.IconURL != nil && *existing.IconURL != publicURL {
		s.media.DeleteManagedURL(ctx, existing.IconURL)
	}

	s.publisher.PublishGuildUpdate(ctx, *updated)
	return updated, nil
}

// DeleteGuild xóa server (chỉ owner), dọn trạng thái voice rồi phát GUILD_DELETE.
func (s *GuildService) DeleteGuild(ctx context.Context, userID, guildID uuid.UUID) error {
	_, member, err := loadGuildAndMember(ctx, s.guilds, userID, guildID)
	if err != nil {
		return err
	}
	if member.Role != domain.RoleOwner {
		return domain.NewError(domain.ErrForbidden, "FORBIDDEN", "only guild owner can delete the guild")
	}

	if err := s.guilds.Delete(ctx, guildID); err != nil {
		return err
	}
	if s.voiceCleaner != nil {
		s.voiceCleaner.HandleGuildDelete(ctx, guildID)
	}
	s.publisher.PublishGuildDelete(ctx, guildID)
	return nil
}

// ListMembers trả danh sách thành viên server kèm cờ online best-effort từ Redis presence.
func (s *GuildService) ListMembers(ctx context.Context, userID, guildID uuid.UUID) ([]domain.GuildMember, error) {
	if _, _, err := loadGuildAndMember(ctx, s.guilds, userID, guildID); err != nil {
		return nil, err
	}

	members, err := s.guilds.ListMembers(ctx, guildID)
	if err != nil {
		return nil, err
	}

	if s.presence != nil && len(members) > 0 {
		userIDs := make([]uuid.UUID, 0, len(members))
		for _, m := range members {
			userIDs = append(userIDs, m.UserID)
		}
		if onlineMap, err := s.presence.GetOnlineMap(ctx, userIDs); err == nil {
			for i := range members {
				members[i].Online = onlineMap[members[i].UserID]
			}
		}
	}

	return members, nil
}

// UpdateMemberRole đổi vai trò admin/member hoặc chuyển quyền owner nguyên tử (chỉ owner) và phát GUILD_MEMBER_UPDATE.
func (s *GuildService) UpdateMemberRole(
	ctx context.Context,
	actorID, guildID, targetUserID uuid.UUID,
	newRole domain.Role,
) (*domain.GuildMember, error) {
	if !newRole.IsValid() {
		return nil, domain.NewError(domain.ErrValidation, "VALIDATION_ERROR", "role must be owner, admin, or member")
	}

	_, actorMember, err := loadGuildAndMember(ctx, s.guilds, actorID, guildID)
	if err != nil {
		return nil, err
	}
	if actorMember.Role != domain.RoleOwner {
		return nil, domain.NewError(domain.ErrForbidden, "FORBIDDEN", "only guild owner can update member roles")
	}
	if actorID == targetUserID {
		return nil, domain.NewError(domain.ErrValidation, "VALIDATION_ERROR", "owner cannot change their own role directly")
	}

	targetMember, err := s.guilds.GetMember(ctx, guildID, targetUserID)
	if err != nil {
		return nil, err
	}

	var updated *domain.GuildMember
	if newRole == domain.RoleOwner {
		updated, err = s.guilds.TransferOwnership(ctx, guildID, actorID, targetUserID)
		if err != nil {
			return nil, err
		}
		s.publisher.PublishGuildMemberUpdate(ctx, guildID, targetUserID, domain.RoleOwner)
		s.publisher.PublishGuildMemberUpdate(ctx, guildID, actorID, domain.RoleAdmin)
	} else if targetMember.Role == newRole {
		updated = targetMember
	} else {
		updated, err = s.guilds.UpdateMemberRole(ctx, guildID, targetUserID, newRole)
		if err != nil {
			return nil, err
		}
		s.publisher.PublishGuildMemberUpdate(ctx, guildID, targetUserID, newRole)
	}

	if s.presence != nil && updated != nil {
		if onlineMap, pErr := s.presence.GetOnlineMap(ctx, []uuid.UUID{updated.UserID}); pErr == nil {
			updated.Online = onlineMap[updated.UserID]
		}
	}
	return updated, nil
}

// LeaveGuild cho thành viên rời server, dọn voice, gọi Hub.Unsubscribe (ADR-007) và phát GUILD_MEMBER_REMOVE.
// Chủ server (owner) bị chặn 403 FORBIDDEN (ADR-006).
func (s *GuildService) LeaveGuild(ctx context.Context, userID, guildID uuid.UUID) error {
	_, member, err := loadGuildAndMember(ctx, s.guilds, userID, guildID)
	if err != nil {
		return err
	}
	if member.Role == domain.RoleOwner {
		return domain.NewError(domain.ErrForbidden, "FORBIDDEN", "guild owner cannot leave the guild; delete the guild instead")
	}

	if err := s.guilds.RemoveMember(ctx, guildID, userID); err != nil {
		return err
	}
	if s.voiceCleaner != nil {
		s.voiceCleaner.HandleGuildMemberRemove(ctx, guildID, userID)
	}

	s.subscriptions.Unsubscribe(ctx, userID, guildID)
	user := member.User
	if user.ID == uuid.Nil {
		user.ID = userID
	}
	s.publisher.PublishGuildMemberRemove(ctx, guildID, user)
	return nil
}

// loadGuildAndMember kiểm tra guild tồn tại và trả về tư cách thành viên (đổi ErrNotFound thành 403 FORBIDDEN).
func loadGuildAndMember(
	ctx context.Context,
	guilds domain.GuildRepository,
	userID, guildID uuid.UUID,
) (*domain.Guild, *domain.GuildMember, error) {
	guild, err := guilds.GetByID(ctx, guildID)
	if err != nil {
		return nil, nil, err
	}

	member, err := guilds.GetMember(ctx, guildID, userID)
	if err != nil {
		if errors.Is(err, domain.ErrNotFound) {
			return nil, nil, domain.NewError(domain.ErrForbidden, "FORBIDDEN", "you are not a member of this guild")
		}
		return nil, nil, err
	}

	return guild, member, nil
}

func validateGuildName(raw string) (string, error) {
	name := strings.TrimSpace(raw)
	n := utf8.RuneCountInString(name)
	if n < 1 || n > 100 {
		return "", domain.NewError(domain.ErrValidation, "VALIDATION_ERROR", "guild name must be between 1 and 100 characters")
	}
	return name, nil
}

func validateOptionalMediaOrHTTPURL(raw *string, field, expectedKind string) (*string, error) {
	if raw == nil {
		return nil, nil
	}
	trimmed := strings.TrimSpace(*raw)
	if trimmed == "" {
		return nil, nil
	}
	if !isValidMediaOrHTTPURL(trimmed, expectedKind) {
		return nil, domain.NewError(domain.ErrValidation, "VALIDATION_ERROR", fmt.Sprintf("%s must be a valid http/https URL or managed media path", field))
	}
	return &trimmed, nil
}
