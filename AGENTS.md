# Hướng dẫn làm việc trong Wriven Studio

Đọc [GOAL](GOAL.md), [ROADMAP](ROADMAP.md), [BACKLOG](BACKLOG.md) và phần liên quan của [PROGRESS](PROGRESS.md). Kiểm tra trạng thái Git trước khi sửa. Audit A1–A3 và hardening B1/B3/B5/B6 đã publish; B2 chỉ còn real-GPU/true input-latency evidence ngoài VM, còn mở rộng SaaS vẫn tạm hoãn.

**Ưu tiên hiện tại** — Mở [BACKLOG](BACKLOG.md), tiếp tục mục C đầu tiên chưa nghiệm thu theo [ROADMAP](ROADMAP.md). Đối chiếu code mới nhất trước khi làm. Sau C4, xử lý C4a–C4c theo thứ tự trong backlog trước C5. Sau mỗi phần, cập nhật checkbox, bằng chứng và bước kế tiếp trong PROGRESS. Phép đo GPU ở #13 chạy song song khi có thiết bị.

- Giữ nguyên mục tiêu đã thống nhất. Ghi rõ thay đổi phạm vi, lý do và quyết định của chủ dự án. Việc hoãn vẫn phải có mục trong backlog.
- Dùng PARTIAL khi chỉ có một phần hoặc giải pháp thay thế. Dùng UNVERIFIED khi thiếu bằng chứng. Chỉ ghi DONE cho phạm vi có tiêu chí đo được, test và kết quả gắn với commit. Tách trạng thái code, test và deploy.
- Theo [kiến trúc](ARCHITECTURE.md). Mọi thao tác thiết kế phải có API. Khi thêm/sửa command, cập nhật trước [command registry](src/editor/core/commandRegistry.ts), chạy `npm run generate:capabilities`, cập nhật [ma trận](CAPABILITIES.md) và test hai chiều. Không thêm command vào core nếu thiếu registry metadata/schema/surface evidence. Ghi ngoại lệ có lý do.
- Khi sửa code, chạy lint, build, test liên quan và ghi lệnh, kết quả, phần chưa chạy. Khi sửa renderer, đối chiếu [benchmark](BENCHMARKS.md). Giữ log cũ và cập nhật trạng thái hiện hành ở đầu PROGRESS.
- Giữ dữ liệu người dùng, không commit secrets, không force-push. Kiểm tra môi trường thực tế trước khi dùng thông tin deploy lịch sử. Không tự bật dịch vụ bên ngoài có phí.
