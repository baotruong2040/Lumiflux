package storage

import (
	"context"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/truong/discord-clone-api/internal/domain"
)

// LocalStore persists uploaded attachment objects safely inside a local filesystem directory.
type LocalStore struct {
	baseDir string
}

var _ domain.ObjectStore = (*LocalStore)(nil)

// NewLocalStore khởi tạo LocalStore với thư mục gốc đã chuẩn hóa đường dẫn tuyệt đối.
func NewLocalStore(baseDir string) (*LocalStore, error) {
	cleaned := filepath.Clean(strings.TrimSpace(baseDir))
	if cleaned == "" || cleaned == "." {
		return nil, fmt.Errorf("local storage directory cannot be empty")
	}
	absDir, err := filepath.Abs(cleaned)
	if err != nil {
		return nil, fmt.Errorf("resolve local storage directory: %w", err)
	}
	return &LocalStore{baseDir: absDir}, nil
}

// EnsureBucket tạo thư mục lưu trữ cục bộ nếu chưa tồn tại.
func (s *LocalStore) EnsureBucket(_ context.Context) error {
	if err := os.MkdirAll(s.baseDir, 0o750); err != nil {
		return fmt.Errorf("create local storage dir: %w", err)
	}
	return nil
}

// PutObject ghi tệp vào đường dẫn tương đối đã qua kiểm tra an toàn dưới baseDir.
func (s *LocalStore) PutObject(_ context.Context, key, _ string, data []byte) error {
	fullPath, err := s.resolveKey(key)
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(fullPath), 0o750); err != nil {
		return fmt.Errorf("create object parent dir: %w", err)
	}
	if err := os.WriteFile(fullPath, data, 0o600); err != nil {
		return fmt.Errorf("write object file: %w", err)
	}
	return nil
}

// GetObject mở tệp để stream và dò Content-Type từ 512 byte đầu bằng http.DetectContentType.
func (s *LocalStore) GetObject(_ context.Context, key string) (io.ReadCloser, string, int64, error) {
	fullPath, err := s.resolveKey(key)
	if err != nil {
		return nil, "", 0, err
	}
	f, err := os.Open(fullPath)
	if err != nil {
		if os.IsNotExist(err) {
			return nil, "", 0, domain.NewError(domain.ErrNotFound, "ATTACHMENT_NOT_FOUND", "attachment object not found")
		}
		return nil, "", 0, fmt.Errorf("open object file: %w", err)
	}
	info, err := f.Stat()
	if err != nil {
		_ = f.Close()
		return nil, "", 0, fmt.Errorf("stat object file: %w", err)
	}

	head := make([]byte, 512)
	n, _ := io.ReadFull(f, head)
	if _, seekErr := f.Seek(0, io.SeekStart); seekErr != nil {
		_ = f.Close()
		return nil, "", 0, fmt.Errorf("rewind object file: %w", seekErr)
	}

	contentType := http.DetectContentType(head[:n])
	return f, contentType, info.Size(), nil
}

// DeleteObject xóa tệp cục bộ, bỏ qua nếu tệp không còn tồn tại.
func (s *LocalStore) DeleteObject(_ context.Context, key string) error {
	fullPath, err := s.resolveKey(key)
	if err != nil {
		return err
	}
	if err := os.Remove(fullPath); err != nil && !os.IsNotExist(err) {
		return fmt.Errorf("delete local object: %w", err)
	}
	return nil
}

// PresignPut trả về chuỗi rỗng vì LocalStore dùng endpoint upload trực tiếp của API thay cho URL ký S3.
func (s *LocalStore) PresignPut(_ context.Context, _, _ string, _ time.Duration) (string, error) {
	return "", nil
}

// resolveKey chặn đường dẫn tuyệt đối (kể cả ổ đĩa Windows) và path traversal (..) thoát khỏi baseDir.
func (s *LocalStore) resolveKey(key string) (string, error) {
	trimmed := strings.TrimSpace(key)
	if trimmed == "" {
		return "", fmt.Errorf("storage key cannot be empty")
	}
	slashKey := strings.ReplaceAll(trimmed, "\\", "/")
	if strings.HasPrefix(slashKey, "/") || (len(slashKey) >= 2 && slashKey[1] == ':') {
		return "", fmt.Errorf("invalid storage key: absolute path disallowed")
	}
	cleaned := filepath.Clean(filepath.FromSlash(slashKey))
	if filepath.IsAbs(cleaned) || filepath.VolumeName(cleaned) != "" {
		return "", fmt.Errorf("invalid storage key: absolute path disallowed")
	}
	if cleaned == "." || cleaned == ".." || strings.HasPrefix(cleaned, ".."+string(filepath.Separator)) {
		return "", fmt.Errorf("invalid storage key: path traversal disallowed")
	}
	fullPath := filepath.Join(s.baseDir, cleaned)
	rel, err := filepath.Rel(s.baseDir, fullPath)
	if err != nil || rel == ".." || strings.HasPrefix(rel, ".."+string(filepath.Separator)) {
		return "", fmt.Errorf("invalid storage key escapes base directory")
	}
	return fullPath, nil
}
