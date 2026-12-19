package service

import (
	"bytes"
	"context"
	"io"
	"testing"

	"github.com/google/uuid"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"github.com/truong/discord-clone-api/internal/domain"
	"github.com/truong/discord-clone-api/internal/storage"
	"github.com/truong/discord-clone-api/pkg/idgen"
)

func TestMediaService_StoreServeAndDelete(t *testing.T) {
	store, err := storage.NewLocalStore(t.TempDir())
	require.NoError(t, err)
	require.NoError(t, store.EnsureBucket(context.Background()))

	mediaSvc := NewMediaService(store, 1024*1024)
	ownerID := idgen.MustUUIDv7()
	pngBytes := makeTestPNG(4, 4)

	// Reject empty and fake SVG payloads.
	_, _, err = mediaSvc.StoreAvatar(context.Background(), MediaKindUsers, ownerID, nil)
	assert.ErrorIs(t, err, domain.ErrValidation)

	_, _, err = mediaSvc.StoreAvatar(context.Background(), MediaKindUsers, ownerID, []byte("<svg></svg>"))
	assert.ErrorIs(t, err, domain.ErrValidation)

	// Reject oversized file.
	tinySvc := NewMediaService(store, 16)
	_, _, err = tinySvc.StoreAvatar(context.Background(), MediaKindUsers, ownerID, pngBytes)
	assert.ErrorIs(t, err, domain.ErrPayloadTooLarge)

	// Valid upload -> serve -> delete.
	publicURL, _, err := mediaSvc.StoreAvatar(context.Background(), MediaKindUsers, ownerID, pngBytes)
	require.NoError(t, err)
	assert.True(t, isValidMediaOrHTTPURL(publicURL, MediaKindUsers))
	assert.False(t, isValidMediaOrHTTPURL(publicURL, MediaKindGuilds))

	key, ok := managedMediaKeyFromURL(publicURL)
	require.True(t, ok)
	parts := bytes.Split([]byte(key), []byte("/"))
	require.Len(t, parts, 4)

	rc, ct, size, err := mediaSvc.GetMedia(context.Background(), string(parts[1]), string(parts[2]), string(parts[3]))
	require.NoError(t, err)
	assert.Equal(t, "image/png", ct)
	assert.Equal(t, int64(len(pngBytes)), size)
	readBytes, err := io.ReadAll(rc)
	require.NoError(t, err)
	require.NoError(t, rc.Close())
	assert.Equal(t, pngBytes, readBytes)

	// Reject traversal and invalid params.
	_, _, _, err = mediaSvc.GetMedia(context.Background(), "other", ownerID.String(), string(parts[3]))
	assert.ErrorIs(t, err, domain.ErrValidation)
	_, _, _, err = mediaSvc.GetMedia(context.Background(), MediaKindUsers, "not-a-uuid", string(parts[3]))
	assert.ErrorIs(t, err, domain.ErrValidation)
	_, _, _, err = mediaSvc.GetMedia(context.Background(), MediaKindUsers, ownerID.String(), "../../etc/passwd")
	assert.ErrorIs(t, err, domain.ErrValidation)

	// Delete removes the stored file.
	mediaSvc.DeleteManagedURL(context.Background(), &publicURL)
	_, _, _, err = mediaSvc.GetMedia(context.Background(), string(parts[1]), string(parts[2]), string(parts[3]))
	assert.ErrorIs(t, err, domain.ErrNotFound)

	// Ensure unrelated UUIDs rejected cleanly.
	assert.False(t, isValidMediaOrHTTPURL("/api/v1/media/users/"+uuid.Nil.String()+"/../evil.png", MediaKindUsers))
}
