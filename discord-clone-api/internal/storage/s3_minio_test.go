package storage

import (
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestLocalStore_CRUDAndTraversalProtection(t *testing.T) {
	ctx := context.Background()
	store, err := NewLocalStore(t.TempDir())
	require.NoError(t, err)
	require.NoError(t, store.EnsureBucket(ctx))

	pngHeader := []byte{0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x00, 0x00}
	require.NoError(t, store.PutObject(ctx, "ch1/att1/test.png", "image/png", pngHeader))

	rc, contentType, size, err := store.GetObject(ctx, "ch1/att1/test.png")
	require.NoError(t, err)
	got, err := io.ReadAll(rc)
	require.NoError(t, rc.Close())
	require.NoError(t, err)
	assert.Equal(t, pngHeader, got)
	assert.Equal(t, "image/png", contentType)
	assert.Equal(t, int64(len(pngHeader)), size)

	// Path traversal blocked
	assert.Error(t, store.PutObject(ctx, "../escape.png", "image/png", pngHeader))
	assert.Error(t, store.PutObject(ctx, "/abs/escape.png", "image/png", pngHeader))
	assert.Error(t, store.PutObject(ctx, "C:/escape.png", "image/png", pngHeader))

	require.NoError(t, store.DeleteObject(ctx, "ch1/att1/test.png"))
	_, _, _, err = store.GetObject(ctx, "ch1/att1/test.png")
	assert.Error(t, err)
}

func TestMinIOStore_SigV4RequestsAndPresign(t *testing.T) {
	var mu sync.Mutex
	buckets := make(map[string]bool)
	objects := make(map[string][]byte)
	var seenAuth []string

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		defer mu.Unlock()

		auth := r.Header.Get("Authorization")
		if auth != "" {
			seenAuth = append(seenAuth, r.Method+" "+auth)
		}

		path := strings.TrimPrefix(r.URL.Path, "/")
		parts := strings.SplitN(path, "/", 2)
		bucket := parts[0]

		if len(parts) == 1 {
			switch r.Method {
			case http.MethodHead:
				if !buckets[bucket] {
					w.WriteHeader(http.StatusNotFound)
					return
				}
				w.WriteHeader(http.StatusOK)
			case http.MethodPut:
				buckets[bucket] = true
				w.WriteHeader(http.StatusOK)
			}
			return
		}

		key := parts[1]
		switch r.Method {
		case http.MethodPut:
			body, _ := io.ReadAll(r.Body)
			objects[key] = body
			w.WriteHeader(http.StatusOK)
		case http.MethodGet:
			data, ok := objects[key]
			if !ok {
				w.WriteHeader(http.StatusNotFound)
				return
			}
			w.Header().Set("Content-Type", "image/png")
			w.WriteHeader(http.StatusOK)
			_, _ = w.Write(data)
		case http.MethodDelete:
			delete(objects, key)
			w.WriteHeader(http.StatusNoContent)
		}
	}))
	defer srv.Close()

	parsedURL, err := url.Parse(srv.URL)
	require.NoError(t, err)

	store, err := NewMinIOStore(parsedURL.Host, "testkey", "testsecret", "lumiflux-test", false)
	require.NoError(t, err)
	store.now = func() time.Time { return time.Date(2026, 12, 16, 10, 0, 0, 0, time.UTC) }

	ctx := context.Background()
	require.NoError(t, store.EnsureBucket(ctx))
	require.NoError(t, store.EnsureBucket(ctx)) // second call sees HEAD 200 OK

	payload := []byte("fake-png-bytes")
	require.NoError(t, store.PutObject(ctx, "ch/1/photo name.png", "image/png", payload))

	rc, ct, _, err := store.GetObject(ctx, "ch/1/photo name.png")
	require.NoError(t, err)
	defer func() { _ = rc.Close() }()
	readBack, err := io.ReadAll(rc)
	require.NoError(t, err)
	assert.Equal(t, payload, readBack)
	assert.Equal(t, "image/png", ct)

	presigned, err := store.PresignPut(ctx, "ch/1/photo name.png", "image/png", 5*time.Minute)
	require.NoError(t, err)
	assert.Contains(t, presigned, "X-Amz-Algorithm=AWS4-HMAC-SHA256")
	assert.Contains(t, presigned, "X-Amz-Expires=300")
	assert.Contains(t, presigned, "X-Amz-SignedHeaders=host")
	assert.Contains(t, presigned, "X-Amz-Signature=")

	require.NoError(t, store.DeleteObject(ctx, "ch/1/photo name.png"))
	_, _, _, err = store.GetObject(ctx, "ch/1/photo name.png")
	assert.Error(t, err)

	require.NotEmpty(t, seenAuth)
	for _, h := range seenAuth {
		assert.Contains(t, h, "AWS4-HMAC-SHA256 Credential=testkey/20261216/us-east-1/s3/aws4_request")
	}
}
