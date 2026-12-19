# Tài liệu Kiến trúc Hệ thống (`architecture.md`)

---

## 1. Tổng quan Kiến trúc & Quy tắc Phụ thuộc

Hệ thống gồm hai ứng dụng giao tiếp qua **REST API (JSON / multipart)** và **WebSocket**:

- **Backend (`discord-clone-api`):** Viết bằng Go theo mô hình **Clean Architecture** (*mũi tên phụ thuộc chỉ hướng vào trong*).
  ```text
  router ──► controller ──► service ──► domain ◄── repository (postgres, redisstore)
  gateway (WebSocket) ──────┘              ▲
                                           └────── storage (MinIO / LocalStore)
  ```
  - `domain`: Thực thể (`User`, `Guild`, `Channel`, `DMChannel`, `Message`, `Attachment`, `Event`) và interface repository/publisher/`ObjectStore`. Không phụ thuộc `gin`, `pgx`, hay `redis`.
  - `service`: Nghiệp vụ, kiểm tra phân quyền, điều phối repository/storage và phát sự kiện.
  - `repository`: Cài đặt PostgreSQL (`pgx/v5`) và Redis (`go-redis/v9`).
  - `storage`: Cài đặt `domain.ObjectStore` bằng MinIO/S3 (SigV4) hoặc hệ thống tệp cục bộ (`LocalStore`).
  - `controller` & `gateway`: Tầng HTTP/WebSocket, parse/validate DTO, gọi `service` và ánh xạ lỗi domain.
- **Frontend (`discord-clone-app`):** React + TypeScript + Vite, đóng gói Desktop bằng **Tauri 2** (`tauri-plugin-notification`, `tauri-plugin-store`). Toàn bộ logic API, `TanStack Query`, `Zustand` và `GatewayClient` dùng chung giữa Web và Desktop.

---

## 2. Cấu trúc Thư mục Dự án

```text
Lumiflux/
├── discord-clone-api/               # Go Backend
│   ├── cmd/
│   │   ├── api/main.go              # Composition root & graceful shutdown
│   │   ├── seed/main.go             # CLI seed dữ liệu kiểm thử phân trang
│   │   └── loadtest/main.go         # Công cụ đo độ trễ broadcast WebSocket
│   ├── internal/
│   │   ├── config/                  # Đọc cấu hình env / .env
│   │   ├── domain/                  # Thực thể, interface & domain errors
│   │   ├── service/                 # auth, dm, guild, invite, channel, message, attachment, ticket, realtime
│   │   ├── repository/
│   │   │   ├── postgres/            # user, guild, channel, dm, message, attachment, invite
│   │   │   └── redisstore/          # token, ticket, presence, typing, ratelimiter, event_publisher
│   │   ├── storage/                 # local.go (LocalStore), s3_minio.go (MinIOStore SigV4)
│   │   ├── controller/              # HTTP handlers & dto/
│   │   ├── router/                  # Gin routes & middleware (auth, cors, ratelimit, request_id, recover)
│   │   ├── gateway/                 # WebSocket Hub, Client, Handler, Subscriber, protocol
│   │   └── integration/             # Live integration & system scenario tests
│   ├── pkg/                         # jwtutil, hasher, logger, idgen (UUIDv7)
│   ├── migrations/                  # 0001_init .. 0006_message_attachments (.up/.down.sql)
│   └── deployments/                 # docker-compose.yml (PostgreSQL 16, Redis 7, MinIO), .env.example
├── discord-clone-app/               # React + TypeScript + Tauri 2
│   ├── src/
│   │   ├── app/                     # App root, router, providers
│   │   ├── core/
│   │   │   ├── api/                 # httpClient (auto refresh 401), auth/guild/channel/message/dm/attachment APIs
│   │   │   ├── gateway/             # GatewayClient (heartbeat, backoff, RESYNC) & events.ts (Zod)
│   │   │   └── platform/            # storage.ts (StorageAdapter, SecureTokenStorage), notifications.ts
│   │   ├── cursor/                  # PixelCursor opt-in & reduced-motion guard
│   │   ├── theme/                   # tokens.css, applyTheme.ts (WCAG AA presets + custom JSON), themeStore.ts
│   │   ├── features/
│   │   │   ├── auth/                # Login/Register & authStore
│   │   │   ├── chat/                # MessageList, MessageComposer, Markdown, Lightbox, SearchMessagesModal
│   │   │   ├── dm/                  # DirectMessageSidebar, StartDmModal, dmStore (unread)
│   │   │   ├── notifications/       # notificationStore
│   │   │   ├── realtime/            # realtimeHandlers, useGatewayConnection, typingStore
│   │   │   └── workspace/           # ServerBar, ChannelSidebar, ChatArea, SettingsModal, WorkspacePage
│   │   └── styles/                  # global.css
│   ├── src-tauri/                   # Tauri 2 Rust shell, capabilities & tauri.conf.json
│   └── tests/                       # Bộ unit test tự động (scripts/run-tests.mjs)
├── .github/workflows/
│   ├── ci.yml                       # CI: go vet, go test -race, oxlint, npm test, vite build
│   └── release.yml                  # Đóng gói & phát hành Desktop Tauri theo tag v*
├── docs/                            # Tài liệu kiến trúc, ADR, API, kiểm thử, backlog
├── api/openapi.yaml                 # Hợp đồng OpenAPI 3.0.3 (cơ sở REST v1)
├── Makefile                         # Lệnh tắt dev, migrate, test, seed, loadtest
├── README.md
└── README.vi.md
```

---

## 3. Luồng Dữ liệu Thời gian thực (Guild & 1-1 DM)

```text
Client A (Web / Tauri)
   │
   │ 1. POST /api/v1/channels/:id/messages { content, nonce, replyToId?, attachmentIds? }
   ▼
MessageController ──► MessageService
                           │
                           ├─► 2. Kiểm tra thành viên (Guild hoặc DM) & validate
                           ├─► 3. PostgreSQL: INSERT INTO messages (UUIDv7) + gắn attachments
                           └─► 4. Redis Pub/Sub:
                                    • Guild channel: PUBLISH guild:{guildID}
                                    • DM channel:    PUBLISH user:{userID} (cho từng participant)
                                         │
                                         ▼
                                Gateway Subscriber (mọi instance BE)
                                         │
                                         ▼
                                Hub.Run (Single-goroutine Actor)
                                  └─► c.Enqueue(frame) (non-blocking)
                                         │
                         ┌───────────────┴───────────────┐
                         ▼                               ▼
                 Client A (writePump)            Client B (writePump)
                 (dedup theo nonce)              (cập nhật realtime)
```

- Nếu bước `PUBLISH` lỗi, service ghi log `Warn` và vẫn trả `201`: PostgreSQL là nguồn chân lý duy nhất (*single source of truth*), client khôi phục qua `RESYNC`.
- Với **1-1 Direct Messages**, `gateway.Subscriber` **subscribe động** kênh `user:{userID}` khi user mở kết nối WebSocket đầu tiên trên instance và tự **unsubscribe** khi kết nối cuối cùng đóng.

### Nguyên tắc Concurrency của WebSocket Hub
- **Actor Model:** Chỉ goroutine `Hub.Run(ctx)` được đọc/ghi các map kết nối, loại bỏ mutex chéo và data race.
- **2 Goroutine mỗi kết nối:** `readPump` (nhận frame, gia hạn pong) và `writePump` (gửi từ channel đệm `256` phần tử).
- **Chống Slow Consumer:** Tràn hàng đợi `send` (256 frame) → ngắt riêng client đó bằng mã `4002`; client tự reconnect và `RESYNC`.
- **Presence nhiều tab:** Theo dõi danh sách kết nối theo `userID`; chỉ phát `PRESENCE_UPDATE` `offline` khi tab cuối cùng đóng.
- **Graceful Shutdown:** Hủy `ctx` → `Hub.Run` đóng mọi kết nối bằng mã `1001` → `http.Server.Shutdown` (timeout mặc định `10s`).

---

## 4. Thiết kế Cơ sở dữ liệu & Lưu trữ

### 4.1. Chín bảng PostgreSQL (migrations `0001`–`0006`)
1. `users`: `id (UUID PK)`, `username (CITEXT UNIQUE)`, `email (CITEXT UNIQUE)`, `display_name`, `password_hash`, `avatar_url`, `created_at`.
2. `guilds`: `id (UUID PK)`, `name`, `icon_url`, `owner_id (FK -> users.id)`, `created_at`.
3. `guild_members`: `guild_id (FK)`, `user_id (FK)`, `nickname`, `role ('owner'|'admin'|'member')`, `joined_at` — `PRIMARY KEY (guild_id, user_id)`.
4. `channels`: `id (UUID PK)`, `guild_id (UUID NULL FK)`, `name`, `type (0=text, 1=voice reserved, 2=DM)`, `topic`, `position`, `created_at`. Ràng buộc `chk_channels_dm_guild`: `(type = 2 AND guild_id IS NULL) OR (type <> 2 AND guild_id IS NOT NULL)`; unique index `(guild_id, name) WHERE guild_id IS NOT NULL`.
5. `dm_participants`: `channel_id (FK -> channels.id)`, `user_id (FK -> users.id)`, `created_at` — `PRIMARY KEY (channel_id, user_id)`, index `(user_id, channel_id)`.
6. `messages`: `id (UUIDv7 PK)`, `channel_id (FK)`, `author_id (FK)`, `content (CHECK char_length 0..2000)`, `reply_to_id (UUID NULL FK -> messages.id ON DELETE SET NULL)`, `search_tsv (tsvector GENERATED STORED)`, `edited_at`, `deleted_at`, `created_at` — index `(channel_id, id DESC)`, `(reply_to_id) WHERE reply_to_id IS NOT NULL`, GIN `(search_tsv) WHERE deleted_at IS NULL`.
7. `message_reactions`: `message_id (FK)`, `user_id (FK)`, `emoji (VARCHAR(32))`, `created_at` — `PRIMARY KEY (message_id, user_id, emoji)`.
8. `message_attachments`: `id (UUID PK)`, `channel_id (FK)`, `message_id (UUID NULL FK)`, `uploader_id (FK)`, `filename`, `content_type`, `size_bytes`, `storage_key (UNIQUE)`, `width`, `height`, `created_at`.
9. `invites`: `code (VARCHAR(12) PK)`, `guild_id (FK)`, `created_by (FK)`, `max_uses`, `uses`, `expires_at`, `created_at`.

### 4.2. Cấu trúc Key & Pub/Sub trên Redis
| Key / Channel | Kiểu dữ liệu | TTL | Mục đích |
| :--- | :--- | :--- | :--- |
| `refresh:{hash}` | String (`userID`) | 7 ngày | Lưu hash refresh token để xoay vòng (`GETDEL`) và thu hồi |
| `wsticket:{ticket}` | String (`userID`) | 30 giây | Vé nâng cấp WebSocket dùng một lần (`GETDEL`) |
| `presence:{userID}` | String (`online`) | 60 giây | Trạng thái trực tuyến, gia hạn mỗi nhịp `HEARTBEAT` |
| `typing:{channelID}:{userID}` | String (`1`) | 3 giây | Rate limit sự kiện `TYPING_START` (`SET NX EX 3`) |
| `rl:{userID}:msg` | Counter (`INCR`) | 10 giây | Giới hạn 30 tin / 10 giây / user |
| `rl:login:{ip}` | Counter (`INCR`) | 60 giây | Giới hạn 10 lần đăng nhập / phút / IP |
| `guild:{guildID}` | Pub/Sub Channel | Không | Phát tán sự kiện realtime cho từng guild |
| `user:{userID}` | Pub/Sub Channel (động) | Không | Phát tán sự kiện realtime DM 1-1 tới đúng user đang online |

### 4.3. Object Storage (`internal/storage`)
- `STORAGE_DRIVER=minio`: `MinIOStore` giao tiếp S3-compatible bằng chữ ký AWS SigV4 (tự tạo bucket nếu chưa có, hỗ trợ `PresignPut`).
- `STORAGE_DRIVER=local`: `LocalStore` lưu vào thư mục cục bộ (`os.TempDir()/lumiflux-uploads` mặc định), chặn path traversal và đường dẫn tuyệt đối (kể cả prefix ổ đĩa Windows).

---

## 5. Giao thức Sự kiện WebSocket

Phong bì JSON thống nhất: `{"t": "<EVENT_NAME>", "d": <PAYLOAD>}`.

- **Server → Client:**
  - `READY`: `{ userId, guildIds, heartbeatIntervalMs }`
  - `HEARTBEAT_ACK`: `{}`
  - `ERROR`: `{ code, message }`
  - `MESSAGE_CREATE`: `{ id, channelId, guildId (null nếu DM), author, content, nonce, replyToId?, replyTo?, attachments?, editedAt, createdAt }`
  - `MESSAGE_UPDATE`: `{ id, channelId, guildId, content, editedAt }`
  - `MESSAGE_DELETE`: `{ id, channelId, guildId }`
  - `MESSAGE_REACTION_ADD` / `MESSAGE_REACTION_REMOVE`: `{ channelId, messageId, userId, emoji }`
  - `USER_TYPING`: `{ channelId, guildId (null nếu DM), userId, username, timestamp }`
  - `PRESENCE_UPDATE`: `{ userId, status }` (`online` | `offline`)
  - `GUILD_MEMBER_ADD`: `{ guildId, user, role, nickname, joinedAt }`
  - `GUILD_MEMBER_UPDATE`: `{ guildId, userId, role }`
  - `GUILD_MEMBER_REMOVE`: `{ guildId, user }`
  - `GUILD_UPDATE`: `{ guild: { id, name, iconUrl, ownerId, createdAt } }`
  - `GUILD_DELETE`: `{ guildId }`
  - `USER_UPDATE`: `{ user: { id, username, displayName, avatarUrl } }`
  - `CHANNEL_CREATE` / `CHANNEL_UPDATE` / `CHANNEL_DELETE`: `{ guildId, channel }`
- **Client → Server:**
  - `HEARTBEAT`: Gửi mỗi `heartbeatIntervalMs` (25 giây)
  - `TYPING_START`: `{ channelId }` (rate limit 1 lần / 3 giây)
- **Mã đóng kết nối:**
  - `1000`: đóng bình thường; `1001`: server shutdown.
  - `4002`: slow consumer (tràn buffer `256`) — server đóng; client reconnect & `RESYNC`.
  - `4003`: quá `10s` không nhận `HEARTBEAT_ACK` — client đóng, reconnect & `RESYNC`.
  - Vé WS sai/hết hạn: server từ chối bằng HTTP `401` ngay ở bước nâng cấp.
