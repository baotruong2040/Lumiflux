package gateway

import (
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"strings"
	"sync"

	"github.com/google/uuid"
	"github.com/redis/go-redis/v9"
)

const (
	guildChannelPrefix = "guild:"
	userChannelPrefix  = "user:"
)

type subCmd struct {
	channels  []string
	subscribe bool
	done      chan error
}

// Subscriber consumes dynamic Redis Pub/Sub guild and user channels and dispatches them into Hub (ADR-003).
type Subscriber struct {
	client *redis.Client
	hub    *Hub
	log    *slog.Logger

	mu     sync.Mutex
	active bool
	subCtx context.Context
	subCh  chan subCmd
}

// NewSubscriber khởi tạo bộ nghe Redis Pub/Sub động gắn vào Hub.
func NewSubscriber(client *redis.Client, hub *Hub, log *slog.Logger) *Subscriber {
	if log == nil {
		log = slog.Default()
	}
	return &Subscriber{
		client: client,
		hub:    hub,
		log:    log,
	}
}

// Start gắn hook subscribe/unsubscribe động vào Hub và chạy 2 worker (điều khiển kênh và đọc sự kiện).
// Channel trả về sẽ đóng sau khi cả hai worker thoát sạch.
func (s *Subscriber) Start(ctx context.Context) (<-chan struct{}, error) {
	initial := []string(nil)
	if s.hub != nil {
		s.hub.SetChannelHooks(s.EnsureSubscribed, s.AsyncUnsubscribe)
		initial = s.hub.ActiveChannels()
	}

	pubsub := s.client.Subscribe(ctx, initial...)
	if len(initial) > 0 {
		if _, err := pubsub.Receive(ctx); err != nil {
			if s.hub != nil {
				s.hub.SetChannelHooks(nil, nil)
			}
			_ = pubsub.Close()
			return nil, fmt.Errorf("subscribe initial channels: %w", err)
		}
	} else {
		if err := pubsub.Ping(ctx); err != nil {
			if s.hub != nil {
				s.hub.SetChannelHooks(nil, nil)
			}
			_ = pubsub.Close()
			return nil, fmt.Errorf("ping redis pubsub: %w", err)
		}
	}

	subCh := make(chan subCmd, 128)
	s.mu.Lock()
	s.active = true
	s.subCtx = ctx
	s.subCh = subCh
	s.mu.Unlock()

	done := make(chan struct{})
	var wg sync.WaitGroup
	wg.Add(2)

	// Command worker handles dynamic SUBSCRIBE / UNSUBSCRIBE requests synchronously or asynchronously.
	go func() {
		defer wg.Done()
		for {
			select {
			case <-ctx.Done():
				return
			case cmd := <-subCh:
				var opErr error
				channels := cmd.channels
				if !cmd.subscribe && s.hub != nil && len(channels) > 0 {
					channels = s.hub.FilterInactiveChannels(ctx, channels)
				}
				if len(channels) > 0 {
					if cmd.subscribe {
						opErr = pubsub.Subscribe(ctx, channels...)
					} else {
						opErr = pubsub.Unsubscribe(ctx, channels...)
					}
					if opErr != nil && ctx.Err() == nil {
						s.log.Warn("redis pubsub channel op failed", "subscribe", cmd.subscribe, "channels", channels, "err", opErr)
					}
				}
				if cmd.done != nil {
					cmd.done <- opErr
				}
			}
		}
	}()

	// Reader worker forwards incoming Redis messages into Hub until ctx cancels and pubsub closes.
	go func() {
		defer wg.Done()
		stopClose := context.AfterFunc(ctx, func() {
			_ = pubsub.Close()
		})
		defer stopClose()

		msgCh := pubsub.Channel()
		for msg := range msgCh {
			s.dispatchMessage(ctx, msg.Channel, []byte(msg.Payload))
		}
	}()

	go func() {
		defer close(done)
		wg.Wait()
		s.mu.Lock()
		s.active = false
		s.subCtx = nil
		s.subCh = nil
		s.mu.Unlock()
		if s.hub != nil {
			s.hub.SetChannelHooks(nil, nil)
		}
		_ = pubsub.Close()
	}()

	return done, nil
}

// EnsureSubscribed chặn đến khi Redis hoàn tất SUBSCRIBE các kênh mới để tránh lỡ frame ngay sau READY.
func (s *Subscriber) EnsureSubscribed(channels []string) {
	if s == nil || len(channels) == 0 {
		return
	}
	s.mu.Lock()
	active := s.active
	ctx := s.subCtx
	ch := s.subCh
	s.mu.Unlock()
	if !active || ch == nil || ctx == nil {
		return
	}

	reply := make(chan error, 1)
	select {
	case ch <- subCmd{channels: channels, subscribe: true, done: reply}:
	case <-ctx.Done():
		return
	}
	select {
	case <-reply:
	case <-ctx.Done():
	}
}

// AsyncUnsubscribe xếp hàng lệnh UNSUBSCRIBE động khi số client nội bộ của kênh về 0.
func (s *Subscriber) AsyncUnsubscribe(channels []string) {
	if s == nil || len(channels) == 0 {
		return
	}
	s.mu.Lock()
	active := s.active
	ctx := s.subCtx
	ch := s.subCh
	s.mu.Unlock()
	if !active || ch == nil || ctx == nil {
		return
	}

	select {
	case ch <- subCmd{channels: channels, subscribe: false}:
	case <-ctx.Done():
	default:
		s.log.Warn("dropping async redis unsubscribe: command queue full", "channels", channels)
	}
}

type guildUserEventPayload struct {
	GuildID uuid.UUID `json:"guildId"`
	User    struct {
		ID uuid.UUID `json:"id"`
	} `json:"user"`
}

func (s *Subscriber) dispatchMessage(ctx context.Context, channel string, payload []byte) {
	if rawGuildID, ok := strings.CutPrefix(channel, guildChannelPrefix); ok {
		s.dispatchGuildMessage(ctx, channel, rawGuildID, payload)
		return
	}
	if rawUserID, ok := strings.CutPrefix(channel, userChannelPrefix); ok {
		s.dispatchUserMessage(ctx, channel, rawUserID, payload)
		return
	}
}

// dispatchGuildMessage định tuyến sự kiện kênh guild:*, đảm bảo xóa/rời/thêm thành viên cập nhật map Hub nguyên tử.
func (s *Subscriber) dispatchGuildMessage(ctx context.Context, channel, rawGuildID string, payload []byte) {
	guildID, err := uuid.Parse(rawGuildID)
	if err != nil {
		s.log.Warn("ignoring invalid guild pubsub channel", "channel", channel, "err", err)
		return
	}

	var env InboundFrame
	if err := json.Unmarshal(payload, &env); err != nil {
		s.log.Warn("ignoring malformed pubsub event frame", "channel", channel, "err", err)
		return
	}

	switch env.T {
	case EventGuildDelete:
		s.hub.BroadcastAndRemoveGuild(ctx, guildID, payload)
	case EventGuildMemberRemove:
		if uid := parseGuildEventUserID(env.D); uid != uuid.Nil {
			s.hub.UnsubscribeAndBroadcast(ctx, uid, guildID, payload)
			return
		}
		s.hub.BroadcastToGuild(ctx, guildID, payload)
	case EventGuildMemberAdd:
		if uid := parseGuildEventUserID(env.D); uid != uuid.Nil {
			s.hub.SubscribeAndBroadcast(ctx, uid, guildID, payload)
			return
		}
		s.hub.BroadcastToGuild(ctx, guildID, payload)
	default:
		s.hub.BroadcastToGuild(ctx, guildID, payload)
	}
}

// dispatchUserMessage định tuyến sự kiện kênh user:* (DM, VOICE_SIGNAL) và tự đăng ký guild mới khi có GUILD_MEMBER_ADD.
func (s *Subscriber) dispatchUserMessage(ctx context.Context, channel, rawUserID string, payload []byte) {
	userID, err := uuid.Parse(rawUserID)
	if err != nil {
		s.log.Warn("ignoring invalid user pubsub channel", "channel", channel, "err", err)
		return
	}

	var env InboundFrame
	if err := json.Unmarshal(payload, &env); err != nil {
		s.log.Warn("ignoring malformed user pubsub event frame", "channel", channel, "err", err)
		return
	}

	if env.T == EventGuildMemberAdd {
		var addData guildUserEventPayload
		if jsonErr := json.Unmarshal(env.D, &addData); jsonErr == nil && addData.GuildID != uuid.Nil && addData.User.ID == userID {
			s.hub.EnsureUserGuildJoined(ctx, userID, addData.GuildID, payload)
			return
		}
	}

	s.hub.BroadcastToUser(ctx, userID, payload)
}

func parseGuildEventUserID(raw json.RawMessage) uuid.UUID {
	var body guildUserEventPayload
	if err := json.Unmarshal(raw, &body); err != nil {
		return uuid.Nil
	}
	return body.User.ID
}
