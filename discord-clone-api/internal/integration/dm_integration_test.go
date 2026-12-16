package integration

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"github.com/truong/discord-clone-api/internal/controller/dto"
	"github.com/truong/discord-clone-api/internal/gateway"
)

func TestIntegration_DirectMessagesAndDynamicPubSub(t *testing.T) {
	env := setupIntegrationEnv(t)
	ctx := context.Background()

	alice := env.registerUser(t, "dm_alice")
	bob := env.registerUser(t, "dm_bob")
	charlie := env.registerUser(t, "dm_charlie")

	aliceHdr := map[string]string{"Authorization": "Bearer " + alice.AccessToken}
	bobHdr := map[string]string{"Authorization": "Bearer " + bob.AccessToken}
	charlieHdr := map[string]string{"Authorization": "Bearer " + charlie.AccessToken}

	// 1. GET /users/search excludes caller and discovers recipient.
	rec := env.do(t, http.MethodGet, "/api/v1/users/search?q="+bob.User.Username, nil, aliceHdr, "")
	require.Equal(t, http.StatusOK, rec.Code)
	var users []dto.PublicUserResponse
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &users))
	require.Len(t, users, 1)
	assert.Equal(t, bob.User.ID, users[0].ID)

	// 2. POST /dms creates 1-1 DM thread once and returns existing thread on repeat from peer.
	rec = env.do(t, http.MethodPost, "/api/v1/dms", dto.OpenDMRequest{
		RecipientID: bob.User.ID,
	}, aliceHdr, "")
	require.Equal(t, http.StatusCreated, rec.Code)
	var dm dto.DMChannelResponse
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &dm))
	t.Cleanup(func() {
		_, _ = env.pool.Exec(context.Background(), `DELETE FROM channels WHERE id = $1`, dm.ID)
	})
	assert.Equal(t, bob.User.ID, dm.Peer.ID)

	rec = env.do(t, http.MethodPost, "/api/v1/dms", dto.OpenDMRequest{
		RecipientID: alice.User.ID,
	}, bobHdr, "")
	require.Equal(t, http.StatusOK, rec.Code)
	var dmRepeat dto.DMChannelResponse
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &dmRepeat))
	assert.Equal(t, dm.ID, dmRepeat.ID)

	// 3. Spin up real HTTP/WS test server & check dynamic Redis Pub/Sub NUMSUB 0 -> 1 -> 0.
	ts := httptest.NewServer(env.handler)
	defer ts.Close()

	aliceUserChannel := "user:" + alice.User.ID.String()
	bobUserChannel := "user:" + bob.User.ID.String()

	numSubBefore, err := env.redis.PubSubNumSub(ctx, bobUserChannel).Result()
	require.NoError(t, err)
	assert.Equal(t, int64(0), numSubBefore[bobUserChannel])

	aliceWS, _ := dialAuthenticatedWS(t, ts, alice.AccessToken)
	bobWS, _ := dialAuthenticatedWS(t, ts, bob.AccessToken)

	numSubDuring, err := env.redis.PubSubNumSub(ctx, aliceUserChannel, bobUserChannel).Result()
	require.NoError(t, err)
	assert.GreaterOrEqual(t, numSubDuring[aliceUserChannel], int64(1))
	assert.GreaterOrEqual(t, numSubDuring[bobUserChannel], int64(1))

	// 4. Alice sends a DM message -> delivered in realtime via user:{id} to both Alice and Bob.
	rec = env.do(t, http.MethodPost, "/api/v1/channels/"+dm.ID.String()+"/messages", dto.SendMessageRequest{
		Content: "Dynamic pubsub DM hello",
	}, aliceHdr, "")
	require.Equal(t, http.StatusCreated, rec.Code)

	aliceFrame := readWSFrameOfType(t, aliceWS, gateway.EventMessageCreate, 3*time.Second)
	assert.Contains(t, string(aliceFrame.D), "Dynamic pubsub DM hello")

	bobFrame := readWSFrameOfType(t, bobWS, gateway.EventMessageCreate, 3*time.Second)
	assert.Contains(t, string(bobFrame.D), "Dynamic pubsub DM hello")

	// 5. Charlie (3rd party) cannot list or send in Alice<->Bob DM.
	assert.Equal(t, http.StatusForbidden, env.do(t, http.MethodGet, "/api/v1/channels/"+dm.ID.String()+"/messages", nil, charlieHdr, "").Code)
	assert.Equal(t, http.StatusForbidden, env.do(t, http.MethodPost, "/api/v1/channels/"+dm.ID.String()+"/messages", dto.SendMessageRequest{
		Content: "Forbidden DM",
	}, charlieHdr, "").Code)

	// 6. Disconnecting Bob drops user:{bob} Redis Pub/Sub subscription asynchronously.
	require.NoError(t, bobWS.Close())
	require.Eventually(t, func() bool {
		counts, subErr := env.redis.PubSubNumSub(ctx, bobUserChannel).Result()
		if subErr != nil {
			return false
		}
		return counts[bobUserChannel] == 0
	}, 3*time.Second, 25*time.Millisecond)
}
