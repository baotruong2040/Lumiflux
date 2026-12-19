# Backlog & Danh sách lỗi sau khi test (`add-feature-remote`)

Ngày ghi nhận: 2026-12-20

Tài liệu này lưu lại các vấn đề phát hiện khi kiểm tra thực tế trên bản Web và Desktop (Tauri) cùng các tính năng cần phát triển ở vòng tiếp theo. Chưa chỉnh sửa mã nguồn cho các mục bên dưới.

---

## 1. Các lỗi cần khắc phục (Bugs)

### Bug 1: Con trỏ custom (Pixel Cursor) bị đứng sau khi bôi đen text trên Web
- **Hiện tượng**: Trên trình duyệt Web, sau khi bôi đen văn bản (text selection), con trỏ pixel custom bị đứng yên. Bản App Desktop (Tauri) không gặp tình trạng này.
- **File liên quan**:
  - `discord-clone-app/src/cursor/PixelCursor.tsx` (dòng 130–146)
- **Ghi chú kỹ thuật sơ bộ**:
  - Hiện tại `PixelCursor` chỉ đăng ký `window.addEventListener('pointermove', handlePointerMove, { passive: true })`, `document.addEventListener('pointerleave', ...)`, và `window.addEventListener('blur', ...)`.
  - Khi trình duyệt xử lý kéo bôi đen text / drag / `pointercancel`, luồng sự kiện `pointermove` có thể bị ngắt hoặc không đồng bộ lại vị trí/hiển thị sau khi thả chuột.
- **Hướng xử lý dự kiến**:
  - Kiểm tra và bổ sung lắng nghe `mousemove`, `pointerup`, `pointercancel`, `dragend` (hoặc sự kiện `selectionchange` nếu cần) để đồng bộ lại tọa độ, trạng thái visual và hiển thị con trỏ custom sau khi kết thúc bôi đen text.

### Bug 2: Bản Web nhắn cho bản App (Tauri) không hiện thông báo desktop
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
- **Hướng xử lý dự kiến**:
  - Kiểm tra kết hợp `!document.hasFocus()` (hoặc trạng thái focus của cửa sổ Tauri) bên cạnh `document.hidden`, đồng thời cân nhắc trường hợp tin nhắn đến kênh khác với kênh đang mở (`event.d.channelId !== currentChannelId`).
  - Bổ sung unit test cho trường hợp cửa sổ không minimized nhưng mất focus (`hidden: false`, `hasFocus: false`).

### Bug 3: Giao diện điện thoại / cửa sổ hẹp hiển thị hàng nút hành động tin nhắn cố định gây rối mắt
- **Hiện tượng**: Trên giao diện hẹp / điện thoại, các nút react, trả lời, chỉnh sửa, xóa nằm thành hàng cố định bên dưới mỗi tin nhắn khiến nội dung tin nhắn bị đứt quãng và khó đọc.
- **File liên quan**:
  - `discord-clone-app/src/features/chat/components/ChatStyles.css` (dòng 450–475)
- **Ghi chú kỹ thuật sơ bộ**:
  - Trong `@media (hover: none), (max-width: 719px)`, `.chat-message-toolbar` đang được đặt `position: static` và hiển thị sẵn bên dưới mọi tin nhắn.
- **Hướng xử lý dự kiến**:
  - Gom các hành động (react, trả lời, chỉnh sửa, xóa) vào nút menu `⋯` hoặc cơ chế tap-to-reveal / long-press chỉ hiển thị cho 1 tin nhắn đang được chọn, giữ danh sách tin nhắn gọn gàng dễ đọc.

### Ghi chú hạ tầng (từ lần chạy test Docker trước)
- **Container `discord-minio` báo `(unhealthy)` trong `docker compose ps`**:
  - Dịch vụ MinIO thực tế vẫn hoạt động bình thường (`TestIntegration_AttachmentsMinIOAndWebSocket` đã pass).
  - Nguyên nhân tại `discord-clone-api/deployments/docker-compose.yml` (dòng 47): healthcheck gọi `grep`, nhưng image `cgr.dev/chainguard/minio:latest` không cài sẵn `grep` (`ExitCode: 127`).
  - Có thể sửa sau bằng shell built-in (không phụ thuộc `grep`).

---

## 2. Các tính năng muốn phát triển tiếp (Feature Backlog)

### Feature 1: Ẩn các nút quản lý vai trò thành viên ở cột phải vào menu 3 chấm dọc (`⋮`) khi hover
- **Mô tả**: Các nút **Thăng Admin**, **Hạ Admin/Member** và **Chuyển quyền Owner** ở cột danh sách thành viên bên phải hiện hiển thị trực tiếp, cần gom vào menu dấu 3 chấm dọc (`⋮`) chỉ hiện khi hover (hoặc focus).
- **File liên quan**:
  - `discord-clone-app/src/features/workspace/components/ChatArea.tsx` (dòng 143–215)
  - `discord-clone-app/src/features/workspace/pages/WorkspaceLayout.css`
- **Yêu cầu UX**:
  - Chỉ hiển thị nút `⋮` khi hover/focus dòng thành viên trên desktop (vẫn đảm bảo truy cập được bằng bàn phím và thao tác chạm trên mobile).
  - Click vào `⋮` mở popover/menu gọn gàng chứa các hành động phân quyền tương ứng với quyền của người dùng hiện tại.

### Feature 2: Thêm avatar cho Server (Guild) và User
- **Mô tả**: Hỗ trợ tải lên, cập nhật và hiển thị ảnh đại diện cho người dùng (User) và biểu tượng/ảnh đại diện cho Server (Guild).
- **Phạm vi dự kiến**:
  - **Backend**:
    - Kiểm tra schema DB cột `avatar_url` (`users`) và `icon_url` (`guilds`); bổ sung migration nếu thiếu.
    - Tái sử dụng `ObjectStore` (MinIO / Local) cùng kiểm tra magic-byte (PNG/JPEG/WebP/GIF) và giới hạn dung lượng để tạo endpoint upload/cập nhật avatar user và icon/avatar server.
    - Trả về URL qua DTO và đồng bộ realtime qua WebSocket event (hoặc invalidate React Query cache).
  - **Frontend**:
    - Thêm UI chọn/xem trước/cập nhật avatar trong Cài đặt tài khoản (User) và Cài đặt Server (Guild).
    - Hiển thị ảnh avatar tại `ServerBar`, `ChatArea` (danh sách thành viên), `MessageList`, `DirectMessageSidebar`.
    - Giữ fallback về chữ cái viết tắt khi User/Server chưa có ảnh.
