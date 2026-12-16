package integration

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/gorilla/websocket"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"github.com/truong/discord-clone-api/internal/controller/dto"
	"github.com/truong/discord-clone-api/internal/domain"
	"github.com/truong/discord-clone-api/internal/gateway"
	"github.com/truong/discord-clone-api/internal/repository/redisstore"
)

func registerIntegrationUser(t *testing.T, env *testEnv, prefix string) dto.AuthResponse {
	t.Helper()
	rec := env.do(t, http.MethodPost, "/api/v1/auth/register", dto.RegisterRequest{
		Username:    prefix,
		Email:       prefix + "@example.com",
		DisplayName: prefix,
		Password:    "StrongPass123!",
	}, nil, "")
	require.Equal(t, http.StatusCreated, rec.Code)

	var res dto.AuthResponse
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &res))
	env.trackUser(res.User.ID)
	env.trackRedisKey("refresh:" + env.jwtMgr.HashRefreshToken(res.RefreshToken))
	env.trackRedisKey("voice:user:" + res.User.ID.String())
	return res
}

func dialIntegrationWS(t *testing.T, env *testEnv, srvURL, token string) (*websocket.Conn, gateway.ReadyPayload) {
	t.Helper()
	rec := env.do(t, http.MethodPost, "/api/v1/ws/ticket", nil, map[string]string{
		"Authorization": "Bearer " + token,
	}, "")
	require.Equal(t, http.StatusOK, rec.Code)
	var ticketResp dto.WSTicketResponse
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &ticketResp))

	wsURL := "ws" + strings.TrimPrefix(srvURL, "http") + "/ws?ticket=" + ticketResp.Ticket
	conn, resp, err := websocket.DefaultDialer.Dial(wsURL, http.Header{"Origin": {"http://localhost:5173"}})
	if resp != nil {
		_ = resp.Body.Close()
	}
	require.NoError(t, err)

	frame := waitIntegrationWSEvent(t, conn, gateway.EventReady, nil)
	var ready gateway.ReadyPayload
	require.NoError(t, json.Unmarshal(frame.D, &ready))
	return conn, ready
}

func waitIntegrationWSEvent(
	t *testing.T,
	conn *websocket.Conn,
	eventType string,
	match func(json.RawMessage) bool,
) gateway.InboundFrame {
	t.Helper()
	deadline := time.Now().Add(4 * time.Second)
	for {
		_ = conn.SetReadDeadline(deadline)
		_, raw, err := conn.ReadMessage()
		require.NoError(t, err, "timed out waiting for event %s", eventType)
		var frame gateway.InboundFrame
		require.NoError(t, json.Unmarshal(raw, &frame))
		if frame.T != eventType {
			continue
		}
		if match == nil || match(frame.D) {
			return frame
		}
	}
}

func TestIntegration_VoiceChannelSignalingAndSessionSafety(t *testing.T) {
	env := setupIntegrationEnv(t)
	suf := uniqueSuffix()

	alice := registerIntegrationUser(t, env, "va_"+suf)
	bob := registerIntegrationUser(t, env, "vb_"+suf)
	charlie := registerIntegrationUser(t, env, "vc_"+suf)

	aliceHdr := map[string]string{"Authorization": "Bearer " + alice.AccessToken}
	bobHdr := map[string]string{"Authorization": "Bearer " + bob.AccessToken}
	charlieHdr := map[string]string{"Authorization": "Bearer " + charlie.AccessToken}

	// Create guild and invite Bob.
	rec := env.do(t, http.MethodPost, "/api/v1/guilds", dto.CreateGuildRequest{Name: "Voice Integ " + suf}, aliceHdr, "")
	require.Equal(t, http.StatusCreated, rec.Code)
	var guild dto.GuildResponse
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &guild))
	env.trackGuild(guild.ID)
	env.trackRedisKey("voice:guild:" + guild.ID.String())

	rec = env.do(t, http.MethodPost, "/api/v1/guilds/"+guild.ID.String()+"/invites", nil, aliceHdr, "")
	require.Equal(t, http.StatusCreated, rec.Code)
	var inv dto.InviteResponse
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &inv))

	rec = env.do(t, http.MethodPost, "/api/v1/invites/"+inv.Code+"/accept", nil, bobHdr, "")
	require.Equal(t, http.StatusOK, rec.Code)

	// Create a voice channel (type=1).
	voiceType := domain.ChannelTypeVoice
	rec = env.do(t, http.MethodPost, "/api/v1/guilds/"+guild.ID.String()+"/channels", dto.CreateChannelRequest{
		Name: "stage-audio",
		Type: &voiceType,
	}, aliceHdr, "")
	require.Equal(t, http.StatusCreated, rec.Code)
	var voiceCh dto.ChannelResponse
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &voiceCh))
	assert.Equal(t, domain.ChannelTypeVoice, voiceCh.Type)
	env.trackRedisKey("voice:channel:" + voiceCh.ID.String())

	// Sending text messages inside a voice channel is rejected cleanly.
	rec = env.do(t, http.MethodPost, "/api/v1/channels/"+voiceCh.ID.String()+"/messages", dto.SendMessageRequest{
		Content: "should fail in voice channel",
	}, aliceHdr, "")
	assert.Equal(t, http.StatusBadRequest, rec.Code)

	srv := httptest.NewServer(env.handler)
	defer srv.Close()

	// Connect Alice Tab 1 (A1), Alice Tab 2 (A2), and Bob (B1).
	connA1, readyA1 := dialIntegrationWS(t, env, srv.URL, alice.AccessToken)
	defer func() { _ = connA1.Close() }()
	connA2, readyA2 := dialIntegrationWS(t, env, srv.URL, alice.AccessToken)
	defer func() { _ = connA2.Close() }()
	connB1, readyB1 := dialIntegrationWS(t, env, srv.URL, bob.AccessToken)
	defer func() { _ = connB1.Close() }()

	assert.NotEqual(t, uuid.Nil, readyA1.SessionID)
	assert.NotEqual(t, readyA1.SessionID, readyA2.SessionID)
	assert.NotEqual(t, uuid.Nil, readyB1.SessionID)

	// Alice A1 joins voice channel.
	require.NoError(t, connA1.WriteJSON(map[string]any{
		"t": gateway.EventVoiceJoin,
		"d": map[string]any{"channelId": voiceCh.ID, "selfMute": false, "selfDeaf": false},
	}))
	joinedA := waitIntegrationWSEvent(t, connA1, gateway.EventVoiceJoined, nil)
	var joinResA domain.VoiceJoinResult
	require.NoError(t, json.Unmarshal(joinedA.D, &joinResA))
	assert.Equal(t, voiceCh.ID, joinResA.ChannelID)
	assert.Equal(t, readyA1.SessionID, joinResA.SessionID)
	assert.NotEmpty(t, joinResA.ICEServers)
	assert.Len(t, joinResA.Participants, 1)

	waitIntegrationWSEvent(t, connB1, gateway.EventVoiceStateUpdate, func(raw json.RawMessage) bool {
		return strings.Contains(string(raw), alice.User.ID.String())
	})

	// Bob B1 joins voice channel.
	require.NoError(t, connB1.WriteJSON(map[string]any{
		"t": gateway.EventVoiceJoin,
		"d": map[string]any{"channelId": voiceCh.ID, "selfMute": true, "selfDeaf": false},
	}))
	joinedB := waitIntegrationWSEvent(t, connB1, gateway.EventVoiceJoined, nil)
	var joinResB domain.VoiceJoinResult
	require.NoError(t, json.Unmarshal(joinedB.D, &joinResB))
	assert.Len(t, joinResB.Participants, 2)

	waitIntegrationWSEvent(t, connA1, gateway.EventVoiceStateUpdate, func(raw json.RawMessage) bool {
		return strings.Contains(string(raw), bob.User.ID.String())
	})

	// Relay ~16 KiB SDP offer from A1 to B1 and answer back.
	largeOffer := strings.Repeat("a=fmtp:111 minptime=10;useinbandfec=1\r\n", 450)
	require.NoError(t, connA1.WriteJSON(map[string]any{
		"t": gateway.EventVoiceSignal,
		"d": map[string]any{
			"channelId":    voiceCh.ID,
			"targetUserId": bob.User.ID,
			"type":         "offer",
			"sdp":          largeOffer,
		},
	}))
	sigToBob := waitIntegrationWSEvent(t, connB1, gateway.EventVoiceSignal, nil)
	var relayedOffer domain.VoiceSignal
	require.NoError(t, json.Unmarshal(sigToBob.D, &relayedOffer))
	assert.Equal(t, alice.User.ID, relayedOffer.FromUserID)
	assert.Equal(t, readyB1.SessionID, relayedOffer.ToSessionID)
	require.NotNil(t, relayedOffer.SDP)
	assert.Equal(t, largeOffer, *relayedOffer.SDP)

	answerSDP := "v=0\r\no=- 456 2 IN IP4 127.0.0.1\r\n"
	require.NoError(t, connB1.WriteJSON(map[string]any{
		"t": gateway.EventVoiceSignal,
		"d": map[string]any{
			"channelId":    voiceCh.ID,
			"targetUserId": alice.User.ID,
			"type":         "answer",
			"sdp":          answerSDP,
		},
	}))
	sigToAlice := waitIntegrationWSEvent(t, connA1, gateway.EventVoiceSignal, nil)
	var relayedAnswer domain.VoiceSignal
	require.NoError(t, json.Unmarshal(sigToAlice.D, &relayedAnswer))
	assert.Equal(t, bob.User.ID, relayedAnswer.FromUserID)
	assert.Equal(t, readyA1.SessionID, relayedAnswer.ToSessionID)

	// Speaking indicator reaches Bob.
	require.NoError(t, connA1.WriteJSON(map[string]any{
		"t": gateway.EventVoiceSpeaking,
		"d": map[string]any{"channelId": voiceCh.ID, "speaking": true},
	}))
	spkFrame := waitIntegrationWSEvent(t, connB1, gateway.EventVoiceSpeaking, nil)
	assert.Contains(t, string(spkFrame.D), `"speaking":true`)

	// REST GET /guilds/:guildId/voice-states returns 2 participants for Bob and 403 for Charlie.
	rec = env.do(t, http.MethodGet, "/api/v1/guilds/"+guild.ID.String()+"/voice-states", nil, bobHdr, "")
	require.Equal(t, http.StatusOK, rec.Code)
	var vsResp dto.GuildVoiceStatesResponse
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &vsResp))
	assert.Len(t, vsResp.States, 2)
	assert.NotEmpty(t, vsResp.ICEServers)

	rec = env.do(t, http.MethodGet, "/api/v1/guilds/"+guild.ID.String()+"/voice-states", nil, charlieHdr, "")
	assert.Equal(t, http.StatusForbidden, rec.Code)

	// Closing Alice's passive Tab A2 preserves A1's voice occupancy.
	require.NoError(t, connA2.Close())
	time.Sleep(100 * time.Millisecond)
	rec = env.do(t, http.MethodGet, "/api/v1/guilds/"+guild.ID.String()+"/voice-states", nil, bobHdr, "")
	require.Equal(t, http.StatusOK, rec.Code)
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &vsResp))
	assert.Len(t, vsResp.States, 2)

	// Closing Alice's voice-owning Tab A1 evicts Alice and notifies Bob.
	require.NoError(t, connA1.Close())
	waitIntegrationWSEvent(t, connB1, gateway.EventVoiceStateUpdate, func(raw json.RawMessage) bool {
		s := string(raw)
		return strings.Contains(s, alice.User.ID.String()) && strings.Contains(s, `"channelId":null`)
	})

	// Deleting voice channel evicts Bob cleanly.
	rec = env.do(t, http.MethodDelete, "/api/v1/channels/"+voiceCh.ID.String(), nil, aliceHdr, "")
	require.Equal(t, http.StatusNoContent, rec.Code)
	waitIntegrationWSEvent(t, connB1, gateway.EventVoiceStateUpdate, func(raw json.RawMessage) bool {
		s := string(raw)
		return strings.Contains(s, bob.User.ID.String()) && strings.Contains(s, `"channelId":null`)
	})

	// Create second voice channel, Bob joins, then Bob leaves guild -> voice state removed.
	rec = env.do(t, http.MethodPost, "/api/v1/guilds/"+guild.ID.String()+"/channels", dto.CreateChannelRequest{
		Name: "stage-two",
		Type: &voiceType,
	}, aliceHdr, "")
	require.Equal(t, http.StatusCreated, rec.Code)
	var voiceCh2 dto.ChannelResponse
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &voiceCh2))
	env.trackRedisKey("voice:channel:" + voiceCh2.ID.String())

	require.NoError(t, connB1.WriteJSON(map[string]any{
		"t": gateway.EventVoiceJoin,
		"d": map[string]any{"channelId": voiceCh2.ID},
	}))
	waitIntegrationWSEvent(t, connB1, gateway.EventVoiceJoined, nil)

	rec = env.do(t, http.MethodDelete, "/api/v1/guilds/"+guild.ID.String()+"/members/@me", nil, bobHdr, "")
	require.Equal(t, http.StatusNoContent, rec.Code)

	rec = env.do(t, http.MethodGet, "/api/v1/guilds/"+guild.ID.String()+"/voice-states", nil, aliceHdr, "")
	require.Equal(t, http.StatusOK, rec.Code)
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &vsResp))
	assert.Empty(t, vsResp.States)
}

func TestIntegration_VoiceStoreTTLExpirationAndLazyCleanup(t *testing.T) {
	env := setupIntegrationEnv(t)
	ctx := context.Background()
	store := redisstore.NewVoiceStore(env.redis)

	guildID := uuid.New()
	channelID := uuid.New()
	userID := uuid.New()
	sessionID := uuid.New()
	env.trackRedisKey("voice:user:" + userID.String())
	env.trackRedisKey("voice:guild:" + guildID.String())
	env.trackRedisKey("voice:channel:" + channelID.String())

	_, err := store.SetUserState(ctx, domain.VoiceState{
		GuildID:     guildID,
		ChannelID:   channelID,
		UserID:      userID,
		SessionID:   sessionID,
		Username:    "ttl_user",
		DisplayName: "TTL User",
		JoinedAt:    time.Now().UTC(),
	}, 1*time.Second)
	require.NoError(t, err)

	require.NoError(t, store.RefreshUserStateTTL(ctx, domain.VoiceState{
		GuildID:   guildID,
		ChannelID: channelID,
		UserID:    userID,
		SessionID: sessionID,
	}, 1*time.Second))

	states, err := store.ListByGuild(ctx, guildID)
	require.NoError(t, err)
	require.Len(t, states, 1)

	require.Eventually(t, func() bool {
		st, gErr := store.GetUserState(ctx, userID)
		return gErr == nil && st == nil
	}, 3*time.Second, 50*time.Millisecond)

	// Listing after TTL expiry lazily prunes index sets.
	guildStates, err := store.ListByGuild(ctx, guildID)
	require.NoError(t, err)
	assert.Empty(t, guildStates)

	channelStates, err := store.ListByChannel(ctx, channelID)
	require.NoError(t, err)
	assert.Empty(t, channelStates)

	remCount, err := env.redis.SCard(ctx, fmt.Sprintf("voice:guild:%s", guildID.String())).Result()
	require.NoError(t, err)
	assert.Equal(t, int64(0), remCount)
}
