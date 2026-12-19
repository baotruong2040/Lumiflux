package service

import (
	"bytes"
	"context"
	"image"
	"image/color"
	"image/png"
	"io"
	"sort"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"github.com/truong/discord-clone-api/internal/domain"
	"github.com/truong/discord-clone-api/internal/storage"
	"github.com/truong/discord-clone-api/pkg/idgen"
)

type stubAttachmentRepo struct {
	mu          sync.RWMutex
	attachments map[uuid.UUID]domain.Attachment
}

func newStubAttachmentRepo() *stubAttachmentRepo {
	return &stubAttachmentRepo{
		attachments: make(map[uuid.UUID]domain.Attachment),
	}
}

func (r *stubAttachmentRepo) Create(_ context.Context, att *domain.Attachment) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	att.CreatedAt = time.Now().UTC()
	r.attachments[att.ID] = *att
	return nil
}

func (r *stubAttachmentRepo) GetByID(_ context.Context, attachmentID uuid.UUID) (*domain.Attachment, error) {
	r.mu.RLock()
	defer r.mu.RUnlock()
	att, ok := r.attachments[attachmentID]
	if !ok {
		return nil, domain.NewError(domain.ErrNotFound, "ATTACHMENT_NOT_FOUND", "attachment not found")
	}
	cp := att
	return &cp, nil
}

func (r *stubAttachmentRepo) GetByIDs(_ context.Context, ids []uuid.UUID) ([]domain.Attachment, error) {
	r.mu.RLock()
	defer r.mu.RUnlock()
	out := make([]domain.Attachment, 0, len(ids))
	for _, id := range ids {
		if att, ok := r.attachments[id]; ok {
			out = append(out, att)
		}
	}
	sort.Slice(out, func(i, j int) bool {
		return out[i].CreatedAt.Before(out[j].CreatedAt)
	})
	return out, nil
}

func (r *stubAttachmentRepo) LinkToMessage(_ context.Context, messageID uuid.UUID, attachmentIDs []uuid.UUID) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	for _, id := range attachmentIDs {
		if att, ok := r.attachments[id]; ok && att.MessageID == nil {
			msgCopy := messageID
			att.MessageID = &msgCopy
			r.attachments[id] = att
		}
	}
	return nil
}

func (r *stubAttachmentRepo) ListByMessages(_ context.Context, messageIDs []uuid.UUID) (map[uuid.UUID][]domain.Attachment, error) {
	r.mu.RLock()
	defer r.mu.RUnlock()
	want := make(map[uuid.UUID]struct{}, len(messageIDs))
	for _, id := range messageIDs {
		want[id] = struct{}{}
	}
	out := make(map[uuid.UUID][]domain.Attachment)
	for _, att := range r.attachments {
		if att.MessageID != nil {
			if _, ok := want[*att.MessageID]; ok {
				out[*att.MessageID] = append(out[*att.MessageID], att)
			}
		}
	}
	return out, nil
}

func makeTestPNG(w, h int) []byte {
	img := image.NewRGBA(image.Rect(0, 0, w, h))
	img.Set(0, 0, color.RGBA{R: 64, G: 196, B: 255, A: 255})
	var buf bytes.Buffer
	_ = png.Encode(&buf, img)
	return buf.Bytes()
}

func TestAttachmentService_ValidationLinkingAndIsolation(t *testing.T) {
	ctx := context.Background()
	guilds := newStubGuildRepo()
	channels := newStubChannelRepo()
	msgRepo := newStubMessageRepo(guilds.users)
	attRepo := newStubAttachmentRepo()

	ownerID := idgen.MustUUIDv7()
	memberID := idgen.MustUUIDv7()
	outsiderID := idgen.MustUUIDv7()
	guilds.seedUser(ownerID, "att_owner")
	guilds.seedUser(memberID, "att_member")
	guilds.seedUser(outsiderID, "att_outsider")

	guildSvc := NewGuildService(guilds, nil, nil, nil)
	guild, err := guildSvc.CreateGuild(ctx, ownerID, CreateGuildInput{Name: "Attachment Guild"})
	require.NoError(t, err)
	guilds.members[guild.ID][memberID] = domain.GuildMember{GuildID: guild.ID, UserID: memberID, Role: domain.RoleMember}

	var chID uuid.UUID
	for _, ch := range guilds.channels[guild.ID] {
		channels.channels[ch.ID] = ch
		chID = ch.ID
	}

	store, err := storage.NewLocalStore(t.TempDir())
	require.NoError(t, err)
	require.NoError(t, store.EnsureBucket(ctx))

	attSvc := NewAttachmentService(guilds, channels, nil, attRepo, store, 5*1024*1024)
	msgSvc := NewMessageService(guilds, channels, msgRepo, newStubRateLimiter(), &recordingMessagePublisher{}, 30, 10*time.Second).
		WithAttachmentRepository(attRepo)

	pngBytes := makeTestPNG(12, 8)

	// 1. Outsider upload rejected -> 403
	_, err = attSvc.Upload(ctx, outsiderID, chID, "evil.png", pngBytes)
	assert.ErrorIs(t, err, domain.ErrForbidden)

	// 2. SVG / HTML rejected by magic-byte sniffing
	_, err = attSvc.Upload(ctx, ownerID, chID, "fake.png", []byte("<svg onload='alert(1)'></svg>"))
	assert.ErrorIs(t, err, domain.ErrValidation)

	// 3. Oversize rejected -> 413 ErrPayloadTooLarge
	tooBig := bytes.Repeat([]byte{0x89}, 5*1024*1024+1)
	_, err = attSvc.Upload(ctx, ownerID, chID, "huge.png", tooBig)
	assert.ErrorIs(t, err, domain.ErrPayloadTooLarge)

	// 4. Valid PNG stores object, detects dimensions, and streams content back
	att, err := attSvc.Upload(ctx, ownerID, chID, "../../screenshot.png", pngBytes)
	require.NoError(t, err)
	assert.Equal(t, "screenshot.png", att.Filename)
	assert.Equal(t, "image/png", att.ContentType)
	require.NotNil(t, att.Width)
	require.NotNil(t, att.Height)
	assert.Equal(t, 12, *att.Width)
	assert.Equal(t, 8, *att.Height)

	gotAtt, rc, size, err := attSvc.GetContent(ctx, att.ID)
	require.NoError(t, err)
	defer func() { _ = rc.Close() }()
	readData, err := io.ReadAll(rc)
	require.NoError(t, err)
	assert.Equal(t, pngBytes, readData)
	assert.Equal(t, int64(len(pngBytes)), size)
	assert.Equal(t, att.ID, gotAtt.ID)

	// 5. Image-only message (empty content + attachmentIds) succeeds; another user cannot hijack owner's attachment
	_, err = msgSvc.SendMessage(ctx, memberID, chID, SendMessageInput{
		Content:       "hijack",
		AttachmentIDs: []uuid.UUID{att.ID},
	})
	assert.ErrorIs(t, err, domain.ErrForbidden)

	sent, err := msgSvc.SendMessage(ctx, ownerID, chID, SendMessageInput{
		Content:       "",
		AttachmentIDs: []uuid.UUID{att.ID},
	})
	require.NoError(t, err)
	require.Len(t, sent.Attachments, 1)
	assert.Equal(t, att.ID, sent.Attachments[0].ID)

	// Re-attaching an already-linked attachment fails validation
	_, err = msgSvc.SendMessage(ctx, ownerID, chID, SendMessageInput{
		Content:       "reuse",
		AttachmentIDs: []uuid.UUID{att.ID},
	})
	assert.ErrorIs(t, err, domain.ErrValidation)

	// Empty message without attachments remains blocked
	_, err = msgSvc.SendMessage(ctx, ownerID, chID, SendMessageInput{Content: "   "})
	assert.ErrorIs(t, err, domain.ErrValidation)

	// ListMessages batch-hydrates attachments
	history, err := msgSvc.ListMessages(ctx, memberID, chID, ListMessagesInput{})
	require.NoError(t, err)
	require.Len(t, history, 1)
	require.Len(t, history[0].Attachments, 1)
	assert.Equal(t, "screenshot.png", history[0].Attachments[0].Filename)

	// 6. Presign local flow validates content-type and stores bytes cleanly
	presign, err := attSvc.PresignUpload(ctx, memberID, chID, "presigned.png", "image/png", int64(len(pngBytes)))
	require.NoError(t, err)
	assert.Contains(t, presign.UploadURL, "/api/v1/attachments/")

	_, err = attSvc.CompleteLocalUpload(ctx, ownerID, presign.Attachment.ID, pngBytes)
	assert.ErrorIs(t, err, domain.ErrForbidden)

	completed, err := attSvc.CompleteLocalUpload(ctx, memberID, presign.Attachment.ID, pngBytes)
	require.NoError(t, err)
	assert.Equal(t, presign.Attachment.ID, completed.ID)
}
