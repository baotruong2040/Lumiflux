package service

import (
	"context"
	"fmt"
	"strings"
	"unicode/utf8"

	"github.com/google/uuid"
	"github.com/truong/discord-clone-api/internal/domain"
	"github.com/truong/discord-clone-api/pkg/idgen"
)

// CreateChannelInput carries fields for creating a channel inside a guild.
type CreateChannelInput struct {
	Name  string
	Type  *int16
	Topic *string
}

// UpdateChannelInput carries mutable fields for updating a channel.
type UpdateChannelInput struct {
	Name     *string
	Topic    *string
	TopicSet bool
}

// ChannelService implements guild channel CRUD with membership and owner/admin RBAC checks.
type ChannelService struct {
	guilds       domain.GuildRepository
	channels     domain.ChannelRepository
	publisher    domain.ChannelEventPublisher
	voiceCleaner domain.VoiceLifecycleCleaner
}

// NewChannelService khởi tạo service quản lý kênh text và voice trong guild.
func NewChannelService(
	guilds domain.GuildRepository,
	channels domain.ChannelRepository,
	publisher domain.ChannelEventPublisher,
) *ChannelService {
	if publisher == nil {
		publisher = domain.NoopChannelEventPublisher{}
	}
	return &ChannelService{
		guilds:    guilds,
		channels:  channels,
		publisher: publisher,
	}
}

// WithVoiceCleaner gắn bộ đuổi thành viên khỏi kênh thoại khi xóa kênh voice.
func (s *ChannelService) WithVoiceCleaner(cleaner domain.VoiceLifecycleCleaner) *ChannelService {
	s.voiceCleaner = cleaner
	return s
}

// ListChannels liệt kê toàn bộ kênh của guild nếu userID là thành viên.
func (s *ChannelService) ListChannels(ctx context.Context, userID, guildID uuid.UUID) ([]domain.Channel, error) {
	if _, _, err := loadGuildAndMember(ctx, s.guilds, userID, guildID); err != nil {
		return nil, err
	}
	return s.channels.ListByGuild(ctx, guildID)
}

// CreateChannel tạo kênh text (0) hoặc voice (1) và phát CHANNEL_CREATE (chỉ owner/admin).
func (s *ChannelService) CreateChannel(ctx context.Context, userID, guildID uuid.UUID, input CreateChannelInput) (*domain.Channel, error) {
	_, member, err := loadGuildAndMember(ctx, s.guilds, userID, guildID)
	if err != nil {
		return nil, err
	}
	if !member.Role.CanManageChannels() {
		return nil, domain.NewError(domain.ErrForbidden, "FORBIDDEN", "only guild owner or admin can create channels")
	}

	channelType := domain.ChannelTypeText
	if input.Type != nil {
		switch *input.Type {
		case domain.ChannelTypeText, domain.ChannelTypeVoice:
			channelType = *input.Type
		default:
			return nil, domain.NewError(domain.ErrValidation, "VALIDATION_ERROR", "channel type must be 0 (text) or 1 (voice)")
		}
	}

	name, err := validateChannelName(input.Name)
	if err != nil {
		return nil, err
	}
	topic, err := validateChannelTopic(input.Topic)
	if err != nil {
		return nil, err
	}

	channelID, err := idgen.NewUUIDv7()
	if err != nil {
		return nil, fmt.Errorf("generate channel id: %w", err)
	}

	ch := &domain.Channel{
		ID:      channelID,
		GuildID: &guildID,
		Name:    name,
		Type:    channelType,
		Topic:   topic,
	}
	if err := s.channels.Create(ctx, ch); err != nil {
		return nil, err
	}
	s.publisher.PublishChannelCreate(ctx, guildID, *ch)
	return ch, nil
}

// UpdateChannel cập nhật tên hoặc topic kênh và phát CHANNEL_UPDATE (chỉ owner/admin).
func (s *ChannelService) UpdateChannel(ctx context.Context, userID, channelID uuid.UUID, input UpdateChannelInput) (*domain.Channel, error) {
	ch, err := s.channels.GetByID(ctx, channelID)
	if err != nil {
		return nil, err
	}
	if ch.GuildID == nil {
		return nil, domain.NewError(domain.ErrNotFound, "CHANNEL_NOT_FOUND", "channel not found")
	}

	_, member, err := loadGuildAndMember(ctx, s.guilds, userID, *ch.GuildID)
	if err != nil {
		return nil, err
	}
	if !member.Role.CanManageChannels() {
		return nil, domain.NewError(domain.ErrForbidden, "FORBIDDEN", "only guild owner or admin can update channels")
	}

	params := domain.UpdateChannelParams{
		TopicSet: input.TopicSet,
	}
	if input.Name != nil {
		name, err := validateChannelName(*input.Name)
		if err != nil {
			return nil, err
		}
		params.Name = &name
	}
	if input.TopicSet {
		topic, err := validateChannelTopic(input.Topic)
		if err != nil {
			return nil, err
		}
		params.Topic = topic
	}

	updated, err := s.channels.Update(ctx, channelID, params)
	if err != nil {
		return nil, err
	}
	if updated.GuildID != nil {
		s.publisher.PublishChannelUpdate(ctx, *updated.GuildID, *updated)
	}
	return updated, nil
}

// DeleteChannel xóa kênh (chỉ owner/admin), dọn trạng thái nếu là kênh voice và phát CHANNEL_DELETE.
func (s *ChannelService) DeleteChannel(ctx context.Context, userID, channelID uuid.UUID) error {
	ch, err := s.channels.GetByID(ctx, channelID)
	if err != nil {
		return err
	}
	if ch.GuildID == nil {
		return domain.NewError(domain.ErrNotFound, "CHANNEL_NOT_FOUND", "channel not found")
	}

	_, member, err := loadGuildAndMember(ctx, s.guilds, userID, *ch.GuildID)
	if err != nil {
		return err
	}
	if !member.Role.CanManageChannels() {
		return domain.NewError(domain.ErrForbidden, "FORBIDDEN", "only guild owner or admin can delete channels")
	}

	if err := s.channels.Delete(ctx, channelID); err != nil {
		return err
	}
	if s.voiceCleaner != nil && ch.Type == domain.ChannelTypeVoice {
		s.voiceCleaner.HandleChannelDelete(ctx, *ch.GuildID, channelID)
	}
	s.publisher.PublishChannelDelete(ctx, *ch.GuildID, *ch)
	return nil
}

func validateChannelName(raw string) (string, error) {
	name := strings.TrimSpace(raw)
	n := utf8.RuneCountInString(name)
	if n < 1 || n > 100 {
		return "", domain.NewError(domain.ErrValidation, "VALIDATION_ERROR", "channel name must be between 1 and 100 characters")
	}
	return name, nil
}

func validateChannelTopic(raw *string) (*string, error) {
	if raw == nil {
		return nil, nil
	}
	trimmed := strings.TrimSpace(*raw)
	if trimmed == "" {
		return nil, nil
	}
	if utf8.RuneCountInString(trimmed) > 255 {
		return nil, domain.NewError(domain.ErrValidation, "VALIDATION_ERROR", "channel topic must not exceed 255 characters")
	}
	return &trimmed, nil
}
