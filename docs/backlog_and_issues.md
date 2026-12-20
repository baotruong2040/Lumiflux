# Backlog & Danh sách lỗi sau khi test (`add-feature-remote`)

Ngày ghi nhận: 2026-12-20

Tài liệu này lưu lại các vấn đề phát hiện khi kiểm tra thực tế trên bản Web và Desktop (Tauri) cùng các tính năng cần phát triển ở vòng tiếp theo. **Trạng thái cập nhật ngày 2026-12-20: Toàn bộ mục Vòng 1 và Vòng 2 (Bug 1-5, MinIO, Feature 1-5) đã được xử lý và kiểm thử.**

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

---

## 3. Vòng 2: Vấn đề & đề xuất mới (Ghi nhận 2026-12-20)

Trạng thái: **Đã xử lý và kiểm thử ngày 2026-12-20**.

### Lỗi cần khắc phục (Bugs mới)

#### [ĐÃ XỬ LÝ] Bug 4: Thông báo trên app Tauri không có âm báo
- **Hiện tượng**: App Desktop (Tauri) đã nhận và hiển thị thông báo toast, nhưng không phát ra âm thanh cảnh báo.
- **File liên quan**:
  - `discord-clone-app/src/core/platform/soundEffects.ts`
  - `discord-clone-app/src/core/platform/notifications.ts` (`sendDesktopNotification`)
  - `discord-clone-app/src/features/notifications/notificationStore.ts`
  - `discord-clone-app/src/features/realtime/realtimeHandlers.ts`
- **Kết quả xử lý**:
  - Bổ sung bộ tổng hợp âm thanh Web Audio API nhẹ (`soundEffects.ts`) với âm báo dịu cho `message_notification`.
  - Truyền `sound: 'Default'` vào `plugin:notification|notify` trên Tauri khi bật âm, đồng thời phát `playSoundCue('message_notification')` trên cả Web và Desktop.
  - Thêm công tắc bật/tắt **Âm thanh thông báo tin nhắn** trong tab Cài đặt -> Thông báo (mặc định bật, lưu bền vững).

#### [ĐÃ XỬ LÝ] Bug 5: Giao diện mobile / cửa sổ hẹp vẫn bị chèn ép bởi nút 3 chấm (`⋯`) trên tin nhắn gộp
- **Hiện tượng**: Trên cửa sổ hẹp / mobile (đặc biệt với các tin nhắn gửi liên tiếp cùng người dùng, chiều cao dòng nhỏ), nút `⋯` góc phải (44x44px) chiếm chiều rộng bên phải và chồng lấn lên biên hàng tin nhắn khi hover/focus, gây chật và rối mắt.
- **File liên quan**:
  - `discord-clone-app/src/features/chat/components/MessageList.tsx`
  - `discord-clone-app/src/features/chat/components/ChatStyles.css`
  - `discord-clone-app/src/features/chat/utils/messageHelpers.ts` (`shouldCancelLongPress`)
- **Kết quả xử lý**:
  - Gỡ hoàn toàn nút `.chat-mobile-actions-trigger` (`⋯`) và bỏ `padding-right: 40px` trên mobile/cửa sổ hẹp để các dòng tin nhắn gộp thoáng toàn chiều ngang.
  - Chuyển sang thao tác **nhấn giữ (`450ms`)** kèm tự hủy khi kéo/cuộn > `10px` hoặc bôi đen chữ; hỗ trợ song song chuột phải (`contextmenu`) và phím `ContextMenu`/`Shift+F10`; `Escape` đóng và trả focus.

### Đề xuất phát triển (Feature Backlog mới)

#### [ĐÃ XỬ LÝ] Feature 3: Đổi tên binary build thành `lumiflux.exe` và cập nhật logo bằng `icon.png`
- **Mô tả**: Đổi tên file thực thi sau khi build Tauri Desktop thành `lumiflux.exe` và thay toàn bộ logo/icon ứng dụng bằng file `icon.png` mới.
- **Kết quả xử lý**:
  - Đổi `[package] name = "lumiflux"` trong `src-tauri/Cargo.toml` (giữ `app_lib` cho library target), build thành công `src-tauri/target/release/lumiflux.exe` (`10,846,720` bytes).
  - Tạo lại toàn bộ icon trong `src-tauri/icons/*` từ `src/assets/icon.png` bằng `npx tauri icon`.
  - Sao chép sang `public/icon.png`, cập nhật favicon trong `index.html`, và hiển thị logo `icon.png` (`28x28px`) trên `LoginPage.tsx` và `RegisterPage.tsx`.

#### [ĐÃ XỬ LÝ] Feature 4: Chạy nền (System Tray) khi bấm dấu `X` trên Tauri Desktop (có tùy chỉnh trong Cài đặt)
- **Mô tả**: Khi bấm nút đóng (`X`) cửa sổ ứng dụng Desktop, cho phép thu gọn xuống khay hệ thống (chạy nền để vẫn nhận thông báo / giữ kết nối), kèm công tắc bật/tắt trong Cài đặt (nếu tắt thì thoát hẳn).
- **Kết quả xử lý**:
  - Bật feature `tray-icon` trong `src-tauri/Cargo.toml`, thêm `TrayBehaviorState` (mặc định `true`, lưu bền vững trong `lumiflux-desktop-prefs.json` qua `tauri-plugin-store`), menu khay hệ thống (`Mở Lumiflux`, `Thoát hẳn`), click trái mở lại cửa sổ, chặn `WindowEvent::CloseRequested` để `hide()` khi đang bật.
  - Thêm helper IPC `desktopWindow.ts` (`get_close_to_tray`, `set_close_to_tray`) và công tắc **Chạy nền dưới khay hệ thống khi bấm dấu X** trong tab Cài đặt -> Thông báo (chỉ hiển thị trên Desktop Tauri).

#### [ĐÃ XỬ LÝ] Feature 5: Âm thanh khi tham gia / rời kênh đàm thoại (Voice Channel)
- **Mô tả**: Phát âm thanh ngắn phân biệt rõ khi bản thân hoặc thành viên khác tham gia / rời kênh thoại đang kết nối.
- **Kết quả xử lý**:
  - Bổ sung 4 âm sắc riêng (`voice_join`, `voice_leave`, `voice_peer_join`, `voice_peer_leave`) trong `soundEffects.ts`.
  - Tích hợp vào `VoiceManager.ts`: bỏ qua phát lặp khi reconnect cùng kênh, bỏ qua khi `VOICE_STATE_UPDATE` chỉ đổi mute/deaf, tự tắt âm peer khi đang bật `selfDeaf`, và thêm công tắc **Âm thanh tham gia / rời kênh đàm thoại** trong Cài đặt.
