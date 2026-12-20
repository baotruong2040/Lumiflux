# Kế hoạch deploy Lumiflux: Azure for Students + Cloudflare Pages

Ngày: 2026-12-20. Trạng thái: **chờ duyệt**. Chưa có thay đổi mã nguồn nào được thực hiện.

## 1. Mục tiêu và phạm vi

- Đưa Lumiflux lên internet **một lần duy nhất**, không bảo trì hay chỉnh sửa tiếp (D1, M1).
- Web chạy trên Cloudflare Pages. Backend, DB, Redis, Coturn chạy trên một Azure Linux VM.
- Voice chat dùng WebRTC P2P có TURN tự dựng để tăng độ phủ kết nối.
- Có bản Desktop (Tauri 2) kết nối được server production (W2).

**Không làm:** CI/CD, auto-scale, multi-instance, Azure managed services, mua domain, cấu hình object storage ngoài.

**Chấp nhận:** VM là single point of failure; credit Azure có hạn nên hệ thống có tuổi thọ giới hạn (xem mục 6).

## 2. Các lựa chọn đã chốt

| Hạng mục | Chọn | Lý do ngắn gọn | Đánh đổi đã chấp nhận |
| :--- | :--- | :--- | :--- |
| Hạ tầng backend | A: all-in-one trên 1 VM, Docker Compose | Dùng lại compose hiện có, độ trễ nội bộ thấp | Không có HA, tự quản trị OS |
| Kết nối Web ↔ API | 2C: `*.pages.dev` + Azure DNS label + Caddy (Let's Encrypt) | \$0 tiền domain, WS nối thẳng VM | URL dài, phải giữ Public IP, có rủi ro rate-limit chứng chỉ |
| Lưu file | 3A: `STORAGE_DRIVER=local` trên Data Disk | Ít thành phần nhất | File và DB cùng VM, mất VM là mất cả hai nếu không backup |
| TURN | T2: Coturn trên VM | Tự chủ, độ phủ cao | Mở dải UDP, relay tốn băng thông VM, credential tĩnh |
| Deploy | D1: SSH, `git pull`, `docker compose up -d --build` | Không cần CI | Build trên VM tốn RAM, thao tác tay |
| Migration | M1: chạy `migrate` CLI bằng tay | Đơn giản, chỉ chạy một lần | Phải nhớ chạy đúng thứ tự trước khi bật API |
| Desktop | W2: sửa CSP, build bản cài với `VITE_API_URL` production | Desktop dùng được với server thật | Ràng buộc vào một host, bản cài chưa ký số (SmartScreen cảnh báo) |

## 3. Kiến trúc đích

```mermaid
flowchart LR
    U["Trình duyệt / Tauri Desktop"]
    CF["Cloudflare Pages<br/>lumiflux.pages.dev (static SPA)"]
    subgraph VM["Azure VM (Static Public IP + DNS label)"]
        Caddy["Caddy :80/:443<br/>Let's Encrypt"]
        API["Go API :8080 (nội bộ)"]
        PG["PostgreSQL 16"]
        RD["Redis 7"]
        TURN["Coturn :3478 + relay UDP"]
        DISK[("Data Disk<br/>pg_data + uploads")]
    end
    U -->|"tải SPA"| CF
    U -->|"HTTPS / WSS"| Caddy --> API
    API --> PG
    API --> RD
    PG --- DISK
    API --- DISK
    U <-->|"STUN / TURN (UDP)"| TURN
    U <-.->|"audio P2P"| U
```

Chỉ Caddy (80/443) và Coturn (3478 + dải relay) lộ ra internet. Postgres, Redis và API không publish port ra host.

## 4. Các điểm trong mã nguồn phải xử lý

Đây là những việc **bắt buộc** hoặc rủi ro cao tìm thấy khi đọc code. Mục đánh dấu "cần kiểm chứng" là suy luận chưa chạy thử.

1. **Chưa có `Dockerfile` cho API.** Thêm multi-stage build (`CGO_ENABLED=0`, `./cmd/api`). Cần xác nhận image Go tương ứng `go 1.27.4` trong `go.mod` có sẵn.
2. **Compose dev không dùng được cho production.** [docker-compose.yml](../../../discord-clone-api/deployments/docker-compose.yml) publish Postgres 5432, Redis 6379 (không mật khẩu) và MinIO ra `0.0.0.0`. Cần file `docker-compose.prod.yml` riêng: không publish port của DB/Redis, bỏ MinIO, thêm `api`, `caddy`, `coturn`, đặt Redis password (`REDIS_PASSWORD` đã được hỗ trợ).
3. **Rate limit đăng nhập sẽ sai sau reverse proxy.** [router.go](../../../discord-clone-api/internal/router/router.go) gọi `SetTrustedProxies(nil)`. Sau Caddy, mọi request sẽ có cùng IP nguồn (container Caddy), nên giới hạn 10 lần/phút cho `/auth/login` bị chia chung cho toàn bộ người dùng. Cần thêm cấu hình trusted proxy (ví dụ biến `TRUSTED_PROXIES`) và truyền `X-Forwarded-For` từ Caddy. Cần kiểm chứng middleware rate limit đang dùng `c.ClientIP()`.
4. **CORS và kiểm tra Origin của WebSocket dùng chung một danh sách.** Khi đặt `CORS_ALLOWED_ORIGINS`, giá trị mặc định (các origin Tauri) bị thay thế hoàn toàn. Danh sách production phải gồm: `https://<project>.pages.dev`, `tauri://localhost`, `http://tauri.localhost`, `https://tauri.localhost`.
5. **Biến môi trường production bắt buộc:** `APP_ENV=production` (khi đó `JWT_SECRET` phải tự đặt, tối thiểu 32 ký tự), `DATABASE_URL` với mật khẩu mạnh, `REDIS_ADDR`/`REDIS_PASSWORD`, `STORAGE_DRIVER=local`, `STORAGE_LOCAL_DIR` trỏ vào Data Disk, `CORS_ALLOWED_ORIGINS`, `VOICE_ICE_SERVERS`, `VOICE_TURN_USERNAME`, `VOICE_TURN_CREDENTIAL`.
6. **Không commit `.env` production.** Thư mục `deployments/` hiện có `.env`; chỉ tạo file env production trực tiếp trên VM và kiểm tra `.gitignore`.
7. **CSP của Tauri** ([tauri.conf.json](../../../discord-clone-app/src-tauri/tauri.conf.json)) chỉ cho phép `127.0.0.1:8080` và `localhost`. Phải thêm `https://<host>` và `wss://<host>` vào `connect-src` và `img-src`.
8. **Chứng chỉ HTTPS bắt buộc** vì Pages chạy HTTPS (Mixed Content chặn `http://`, `ws://`).
9. **Quyền ghi thư mục uploads.** Container API chạy user không phải root cần ghi được vào volume `STORAGE_LOCAL_DIR`. Cần kiểm chứng khi chạy thử.

## 5. Các bước thực hiện

### Giai đoạn 0: Chuẩn bị mã nguồn (trên máy local, trước khi đụng Azure)
1. Thêm `discord-clone-api/Dockerfile`.
2. Thêm `discord-clone-api/deployments/docker-compose.prod.yml`, `Caddyfile`, cấu hình Coturn, `.env.prod.example`.
3. Thêm hỗ trợ trusted proxy cho router (mục 4.3).
4. Cập nhật CSP Tauri (mục 4.7).
5. Chạy `make test` và `npm run build` để chắc không hỏng gì.
6. Đẩy lên GitHub (Cloudflare Pages và `git pull` trên VM cùng dùng repo này).

### Giai đoạn 1: Hạ tầng Azure
1. Kiểm tra region khả dụng và hạn mức của subscription Azure for Students (có thể bị giới hạn region/SKU).
2. Tạo Resource Group, VM Ubuntu LTS cỡ **B1ms (2 GB RAM)**, đăng nhập bằng SSH key.
3. Tạo **Static Public IP** kèm **DNS name label** (`<label>.<region>.cloudapp.azure.com`).
4. Gắn **Data Disk** riêng (ví dụ 32 GB), format và mount, chứa `pg_data` và `uploads`.
5. NSG: 22 chỉ từ IP của bạn; 80/443 TCP; 3478 UDP+TCP; dải UDP relay Coturn (ví dụ 49152–49200).
6. Đặt **Budget alert** trên subscription.
7. Cài Docker và Compose plugin, thêm 2 GB swap để việc build không bị OOM.

### Giai đoạn 2: Chạy backend
1. `git clone` repo lên VM, tạo `.env` production (chỉ trên VM).
2. Bật Postgres và Redis trước, rồi chạy **migration `0001`→`0006` bằng `migrate` CLI (M1)**, kiểm tra bảng đã tạo.
3. `docker compose -f docker-compose.prod.yml up -d --build` để bật API, Caddy, Coturn.
4. Kiểm tra `https://<host>/healthz` và `/readyz`, và chứng chỉ Let's Encrypt đã được cấp.
5. Cấu hình Coturn với `external-ip=<public>/<private>` (Azure NAT) và cặp credential trùng với `VOICE_TURN_*`.

### Giai đoạn 3: Frontend trên Cloudflare Pages
1. Tạo project Pages từ repo GitHub: root `discord-clone-app`, lệnh build `npm run build`, output `dist`, `NODE_VERSION=22`.
2. Đặt `VITE_API_URL=https://<host>` và `VITE_WS_URL=wss://<host>`.
3. Deploy, lấy URL `*.pages.dev`, cập nhật `CORS_ALLOWED_ORIGINS` trên VM rồi khởi động lại API.

### Giai đoạn 4: Bản Desktop (W2)
Vì chỉ deploy một lần, build **ngay trên máy local**, không cần sửa `release.yml`:
1. Đặt `VITE_API_URL`/`VITE_WS_URL` production trong môi trường build.
2. `npx tauri build`, thu `.msi` / `-setup.exe`.
3. Phân phối thủ công. Ghi chú cho người dùng: bản cài chưa ký số nên Windows SmartScreen sẽ cảnh báo.

### Giai đoạn 5: Backup tối thiểu
- Cron `pg_dump` hằng ngày ra Data Disk (giữ vài bản gần nhất).
- Chụp **snapshot Data Disk** thủ công sau khi deploy xong và trước khi bàn giao.

## 6. Chi phí ước tính (cần đối chiếu Azure Pricing Calculator)

| Khoản | Ước tính / tháng |
| :--- | :--- |
| VM B1ms | ~\$15 |
| Static Public IP | ~\$3.6 |
| Data Disk 32 GB (Standard SSD) | ~\$2–3 |
| Băng thông ra | trong hạn mức miễn phí ở quy mô nhỏ |
| **Tổng** | **~\$20–22** |

Với \$100 credit, hệ thống chạy được khoảng **4–5 tháng** liên tục. Đây là giới hạn cần biết ngay từ đầu. Nếu cần kéo dài, có thể tắt (deallocate) VM khi không dùng, nhưng nếu không dùng IP tĩnh thì DNS label và IP có thể đổi.

## 7. Rủi ro chính

| Rủi ro | Mức | Giảm thiểu |
| :--- | :--- | :--- |
| Hết credit hoặc subscription bị khóa, mất dịch vụ | Cao | Budget alert, snapshot, lưu bản dump ngoài VM |
| Rate-limit Let's Encrypt trên miền `cloudapp.azure.com` | Trung bình | Chọn DNS label độc đáo, thử lại sau; Caddy tự thử lại |
| Build Go trên VM 2 GB bị OOM | Trung bình | Thêm swap; hoặc build image trên máy local rồi `docker save`/`load` |
| Dải UDP của Coturn mở rộng gây tăng băng thông | Thấp | Thu hẹp dải relay, giới hạn quota Coturn |
| Credential TURN tĩnh bị lộ cho mọi client đăng nhập | Thấp | Chấp nhận cho dự án này; giới hạn băng thông ở Coturn |
| Mất VM hoặc đĩa khi chưa backup | Cao | Mục 5, giai đoạn 5 |
| Rate limit login dùng chung IP Caddy nếu quên sửa | Cao | Mục 4.3, kiểm chứng trong danh sách nghiệm thu |

## 8. Nghiệm thu

1. `https://<host>/healthz` và `/readyz` trả 200, trình duyệt thấy chứng chỉ hợp lệ.
2. Đăng ký, đăng nhập từ `https://<project>.pages.dev`; thử đăng nhập sai nhiều lần từ hai IP khác nhau để chắc không bị chia chung rate limit.
3. Tạo server, kênh; hai người dùng ở hai máy nhắn tin thời gian thực (WSS).
4. Upload avatar và attachment ≤ 5 MB; xem lại sau khi `docker compose restart api` (file còn nguyên).
5. Voice: hai người trên cùng mạng, rồi một người dùng 4G; xác nhận nghe được nhau (kiểm tra ICE có candidate `relay`).
6. Bản Desktop đăng nhập và nhắn tin được với server production.
7. `pg_dump` chạy được và snapshot đã tạo.

## 9. Việc để lại cho người thực hiện

- Chọn tên DNS label và region cụ thể (kiểm tra khả dụng).
- Chọn dải UDP relay cuối cùng và giới hạn băng thông Coturn.
- Chi tiết Dockerfile, Caddyfile, cấu hình Coturn, định dạng biến `TRUSTED_PROXIES`.
