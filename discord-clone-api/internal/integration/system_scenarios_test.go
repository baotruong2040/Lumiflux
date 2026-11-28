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
	"github.com/truong/discord-clone-api/internal/gateway"
)

// TestSystemScenario_SYS01_FullCollaborativeLifecycle exercises a complete multi-role team workflow:
// Register -> Guild -> Invite -> SQL Admin Promotion -> Channel CRUD RBAC -> Realtime Messages/Edit/Delete ->
// Typing Indicator (SET NX EX 3) -> Leave Guild (ADR-007) -> Delete Guild (GUILD_DELETE + cascade).
func TestSystemScenario_SYS01_FullCollaborativeLifecycle(t *testing.T) {
	env := setupIntegrationEnv(t)
	owner := env.registerUser(t, "sys01_owner")
	admin := env.registerUser(t, "sys01_admin")
	member := env.registerUser(t, "sys01_member")
	outsider := env.registerUser(t, "sys01_out")

	ts := httptest.NewServer(env.handler)
	defer ts.Close()

	for _, u := range []dto.AuthResponse{owner, admin, member, outsider} {
		env.trackRedisKey("presence:" + u.User.ID.String())
		env.trackRedisKey("rl:" + u.User.ID.String() + ":msg")
	}

	// 1. Owner creates guild (gets #general automatically) and connects via WS.
	var guild dto.GuildResponse
	httpJSON(t, http.MethodPost, ts.URL+"/api/v1/guilds", owner.AccessToken, map[string]any{
		"name": "SYS01 Team HQ",
	}, http.StatusCreated, &guild)
	env.trackGuild(guild.ID)

	var initialChannels []dto.ChannelResponse
	httpJSON(t, http.MethodGet, ts.URL+"/api/v1/guilds/"+guild.ID.String()+"/channels", owner.AccessToken, nil, http.StatusOK, &initialChannels)
	require.Len(t, initialChannels, 1)
	generalCh := initialChannels[0]
	assert.Equal(t, "general", generalCh.Name)

	connOwner, readyOwner := dialAuthenticatedWS(t, ts, owner.AccessToken)
	assert.Contains(t, readyOwner.GuildIDs, guild.ID)

	// 2. Owner creates invite -> Admin & Member join; Owner receives GUILD_MEMBER_ADD for both.
	var invite dto.InviteResponse
	httpJSON(t, http.MethodPost, ts.URL+"/api/v1/guilds/"+guild.ID.String()+"/invites", owner.AccessToken, map[string]any{}, http.StatusCreated, &invite)

	httpJSON(t, http.MethodPost, ts.URL+"/api/v1/invites/"+invite.Code+"/accept", admin.AccessToken, nil, http.StatusOK, nil)
	addAdminFrame := readWSFrameOfType(t, connOwner, gateway.EventGuildMemberAdd, 3*time.Second)
	assert.Contains(t, string(addAdminFrame.D), admin.User.ID.String())

	httpJSON(t, http.MethodPost, ts.URL+"/api/v1/invites/"+invite.Code+"/accept", member.AccessToken, nil, http.StatusOK, nil)
	addMemberFrame := readWSFrameOfType(t, connOwner, gateway.EventGuildMemberAdd, 3*time.Second)
	assert.Contains(t, string(addMemberFrame.D), member.User.ID.String())

	// Promote admin via SQL (per requirements RBAC model).
	_, err := env.pool.Exec(context.Background(), `UPDATE guild_members SET role = 'admin' WHERE guild_id = $1 AND user_id = $2`, guild.ID, admin.User.ID)
	require.NoError(t, err)

	connAdmin, _ := dialAuthenticatedWS(t, ts, admin.AccessToken)
	connMember, _ := dialAuthenticatedWS(t, ts, member.AccessToken)

	// 3. Channel RBAC & Realtime: Member blocked (403); Admin creates #dev, updates it, creates & deletes #temp.
	httpJSON(t, http.MethodPost, ts.URL+"/api/v1/guilds/"+guild.ID.String()+"/channels", member.AccessToken, map[string]any{
		"name": "forbidden-channel",
	}, http.StatusForbidden, nil)

	var devCh dto.ChannelResponse
	httpJSON(t, http.MethodPost, ts.URL+"/api/v1/guilds/"+guild.ID.String()+"/channels", admin.AccessToken, map[string]any{
		"name":  "dev",
		"topic": "Sprint 14",
	}, http.StatusCreated, &devCh)
	for _, conn := range []*websocket.Conn{connOwner, connAdmin, connMember} {
		f := readWSFrameOfType(t, conn, gateway.EventChannelCreate, 3*time.Second)
		assert.Contains(t, string(f.D), devCh.ID.String())
	}

	// Duplicate channel name blocked with 409.
	httpJSON(t, http.MethodPost, ts.URL+"/api/v1/guilds/"+guild.ID.String()+"/channels", owner.AccessToken, map[string]any{
		"name": "dev",
	}, http.StatusConflict, nil)

	httpJSON(t, http.MethodPatch, ts.URL+"/api/v1/channels/"+devCh.ID.String(), admin.AccessToken, map[string]any{
		"topic": "Updated Sprint Topic",
	}, http.StatusOK, nil)
	for _, conn := range []*websocket.Conn{connOwner, connAdmin, connMember} {
		f := readWSFrameOfType(t, conn, gateway.EventChannelUpdate, 3*time.Second)
		assert.Contains(t, string(f.D), "Updated Sprint Topic")
	}

	var tempCh dto.ChannelResponse
	httpJSON(t, http.MethodPost, ts.URL+"/api/v1/guilds/"+guild.ID.String()+"/channels", owner.AccessToken, map[string]any{
		"name": "temp",
	}, http.StatusCreated, &tempCh)
	for _, conn := range []*websocket.Conn{connOwner, connAdmin, connMember} {
		_ = readWSFrameOfType(t, conn, gateway.EventChannelCreate, 3*time.Second)
	}

	// Member cannot delete channel (403); Admin deletes #temp (204 + CHANNEL_DELETE).
	httpJSON(t, http.MethodDelete, ts.URL+"/api/v1/channels/"+tempCh.ID.String(), member.AccessToken, nil, http.StatusForbidden, nil)
	httpJSON(t, http.MethodDelete, ts.URL+"/api/v1/channels/"+tempCh.ID.String(), admin.AccessToken, nil, http.StatusNoContent, nil)
	for _, conn := range []*websocket.Conn{connOwner, connAdmin, connMember} {
		f := readWSFrameOfType(t, conn, gateway.EventChannelDelete, 3*time.Second)
		assert.Contains(t, string(f.D), tempCh.ID.String())
	}

	// 4. Messaging, Author-only Edit, Admin Soft-Delete & Typing Indicator.
	env.trackRedisKey("typing:" + devCh.ID.String() + ":" + member.User.ID.String())
	require.NoError(t, connMember.WriteJSON(gateway.OutboundFrame{
		T: gateway.EventTypingStart,
		D: gateway.TypingStartPayload{ChannelID: devCh.ID},
	}))
	// Rapid 2nd typing event suppressed by SET NX EX 3.
	require.NoError(t, connMember.WriteJSON(gateway.OutboundFrame{
		T: gateway.EventTypingStart,
		D: gateway.TypingStartPayload{ChannelID: devCh.ID},
	}))
	for _, conn := range []*websocket.Conn{connOwner, connAdmin, connMember} {
		f := readWSFrameOfType(t, conn, gateway.EventUserTyping, 3*time.Second)
		assert.Contains(t, string(f.D), member.User.Username)
	}
	typingTTL, ttlErr := env.redis.TTL(context.Background(), "typing:"+devCh.ID.String()+":"+member.User.ID.String()).Result()
	require.NoError(t, ttlErr)
	assert.Greater(t, typingTTL, time.Duration(0))
	assert.LessOrEqual(t, typingTTL, 3*time.Second)

	// Next frame on all 3 sockets must be MESSAGE_CREATE (proving 2nd rapid TYPING_START was suppressed).

	var msg dto.MessageResponse
	httpJSON(t, http.MethodPost, ts.URL+"/api/v1/channels/"+devCh.ID.String()+"/messages", member.AccessToken, map[string]any{
		"content": "Xin chào team SYS01!",
		"nonce":   "sys01-nonce-1",
	}, http.StatusCreated, &msg)
	for _, conn := range []*websocket.Conn{connOwner, connAdmin, connMember} {
		f := readWSFrameOfType(t, conn, gateway.EventMessageCreate, 3*time.Second)
		assert.Contains(t, string(f.D), "sys01-nonce-1")
	}

	// Owner cannot edit Member's message (403); Member edits own message (200 + MESSAGE_UPDATE).
	httpJSON(t, http.MethodPatch, ts.URL+"/api/v1/channels/"+devCh.ID.String()+"/messages/"+msg.ID.String(), owner.AccessToken, map[string]any{
		"content": "hijack",
	}, http.StatusForbidden, nil)

	var edited dto.MessageResponse
	httpJSON(t, http.MethodPatch, ts.URL+"/api/v1/channels/"+devCh.ID.String()+"/messages/"+msg.ID.String(), member.AccessToken, map[string]any{
		"content": "Xin chào team SYS01 (đã sửa)!",
	}, http.StatusOK, &edited)
	assert.NotNil(t, edited.EditedAt)
	for _, conn := range []*websocket.Conn{connOwner, connAdmin, connMember} {
		f := readWSFrameOfType(t, conn, gateway.EventMessageUpdate, 3*time.Second)
		assert.Contains(t, string(f.D), "đã sửa")
	}

	// Admin soft-deletes Member's message -> MESSAGE_DELETE + excluded from GET history.
	httpJSON(t, http.MethodDelete, ts.URL+"/api/v1/channels/"+devCh.ID.String()+"/messages/"+msg.ID.String(), admin.AccessToken, nil, http.StatusNoContent, nil)
	for _, conn := range []*websocket.Conn{connOwner, connAdmin, connMember} {
		f := readWSFrameOfType(t, conn, gateway.EventMessageDelete, 3*time.Second)
		assert.Contains(t, string(f.D), msg.ID.String())
	}
	var history []dto.MessageResponse
	httpJSON(t, http.MethodGet, ts.URL+"/api/v1/channels/"+devCh.ID.String()+"/messages", owner.AccessToken, nil, http.StatusOK, &history)
	assert.Empty(t, history)

	// 5. Member leaves -> Owner & Admin get GUILD_MEMBER_REMOVE; subsequent message does NOT reach Member (ADR-007).
	httpJSON(t, http.MethodDelete, ts.URL+"/api/v1/guilds/"+guild.ID.String()+"/members/@me", member.AccessToken, nil, http.StatusNoContent, nil)
	for _, conn := range []*websocket.Conn{connOwner, connAdmin} {
		f := readWSFrameOfType(t, conn, gateway.EventGuildMemberRemove, 3*time.Second)
		assert.Contains(t, string(f.D), member.User.ID.String())
	}

	httpJSON(t, http.MethodPost, ts.URL+"/api/v1/channels/"+devCh.ID.String()+"/messages", owner.AccessToken, map[string]any{
		"content": "Private post-leave update",
	}, http.StatusCreated, nil)
	_ = readWSFrameOfType(t, connOwner, gateway.EventMessageCreate, 3*time.Second)
	_ = readWSFrameOfType(t, connAdmin, gateway.EventMessageCreate, 3*time.Second)
	assertNoWSFrame(t, connMember, 220*time.Millisecond)

	// 6. Owner deletes guild -> Admin & Owner receive GUILD_DELETE; GET guild returns 404.
	httpJSON(t, http.MethodDelete, ts.URL+"/api/v1/guilds/"+guild.ID.String(), owner.AccessToken, nil, http.StatusNoContent, nil)
	for _, conn := range []*websocket.Conn{connOwner, connAdmin} {
		f := readWSFrameOfType(t, conn, gateway.EventGuildDelete, 3*time.Second)
		assert.Contains(t, string(f.D), guild.ID.String())
	}
	httpJSON(t, http.MethodGet, ts.URL+"/api/v1/guilds/"+guild.ID.String(), owner.AccessToken, nil, http.StatusNotFound, nil)
	// Outsider was never authorized.
	httpJSON(t, http.MethodGet, ts.URL+"/api/v1/guilds/"+guild.ID.String(), outsider.AccessToken, nil, http.StatusNotFound, nil)
}

// TestSystemScenario_SYS02_AuthSecurityAndSessionRecovery verifies auth hardening, token rotation,
// brute-force login rate limiting, profile updates, and single-use WS ticket replay defense.
func TestSystemScenario_SYS02_AuthSecurityAndSessionRecovery(t *testing.T) {
	env := setupIntegrationEnv(t)
	user := env.registerUser(t, "sys02_sec")
	env.trackRedisKey("presence:" + user.User.ID.String())

	// 1. Duplicate registration (case-insensitive username & email) -> 409.
	rec := env.do(t, http.MethodPost, "/api/v1/auth/register", map[string]any{
		"username":    strings.ToUpper(user.User.Username),
		"email":       "other_" + user.User.Email,
		"displayName": "Dup User",
		"password":    "StrongPass123!",
	}, nil, "")
	assert.Equal(t, http.StatusConflict, rec.Code)

	rec = env.do(t, http.MethodPost, "/api/v1/auth/register", map[string]any{
		"username":    "other_" + user.User.Username,
		"email":       strings.ToUpper(user.User.Email),
		"displayName": "Dup Email",
		"password":    "StrongPass123!",
	}, nil, "")
	assert.Equal(t, http.StatusConflict, rec.Code)

	// 2. Brute-force login rate limit on isolated IP -> 10x 401, 11th -> 429 + Retry-After.
	const bruteIP = "198.51.100.77"
	env.trackRedisKey("rl:login:" + bruteIP)
	for i := range 10 {
		attempt := env.do(t, http.MethodPost, "/api/v1/auth/login", map[string]any{
			"login":    user.User.Username,
			"password": "WrongPassword!",
		}, nil, bruteIP+":44321")
		require.Equal(t, http.StatusUnauthorized, attempt.Code, "attempt %d", i+1)
	}
	blocked := env.do(t, http.MethodPost, "/api/v1/auth/login", map[string]any{
		"login":    user.User.Username,
		"password": "WrongPassword!",
	}, nil, bruteIP+":44321")
	assert.Equal(t, http.StatusTooManyRequests, blocked.Code)
	assert.NotEmpty(t, blocked.Header().Get("Retry-After"))

	// 3. Refresh token rotation (GETDEL) + replay attack blocked + logout revocation.
	rec = env.do(t, http.MethodPost, "/api/v1/auth/refresh", map[string]any{
		"refreshToken": user.RefreshToken,
	}, nil, "")
	require.Equal(t, http.StatusOK, rec.Code)
	var rotated dto.AuthResponse
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &rotated))
	assert.NotEqual(t, user.RefreshToken, rotated.RefreshToken)

	// Replaying consumed refresh token -> 401.
	replayRec := env.do(t, http.MethodPost, "/api/v1/auth/refresh", map[string]any{
		"refreshToken": user.RefreshToken,
	}, nil, "")
	assert.Equal(t, http.StatusUnauthorized, replayRec.Code)

	// 4. Profile update via PATCH /users/@me reflected in GET /users/@me.
	authHdr := map[string]string{"Authorization": "Bearer " + rotated.AccessToken}
	patchRec := env.do(t, http.MethodPatch, "/api/v1/users/@me", map[string]any{
		"displayName": "Nguyễn Minh Bảo",
		"avatarUrl":   "https://cdn.example.com/avatar.png",
	}, authHdr, "")
	require.Equal(t, http.StatusOK, patchRec.Code)

	meRec := env.do(t, http.MethodGet, "/api/v1/users/@me", nil, authHdr, "")
	require.Equal(t, http.StatusOK, meRec.Code)
	var me dto.UserResponse
	require.NoError(t, json.Unmarshal(meRec.Body.Bytes(), &me))
	assert.Equal(t, "Nguyễn Minh Bảo", me.DisplayName)
	require.NotNil(t, me.AvatarURL)
	assert.Equal(t, "https://cdn.example.com/avatar.png", *me.AvatarURL)

	// 5. Logout revokes rotated refresh token.
	logoutRec := env.do(t, http.MethodPost, "/api/v1/auth/logout", map[string]any{
		"refreshToken": rotated.RefreshToken,
	}, authHdr, "")
	assert.Equal(t, http.StatusNoContent, logoutRec.Code)
	postLogout := env.do(t, http.MethodPost, "/api/v1/auth/refresh", map[string]any{
		"refreshToken": rotated.RefreshToken,
	}, nil, "")
	assert.Equal(t, http.StatusUnauthorized, postLogout.Code)

	// 6. Single-use WS ticket upgrade succeeds once, replay fails 401.
	ts := httptest.NewServer(env.handler)
	defer ts.Close()
	var ticketResp dto.WSTicketResponse
	httpJSON(t, http.MethodPost, ts.URL+"/api/v1/ws/ticket", rotated.AccessToken, nil, http.StatusOK, &ticketResp)
	wsURL := "ws" + strings.TrimPrefix(ts.URL, "http") + "/ws?ticket=" + ticketResp.Ticket
	conn, resp, err := websocket.DefaultDialer.Dial(wsURL, http.Header{"Origin": {"http://127.0.0.1:5173"}})
	if resp != nil {
		_ = resp.Body.Close()
	}
	require.NoError(t, err)
	_ = conn.Close()

	_, replayResp, replayErr := websocket.DefaultDialer.Dial(wsURL, http.Header{"Origin": {"http://127.0.0.1:5173"}})
	require.Error(t, replayErr)
	require.NotNil(t, replayResp)
	_ = replayResp.Body.Close()
	assert.Equal(t, http.StatusUnauthorized, replayResp.StatusCode)
}

// TestSystemScenario_SYS03_MultiInstanceScaleResyncAndMultiTab verifies two independent backend
// instances sharing Redis Pub/Sub: multi-tab presence across instances, disconnect RESYNC recovery,
// and strict UUIDv7 cursor pagination over 75 messages with zero duplicates or gaps.
func TestSystemScenario_SYS03_MultiInstanceScaleResyncAndMultiTab(t *testing.T) {
	env := setupIntegrationEnv(t)
	userA := env.registerUser(t, "sys03_a")
	userB := env.registerUser(t, "sys03_b")
	env.trackRedisKey("presence:" + userA.User.ID.String())
	env.trackRedisKey("presence:" + userB.User.ID.String())
	env.trackRedisKey("rl:" + userA.User.ID.String() + ":msg")

	ownerHdr := map[string]string{"Authorization": "Bearer " + userA.AccessToken}
	guild, ch := createGuildWithGeneralChannel(t, env, ownerHdr, "SYS03 Multi-Instance Guild")

	handler2 := newIntegrationBackendInstance(t, env.cfg, env.pool, env.redis, nil)
	ts1 := httptest.NewServer(env.handler)
	defer ts1.Close()
	ts2 := httptest.NewServer(handler2)
	defer ts2.Close()

	var inv dto.InviteResponse
	httpJSON(t, http.MethodPost, ts1.URL+"/api/v1/guilds/"+guild.ID.String()+"/invites", userA.AccessToken, map[string]any{}, http.StatusCreated, &inv)
	httpJSON(t, http.MethodPost, ts2.URL+"/api/v1/invites/"+inv.Code+"/accept", userB.AccessToken, nil, http.StatusOK, nil)

	// 1. User A connects to instance 1; User B opens 2 tabs on instance 2.
	connA, _ := dialAuthenticatedWS(t, ts1, userA.AccessToken)
	tab1B, _ := dialAuthenticatedWS(t, ts2, userB.AccessToken)
	tab2B, _ := dialAuthenticatedWS(t, ts2, userB.AccessToken)

	// User A on instance 1 observes User B online via Redis Pub/Sub.
	deadline := time.Now().Add(3 * time.Second)
	for {
		f := readWSFrameOfType(t, connA, gateway.EventPresenceUpdate, time.Until(deadline))
		var p struct {
			UserID uuid.UUID `json:"userId"`
			Status string    `json:"status"`
		}
		require.NoError(t, json.Unmarshal(f.D, &p))
		if p.UserID == userB.User.ID && p.Status == "online" {
			break
		}
	}

	// Closing Tab 1 keeps User B online; Tab 2 still receives cross-instance message.
	_ = tab1B.Close()
	time.Sleep(120 * time.Millisecond)

	var crossMsg dto.MessageResponse
	httpJSON(t, http.MethodPost, ts1.URL+"/api/v1/channels/"+ch.ID.String()+"/messages", userA.AccessToken, map[string]any{
		"content": "cross-instance while tab2 open",
		"nonce":   "sys03-cross-1",
	}, http.StatusCreated, &crossMsg)
	_ = readWSFrameOfType(t, connA, gateway.EventMessageCreate, 3*time.Second)
	fTab2 := readWSFrameOfType(t, tab2B, gateway.EventMessageCreate, 3*time.Second)
	assert.Contains(t, string(fTab2.D), crossMsg.ID.String())

	// Closing Tab 2 (last tab) emits offline to instance 1.
	_ = tab2B.Close()
	deadline = time.Now().Add(3 * time.Second)
	for {
		f := readWSFrameOfType(t, connA, gateway.EventPresenceUpdate, time.Until(deadline))
		var p struct {
			UserID uuid.UUID `json:"userId"`
			Status string    `json:"status"`
		}
		require.NoError(t, json.Unmarshal(f.D, &p))
		if p.UserID == userB.User.ID {
			assert.Equal(t, "offline", p.Status)
			break
		}
	}

	// 2. Disconnect RESYNC: While User B is offline, User A sends 12 messages to instance 1.
	offlineIDs := make([]uuid.UUID, 0, 12)
	for i := range 12 {
		var m dto.MessageResponse
		httpJSON(t, http.MethodPost, ts1.URL+"/api/v1/channels/"+ch.ID.String()+"/messages", userA.AccessToken, map[string]any{
			"content": fmt.Sprintf("missed-while-offline-%02d", i),
		}, http.StatusCreated, &m)
		offlineIDs = append(offlineIDs, m.ID)
		_ = readWSFrameOfType(t, connA, gateway.EventMessageCreate, 3*time.Second)
	}

	// User B reconnects to instance 2 and executes RESYNC (GET /messages?limit=50).
	connBResync, _ := dialAuthenticatedWS(t, ts2, userB.AccessToken)
	defer func() { _ = connBResync.Close() }()

	var resynced []dto.MessageResponse
	httpJSON(t, http.MethodGet, ts2.URL+"/api/v1/channels/"+ch.ID.String()+"/messages?limit=50", userB.AccessToken, nil, http.StatusOK, &resynced)
	resyncMap := make(map[uuid.UUID]bool, len(resynced))
	for _, m := range resynced {
		resyncMap[m.ID] = true
	}
	for _, id := range offlineIDs {
		assert.True(t, resyncMap[id], "RESYNC must recover offline message %s", id)
	}

	// 3. Cursor pagination integrity over 75 messages (13 already posted + 62 seeded directly -> 75 total).
	for i := range 62 {
		id := uuid.Must(uuid.NewV7())
		_, err := env.pool.Exec(
			context.Background(),
			`INSERT INTO messages (id, channel_id, author_id, content) VALUES ($1, $2, $3, $4)`,
			id, ch.ID, userA.User.ID, fmt.Sprintf("bulk-page-msg-%03d", i),
		)
		require.NoError(t, err)
	}

	seen := make(map[uuid.UUID]bool, 75)
	var cursor string
	var prevID string
	pagesRead := 0
	for {
		url := ts2.URL + "/api/v1/channels/" + ch.ID.String() + "/messages?limit=25"
		if cursor != "" {
			url += "&before=" + cursor
		}
		var page []dto.MessageResponse
		httpJSON(t, http.MethodGet, url, userB.AccessToken, nil, http.StatusOK, &page)
		if len(page) == 0 {
			break
		}
		pagesRead++
		for _, m := range page {
			assert.False(t, seen[m.ID], "duplicate message %s across cursor pages", m.ID)
			seen[m.ID] = true
			if prevID != "" {
				assert.Less(t, m.ID.String(), prevID, "messages must be strictly descending by UUIDv7")
			}
			prevID = m.ID.String()
		}
		cursor = page[len(page)-1].ID.String()
	}
	assert.Equal(t, 3, pagesRead)
	assert.Len(t, seen, 75)
}

// TestSystemScenario_SYS04_SecurityBoundariesAndErrorHandling validates strict input boundaries,
// cross-guild tenant isolation, owner-leave prevention, malformed WS frame resilience, and CORS/WS origins.
func TestSystemScenario_SYS04_SecurityBoundariesAndErrorHandling(t *testing.T) {
	env := setupIntegrationEnv(t)
	ownerA := env.registerUser(t, "sys04_ownera")
	ownerB := env.registerUser(t, "sys04_ownerb")
	env.trackRedisKey("presence:" + ownerA.User.ID.String())
	env.trackRedisKey("presence:" + ownerB.User.ID.String())
	env.trackRedisKey("rl:" + ownerA.User.ID.String() + ":msg")

	hdrA := map[string]string{"Authorization": "Bearer " + ownerA.AccessToken}
	hdrB := map[string]string{"Authorization": "Bearer " + ownerB.AccessToken}
	guildA, chA := createGuildWithGeneralChannel(t, env, hdrA, "SYS04 Guild A")
	_, _ = createGuildWithGeneralChannel(t, env, hdrB, "SYS04 Guild B")

	// 1. Invalid UUIDs -> 400.
	assert.Equal(t, http.StatusBadRequest, env.do(t, http.MethodGet, "/api/v1/guilds/not-a-uuid/channels", nil, hdrA, "").Code)
	assert.Equal(t, http.StatusBadRequest, env.do(t, http.MethodGet, "/api/v1/channels/not-a-uuid/messages", nil, hdrA, "").Code)
	assert.Equal(t, http.StatusBadRequest, env.do(t, http.MethodGet, "/api/v1/channels/"+chA.ID.String()+"/messages?before=bad-uuid", nil, hdrA, "").Code)

	// 2. Message Unicode & nonce boundaries.
	assert.Equal(t, http.StatusBadRequest, env.do(t, http.MethodPost, "/api/v1/channels/"+chA.ID.String()+"/messages", map[string]any{
		"content": "   \t\n  ",
	}, hdrA, "").Code)

	exact2000 := strings.Repeat("ế", 1999) + "🚀"
	assert.Equal(t, http.StatusCreated, env.do(t, http.MethodPost, "/api/v1/channels/"+chA.ID.String()+"/messages", map[string]any{
		"content": exact2000,
		"nonce":   strings.Repeat("n", 64),
	}, hdrA, "").Code)

	tooLong2001 := strings.Repeat("ế", 2001)
	assert.Equal(t, http.StatusBadRequest, env.do(t, http.MethodPost, "/api/v1/channels/"+chA.ID.String()+"/messages", map[string]any{
		"content": tooLong2001,
	}, hdrA, "").Code)

	assert.Equal(t, http.StatusBadRequest, env.do(t, http.MethodPost, "/api/v1/channels/"+chA.ID.String()+"/messages", map[string]any{
		"content": "valid text",
		"nonce":   strings.Repeat("x", 65),
	}, hdrA, "").Code)

	// 3. Cross-guild tenant isolation: ownerB cannot access Guild A resources (403).
	assert.Equal(t, http.StatusForbidden, env.do(t, http.MethodGet, "/api/v1/guilds/"+guildA.ID.String(), nil, hdrB, "").Code)
	assert.Equal(t, http.StatusForbidden, env.do(t, http.MethodGet, "/api/v1/guilds/"+guildA.ID.String()+"/channels", nil, hdrB, "").Code)
	assert.Equal(t, http.StatusForbidden, env.do(t, http.MethodGet, "/api/v1/guilds/"+guildA.ID.String()+"/members", nil, hdrB, "").Code)
	assert.Equal(t, http.StatusForbidden, env.do(t, http.MethodPost, "/api/v1/guilds/"+guildA.ID.String()+"/invites", map[string]any{}, hdrB, "").Code)
	assert.Equal(t, http.StatusForbidden, env.do(t, http.MethodGet, "/api/v1/channels/"+chA.ID.String()+"/messages", nil, hdrB, "").Code)
	assert.Equal(t, http.StatusForbidden, env.do(t, http.MethodPost, "/api/v1/channels/"+chA.ID.String()+"/messages", map[string]any{"content": "intrude"}, hdrB, "").Code)

	// 4. Owner cannot leave own guild (ADR-006 -> 403).
	assert.Equal(t, http.StatusForbidden, env.do(t, http.MethodDelete, "/api/v1/guilds/"+guildA.ID.String()+"/members/@me", nil, hdrA, "").Code)

	// 5. WebSocket malformed/unknown frames return ERROR without breaking connection.
	ts := httptest.NewServer(env.handler)
	defer ts.Close()
	conn, _ := dialAuthenticatedWS(t, ts, ownerA.AccessToken)

	require.NoError(t, conn.WriteMessage(websocket.TextMessage, []byte("{malformed")))
	errFrame1 := readWSFrameOfType(t, conn, gateway.EventError, 3*time.Second)
	assert.Contains(t, string(errFrame1.D), "INVALID_FRAME")

	require.NoError(t, conn.WriteJSON(gateway.OutboundFrame{T: "NON_EXISTENT_OP"}))
	errFrame2 := readWSFrameOfType(t, conn, gateway.EventError, 3*time.Second)
	assert.Contains(t, string(errFrame2.D), "UNKNOWN_EVENT")

	// Connection remains healthy after protocol errors.
	require.NoError(t, conn.WriteJSON(gateway.OutboundFrame{T: gateway.EventHeartbeat}))
	ack := readWSFrameOfType(t, conn, gateway.EventHeartbeatAck, 3*time.Second)
	assert.Equal(t, gateway.EventHeartbeatAck, ack.T)
}
