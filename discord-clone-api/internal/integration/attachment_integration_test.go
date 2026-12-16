package integration

import (
	"bytes"
	"context"
	"encoding/json"
	"image"
	"image/color"
	"image/png"
	"io"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"github.com/truong/discord-clone-api/internal/controller/dto"
	"github.com/truong/discord-clone-api/internal/gateway"
)

func buildIntegrationTestPNG(w, h int) []byte {
	img := image.NewRGBA(image.Rect(0, 0, w, h))
	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			img.Set(x, y, color.RGBA{R: 56, G: 189, B: 248, A: 255})
		}
	}
	var buf bytes.Buffer
	_ = png.Encode(&buf, img)
	return buf.Bytes()
}

func TestIntegration_AttachmentsMinIOAndWebSocket(t *testing.T) {
	env := setupIntegrationEnv(t)

	owner := env.registerUser(t, "att_owner")
	member := env.registerUser(t, "att_member")
	ownerHdr := map[string]string{"Authorization": "Bearer " + owner.AccessToken}
	memberHdr := map[string]string{"Authorization": "Bearer " + member.AccessToken}

	// Create guild + invite member + get #general
	rec := env.do(t, http.MethodPost, "/api/v1/guilds", dto.CreateGuildRequest{Name: "Attachments Integration Guild"}, ownerHdr, "")
	require.Equal(t, http.StatusCreated, rec.Code)
	var guild dto.GuildResponse
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &guild))
	env.trackGuild(guild.ID)

	rec = env.do(t, http.MethodPost, "/api/v1/guilds/"+guild.ID.String()+"/invites", nil, ownerHdr, "")
	require.Equal(t, http.StatusCreated, rec.Code)
	var inv dto.InviteResponse
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &inv))
	require.Equal(t, http.StatusOK, env.do(t, http.MethodPost, "/api/v1/invites/"+inv.Code+"/accept", nil, memberHdr, "").Code)

	rec = env.do(t, http.MethodGet, "/api/v1/guilds/"+guild.ID.String()+"/channels", nil, ownerHdr, "")
	require.Equal(t, http.StatusOK, rec.Code)
	var channels []dto.ChannelResponse
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &channels))
	channelID := channels[0].ID

	// Connect member WebSocket
	ts := httptest.NewServer(env.handler)
	defer ts.Close()
	memberWS, _ := dialAuthenticatedWS(t, ts, member.AccessToken)

	// Upload real PNG multipart payload
	pngBytes := buildIntegrationTestPNG(16, 10)
	var body bytes.Buffer
	writer := multipart.NewWriter(&body)
	part, err := writer.CreateFormFile("file", "demo.png")
	require.NoError(t, err)
	_, err = part.Write(pngBytes)
	require.NoError(t, err)
	require.NoError(t, writer.Close())

	uploadReq, err := http.NewRequest(http.MethodPost, ts.URL+"/api/v1/channels/"+channelID.String()+"/attachments", &body)
	require.NoError(t, err)
	uploadReq.Header.Set("Authorization", "Bearer "+owner.AccessToken)
	uploadReq.Header.Set("Content-Type", writer.FormDataContentType())

	uploadResp, err := http.DefaultClient.Do(uploadReq)
	require.NoError(t, err)
	defer func() { _ = uploadResp.Body.Close() }()
	require.Equal(t, http.StatusCreated, uploadResp.StatusCode)

	var att dto.AttachmentResponse
	require.NoError(t, json.NewDecoder(uploadResp.Body).Decode(&att))
	assert.Equal(t, "image/png", att.ContentType)
	assert.Equal(t, "demo.png", att.Filename)
	require.NotNil(t, att.Width)
	assert.Equal(t, 16, *att.Width)

	// Send image-only message (empty content + attachmentIds) -> WS event carries attachments
	rec = env.do(t, http.MethodPost, "/api/v1/channels/"+channelID.String()+"/messages", dto.SendMessageRequest{
		Content:       "",
		AttachmentIDs: []uuid.UUID{att.ID},
	}, ownerHdr, "")
	if rec.Code != http.StatusCreated {
		t.Fatalf("unexpected send status %d: %s", rec.Code, rec.Body.String())
	}

	wsFrame := readWSFrameOfType(t, memberWS, gateway.EventMessageCreate, 3*time.Second)
	assert.Contains(t, string(wsFrame.D), att.ID.String())
	assert.Contains(t, string(wsFrame.D), "/content")

	// Reload messages and verify attachment hydration
	rec = env.do(t, http.MethodGet, "/api/v1/channels/"+channelID.String()+"/messages", nil, memberHdr, "")
	require.Equal(t, http.StatusOK, rec.Code)
	var listed []dto.MessageResponse
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &listed))
	require.Len(t, listed, 1)
	require.Len(t, listed[0].Attachments, 1)
	assert.Equal(t, att.ID, listed[0].Attachments[0].ID)

	// Fetch content URL and confirm bytes match + security headers present
	contentResp, err := http.Get(ts.URL + att.URL)
	require.NoError(t, err)
	defer func() { _ = contentResp.Body.Close() }()
	require.Equal(t, http.StatusOK, contentResp.StatusCode)
	assert.Equal(t, "nosniff", contentResp.Header.Get("X-Content-Type-Options"))
	assert.Equal(t, "default-src 'none'", contentResp.Header.Get("Content-Security-Policy"))
	downloaded, err := io.ReadAll(contentResp.Body)
	require.NoError(t, err)
	assert.Equal(t, pngBytes, downloaded)

	// Clean up storage row explicitly if needed (cascade removes message_attachments on guild delete too)
	_, _ = env.pool.Exec(context.Background(), `DELETE FROM message_attachments WHERE id = $1`, att.ID)
}
