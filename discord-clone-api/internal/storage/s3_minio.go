package storage

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/xml"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/truong/discord-clone-api/internal/domain"
)

const (
	emptyPayloadHash = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
	s3DefaultRegion  = "us-east-1"
	s3ServiceName    = "s3"
)

// MinIOStore implements domain.ObjectStore against MinIO/S3 using pure Go stdlib AWS Signature V4.
type MinIOStore struct {
	endpoint   string
	accessKey  string
	secretKey  string
	bucket     string
	useSSL     bool
	region     string
	httpClient *http.Client
	now        func() time.Time
}

var _ domain.ObjectStore = (*MinIOStore)(nil)

// NewMinIOStore tạo client MinIO/S3 kiểu path-style dùng chữ ký AWS SigV4 thuần Go stdlib.
func NewMinIOStore(endpoint, accessKey, secretKey, bucket string, useSSL bool) (*MinIOStore, error) {
	ep := strings.TrimSpace(endpoint)
	ep = strings.TrimPrefix(ep, "http://")
	ep = strings.TrimPrefix(ep, "https://")
	ep = strings.TrimSuffix(ep, "/")
	if ep == "" {
		return nil, fmt.Errorf("minio endpoint cannot be empty")
	}
	bkt := strings.TrimSpace(bucket)
	if bkt == "" {
		return nil, fmt.Errorf("minio bucket cannot be empty")
	}
	return &MinIOStore{
		endpoint:  ep,
		accessKey: accessKey,
		secretKey: secretKey,
		bucket:    bkt,
		useSSL:    useSSL,
		region:    s3DefaultRegion,
		httpClient: &http.Client{
			Timeout: 15 * time.Second,
		},
		now: func() time.Time { return time.Now().UTC() },
	}, nil
}

func (s *MinIOStore) scheme() string {
	if s.useSSL {
		return "https"
	}
	return "http"
}

func (s *MinIOStore) objectURL(key string) string {
	encodedBucket := awsURIEncode(s.bucket, true)
	if key == "" {
		return fmt.Sprintf("%s://%s/%s", s.scheme(), s.endpoint, encodedBucket)
	}
	return fmt.Sprintf("%s://%s/%s/%s", s.scheme(), s.endpoint, encodedBucket, awsURIEncode(strings.TrimPrefix(key, "/"), false))
}

// EnsureBucket kiểm tra bucket bằng HEAD và tạo mới bằng PUT nếu chưa tồn tại.
// Chấp nhận lỗi 409 BucketAlreadyOwnedByYou/Exists khi nhiều instance khởi động đồng thời.
func (s *MinIOStore) EnsureBucket(ctx context.Context) error {
	headReq, err := s.newSignedRequest(ctx, http.MethodHead, s.objectURL(""), "", nil)
	if err != nil {
		return fmt.Errorf("build head bucket request: %w", err)
	}
	headResp, err := s.httpClient.Do(headReq)
	if err != nil {
		return fmt.Errorf("head minio bucket %s: %w", s.bucket, err)
	}
	_ = headResp.Body.Close()
	if headResp.StatusCode == http.StatusOK {
		return nil
	}
	if headResp.StatusCode != http.StatusNotFound && headResp.StatusCode != http.StatusMovedPermanently {
		return fmt.Errorf("unexpected head bucket status %d", headResp.StatusCode)
	}

	putReq, err := s.newSignedRequest(ctx, http.MethodPut, s.objectURL(""), "", nil)
	if err != nil {
		return fmt.Errorf("build create bucket request: %w", err)
	}
	putResp, err := s.httpClient.Do(putReq)
	if err != nil {
		return fmt.Errorf("create minio bucket %s: %w", s.bucket, err)
	}
	defer func() { _ = putResp.Body.Close() }()

	if putResp.StatusCode == http.StatusOK || putResp.StatusCode == http.StatusNoContent {
		return nil
	}
	body, _ := io.ReadAll(io.LimitReader(putResp.Body, 4096))
	if putResp.StatusCode == http.StatusConflict {
		var s3Err struct {
			Code string `xml:"Code"`
		}
		if xmlErr := xml.Unmarshal(body, &s3Err); xmlErr == nil &&
			(s3Err.Code == "BucketAlreadyOwnedByYou" || s3Err.Code == "BucketAlreadyExists") {
			return nil
		}
	}
	return fmt.Errorf("create minio bucket status %d: %s", putResp.StatusCode, strings.TrimSpace(string(body)))
}

// PutObject tải dữ liệu nhị phân lên bucket MinIO tại khóa key bằng request đã ký SigV4.
func (s *MinIOStore) PutObject(ctx context.Context, key, contentType string, data []byte) error {
	if strings.TrimSpace(key) == "" {
		return fmt.Errorf("storage key cannot be empty")
	}
	req, err := s.newSignedRequest(ctx, http.MethodPut, s.objectURL(key), contentType, data)
	if err != nil {
		return fmt.Errorf("build put object request: %w", err)
	}
	resp, err := s.httpClient.Do(req)
	if err != nil {
		return fmt.Errorf("put minio object: %w", err)
	}
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode != http.StatusOK && resp.StatusCode != http.StatusCreated && resp.StatusCode != http.StatusNoContent {
		body, _ := io.ReadAll(io.LimitReader(resp.Body, 4096))
		return fmt.Errorf("put minio object status %d: %s", resp.StatusCode, strings.TrimSpace(string(body)))
	}
	return nil
}

// GetObject tải tệp từ MinIO và trả về luồng đọc, Content-Type cùng Content-Length.
func (s *MinIOStore) GetObject(ctx context.Context, key string) (io.ReadCloser, string, int64, error) {
	if strings.TrimSpace(key) == "" {
		return nil, "", 0, fmt.Errorf("storage key cannot be empty")
	}
	req, err := s.newSignedRequest(ctx, http.MethodGet, s.objectURL(key), "", nil)
	if err != nil {
		return nil, "", 0, fmt.Errorf("build get object request: %w", err)
	}
	resp, err := s.httpClient.Do(req)
	if err != nil {
		return nil, "", 0, fmt.Errorf("get minio object: %w", err)
	}
	if resp.StatusCode == http.StatusNotFound {
		_ = resp.Body.Close()
		return nil, "", 0, domain.NewError(domain.ErrNotFound, "ATTACHMENT_NOT_FOUND", "attachment object not found")
	}
	if resp.StatusCode != http.StatusOK {
		body, _ := io.ReadAll(io.LimitReader(resp.Body, 4096))
		_ = resp.Body.Close()
		return nil, "", 0, fmt.Errorf("get minio object status %d: %s", resp.StatusCode, strings.TrimSpace(string(body)))
	}
	return resp.Body, resp.Header.Get("Content-Type"), resp.ContentLength, nil
}

// DeleteObject xóa tệp trên MinIO, coi 404 như đã xóa thành công (idempotent).
func (s *MinIOStore) DeleteObject(ctx context.Context, key string) error {
	if strings.TrimSpace(key) == "" {
		return fmt.Errorf("storage key cannot be empty")
	}
	req, err := s.newSignedRequest(ctx, http.MethodDelete, s.objectURL(key), "", nil)
	if err != nil {
		return fmt.Errorf("build delete object request: %w", err)
	}
	resp, err := s.httpClient.Do(req)
	if err != nil {
		return fmt.Errorf("delete minio object: %w", err)
	}
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode == http.StatusNoContent || resp.StatusCode == http.StatusOK || resp.StatusCode == http.StatusNotFound {
		return nil
	}
	body, _ := io.ReadAll(io.LimitReader(resp.Body, 4096))
	return fmt.Errorf("delete minio object status %d: %s", resp.StatusCode, strings.TrimSpace(string(body)))
}

// PresignPut tạo URL PUT có chữ ký SigV4 ngắn hạn (mặc định 5 phút) để client tải ảnh trực tiếp lên MinIO.
func (s *MinIOStore) PresignPut(_ context.Context, key, _ string, expiry time.Duration) (string, error) {
	if strings.TrimSpace(key) == "" {
		return "", fmt.Errorf("storage key cannot be empty")
	}
	if expiry <= 0 {
		expiry = 5 * time.Minute
	}
	expSec := int64(expiry.Seconds())
	if expSec < 1 {
		expSec = 1
	}

	u, err := url.Parse(s.objectURL(key))
	if err != nil {
		return "", fmt.Errorf("parse object url: %w", err)
	}

	now := s.now()
	dateStamp := now.Format("20060102")
	amzDate := now.Format("20060102T150405Z")
	scope := fmt.Sprintf("%s/%s/%s/aws4_request", dateStamp, s.region, s3ServiceName)

	params := url.Values{}
	params.Set("X-Amz-Algorithm", "AWS4-HMAC-SHA256")
	params.Set("X-Amz-Credential", s.accessKey+"/"+scope)
	params.Set("X-Amz-Date", amzDate)
	params.Set("X-Amz-Expires", strconv.FormatInt(expSec, 10))
	params.Set("X-Amz-SignedHeaders", "host")

	canonicalQuery := canonicalizeQuery(params)
	canonicalHeaders := fmt.Sprintf("host:%s\n", strings.ToLower(u.Host))
	canonicalRequest := strings.Join([]string{
		http.MethodPut,
		u.EscapedPath(),
		canonicalQuery,
		canonicalHeaders,
		"host",
		"UNSIGNED-PAYLOAD",
	}, "\n")

	stringToSign := strings.Join([]string{
		"AWS4-HMAC-SHA256",
		amzDate,
		scope,
		sha256Hex([]byte(canonicalRequest)),
	}, "\n")

	sig := hex.EncodeToString(hmacSHA256(s.signingKey(dateStamp), []byte(stringToSign)))
	u.RawQuery = canonicalQuery + "&X-Amz-Signature=" + sig
	return u.String(), nil
}

// newSignedRequest xây dựng HTTP request kèm header Authorization chuẩn AWS4-HMAC-SHA256.
func (s *MinIOStore) newSignedRequest(
	ctx context.Context,
	method string,
	rawURL string,
	contentType string,
	payload []byte,
) (*http.Request, error) {
	u, err := url.Parse(rawURL)
	if err != nil {
		return nil, err
	}

	var body io.Reader
	payloadHash := emptyPayloadHash
	if len(payload) > 0 {
		body = bytes.NewReader(payload)
		payloadHash = sha256Hex(payload)
	}

	req, err := http.NewRequestWithContext(ctx, method, rawURL, body)
	if err != nil {
		return nil, err
	}
	if len(payload) > 0 {
		req.ContentLength = int64(len(payload))
	}

	now := s.now()
	dateStamp := now.Format("20060102")
	amzDate := now.Format("20060102T150405Z")

	headerMap := map[string]string{
		"host":                 strings.ToLower(u.Host),
		"x-amz-content-sha256": payloadHash,
		"x-amz-date":           amzDate,
	}
	if strings.TrimSpace(contentType) != "" {
		headerMap["content-type"] = contentType
		req.Header.Set("Content-Type", contentType)
	}
	req.Header.Set("x-amz-date", amzDate)
	req.Header.Set("x-amz-content-sha256", payloadHash)

	keys := make([]string, 0, len(headerMap))
	for k := range headerMap {
		keys = append(keys, k)
	}
	sort.Strings(keys)

	var canonicalHeaders strings.Builder
	for _, k := range keys {
		canonicalHeaders.WriteString(k)
		canonicalHeaders.WriteByte(':')
		canonicalHeaders.WriteString(strings.TrimSpace(headerMap[k]))
		canonicalHeaders.WriteByte('\n')
	}
	signedHeaders := strings.Join(keys, ";")

	canonicalRequest := strings.Join([]string{
		method,
		u.EscapedPath(),
		canonicalizeQuery(u.Query()),
		canonicalHeaders.String(),
		signedHeaders,
		payloadHash,
	}, "\n")

	scope := fmt.Sprintf("%s/%s/%s/aws4_request", dateStamp, s.region, s3ServiceName)
	stringToSign := strings.Join([]string{
		"AWS4-HMAC-SHA256",
		amzDate,
		scope,
		sha256Hex([]byte(canonicalRequest)),
	}, "\n")

	sig := hex.EncodeToString(hmacSHA256(s.signingKey(dateStamp), []byte(stringToSign)))
	authHeader := fmt.Sprintf(
		"AWS4-HMAC-SHA256 Credential=%s/%s, SignedHeaders=%s, Signature=%s",
		s.accessKey,
		scope,
		signedHeaders,
		sig,
	)
	req.Header.Set("Authorization", authHeader)
	return req, nil
}

// signingKey dẫn xuất khóa ký theo chuỗi HMAC ngày, vùng, dịch vụ s3 và aws4_request.
func (s *MinIOStore) signingKey(dateStamp string) []byte {
	kDate := hmacSHA256([]byte("AWS4"+s.secretKey), []byte(dateStamp))
	kRegion := hmacSHA256(kDate, []byte(s.region))
	kService := hmacSHA256(kRegion, []byte(s3ServiceName))
	return hmacSHA256(kService, []byte("aws4_request"))
}

func hmacSHA256(key, data []byte) []byte {
	mac := hmac.New(sha256.New, key)
	_, _ = mac.Write(data)
	return mac.Sum(nil)
}

func sha256Hex(data []byte) string {
	sum := sha256.Sum256(data)
	return hex.EncodeToString(sum[:])
}

// canonicalizeQuery sắp xếp và encode tham số query theo chuẩn SigV4 để khớp chữ ký với MinIO/S3.
func canonicalizeQuery(q url.Values) string {
	if len(q) == 0 {
		return ""
	}
	keys := make([]string, 0, len(q))
	for k := range q {
		keys = append(keys, k)
	}
	sort.Strings(keys)

	parts := make([]string, 0, len(keys))
	for _, k := range keys {
		vals := append([]string(nil), q[k]...)
		sort.Strings(vals)
		ek := awsURIEncode(k, true)
		for _, v := range vals {
			parts = append(parts, ek+"="+awsURIEncode(v, true))
		}
	}
	return strings.Join(parts, "&")
}

// awsURIEncode mã hóa URI chuẩn RFC 3986 theo yêu cầu SigV4, giữ nguyên dấu / khi encodeSlash là false.
func awsURIEncode(input string, encodeSlash bool) string {
	var b strings.Builder
	for i := 0; i < len(input); i++ {
		c := input[i]
		if (c >= 'A' && c <= 'Z') ||
			(c >= 'a' && c <= 'z') ||
			(c >= '0' && c <= '9') ||
			c == '_' || c == '-' || c == '~' || c == '.' ||
			(c == '/' && !encodeSlash) {
			b.WriteByte(c)
		} else {
			b.WriteString(fmt.Sprintf("%%%02X", c))
		}
	}
	return b.String()
}
