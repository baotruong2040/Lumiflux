package gateway

import (
	"context"
	"encoding/json"
	"io"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"github.com/truong/discord-clone-api/pkg/idgen"
	"github.com/truong/discord-clone-api/pkg/logger"
	"go.uber.org/goleak"
)

func TestSubscriberDispatch_OrderedGuildAndMemberActions(t *testing.T) {
	t.Cleanup(func() {
		goleak.VerifyNone(t)
	})

	ctx, cancel := context.WithCancel(context.Background())
	log := logger.NewWithWriter(io.Discard, "error")
	hub := NewHub(25*time.Second, log)
	hubDone := make(chan struct{})
	go func() {
		defer close(hubDone)
		hub.Run(ctx)
	}()
	t.Cleanup(func() {
		cancel()
		<-hubDone
	})

	sub := NewSubscriber(nil, hub, log)
	guildID := idgen.MustUUIDv7()
	ownerID := idgen.MustUUIDv7()
	memberID := idgen.MustUUIDv7()
	joinerID := idgen.MustUUIDv7()

	ownerClient := NewClient(hub, ownerID, []uuid.UUID{guildID}, nil, ClientOptions{Logger: log})
	memberClient := NewClient(hub, memberID, []uuid.UUID{guildID}, nil, ClientOptions{Logger: log})
	joinerClient := NewClient(hub, joinerID, nil, nil, ClientOptions{Logger: log})

	require.True(t, hub.Register(ownerClient))
	require.True(t, hub.Register(memberClient))
	require.True(t, hub.Register(joinerClient))

	// Drain initial READY frames.
	_ = <-ownerClient.send
	_ = <-memberClient.send
	_ = <-joinerClient.send

	// 1. MESSAGE_CREATE broadcasts to current guild members only.
	msgFrame, err := MarshalFrame(EventMessageCreate, map[string]any{
		"id":      idgen.MustUUIDv7().String(),
		"guildId": guildID.String(),
		"content": "hello",
	})
	require.NoError(t, err)
	sub.dispatchMessage(ctx, guildChannelPrefix+guildID.String(), msgFrame)

	assert.Contains(t, string(<-ownerClient.send), `"hello"`)
	assert.Contains(t, string(<-memberClient.send), `"hello"`)
	select {
	case unexpected := <-joinerClient.send:
		t.Fatalf("unexpected frame for non-member joiner: %s", string(unexpected))
	case <-time.After(30 * time.Millisecond):
	}

	// 2. GUILD_MEMBER_ADD subscribes already-connected joiner before fanout.
	addFrame, err := MarshalFrame(EventGuildMemberAdd, map[string]any{
		"guildId": guildID.String(),
		"user": map[string]any{
			"id":       joinerID.String(),
			"username": "joiner",
		},
	})
	require.NoError(t, err)
	sub.dispatchMessage(ctx, guildChannelPrefix+guildID.String(), addFrame)

	assert.Contains(t, string(<-ownerClient.send), EventGuildMemberAdd)
	assert.Contains(t, string(<-memberClient.send), EventGuildMemberAdd)
	assert.Contains(t, string(<-joinerClient.send), EventGuildMemberAdd)

	// 3. GUILD_MEMBER_REMOVE unsubscribes removed member before fanout.
	removeFrame, err := MarshalFrame(EventGuildMemberRemove, map[string]any{
		"guildId": guildID.String(),
		"user": map[string]any{
			"id":       memberID.String(),
			"username": "member",
		},
	})
	require.NoError(t, err)
	sub.dispatchMessage(ctx, guildChannelPrefix+guildID.String(), removeFrame)

	assert.Contains(t, string(<-ownerClient.send), EventGuildMemberRemove)
	assert.Contains(t, string(<-joinerClient.send), EventGuildMemberRemove)
	select {
	case unexpected := <-memberClient.send:
		t.Fatalf("removed member must not receive GUILD_MEMBER_REMOVE fanout: %s", string(unexpected))
	case <-time.After(30 * time.Millisecond):
	}

	// 4. GUILD_DELETE fans out then removes guild from Hub.
	deleteFrame, err := json.Marshal(OutboundFrame{
		T: EventGuildDelete,
		D: map[string]string{"guildId": guildID.String()},
	})
	require.NoError(t, err)
	sub.dispatchMessage(ctx, guildChannelPrefix+guildID.String(), deleteFrame)

	assert.Contains(t, string(<-ownerClient.send), EventGuildDelete)
	assert.Contains(t, string(<-joinerClient.send), EventGuildDelete)

	// Drain any remaining actor work via Stats() and verify guild map is empty.
	stats := hub.Stats()
	assert.Equal(t, 0, stats.Guilds)
}

func TestSubscriberDispatch_DMUserEventsAndDeduplication(t *testing.T) {
	t.Cleanup(func() {
		goleak.VerifyNone(t)
	})

	ctx, cancel := context.WithCancel(context.Background())
	log := logger.NewWithWriter(io.Discard, "error")
	hub := NewHub(25*time.Second, log)
	hubDone := make(chan struct{})
	go func() {
		defer close(hubDone)
		hub.Run(ctx)
	}()
	t.Cleanup(func() {
		cancel()
		<-hubDone
	})

	sub := NewSubscriber(nil, hub, log)
	aliceID := idgen.MustUUIDv7()
	bobID := idgen.MustUUIDv7()
	charlieID := idgen.MustUUIDv7()

	aliceClient := NewClient(hub, aliceID, nil, nil, ClientOptions{Logger: log})
	bobClient := NewClient(hub, bobID, nil, nil, ClientOptions{Logger: log})
	require.True(t, hub.Register(aliceClient))
	require.True(t, hub.Register(bobClient))
	_ = <-aliceClient.send
	_ = <-bobClient.send

	// 1. DM MESSAGE_CREATE delivered on user:{id} goes only to target user.
	dmFrame, err := MarshalFrame(EventMessageCreate, map[string]any{
		"id":      idgen.MustUUIDv7().String(),
		"guildId": nil,
		"content": "secret dm",
	})
	require.NoError(t, err)
	sub.dispatchMessage(ctx, userChannelPrefix+aliceID.String(), dmFrame)

	assert.Contains(t, string(<-aliceClient.send), `"secret dm"`)
	select {
	case unexpected := <-bobClient.send:
		t.Fatalf("bob received alice DM event: %s", string(unexpected))
	case <-time.After(30 * time.Millisecond):
	}

	// 2. Cross-instance GUILD_MEMBER_ADD delivered on user:{id} joins user once without duplicate fanout.
	guildID := idgen.MustUUIDv7()
	addFrame, err := MarshalFrame(EventGuildMemberAdd, map[string]any{
		"guildId": guildID.String(),
		"user": map[string]any{
			"id":       charlieID.String(),
			"username": "charlie",
		},
	})
	require.NoError(t, err)

	// Mismatched user ID on user:{alice} falls back to BroadcastToUser (no guild join).
	sub.dispatchMessage(ctx, userChannelPrefix+aliceID.String(), addFrame)
	assert.Contains(t, string(<-aliceClient.send), EventGuildMemberAdd)
	assert.Equal(t, 0, hub.Stats().Guilds)

	// Matching user ID triggers EnsureUserGuildJoined once and deduplicates repeat arrivals.
	aliceJoinFrame, err := MarshalFrame(EventGuildMemberAdd, map[string]any{
		"guildId": guildID.String(),
		"user": map[string]any{
			"id":       aliceID.String(),
			"username": "alice",
		},
	})
	require.NoError(t, err)

	sub.dispatchMessage(ctx, userChannelPrefix+aliceID.String(), aliceJoinFrame)
	assert.Contains(t, string(<-aliceClient.send), EventGuildMemberAdd)
	assert.Equal(t, 1, hub.Stats().Guilds)

	// Repeating the same event (e.g. from guild:{guildID} + user:{aliceID}) must not duplicate delivery.
	sub.dispatchMessage(ctx, userChannelPrefix+aliceID.String(), aliceJoinFrame)
	select {
	case dup := <-aliceClient.send:
		t.Fatalf("duplicate GUILD_MEMBER_ADD received: %s", string(dup))
	case <-time.After(30 * time.Millisecond):
	}
}

