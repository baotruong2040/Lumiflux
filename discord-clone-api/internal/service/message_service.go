package service

import (
	"context"
	"fmt"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"
	"github.com/truong/discord-clone-api/internal/domain"
	"github.com/truong/discord-clone-api/pkg/idgen"
	"github.com/truong/discord-clone-api/pkg/logger"
)

// SendMessageInput carries validated inputs for creating a new message.
type SendMessageInput struct {
	Content       string
	Nonce         *string
	ReplyToID     *uuid.UUID
	AttachmentIDs []uuid.UUID
}

// ListMessagesInput specifies cursor pagination parameters for listing channel messages.
type ListMessagesInput struct {
	Before *uuid.UUID
	Limit  int
}

// UpdateMessageInput carries the updated message text.
type UpdateMessageInput struct {
	Content string
}

// MessageService implements channel message history, creation with rate limiting, editing, and soft deletion.
type MessageService struct {
	guilds      domain.GuildRepository
	channels    domain.ChannelRepository
	dms         domain.DMRepository
	attachments domain.AttachmentRepository
	messages    domain.MessageRepository
	rateLimiter domain.RateLimiter
	publisher   domain.MessageEventPublisher
	rateLimit   int
	rateWindow  time.Duration
}

// NewMessageService khởi tạo service lịch sử, gửi/sửa/xóa, reaction và tìm kiếm tin nhắn.
func NewMessageService(
	guilds domain.GuildRepository,
	channels domain.ChannelRepository,
	messages domain.MessageRepository,
	rateLimiter domain.RateLimiter,
	publisher domain.MessageEventPublisher,
	rateLimit int,
	rateWindow time.Duration,
) *MessageService {
	if publisher == nil {
		publisher = domain.NoopMessageEventPublisher{}
	}
	return &MessageService{
		guilds:      guilds,
		channels:    channels,
		messages:    messages,
		rateLimiter: rateLimiter,
		publisher:   publisher,
		rateLimit:   rateLimit,
		rateWindow:  rateWindow,
	}
}

// WithDMRepository bật kiểm tra quyền thành viên và lấy người nhận cho hội thoại DM 1-1.
func (s *MessageService) WithDMRepository(dms domain.DMRepository) *MessageService {
	s.dms = dms
	return s
}

// WithAttachmentRepository bật xác thực ảnh đính kèm và tải theo lô khi lấy lịch sử/tìm kiếm.
func (s *MessageService) WithAttachmentRepository(attachments domain.AttachmentRepository) *MessageService {
	s.attachments = attachments
	return s
}

// authorizeChannel kiểm tra quyền gửi/đọc cho kênh guild hoặc DM; chặn nhắn text vào kênh voice.
func (s *MessageService) authorizeChannel(
	ctx context.Context,
	userID uuid.UUID,
	ch *domain.Channel,
	loadParticipants bool,
) (*uuid.UUID, *domain.GuildMember, []uuid.UUID, error) {
	if ch.Type == domain.ChannelTypeDM {
		if s.dms == nil {
			return nil, nil, nil, domain.NewError(domain.ErrForbidden, "FORBIDDEN", "direct messages are not enabled")
		}
		ok, err := s.dms.IsParticipant(ctx, ch.ID, userID)
		if err != nil {
			return nil, nil, nil, err
		}
		if !ok {
			return nil, nil, nil, domain.NewError(domain.ErrForbidden, "FORBIDDEN", "you are not a participant of this conversation")
		}
		if !loadParticipants {
			return nil, nil, nil, nil
		}
		participants, err := s.dms.ListParticipantIDs(ctx, ch.ID)
		if err != nil {
			return nil, nil, nil, err
		}
		return nil, nil, participants, nil
	}

	if ch.Type == domain.ChannelTypeVoice {
		return nil, nil, nil, domain.NewError(domain.ErrValidation, "INVALID_CHANNEL_TYPE", "voice channels do not support text messages")
	}
	if ch.GuildID == nil {
		return nil, nil, nil, domain.NewError(domain.ErrNotFound, "CHANNEL_NOT_FOUND", "channel not found")
	}
	_, member, err := loadGuildAndMember(ctx, s.guilds, userID, *ch.GuildID)
	if err != nil {
		return nil, nil, nil, err
	}
	gid := *ch.GuildID
	return &gid, member, nil, nil
}

// ListMessages trả trang tin nhắn chưa xóa theo cursor UUIDv7, kèm reaction và attachment tải theo lô.
func (s *MessageService) ListMessages(
	ctx context.Context,
	userID, channelID uuid.UUID,
	input ListMessagesInput,
) ([]domain.Message, error) {
	ch, err := s.channels.GetByID(ctx, channelID)
	if err != nil {
		return nil, err
	}
	if _, _, _, err := s.authorizeChannel(ctx, userID, ch, false); err != nil {
		return nil, err
	}

	limit := input.Limit
	if limit == 0 {
		limit = 50
	}
	if limit < 1 || limit > 100 {
		return nil, domain.NewError(domain.ErrValidation, "VALIDATION_ERROR", "limit must be between 1 and 100")
	}

	msgs, err := s.messages.ListByChannel(ctx, channelID, input.Before, limit)
	if err != nil {
		return nil, err
	}
	if len(msgs) > 0 {
		ids := make([]uuid.UUID, 0, len(msgs))
		for _, m := range msgs {
			ids = append(ids, m.ID)
		}
		reactionsMap, reactErr := s.messages.ListReactionsByMessages(ctx, ids, userID)
		if reactErr != nil {
			return nil, reactErr
		}
		var attachmentsMap map[uuid.UUID][]domain.Attachment
		if s.attachments != nil {
			var attErr error
			attachmentsMap, attErr = s.attachments.ListByMessages(ctx, ids)
			if attErr != nil {
				return nil, attErr
			}
		}
		for i := range msgs {
			if list := reactionsMap[msgs[i].ID]; len(list) > 0 {
				msgs[i].Reactions = list
			}
			if list := attachmentsMap[msgs[i].ID]; len(list) > 0 {
				msgs[i].Attachments = list
			}
		}
	}
	return msgs, nil
}

// SearchGuildMessages tìm toàn văn tin nhắn trong guild (có thể lọc theo kênh), kèm reaction và attachment.
func (s *MessageService) SearchGuildMessages(
	ctx context.Context,
	userID, guildID uuid.UUID,
	channelID *uuid.UUID,
	rawQuery string,
	limit int,
) ([]domain.MessageSearchResult, error) {
	if _, _, err := loadGuildAndMember(ctx, s.guilds, userID, guildID); err != nil {
		return nil, err
	}

	query := strings.TrimSpace(rawQuery)
	qLen := utf8.RuneCountInString(query)
	if qLen < 1 || qLen > 200 {
		return nil, domain.NewError(domain.ErrValidation, "VALIDATION_ERROR", "search query must be between 1 and 200 characters")
	}

	if limit == 0 {
		limit = 25
	}
	if limit < 1 || limit > 50 {
		return nil, domain.NewError(domain.ErrValidation, "VALIDATION_ERROR", "limit must be between 1 and 50")
	}

	var filteredChannelID *uuid.UUID
	if channelID != nil {
		ch, err := s.channels.GetByID(ctx, *channelID)
		if err != nil {
			return nil, err
		}
		if ch.GuildID == nil || *ch.GuildID != guildID {
			return nil, domain.NewError(domain.ErrNotFound, "CHANNEL_NOT_FOUND", "channel not found in this guild")
		}
		idCopy := *channelID
		filteredChannelID = &idCopy
	}

	results, err := s.messages.SearchByGuild(ctx, domain.SearchMessagesParams{
		GuildID:   guildID,
		ChannelID: filteredChannelID,
		Query:     query,
		Limit:     limit,
	})
	if err != nil {
		return nil, err
	}

	if len(results) > 0 {
		ids := make([]uuid.UUID, 0, len(results))
		for _, r := range results {
			ids = append(ids, r.Message.ID)
		}
		reactionsMap, reactErr := s.messages.ListReactionsByMessages(ctx, ids, userID)
		if reactErr != nil {
			return nil, reactErr
		}
		var attachmentsMap map[uuid.UUID][]domain.Attachment
		if s.attachments != nil {
			var attErr error
			attachmentsMap, attErr = s.attachments.ListByMessages(ctx, ids)
			if attErr != nil {
				return nil, attErr
			}
		}
		for i := range results {
			if list := reactionsMap[results[i].Message.ID]; len(list) > 0 {
				results[i].Message.Reactions = list
			}
			if list := attachmentsMap[results[i].Message.ID]; len(list) > 0 {
				results[i].Message.Attachments = list
			}
		}
	}

	return results, nil
}

// SendMessage kiểm tra quyền, đính kèm, tin trả lời, rate limit Redis (fail-open nếu Redis lỗi), ghi DB rồi phát realtime.
// Kênh DM phát tới user:{participantID}, kênh guild phát tới guild:{guildID}.
func (s *MessageService) SendMessage(
	ctx context.Context,
	userID, channelID uuid.UUID,
	input SendMessageInput,
) (*domain.Message, error) {
	ch, err := s.channels.GetByID(ctx, channelID)
	if err != nil {
		return nil, err
	}
	guildID, _, dmParticipants, err := s.authorizeChannel(ctx, userID, ch, true)
	if err != nil {
		return nil, err
	}

	attIDs, err := deduplicateAttachmentIDs(input.AttachmentIDs)
	if err != nil {
		return nil, err
	}

	content, err := validateSendMessageContent(input.Content, len(attIDs) > 0)
	if err != nil {
		return nil, err
	}
	nonce, err := validateNonce(input.Nonce)
	if err != nil {
		return nil, err
	}

	var linkedAttachments []domain.Attachment
	if len(attIDs) > 0 {
		if s.attachments == nil {
			return nil, domain.NewError(domain.ErrValidation, "VALIDATION_ERROR", "attachments are not enabled")
		}
		found, attErr := s.attachments.GetByIDs(ctx, attIDs)
		if attErr != nil {
			return nil, attErr
		}
		if len(found) != len(attIDs) {
			return nil, domain.NewError(domain.ErrNotFound, "ATTACHMENT_NOT_FOUND", "one or more attachments were not found")
		}
		byID := make(map[uuid.UUID]domain.Attachment, len(found))
		for _, a := range found {
			if a.ChannelID != channelID {
				return nil, domain.NewError(domain.ErrValidation, "INVALID_ATTACHMENT", "attachment must belong to the same channel")
			}
			if a.UploaderID != userID {
				return nil, domain.NewError(domain.ErrForbidden, "FORBIDDEN", "cannot attach a file uploaded by another user")
			}
			if a.MessageID != nil {
				return nil, domain.NewError(domain.ErrValidation, "INVALID_ATTACHMENT", "attachment is already attached to another message")
			}
			byID[a.ID] = a
		}
		linkedAttachments = make([]domain.Attachment, 0, len(attIDs))
		for _, id := range attIDs {
			linkedAttachments = append(linkedAttachments, byID[id])
		}
	}

	var replyToID *uuid.UUID
	if input.ReplyToID != nil {
		if *input.ReplyToID == uuid.Nil {
			return nil, domain.NewError(domain.ErrValidation, "VALIDATION_ERROR", "replyToId must be a valid UUID")
		}
		parent, parentErr := s.messages.GetByID(ctx, *input.ReplyToID)
		if parentErr != nil {
			return nil, domain.NewError(domain.ErrNotFound, "REPLY_TARGET_NOT_FOUND", "reply target message not found")
		}
		if parent.ChannelID != channelID {
			return nil, domain.NewError(domain.ErrValidation, "INVALID_REPLY_TARGET", "reply target must belong to the same channel")
		}
		idCopy := *input.ReplyToID
		replyToID = &idCopy
	}

	if s.rateLimiter != nil && s.rateLimit > 0 {
		key := "rl:" + userID.String() + ":msg"
		allowed, retryAfter, rlErr := s.rateLimiter.Allow(ctx, key, s.rateLimit, s.rateWindow)
		if rlErr != nil {
			logger.FromContext(ctx).Warn("message rate limiter error, allowing request", "key", key, "err", rlErr)
		} else if !allowed {
			return nil, domain.NewRateLimitError(retryAfter, "message rate limit exceeded, please try again later")
		}
	}

	msgID, err := idgen.NewUUIDv7()
	if err != nil {
		return nil, fmt.Errorf("generate message id: %w", err)
	}

	created, err := s.messages.Create(ctx, &domain.Message{
		ID:        msgID,
		ChannelID: channelID,
		AuthorID:  userID,
		Content:   content,
		Nonce:     nonce,
		ReplyToID: replyToID,
	})
	if err != nil {
		return nil, err
	}

	if len(attIDs) > 0 {
		if linkErr := s.attachments.LinkToMessage(ctx, created.ID, attIDs); linkErr != nil {
			return nil, linkErr
		}
		msgIDCopy := created.ID
		for i := range linkedAttachments {
			linkedAttachments[i].MessageID = &msgIDCopy
		}
		created.Attachments = linkedAttachments
	}

	if ch.Type == domain.ChannelTypeDM {
		s.publisher.PublishDMMessageCreate(ctx, dmParticipants, *created)
	} else if guildID != nil {
		s.publisher.PublishMessageCreate(ctx, *guildID, *created)
	}
	return created, nil
}

// UpdateMessage sửa nội dung tin nhắn (chỉ tác giả được phép) và phát MESSAGE_UPDATE.
func (s *MessageService) UpdateMessage(
	ctx context.Context,
	userID, channelID, messageID uuid.UUID,
	input UpdateMessageInput,
) (*domain.Message, error) {
	ch, err := s.channels.GetByID(ctx, channelID)
	if err != nil {
		return nil, err
	}
	guildID, _, dmParticipants, err := s.authorizeChannel(ctx, userID, ch, true)
	if err != nil {
		return nil, err
	}

	existing, err := s.messages.GetByID(ctx, messageID)
	if err != nil {
		return nil, err
	}
	if existing.ChannelID != channelID {
		return nil, domain.NewError(domain.ErrNotFound, "MESSAGE_NOT_FOUND", "message not found")
	}
	if existing.AuthorID != userID {
		return nil, domain.NewError(domain.ErrForbidden, "FORBIDDEN", "only the message author can edit this message")
	}

	content, err := validateMessageContent(input.Content)
	if err != nil {
		return nil, err
	}

	updated, err := s.messages.UpdateContent(ctx, messageID, content)
	if err != nil {
		return nil, err
	}

	if ch.Type == domain.ChannelTypeDM {
		s.publisher.PublishDMMessageUpdate(ctx, dmParticipants, *updated)
	} else if guildID != nil {
		s.publisher.PublishMessageUpdate(ctx, *guildID, *updated)
	}
	return updated, nil
}

// DeleteMessage xóa mềm tin nhắn (chỉ tác giả, owner hoặc admin guild) và phát MESSAGE_DELETE.
func (s *MessageService) DeleteMessage(
	ctx context.Context,
	userID, channelID, messageID uuid.UUID,
) error {
	ch, err := s.channels.GetByID(ctx, channelID)
	if err != nil {
		return err
	}
	guildID, member, dmParticipants, err := s.authorizeChannel(ctx, userID, ch, true)
	if err != nil {
		return err
	}

	existing, err := s.messages.GetByID(ctx, messageID)
	if err != nil {
		return err
	}
	if existing.ChannelID != channelID {
		return domain.NewError(domain.ErrNotFound, "MESSAGE_NOT_FOUND", "message not found")
	}
	if existing.AuthorID != userID && (member == nil || !member.Role.CanManageChannels()) {
		return domain.NewError(domain.ErrForbidden, "FORBIDDEN", "you do not have permission to delete this message")
	}

	if err := s.messages.SoftDelete(ctx, messageID); err != nil {
		return err
	}

	if ch.Type == domain.ChannelTypeDM {
		s.publisher.PublishDMMessageDelete(ctx, dmParticipants, channelID, messageID)
	} else if guildID != nil {
		s.publisher.PublishMessageDelete(ctx, *guildID, channelID, messageID)
	}
	return nil
}

// AddReaction thêm reaction idempotent; chỉ phát MESSAGE_REACTION_ADD khi thực sự tạo dòng mới.
func (s *MessageService) AddReaction(
	ctx context.Context,
	userID, channelID, messageID uuid.UUID,
	rawEmoji string,
) error {
	emoji, err := validateReactionEmoji(rawEmoji)
	if err != nil {
		return err
	}
	ch, err := s.channels.GetByID(ctx, channelID)
	if err != nil {
		return err
	}
	guildID, _, dmParticipants, err := s.authorizeChannel(ctx, userID, ch, true)
	if err != nil {
		return err
	}

	existing, err := s.messages.GetByID(ctx, messageID)
	if err != nil {
		return err
	}
	if existing.ChannelID != channelID {
		return domain.NewError(domain.ErrNotFound, "MESSAGE_NOT_FOUND", "message not found")
	}

	added, err := s.messages.AddReaction(ctx, messageID, userID, emoji)
	if err != nil {
		return err
	}
	if added {
		if ch.Type == domain.ChannelTypeDM {
			s.publisher.PublishDMMessageReactionAdd(ctx, dmParticipants, channelID, messageID, userID, emoji)
		} else if guildID != nil {
			s.publisher.PublishMessageReactionAdd(ctx, *guildID, channelID, messageID, userID, emoji)
		}
	}
	return nil
}

// RemoveReaction gỡ reaction idempotent; chỉ phát MESSAGE_REACTION_REMOVE khi thực sự xóa dòng.
func (s *MessageService) RemoveReaction(
	ctx context.Context,
	userID, channelID, messageID uuid.UUID,
	rawEmoji string,
) error {
	emoji, err := validateReactionEmoji(rawEmoji)
	if err != nil {
		return err
	}
	ch, err := s.channels.GetByID(ctx, channelID)
	if err != nil {
		return err
	}
	guildID, _, dmParticipants, err := s.authorizeChannel(ctx, userID, ch, true)
	if err != nil {
		return err
	}

	existing, err := s.messages.GetByID(ctx, messageID)
	if err != nil {
		return err
	}
	if existing.ChannelID != channelID {
		return domain.NewError(domain.ErrNotFound, "MESSAGE_NOT_FOUND", "message not found")
	}

	removed, err := s.messages.RemoveReaction(ctx, messageID, userID, emoji)
	if err != nil {
		return err
	}
	if removed {
		if ch.Type == domain.ChannelTypeDM {
			s.publisher.PublishDMMessageReactionRemove(ctx, dmParticipants, channelID, messageID, userID, emoji)
		} else if guildID != nil {
			s.publisher.PublishMessageReactionRemove(ctx, *guildID, channelID, messageID, userID, emoji)
		}
	}
	return nil
}

func validateReactionEmoji(raw string) (string, error) {
	emoji := strings.TrimSpace(raw)
	runes := utf8.RuneCountInString(emoji)
	if runes < 1 || runes > 32 || len(emoji) > 64 || strings.ContainsAny(emoji, "\r\n\t ") {
		return "", domain.NewError(domain.ErrValidation, "VALIDATION_ERROR", "emoji must be between 1 and 32 non-whitespace characters")
	}
	return emoji, nil
}

// validateSendMessageContent giới hạn 1 đến 2000 ký tự Unicode; cho phép nội dung rỗng nếu có ảnh đính kèm.
func validateSendMessageContent(raw string, hasAttachments bool) (string, error) {
	content := strings.TrimSpace(raw)
	n := utf8.RuneCountInString(content)
	if hasAttachments && n == 0 {
		return "", nil
	}
	if n < 1 || n > 2000 {
		return "", domain.NewError(domain.ErrValidation, "VALIDATION_ERROR", "message content must be between 1 and 2000 characters")
	}
	return content, nil
}

func validateMessageContent(raw string) (string, error) {
	return validateSendMessageContent(raw, false)
}

// deduplicateAttachmentIDs khử trùng UUID đính kèm và giới hạn tối đa 4 ảnh mỗi tin nhắn.
func deduplicateAttachmentIDs(ids []uuid.UUID) ([]uuid.UUID, error) {
	if len(ids) == 0 {
		return nil, nil
	}
	seen := make(map[uuid.UUID]struct{}, len(ids))
	out := make([]uuid.UUID, 0, len(ids))
	for _, id := range ids {
		if id == uuid.Nil {
			return nil, domain.NewError(domain.ErrValidation, "VALIDATION_ERROR", "attachmentIds must contain valid UUIDs")
		}
		if _, dup := seen[id]; dup {
			continue
		}
		seen[id] = struct{}{}
		out = append(out, id)
	}
	if len(out) > 4 {
		return nil, domain.NewError(domain.ErrValidation, "VALIDATION_ERROR", "a message can contain at most 4 attachments")
	}
	return out, nil
}

func validateNonce(raw *string) (*string, error) {
	if raw == nil {
		return nil, nil
	}
	trimmed := strings.TrimSpace(*raw)
	if trimmed == "" {
		return nil, nil
	}
	if utf8.RuneCountInString(trimmed) > 64 {
		return nil, domain.NewError(domain.ErrValidation, "VALIDATION_ERROR", "nonce must not exceed 64 characters")
	}
	return &trimmed, nil
}
