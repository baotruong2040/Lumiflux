# Lumiflux — Ứng dụng Chat Nhóm Thời Gian Thực (Web + Desktop)

[English](README.md) | **Tiếng Việt**

[![Go](https://img.shields.io/badge/Go-1.27-00ADD8?logo=go&logoColor=white)](discord-clone-api/go.mod)
[![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=111111)](discord-clone-app/package.json)
[![TypeScript](https://img.shields.io/badge/TypeScript-7.0-3178C6?logo=typescript&logoColor=white)](discord-clone-app/package.json)
[![Tauri](https://img.shields.io/badge/Tauri-2-FFC131?logo=tauri&logoColor=111111)](discord-clone-app/src-tauri/Cargo.toml)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-16-4169E1?logo=postgresql&logoColor=white)](discord-clone-api/deployments/docker-compose.yml)
[![Redis](https://img.shields.io/badge/Redis-7-DC382D?logo=redis&logoColor=white)](discord-clone-api/deployments/docker-compose.yml)

**Lumiflux** là ứng dụng chat nhóm thời gian thực (Discord Clone) đa nền tảng, xây dựng theo mô hình **Go Clean Architecture + PostgreSQL + Redis Pub/Sub** ở Backend và **React + TypeScript + Vite + TanStack Query + Zustand + Tauri 2** ở Frontend — dùng chung 100% logic nghiệp vụ, HTTP client và WebSocket giữa bản Web và Desktop.

---

## Mục lục

- [1. Tính năng đã hoàn thiện](#1-tính-năng-đã-hoàn-thiện)
- [2. Kiến trúc Hệ thống & Luồng Thời gian thực](#2-kiến-trúc-hệ-thống--luồng-thời-gian-thực)
- [3. Điểm nhấn Kỹ thuật (ADR)](#3-điểm-nhấn-kỹ-thuật-adr)
- [4. Cấu trúc Thư mục](#4-cấu-trúc-thư-mục)
- [5. Hướng dẫn Khởi chạy (Quick Start)](#5-hướng-dẫn-khởi-chạy-quick-start)
- [6. Kiểm thử & Số liệu Hiệu năng](#6-kiểm-thử--số-liệu-hiệu-năng)
- [7. Tài liệu Tham khảo](#7-tài-liệu-tham-khảo)
- [8. Tác giả & Ngữ cảnh Đồ án](#8-tác-giả--ngữ-cảnh-đồ-án)

---

## 1. Tính năng đã hoàn thiện

### Nhóm cốt lõi (`Must`)
- **Xác thực & Xoay vòng Token:** Đăng ký, đăng nhập (`bcrypt`, giới hạn `10 req/phút/IP`), JWT Access Token (`15m`), Refresh Token xoay vòng nguyên tử (`GETDEL refresh:{hash}`, `7d`), tự động gia hạn single-flight trên `httpClient` khi gặp `401`.
- **Quản lý Server, Thành viên & Mã mời:** Tạo server kèm kênh `#general` và gán `owner` trong một DB transaction, chỉnh sửa/xóa server, phân quyền `owner` / `admin` / `member`, tạo và chấp nhận mã mời an toàn (`SELECT ... FOR UPDATE`), rời server (chặn `owner` trả `403`, hủy subscribe WebSocket theo ADR-007).
- **Kênh văn bản & Giao diện Dark Mode:** CRUD kênh (`owner` / `admin`), chống trùng tên trong cùng guild (`409 CHANNEL_NAME_TAKEN`), giao diện 3 cột (`ServerBar`, `ChannelSidebar`, `ChatArea`) đạt chuẩn tương phản WCAG AA (`>= 4,57:1` trên 16 cặp token).
- **Nhắn tin & Phân trang Cursor `UUIDv7`:** Gửi tin nhắn (`1–2.000` ký tự Unicode), khử trùng optimistic update qua `nonce`, rate limit Redis (`rl:{userID}:msg`, `30 tin / 10 giây`), tải lịch sử (`?before=<id>&limit=50`) giữ nguyên vị trí cuộn, sửa tin kèm nhãn `(đã chỉnh sửa)`, xóa mềm, bảo vệ bộ gõ tiếng Việt IME (Telex/VNI) và `overflow-wrap: anywhere`.
- **WebSocket Gateway & Redis Pub/Sub:** Vé nâng cấp dùng một lần (`POST /api/v1/ws/ticket`, `GETDEL wsticket:{ticket}`, TTL `30s`), `Hub` actor đơn goroutine (`SendBufferSize=256`, ngắt slow consumer mã `4002`, graceful shutdown `1001`), phát tán sự kiện đa instance qua Redis Pub/Sub `guild:{guildID}`, `GatewayClient` (validate Zod, timeout `HEARTBEAT_ACK` đóng `4003`, reconnect exponential backoff + jitter, `RESYNC`).

### Nhóm mở rộng (`Should`)
- **Typing Indicator:** Sự kiện `TYPING_START` qua Redis `SET typing:{channelID}:{userID} 1 NX EX 3` → phát `USER_TYPING` tới thành viên trong server, thanh `... đang nhập` tự tắt sau ~`3,5s` hoặc ngay khi nhận `MESSAGE_CREATE`.
- **Presence Online/Offline đa tab:** Key `presence:{userID}` (`TTL 60s`) tạo khi kết nối, gia hạn mỗi `HEARTBEAT`, chỉ xóa và phát `PRESENCE_UPDATE` `offline` khi tab/thiết bị **cuối cùng** của người dùng đóng.
- **Danh sách thành viên Realtime:** Thanh thành viên chia nhóm `Trực tuyến` / `Ngoại tuyến`, tự cập nhật theo `PRESENCE_UPDATE`, `GUILD_MEMBER_ADD` và `GUILD_MEMBER_REMOVE`.

---

## 2. Kiến trúc Hệ thống & Luồng Thời gian thực

### Kiến trúc Clean Architecture & Thành phần

```mermaid
flowchart LR
    Client["Client Web / Tauri 2 (React + TanStack Query + Zustand)"]
    Router["Gin Router & Middlewares (RequestID, CORS, RateLimit, Auth)"]
    Controller["HTTP Controllers & DTOs"]
    Gateway["WebSocket Gateway (Actor Hub + WS Handler + Redis Subscriber)"]
    Service["Services (Auth, Guild, Invite, Channel, Message, Realtime, Ticket)"]
    Domain["Domain Entities & Repository / Publisher Interfaces"]
    PG["PostgreSQL 16 (pgxpool + SQL)"]
    Redis["Redis 7 (Tokens, Tickets, Presence, Rate Limits, Pub/Sub)"]

    Client -->|"REST JSON"| Router
    Client <-->|"WS /ws?ticket=..."| Gateway
    Router --> Controller --> Service --> Domain
    Gateway --> Service
    Gateway <-->|"PSUBSCRIBE guild:*"| Redis
    PG -->|"implements"| Domain
    Redis -->|"implements"| Domain
    Service --> PG
    Service --> Redis
```

### Luồng Tin nhắn Thời gian thực & Đa Instance

```mermaid
sequenceDiagram
    participant A as "Client A (Web / Tauri)"
    participant API1 as "Backend Instance #1"
    participant PG as "PostgreSQL 16"
    participant Redis as "Redis Pub/Sub (guild:id)"
    participant API2 as "Backend Instance #2"
    participant B as "Client B"

    A->>API1: POST /api/v1/channels/:id/messages {content, nonce}
    API1->>PG: INSERT INTO messages (UUIDv7)
    API1->>Redis: PUBLISH guild:{guildID} (MESSAGE_CREATE)
    API1-->>A: 201 Created
    Redis-->>API1: Phát tới Subscriber
    Redis-->>API2: Phát tới Subscriber
    API1->>A: WS MESSAGE_CREATE (khử trùng qua nonce)
    API2->>B: WS MESSAGE_CREATE (hiển thị ngay)
```

---

## 3. Điểm nhấn Kỹ thuật (ADR)

Các quyết định kiến trúc cốt lõi được ghi chi tiết tại [docs/decisions.md](docs/decisions.md):

- **`UUIDv7` & Keyset Pagination (ADR-002):** Khóa chính chứa timestamp sinh tại tầng Go giúp truy vấn `WHERE channel_id = $1 AND id < $2 ORDER BY id DESC LIMIT 50` trên index `(channel_id, id DESC)` đạt $O(\log N)$ ổn định, không lệch trang như `OFFSET`.
- **PostgreSQL làm nguồn chân lý + `RESYNC` (ADR-003, ADR-011):** Ghi dữ liệu vào PostgreSQL trước khi `PUBLISH` qua Redis (`at-most-once`). Từ lần `READY` thứ 2 khi reconnect, `GatewayClient` invalidate cache và tải lại từ REST để không mất tin sửa/xóa.
- **Vé WebSocket dùng một lần (ADR-004, ADR-013):** Tránh lộ JWT trên URL log và khắc phục hạn chế không gắn được custom header của WebSocket trình duyệt bằng vé `30s` tiêu thụ nguyên tử qua Redis `GETDEL`; vé sai/hết hạn trả HTTP `401`.
- **Actor Model cho WebSocket Hub (ADR-007):** Chỉ duy nhất goroutine `Hub.Run` sở hữu 3 map (`clients`, `users`, `guilds`), loại bỏ hoàn toàn mutex/deadlock, hỗ trợ `Unsubscribe` tức thì khi rời guild và ngắt slow consumer (`4002`) để bảo vệ hệ thống.
- **`StorageAdapter` & Bind Loopback khi Dev (ADR-008):** Tách lớp lưu trữ để chia sẻ 100% logic Web/Tauri 2; mặc định `HOST=127.0.0.1` khi `APP_ENV=development` để không bật cảnh báo Windows Defender Firewall.

---

## 4. Cấu trúc Thư mục

```text
Lumiflux/
├── .github/workflows/ci.yml        # CI: go vet, go test -race, oxlint, npm test, vite build
├── api/openapi.yaml                # Đặc tả REST API v1 + điểm nâng cấp WebSocket
├── docs/                           # Kiến trúc, 14 ADR, tài liệu API, QA & kịch bản kiểm thử
├── discord-clone-api/              # Go Backend (Clean Architecture)
│   ├── cmd/
│   │   ├── api/main.go             # Composition root & graceful shutdown
│   │   ├── seed/main.go            # CLI seed dữ liệu tin nhắn kiểm thử phân trang
│   │   └── loadtest/main.go        # Công cụ đo độ trễ broadcast WebSocket
│   ├── deployments/
│   │   ├── docker-compose.yml      # PostgreSQL 16 + Redis 7
│   │   └── .env.example            # File mẫu biến môi trường DB/Redis
│   ├── internal/
│   │   ├── config/                 # Đọc .env & cấu hình runtime + validate
│   │   ├── domain/                 # Entities, lỗi domain & interface repository/publisher
│   │   ├── service/                # Auth, Guild, Invite, Channel, Message, Realtime, Ticket
│   │   ├── repository/             # postgres/ (pgxpool) & redisstore/ (go-redis)
│   │   ├── controller/             # Gin handlers & DTO validation
│   │   ├── router/                 # Router & middlewares
│   │   ├── gateway/                # Actor Hub, Client pumps, WS Handler, Redis Subscriber
│   │   └── integration/            # Integration test trên Postgres/Redis thật & SYS-01..04
│   ├── migrations/                 # 0001_init.up.sql / .down.sql
│   └── pkg/                        # hasher, idgen (UUIDv7), jwtutil, logger (slog)
├── discord-clone-app/              # React 19 + TypeScript + Vite + Tauri 2
│   ├── src/
│   │   ├── app/                    # Providers & router guards
│   │   ├── core/                   # api/ (httpClient), gateway/ (GatewayClient, Zod), platform/
│   │   ├── features/               # auth, workspace, chat, realtime
│   │   ├── theme/tokens.css        # CSS variables dark theme đạt chuẩn WCAG AA
│   │   └── styles/global.css       # Styles toàn cục
│   ├── src-tauri/                  # Tauri 2 Rust shell, capabilities & CSP
│   ├── scripts/run-tests.mjs       # Runner chạy test frontend bằng Rolldown + Node test
│   └── tests/                      # Bộ test tự động Frontend & kiểm tra tương phản WCAG AA
├── Makefile                        # Lệnh tắt phát triển, migrate, test & loadtest
├── README.md                       # Tài liệu tiếng Anh (mặc định)
└── README.vi.md                    # Tài liệu tiếng Việt
```

---

## 5. Hướng dẫn Khởi chạy (Quick Start)

### Yêu cầu cài đặt
- **Go** `>= 1.27` ([`go.mod`](discord-clone-api/go.mod) dùng `1.27.4`)
  - *Lưu ý trên Windows:* Để chạy `go test -race`, cần cài trình biên dịch C 64-bit (`gcc` / MinGW-w64) và bật `CGO_ENABLED=1`.
- **Node.js** `>= 22` và `npm`
- **Rust / Cargo** + **Tauri 2 prerequisites** ([WebView2 + Visual Studio C++ Build Tools & Windows SDK](https://v2.tauri.app/start/prerequisites/) trên Windows, hoặc `webkit2gtk-4.1` trên Linux)
- **Docker** & **Docker Compose**
- **`golang-migrate` CLI** kèm driver PostgreSQL (`go install -tags 'postgres' github.com/golang-migrate/migrate/v4/cmd/migrate@latest`)
- **GNU `make`** *(tùy chọn — mọi bước đều có lệnh chạy trực tiếp không cần `make`, đặc biệt thuận tiện trên Windows)*

### 1) Tạo các file cấu hình môi trường

Tạo file biến môi trường cho Backend/Docker và Frontend:

```bash
# Cấu hình DB & Redis cho Docker Compose / Backend
cp discord-clone-api/deployments/.env.example discord-clone-api/deployments/.env
```

Tạo file `discord-clone-app/.env.development`:

```env
VITE_API_URL=http://localhost:8080
VITE_WS_URL=ws://localhost:8080
```

> `config.Load()` tự động nạp `discord-clone-api/.env` hoặc `discord-clone-api/deployments/.env` nếu tồn tại (không ghi đè biến môi trường đang có trong shell). Xem đầy đủ danh sách biến (`JWT_SECRET`, rate limit, WS TTL, CORS) tại [docs/api.md §9](docs/api.md#9-biến-môi-trường-cấu-hình-internalconfig).

### 2) Khởi động PostgreSQL & Redis và chạy Migration

```bash
docker compose -f discord-clone-api/deployments/docker-compose.yml up -d
cd discord-clone-api
migrate -path migrations -database "postgres://discord:discord_secret_dev@localhost:5432/discord_clone?sslmode=disable" up
```

### 3) Khởi chạy Backend API (`http://127.0.0.1:8080`)

```bash
cd discord-clone-api
go run ./cmd/api
```

*(Nếu cần kiểm thử đa instance qua Redis Pub/Sub, mở terminal khác và chạy `PORT=8081 go run ./cmd/api`.)*

### 4) Khởi chạy Frontend Web (`http://127.0.0.1:5173`) hoặc Desktop (Tauri 2)

```bash
cd discord-clone-app
npm install

npm run dev        # Giao diện Web (Vite)
npx tauri dev      # Cửa sổ Desktop Tauri 2
npx tauri build    # Đóng gói bộ cài Desktop (.msi / -setup.exe trên Windows)
```

### 5) Công cụ CLI hỗ trợ (`seed` & `loadtest`)

```bash
# Seed 1.000 tin nhắn mẫu vào một kênh có sẵn để test phân trang cursor
cd discord-clone-api
go run ./cmd/seed -channel <CHANNEL_UUID> -user <USER_UUID> -count 1000

# Chạy benchmark broadcast WebSocket vào server API đang chạy
go run ./cmd/loadtest -clients 100 -messages 20
```

### Bảng lệnh tắt `Makefile`

| Nhóm | Lệnh | Mô tả |
| :--- | :--- | :--- |
| Hạ tầng DB/Redis | `make up` / `make down` | Bật hoặc tắt container PostgreSQL & Redis |
| Migration | `make migrate-up` / `make migrate-down` | Chạy hoặc hoàn tác migration DB |
| Phát triển | `make dev-api` / `make dev-web` / `make dev-tauri` | Chạy Go API, Vite Web hoặc cửa sổ Tauri 2 |
| Đóng gói Desktop | `make build-tauri` | Build bản cài đặt Tauri 2 production |
| Unit & Lint | `make test` / `make test-api` / `make test-web` / `make lint-web` | Chạy `go vet` + `-race`, test Frontend và `oxlint` |
| Integration | `make test-integration` | Chạy integration & `SYS-01..04` trên DB/Redis thật |
| Loadtest | `make loadtest LOADTEST_CLIENTS=100 LOADTEST_MESSAGES=20` | Đo độ trễ broadcast WebSocket đa client |

---

## 6. Kiểm thử & Số liệu Hiệu năng

### Lệnh chạy kiểm thử

```bash
# Backend unit & concurrency race tests (kèm goleak)
cd discord-clone-api
go vet ./...
go test -race -count=1 ./...

# Backend integration & system scenarios (cần PostgreSQL & Redis đang chạy)
RUN_INTEGRATION_TESTS=1 go test -v -race -count=1 ./internal/integration/...

# Frontend lint, unit tests và build production
cd ../discord-clone-app
npm run lint
npm test
npm run build
```

### Tổng hợp Bộ kiểm thử Tự động (xác minh ngày 28/11/2026)

| Hạng mục | Phạm vi kiểm tra | Kết quả |
| :--- | :--- | :--- |
| **Kiểm tra tĩnh (`go vet ./...`)** | Toàn bộ module Go backend | **PASS** |
| **Backend Unit & Race (`go test -race`)** | `config`, `gateway` (`goleak`, `4002`, `1001`, multi-tab), `router`, `service`, `pkg/*` | **44/44 PASS** (`52` tính cả subtest) |
| **Backend Integration & System Scenarios** | PostgreSQL 16 + Redis 7 thật (`25` TC + `SYS-01..04`, Pub/Sub 2 instance) | **29/29 PASS** (`5.21s`) |
| **Frontend Lint (`oxlint`)** | 45 file mã nguồn, test và script | **0 cảnh báo, 0 lỗi** (`63ms`) |
| **Frontend Automated Suite (`npm test`)** | `authAndHttpClient`, `chatAndWorkspace`, `gatewayAndRealtime`, `themeContrast` (`16/16` WCAG AA $\ge$ `4,57:1`) | **13/13 PASS** (`509ms`) |
| **Frontend Typecheck & Build (`npm run build`)** | `tsc -b` + `vite build` | **PASS** (`194ms`) |
| **Desktop Rust Shell (`cargo check` & `tauri build`)** | `discord-clone-app/src-tauri` (xuất `.msi` & `-setup.exe`) | **PASS** |

GitHub Actions CI ([`.github/workflows/ci.yml`](.github/workflows/ci.yml)) tự động chạy `go vet`, `go test -race`, `oxlint`, `npm test` và `vite build` trên mỗi lần push hoặc PR vào `main`.

### Số liệu Đo độ trễ & Thông lượng Hub

| Kịch bản / Benchmark | Quy mô | Kết quả (`p50` / `p95` / `p99` hoặc Thông lượng) | Ghi chú |
| :--- | :---: | :--- | :--- |
| **Echo RTT 2 Instance (`:8080` $\leftrightarrow$ `:8081`)** | 2 client | `p50 = 2.83 ms`, `p95 = 4.39 ms`, `p99 = 5.06 ms` | 20 tin qua Redis Pub/Sub |
| **Broadcast (`cmd/loadtest`, 20 tin)** | 2 client | `p50 = 4.36 ms`, `p95 = 5.02 ms`, `p99 = 6.60 ms` | Nhận đủ `40/40` frame |
| **Broadcast (`cmd/loadtest`, 20 tin)** | 10 client | `p50 = 4.69 ms`, `p95 = 5.82 ms`, `p99 = 9.75 ms` | Nhận đủ `200/200` frame |
| **Broadcast (`cmd/loadtest`, 20 tin)** | 100 client | `p50 = 5.07 ms`, `p95 = 6.24 ms`, `p99 = 10.92 ms` | Nhận đủ `2.000/2.000` frame |
| **Broadcast (`cmd/loadtest`, 20 tin)** | 500 client | `p50 = 15.66 ms`, `p95 = 24.24 ms`, `p99 = 30.69 ms` | Nhận đủ `10.000/10.000` frame |
| **`BenchmarkFanout` (Actor Hub)** | 1.000 / 10.000 client | `124.688 ns/op` (`6 B/op`) / `1.867.519 ns/op` (`2 B/op`) | `0 allocs/op`, goroutine về mức nền |

Chi tiết ma trận ca kiểm thử và kịch bản đo xem tại [docs/testing.md](docs/testing.md) và [docs/system_test_scenarios.md](docs/system_test_scenarios.md).

---

## 7. Tài liệu Tham khảo

- **Kiến trúc hệ thống & Thiết kế DB/WS:** [docs/architecture.md](docs/architecture.md)
- **Nhật ký quyết định kiến trúc (ADR-001..014):** [docs/decisions.md](docs/decisions.md)
- **Đặc tả yêu cầu & Tiêu chí nghiệm thu:** [docs/requirements.md](docs/requirements.md)
- **Tài liệu REST API & WebSocket:** [docs/api.md](docs/api.md) và [api/openapi.yaml](api/openapi.yaml)
- **Kế hoạch QA & Kịch bản kiểm thử hệ thống:** [docs/testing.md](docs/testing.md) và [docs/system_test_scenarios.md](docs/system_test_scenarios.md)
- **Theo dõi tiến độ & Bằng chứng kiểm thử:** [docs/14_day_sprint_progress_tracker.md](docs/14_day_sprint_progress_tracker.md) và [docs/progress.md](docs/progress.md)

---

## 8. Tác giả & Ngữ cảnh Đồ án

- **Tác giả:** [@baotruong2040](https://github.com/baotruong2040)
- **Ngữ cảnh:** Dự án **Đồ án cơ sở 4**
