package service

import (
	"context"
	"errors"
	"fmt"
	"net/mail"
	"regexp"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"
	"github.com/truong/discord-clone-api/internal/domain"
	"github.com/truong/discord-clone-api/pkg/idgen"
)

var usernameRegex = regexp.MustCompile(`^[a-zA-Z0-9._-]{3,32}$`)

// RegisterInput carries input fields for user registration.
type RegisterInput struct {
	Username    string
	Email       string
	DisplayName string
	Password    string
}

// LoginInput carries credentials for user login.
type LoginInput struct {
	Login    string
	Password string
}

// UpdateProfileInput carries mutable user profile fields.
type UpdateProfileInput struct {
	DisplayName  *string
	AvatarURL    *string
	AvatarURLSet bool
}

// AuthService orchestrates user registration, authentication, token rotation, and profile updates.
type AuthService struct {
	users         domain.UserRepository
	tokens        domain.TokenStore
	hasher        domain.PasswordHasher
	jwt           domain.TokenManager
	refreshTTL    time.Duration
	media         *MediaService
	guilds        domain.GuildRepository
	dms           domain.DMRepository
	userPublisher domain.UserEventPublisher
}

// NewAuthService khởi tạo service xác thực, xoay vòng token và cập nhật hồ sơ.
func NewAuthService(
	users domain.UserRepository,
	tokens domain.TokenStore,
	hasher domain.PasswordHasher,
	jwt domain.TokenManager,
	refreshTTL time.Duration,
) *AuthService {
	return &AuthService{
		users:      users,
		tokens:     tokens,
		hasher:     hasher,
		jwt:        jwt,
		refreshTTL: refreshTTL,
	}
}

// WithMedia gắn MediaService để hỗ trợ tải lên và dọn ảnh đại diện cũ.
func (s *AuthService) WithMedia(media *MediaService) *AuthService {
	s.media = media
	return s
}

// WithRealtime gắn publisher phát USER_UPDATE tới các guild chung và bạn chat DM.
func (s *AuthService) WithRealtime(guilds domain.GuildRepository, dms domain.DMRepository, pub domain.UserEventPublisher) *AuthService {
	s.guilds = guilds
	s.dms = dms
	s.userPublisher = pub
	return s
}

// MaxAvatarBytes trả về giới hạn dung lượng ảnh đại diện theo byte.
func (s *AuthService) MaxAvatarBytes() int64 {
	return s.media.MaxBytes()
}

// Register kiểm tra dữ liệu đầu vào, băm bcrypt, tạo user UUIDv7 và cấp cặp token đầu tiên.
func (s *AuthService) Register(ctx context.Context, input RegisterInput) (*domain.AuthResult, error) {
	username := strings.TrimSpace(input.Username)
	if !usernameRegex.MatchString(username) {
		return nil, domain.NewError(domain.ErrValidation, "VALIDATION_ERROR", "username must be 3-32 characters using letters, numbers, '.', '_', or '-'")
	}

	email := strings.TrimSpace(input.Email)
	if !isValidEmail(email) {
		return nil, domain.NewError(domain.ErrValidation, "VALIDATION_ERROR", "email must be a valid email address")
	}

	displayName, err := validateDisplayName(input.DisplayName)
	if err != nil {
		return nil, err
	}

	if err := validatePassword(input.Password); err != nil {
		return nil, err
	}

	id, err := idgen.NewUUIDv7()
	if err != nil {
		return nil, fmt.Errorf("generate user id: %w", err)
	}

	passwordHash, err := s.hasher.Hash(input.Password)
	if err != nil {
		return nil, fmt.Errorf("hash password: %w", err)
	}

	user := &domain.User{
		ID:           id,
		Username:     username,
		Email:        email,
		DisplayName:  displayName,
		PasswordHash: passwordHash,
	}

	if err := s.users.Create(ctx, user); err != nil {
		return nil, err
	}

	return s.issueTokens(ctx, *user)
}

// Login xác thực bằng username hoặc email kèm bcrypt và cấp cặp token mới.
// Trả cùng mã INVALID_CREDENTIALS cho cả sai tài khoản lẫn sai mật khẩu để tránh dò user.
func (s *AuthService) Login(ctx context.Context, input LoginInput) (*domain.AuthResult, error) {
	login := strings.TrimSpace(input.Login)
	if login == "" || input.Password == "" {
		return nil, domain.NewError(domain.ErrInvalidCredentials, "INVALID_CREDENTIALS", "invalid username/email or password")
	}

	user, err := s.users.GetByLogin(ctx, login)
	if err != nil {
		if errors.Is(err, domain.ErrNotFound) {
			return nil, domain.NewError(domain.ErrInvalidCredentials, "INVALID_CREDENTIALS", "invalid username/email or password")
		}
		return nil, err
	}

	if err := s.hasher.Compare(user.PasswordHash, input.Password); err != nil {
		return nil, domain.NewError(domain.ErrInvalidCredentials, "INVALID_CREDENTIALS", "invalid username/email or password")
	}

	return s.issueTokens(ctx, *user)
}

// Refresh tiêu thụ nguyên tử refresh token cũ (GETDEL) và phát cặp access/refresh token mới (rotation).
func (s *AuthService) Refresh(ctx context.Context, refreshToken string) (*domain.AuthResult, error) {
	raw := strings.TrimSpace(refreshToken)
	if raw == "" {
		return nil, domain.NewError(domain.ErrInvalidToken, "INVALID_REFRESH_TOKEN", "refresh token is required")
	}

	tokenHash := s.jwt.HashRefreshToken(raw)
	userID, err := s.tokens.ConsumeRefreshToken(ctx, tokenHash)
	if err != nil {
		return nil, err
	}

	user, err := s.users.GetByID(ctx, userID)
	if err != nil {
		if errors.Is(err, domain.ErrNotFound) {
			return nil, domain.NewError(domain.ErrInvalidToken, "INVALID_REFRESH_TOKEN", "refresh token user no longer exists")
		}
		return nil, err
	}

	return s.issueTokens(ctx, *user)
}

// Logout thu hồi bản băm SHA-256 của refresh token khỏi Redis.
func (s *AuthService) Logout(ctx context.Context, refreshToken string) error {
	raw := strings.TrimSpace(refreshToken)
	if raw == "" {
		return domain.NewError(domain.ErrValidation, "VALIDATION_ERROR", "refreshToken is required")
	}

	tokenHash := s.jwt.HashRefreshToken(raw)
	return s.tokens.DeleteRefreshToken(ctx, tokenHash)
}

// GetMe trả về hồ sơ người dùng đang đăng nhập.
func (s *AuthService) GetMe(ctx context.Context, userID uuid.UUID) (*domain.User, error) {
	return s.users.GetByID(ctx, userID)
}

// UpdateMe cập nhật tên hiển thị hoặc avatarUrl, xóa ảnh managed cũ best-effort và phát USER_UPDATE.
func (s *AuthService) UpdateMe(ctx context.Context, userID uuid.UUID, input UpdateProfileInput) (*domain.User, error) {
	var oldAvatarURL *string
	if input.AvatarURLSet && s.media != nil {
		existing, err := s.users.GetByID(ctx, userID)
		if err != nil {
			return nil, err
		}
		oldAvatarURL = existing.AvatarURL
	}

	params := domain.UpdateUserParams{
		AvatarURLSet: input.AvatarURLSet,
	}

	if input.DisplayName != nil {
		dn, err := validateDisplayName(*input.DisplayName)
		if err != nil {
			return nil, err
		}
		params.DisplayName = &dn
	}

	if input.AvatarURLSet && input.AvatarURL != nil {
		trimmed := strings.TrimSpace(*input.AvatarURL)
		if trimmed == "" {
			params.AvatarURL = nil
		} else {
			if !isValidMediaOrHTTPURL(trimmed, MediaKindUsers) {
				return nil, domain.NewError(domain.ErrValidation, "VALIDATION_ERROR", "avatarUrl must be a valid http/https URL or managed user media path")
			}
			params.AvatarURL = &trimmed
		}
	}

	updated, err := s.users.Update(ctx, userID, params)
	if err != nil {
		return nil, err
	}

	if input.AvatarURLSet && oldAvatarURL != nil {
		if updated.AvatarURL == nil || *updated.AvatarURL != *oldAvatarURL {
			s.media.DeleteManagedURL(ctx, oldAvatarURL)
		}
	}

	s.publishUserUpdate(ctx, *updated)
	return updated, nil
}

// UploadAvatar kiểm tra ảnh theo magic bytes, lưu ObjectStore (tự rollback nếu DB lỗi), dọn ảnh cũ và phát USER_UPDATE.
func (s *AuthService) UploadAvatar(ctx context.Context, userID uuid.UUID, data []byte) (*domain.User, error) {
	if s.media == nil {
		return nil, domain.NewError(domain.ErrValidation, "VALIDATION_ERROR", "avatar uploads are not enabled")
	}

	existing, err := s.users.GetByID(ctx, userID)
	if err != nil {
		return nil, err
	}

	publicURL, storageKey, err := s.media.StoreAvatar(ctx, MediaKindUsers, userID, data)
	if err != nil {
		return nil, err
	}

	updated, err := s.users.Update(ctx, userID, domain.UpdateUserParams{
		AvatarURL:    &publicURL,
		AvatarURLSet: true,
	})
	if err != nil {
		s.media.DeleteObject(ctx, storageKey)
		return nil, err
	}

	if existing.AvatarURL != nil && *existing.AvatarURL != publicURL {
		s.media.DeleteManagedURL(ctx, existing.AvatarURL)
	}

	s.publishUserUpdate(ctx, *updated)
	return updated, nil
}

// publishUserUpdate gom các guild và đối tác DM của user rồi phát sự kiện USER_UPDATE.
func (s *AuthService) publishUserUpdate(ctx context.Context, user domain.User) {
	if s.userPublisher == nil {
		return
	}
	var guildIDs []uuid.UUID
	if s.guilds != nil {
		if guilds, err := s.guilds.ListByUser(ctx, user.ID); err == nil {
			guildIDs = make([]uuid.UUID, 0, len(guilds))
			for _, g := range guilds {
				guildIDs = append(guildIDs, g.ID)
			}
		}
	}
	userIDs := []uuid.UUID{user.ID}
	if s.dms != nil {
		if dms, err := s.dms.ListByUser(ctx, user.ID); err == nil {
			for _, dm := range dms {
				if dm.Peer.ID != uuid.Nil {
					userIDs = append(userIDs, dm.Peer.ID)
				}
			}
		}
	}
	s.userPublisher.PublishUserUpdate(ctx, guildIDs, userIDs, user)
}

// issueTokens sinh JWT access token, refresh token ngẫu nhiên và lưu bản băm SHA-256 vào Redis.
func (s *AuthService) issueTokens(ctx context.Context, user domain.User) (*domain.AuthResult, error) {
	accessToken, err := s.jwt.GenerateAccessToken(user.ID)
	if err != nil {
		return nil, fmt.Errorf("generate access token: %w", err)
	}

	rawRefresh, refreshHash, err := s.jwt.GenerateRefreshToken()
	if err != nil {
		return nil, fmt.Errorf("generate refresh token: %w", err)
	}

	if err := s.tokens.SaveRefreshToken(ctx, refreshHash, user.ID, s.refreshTTL); err != nil {
		return nil, fmt.Errorf("store refresh token: %w", err)
	}

	return &domain.AuthResult{
		AccessToken:  accessToken,
		RefreshToken: rawRefresh,
		User:         user,
	}, nil
}

func validateDisplayName(raw string) (string, error) {
	dn := strings.TrimSpace(raw)
	n := utf8.RuneCountInString(dn)
	if n < 1 || n > 64 {
		return "", domain.NewError(domain.ErrValidation, "VALIDATION_ERROR", "displayName must be between 1 and 64 characters")
	}
	return dn, nil
}

// validatePassword ép độ dài từ 8 ký tự đến 72 byte để tránh bcrypt cắt âm thầm phần vượt 72 byte.
func validatePassword(password string) error {
	if len(password) < 8 {
		return domain.NewError(domain.ErrValidation, "VALIDATION_ERROR", "password must be at least 8 characters")
	}
	if len([]byte(password)) > 72 {
		return domain.NewError(domain.ErrValidation, "VALIDATION_ERROR", "password must not exceed 72 bytes")
	}
	return nil
}

// isValidEmail kiểm tra cú pháp email cơ bản (tối đa 254 ký tự, không khoảng trắng, domain có dấu chấm).
func isValidEmail(email string) bool {
	if email == "" || len(email) > 254 || strings.ContainsAny(email, " \t\r\n") {
		return false
	}
	parsed, err := mail.ParseAddress(email)
	if err != nil || parsed.Address != email {
		return false
	}
	_, domainPart, ok := strings.Cut(email, "@")
	if !ok || domainPart == "" || !strings.Contains(domainPart, ".") {
		return false
	}
	return true
}
