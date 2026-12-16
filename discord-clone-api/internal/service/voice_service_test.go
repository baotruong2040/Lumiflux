package service

import (
	"context"
	"encoding/json"
	"sort"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"github.com/truong/discord-clone-api/internal/domain"
	"github.com/truong/discord-clone-api/pkg/idgen"
)

type stubVoiceStateStore struct {
	mu     sync.Mutex
	states map[uuid.UUID]domain.VoiceState
	ttls   map[uuid.UUID]time.Duration
}

func newStubVoiceStateStore() *stubVoiceStateStore {
	return &stubVoiceStateStore{
		states: make(map[uuid.UUID]domain.VoiceState),
		ttls:   make(map[uuid.UUID]time.Duration),
	}
}

func (s *stubVoiceStateStore) SetUserState(_ context.Context, state domain.VoiceState, ttl time.Duration) (*domain.VoiceState, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	var prevPtr *domain.VoiceState
	if prev, ok := s.states[state.UserID]; ok {
		cp := prev
		prevPtr = &cp
	}
	s.states[state.UserID] = state
	s.ttls[state.UserID] = ttl
	return prevPtr, nil
}

func (s *stubVoiceStateStore) GetUserState(_ context.Context, userID uuid.UUID) (*domain.VoiceState, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	st, ok := s.states[userID]
	if !ok {
		return nil, nil
	}
	cp := st
	return &cp, nil
}

func (s *stubVoiceStateStore) RefreshUserStateTTL(_ context.Context, state domain.VoiceState, ttl time.Duration) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if _, ok := s.states[state.UserID]; ok {
		s.ttls[state.UserID] = ttl
	}
	return nil
}

func (s *stubVoiceStateStore) RemoveUserState(_ context.Context, userID uuid.UUID) (*domain.VoiceState, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	prev, ok := s.states[userID]
	if !ok {
		return nil, nil
	}
	delete(s.states, userID)
	delete(s.ttls, userID)
	cp := prev
	return &cp, nil
}

func (s *stubVoiceStateStore) RemoveChannelStates(_ context.Context, guildID, channelID uuid.UUID) ([]domain.VoiceState, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	var removed []domain.VoiceState
	for uid, st := range s.states {
		if st.GuildID == guildID && st.ChannelID == channelID {
			removed = append(removed, st)
			delete(s.states, uid)
			delete(s.ttls, uid)
		}
	}
	return removed, nil
}

func (s *stubVoiceStateStore) RemoveGuildStates(_ context.Context, guildID uuid.UUID) ([]domain.VoiceState, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	var removed []domain.VoiceState
	for uid, st := range s.states {
		if st.GuildID == guildID {
			removed = append(removed, st)
			delete(s.states, uid)
			delete(s.ttls, uid)
		}
	}
	return removed, nil
}

func (s *stubVoiceStateStore) ListByGuild(_ context.Context, guildID uuid.UUID) ([]domain.VoiceState, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := make([]domain.VoiceState, 0)
	for _, st := range s.states {
		if st.GuildID == guildID {
			out = append(out, st)
		}
	}
	sort.Slice(out, func(i, j int) bool {
		return out[i].JoinedAt.Before(out[j].JoinedAt)
	})
	return out, nil
}

func (s *stubVoiceStateStore) ListByChannel(_ context.Context, channelID uuid.UUID) ([]domain.VoiceState, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := make([]domain.VoiceState, 0)
	for _, st := range s.states {
		if st.ChannelID == channelID {
			out = append(out, st)
		}
	}
	sort.Slice(out, func(i, j int) bool {
		return out[i].JoinedAt.Before(out[j].JoinedAt)
	})
	return out, nil
}

type recordedVoiceStateEvent struct {
	GuildID   uuid.UUID
	UserID    uuid.UUID
	ChannelID *uuid.UUID
	State     *domain.VoiceState
}

type recordedSpeakingEvent struct {
	GuildID   uuid.UUID
	ChannelID uuid.UUID
	UserID    uuid.UUID
	Speaking  bool
}

type recordingVoicePublisher struct {
	mu       sync.Mutex
	updates  []recordedVoiceStateEvent
	speaking []recordedSpeakingEvent
	signals  []domain.VoiceSignal
}

func (p *recordingVoicePublisher) PublishVoiceStateUpdate(_ context.Context, guildID, userID uuid.UUID, channelID *uuid.UUID, state *domain.VoiceState) {
	p.mu.Lock()
	defer p.mu.Unlock()
	var chCopy *uuid.UUID
	if channelID != nil {
		id := *channelID
		chCopy = &id
	}
	var stCopy *domain.VoiceState
	if state != nil {
		cp := *state
		stCopy = &cp
	}
	p.updates = append(p.updates, recordedVoiceStateEvent{
		GuildID:   guildID,
		UserID:    userID,
		ChannelID: chCopy,
		State:     stCopy,
	})
}

func (p *recordingVoicePublisher) PublishVoiceSpeaking(_ context.Context, guildID, channelID, userID uuid.UUID, speaking bool) {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.speaking = append(p.speaking, recordedSpeakingEvent{
		GuildID:   guildID,
		ChannelID: channelID,
		UserID:    userID,
		Speaking:  speaking,
	})
}

func (p *recordingVoicePublisher) PublishVoiceSignal(_ context.Context, signal domain.VoiceSignal) {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.signals = append(p.signals, signal)
}

func TestBuildICEServers(t *testing.T) {
	servers := BuildICEServers(
		[]string{"  stun:stun.l.google.com:19302 ", "turn:turn.example.com:3478", "turns:turn.example.com:5349"},
		"alice",
		"secret",
	)
	require.Len(t, servers, 3)
	assert.Equal(t, []string{"stun:stun.l.google.com:19302"}, servers[0].URLs)
	assert.Empty(t, servers[0].Username)
	assert.Empty(t, servers[0].Credential)

	assert.Equal(t, []string{"turn:turn.example.com:3478"}, servers[1].URLs)
	assert.Equal(t, "alice", servers[1].Username)
	assert.Equal(t, "secret", servers[1].Credential)

	assert.Equal(t, []string{"turns:turn.example.com:5349"}, servers[2].URLs)
	assert.Equal(t, "alice", servers[2].Username)
}

func TestVoiceService_JoinSwitchCapacitySignalAndSessionSafety(t *testing.T) {
	ctx := context.Background()
	guilds := newStubGuildRepo()
	channels := newStubChannelRepo()
	store := newStubVoiceStateStore()
	pub := &recordingVoicePublisher{}

	aliceID := uuid.Must(idgen.NewUUIDv7())
	bobID := uuid.Must(idgen.NewUUIDv7())
	carolID := uuid.Must(idgen.NewUUIDv7())
	outsiderID := uuid.Must(idgen.NewUUIDv7())
	guilds.seedUser(aliceID, "alice")
	guilds.seedUser(bobID, "bob")
	guilds.seedUser(carolID, "carol")
	guilds.seedUser(outsiderID, "outsider")

	guildSvc := NewGuildService(guilds, nil, nil, nil)
	guild1, err := guildSvc.CreateGuild(ctx, aliceID, CreateGuildInput{Name: "Voice Guild 1"})
	require.NoError(t, err)
	guild2, err := guildSvc.CreateGuild(ctx, aliceID, CreateGuildInput{Name: "Voice Guild 2"})
	require.NoError(t, err)
	for _, g := range []*domain.Guild{guild1, guild2} {
		for _, ch := range guilds.channels[g.ID] {
			channels.channels[ch.ID] = ch
		}
	}
	guilds.members[guild1.ID][bobID] = domain.GuildMember{GuildID: guild1.ID, UserID: bobID, Role: domain.RoleMember}
	guilds.members[guild1.ID][carolID] = domain.GuildMember{GuildID: guild1.ID, UserID: carolID, Role: domain.RoleMember}

	channelSvc := NewChannelService(guilds, channels, nil)
	voiceType := domain.ChannelTypeVoice
	vc1, err := channelSvc.CreateChannel(ctx, aliceID, guild1.ID, CreateChannelInput{Name: "lounge", Type: &voiceType})
	require.NoError(t, err)
	vc2, err := channelSvc.CreateChannel(ctx, aliceID, guild1.ID, CreateChannelInput{Name: "gaming", Type: &voiceType})
	require.NoError(t, err)
	vcGuild2, err := channelSvc.CreateChannel(ctx, aliceID, guild2.ID, CreateChannelInput{Name: "second-guild-voice", Type: &voiceType})
	require.NoError(t, err)

	ice := BuildICEServers([]string{"stun:stun.l.google.com:19302"}, "", "")
	svc := NewVoiceService(guilds, channels, nil, store, pub, 2, 45*time.Second, ice)

	// Text channel join fails cleanly.
	textChID := guilds.channels[guild1.ID][0].ID
	_, err = svc.JoinChannel(ctx, aliceID, uuid.New(), textChID, false, false)
	assert.ErrorIs(t, err, domain.ErrValidation)

	// Outsider blocked.
	_, err = svc.JoinChannel(ctx, outsiderID, uuid.New(), vc1.ID, false, false)
	assert.ErrorIs(t, err, domain.ErrForbidden)

	// Alice joins vc1 under session A1.
	sessA1 := uuid.New()
	resA, err := svc.JoinChannel(ctx, aliceID, sessA1, vc1.ID, true, false)
	require.NoError(t, err)
	assert.Equal(t, vc1.ID, resA.ChannelID)
	assert.Equal(t, sessA1, resA.SessionID)
	assert.True(t, resA.SelfState.SelfMute)
	assert.Len(t, resA.Participants, 1)
	assert.Len(t, resA.ICEServers, 1)

	// Bob joins vc1 under session B1.
	sessB1 := uuid.New()
	resB, err := svc.JoinChannel(ctx, bobID, sessB1, vc1.ID, false, false)
	require.NoError(t, err)
	assert.Len(t, resB.Participants, 2)

	// Carol hits VOICE_CHANNEL_FULL when maxParticipants=2.
	_, err = svc.JoinChannel(ctx, carolID, uuid.New(), vc1.ID, false, false)
	assert.ErrorIs(t, err, domain.ErrConflict)

	// Alice session takeover from another tab (sessA2) succeeds even at full capacity!
	sessA2 := uuid.New()
	resA2, err := svc.JoinChannel(ctx, aliceID, sessA2, vc1.ID, false, false)
	require.NoError(t, err)
	assert.Equal(t, sessA2, resA2.SessionID)
	assert.Len(t, resA2.Participants, 2)

	// Stale tab A1 cannot update state or leave on behalf of A2.
	err = svc.UpdateState(ctx, aliceID, sessA1, true, true)
	assert.ErrorIs(t, err, domain.ErrConflict)
	require.NoError(t, svc.LeaveChannel(ctx, aliceID, sessA1))
	stAlice, err := store.GetUserState(ctx, aliceID)
	require.NoError(t, err)
	require.NotNil(t, stAlice)
	assert.Equal(t, sessA2, stAlice.SessionID)

	// Disconnecting stale A1 does not evict A2; A2 state update works.
	svc.HandleSessionDisconnect(ctx, aliceID, sessA1)
	stAlice, err = store.GetUserState(ctx, aliceID)
	require.NoError(t, err)
	require.NotNil(t, stAlice)
	require.NoError(t, svc.UpdateState(ctx, aliceID, sessA2, true, false))

	// Valid speaking and signaling between Alice (A2) and Bob (B1).
	require.NoError(t, svc.HandleSpeaking(ctx, aliceID, sessA2, vc1.ID, true))
	require.ErrorIs(t, svc.HandleSpeaking(ctx, aliceID, sessA2, vc2.ID, true), domain.ErrForbidden)

	offerSDP := "v=0\r\no=- 123 2 IN IP4 127.0.0.1\r\n"
	require.NoError(t, svc.RelaySignal(ctx, aliceID, sessA2, vc1.ID, bobID, "offer", &offerSDP, nil))
	require.ErrorIs(t, svc.RelaySignal(ctx, aliceID, sessA2, vc1.ID, carolID, "offer", &offerSDP, nil), domain.ErrNotFound)
	require.ErrorIs(t, svc.RelaySignal(ctx, aliceID, sessA2, vc1.ID, bobID, "candidate", nil, json.RawMessage(` `)), domain.ErrValidation)

	pub.mu.Lock()
	require.Len(t, pub.signals, 1)
	assert.Equal(t, aliceID, pub.signals[0].FromUserID)
	assert.Equal(t, sessA2, pub.signals[0].FromSessionID)
	assert.Equal(t, bobID, pub.signals[0].ToUserID)
	assert.Equal(t, sessB1, pub.signals[0].ToSessionID)
	pub.mu.Unlock()

	// Cross-guild switch publishes leave on guild1 and join on guild2.
	_, err = svc.JoinChannel(ctx, aliceID, sessA2, vcGuild2.ID, false, false)
	require.NoError(t, err)
	g1States, _, err := svc.ListGuildVoiceStates(ctx, aliceID, guild1.ID)
	require.NoError(t, err)
	require.Len(t, g1States, 1)
	assert.Equal(t, bobID, g1States[0].UserID)

	g2States, _, err := svc.ListGuildVoiceStates(ctx, aliceID, guild2.ID)
	require.NoError(t, err)
	require.Len(t, g2States, 1)
	assert.Equal(t, aliceID, g2States[0].UserID)

	// Channel delete and guild delete cleanups.
	svc.HandleChannelDelete(ctx, guild1.ID, vc1.ID)
	g1StatesAfterChDelete, _, err := svc.ListGuildVoiceStates(ctx, aliceID, guild1.ID)
	require.NoError(t, err)
	assert.Empty(t, g1StatesAfterChDelete)

	svc.HandleGuildDelete(ctx, guild2.ID)
	g2StatesAfterGuildDelete, _, err := svc.ListGuildVoiceStates(ctx, aliceID, guild2.ID)
	require.NoError(t, err)
	assert.Empty(t, g2StatesAfterGuildDelete)
}
