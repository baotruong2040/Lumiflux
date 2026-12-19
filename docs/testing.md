# Chiến lược Kiểm thử & Số liệu Đo lường (`testing.md`)

---

## 1. Bộ Kiểm thử Tự động & Lệnh chạy

| Tầng kiểm thử | Lệnh chạy | Kết quả gần nhất | Phạm vi |
| :--- | :--- | :---: | :--- |
| **Backend static check** | `cd discord-clone-api && go vet ./...` | **PASS** | Phân tích tĩnh toàn bộ module Go |
| **Backend Unit & Race** | `cd discord-clone-api && go test -race -count=1 ./...` | **PASS** (10/10 package) | Config, JWT/bcrypt/UUIDv7, Services, Storage (`LocalStore`/`MinIOStore`), Router/Middleware, Actor Hub (`goleak`) |
| **Backend Build** | `cd discord-clone-api && go build ./...` | **PASS** | Biên dịch `cmd/api`, `cmd/seed`, `cmd/loadtest` |
| **Backend Live Integration & System Scenarios** | `cd discord-clone-api && RUN_INTEGRATION_TESTS=1 STORAGE_DRIVER=minio go test -v -race -count=1 ./internal/integration/...` | **PASS** (**35/35**) | PostgreSQL 16 + Redis 7 + MinIO thật, 2 instance Pub/Sub, `SYS-01`..`SYS-04`, DM, Replies, Reactions, FTS, Attachments, Role Management |
| **Frontend Automated Suite** | `cd discord-clone-app && npm test` | **PASS** (**39/39**) | Auth/HTTP single-flight, Chat/Message helpers, Gateway/Zod/RESYNC, Custom Theme WCAG AA & CSS injection guard, Markdown XSS guard, Pixel Cursor, DM unread, Reactions, Attachments, Notifications & Tauri Secure Store |
| **Frontend Lint & Build** | `cd discord-clone-app && npm run lint && npm run build` | **PASS** (0 warn/err) | `oxlint` (70 files), `tsc -b && vite build` |
| **Tauri Rust Check / Build** | `cd discord-clone-app/src-tauri && cargo check` / `npx tauri build` | **PASS** | Rust shell + plugins (`notification`, `store`), đóng gói MSI & NSIS Windows |
| **Loadtest & Latency** | `cd discord-clone-api && go run ./cmd/loadtest -clients N -messages 20` | **PASS** | Đo độ trễ `p50`/`p95`/`p99` với 2–500 client WebSocket đồng thời |

---

## 2. Phạm vi Ca kiểm thử & Kịch bản Hệ thống

### 2.1. Nhóm chức năng cốt lõi & tính năng mở rộng
- **Auth & Session (`TC-AUTH-01..06`):** Đăng ký `bcrypt`, chống trùng `CITEXT` (`409`), đăng nhập & Redis hash, xoay vòng refresh token (`GETDEL`), auto-refresh single-flight `401`, rate limit `429` (`10/1m/IP`).
- **Guild, Roles & Channels (`TC-GLD-01..07`, `TC-CHN-01..02`):** Tạo server transaction, chặn `owner` rời (`403`), mời/tham gia (`GUILD_MEMBER_ADD`), mã mời hết hạn/hết lượt (`400`), rời server gỡ subscription (`ADR-007`), xóa server (`GUILD_DELETE`), RBAC kênh (`403`/`409`), thăng/hạ `admin`/`member` & chuyển quyền `owner` (`GUILD_MEMBER_UPDATE`).
- **Messages, Replies, Reactions & Search (`TC-MSG-01..04`):** Validation `1..2000` (hoặc rỗng khi có ảnh), phân trang cursor 1.000 tin `UUIDv7` không trùng/sót, sửa/xóa mềm & RBAC, rate limit `30/10s`, reply cùng kênh & xử lý khi tin gốc bị xóa, reaction idempotent & sync realtime, full-text search `tsvector` lọc theo kênh và bỏ tin đã xóa.
- **1-1 Direct Messages & Dynamic Pub/Sub:** Tìm user loại trừ người gọi, tạo/tái sử dụng thread DM duy nhất, kiểm soát truy cập người thứ ba (`403`), `PubSubNumSub` kênh `user:{id}` tăng/giảm `0 → 1 → 0` theo vòng đời socket, đếm unread DM trên frontend.
- **Attachments (MinIO/Local) & Security:** Upload ảnh multipart & presign, kiểm tra magic bytes (chặn SVG/HTML giả), giới hạn 5 MiB & tối đa 4 ảnh/tin, hydrate qua REST/WS, headers bảo mật `nosniff` & `Content-Security-Policy: default-src 'none'`, traversal protection (gồm cả đường dẫn tuyệt đối Windows).
- **WebSocket Gateway & Hub (`TC-WS-01..07`, `TC-HUB-01..05`):** Vé dùng một lần (`GETDEL`), dedup `nonce`, reconnect + `RESYNC`, Typing (`SET NX EX 3`), Presence multi-tab, 2 instance Pub/Sub, slow consumer (`4002`), shutdown (`1001`), `goleak` & `pprof` sạch.
- **UI, Theme, Markdown, Cursor & Desktop (`TC-UI-01..04`):** IME tiếng Việt, wrap chuỗi 2.000 ký tự, CORS/WS origins (Web + Tauri), WCAG AA cho toàn bộ preset & custom JSON theme (chặn CSS injection), Markdown an toàn (chặn XSS/`javascript:`), Pixel Cursor opt-in (tự tắt trên `coarse` / `reduced-motion`), Desktop Notification filter & Tauri `SecureTokenStorage` migration.

### 2.2. Kịch bản kiểm thử hệ thống tự động (`internal/integration/system_scenarios_test.go`)
- **`SYS-01` (Full Collaborative Lifecycle):** Vòng đời đa vai trò `Owner` / `Admin` / `Member` / `Outsider` từ tạo server, mời thành viên, RBAC kênh, typing, gửi/sửa/xóa tin, rời server (`Unsubscribe`) tới xóa server.
- **`SYS-02` (Auth Security & Replay Protection):** Kiểm tra trùng `CITEXT`, rate limit login `429`, xoay vòng refresh token chống replay, cập nhật `@me`, logout, và vé WS dùng một lần.
- **`SYS-03` (Multi-Instance Scale, Multi-Tab Presence & RESYNC):** 2 instance backend độc lập qua Redis Pub/Sub, mở/đóng nhiều tab, reconnect `RESYNC` khôi phục 12/12 tin lỡ, và phân trang cursor 75 tin không trùng/sót.
- **`SYS-04` (Security Boundaries & Error Handling):** UUID lỗi, biên 2.000/2.001 ký tự Unicode & `nonce` 64/65, cô lập liên guild (`403`), chặn `owner` tự rời, chịu lỗi frame WS JSON hỏng/op lạ mà không sập kết nối.

---

## 3. Số liệu Độ trễ & Benchmark đã đo

| Kịch bản đo | Môi trường / Mạng | Số client | p50 (ms) | p95 (ms) | p99 (ms) | Ghi chú |
| :--- | :--- | :---: | :---: | :---: | :---: | :--- |
| Echo RTT (REST POST → WS `MESSAGE_CREATE`) | Localhost (`127.0.0.1:8080` ↔ `:8081`) | 2 | 2.83 | 4.39 | 5.06 | 20 tin qua Redis Pub/Sub |
| Multi-client Broadcast (`cmd/loadtest`) | Localhost (`127.0.0.1:8080`) | 2 | 4.36 | 5.02 | 6.60 | `40/40` frame (`20` tin) |
| Multi-client Broadcast (`cmd/loadtest`) | Localhost (`127.0.0.1:8080`) | 10 | 4.69 | 5.82 | 9.75 | `200/200` frame |
| Multi-client Broadcast (`cmd/loadtest`) | Localhost (`127.0.0.1:8080`) | 100 | 5.07 | 6.24 | 10.92 | `2.000/2.000` frame |
| Multi-client Broadcast (`cmd/loadtest`) | Localhost (`127.0.0.1:8080`) | 500 | 15.66 | 24.24 | 30.69 | `10.000/10.000` frame |
| `BenchmarkFanout` (Actor Hub) | Go benchmark | 1.000 / 10.000 | — | — | — | `124.688 ns/op` (`6 B/op`) / `1.867.519 ns/op` (`2 B/op`), `0 allocs/op` |
