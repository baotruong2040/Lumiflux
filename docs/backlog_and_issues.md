# Backlog & Danh sách lỗi sau khi test (`add-feature-remote`)

Ngày ghi nhận: 2026-12-20

Tài liệu này lưu lại các vấn đề phát hiện khi kiểm tra thực tế trên bản Web và Desktop (Tauri) cùng các tính năng cần phát triển ở vòng tiếp theo. **Trạng thái cập nhật ngày 2026-12-20: Toàn bộ lỗi, ghi chú hạ tầng và tính năng trong danh sách đã được giải quyết.**

---

## 1. Các lỗi cần khắc phục (Bugs)

### [ĐÃ XỬ LÝ] Bug 1: Con trỏ custom (Pixel Cursor) bị đứng sau khi bôi đen text trên Web
- **Hiện tượng**: Trên trình duyệt Web, sau khi bôi đen văn bản (text selection), con trỏ pixel custom bị đứng yên. Bản App Desktop (Tauri) không gặp tình trạng này.
- **File liên quan**:
  - `discord-clone-app/src/cursor/PixelCursor.tsx` (dòng 130–146)
- **Ghi chú kỹ thuật sơ bộ**:
  - Hiện tại `PixelCursor` chỉ đăng ký `window.addEventListener('pointermove', handlePointerMove, { passive: true })`, `document.addEventListener('pointerleave', ...)`, và `window.addEventListener('blur', ...)`.
  - Khi trình duyệt xử lý kéo bôi đen text / drag / `pointercancel`, luồng sự kiện `pointermove` có thể bị ngắt hoặc không đồng bộ lại vị trí/hiển thị sau khi thả chuột.
- **Kết quả xử lý**:
  - Cập nhật `detectCursorState` (`cursorManifest.ts`) xử lý an toàn cả `Text` node (`target.parentElement`).
  - Bổ sung lắng nghe `mousemove`, `pointerup`, `pointercancel`, `dragover`, `dragend`, `mouseleave`, `visibilitychange` và đồng bộ lại tọa độ/element qua `document.elementFromPoint(x, y)` trong `PixelCursor.tsx`.

### [ĐÃ XỬ LÝ] Bug 2: Bản Web nhắn cho bản App (Tauri) không hiện thông báo desktop
- **Hiện tượng**: Khi tài khoản trên Web gửi tin nhắn cho tài khoản đang mở trên App Desktop (Tauri), App không hiện thông báo. Nút test thông báo trong Cài đặt của App vẫn hoạt động bình thường; chiều ngược lại (từ App nhắn cho Web) vẫn nhận thông báo bình thường.
- **File liên quan**:
  - `discord-clone-app/src/features/realtime/realtimeHandlers.ts` (dòng 62–86, cụ thể dòng 64)
  - `discord-clone-app/src/core/platform/notifications.ts` (`shouldNotifyForMessage`)
- **Ghi chú kỹ thuật sơ bộ**:
  - Dòng 64 của `realtimeHandlers.ts` đang dùng điều kiện:
    ```ts
    const isDocumentHidden = typeof document !== 'undefined' && document.hidden
    ```
  - Trên Windows WebView2 (Tauri), khi người dùng chuyển sang cửa sổ trình duyệt mà **không minimize** cửa sổ App, `document.hidden` vẫn có thể trả về `false` (trong khi `document.hasFocus()` là `false`), dẫn tới `shouldNotifyForMessage` chặn không gửi thông báo.
- **Kết quả xử lý**:
  - Mở rộng `shouldNotifyForMessage` (`notifications.ts`) nhận thêm `isWindowFocused` và `isActiveChannel`; bổ sung `isAppWindowFocused()` theo dõi `document.hidden`, `document.hasFocus()`, và sự kiện `focus`/`blur`/`visibilitychange`.
  - Cập nhật `realtimeHandlers.ts` truyền đầy đủ `isWindowFocused` và `isActiveChannel`, đồng thời bổ sung unit test cho trường hợp `hidden: false, hasFocus: false` và tin nhắn kênh khác.

### [ĐÃ XỬ LÝ] Bug 3: Giao diện điện thoại / cửa sổ hẹp hiển thị hàng nút hành động tin nhắn cố định gây rối mắt
- **Hiện tượng**: Trên giao diện hẹp / điện thoại, các nút react, trả lời, chỉnh sửa, xóa nằm thành hàng cố định bên dưới mỗi tin nhắn khiến nội dung tin nhắn bị đứt quãng và khó đọc.
- **File liên quan**:
  - `discord-clone-app/src/features/chat/components/ChatStyles.css` (dòng 450–475)
- **Ghi chú kỹ thuật sơ bộ**:
  - Trong `@media (hover: none), (max-width: 719px)`, `.chat-message-toolbar` đang được đặt `position: static` và hiển thị sẵn bên dưới mọi tin nhắn.
- **Kết quả xử lý**:
  - Ẩn hoàn toàn hàng `.chat-message-toolbar` cố định trên `(hover: none), (max-width: 719px)`.
  - Thêm nút menu `⋯` góc trên phải từng tin nhắn (`MessageList.tsx`, `ChatStyles.css`) với hit target >= 44x44px, mở popover menu `role="menu"` cho tối đa 1 tin nhắn tại một thời điểm (hỗ trợ Escape, chạm ngoài, mũi tên lên/xuống).

### [ĐÃ XỬ LÝ] Ghi chú hạ tầng (từ lần chạy test Docker trước)
- **Container `discord-minio` báo `(unhealthy)` trong `docker compose ps`**:
  - Dịch vụ MinIO thực tế vẫn hoạt động bình thường (`TestIntegration_AttachmentsMinIOAndWebSocket` đã pass).
  - Nguyên nhân tại `discord-clone-api/deployments/docker-compose.yml` (dòng 47): healthcheck gọi `grep`, nhưng image `cgr.dev/chainguard/minio:latest` không cài sẵn `grep` (`ExitCode: 127`).
  - Đã thay bằng shell built-in thuần của `bash` (`IFS= read -r status <&3 && [[ "$$status" == *' 200 '* ]]`), không phụ thuộc `head`/`grep`.

---

## 2. Các tính năng muốn phát triển tiếp (Feature Backlog)

### [ĐÃ XỬ LÝ] Feature 1: Ẩn các nút quản lý vai trò thành viên ở cột phải vào menu 3 chấm dọc (`⋮`) khi hover
- **Mô tả**: Các nút **Thăng Admin**, **Hạ Admin/Member** và **Chuyển quyền Owner** ở cột danh sách thành viên bên phải hiện hiển thị trực tiếp, cần gom vào menu dấu 3 chấm dọc (`⋮`) chỉ hiện khi hover (hoặc focus).
- **File liên quan**:
  - `discord-clone-app/src/features/workspace/components/ChatArea.tsx` (dòng 143–215)
  - `discord-clone-app/src/features/workspace/pages/WorkspaceLayout.css`
- **Kết quả xử lý**:
  - Đã gỡ hàng nút cố định bên dưới thành viên trong `ChatArea.tsx`, thay bằng nút `⋮` (`MoreVerticalIcon`) hiện khi hover/focus trên desktop và luôn hiển thị >= 44x44px trên mobile.
  - Popover `role="menu"` tự lật lên trên khi sát đáy, hỗ trợ điều hướng bàn phím `ArrowDown`/`ArrowUp`/`Escape` và trả focus về nút kích hoạt.

### [ĐÃ XỬ LÝ] Feature 2: Thêm avatar cho Server (Guild) và User
- **Mô tả**: Hỗ trợ tải lên, cập nhật và hiển thị ảnh đại diện cho người dùng (User) và biểu tượng/ảnh đại diện cho Server (Guild).
- **Kết quả xử lý**:
  - DB đã có sẵn `users.avatar_url` và `guilds.icon_url` (migration `0001_init.up.sql`).
  - Backend: thêm `MediaService`, `MediaController` (`GET /api/v1/media/:kind/:ownerId/:filename`), `POST /api/v1/users/@me/avatar`, `POST /api/v1/guilds/:guildId/icon` (owner-only), hỗ trợ kiểm tra magic bytes PNG/JPEG/WebP/GIF, giới hạn dung lượng, xóa ảnh cũ best-effort, và phát realtime `USER_UPDATE`/`GUILD_UPDATE`.
  - Frontend: thêm component `Avatar` bọc `resolveApiUrl` + fallback chữ viết tắt khi lỗi ảnh; thêm tab **Tài khoản** trong `SettingsModal`; bổ sung chọn/xem trước/tải lên/xóa ảnh server trong `CreateServerModal` & `EditServerModal`; đồng bộ realtime `USER_UPDATE`/`GUILD_UPDATE` trên `authStore` và React Query caches.

### Lỗi bổ sung đã phát hiện & khắc phục trong kiểm tra toàn diện
- Thay thế toàn bộ CSS token chưa định nghĩa `--accent-primary` bằng `--accent-beam` trong `ChatStyles.css`, `ImageLightbox.css`, `SearchMessagesModal.css`, `WorkspaceLayout.css`; bổ sung test tự động chặn token CSS chưa khai báo trong `tests/themeContrast.test.ts`.
- Đồng bộ kiểm tra `isLight` cho theme tùy chỉnh nền sáng trên `LoginPage.tsx` và `RegisterPage.tsx`.
