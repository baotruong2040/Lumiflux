# Lumiflux — Realtime Team Chat (Web + Desktop)

**English** | [Tiếng Việt](README.vi.md)

[![Go](https://img.shields.io/badge/Go-1.27-00ADD8?logo=go&logoColor=white)](discord-clone-api/go.mod)
[![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=111111)](discord-clone-app/package.json)
[![TypeScript](https://img.shields.io/badge/TypeScript-7.0-3178C6?logo=typescript&logoColor=white)](discord-clone-app/package.json)
[![Tauri](https://img.shields.io/badge/Tauri-2-FFC131?logo=tauri&logoColor=111111)](discord-clone-app/src-tauri/Cargo.toml)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-16-4169E1?logo=postgresql&logoColor=white)](discord-clone-api/deployments/docker-compose.yml)
[![Redis](https://img.shields.io/badge/Redis-7-DC382D?logo=redis&logoColor=white)](discord-clone-api/deployments/docker-compose.yml)

**Lumiflux** is a cross-platform realtime team chat application (Discord clone) built with a **Go Clean Architecture + PostgreSQL + Redis Pub/Sub** backend and a **React + TypeScript + Vite + TanStack Query + Zustand + Tauri 2** frontend, sharing 100% of business, HTTP, and WebSocket logic across Web and Desktop.

---

## Table of Contents

- [1. Implemented Features](#1-implemented-features)
- [2. System Architecture & Realtime Flow](#2-system-architecture--realtime-flow)
- [3. Engineering Highlights (ADRs)](#3-engineering-highlights-adrs)
- [4. Project Structure](#4-project-structure)
- [5. Quick Start](#5-quick-start)
- [6. Testing & Performance Benchmarks](#6-testing--performance-benchmarks)
- [7. Documentation](#7-documentation)
- [8. Author & Project Context](#8-author--project-context)

---

## 1. Implemented Features

### Core Scope (`Must`)
- **Authentication & Token Rotation:** Registration and login (`bcrypt`, IP login rate limit `10 req/min`), short-lived JWT Access Tokens (`15m`), atomic Refresh Token rotation (`GETDEL refresh:{hash}`, `7d`), and single-flight transparent token refresh on `401` inside `httpClient`.
- **Guild, Membership & Invites:** Transactional server creation (guild + `#general` channel + `owner` role), server edit/delete, RBAC (`owner` / `admin` / `member`), atomic invite redemption (`SELECT ... FOR UPDATE`), and server leave (blocks `owner` with `403`, unsubscribes active WebSockets per ADR-007).
- **Text Channels & Dark Workspace UI:** Channel CRUD (`owner` / `admin`), duplicate name conflict guard (`409 CHANNEL_NAME_TAKEN`), and a 3-column dark mode workspace (`ServerBar`, `ChannelSidebar`, `ChatArea`) verified to meet WCAG AA contrast (`>= 4.57:1` across 16 token pairs).
- **Messaging & UUIDv7 Cursor Pagination:** Unicode messages (`1–2,000` chars), `nonce`-based optimistic UI deduplication, per-user Redis rate limiting (`rl:{userID}:msg`, `30 msgs / 10s`), keyset cursor pagination (`?before=<id>&limit=50`) preserving scroll position, inline editing with `(edited)` indicator, soft deletion, Vietnamese IME composition guard (Telex/VNI), and `overflow-wrap: anywhere`.
- **WebSocket Gateway & Multi-Instance Pub/Sub:** One-time upgrade tickets (`POST /api/v1/ws/ticket`, `GETDEL wsticket:{ticket}` with `30s` TTL), single-goroutine actor `Hub` (`SendBufferSize=256`, slow-consumer eviction `4002`, graceful shutdown `1001`), Redis Pub/Sub fanout (`guild:{guildID}`), and `GatewayClient` (Zod frame validation, `HEARTBEAT_ACK` timeout close `4003`, exponential backoff + jitter, `RESYNC` on reconnect).

### Extended Scope (`Should`)
- **Typing Indicator:** `TYPING_START` throttled via Redis `SET typing:{channelID}:{userID} 1 NX EX 3`, broadcasting `USER_TYPING` to guild members (`~3.5s` auto-expiry or cleared immediately on `MESSAGE_CREATE`).
- **Multi-Tab Presence:** `presence:{userID}` (`TTL 60s`) initialized on connect, refreshed per `HEARTBEAT`, and cleared with `PRESENCE_UPDATE` `offline` only when a user's **last** active tab/device closes.
- **Realtime Member List:** Live `Online` / `Offline` grouped member sidebar updating on `PRESENCE_UPDATE`, `GUILD_MEMBER_ADD`, and `GUILD_MEMBER_REMOVE`.

---

## 2. System Architecture & Realtime Flow

### Clean Architecture & Service Topology

```mermaid
flowchart LR
    Client["Web / Tauri 2 Client (React + TanStack Query + Zustand)"]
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

### Realtime Message & Multi-Instance Broadcast Flow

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
    Redis-->>API1: Frame delivered to Subscriber
    Redis-->>API2: Frame delivered to Subscriber
    API1->>A: WS MESSAGE_CREATE (deduped via nonce)
    API2->>B: WS MESSAGE_CREATE (live append)
```

---

## 3. Engineering Highlights (ADRs)

Key design choices documented in [docs/decisions.md](docs/decisions.md):

- **`UUIDv7` + Keyset Pagination (ADR-002):** Time-ordered primary keys generated in Go allow `WHERE channel_id = $1 AND id < $2 ORDER BY id DESC LIMIT 50` over `(channel_id, id DESC)` in $O(\log N)$ without `OFFSET` drift.
- **PostgreSQL Source of Truth + `RESYNC` (ADR-003, ADR-011):** Writes persist to PostgreSQL before Redis `PUBLISH` (`at-most-once`). On reconnect (`READY` #2+), `GatewayClient` invalidates cached queries and reconciles via REST so missed edits/deletes are never lost.
- **One-Time WS Upgrade Tickets (ADR-004, ADR-013):** Because browser WebSocket APIs cannot send `Authorization` headers, clients exchange JWTs for a `30s` single-use ticket consumed atomically via Redis `GETDEL`; invalid/reused tickets fail handshake with `401`.
- **Lock-Free Actor WebSocket Hub (ADR-007):** A single `Hub.Run` goroutine owns all connection/user/guild maps (`clients`, `users`, `guilds`), preventing data races and deadlocks, supporting instant `Unsubscribe` when leaving a guild, and protecting fanout latency by disconnecting slow consumers (`4002`).
- **Unified Platform Storage & Loopback Dev Bind (ADR-008):** `StorageAdapter` keeps Web and Tauri 2 codebases 100% shared; `APP_ENV=development` defaults to `HOST=127.0.0.1` to prevent Windows Defender Firewall prompts during local runs.

---

## 4. Project Structure

```text
Lumiflux/
├── .github/workflows/ci.yml        # CI: go vet, go test -race, oxlint, npm test, vite build
├── api/openapi.yaml                # OpenAPI 3.0.3 REST + WS ticket specification
├── docs/                           # Architecture, 14 ADRs, API docs, QA matrix & scenarios
├── discord-clone-api/              # Go Backend (Clean Architecture)
│   ├── cmd/
│   │   ├── api/main.go             # Composition root & graceful shutdown
│   │   ├── seed/main.go            # CLI seeder for pagination testing
│   │   └── loadtest/main.go        # WebSocket broadcast latency benchmark tool
│   ├── deployments/
│   │   ├── docker-compose.yml      # PostgreSQL 16 + Redis 7
│   │   └── .env.example            # Sample database/Redis environment variables
│   ├── internal/
│   │   ├── config/                 # Env loader (.env & deployments/.env) + validation
│   │   ├── domain/                 # Entities, domain errors & repository interfaces
│   │   ├── service/                # Auth, Guild, Invite, Channel, Message, Realtime, Ticket
│   │   ├── repository/             # postgres/ (pgxpool) & redisstore/ (go-redis)
│   │   ├── controller/             # Gin handlers & DTO validation
│   │   ├── router/                 # Route setup & middlewares
│   │   ├── gateway/                # Actor Hub, Client pumps, WS Handler, Redis Subscriber
│   │   └── integration/            # Live PostgreSQL/Redis integration & SYS-01..04 tests
│   ├── migrations/                 # 0001_init.up.sql / .down.sql
│   └── pkg/                        # hasher, idgen (UUIDv7), jwtutil, logger (slog)
├── discord-clone-app/              # React 19 + TypeScript + Vite + Tauri 2
│   ├── src/
│   │   ├── app/                    # Providers & router guards
│   │   ├── core/                   # api/ (httpClient), gateway/ (GatewayClient, Zod), platform/
│   │   ├── features/               # auth, workspace, chat, realtime
│   │   ├── theme/tokens.css        # WCAG AA dark theme variables
│   │   └── styles/global.css       # Global styles
│   ├── src-tauri/                  # Tauri 2 Rust shell, capabilities & CSP
│   ├── scripts/run-tests.mjs       # Rolldown + Node test runner for frontend suites
│   └── tests/                      # Automated frontend unit & WCAG contrast tests
├── Makefile                        # Shortcut targets for dev, migrations, tests, and loadtest
├── README.md                       # English documentation (default)
└── README.vi.md                    # Vietnamese documentation
```

---

## 5. Quick Start

### Prerequisites
- **Go** `>= 1.27` ([`go.mod`](discord-clone-api/go.mod) targets `1.27.4`)
  - *Windows note:* Running `go test -race` requires CGO and a 64-bit C compiler (`gcc` / MinGW-w64) with `CGO_ENABLED=1`.
- **Node.js** `>= 22` and `npm`
- **Rust / Cargo** + **Tauri 2 prerequisites** ([WebView2 + Visual Studio C++ Build Tools & Windows SDK](https://v2.tauri.app/start/prerequisites/) on Windows, or `webkit2gtk-4.1` on Linux)
- **Docker** & **Docker Compose**
- **`golang-migrate` CLI** built with PostgreSQL driver (`go install -tags 'postgres' github.com/golang-migrate/migrate/v4/cmd/migrate@latest`)
- **GNU `make`** *(optional — all commands also work directly without `make`, especially on Windows)*

### 1) Configure Environment Files

Create the backend Docker/DB environment file and frontend dev environment file:

```bash
# Backend database & compose config
cp discord-clone-api/deployments/.env.example discord-clone-api/deployments/.env
```

Create `discord-clone-app/.env.development`:

```env
VITE_API_URL=http://localhost:8080
VITE_WS_URL=ws://localhost:8080
```

> `config.Load()` automatically reads `discord-clone-api/.env` or `discord-clone-api/deployments/.env` if present (without overriding existing shell environment variables). See [docs/api.md §9](docs/api.md#9-biến-môi-trường-cấu-hình-internalconfig) for all configurable variables (`JWT_SECRET`, rate limits, WS intervals, CORS origins).

### 2) Start PostgreSQL & Redis and Run Migrations

```bash
docker compose -f discord-clone-api/deployments/docker-compose.yml up -d
cd discord-clone-api
migrate -path migrations -database "postgres://discord:discord_secret_dev@localhost:5432/discord_clone?sslmode=disable" up
```

### 3) Run the Backend API (`http://127.0.0.1:8080`)

```bash
cd discord-clone-api
go run ./cmd/api
```

*(To test multi-instance Redis Pub/Sub locally, start a second process with `PORT=8081 go run ./cmd/api`.)*

### 4) Run Frontend Web (`http://127.0.0.1:5173`) or Desktop App (Tauri 2)

```bash
cd discord-clone-app
npm install

npm run dev        # Web browser (Vite)
npx tauri dev      # Tauri 2 Desktop window
npx tauri build    # Package Desktop installers (.msi / -setup.exe on Windows)
```

### 5) Optional Helper CLIs (`seed` & `loadtest`)

```bash
# Seed 1,000 messages into an existing channel for pagination testing
cd discord-clone-api
go run ./cmd/seed -channel <CHANNEL_UUID> -user <USER_UUID> -count 1000

# Run the WebSocket fanout benchmark against a running API server
go run ./cmd/loadtest -clients 100 -messages 20
```

### `Makefile` Shortcuts

| Target | Command | Description |
| :--- | :--- | :--- |
| Infrastructure | `make up` / `make down` | Start or stop PostgreSQL & Redis containers |
| Migrations | `make migrate-up` / `make migrate-down` | Apply or roll back schema migrations |
| Development | `make dev-api` / `make dev-web` / `make dev-tauri` | Start Go API, Vite web app, or Tauri dev window |
| Desktop Build | `make build-tauri` | Build production Tauri 2 desktop bundle |
| Unit & Lint | `make test` / `make test-api` / `make test-web` / `make lint-web` | Run Go `vet` + `-race`, frontend tests, and `oxlint` |
| Integration | `make test-integration` | Run live PostgreSQL/Redis integration & `SYS-01..04` tests |
| Loadtest | `make loadtest LOADTEST_CLIENTS=100 LOADTEST_MESSAGES=20` | Measure multi-client WebSocket broadcast latency |

---

## 6. Testing & Performance Benchmarks

### Running the Suites

```bash
# Backend unit & concurrency race tests (with goleak)
cd discord-clone-api
go vet ./...
go test -race -count=1 ./...

# Backend integration & system scenarios (requires running Postgres & Redis)
RUN_INTEGRATION_TESTS=1 go test -v -race -count=1 ./internal/integration/...

# Frontend lint, automated tests, and production build
cd ../discord-clone-app
npm run lint
npm test
npm run build
```

### Automated Test Summary (Last Verified: 28/11/2026)

| Suite | Scope | Result |
| :--- | :--- | :--- |
| **Go Static Check (`go vet ./...`)** | Full Go backend module | **PASS** |
| **Backend Unit & Race (`go test -race`)** | `config`, `gateway` (`goleak`, `4002`, `1001`, multi-tab), `router`, `service`, `pkg/*` | **44/44 PASS** (`52` w/ subtests) |
| **Backend Integration & System Scenarios** | Live Postgres 16 + Redis 7 (`25` functional TCs + `SYS-01..04`, dual-instance Pub/Sub) | **29/29 PASS** (`5.21s`) |
| **Frontend Lint (`oxlint`)** | 45 source, test, and script files | **0 warnings, 0 errors** (`63ms`) |
| **Frontend Automated Suite (`npm test`)** | `authAndHttpClient`, `chatAndWorkspace`, `gatewayAndRealtime`, `themeContrast` (`16/16` WCAG AA $\ge$ `4.57:1`) | **13/13 PASS** (`509ms`) |
| **Frontend Typecheck & Bundle (`npm run build`)** | `tsc -b` + `vite build` | **PASS** (`194ms`) |
| **Desktop Rust Shell (`cargo check` & `tauri build`)** | `discord-clone-app/src-tauri` (`.msi` & `-setup.exe` generated) | **PASS** |

GitHub Actions CI ([`.github/workflows/ci.yml`](.github/workflows/ci.yml)) automatically runs `go vet`, `go test -race`, `oxlint`, `npm test`, and `vite build` on pushes and pull requests to `main`.

### Measured WebSocket Latency & Hub Throughput

| Benchmark / Scenario | Scale | Result (`p50` / `p95` / `p99` or Throughput) | Notes |
| :--- | :---: | :--- | :--- |
| **2-Instance Echo RTT (`:8080` $\leftrightarrow$ `:8081`)** | 2 clients | `p50 = 2.83 ms`, `p95 = 4.39 ms`, `p99 = 5.06 ms` | 20 msgs across Redis Pub/Sub |
| **Broadcast (`cmd/loadtest`, 20 msgs)** | 2 clients | `p50 = 4.36 ms`, `p95 = 5.02 ms`, `p99 = 6.60 ms` | `40/40` frames delivered |
| **Broadcast (`cmd/loadtest`, 20 msgs)** | 10 clients | `p50 = 4.69 ms`, `p95 = 5.82 ms`, `p99 = 9.75 ms` | `200/200` frames delivered |
| **Broadcast (`cmd/loadtest`, 20 msgs)** | 100 clients | `p50 = 5.07 ms`, `p95 = 6.24 ms`, `p99 = 10.92 ms` | `2,000/2,000` frames delivered |
| **Broadcast (`cmd/loadtest`, 20 msgs)** | 500 clients | `p50 = 15.66 ms`, `p95 = 24.24 ms`, `p99 = 30.69 ms` | `10,000/10,000` frames delivered |
| **`BenchmarkFanout` (Actor Hub)** | 1,000 / 10,000 clients | `124,688 ns/op` (`6 B/op`) / `1,867,519 ns/op` (`2 B/op`) | `0 allocs/op`, goroutines return to baseline |

Full test matrices and scenarios are documented in [docs/testing.md](docs/testing.md) and [docs/system_test_scenarios.md](docs/system_test_scenarios.md).

---

## 7. Documentation

- **System Architecture & DB/WS Design:** [docs/architecture.md](docs/architecture.md)
- **Architecture Decision Records (ADR-001..014):** [docs/decisions.md](docs/decisions.md)
- **Requirements & Acceptance Criteria:** [docs/requirements.md](docs/requirements.md)
- **REST & WebSocket Specification:** [docs/api.md](docs/api.md) and [api/openapi.yaml](api/openapi.yaml)
- **QA Matrix & System Test Scenarios:** [docs/testing.md](docs/testing.md) and [docs/system_test_scenarios.md](docs/system_test_scenarios.md)
- **Sprint Progress & Evidence Log:** [docs/14_day_sprint_progress_tracker.md](docs/14_day_sprint_progress_tracker.md) and [docs/progress.md](docs/progress.md)

---

## 8. Author & Project Context

- **Author:** [@baotruong2040](https://github.com/baotruong2040)
- **Context:** Built as **Đồ án cơ sở 4** (Core Capstone Project 4)
