package redisstore

import (
	"context"
	"encoding/json"
	"log/slog"
	"time"

	"github.com/google/uuid"
	"github.com/redis/go-redis/v9"
	"github.com/truong/discord-clone-api/internal/domain"
)

const (
	// GuildPubSubPrefix is prepended to guild UUIDs to form Redis Pub/Sub channels.
	GuildPubSubPrefix = "guild:"
	// UserPubSubPrefix is prepended to user UUIDs to form per-user Redis Pub/Sub channels.
	UserPubSubPrefix = "user:"
)

const publishTimeout = 2 * time.Second

// GuildPubSubChannel returns the Redis Pub/Sub channel name for guildID.
func GuildPubSubChannel(guildID uuid.UUID) string {
	return GuildPubSubPrefix + guildID.String()
}

// UserPubSubChannel returns the Redis Pub/Sub channel name for userID.
func UserPubSubChannel(userID uuid.UUID) string {
	return UserPubSubPrefix + userID.String()
}

// EventPublisher publishes realtime domain events to Redis Pub/Sub guild and user channels (ADR-003).
type EventPublisher struct {
	client *redis.Client
	log    *slog.Logger
}

var (
	_ domain.MessageEventPublisher  = (*EventPublisher)(nil)
	_ domain.ChannelEventPublisher  = (*EventPublisher)(nil)
	_ domain.GuildEventPublisher    = (*EventPublisher)(nil)
	_ domain.UserEventPublisher     = (*EventPublisher)(nil)
	_ domain.PresenceEventPublisher = (*EventPublisher)(nil)
	_ domain.TypingEventPublisher   = (*EventPublisher)(nil)
	_ domain.VoiceEventPublisher    = (*EventPublisher)(nil)
)

// NewEventPublisher khởi tạo bộ phát sự kiện realtime qua Redis Pub/Sub.
func NewEventPublisher(client *redis.Client, log *slog.Logger) *EventPublisher {
	if log == nil {
		log = slog.Default()
	}
	return &EventPublisher{
		client: client,
		log:    log,
	}
}

type eventEnvelope struct {
	T string `json:"t"`
	D any    `json:"d"`
}

type eventPublicUser struct {
	ID          uuid.UUID `json:"id"`
	Username    string    `json:"username"`
	DisplayName string    `json:"displayName"`
	AvatarURL   *string   `json:"avatarUrl"`
}

type eventChannelPayload struct {
	ID        uuid.UUID  `json:"id"`
	GuildID   *uuid.UUID `json:"guildId"`
	Name      string     `json:"name"`
	Type      int16      `json:"type"`
	Topic     *string    `json:"topic"`
	Position  int        `json:"position"`
	CreatedAt time.Time  `json:"createdAt"`
}

type eventReplyRefPayload struct {
	ID             uuid.UUID `json:"id"`
	AuthorID       uuid.UUID `json:"authorId"`
	AuthorUsername string    `json:"authorUsername"`
	DisplayName    string    `json:"displayName"`
	Content        string    `json:"content"`
	Deleted        bool      `json:"deleted"`
}

type eventAttachmentPayload struct {
	ID          uuid.UUID  `json:"id"`
	ChannelID   uuid.UUID  `json:"channelId"`
	MessageID   *uuid.UUID `json:"messageId,omitempty"`
	Filename    string     `json:"filename"`
	ContentType string     `json:"contentType"`
	SizeBytes   int64      `json:"sizeBytes"`
	Width       *int       `json:"width,omitempty"`
	Height      *int       `json:"height,omitempty"`
	URL         string     `json:"url"`
	CreatedAt   time.Time  `json:"createdAt"`
}

type messageCreateEventData struct {
	ID          uuid.UUID                `json:"id"`
	ChannelID   uuid.UUID                `json:"channelId"`
	GuildID     *uuid.UUID               `json:"guildId"`
	Author      eventPublicUser          `json:"author"`
	Content     string                   `json:"content"`
	Nonce       *string                  `json:"nonce"`
	ReplyToID   *uuid.UUID               `json:"replyToId,omitempty"`
	ReplyTo     *eventReplyRefPayload    `json:"replyTo,omitempty"`
	Attachments []eventAttachmentPayload `json:"attachments,omitempty"`
	EditedAt    *time.Time               `json:"editedAt"`
	CreatedAt   time.Time                `json:"createdAt"`
}

type messageUpdateEventData struct {
	ID        uuid.UUID  `json:"id"`
	ChannelID uuid.UUID  `json:"channelId"`
	GuildID   *uuid.UUID `json:"guildId"`
	Content   string     `json:"content"`
	EditedAt  *time.Time `json:"editedAt"`
}

type messageDeleteEventData struct {
	ID        uuid.UUID  `json:"id"`
	ChannelID uuid.UUID  `json:"channelId"`
	GuildID   *uuid.UUID `json:"guildId"`
}

type messageReactionEventData struct {
	ChannelID uuid.UUID  `json:"channelId"`
	GuildID   *uuid.UUID `json:"guildId"`
	MessageID uuid.UUID  `json:"messageId"`
	UserID    uuid.UUID  `json:"userId"`
	Emoji     string     `json:"emoji"`
}

type channelEventData struct {
	GuildID uuid.UUID           `json:"guildId"`
	Channel eventChannelPayload `json:"channel"`
}

type guildMemberAddEventData struct {
	GuildID  uuid.UUID       `json:"guildId"`
	User     eventPublicUser `json:"user"`
	Role     string          `json:"role"`
	Nickname *string         `json:"nickname"`
	JoinedAt time.Time       `json:"joinedAt"`
}

type guildMemberUpdateEventData struct {
	GuildID uuid.UUID `json:"guildId"`
	UserID  uuid.UUID `json:"userId"`
	Role    string    `json:"role"`
}

type guildMemberRemoveEventData struct {
	GuildID uuid.UUID       `json:"guildId"`
	User    eventPublicUser `json:"user"`
}

type guildDeleteEventData struct {
	GuildID uuid.UUID `json:"guildId"`
}

type eventGuildPayload struct {
	ID        uuid.UUID `json:"id"`
	Name      string    `json:"name"`
	IconURL   *string   `json:"iconUrl"`
	OwnerID   uuid.UUID `json:"ownerId"`
	CreatedAt time.Time `json:"createdAt"`
}

type guildUpdateEventData struct {
	Guild eventGuildPayload `json:"guild"`
}

type userUpdateEventData struct {
	User eventPublicUser `json:"user"`
}

type presenceUpdateEventData struct {
	UserID uuid.UUID `json:"userId"`
	Status string    `json:"status"`
}

type userTypingEventData struct {
	ChannelID uuid.UUID  `json:"channelId"`
	GuildID   *uuid.UUID `json:"guildId"`
	UserID    uuid.UUID  `json:"userId"`
	Username  string     `json:"username"`
	Timestamp int64      `json:"timestamp"`
}

func toMessageCreatePayload(guildID *uuid.UUID, msg domain.Message) messageCreateEventData {
	var replyTo *eventReplyRefPayload
	if msg.ReplyTo != nil {
		replyTo = &eventReplyRefPayload{
			ID:             msg.ReplyTo.ID,
			AuthorID:       msg.ReplyTo.AuthorID,
			AuthorUsername: msg.ReplyTo.AuthorUsername,
			DisplayName:    msg.ReplyTo.DisplayName,
			Content:        msg.ReplyTo.Content,
			Deleted:        msg.ReplyTo.Deleted,
		}
	}

	var attachments []eventAttachmentPayload
	if len(msg.Attachments) > 0 {
		attachments = make([]eventAttachmentPayload, 0, len(msg.Attachments))
		for _, a := range msg.Attachments {
			attachments = append(attachments, eventAttachmentPayload{
				ID:          a.ID,
				ChannelID:   a.ChannelID,
				MessageID:   a.MessageID,
				Filename:    a.Filename,
				ContentType: a.ContentType,
				SizeBytes:   a.SizeBytes,
				Width:       a.Width,
				Height:      a.Height,
				URL:         "/api/v1/attachments/" + a.ID.String() + "/content",
				CreatedAt:   a.CreatedAt,
			})
		}
	}

	return messageCreateEventData{
		ID:        msg.ID,
		ChannelID: msg.ChannelID,
		GuildID:   guildID,
		Author: eventPublicUser{
			ID:          msg.Author.ID,
			Username:    msg.Author.Username,
			DisplayName: msg.Author.DisplayName,
			AvatarURL:   msg.Author.AvatarURL,
		},
		Content:     msg.Content,
		Nonce:       msg.Nonce,
		ReplyToID:   msg.ReplyToID,
		ReplyTo:     replyTo,
		Attachments: attachments,
		EditedAt:    msg.EditedAt,
		CreatedAt:   msg.CreatedAt,
	}
}

// PublishMessageCreate phát MESSAGE_CREATE lên kênh guild:{guildID}.
func (p *EventPublisher) PublishMessageCreate(ctx context.Context, guildID uuid.UUID, msg domain.Message) {
	gid := guildID
	p.publish(ctx, guildID, "MESSAGE_CREATE", toMessageCreatePayload(&gid, msg))
}

// PublishDMMessageCreate phát MESSAGE_CREATE lên kênh user:{userID} của từng người tham gia DM.
func (p *EventPublisher) PublishDMMessageCreate(ctx context.Context, recipientUserIDs []uuid.UUID, msg domain.Message) {
	payload := toMessageCreatePayload(nil, msg)
	p.publishToUsers(ctx, recipientUserIDs, "MESSAGE_CREATE", payload)
}

// PublishMessageUpdate phát MESSAGE_UPDATE lên kênh guild:{guildID}.
func (p *EventPublisher) PublishMessageUpdate(ctx context.Context, guildID uuid.UUID, msg domain.Message) {
	gid := guildID
	p.publish(ctx, guildID, "MESSAGE_UPDATE", messageUpdateEventData{
		ID:        msg.ID,
		ChannelID: msg.ChannelID,
		GuildID:   &gid,
		Content:   msg.Content,
		EditedAt:  msg.EditedAt,
	})
}

// PublishDMMessageUpdate phát MESSAGE_UPDATE lên kênh user:{userID} của từng người tham gia DM.
func (p *EventPublisher) PublishDMMessageUpdate(ctx context.Context, recipientUserIDs []uuid.UUID, msg domain.Message) {
	p.publishToUsers(ctx, recipientUserIDs, "MESSAGE_UPDATE", messageUpdateEventData{
		ID:        msg.ID,
		ChannelID: msg.ChannelID,
		GuildID:   nil,
		Content:   msg.Content,
		EditedAt:  msg.EditedAt,
	})
}

// PublishMessageDelete phát MESSAGE_DELETE lên kênh guild:{guildID}.
func (p *EventPublisher) PublishMessageDelete(ctx context.Context, guildID, channelID, messageID uuid.UUID) {
	gid := guildID
	p.publish(ctx, guildID, "MESSAGE_DELETE", messageDeleteEventData{
		ID:        messageID,
		ChannelID: channelID,
		GuildID:   &gid,
	})
}

// PublishDMMessageDelete phát MESSAGE_DELETE lên kênh user:{userID} của từng người tham gia DM.
func (p *EventPublisher) PublishDMMessageDelete(ctx context.Context, recipientUserIDs []uuid.UUID, channelID, messageID uuid.UUID) {
	p.publishToUsers(ctx, recipientUserIDs, "MESSAGE_DELETE", messageDeleteEventData{
		ID:        messageID,
		ChannelID: channelID,
		GuildID:   nil,
	})
}

// PublishMessageReactionAdd phát MESSAGE_REACTION_ADD lên kênh guild:{guildID}.
func (p *EventPublisher) PublishMessageReactionAdd(ctx context.Context, guildID, channelID, messageID, userID uuid.UUID, emoji string) {
	gid := guildID
	p.publish(ctx, guildID, "MESSAGE_REACTION_ADD", messageReactionEventData{
		ChannelID: channelID,
		GuildID:   &gid,
		MessageID: messageID,
		UserID:    userID,
		Emoji:     emoji,
	})
}

// PublishDMMessageReactionAdd phát MESSAGE_REACTION_ADD lên kênh user:{userID} của từng người tham gia DM.
func (p *EventPublisher) PublishDMMessageReactionAdd(ctx context.Context, recipientUserIDs []uuid.UUID, channelID, messageID, actorUserID uuid.UUID, emoji string) {
	p.publishToUsers(ctx, recipientUserIDs, "MESSAGE_REACTION_ADD", messageReactionEventData{
		ChannelID: channelID,
		GuildID:   nil,
		MessageID: messageID,
		UserID:    actorUserID,
		Emoji:     emoji,
	})
}

// PublishMessageReactionRemove phát MESSAGE_REACTION_REMOVE lên kênh guild:{guildID}.
func (p *EventPublisher) PublishMessageReactionRemove(ctx context.Context, guildID, channelID, messageID, userID uuid.UUID, emoji string) {
	gid := guildID
	p.publish(ctx, guildID, "MESSAGE_REACTION_REMOVE", messageReactionEventData{
		ChannelID: channelID,
		GuildID:   &gid,
		MessageID: messageID,
		UserID:    userID,
		Emoji:     emoji,
	})
}

// PublishDMMessageReactionRemove phát MESSAGE_REACTION_REMOVE lên kênh user:{userID} của từng người tham gia DM.
func (p *EventPublisher) PublishDMMessageReactionRemove(ctx context.Context, recipientUserIDs []uuid.UUID, channelID, messageID, actorUserID uuid.UUID, emoji string) {
	p.publishToUsers(ctx, recipientUserIDs, "MESSAGE_REACTION_REMOVE", messageReactionEventData{
		ChannelID: channelID,
		GuildID:   nil,
		MessageID: messageID,
		UserID:    actorUserID,
		Emoji:     emoji,
	})
}

// PublishChannelCreate phát CHANNEL_CREATE lên kênh guild:{guildID}.
func (p *EventPublisher) PublishChannelCreate(ctx context.Context, guildID uuid.UUID, ch domain.Channel) {
	p.publish(ctx, guildID, "CHANNEL_CREATE", toChannelEventData(guildID, ch))
}

// PublishChannelUpdate phát CHANNEL_UPDATE lên kênh guild:{guildID}.
func (p *EventPublisher) PublishChannelUpdate(ctx context.Context, guildID uuid.UUID, ch domain.Channel) {
	p.publish(ctx, guildID, "CHANNEL_UPDATE", toChannelEventData(guildID, ch))
}

// PublishChannelDelete phát CHANNEL_DELETE lên kênh guild:{guildID}.
func (p *EventPublisher) PublishChannelDelete(ctx context.Context, guildID uuid.UUID, ch domain.Channel) {
	p.publish(ctx, guildID, "CHANNEL_DELETE", toChannelEventData(guildID, ch))
}

// PublishGuildMemberAdd phát GUILD_MEMBER_ADD lên cả guild:{guildID} và user:{member.UserID} để tự đăng ký socket mới vào server.
func (p *EventPublisher) PublishGuildMemberAdd(ctx context.Context, guildID uuid.UUID, member domain.GuildMember) {
	user := member.User
	if user.ID == uuid.Nil {
		user.ID = member.UserID
	}
	payload := guildMemberAddEventData{
		GuildID: guildID,
		User: eventPublicUser{
			ID:          user.ID,
			Username:    user.Username,
			DisplayName: user.DisplayName,
			AvatarURL:   user.AvatarURL,
		},
		Role:     string(member.Role),
		Nickname: member.Nickname,
		JoinedAt: member.JoinedAt,
	}
	p.publish(ctx, guildID, "GUILD_MEMBER_ADD", payload)
	if user.ID != uuid.Nil {
		p.publishChannel(ctx, UserPubSubChannel(user.ID), "GUILD_MEMBER_ADD", payload)
	}
}

// PublishGuildMemberUpdate phát GUILD_MEMBER_UPDATE lên kênh guild:{guildID}.
func (p *EventPublisher) PublishGuildMemberUpdate(ctx context.Context, guildID, userID uuid.UUID, role domain.Role) {
	p.publish(ctx, guildID, "GUILD_MEMBER_UPDATE", guildMemberUpdateEventData{
		GuildID: guildID,
		UserID:  userID,
		Role:    string(role),
	})
}

// PublishGuildMemberRemove phát GUILD_MEMBER_REMOVE lên kênh guild:{guildID}.
func (p *EventPublisher) PublishGuildMemberRemove(ctx context.Context, guildID uuid.UUID, user domain.User) {
	p.publish(ctx, guildID, "GUILD_MEMBER_REMOVE", guildMemberRemoveEventData{
		GuildID: guildID,
		User: eventPublicUser{
			ID:          user.ID,
			Username:    user.Username,
			DisplayName: user.DisplayName,
			AvatarURL:   user.AvatarURL,
		},
	})
}

// PublishGuildUpdate phát GUILD_UPDATE lên kênh guild:{guild.ID}.
func (p *EventPublisher) PublishGuildUpdate(ctx context.Context, guild domain.Guild) {
	p.publish(ctx, guild.ID, "GUILD_UPDATE", guildUpdateEventData{
		Guild: eventGuildPayload{
			ID:        guild.ID,
			Name:      guild.Name,
			IconURL:   guild.IconURL,
			OwnerID:   guild.OwnerID,
			CreatedAt: guild.CreatedAt,
		},
	})
}

// PublishGuildDelete phát GUILD_DELETE lên kênh guild:{guildID}.
func (p *EventPublisher) PublishGuildDelete(ctx context.Context, guildID uuid.UUID) {
	p.publish(ctx, guildID, "GUILD_DELETE", guildDeleteEventData{
		GuildID: guildID,
	})
}

// PublishUserUpdate phát USER_UPDATE (không trùng lặp) tới các guild chung và kênh user liên quan (luôn gồm chính user.ID).
func (p *EventPublisher) PublishUserUpdate(ctx context.Context, guildIDs []uuid.UUID, userIDs []uuid.UUID, user domain.User) {
	if user.ID == uuid.Nil {
		return
	}
	payload := userUpdateEventData{
		User: eventPublicUser{
			ID:          user.ID,
			Username:    user.Username,
			DisplayName: user.DisplayName,
			AvatarURL:   user.AvatarURL,
		},
	}

	seenGuilds := make(map[uuid.UUID]struct{}, len(guildIDs))
	for _, gid := range guildIDs {
		if gid == uuid.Nil {
			continue
		}
		if _, dup := seenGuilds[gid]; dup {
			continue
		}
		seenGuilds[gid] = struct{}{}
		p.publish(ctx, gid, "USER_UPDATE", payload)
	}

	targets := make([]uuid.UUID, 0, len(userIDs)+1)
	targets = append(targets, user.ID)
	targets = append(targets, userIDs...)
	p.publishToUsers(ctx, targets, "USER_UPDATE", payload)
}

// PublishPresenceUpdate phát PRESENCE_UPDATE online/offline tới từng guildID duy nhất trong danh sách.
func (p *EventPublisher) PublishPresenceUpdate(ctx context.Context, guildIDs []uuid.UUID, userID uuid.UUID, online bool) {
	if len(guildIDs) == 0 || userID == uuid.Nil {
		return
	}
	status := "offline"
	if online {
		status = "online"
	}
	payload := presenceUpdateEventData{
		UserID: userID,
		Status: status,
	}
	seen := make(map[uuid.UUID]struct{}, len(guildIDs))
	for _, gid := range guildIDs {
		if gid == uuid.Nil {
			continue
		}
		if _, dup := seen[gid]; dup {
			continue
		}
		seen[gid] = struct{}{}
		p.publish(ctx, gid, "PRESENCE_UPDATE", payload)
	}
}

// PublishUserTyping phát USER_TYPING lên kênh guild:{guildID}.
func (p *EventPublisher) PublishUserTyping(
	ctx context.Context,
	guildID, channelID, userID uuid.UUID,
	username string,
	timestamp int64,
) {
	gid := guildID
	p.publish(ctx, guildID, "USER_TYPING", userTypingEventData{
		ChannelID: channelID,
		GuildID:   &gid,
		UserID:    userID,
		Username:  username,
		Timestamp: timestamp,
	})
}

// PublishDMUserTyping phát USER_TYPING lên kênh user:{userID} của từng người tham gia DM.
func (p *EventPublisher) PublishDMUserTyping(
	ctx context.Context,
	recipientUserIDs []uuid.UUID,
	channelID, userID uuid.UUID,
	username string,
	timestamp int64,
) {
	p.publishToUsers(ctx, recipientUserIDs, "USER_TYPING", userTypingEventData{
		ChannelID: channelID,
		GuildID:   nil,
		UserID:    userID,
		Username:  username,
		Timestamp: timestamp,
	})
}

type voiceStateEventData struct {
	GuildID     uuid.UUID `json:"guildId"`
	ChannelID   uuid.UUID `json:"channelId"`
	UserID      uuid.UUID `json:"userId"`
	SessionID   uuid.UUID `json:"sessionId"`
	Username    string    `json:"username"`
	DisplayName string    `json:"displayName"`
	AvatarURL   *string   `json:"avatarUrl"`
	SelfMute    bool      `json:"selfMute"`
	SelfDeaf    bool      `json:"selfDeaf"`
	JoinedAt    time.Time `json:"joinedAt"`
}

type voiceStateUpdateEventData struct {
	GuildID   uuid.UUID            `json:"guildId"`
	UserID    uuid.UUID            `json:"userId"`
	ChannelID *uuid.UUID           `json:"channelId"`
	State     *voiceStateEventData `json:"state"`
}

type voiceSpeakingEventData struct {
	GuildID   uuid.UUID `json:"guildId"`
	ChannelID uuid.UUID `json:"channelId"`
	UserID    uuid.UUID `json:"userId"`
	Speaking  bool      `json:"speaking"`
}

// PublishVoiceStateUpdate phát VOICE_STATE_UPDATE lên kênh guild:{guildID}.
func (p *EventPublisher) PublishVoiceStateUpdate(
	ctx context.Context,
	guildID, userID uuid.UUID,
	channelID *uuid.UUID,
	state *domain.VoiceState,
) {
	var stPayload *voiceStateEventData
	if state != nil {
		stPayload = &voiceStateEventData{
			GuildID:     state.GuildID,
			ChannelID:   state.ChannelID,
			UserID:      state.UserID,
			SessionID:   state.SessionID,
			Username:    state.Username,
			DisplayName: state.DisplayName,
			AvatarURL:   state.AvatarURL,
			SelfMute:    state.SelfMute,
			SelfDeaf:    state.SelfDeaf,
			JoinedAt:    state.JoinedAt,
		}
	}
	p.publish(ctx, guildID, "VOICE_STATE_UPDATE", voiceStateUpdateEventData{
		GuildID:   guildID,
		UserID:    userID,
		ChannelID: channelID,
		State:     stPayload,
	})
}

// PublishVoiceSpeaking phát VOICE_SPEAKING lên kênh guild:{guildID}.
func (p *EventPublisher) PublishVoiceSpeaking(ctx context.Context, guildID, channelID, userID uuid.UUID, speaking bool) {
	p.publish(ctx, guildID, "VOICE_SPEAKING", voiceSpeakingEventData{
		GuildID:   guildID,
		ChannelID: channelID,
		UserID:    userID,
		Speaking:  speaking,
	})
}

// PublishVoiceSignal chuyển tiếp tín hiệu WebRTC (offer/answer/candidate) thẳng vào kênh user:{ToUserID}.
func (p *EventPublisher) PublishVoiceSignal(ctx context.Context, signal domain.VoiceSignal) {
	p.publishToUsers(ctx, []uuid.UUID{signal.ToUserID}, "VOICE_SIGNAL", signal)
}

func toChannelEventData(guildID uuid.UUID, ch domain.Channel) channelEventData {
	return channelEventData{
		GuildID: guildID,
		Channel: eventChannelPayload{
			ID:        ch.ID,
			GuildID:   ch.GuildID,
			Name:      ch.Name,
			Type:      ch.Type,
			Topic:     ch.Topic,
			Position:  ch.Position,
			CreatedAt: ch.CreatedAt,
		},
	}
}

func (p *EventPublisher) publish(ctx context.Context, guildID uuid.UUID, eventType string, payload any) {
	if guildID == uuid.Nil {
		return
	}
	p.publishChannel(ctx, GuildPubSubChannel(guildID), eventType, payload)
}

func (p *EventPublisher) publishToUsers(ctx context.Context, userIDs []uuid.UUID, eventType string, payload any) {
	if len(userIDs) == 0 {
		return
	}
	seen := make(map[uuid.UUID]struct{}, len(userIDs))
	for _, uid := range userIDs {
		if uid == uuid.Nil {
			continue
		}
		if _, dup := seen[uid]; dup {
			continue
		}
		seen[uid] = struct{}{}
		p.publishChannel(ctx, UserPubSubChannel(uid), eventType, payload)
	}
}

// publishChannel dùng context.WithoutCancel kèm timeout 2s để phát sự kiện ngay cả khi HTTP response đã đóng.
// Theo ADR-003, lỗi Pub/Sub chỉ ghi Warn vì PostgreSQL mới là nguồn chân lý duy nhất.
func (p *EventPublisher) publishChannel(ctx context.Context, channel string, eventType string, payload any) {
	if p == nil || p.client == nil || channel == "" {
		return
	}

	raw, err := json.Marshal(eventEnvelope{
		T: eventType,
		D: payload,
	})
	if err != nil {
		p.log.Warn("failed to marshal realtime event", "event", eventType, "channel", channel, "err", err)
		return
	}

	baseCtx := ctx
	if baseCtx == nil {
		baseCtx = context.Background()
	}
	pubCtx, cancel := context.WithTimeout(context.WithoutCancel(baseCtx), publishTimeout)
	defer cancel()

	if err := p.client.Publish(pubCtx, channel, raw).Err(); err != nil {
		// ADR-003: at-most-once Pub/Sub failure does not abort already-committed DB mutations.
		p.log.Warn("failed to publish realtime event", "event", eventType, "channel", channel, "err", err)
	}
}
