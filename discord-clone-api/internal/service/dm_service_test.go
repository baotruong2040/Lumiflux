package service

import (
	"bytes"
	"context"
	"sort"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"github.com/truong/discord-clone-api/internal/domain"
	"github.com/truong/discord-clone-api/pkg/idgen"
)

type stubDMRepo struct {
	mu           sync.RWMutex
	users        map[uuid.UUID]domain.User
	channels     *stubChannelRepo
	participants map[uuid.UUID]map[uuid.UUID]struct{}
}

func newStubDMRepo(users map[uuid.UUID]domain.User, channels *stubChannelRepo) *stubDMRepo {
	return &stubDMRepo{
		users:        users,
		channels:     channels,
		participants: make(map[uuid.UUID]map[uuid.UUID]struct{}),
	}
}

func (r *stubDMRepo) FindOrCreateDM(_ context.Context, userA, userB uuid.UUID) (*domain.DMChannel, bool, error) {
	r.mu.Lock()
	defer r.mu.Unlock()

	peer, ok := r.users[userB]
	if !ok {
		return nil, false, domain.NewError(domain.ErrNotFound, "USER_NOT_FOUND", "recipient user not found")
	}

	for chID, members := range r.participants {
		_, hasA := members[userA]
		_, hasB := members[userB]
		if hasA && hasB && len(members) == 2 {
			ch := r.channels.channels[chID]
			return &domain.DMChannel{Channel: ch, Peer: peer}, false, nil
		}
	}

	id := idgen.MustUUIDv7()
	ch := domain.Channel{
		ID:        id,
		GuildID:   nil,
		Name:      "dm-" + id.String()[:8],
		Type:      domain.ChannelTypeDM,
		CreatedAt: time.Now().UTC(),
	}
	r.channels.channels[id] = ch
	r.participants[id] = map[uuid.UUID]struct{}{
		userA: {},
		userB: {},
	}
	return &domain.DMChannel{Channel: ch, Peer: peer}, true, nil
}

func (r *stubDMRepo) ListByUser(_ context.Context, userID uuid.UUID) ([]domain.DMChannel, error) {
	r.mu.RLock()
	defer r.mu.RUnlock()

	out := make([]domain.DMChannel, 0)
	for chID, members := range r.participants {
		if _, ok := members[userID]; !ok {
			continue
		}
		var peer domain.User
		for uid := range members {
			if uid != userID {
				peer = r.users[uid]
				break
			}
		}
		out = append(out, domain.DMChannel{
			Channel: r.channels.channels[chID],
			Peer:    peer,
		})
	}
	sort.Slice(out, func(i, j int) bool {
		return bytes.Compare(out[i].Channel.ID[:], out[j].Channel.ID[:]) > 0
	})
	return out, nil
}

func (r *stubDMRepo) IsParticipant(_ context.Context, channelID, userID uuid.UUID) (bool, error) {
	r.mu.RLock()
	defer r.mu.RUnlock()
	_, ok := r.participants[channelID][userID]
	return ok, nil
}

func (r *stubDMRepo) ListParticipantIDs(_ context.Context, channelID uuid.UUID) ([]uuid.UUID, error) {
	r.mu.RLock()
	defer r.mu.RUnlock()
	members := r.participants[channelID]
	out := make([]uuid.UUID, 0, len(members))
	for uid := range members {
		out = append(out, uid)
	}
	sort.Slice(out, func(i, j int) bool {
		return strings.Compare(out[i].String(), out[j].String()) < 0
	})
	return out, nil
}

func TestDMService_SearchOpenListAndIsolation(t *testing.T) {
	ctx := context.Background()
	users := newMemoryUserRepo()
	channels := newStubChannelRepo()
	guilds := newStubGuildRepo()

	alice := domain.User{ID: idgen.MustUUIDv7(), Username: "alice_dm", Email: "alice@dm.test", DisplayName: "Alice DM"}
	bob := domain.User{ID: idgen.MustUUIDv7(), Username: "bob_dm", Email: "bob@dm.test", DisplayName: "Bob DM"}
	charlie := domain.User{ID: idgen.MustUUIDv7(), Username: "charlie_dm", Email: "charlie@dm.test", DisplayName: "Charlie DM"}
	require.NoError(t, users.Create(ctx, &alice))
	require.NoError(t, users.Create(ctx, &bob))
	require.NoError(t, users.Create(ctx, &charlie))
	guilds.seedUser(alice.ID, alice.Username)
	guilds.seedUser(bob.ID, bob.Username)
	guilds.seedUser(charlie.ID, charlie.Username)

	dmRepo := newStubDMRepo(guilds.users, channels)
	dmSvc := NewDMService(users, dmRepo)

	// SearchUsers excludes current user and validates bounds.
	_, err := dmSvc.SearchUsers(ctx, alice.ID, "   ", 10)
	assert.ErrorIs(t, err, domain.ErrValidation)

	results, err := dmSvc.SearchUsers(ctx, alice.ID, "_dm", 10)
	require.NoError(t, err)
	require.Len(t, results, 2)
	for _, u := range results {
		assert.NotEqual(t, alice.ID, u.ID)
	}

	// Self-DM blocked -> 400 validation.
	_, _, err = dmSvc.OpenDM(ctx, alice.ID, alice.ID)
	assert.ErrorIs(t, err, domain.ErrValidation)

	// OpenDM creates then reuses idempotently.
	dm1, created1, err := dmSvc.OpenDM(ctx, alice.ID, bob.ID)
	require.NoError(t, err)
	assert.True(t, created1)
	assert.Nil(t, dm1.Channel.GuildID)
	assert.Equal(t, domain.ChannelTypeDM, dm1.Channel.Type)
	assert.Equal(t, bob.ID, dm1.Peer.ID)

	dm2, created2, err := dmSvc.OpenDM(ctx, bob.ID, alice.ID)
	require.NoError(t, err)
	assert.False(t, created2)
	assert.Equal(t, dm1.Channel.ID, dm2.Channel.ID)

	bobList, err := dmSvc.ListDMs(ctx, bob.ID)
	require.NoError(t, err)
	require.Len(t, bobList, 1)
	assert.Equal(t, alice.ID, bobList[0].Peer.ID)

	// DM Messaging, reactions, deletion, typing & 3rd-party 403 isolation.
	msgRepo := newStubMessageRepo(guilds.users)
	msgPub := &recordingMessagePublisher{}
	msgSvc := NewMessageService(guilds, channels, msgRepo, newStubRateLimiter(), msgPub, 30, 10*time.Second).
		WithDMRepository(dmRepo)

	sent, err := msgSvc.SendMessage(ctx, alice.ID, dm1.Channel.ID, SendMessageInput{Content: "Hi Bob!"})
	require.NoError(t, err)
	require.Len(t, msgPub.dmCreated, 1)
	assert.Equal(t, "Hi Bob!", msgPub.dmCreated[0].Content)
	assert.ElementsMatch(t, []uuid.UUID{alice.ID, bob.ID}, msgPub.dmRecipients[0])

	// Charlie (non-participant) cannot list, send, edit, delete, or react -> 403.
	_, err = msgSvc.ListMessages(ctx, charlie.ID, dm1.Channel.ID, ListMessagesInput{})
	assert.ErrorIs(t, err, domain.ErrForbidden)
	_, err = msgSvc.SendMessage(ctx, charlie.ID, dm1.Channel.ID, SendMessageInput{Content: "Intrude"})
	assert.ErrorIs(t, err, domain.ErrForbidden)
	err = msgSvc.AddReaction(ctx, charlie.ID, dm1.Channel.ID, sent.ID, "👍")
	assert.ErrorIs(t, err, domain.ErrForbidden)
	err = msgSvc.DeleteMessage(ctx, charlie.ID, dm1.Channel.ID, sent.ID)
	assert.ErrorIs(t, err, domain.ErrForbidden)

	// Bob cannot delete Alice's message in a DM -> 403.
	err = msgSvc.DeleteMessage(ctx, bob.ID, dm1.Channel.ID, sent.ID)
	assert.ErrorIs(t, err, domain.ErrForbidden)

	// Participant reactions, edits & deletes publish DM events.
	require.NoError(t, msgSvc.AddReaction(ctx, bob.ID, dm1.Channel.ID, sent.ID, "🔥"))
	assert.Equal(t, []string{"🔥"}, msgPub.dmReactionsAdd)

	updated, err := msgSvc.UpdateMessage(ctx, alice.ID, dm1.Channel.ID, sent.ID, UpdateMessageInput{Content: "Hi Bob (edited)"})
	require.NoError(t, err)
	assert.Equal(t, "Hi Bob (edited)", updated.Content)
	require.Len(t, msgPub.dmUpdated, 1)

	require.NoError(t, msgSvc.DeleteMessage(ctx, alice.ID, dm1.Channel.ID, sent.ID))
	assert.Equal(t, []uuid.UUID{sent.ID}, msgPub.dmDeleted)

	// DM Typing indicator via RealtimeService.
	now := time.Date(2026, 12, 16, 12, 0, 0, 0, time.UTC)
	rtPub := &recordingRealtimePublisher{}
	rtSvc := NewRealtimeService(guilds, channels, nil, newStubTypingLimiter(func() time.Time { return now }), rtPub, rtPub, 60*time.Second, 3*time.Second).
		WithDM(dmRepo, users)

	assert.ErrorIs(t, rtSvc.HandleTypingStart(ctx, charlie.ID, dm1.Channel.ID), domain.ErrForbidden)
	require.NoError(t, rtSvc.HandleTypingStart(ctx, alice.ID, dm1.Channel.ID))
	require.Len(t, rtPub.dmTypings, 1)
	assert.Equal(t, dm1.Channel.ID, rtPub.dmTypings[0].channelID)
	assert.ElementsMatch(t, []uuid.UUID{alice.ID, bob.ID}, rtPub.dmTypings[0].recipientUserIDs)
}
