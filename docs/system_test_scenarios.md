# Kịch bản Kiểm thử Hệ thống & Tổng hợp Kết quả (`system_test_scenarios.md`)

Tài liệu này mô tả bộ kịch bản kiểm thử hệ thống đầu-cuối (End-to-End System Scenarios) và bộ kiểm thử tự động Frontend/Backend của **Lumiflux**, bổ sung cho ma trận ca kiểm thử chức năng trong [testing.md](testing.md).

---

## 1. Kiến trúc Bộ kiểm thử Tự động

| Tầng kiểm thử | Đường dẫn | Công cụ & Lệnh chạy | Phạm vi bao phủ |
| :--- | :--- | :--- | :--- |
| **Backend Unit & Race** | `discord-clone-api/internal/{config,gateway,router,service}`, `pkg/*` | `go vet ./...` & `go test -v -race -count=1 ./...` | Cấu hình, JWT/bcrypt/UUIDv7, Business logic & RBAC, HTTP Router/Middleware, Actor Hub (`goleak`, `4002`, `1001`, multi-tab presence), Redis Subscriber FIFO. |
| **Backend Integration & System Scenarios** | `discord-clone-api/internal/integration/*_test.go` (gồm `system_scenarios_test.go`) | `RUN_INTEGRATION_TESTS=1 go test -v -race -count=1 ./internal/integration/...` | PostgreSQL 16 + Redis 7 thật, Redis Pub/Sub 2 instance độc lập, WebSocket ticket `GETDEL`, cursor pagination 1.000 tin, rate limit, `SYS-01`..`SYS-04`. |
| **Frontend Automated Suite** | `discord-clone-app/tests/*.test.ts` (`scripts/run-tests.mjs`) | `npm run lint`, `npm test`, `npm run build` | `StorageAdapter`, `authSchemas` (UTF-8 72-byte), `httpClient` single-flight refresh `401`, `workspaceHelpers`, `messageHelpers` (`nonce` dedup & pagination), `GatewayClient` (Zod, `4003`, backoff+jitter, `RESYNC`), `typingStore`, `PRESENCE_UPDATE`, WCAG AA contrast (`16/16` cặp token). |
| **Desktop Shell (Tauri 2)** | `discord-clone-app/src-tauri/` | `cargo check` / `npx tauri build` | Biên dịch Rust shell, cấu hình CSP & bundle Windows (`.msi`, `-setup.exe`). |
| **Loadtest & Latency** | `discord-clone-api/cmd/loadtest/main.go` | `go run ./cmd/loadtest -clients N -messages 20` | Đo `p50`/`p95`/`p99` với `2`, `10`, `100`, `500` client WebSocket đồng thời. |

---

## 2. Chi tiết các Kịch bản Kiểm thử Hệ thống (`SYS-01` – `SYS-05`)

### `SYS-01` — Vòng đời Cộng tác Nhóm Đa vai trò (Full Collaborative Lifecycle)
- **Kiểm thử tự động:** `TestSystemScenario_SYS01_FullCollaborativeLifecycle` (`discord-clone-api/internal/integration/system_scenarios_test.go`)
- **Tác nhân:** `Owner`, `Admin` (nâng quyền qua SQL), `Member`, `Outsider`.
- **Các bước & Kết quả kỳ vọng:**
  1. `Owner` tạo server `SYS01 Team HQ` → tự sinh kênh `#general` và gán vai trò `owner`; mở kết nối WS nhận `READY`.
  2. `Owner` tạo mã mời; `Admin` và `Member` tham gia → `Owner` nhận `GUILD_MEMBER_ADD` realtime cho từng người.
  3. Kiểm tra RBAC kênh: `Member` gọi `POST`/`DELETE` kênh → `403 FORBIDDEN`; `Admin` tạo `#dev` (`CHANNEL_CREATE`), trùng tên `#dev` → `409 CONFLICT`, cập nhật mô tả (`CHANNEL_UPDATE`), tạo & xóa `#temp` (`CHANNEL_DELETE`) — cả 3 thành viên nhận sự kiện realtime.
  4. `Member` gửi 2 `TYPING_START` liên tiếp trong `#dev` → khóa Redis `typing:{channel}:{user}` có `0 < TTL ≤ 3s` (`SET NX EX 3`), toàn bộ thành viên chỉ nhận **1** `USER_TYPING`.
  5. `Member` gửi tin kèm `nonce` (`MESSAGE_CREATE`), sửa tin (`MESSAGE_UPDATE`, `editedAt != null`); `Owner` thử sửa tin của `Member` → `403`; `Admin` xóa mềm tin của `Member` (`204`, `MESSAGE_DELETE`, ẩn khỏi `GET /messages`).
  6. `Member` rời server (`DELETE /guilds/:id/members/@me`) → `Owner` & `Admin` nhận `GUILD_MEMBER_REMOVE`; tin nhắn tiếp theo không gửi tới tab đang mở của `Member` (ADR-007).
  7. `Owner` xóa server → `Owner` & `Admin` nhận `GUILD_DELETE`; gọi lại `GET /guilds/:id` trả `404`.

### `SYS-02` — Bảo mật Xác thực, Xoay vòng Phiên & Chống Tấn công Replay
- **Kiểm thử tự động:** `TestSystemScenario_SYS02_AuthSecurityAndSessionRecovery` (`system_scenarios_test.go`)
- **Các bước & Kết quả kỳ vọng:**
  1. Đăng ký trùng `username` hoặc `email` khác chữ hoa/thường → `409 Conflict` (`CITEXT`).
  2. Đăng nhập sai mật khẩu 10 lần từ cùng IP (`198.51.100.77`) → `401`; lần thứ 11 → `429 RATE_LIMITED` kèm header `Retry-After`.
  3. Gọi `POST /auth/refresh` cấp cặp token mới (xoay vòng nguyên tử `GETDEL`); dùng lại refresh token cũ → `401`.
  4. Cập nhật hồ sơ `PATCH /users/@me` (`displayName` tiếng Việt + `avatarUrl`) → phản ánh ngay trên `GET /users/@me`.
  5. Gọi `POST /auth/logout` thu hồi refresh token mới → dùng lại trả `401`.
  6. Xin vé `POST /api/v1/ws/ticket` → nâng cấp `/ws?ticket=...` thành công lần 1, dùng lại vé cũ trả `401`.

### `SYS-03` — Mở rộng Đa Instance (Redis Pub/Sub), Multi-Tab Presence, `RESYNC` & Phân trang Cursor
- **Kiểm thử tự động:** `TestSystemScenario_SYS03_MultiInstanceScaleResyncAndMultiTab` (`system_scenarios_test.go`)
- **Kiến trúc kiểm thử:** 2 instance backend độc lập (`ts1` & `ts2`) cùng nối PostgreSQL + Redis.
- **Các bước & Kết quả kỳ vọng:**
  1. User A nối `ts1`; User B mở 2 tab (`tab1B`, `tab2B`) trên `ts2` → User A nhận `PRESENCE_UPDATE` `online` qua Redis Pub/Sub.
  2. Đóng `tab1B` → User B vẫn `online`, tin nhắn từ A trên `ts1` vẫn đến `tab2B` trên `ts2`.
  3. Đóng `tab2B` (tab cuối) → User A nhận `PRESENCE_UPDATE` `offline`.
  4. Khi User B ngoại tuyến, User A gửi 12 tin lên `ts1`; User B kết nối lại `ts2` với vé mới và thực thi `RESYNC` (`GET /messages?limit=50`) → khôi phục đủ 12/12 tin bị lỡ.
  5. Bổ sung tổng cộng 75 tin nhắn trong kênh, đọc tuần tự qua `?limit=25&before=<id>` → đọc đúng 3 trang đầy (25 tin/trang) + trang 4 rỗng, thứ tự `UUIDv7` giảm dần nghiêm ngặt, 0 trùng lặp, 0 bỏ sót.

### `SYS-04` — Kiểm thử Biên Dữ liệu, Cô lập Tenant & Khả năng Chịu lỗi Giao thức
- **Kiểm thử tự động:** `TestSystemScenario_SYS04_SecurityBoundariesAndErrorHandling` (`system_scenarios_test.go`)
- **Các bước & Kết quả kỳ vọng:**
  1. Truyền UUID sai định dạng ở path/query → `400 VALIDATION_ERROR`.
  2. Tin nhắn toàn khoảng trắng → `400`; đúng 2.000 ký tự Unicode (tiếng Việt + emoji) kèm `nonce` 64 ký tự → `201`; 2.001 ký tự hoặc `nonce` 65 ký tự → `400`.
  3. Cô lập liên server (cross-guild isolation): chủ server B gọi `GET/POST` guild/channel/member/invite/message của server A → tất cả trả `403 FORBIDDEN`.
  4. `Owner` tự rời server của mình → `403 FORBIDDEN` (ADR-006).
  5. Gửi frame JSON hỏng (`{malformed`) và sự kiện lạ (`NON_EXISTENT_OP`) qua WebSocket → nhận frame `ERROR` (`INVALID_FRAME`, `UNKNOWN_EVENT`) nhưng kết nối không bị sập (`HEARTBEAT` tiếp theo vẫn trả `HEARTBEAT_ACK`).

### `SYS-05` — Kịch bản Giao diện Trình duyệt Đầu-Cuối (Web UI Multi-Tab)
- **Phạm vi:** Đăng ký → tạo server → mở 2 tab song song → kiểm tra Member List nhóm `Trực tuyến — 1` → gửi tin tiếng Việt (`nonce` dedup không lặp) → sửa `(đã chỉnh sửa)` → xóa mềm → tạo/xóa kênh → đóng tab phụ giữ `online` → xóa server (`GUILD_DELETE`) → đăng xuất, `0` lỗi Console/CORS.
- **Trạng thái:** Đã nghiệm thu thực tế trên Chrome (`http://127.0.0.1:5173`, `0` lỗi console/CORS) trong bản build Ngày 13–14 *(phiên chạy tổng hợp tự động hiện tại bỏ qua bước gắn Chrome live do Chrome remote debugging đang tắt)*.

---

## 3. Tổng hợp Kết quả Thực chạy (28/11/2026)

| Hạng mục kiểm thử | Số ca kiểm thử | Kết quả | Thời gian |
| :--- | :---: | :---: | :---: |
| Go static check (`go vet ./...`) | Toàn bộ module | **PASS** | — |
| Backend Unit & Race (`internal/config`, `gateway`, `router`, `service`, `pkg/*`) | **44** hàm test (**52** tính cả subtest, kèm `goleak`) | **PASS (100%)** | ~13.9s tổng |
| Backend Integration + System Scenarios (`RUN_INTEGRATION_TESTS=1 ./internal/integration/...`) | **29** test (`25` TC + `4` kịch bản `SYS-01`..`SYS-04`) | **PASS (29/29)** | `5.21s` |
| Frontend Lint (`oxlint`) | **45** file (`src/` + `tests/` + `scripts/`) | **PASS (0 warn, 0 err)** | `63ms` |
| Frontend Automated Tests (`npm test`) | **13** test trong **4** suite (`authAndHttpClient`, `chatAndWorkspace`, `gatewayAndRealtime`, `themeContrast` 16 cặp WCAG AA) | **PASS (13/13)** | `509ms` |
| Frontend Typecheck & Bundle (`npm run build`) | `tsc -b` + `vite build` | **PASS** | `194ms` |
| Desktop Rust Shell (`cargo check`) | `discord-clone-app/src-tauri` | **PASS** | `16.68s` |
| **Tổng cộng kiểm thử tự động trong phiên** | **86** bài test chính (**94** tính cả subtest) | **100% PASS (0 fail)** | — |
