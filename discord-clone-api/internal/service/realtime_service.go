package service

import (
	"context"
	"time"

	"github.com/google/uuid"
	"github.com/truong/discord-clone-api/internal/domain"
	"github.com/truong/discord-clone-api/pkg/logger"
)

const (
	defaultPresenceTTL = 60 * time.Second
	defaultTypingTTL   = 3 * time.Second
)

// RealtimeService coordinates ephemeral online presence (presence:{userID}) and typing indicators (typing:{channelID}:{userID}).
type RealtimeService struct {
	guilds      domain.GuildRepository
	channels    domain.ChannelRepository
	dms         domain.DMRepository
	users       domain.UserRepository
	presence    domain.PresenceStore
	typing      domain.TypingLimiter
	presencePub domain.PresenceEventPublisher
	typingPub   domain.TypingEventPublisher
	presenceTTL time.Duration
	typingTTL   time.Duration
	now         func() time.Time
}

// NewRealtimeService khởi tạo service điều phối trạng thái online và đang nhập trên Redis.
func NewRealtimeService(
	guilds domain.GuildRepository,
	channels domain.ChannelRepository,
	presence domain.PresenceStore,
	typing domain.TypingLimiter,
	presencePub domain.PresenceEventPublisher,
	typingPub domain.TypingEventPublisher,
	presenceTTL time.Duration,
	typingTTL time.Duration,
) *RealtimeService {
	if presenceTTL <= 0 {
		presenceTTL = defaultPresenceTTL
	}
	if typingTTL <= 0 {
		typingTTL = defaultTypingTTL
	}
	if presencePub == nil {
		presencePub = domain.NoopPresenceEventPublisher{}
	}
	if typingPub == nil {
		typingPub = domain.NoopTypingEventPublisher{}
	}
	return &RealtimeService{
		guilds:      guilds,
		channels:    channels,
		presence:    presence,
		typing:      typing,
		presencePub: presencePub,
		typingPub:   typingPub,
		presenceTTL: presenceTTL,
		typingTTL:   typingTTL,
		now:         func() time.Time { return time.Now().UTC() },
	}
}

// WithDM bật hỗ trợ sự kiện đang nhập cho các kênh DM 1-1.
func (s *RealtimeService) WithDM(dms domain.DMRepository, users domain.UserRepository) *RealtimeService {
	s.dms = dms
	s.users = users
	return s
}

// HandleUserOnline đặt presence:{userID}=online (TTL 60s) và phát PRESENCE_UPDATE tới các guild.
func (s *RealtimeService) HandleUserOnline(ctx context.Context, userID uuid.UUID, guildIDs []uuid.UUID) {
	if userID == uuid.Nil {
		return
	}
	if s.presence != nil {
		if err := s.presence.SetOnline(ctx, userID, s.presenceTTL); err != nil {
			logger.FromContext(ctx).Warn("failed to set user online presence", "user_id", userID, "err", err)
		}
	}
	s.presencePub.PublishPresenceUpdate(ctx, guildIDs, userID, true)
}

// HandleHeartbeat gia hạn TTL cho key presence:{userID} mỗi nhịp heartbeat.
func (s *RealtimeService) HandleHeartbeat(ctx context.Context, userID uuid.UUID) {
	if userID == uuid.Nil || s.presence == nil {
		return
	}
	if err := s.presence.SetOnline(ctx, userID, s.presenceTTL); err != nil {
		logger.FromContext(ctx).Warn("failed to refresh presence ttl on heartbeat", "user_id", userID, "err", err)
	}
}

// HandleUserOffline xóa key presence:{userID} và phát PRESENCE_UPDATE=offline khi phiên cuối cùng đóng.
func (s *RealtimeService) HandleUserOffline(ctx context.Context, userID uuid.UUID, guildIDs []uuid.UUID) {
	if userID == uuid.Nil {
		return
	}
	if s.presence != nil {
		if err := s.presence.SetOffline(ctx, userID); err != nil {
			logger.FromContext(ctx).Warn("failed to delete presence key on disconnect", "user_id", userID, "err", err)
		}
	}
	s.presencePub.PublishPresenceUpdate(ctx, guildIDs, userID, false)
}

// HandleTypingStart kiểm tra quyền truy cập kênh (guild hoặc DM), chặn spam bằng SET NX EX 3 rồi phát USER_TYPING.
// Nếu Redis lỗi sẽ bỏ qua sự kiện typing thay vì trả lỗi làm ảnh hưởng trải nghiệm.
func (s *RealtimeService) HandleTypingStart(ctx context.Context, userID, channelID uuid.UUID) error {
	if userID == uuid.Nil || channelID == uuid.Nil {
		return domain.NewError(domain.ErrValidation, "VALIDATION_ERROR", "invalid typing payload")
	}

	ch, err := s.channels.GetByID(ctx, channelID)
	if err != nil {
		return err
	}

	if ch.Type == domain.ChannelTypeDM {
		if s.dms == nil {
			return domain.NewError(domain.ErrForbidden, "FORBIDDEN", "direct messages are not enabled")
		}
		ok, pErr := s.dms.IsParticipant(ctx, channelID, userID)
		if pErr != nil {
			return pErr
		}
		if !ok {
			return domain.NewError(domain.ErrForbidden, "FORBIDDEN", "you are not a participant of this conversation")
		}
		if s.typing != nil {
			allowed, tErr := s.typing.AllowTyping(ctx, channelID, userID, s.typingTTL)
			if tErr != nil {
				logger.FromContext(ctx).Warn("typing limiter error, skipping typing broadcast", "channel_id", channelID, "user_id", userID, "err", tErr)
				return nil
			}
			if !allowed {
				return nil
			}
		}
		recipients, rErr := s.dms.ListParticipantIDs(ctx, channelID)
		if rErr != nil {
			return rErr
		}
		username := "member"
		if s.users != nil {
			if u, uErr := s.users.GetByID(ctx, userID); uErr == nil {
				username = u.Username
				if username == "" {
					username = u.DisplayName
				}
			}
		}
		s.typingPub.PublishDMUserTyping(ctx, recipients, channelID, userID, username, s.now().UnixMilli())
		return nil
	}

	if ch.Type == domain.ChannelTypeVoice {
		return domain.NewError(domain.ErrValidation, "INVALID_CHANNEL_TYPE", "voice channels do not support typing indicators")
	}
	if ch.GuildID == nil {
		return domain.NewError(domain.ErrNotFound, "CHANNEL_NOT_FOUND", "channel not found")
	}

	_, member, err := loadGuildAndMember(ctx, s.guilds, userID, *ch.GuildID)
	if err != nil {
		return err
	}

	if s.typing != nil {
		allowed, err := s.typing.AllowTyping(ctx, channelID, userID, s.typingTTL)
		if err != nil {
			logger.FromContext(ctx).Warn("typing limiter error, skipping typing broadcast", "channel_id", channelID, "user_id", userID, "err", err)
			return nil
		}
		if !allowed {
			return nil
		}
	}

	username := member.User.Username
	if username == "" {
		username = member.User.DisplayName
	}
	s.typingPub.PublishUserTyping(ctx, *ch.GuildID, channelID, userID, username, s.now().UnixMilli())
	return nil
}
