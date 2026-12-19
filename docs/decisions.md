# Nhật ký Quyết định Kiến trúc (`decisions.md`)

Tài liệu ghi lại các quyết định kỹ thuật đang có hiệu lực cho **Lumiflux** để đảm bảo tính nhất quán giữa Backend, Frontend và Desktop.

---

## ADR-001: Ngăn xếp công nghệ và chiến lược đa nền tảng
- **Trạng thái:** Đã chốt
- **Quyết định:** Frontend dùng React + TypeScript + Vite và đóng gói Desktop bằng **Tauri 2** (chung một codebase); Backend dùng Go (`gin-gonic/gin`, `gorilla/websocket`) theo **Clean Architecture**; lưu trữ bằng PostgreSQL (`pgx/v5`, migration `golang-migrate`) và Redis (`go-redis/v9`).

## ADR-002: Định danh UUIDv7 và phân trang Cursor
- **Trạng thái:** Đã chốt
- **Quyết định:** Sinh khóa chính `UUIDv7` ở tầng Go (`google/uuid`); phân trang lịch sử tin nhắn dùng cursor `id < $before ORDER BY id DESC LIMIT $limit` thay vì `OFFSET`.
- **Lý do:** `UUIDv7` sắp xếp tự nhiên theo thời gian, giữ hiệu năng truy vấn trên index `(channel_id, id DESC)` ổn định $O(\log N)$.

## ADR-003: Gửi tin qua REST, phát tán qua WebSocket & Redis Pub/Sub
- **Trạng thái:** Đã chốt
- **Quyết định:** Mọi thao tác ghi đi qua REST để lưu PostgreSQL trước, sau đó publish sự kiện lên Redis Pub/Sub để các instance WebSocket Hub chuyển tiếp xuống client. Client khử trùng optimistic update bằng `nonce` và đồng bộ lại qua `RESYNC` sau khi reconnect.

## ADR-004: Xác thực WebSocket bằng Ticket dùng một lần
- **Trạng thái:** Đã chốt
- **Quyết định:** Client gọi `POST /api/v1/ws/ticket` (header `Authorization: Bearer`) nhận vé lưu tại Redis (`wsticket:{ticket}`, TTL 30s). Khi nâng cấp `GET /ws?ticket=...`, server tiêu thụ nguyên tử bằng `GETDEL`.

## ADR-005: Quyền tạo mã mời (Invite)
- **Trạng thái:** Đã chốt
- **Quyết định:** Mọi thành viên trong server (`owner`, `admin`, `member`) đều có thể tạo mã mời qua `POST /api/v1/guilds/:guildId/invites` (mặc định hết hạn 7 ngày, không giới hạn `max_uses`).

## ADR-006: Quy tắc rời server của Owner
- **Trạng thái:** Đã chốt
- **Quyết định:** Chặn `owner` gọi `DELETE /api/v1/guilds/:guildId/members/@me` (`403 FORBIDDEN`). Để thoát, `owner` phải chuyển quyền sở hữu cho thành viên khác (ADR-014) hoặc xóa server.

## ADR-007: Hủy đăng ký luồng WebSocket khi rời server (`hub.Unsubscribe`)
- **Trạng thái:** Đã chốt
- **Quyết định:** Khi user rời server, Service gọi `hub.Unsubscribe(userID, guildID)` để gỡ toàn bộ kết nối WebSocket đang mở khỏi nhóm nhận sự kiện của `guildID`, ngăn rò rỉ dữ liệu realtime.

## ADR-008: Lưu trữ Token trên Web và Tauri 2
- **Trạng thái:** Đã chốt (đã nâng cấp)
- **Quyết định:** Truy cập lưu trữ qua `StorageAdapter` và `SecureTokenStorage` trong `src/core/platform/storage.ts`. Trên Desktop (Tauri 2), token xác thực được lưu qua `tauri-plugin-store` (`auth.secure.json`) và tự migrate từ `localStorage` cũ; trên Web dùng `localStorage`.

## ADR-010: Quy ước lỗi, mã lỗi mã mời và rate limit
- **Trạng thái:** Đã chốt
- **Quyết định:** Mọi lỗi trả `{"error": {"code", "message"}}`. Mã mời hết hạn/hết lượt trả `400` (`INVITE_EXPIRED`, `INVITE_EXHAUSTED`). Rate limit trả `429 RATE_LIMITED` kèm `Retry-After` (30 tin / 10s / user; 10 lần đăng nhập / phút / IP).

## ADR-011: RESYNC thay cache thay vì ghép
- **Trạng thái:** Đã chốt
- **Quyết định:** Từ lần `READY` thứ hai trở đi, client invalidate cache `['guilds']`, `['channels']`, `['members']`, `['messages']`, `['dms']` và tải lại từ REST để bắt kịp cả tin mới lẫn tin sửa/xóa trong lúc mất mạng.

## ADR-012: Presence offline do Hub phát
- **Trạng thái:** Đã chốt
- **Quyết định:** Khi kết nối cuối cùng của user đóng, Hub phát `PRESENCE_UPDATE` `offline`. Key `presence:{userID}` (TTL 60s) đóng vai trò dự phòng cho `GET /members` khi server dừng đột ngột.

## ADR-013: Vé WebSocket sai trả HTTP 401
- **Trạng thái:** Đã chốt
- **Quyết định:** Vé sai/hết hạn bị từ chối bằng HTTP `401` ngay ở bước nâng cấp WebSocket. Mã đóng `4002` dùng cho slow consumer và `4003` do client tự đóng khi timeout `HEARTBEAT_ACK`.

## ADR-014: Quản lý vai trò thành viên và chuyển quyền Owner
- **Trạng thái:** Đã chốt (đã triển khai)
- **Quyết định:** Cung cấp `PATCH /api/v1/guilds/:guildId/members/:userId/role` (chỉ `owner`) để thăng/hạ `admin`/`member` hoặc chuyển quyền `owner`, đồng bộ realtime qua sự kiện `GUILD_MEMBER_UPDATE`.

## ADR-015: Dynamic Redis Pub/Sub cho 1-1 Direct Messages
- **Trạng thái:** Đã chốt
- **Quyết định:** Thay vì đăng ký toàn bộ user ngay khi khởi động, `gateway.Subscriber` subscribe động kênh `user:{userID}` khi user mở kết nối WebSocket đầu tiên trên instance và tự unsubscribe khi kết nối cuối cùng đóng. Tin nhắn và typing DM phát trực tiếp vào `user:{userID}` của 2 participant với `guildId: null`.

## ADR-016: Lưu trữ ảnh đính kèm qua `ObjectStore` và headers bảo mật
- **Trạng thái:** Đã chốt
- **Quyết định:** Tách lớp lưu trữ sau interface `domain.ObjectStore` với 2 cài đặt: `MinIOStore` (S3 SigV4) và `LocalStore` (chặn path traversal và đường dẫn tuyệt đối đa nền tảng). Mọi ảnh upload được kiểm tra magic bytes (chỉ PNG/JPEG/WebP/GIF, mặc định ≤ 5 MiB) và phục vụ qua `/api/v1/attachments/:attachmentId/content` kèm `X-Content-Type-Options: nosniff` và `Content-Security-Policy: default-src 'none'`.

## ADR-017: Tìm kiếm toàn văn bằng PostgreSQL `tsvector` + GIN
- **Trạng thái:** Đã chốt
- **Quyết định:** Dùng cột generated `search_tsv` (`to_tsvector('simple', coalesce(content, ''))`) kết hợp GIN index `WHERE deleted_at IS NULL` để phục vụ `GET /api/v1/guilds/:guildId/messages/search` nhanh và không phát sinh hạ tầng search riêng.
