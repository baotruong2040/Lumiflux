# Lumiflux Azure + Cloudflare Pages Deploy Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Đưa Lumiflux lên production một lần: web trên Cloudflare Pages, backend + Postgres + Redis + Caddy + Coturn trên một Azure VM, kèm bản Desktop Tauri trỏ về server thật.

**Architecture:** Một Azure VM Ubuntu (B1ms) chạy Docker Compose production. Caddy (80/443) terminate HTTPS bằng Let's Encrypt cho hostname Azure DNS label và reverse-proxy tới Go API. Postgres, Redis và API chỉ nằm trong mạng Docker nội bộ. Coturn chạy `network_mode: host` để cấp TURN. Dữ liệu (Postgres, Redis, uploads, backup) nằm trên một Data Disk riêng. Backend cần thêm hỗ trợ trusted proxy để rate limit đúng IP khách.

**Tech Stack:** Go 1.27.4 + Gin, PostgreSQL 16, Redis 7, Docker Compose, Caddy 2, Coturn, golang-migrate (chạy bằng image `migrate/migrate`), Azure CLI, Cloudflare Pages, Vite 8, Tauri 2.

**Spec:** [docs/superpowers/specs/2026-12-20-azure-cloudflare-deploy-design.md](../specs/2026-12-20-azure-cloudflare-deploy-design.md)

## Global Constraints

- Deploy một lần, không CI/CD (D1); migration chạy tay bằng CLI (M1).
- VM: `Standard_B1ms`, Ubuntu 22.04, đăng nhập bằng SSH key; **Static** Public IP có DNS name label; Data Disk riêng 32 GB.
- `APP_ENV=production`; `JWT_SECRET` tự đặt, tối thiểu 32 ký tự; `STORAGE_DRIVER=local`.
- Postgres, Redis, API **không** publish port ra host. Chỉ Caddy (TCP 80/443) và Coturn (3478 UDP+TCP, relay UDP `49152-49200`) mở ra ngoài; SSH (22) chỉ từ IP của bạn.
- `CORS_ALLOWED_ORIGINS` phải gồm đủ: `https://<project>.pages.dev`, `tauri://localhost`, `http://tauri.localhost`, `https://tauri.localhost` (giá trị này thay thế hoàn toàn danh sách mặc định và cũng dùng để kiểm tra Origin của WebSocket).
- `VITE_API_URL=https://<API_HOST>` và `VITE_WS_URL=wss://<API_HOST>` được nhúng lúc build; cả Pages lẫn Tauri đều dùng cặp này.
- Không commit file `.env` production hay secret nào; `.gitignore` đã chặn `.env` và `.env.*` (trừ `.env.example`).
- Ước tính chi phí ~\$20–22/tháng, credit \$100 đủ khoảng 4–5 tháng; phải đặt Budget alert.
- Chỉ dùng thuật ngữ `<API_HOST>` cho hostname dạng `<label>.<region>.cloudapp.azure.com`, `<PUBLIC_IP>`/`<PRIVATE_IP>` cho IP của VM.

## Review Focus

1. **Header `X-Forwarded-For` từ peer không tin cậy:** client tự gửi XFF trực tiếp (không qua Caddy) không được đổi danh tính rate limit; có test (Task 1).
2. **`TRUSTED_PROXIES` sai định dạng:** API phải từ chối khởi động với lỗi nêu rõ tên biến, không được lặng lẽ bỏ qua; có test (Task 1).
3. **Không đặt `TRUSTED_PROXIES`:** hành vi cũ giữ nguyên (mọi request tính theo `RemoteAddr`); test hiện có cùng test mới ở Task 1.
4. **Thiếu origin Tauri trong `CORS_ALLOWED_ORIGINS`:** WebSocket và REST của Desktop bị chặn âm thầm; kiểm tra ở nghiệm thu Task 8 (đăng nhập từ bản Desktop).
5. **Uploads mất hoặc không ghi được sau restart/ownership sai:** kiểm tra upload rồi `docker compose restart api` ở Task 8.
6. **Port DB/Redis bị lộ ra internet:** kiểm tra từ máy ngoài VM ở Task 8.
7. **Coturn bị lạm dụng để truy cập mạng nội bộ Azure/Docker (SSRF qua TURN):** `denied-peer-ip` trong Task 3.

---

### Task 1: Hỗ trợ `TRUSTED_PROXIES` cho backend

**Files:**
- Modify: `discord-clone-api/internal/config/config.go` (struct `Config`, `Load`, `validate`)
- Modify: `discord-clone-api/internal/router/router.go:47`
- Modify: `discord-clone-api/internal/config/config_test.go`
- Modify: `discord-clone-api/internal/router/router_test.go` (helper ở dòng ~873–988 và test mới)

**Interfaces:**
- Consumes: `getEnvCSV(key string, fallback []string) []string` đã có trong `config.go`.
- Produces: trường `Config.TrustedProxies []string` (mặc định `nil`); biến môi trường `TRUSTED_PROXIES` (CSV của IP hoặc CIDR); helper test `newTestRouterWithConfig(t *testing.T, pgErr, redisErr error, mutate func(*config.Config)) (*gin.Engine, *jwtutil.Manager)`.

- [ ] **Step 1: Viết test config thất bại**

Trong `config_test.go` thêm:
- `TestLoad_TrustedProxies`: `t.Setenv("TRUSTED_PROXIES", "172.28.0.0/16, 10.0.0.1")` → `cfg.TrustedProxies == []string{"172.28.0.0/16", "10.0.0.1"}`; không đặt biến → `cfg.TrustedProxies` rỗng (`assert.Empty`).
- `TestLoad_TrustedProxiesInvalid`: `t.Setenv("TRUSTED_PROXIES", "172.28.0.0/16,not-an-ip")` → `Load()` trả lỗi, `assert.ErrorContains(err, "TRUSTED_PROXIES")`.

Cả hai test dùng `t.Chdir(t.TempDir())` như các test hiện có.

- [ ] **Step 2: Chạy để xác nhận thất bại**

Run: `cd discord-clone-api; go test ./internal/config/ -run TestLoad_TrustedProxies -v`
Expected: FAIL (`cfg.TrustedProxies undefined` khi biên dịch).

- [ ] **Step 3: Cài đặt trong `config.go`**

Thêm `TrustedProxies []string` vào `Config`; nạp bằng `getEnvCSV("TRUSTED_PROXIES", nil)`; trong `validate()` duyệt từng phần tử, chấp nhận khi `net.ParseCIDR` hoặc `net.ParseIP` thành công, ngược lại trả `fmt.Errorf("TRUSTED_PROXIES contains invalid entry %q", entry)`.

- [ ] **Step 4: Chạy test config**

Run: `cd discord-clone-api; go test ./internal/config/ -v`
Expected: PASS toàn bộ.

- [ ] **Step 5: Viết test router thất bại**

Tách thân `newTestRouterWithCleanup` thành `newTestRouterWithConfig(t, pgErr, redisErr, mutate)` (hàm cũ gọi lại với `mutate == nil`; `mutate` được gọi trên `cfg` trước khi dùng). Thêm hai test dùng `doJSONRequest` (RemoteAddr cố định `198.51.100.10:12345`) và cùng payload đăng nhập sai như `TestRouter_AuthFlowAndRateLimit`:
- `TestRouter_LoginRateLimit_UsesForwardedIPFromTrustedProxy`: `mutate` đặt `cfg.TrustedProxies = []string{"198.51.100.0/24"}`. 10 lần login với `X-Forwarded-For: 203.0.113.1` đều `!= 429`; lần thứ 11 `== 429`; một login với `X-Forwarded-For: 203.0.113.2` `!= 429`.
- `TestRouter_LoginRateLimit_IgnoresForwardedIPFromUntrustedPeer`: không đặt `TrustedProxies`. 10 login mỗi lần dùng một `X-Forwarded-For` khác nhau đều `!= 429`; lần thứ 11 (XFF khác nữa) `== 429`.

- [ ] **Step 6: Chạy để xác nhận thất bại**

Run: `cd discord-clone-api; go test ./internal/router/ -run TestRouter_LoginRateLimit -v`
Expected: test đầu FAIL (lần thứ 11 không bị 429 vì mỗi XFF được coi là một IP hoặc ngược lại tùy trạng thái code); test thứ hai có thể đã PASS vì hành vi hiện tại; điều quan trọng là test đầu phải FAIL trước khi sửa.

- [ ] **Step 7: Sửa `router.go`**

Thay `_ = r.SetTrustedProxies(nil)` bằng: `if err := r.SetTrustedProxies(deps.Config.TrustedProxies); err != nil { deps.Logger.Error("invalid trusted proxies", "err", err) }`, trong đó danh sách rỗng/nil giữ nguyên nghĩa "không tin proxy nào". Lưu ý `SetTrustedProxies(nil)` vẫn phải được gọi khi danh sách rỗng.

- [ ] **Step 8: Chạy toàn bộ test backend**

Run: `cd discord-clone-api; go vet ./...; go test -count=1 ./...`
Expected: PASS (nếu Windows chưa có CGO, bỏ `-race` ở bước này; CI Linux vẫn chạy `-race`).

- [ ] **Step 9: Commit**

```bash
git add discord-clone-api/internal/config discord-clone-api/internal/router
git commit -m "feat(api): support TRUSTED_PROXIES for correct client IP behind reverse proxy"
```

---

### Task 2: Dockerfile cho API

**Files:**
- Create: `discord-clone-api/Dockerfile`
- Create: `discord-clone-api/.dockerignore`

**Interfaces:**
- Produces: image build từ context `discord-clone-api/`, binary `/app/api`, chạy user `app` (uid `10001`), thư mục `/data/uploads` thuộc `app`, `EXPOSE 8080`, đủ công cụ `wget` để healthcheck.

- [ ] **Step 1: Xác nhận image Go khả dụng**

Run: `docker pull golang:1.27-alpine`
Expected: pull thành công. Nếu tag không tồn tại, dùng tag Go mới nhất có sẵn kèm `ENV GOTOOLCHAIN=auto` để tự tải toolchain `1.27.4` theo `go.mod`.

- [ ] **Step 2: Viết `.dockerignore`**

Loại: `.git`, `**/.env`, `**/.env.*` (giữ `.env.example` không cần), `*.exe`, `deployments/`, `**/*_test.go` không cần loại. Bắt buộc loại `deployments/.env` và `api.exe` (file này có trong thư mục).

- [ ] **Step 3: Viết `Dockerfile` hai giai đoạn**

Giai đoạn build: `golang:1.27-alpine`, `go mod download` riêng để cache, `CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /out/api ./cmd/api`. Giai đoạn chạy: `alpine:3.20`, `adduser -D -u 10001 app`, `mkdir -p /data/uploads && chown app:app /data/uploads`, copy binary, `USER app`, `ENV STORAGE_LOCAL_DIR=/data/uploads`, `ENTRYPOINT ["/app/api"]`.

- [ ] **Step 4: Build và chạy thử**

Run: `docker build -t lumiflux-api:test discord-clone-api`
Expected: build thành công, không chứa `.env` (`docker run --rm --entrypoint sh lumiflux-api:test -c "ls -a /"` không thấy `.env`).
Run: `docker run --rm lumiflux-api:test`
Expected: log lỗi kết nối Postgres (`failed to connect to postgres`) và thoát mã 1, chứng tỏ binary khởi động đúng tới bước phụ thuộc.

- [ ] **Step 5: Commit**

```bash
git add discord-clone-api/Dockerfile discord-clone-api/.dockerignore
git commit -m "build(api): add production Dockerfile"
```

---

### Task 3: Bộ file Compose production

**Files:**
- Create: `discord-clone-api/deployments/prod/docker-compose.prod.yml`
- Create: `discord-clone-api/deployments/prod/Caddyfile`
- Create: `discord-clone-api/deployments/prod/.env.prod.example`

**Interfaces:**
- Consumes: image từ Task 2 (build context `../..` tương đối với thư mục `prod/`); `TRUSTED_PROXIES` từ Task 1.
- Produces: project Compose tên `lumiflux`; mạng nội bộ đặt tên cố định `lumiflux_internal` với subnet `172.28.0.0/16` (để `TRUSTED_PROXIES=172.28.0.0/16` và để Task 5 chạy `migrate` trên cùng mạng); các biến env liệt kê trong `.env.prod.example`.

- [ ] **Step 1: Viết `.env.prod.example`**

Khóa bắt buộc (giá trị mẫu, không phải secret thật): `API_HOST`, `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB`, `REDIS_PASSWORD`, `JWT_SECRET`, `CORS_ALLOWED_ORIGINS`, `TRUSTED_PROXIES=172.28.0.0/16`, `VOICE_ICE_SERVERS=stun:stun.l.google.com:19302,turn:<API_HOST>:3478`, `VOICE_TURN_USERNAME`, `VOICE_TURN_CREDENTIAL`, `TURN_EXTERNAL_IP=<PUBLIC_IP>/<PRIVATE_IP>`, `DATA_DIR=/mnt/lumiflux`. Ghi chú: `DATABASE_URL`, `REDIS_ADDR` do Compose tự lắp từ các biến trên.

- [ ] **Step 2: Viết `docker-compose.prod.yml`**

Dịch vụ và yêu cầu:
- `postgres` (`postgres:16-alpine`) và `redis` (`redis:7-alpine`, `--requirepass ${REDIS_PASSWORD} --appendonly yes`): **không** có `ports:`; volume bind vào `${DATA_DIR}/pgdata` và `${DATA_DIR}/redis`; healthcheck như file dev.
- `api`: `build: ../..`; `depends_on` postgres/redis ở trạng thái `service_healthy`; `environment` đặt `APP_ENV=production`, `STORAGE_DRIVER=local`, `DATABASE_URL=postgres://${POSTGRES_USER}:${POSTGRES_PASSWORD}@postgres:5432/${POSTGRES_DB}?sslmode=disable`, `REDIS_ADDR=redis:6379`, `REDIS_PASSWORD`, `JWT_SECRET`, `CORS_ALLOWED_ORIGINS`, `TRUSTED_PROXIES`, `VOICE_ICE_SERVERS`, `VOICE_TURN_USERNAME`, `VOICE_TURN_CREDENTIAL`; volume bind `${DATA_DIR}/uploads:/data/uploads`; healthcheck `wget -qO- http://127.0.0.1:8080/healthz`; `restart: unless-stopped`; **không** publish port.
- `caddy` (`caddy:2`): `ports: ["80:80","443:443"]`, mount `Caddyfile`, volume `caddy_data`/`caddy_config`, env `API_HOST`.
- `coturn` (`coturn/coturn`): `network_mode: host`; lệnh gồm `-n --log-file=stdout --fingerprint --lt-cred-mech --realm=${API_HOST} --listening-port=3478 --min-port=49152 --max-port=49200 --external-ip=${TURN_EXTERNAL_IP} --user=${VOICE_TURN_USERNAME}:${VOICE_TURN_CREDENTIAL} --no-multicast-peers --no-cli` và các cờ `--denied-peer-ip` cho `10.0.0.0-10.255.255.255`, `172.16.0.0-172.31.255.255`, `192.168.0.0-192.168.255.255`, `169.254.0.0-169.254.255.255`, `127.0.0.0-127.255.255.255` (chặn relay vào mạng Azure/Docker và endpoint metadata).
- Mạng `internal` với `name: lumiflux_internal` và `ipam` subnet `172.28.0.0/16`; compose có `name: lumiflux`.

- [ ] **Step 3: Viết `Caddyfile`**

Một site block `{$API_HOST}` với `encode zstd gzip` và `reverse_proxy api:8080` (Caddy tự nâng cấp WebSocket và thêm `X-Forwarded-For`).

- [ ] **Step 4: Kiểm tra cú pháp**

Run: `docker compose -f discord-clone-api/deployments/prod/docker-compose.prod.yml --env-file discord-clone-api/deployments/prod/.env.prod.example config`
Expected: in ra cấu hình đã nội suy, không lỗi; trong kết quả không có khóa `ports` ở `postgres`, `redis`, `api`.
Run: `docker run --rm -v ${PWD}/discord-clone-api/deployments/prod/Caddyfile:/etc/caddy/Caddyfile -e API_HOST=example.com caddy:2 caddy validate --config /etc/caddy/Caddyfile`
Expected: `Valid configuration`.

- [ ] **Step 5: Commit**

```bash
git add discord-clone-api/deployments/prod
git commit -m "build(deploy): add production compose, Caddyfile and env template"
```

---

### Task 4: Dựng hạ tầng Azure

**Files:** không có (thao tác trên Azure; ghi lại giá trị vào ghi chú cá nhân, không commit).

**Interfaces:**
- Produces: `<API_HOST>`, `<PUBLIC_IP>`, `<PRIVATE_IP>`, quyền SSH vào `azureuser@<API_HOST>`, Data Disk đã mount ở `/mnt/lumiflux`.

- [ ] **Step 1: Đăng nhập và chọn region khả dụng**

Run: `az login; az account show; az vm list-skus -l <REGION> --size Standard_B1ms -o table`
Expected: SKU `Standard_B1ms` không có hạn chế (`NotAvailableForSubscription`) ở region đã chọn. Nếu có, thử region khác (ưu tiên gần Việt Nam như `southeastasia`).

- [ ] **Step 2: Tạo Resource Group, Public IP tĩnh và VM**

```bash
az group create -n lumiflux-rg -l <REGION>
az network public-ip create -g lumiflux-rg -n lumiflux-ip --sku Standard --allocation-method Static --dns-name <LABEL>
az vm create -g lumiflux-rg -n lumiflux-vm --image Ubuntu2204 --size Standard_B1ms \
  --admin-username azureuser --ssh-key-values ~/.ssh/id_ed25519.pub \
  --public-ip-address lumiflux-ip --data-disk-sizes-gb 32 --nsg-rule NONE
```
Expected: lệnh trả `publicIpAddress`; `<API_HOST>` = `<LABEL>.<REGION>.cloudapp.azure.com`. Nếu tạo IP báo nhãn đã tồn tại, chọn `<LABEL>` khác.

- [ ] **Step 3: Mở NSG đúng tập port**

Tạo rule cho NSG của VM (`lumiflux-vmNSG`): TCP 22 từ `<IP_CỦA_BẠN>/32`; TCP 80, 443; TCP+UDP 3478; UDP `49152-49200`. Mỗi rule một `--priority` riêng.
Run: `az network nsg rule list -g lumiflux-rg --nsg-name lumiflux-vmNSG -o table`
Expected: đúng 5 nhóm rule trên, không có rule `Any`/`*` cho port 22.

- [ ] **Step 4: Đặt Budget alert**

Trong Azure Portal → Cost Management → Budgets: tạo budget cho subscription với cảnh báo ở 50% và 80% của \$100 gửi tới email của bạn.

- [ ] **Step 5: Chuẩn bị VM**

SSH vào VM rồi:
1. Cài Docker: `curl -fsSL https://get.docker.com | sudo sh; sudo usermod -aG docker azureuser` (đăng nhập lại).
2. Thêm swap 2 GB: `sudo fallocate -l 2G /swapfile; sudo chmod 600 /swapfile; sudo mkswap /swapfile; sudo swapon /swapfile`, và thêm dòng tương ứng vào `/etc/fstab`.
3. Format và mount Data Disk: nhận diện bằng `lsblk` (thường `/dev/sdc`), `sudo mkfs.ext4 /dev/sdc`, `sudo mkdir -p /mnt/lumiflux`, mount theo UUID và thêm vào `/etc/fstab` với `nofail`.
4. Tạo thư mục: `sudo mkdir -p /mnt/lumiflux/{pgdata,redis,uploads,backups}; sudo chown 10001:10001 /mnt/lumiflux/uploads`.
Run: `docker run --rm hello-world; free -h; df -h /mnt/lumiflux`
Expected: hello-world chạy được, swap 2G, `/mnt/lumiflux` ~32G.

---

### Task 5: Chạy backend trên VM

**Files:** `.env` production tạo trực tiếp trên VM (không commit).

**Interfaces:**
- Consumes: bộ file Task 3; hạ tầng Task 4.
- Produces: `https://<API_HOST>/healthz` và `/readyz` trả 200 với chứng chỉ hợp lệ; schema đã migrate tới `0006`.

- [ ] **Step 1: Đưa mã nguồn lên VM**

Trên VM: `git clone <URL_REPO> ~/lumiflux`. Đảm bảo repo đã push các commit của Task 1–3 trước đó (`git push` từ máy local).

- [ ] **Step 2: Tạo `.env` production**

Trên VM: `cp discord-clone-api/deployments/prod/.env.prod.example discord-clone-api/deployments/prod/.env`, rồi điền: `API_HOST`, mật khẩu Postgres/Redis ngẫu nhiên (`openssl rand -hex 24`), `JWT_SECRET` (`openssl rand -hex 32`), `VOICE_TURN_USERNAME`/`VOICE_TURN_CREDENTIAL` ngẫu nhiên, `TURN_EXTERNAL_IP=<PUBLIC_IP>/<PRIVATE_IP>` (private IP lấy bằng `hostname -I`), `CORS_ALLOWED_ORIGINS=https://lumiflux.pages.dev,tauri://localhost,http://tauri.localhost,https://tauri.localhost` (sẽ chỉnh ở Task 6 nếu URL Pages khác), `DATA_DIR=/mnt/lumiflux`. `chmod 600` cho file.
Run: `git status --short` trong repo trên VM.
Expected: không liệt kê file `.env` (đã bị `.gitignore`).

- [ ] **Step 3: Bật Postgres và Redis, chạy migration (M1)**

```bash
cd ~/lumiflux/discord-clone-api/deployments/prod
docker compose -f docker-compose.prod.yml --env-file .env up -d postgres redis
docker run --rm --network lumiflux_internal -v ~/lumiflux/discord-clone-api/migrations:/migrations \
  migrate/migrate -path=/migrations \
  -database "postgres://<POSTGRES_USER>:<POSTGRES_PASSWORD>@postgres:5432/<POSTGRES_DB>?sslmode=disable" up
```
Expected: log áp dụng `1/u` đến `6/u`.
Run: `docker exec lumiflux-postgres-1 psql -U <POSTGRES_USER> -d <POSTGRES_DB> -c "\dt"` (tên container có thể khác, xem `docker ps`)
Expected: các bảng như `users`, `guilds`, `messages`, `message_attachments` có mặt.

- [ ] **Step 4: Build và bật phần còn lại**

Run: `docker compose -f docker-compose.prod.yml --env-file .env up -d --build`
Expected: build Go hoàn tất không bị OOM (nếu bị, kiểm tra swap bằng `free -h` rồi chạy lại); `docker compose ps` cho thấy `api`, `caddy`, `coturn`, `postgres`, `redis` ở trạng thái running/healthy.

- [ ] **Step 5: Kiểm tra HTTPS**

Run (từ máy local): `curl -i https://<API_HOST>/healthz; curl -i https://<API_HOST>/readyz`
Expected: `HTTP/2 200` cho cả hai, chứng chỉ do Let's Encrypt cấp. Nếu Caddy chưa cấp được, xem `docker compose logs caddy` (nguyên nhân thường gặp: NSG chưa mở 80/443 hoặc DNS label sai; rate-limit Let's Encrypt thì chờ rồi `docker compose restart caddy`).

- [ ] **Step 6: Kiểm tra TURN**

Run (từ máy local): dùng trang kiểm tra ICE (ví dụ Trickle ICE của WebRTC samples) với `turn:<API_HOST>:3478`, username/credential đã đặt.
Expected: xuất hiện candidate kiểu `relay`.

---

### Task 6: Cloudflare Pages

**Files:** không có (cấu hình trên dashboard Cloudflare).

**Interfaces:**
- Consumes: `<API_HOST>` từ Task 4; repo GitHub đã push.
- Produces: URL `https://<project>.pages.dev` trỏ tới SPA đã build.

- [ ] **Step 1: Tạo project Pages**

Cloudflare Dashboard → Workers & Pages → Create → Pages → Connect to Git, chọn repo Lumiflux. Cấu hình: Framework preset `None`; Root directory `discord-clone-app`; Build command `npm run build`; Build output directory `dist`. Đặt tên project `lumiflux` (nếu bị trùng, dùng tên khác).

- [ ] **Step 2: Đặt biến môi trường build**

Ở mục Environment variables (Production): `NODE_VERSION=22`, `VITE_API_URL=https://<API_HOST>`, `VITE_WS_URL=wss://<API_HOST>`.

- [ ] **Step 3: Deploy và kiểm tra**

Run: Save and Deploy, chờ build xong.
Expected: build log kết thúc bằng thành công; mở `https://<project>.pages.dev/login` hiển thị trang đăng nhập (không 404, chứng tỏ SPA fallback hoạt động).

- [ ] **Step 4: Đồng bộ CORS nếu URL Pages khác dự kiến**

Nếu URL không phải `https://lumiflux.pages.dev`, sửa `CORS_ALLOWED_ORIGINS` trong `.env` trên VM, rồi chạy `docker compose -f docker-compose.prod.yml --env-file .env up -d api`.
Run: `curl -i -X OPTIONS https://<API_HOST>/healthz -H "Origin: https://<project>.pages.dev"`
Expected: `HTTP/2 204` và header `Access-Control-Allow-Origin: https://<project>.pages.dev`.

---

### Task 7: Bản Desktop (W2)

**Files:**
- Modify: `discord-clone-app/src-tauri/tauri.conf.json:23` (chuỗi `csp`)

**Interfaces:**
- Consumes: `<API_HOST>` từ Task 4, backend đã chạy từ Task 5.
- Produces: bản cài `.msi` / `-setup.exe` kết nối `https://<API_HOST>` và `wss://<API_HOST>`.

- [ ] **Step 1: Sửa CSP**

Trong `csp` giữ nguyên các mục localhost hiện có (phục vụ dev) và thêm `https://<API_HOST>` và `wss://<API_HOST>` vào `connect-src`; thêm `https://<API_HOST>` vào `img-src` (đã có `https:` chung nên bước này chỉ để minh bạch, có thể bỏ nếu thấy trùng).
Run: `Select-String -Path discord-clone-app\src-tauri\tauri.conf.json -Pattern "<API_HOST>"` (thay bằng hostname thật)
Expected: tìm thấy cả `https://` lẫn `wss://` của host trong `connect-src`.

- [ ] **Step 2: Build bản cài với biến production**

Run (PowerShell):
```powershell
cd discord-clone-app
$env:VITE_API_URL = "https://<API_HOST>"
$env:VITE_WS_URL = "wss://<API_HOST>"
npm ci
npx tauri build
```
Expected: sinh `src-tauri\target\release\bundle\msi\*.msi` và `...\nsis\*-setup.exe`.

- [ ] **Step 3: Kiểm tra nhanh**

Cài bản `-setup.exe`, mở app, đăng nhập bằng tài khoản đã tạo trên web.
Expected: đăng nhập và kết nối WebSocket thành công (không có lỗi CSP hay CORS trong console). Windows SmartScreen sẽ cảnh báo vì bản cài chưa ký số; đó là hành vi dự kiến.

- [ ] **Step 4: Commit**

```bash
git add discord-clone-app/src-tauri/tauri.conf.json
git commit -m "chore(desktop): allow production API host in Tauri CSP"
```

---

### Task 8: Backup và nghiệm thu

**Files:** cron trên VM; không có file repo.

**Interfaces:**
- Consumes: toàn bộ hệ thống đã chạy.
- Produces: bản dump Postgres hằng ngày, một snapshot Data Disk, danh sách nghiệm thu đã tick.

- [ ] **Step 1: Cron `pg_dump`**

Trên VM, `crontab -e` thêm dòng chạy 03:00 hằng ngày:
`0 3 * * * docker exec lumiflux-postgres-1 pg_dump -U <POSTGRES_USER> <POSTGRES_DB> | gzip > /mnt/lumiflux/backups/lumiflux-$(date +\%F).sql.gz && find /mnt/lumiflux/backups -name "*.sql.gz" -mtime +7 -delete`
Run: chạy tay lệnh trên một lần (bỏ phần `crontab`).
Expected: file `.sql.gz` xuất hiện trong `/mnt/lumiflux/backups` và `gunzip -t` không lỗi.

- [ ] **Step 2: Snapshot Data Disk**

Run: `az disk list -g lumiflux-rg -o table` để lấy tên đĩa dữ liệu, rồi `az snapshot create -g lumiflux-rg -n lumiflux-data-$(date +%F) --source <TÊN_ĐĨA_DỮ_LIỆU>`.
Expected: snapshot ở trạng thái `Succeeded`.

- [ ] **Step 3: Nghiệm thu chức năng**

Tick từng mục, mỗi mục phải có kết quả quan sát được:
1. Đăng ký + đăng nhập trên `https://<project>.pages.dev`.
2. Đăng nhập sai liên tiếp quá giới hạn từ hai IP khác nhau (ví dụ máy bàn và điện thoại dùng 4G): mỗi IP bị giới hạn **riêng**, người kia vẫn đăng nhập được (kiểm chứng Review Focus 1 và task 1 trong thực tế).
3. Hai người dùng ở hai máy nhắn tin thời gian thực; tạo server, kênh.
4. Upload avatar và một attachment ≤ 5 MB, rồi `docker compose restart api`; file vẫn tải được (Review Focus 5).
5. Voice: hai người cùng mạng nghe được nhau; một người dùng 4G vẫn nghe được; trong `chrome://webrtc-internals` có candidate `relay` khi cần.
6. Bản Desktop đăng nhập và nhắn tin được với server production (Review Focus 4).

- [ ] **Step 4: Nghiệm thu bảo mật port**

Run (từ máy local): `Test-NetConnection <API_HOST> -Port 5432; Test-NetConnection <API_HOST> -Port 6379; Test-NetConnection <API_HOST> -Port 8080`
Expected: cả ba `TcpTestSucceeded : False`. Và `Test-NetConnection <API_HOST> -Port 443` → `True`.

- [ ] **Step 5: Ghi lại thông tin vận hành**

Lưu (ngoài repo): `<API_HOST>`, `<PUBLIC_IP>`, URL Pages, vị trí `.env` trên VM, ngày hết hạn ước tính của credit, và lệnh khôi phục từ snapshot/dump.

---

## Self-Review

**Spec coverage:** Dockerfile (spec 4.1) → Task 2. Compose production không lộ port, Redis password (4.2) → Task 3. Trusted proxy (4.3) → Task 1. CORS/Origin Tauri (4.4) → Task 5 bước 2 + Task 6 bước 4. Env production + `.env` không commit (4.5, 4.6) → Task 5 bước 2. CSP Tauri (4.7) → Task 7. HTTPS (4.8) → Task 3 Caddyfile + Task 5 bước 5. Quyền ghi uploads (4.9) → Task 2 + Task 4 bước 5 + Task 8 bước 3. Giai đoạn 1 (Azure, budget, swap) → Task 4. Migration M1 → Task 5 bước 3. Pages → Task 6. Desktop W2 → Task 7. Backup → Task 8. Nghiệm thu → Task 8. Không còn yêu cầu của spec bị bỏ sót.

**Step scan:** các bước ops chỉ nêu lệnh và đầu ra kỳ vọng; các bước code nêu chữ ký, tên test và assertion.

**Type consistency:** `Config.TrustedProxies []string`, biến `TRUSTED_PROXIES`, helper `newTestRouterWithConfig` dùng nhất quán giữa Task 1 và Review Focus. Tên mạng `lumiflux_internal` và subnet `172.28.0.0/16` dùng nhất quán giữa Task 3, Task 5 và `TRUSTED_PROXIES`.

**Proportion:** phần code chỉ có một task (Task 1) có test; phần còn lại là cấu hình và vận hành nên mô tả bằng giá trị cụ thể, không chép toàn bộ file cấu hình.
