# Tài liệu REST & WebSocket API (`docs/api.md`)

Tài liệu mô tả toàn bộ endpoint hiện có trong `discord-clone-api/internal/router/router.go` (xem thêm hợp đồng nền tảng tại [api/openapi.yaml](../api/openapi.yaml)).

- **Base URL (Dev):** `http://localhost:8080`
- **Định dạng:** `application/json; charset=utf-8` (`camelCase`), trừ endpoint upload ảnh dùng `multipart/form-data` hoặc binary body.
- **Xác thực:** JWT Bearer (`Authorization: Bearer <accessToken>`, `HS256`, TTL mặc định `15m`).
- **Refresh Token:** 32 byte ngẫu nhiên (Base64URL), lưu SHA-256 trên Redis (`refresh:{hash}`, TTL `7 ngày`), xoay vòng nguyên tử bằng `GETDEL`.

---

## 1. Quy ước chung

### 1.1. Headers
| Header | Hướng | Mô tả |
| :--- | :--- | :--- |
| `Authorization` | Request | `Bearer <accessToken>` cho endpoint yêu cầu đăng nhập. |
| `Content-Type` | Request / Response | `application/json` (hoặc `multipart/form-data` khi upload ảnh). |
| `X-Request-ID` | Request / Response | Trace ID (server tự sinh `UUIDv7` nếu thiếu/không hợp lệ). |
| `Retry-After` | Response (`429`) | Số giây tối thiểu trước khi gửi lại request. |

### 1.2. CORS (Allowed Origins)
Cấu hình qua `CORS_ALLOWED_ORIGINS`, mặc định:
- `http://localhost:5173`, `http://127.0.0.1:5173`
- `tauri://localhost`, `http://tauri.localhost`, `https://tauri.localhost`

Methods: `GET, POST, PUT, PATCH, DELETE, OPTIONS`.  
Allowed headers: `Authorization, Content-Type, X-Request-ID`.  
Exposed headers: `X-Request-ID, Retry-After`.

### 1.3. Cấu trúc lỗi chuẩn
```json
{
  "error": {
    "code": "INVALID_CREDENTIALS",
    "message": "invalid username/email or password"
  }
}
```

| HTTP | Mã `error.code` tiêu biểu | Ý nghĩa |
| :--- | :--- | :--- |
| `400` | `VALIDATION_ERROR`, `INVITE_EXPIRED`, `INVITE_EXHAUSTED` | Dữ liệu không hợp lệ hoặc mã mời hết hạn/hết lượt. |
| `401` | `UNAUTHORIZED`, `INVALID_CREDENTIALS`, `INVALID_REFRESH_TOKEN`, `INVALID_TICKET` | Thiếu/sai token, mật khẩu hoặc vé WebSocket. |
| `403` | `FORBIDDEN` | Không có quyền truy cập/thực hiện thao tác. |
| `404` | `USER_NOT_FOUND`, `GUILD_NOT_FOUND`, `CHANNEL_NOT_FOUND`, `MESSAGE_NOT_FOUND`, `INVITE_NOT_FOUND`, `ATTACHMENT_NOT_FOUND` | Không tìm thấy tài nguyên. |
| `409` | `USERNAME_TAKEN`, `EMAIL_TAKEN`, `ALREADY_MEMBER`, `CHANNEL_NAME_TAKEN`, `CONFLICT` | Xung đột dữ liệu. |
| `413` | `FILE_TOO_LARGE` | Ảnh upload vượt quá `ATTACHMENT_MAX_BYTES` (mặc định 5 MiB). |
| `429` | `RATE_LIMITED` | Vượt giới hạn tần suất (kèm `Retry-After`). |
| `500` | `INTERNAL_ERROR` | Lỗi nội bộ server. |
| `503` | *(xem `/readyz`)* | PostgreSQL hoặc Redis chưa sẵn sàng. |

---

## 2. Health & Readiness

- **`GET /healthz`**: Kiểm tra tiến trình sống → `200 { "status": "ok" }`.
- **`GET /readyz`**: Kiểm tra PostgreSQL & Redis (timeout 2s) → `200 { "status": "ready", "checks": { "postgres": "ok", "redis": "ok" } }` hoặc `503 { "status": "not_ready", ... }`.

---

## 3. Authentication (`/api/v1/auth`)

| Method & Path | Auth | Mô tả |
| :--- | :---: | :--- |
| `POST /api/v1/auth/register` | Không | Tạo user (`UUIDv7`, `bcrypt`), trả `201 AuthResponse`. `username` 3–32 ký tự (`^[a-zA-Z0-9._-]{3,32}$`), `email` ≤ 254 ký tự, `displayName` 1–64, `password` 8 ký tự – 72 byte. |
| `POST /api/v1/auth/login` | Không | Đăng nhập bằng `login` (username hoặc email) + `password`. Rate limit mặc định `10 req / 1m / IP` (`rl:login:{ip}`). |
| `POST /api/v1/auth/refresh` | Không | Body `{ refreshToken }`. Tiêu thụ nguyên tử `GETDEL` và cấp cặp token mới. |
| `POST /api/v1/auth/logout` | Có | Body `{ refreshToken }`. Thu hồi khỏi Redis, trả `204`. |

---

## 4. Users & Direct Messages (1-1 DM)

Tất cả endpoint yêu cầu `Authorization: Bearer <accessToken>`.

| Method & Path | Mô tả |
| :--- | :--- |
| `GET /api/v1/users/@me` | Lấy hồ sơ người dùng hiện tại. |
| `PATCH /api/v1/users/@me` | Cập nhật `displayName` và/hoặc `avatarUrl` (bỏ qua: giữ nguyên; `null`/`""`: xóa; URL phải là `http://`, `https://`, hoặc đường dẫn ảnh nội bộ `/api/v1/media/users/...`, ≤ 2048 ký tự). Phát `USER_UPDATE` qua WebSocket. |
| `POST /api/v1/users/@me/avatar` | Tải lên ảnh đại diện người dùng qua multipart form field `"file"` (PNG/JPEG/WebP/GIF, kiểm tra magic bytes, giới hạn `ATTACHMENT_MAX_BYTES`), lưu vào `ObjectStore`, cập nhật `avatar_url`, xóa ảnh cũ best-effort và phát `USER_UPDATE`. |
| `GET /api/v1/users/search?q=<kw>&limit=<1..20>` | Tìm user công khai (không trả `email`, tự loại trừ chính người gọi). `limit` mặc định `15`. |
| `GET /api/v1/dms` | Liệt kê các cuộc trò chuyện DM 1-1 của người gọi kèm `peer` và `lastMessageAt`. |
| `POST /api/v1/dms` | Body `{ "recipientId": "<uuid>" }`. Tạo mới thread DM (`201`) hoặc trả về thread đã tồn tại giữa 2 user (`200`). |

---

## 5. Guilds, Roles & Invites

Tất cả endpoint yêu cầu `Authorization: Bearer <accessToken>`.

| Method & Path | Quyền | Mô tả |
| :--- | :--- | :--- |
| `POST /api/v1/guilds` | Đã đăng nhập | Tạo server (`name`, `iconUrl?`) trong 1 transaction kèm kênh `#general` và vai trò `owner`. Trả `201`. |
| `GET /api/v1/guilds` | Đã đăng nhập | Liệt kê server người gọi tham gia. |
| `GET /api/v1/guilds/:guildId` | Thành viên | Xem chi tiết server. |
| `PATCH /api/v1/guilds/:guildId` | `owner` | Cập nhật `name` và/hoặc `iconUrl` (`http://`, `https://`, hoặc `/api/v1/media/guilds/...`), phát `GUILD_UPDATE`. |
| `POST /api/v1/guilds/:guildId/icon` | `owner` | Tải lên biểu tượng/ảnh đại diện server qua multipart form field `"file"` (PNG/JPEG/WebP/GIF, kiểm tra magic bytes, giới hạn `ATTACHMENT_MAX_BYTES`), cập nhật `icon_url` và phát `GUILD_UPDATE`. |
| `DELETE /api/v1/guilds/:guildId` | `owner` | Xóa server (cascade), phát `GUILD_DELETE`, trả `204`. |
| `GET /api/v1/guilds/:guildId/members` | Thành viên | Danh sách thành viên kèm `role`, `user` và `online` (`MGET presence:{userID}`). |
| `PATCH /api/v1/guilds/:guildId/members/:userId/role` | `owner` | Body `{ "role": "admin" \| "member" \| "owner" }`. Thăng/hạ vai trò hoặc chuyển quyền `owner`, phát `GUILD_MEMBER_UPDATE`. |
| `DELETE /api/v1/guilds/:guildId/members/@me` | `admin`/`member` | Rời server, gọi `Hub.Unsubscribe`, phát `GUILD_MEMBER_REMOVE`. `owner` bị chặn `403`. |
| `POST /api/v1/guilds/:guildId/invites` | Thành viên | Tạo mã mời 8 ký tự (body tùy chọn `{ maxUses, expiresInHours }`, mặc định hết hạn 7 ngày). |
| `POST /api/v1/invites/:code/accept` | Đã đăng nhập | Tham gia server qua mã mời (transaction `FOR UPDATE`), trả `200 Guild`, phát `GUILD_MEMBER_ADD`. |

---

## 6. Channels

Tất cả endpoint yêu cầu đăng nhập; thao tác ghi chỉ dành cho `owner` hoặc `admin` (`member` → `403`).

| Method & Path | Mô tả |
| :--- | :--- |
| `GET /api/v1/guilds/:guildId/channels` | Danh sách kênh sắp xếp theo `position ASC, created_at ASC, id ASC`. |
| `POST /api/v1/guilds/:guildId/channels` | Tạo kênh văn bản (`name` 1–100, `topic?` ≤ 255). Trùng tên → `409 CHANNEL_NAME_TAKEN`. |
| `PATCH /api/v1/channels/:channelId` | Cập nhật `name` và/hoặc `topic`. |
| `DELETE /api/v1/channels/:channelId` | Xóa kênh, trả `204`. |

---

## 7. Messages, Replies, Reactions & Full-Text Search

Hỗ trợ cả **kênh Guild** và **kênh DM 1-1** (kiểm tra quyền thành viên/participant tương ứng).

### 7.1. Tin nhắn & Replies
| Method & Path | Mô tả |
| :--- | :--- |
| `GET /api/v1/channels/:channelId/messages?before=<uuid>&limit=<1..100>` | Cursor pagination giảm dần theo `UUIDv7` (mặc định `limit=50`). Trả kèm `replyTo`, `reactions`, `attachments`. |
| `POST /api/v1/channels/:channelId/messages` | Gửi tin (`content`, `nonce?`, `replyToId?`, `attachmentIds?`). Cho phép `content` rỗng nếu có `attachmentIds` (tối đa 4 ảnh); tối đa `2.000` ký tự Unicode. Rate limit mặc định `30 tin / 10s / user` (`rl:{userID}:msg`). |
| `PATCH /api/v1/channels/:channelId/messages/:messageId` | Sửa tin (chỉ tác giả), cập nhật `editedAt`, phát `MESSAGE_UPDATE`. |
| `DELETE /api/v1/channels/:channelId/messages/:messageId` | Xóa mềm (tác giả, `owner`, hoặc `admin`), phát `MESSAGE_DELETE`, trả `204`. |

### 7.2. Emoji Reactions
| Method & Path | Mô tả |
| :--- | :--- |
| `PUT /api/v1/channels/:channelId/messages/:messageId/reactions/:emoji` | Thêm reaction (idempotent), phát `MESSAGE_REACTION_ADD`, trả `204`. |
| `DELETE /api/v1/channels/:channelId/messages/:messageId/reactions/:emoji` | Gỡ reaction của người gọi, phát `MESSAGE_REACTION_REMOVE`, trả `204`. |

### 7.3. Tìm kiếm toàn văn trong Guild
- **`GET /api/v1/guilds/:guildId/messages/search?q=<kw>&channelId=<uuid>&limit=<1..50>`**
  - Tìm kiếm toàn văn PostgreSQL (`search_tsv` GIN index), loại trừ tin nhắn đã xóa mềm.
  - `limit` mặc định `25`; `channelId` tùy chọn để lọc 1 kênh.
  - Trả mảng `MessageSearchResultResponse` (bao gồm toàn bộ trường `MessageResponse` và `channelName`).

---

## 8. Attachments (Hình ảnh)

Chỉ chấp nhận **PNG, JPEG, WebP, GIF** đã kiểm tra magic bytes (từ chối SVG/HTML giả mạo đuôi) và giới hạn mặc định `5 MiB` (`ATTACHMENT_MAX_BYTES`).

| Method & Path | Auth | Mô tả |
| :--- | :---: | :--- |
| `POST /api/v1/channels/:channelId/attachments` | Có | Upload trực tiếp qua multipart form field `"file"`. Trả `201 AttachmentResponse` (`id`, `channelId`, `filename`, `contentType`, `sizeBytes`, `width?`, `height?`, `url`, `createdAt`). |
| `POST /api/v1/channels/:channelId/attachments/presign` | Có | Body `{ filename, contentType, sizeBytes }`. Trả `201 { attachment, uploadUrl, method, headers }` (S3/MinIO presigned URL hoặc local upload target). |
| `PUT /api/v1/attachments/:attachmentId/upload` | Có | Nhận binary body để hoàn tất upload khi dùng `STORAGE_DRIVER=local`. |
| `GET /api/v1/attachments/:attachmentId/content` | Không | Stream tệp ảnh với headers bảo mật: `X-Content-Type-Options: nosniff`, `Content-Security-Policy: default-src 'none'`, `Cache-Control: private, max-age=3600`, `Content-Disposition: inline`. |
| `GET /api/v1/media/:kind/:ownerId/:filename` | Không | Stream ảnh đại diện user (`kind=users`) hoặc icon server (`kind=guilds`) theo UUIDv7 bất biến kèm headers bảo mật: `X-Content-Type-Options: nosniff`, `Content-Security-Policy: default-src 'none'`, `Cache-Control: public, max-age=31536000, immutable`, `Content-Disposition: inline`. |

---

## 9. WebSocket Ticket & Gateway (`/ws`)

- **`POST /api/v1/ws/ticket`** *(Auth)*: Cấp vé ngẫu nhiên dùng một lần (Redis `wsticket:{ticket}`, TTL `WS_TICKET_TTL`, mặc định `30s`).
- **`GET /ws?ticket=<ticket>`**: Kiểm tra `Origin` nằm trong `CORS_ALLOWED_ORIGINS` (sai → `403`), tiêu thụ vé bằng `GETDEL` (sai/đã dùng → `401`), gửi `READY` và chuyển tiếp sự kiện từ `guild:{guildID}` và `user:{userID}` (đăng ký động cho DM).
- Danh sách sự kiện và mã đóng chi tiết xem tại [docs/architecture.md §5](architecture.md#5-giao-thức-sự-kiện-websocket).

---

## 10. Biến môi trường cấu hình (`internal/config`)

| Biến | Mặc định (Dev) | Mô tả |
| :--- | :--- | :--- |
| `APP_ENV` | `development` | Môi trường (`development`, `test`, `production`). |
| `HOST` | `127.0.0.1` *(dev)* / *(rỗng trong prod)* | Địa chỉ bind HTTP. |
| `PORT` | `8080` | Cổng lắng nghe HTTP. |
| `LOG_LEVEL` | `info` | Mức log `slog` (`debug`, `info`, `warn`, `error`). |
| `DATABASE_URL` | `postgres://discord:discord_secret_dev@localhost:5432/discord_clone?sslmode=disable` | Chuỗi kết nối PostgreSQL (`pgxpool`). |
| `REDIS_ADDR` | `localhost:6379` | Địa chỉ Redis. |
| `REDIS_PASSWORD` | *(rỗng)* | Mật khẩu Redis. |
| `REDIS_DB` | `0` | Chỉ số database Redis. |
| `JWT_SECRET` | *(dev secret)* | Khóa HS256 (bắt buộc tùy chỉnh ≥ 32 ký tự khi `APP_ENV=production`). |
| `JWT_ACCESS_TTL` | `15m` | Thời hạn Access Token. |
| `JWT_REFRESH_TTL` | `168h` | Thời hạn Refresh Token (7 ngày). |
| `BCRYPT_COST` | `10` | Chi phí băm `bcrypt`. |
| `CORS_ALLOWED_ORIGINS` | `http://localhost:5173,http://127.0.0.1:5173,tauri://localhost,http://tauri.localhost,https://tauri.localhost` | Danh sách origin cho phép, phân tách bằng dấu phẩy. |
| `LOGIN_RATE_LIMIT` | `10` | Giới hạn đăng nhập / cửa sổ / IP. |
| `LOGIN_RATE_WINDOW` | `1m` | Cửa sổ rate limit đăng nhập. |
| `MESSAGE_RATE_LIMIT` | `30` | Giới hạn gửi tin / cửa sổ / user. |
| `MESSAGE_RATE_WINDOW` | `10s` | Cửa sổ rate limit gửi tin nhắn. |
| `WS_TICKET_TTL` | `30s` | TTL của vé nâng cấp WebSocket trên Redis. |
| `WS_HEARTBEAT_INTERVAL` | `25s` | Chu kỳ heartbeat gửi trong frame `READY`. |
| `SHUTDOWN_TIMEOUT` | `10s` | Timeout graceful shutdown. |
| `STORAGE_DRIVER` | `local` | Driver lưu trữ ảnh (`local` hoặc `minio`). |
| `STORAGE_LOCAL_DIR` | `<os.TempDir()>/lumiflux-uploads` | Thư mục lưu cục bộ khi `STORAGE_DRIVER=local` (`/tmp/lumiflux-uploads` trên Linux). |
| `MINIO_ENDPOINT` | `127.0.0.1:9000` | Địa chỉ host:port MinIO/S3. |
| `MINIO_ACCESS_KEY` | `lumiflux_minio` | Access key MinIO. |
| `MINIO_SECRET_KEY` | `lumiflux_minio_secret` | Secret key MinIO. |
| `MINIO_BUCKET` | `lumiflux-attachments` | Tên bucket lưu ảnh. |
| `MINIO_USE_SSL` | `false` | Bật HTTPS khi kết nối MinIO/S3. |
| `ATTACHMENT_MAX_BYTES` | `5242880` | Kích thước ảnh tối đa (mặc định 5 MiB). |
