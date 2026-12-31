# Wriven Studio · Lộ trình

## Mốc kế tiếp — Audit kiến trúc và chức năng (P0)

Tạm dừng mở rộng thương mại phase 6. Vẫn sửa lỗi, bảo mật và bảo vệ dữ liệu. Trước khi xét mở lại phase 6, công bố kết quả A1–A3, khoảng trống, mức độ ảnh hưởng và quyết định ưu tiên.

1. **A1** Kiểm tra phụ thuộc core và mọi thao tác thiết kế. Điền [ma trận](CAPABILITIES.md) với đường dẫn mã, test và kết quả theo commit. Ghi ngoại lệ có lý do.
2. **A2** Chạy hai chiều người ↔ agent theo [GOAL](GOAL.md), gồm dry-run, lỗi giữa batch, undo, lưu/mở và so sánh preview với PNG. Ghi lỗi tái hiện được.
3. **A3** Đo [hiệu năng](BENCHMARKS.md) và so sánh hình ảnh. Ghi rõ môi trường chưa đo. Đưa mọi chênh lệch vào [backlog](BACKLOG.md).

## Năm hướng phát triển

| Ưu tiên | Hướng | Tiêu chí nghiệm thu tiếp theo |
|---|---|---|
| P0 | Editor 2D | Poster tiếng Việt mở lại giữ chữ, layer, crop và hiệu ứng, sửa được từng phần |
| P0 | Agent | CI phát hiện thao tác thiết kế thiếu API hoặc thiếu test hai chiều |
| P0 | Rendering | Có baseline tái lập, báo cáo sai lệch và kiểm thử hồi quy |
| P1 | AI thiết kế | Prompt tạo lớp editable, xem trước, phát hiện và sửa lỗi có giới hạn, kiểm tra lại |
| P2 | SaaS | Xác minh restore trước khi mở rộng quản trị, bảo toàn phân quyền và dữ liệu |

## Đối chiếu các mốc cũ

- v0.1–0.3 đã ghi nhận editor, SDK/CLI/MCP, group, crop, shadow, nhiều trang, biến mẫu và dùng lại asset. Kiểm chứng độ phủ qua A1–A3.
- v0.4 và v0.6 đã ghi nhận auth/cloud và tạo hàng loạt từ CSV/JSON. Giữ test hồi quy.
- v0.5 PARTIAL cho mục tiêu AI. Bộ quy tắc offline đã hoạt động. Phần sinh bằng mô hình và tự đánh giá còn mở.
- v0.7 có polling, chia sẻ và bình luận. v0.8 có preset, playback và WebM. CRDT và timeline nâng cao là hướng mở rộng.
- v0.9 đã có bảo vệ server. Chỉ tiêu editor còn cần đo. v1.0 có nền tảng billing và workspace. Xem [nhật ký](PROGRESS.md) cho từng phase.
