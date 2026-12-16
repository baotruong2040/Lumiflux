package redisstore

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"sort"
	"time"

	"github.com/google/uuid"
	"github.com/redis/go-redis/v9"
	"github.com/truong/discord-clone-api/internal/domain"
)

const (
	voiceUserPrefix    = "voice:user:"
	voiceGuildPrefix   = "voice:guild:"
	voiceChannelPrefix = "voice:channel:"
)

// VoiceStore stores ephemeral active voice states in Redis with TTL expiration and lazy stale pruning.
type VoiceStore struct {
	client *redis.Client
}

var _ domain.VoiceStateStore = (*VoiceStore)(nil)

// NewVoiceStore constructs a Redis-backed VoiceStore.
func NewVoiceStore(client *redis.Client) *VoiceStore {
	return &VoiceStore{client: client}
}

// SetUserState persists state with ttl, moves guild/channel indexes if changed, and returns the previous state if any.
func (s *VoiceStore) SetUserState(ctx context.Context, state domain.VoiceState, ttl time.Duration) (*domain.VoiceState, error) {
	if state.UserID == uuid.Nil || state.GuildID == uuid.Nil || state.ChannelID == uuid.Nil {
		return nil, domain.NewError(domain.ErrValidation, "VALIDATION_ERROR", "voice state requires guildId, channelId, and userId")
	}
	if ttl <= 0 {
		ttl = 90 * time.Second
	}

	prev, err := s.GetUserState(ctx, state.UserID)
	if err != nil {
		return nil, err
	}

	payload, err := json.Marshal(state)
	if err != nil {
		return nil, fmt.Errorf("marshal voice state: %w", err)
	}

	uidStr := state.UserID.String()
	indexTTL := ttl * 2

	pipe := s.client.TxPipeline()
	if prev != nil {
		if prev.GuildID != state.GuildID {
			pipe.SRem(ctx, voiceGuildKey(prev.GuildID), uidStr)
		}
		if prev.ChannelID != state.ChannelID {
			pipe.SRem(ctx, voiceChannelKey(prev.ChannelID), uidStr)
		}
	}
	pipe.Set(ctx, voiceUserKey(state.UserID), payload, ttl)
	pipe.SAdd(ctx, voiceGuildKey(state.GuildID), uidStr)
	pipe.Expire(ctx, voiceGuildKey(state.GuildID), indexTTL)
	pipe.SAdd(ctx, voiceChannelKey(state.ChannelID), uidStr)
	pipe.Expire(ctx, voiceChannelKey(state.ChannelID), indexTTL)

	if _, err := pipe.Exec(ctx); err != nil {
		return nil, fmt.Errorf("set voice state: %w", err)
	}
	return prev, nil
}

// GetUserState fetches userID's active voice state or nil if absent/expired.
func (s *VoiceStore) GetUserState(ctx context.Context, userID uuid.UUID) (*domain.VoiceState, error) {
	if userID == uuid.Nil {
		return nil, nil
	}
	raw, err := s.client.Get(ctx, voiceUserKey(userID)).Bytes()
	if err != nil {
		if errors.Is(err, redis.Nil) {
			return nil, nil
		}
		return nil, fmt.Errorf("get voice state: %w", err)
	}
	var st domain.VoiceState
	if err := json.Unmarshal(raw, &st); err != nil {
		return nil, fmt.Errorf("unmarshal voice state: %w", err)
	}
	return &st, nil
}

// RefreshUserStateTTL extends key expiration on heartbeats without overwriting newer state payloads.
func (s *VoiceStore) RefreshUserStateTTL(ctx context.Context, state domain.VoiceState, ttl time.Duration) error {
	if state.UserID == uuid.Nil || ttl <= 0 {
		return nil
	}
	indexTTL := ttl * 2
	pipe := s.client.Pipeline()
	pipe.Expire(ctx, voiceUserKey(state.UserID), ttl)
	if state.GuildID != uuid.Nil {
		pipe.Expire(ctx, voiceGuildKey(state.GuildID), indexTTL)
	}
	if state.ChannelID != uuid.Nil {
		pipe.Expire(ctx, voiceChannelKey(state.ChannelID), indexTTL)
	}
	if _, err := pipe.Exec(ctx); err != nil {
		return fmt.Errorf("refresh voice state ttl: %w", err)
	}
	return nil
}

// RemoveUserState deletes userID's active voice state and removes index entries, returning the removed state if present.
func (s *VoiceStore) RemoveUserState(ctx context.Context, userID uuid.UUID) (*domain.VoiceState, error) {
	prev, err := s.GetUserState(ctx, userID)
	if err != nil || prev == nil {
		return prev, err
	}

	uidStr := userID.String()
	pipe := s.client.TxPipeline()
	pipe.Del(ctx, voiceUserKey(userID))
	pipe.SRem(ctx, voiceGuildKey(prev.GuildID), uidStr)
	pipe.SRem(ctx, voiceChannelKey(prev.ChannelID), uidStr)
	if _, err := pipe.Exec(ctx); err != nil {
		return nil, fmt.Errorf("remove voice state: %w", err)
	}
	return prev, nil
}

// RemoveChannelStates evicts all participants in channelID and returns their previous states for notification.
func (s *VoiceStore) RemoveChannelStates(ctx context.Context, guildID, channelID uuid.UUID) ([]domain.VoiceState, error) {
	states, err := s.ListByChannel(ctx, channelID)
	if err != nil {
		return nil, err
	}
	pipe := s.client.TxPipeline()
	for _, st := range states {
		pipe.Del(ctx, voiceUserKey(st.UserID))
		pipe.SRem(ctx, voiceGuildKey(guildID), st.UserID.String())
	}
	pipe.Del(ctx, voiceChannelKey(channelID))
	if _, err := pipe.Exec(ctx); err != nil {
		return nil, fmt.Errorf("remove channel voice states: %w", err)
	}
	return states, nil
}

// RemoveGuildStates evicts all participants across guildID and returns their previous states.
func (s *VoiceStore) RemoveGuildStates(ctx context.Context, guildID uuid.UUID) ([]domain.VoiceState, error) {
	states, err := s.ListByGuild(ctx, guildID)
	if err != nil {
		return nil, err
	}
	pipe := s.client.TxPipeline()
	for _, st := range states {
		pipe.Del(ctx, voiceUserKey(st.UserID))
		pipe.SRem(ctx, voiceChannelKey(st.ChannelID), st.UserID.String())
	}
	pipe.Del(ctx, voiceGuildKey(guildID))
	if _, err := pipe.Exec(ctx); err != nil {
		return nil, fmt.Errorf("remove guild voice states: %w", err)
	}
	return states, nil
}

// ListByGuild returns all active voice states belonging to guildID and prunes expired index entries.
func (s *VoiceStore) ListByGuild(ctx context.Context, guildID uuid.UUID) ([]domain.VoiceState, error) {
	return s.listByIndex(ctx, voiceGuildKey(guildID), func(st domain.VoiceState) bool {
		return st.GuildID == guildID
	})
}

// ListByChannel returns all active voice states belonging to channelID and prunes expired index entries.
func (s *VoiceStore) ListByChannel(ctx context.Context, channelID uuid.UUID) ([]domain.VoiceState, error) {
	return s.listByIndex(ctx, voiceChannelKey(channelID), func(st domain.VoiceState) bool {
		return st.ChannelID == channelID
	})
}

func (s *VoiceStore) listByIndex(
	ctx context.Context,
	indexKey string,
	matches func(domain.VoiceState) bool,
) ([]domain.VoiceState, error) {
	members, err := s.client.SMembers(ctx, indexKey).Result()
	if err != nil {
		if errors.Is(err, redis.Nil) {
			return []domain.VoiceState{}, nil
		}
		return nil, fmt.Errorf("list voice index %s: %w", indexKey, err)
	}
	if len(members) == 0 {
		return []domain.VoiceState{}, nil
	}

	keys := make([]string, len(members))
	for i, m := range members {
		keys[i] = voiceUserPrefix + m
	}

	vals, err := s.client.MGet(ctx, keys...).Result()
	if err != nil {
		return nil, fmt.Errorf("mget voice states for %s: %w", indexKey, err)
	}

	states := make([]domain.VoiceState, 0, len(vals))
	stale := make([]any, 0)
	for i, v := range vals {
		if v == nil {
			stale = append(stale, members[i])
			continue
		}
		var rawBytes []byte
		switch tv := v.(type) {
		case string:
			rawBytes = []byte(tv)
		case []byte:
			rawBytes = tv
		default:
			stale = append(stale, members[i])
			continue
		}
		var st domain.VoiceState
		if uErr := json.Unmarshal(rawBytes, &st); uErr != nil || !matches(st) {
			stale = append(stale, members[i])
			continue
		}
		states = append(states, st)
	}

	if len(stale) > 0 {
		_ = s.client.SRem(ctx, indexKey, stale...).Err()
	}

	sort.Slice(states, func(i, j int) bool {
		if !states[i].JoinedAt.Equal(states[j].JoinedAt) {
			return states[i].JoinedAt.Before(states[j].JoinedAt)
		}
		return states[i].UserID.String() < states[j].UserID.String()
	})
	return states, nil
}

func voiceUserKey(userID uuid.UUID) string {
	return voiceUserPrefix + userID.String()
}

func voiceGuildKey(guildID uuid.UUID) string {
	return voiceGuildPrefix + guildID.String()
}

func voiceChannelKey(channelID uuid.UUID) string {
	return voiceChannelPrefix + channelID.String()
}
