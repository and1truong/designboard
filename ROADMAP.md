# Wriven Studio · Lộ trình

## Mốc hiện tại — Hardening sau audit A1–A3 (P0)

Audit A1–A3 đã publish trong [PROGRESS](PROGRESS.md), [CAPABILITIES](CAPABILITIES.md), [BENCHMARKS](BENCHMARKS.md) và `audit/a3/`. Tạm dừng mở rộng thương mại phase 6 cho tới khi các P0 dưới đây có quyết định rõ ràng. Vẫn sửa lỗi, bảo mật và bảo vệ dữ liệu.

1. **B2** Render parity browser/headless — [issue #11](https://github.com/and1truong/designboard/issues/11) — đã xong bằng shared Fabric export pipeline. Tiếp theo mở rộng benchmark môi trường thật — [issue #13](https://github.com/and1truong/designboard/issues/13) — và tối ưu interaction/undo — [issue #15](https://github.com/and1truong/designboard/issues/15).
2. **B5** Bổ sung GUI click regression cho các control còn structural parity trong [CAPABILITIES](CAPABILITIES.md).

B1 command registry/parity đã hoàn thành; xem [CAPABILITIES](CAPABILITIES.md), [CAPABILITY_MATRIX](CAPABILITY_MATRIX.md) và PROGRESS.

Chỉ xét mở lại commercial phase 6 sau khi B1/B2 có kết quả, mức độ ảnh hưởng và thứ tự ưu tiên được review.

## Năm hướng phát triển

| Ưu tiên | Hướng | Tiêu chí nghiệm thu tiếp theo |
|---|---|---|
| P0 | Editor 2D | Poster tiếng Việt mở lại giữ chữ, layer, crop và hiệu ứng, sửa được từng phần |
| P0 | Agent | CI phát hiện thao tác thiết kế thiếu API hoặc thiếu test hai chiều |
| P0 | Rendering | Có baseline tái lập, báo cáo sai lệch và kiểm thử hồi quy |
| P1 | AI thiết kế | Prompt tạo lớp editable, structural core gate + raster CLI/CI visual check, sửa lỗi có giới hạn, kiểm tra lại |
| P2 | SaaS | Xác minh restore trước khi mở rộng quản trị, bảo toàn phân quyền và dữ liệu |

## Đối chiếu các mốc cũ

- v0.1–0.3 đã ghi nhận editor, SDK/CLI/MCP, group, crop, shadow, nhiều trang, biến mẫu và dùng lại asset. Kiểm chứng độ phủ qua A1–A3.
- v0.4 và v0.6 đã ghi nhận auth/cloud và tạo hàng loạt từ CSV/JSON. Giữ test hồi quy.
- v0.5/B3+B6 DONE cho phạm vi offline: provider interface, mock offline tests, structural quality loop và raster visual evaluation CLI/CI đã có. Phần sinh bằng external model vẫn mở cho tới khi có quyết định và credentials; raster geometry/contrast nâng cao đang được hoàn thiện ở issue #18.
- v0.7 có polling, chia sẻ và bình luận. v0.8 có preset, playback và WebM. CRDT và timeline nâng cao là hướng mở rộng.
- v0.9 đã có bảo vệ server. Chỉ tiêu editor còn cần đo. v1.0 có nền tảng billing và workspace. Xem [nhật ký](PROGRESS.md) cho từng phase.
