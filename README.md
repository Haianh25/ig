# IG Snap - Extension Lưu Instagram Story & Post Nét Nhất

Extension Chrome/Edge/Brave/Cốc Cốc (Manifest V3) giúp lưu **ảnh và video trên Instagram Story, Highlight, Bài viết (Post / Carousel nhiều ảnh-video) và Reel** ở **độ phân giải gốc cao nhất** mà Instagram cung cấp.

## Tính năng chính
- **Story & Highlight**: Tự động bắt link ảnh (`image_versions2.candidates`) và video (`video_versions`) gốc có độ phân giải cao nhất, không dùng bản nén hay `blob:`.
- **Bài viết (Post / Carousel) & Reel**:
  - Hiện nút **Lưu ảnh / Lưu video** và **Tải cả bài (N)** ngay bên dưới mỗi bài viết trên bảng tin (Feed) hoặc khi mở trang bài viết (`/p/...`, `/reel/...`).
  - Hỗ trợ bài viết **Carousel nhiều slide trộn cả ảnh lẫn video**: lưu từng mục đang xem hoặc tải toàn bộ cả ảnh lẫn video chỉ với 1 bấm.
- **Tự động lấy link gốc**: Nếu bài viết hoặc Story được mở trước khi extension kịp bắt mạng, extension tự gọi API chính chủ bằng phiên đăng nhập hiện tại để lấy link gốc nét nhất.
- **Lưu file gọn gàng**: Tải trực tiếp vào thư mục `Downloads/IG-Snap/` với tên `<username>_<YYYYMMDD-HHmmss>_<stt>_<id>.(jpg|mp4)`.

## Hướng dẫn cài đặt / Cập nhật (Developer Mode)
1. Mở trình duyệt và truy cập `chrome://extensions/` (hoặc `edge://extensions/`).
2. Bật **Developer mode** (Chế độ dành cho nhà phát triển).
3. Nếu cài mới: chọn **Load unpacked** (Tải tiện ích đã giải nén) và chọn thư mục `ig snap`.
   Nếu đã cài từ trước: bấm nút **Reload (↻)** trên thẻ extension **IG Snap**.
4. Tải lại (`F5`) tab Instagram để sử dụng.
