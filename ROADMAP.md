# Wriven Studio · Lộ trình

## Mốc hiện tại — Mở rộng trình thiết kế 2D

Thực hiện theo thứ tự danh sách bên dưới, với C4a–C4c sau C4 và trước C5. [Backlog](BACKLOG.md) chứa tiêu chí nghiệm thu và trạng thái từng mục.

- **C1 · P0** — Typography và rich text · DONE App v37
- **C2 · P0** — Gradient, viền và bóng · DONE App v38
- **C3 · P0** — Mask, clipping và chỉnh ảnh · DONE App v39
- **C4 · P0** — SVG import/export · DONE App v40
- **C4a · P0** — Quản lý nhiều trang, kích thước và nền riêng từng trang · DONE App v41/v42
- **C4b · P0** — Preset mạng xã hội và mẫu bố cục chỉnh sửa được · DONE App v44
- **C4c · P0** — Tạo biến thể đa kênh, carousel và xuất hàng loạt · DONE App v45
- **C5 · P1** — Vector và Bézier · DONE App v46
- **C6 · P1** — Auto layout và constraints · DONE App v47
- **C7 · P1** — Components và design tokens · DONE App v48
- **C8 · P1** — AI visual critique và LLM · DONE App v49

## Điều kiện nghiệm thu từng mốc

- Chứng minh hai chiều GUI ↔ agent bằng tài liệu mẫu chỉnh sửa được. Kiểm tra SDK, CLI và MCP qua lệnh chung hoặc API tương ứng. Cập nhật registry, ma trận và test hồi quy theo [AGENTS](AGENTS.md).
- Kiểm tra undo/redo, lưu rồi mở lại, tương thích tài liệu cũ và so preview với xuất headless. Ghi SHA, lệnh, kết quả, giới hạn và tình trạng deploy riêng trong [PROGRESS](PROGRESS.md).
- A1–A3 đã công bố. B1, B3–B6 đã có kết quả theo phạm vi ghi trong backlog. B2 còn [#13](https://github.com/and1truong/designboard/issues/13) về GPU thật và độ trễ thiết bị. C1–C8 đã xong; tiếp theo là tickets/tech debt hoặc scope mới trong khi chờ thiết bị/quyết định AI ngoài. Giữ sửa lỗi và bảo mật, tạm hoãn thương mại phase 6 đến khi đánh giá B1/B2 và chốt lại ưu tiên.

## Năm hướng phát triển

| Ưu tiên | Hướng | Tiêu chí nghiệm thu tiếp theo |
|---|---|---|
| P0 | Editor 2D | Poster tiếng Việt mở lại giữ chữ, layer, crop và hiệu ứng, sửa được từng phần |
| P0 | Agent | CI phát hiện thao tác thiết kế thiếu API hoặc thiếu test hai chiều |
| P0 | Rendering | Có baseline tái lập, báo cáo sai lệch và kiểm thử hồi quy |
| P1 | AI thiết kế | Prompt tạo lớp editable, structural core gate + raster CLI/CI visual check, sửa lỗi có giới hạn, kiểm tra lại |
| P2 | SaaS | Giữ kiểm thử restore, bảo toàn phân quyền và dữ liệu |

## Đối chiếu các mốc cũ

- v0.1–0.3 đã ghi nhận editor, SDK/CLI/MCP, group, crop, shadow, nhiều trang, biến mẫu và dùng lại asset. Kiểm chứng độ phủ qua A1–A3.
- v0.4 và v0.6 đã ghi nhận auth/cloud và tạo hàng loạt từ CSV/JSON. Giữ test hồi quy.
- v0.5/B3+B6 DONE cho phạm vi offline: provider interface, mock offline tests, structural quality loop và raster visual evaluation CLI/CI đã có. Phần sinh bằng external model vẫn mở cho tới khi có quyết định và credentials; raster geometry/contrast nâng cao đã hoàn thành trong issue #18.
- v0.7 có polling, chia sẻ và bình luận. v0.8 có preset, playback và WebM. CRDT và timeline nâng cao là hướng mở rộng.
- v0.9 đã có bảo vệ server. Chỉ tiêu editor còn cần đo. v1.0 có nền tảng billing và workspace. Xem [nhật ký](PROGRESS.md) cho từng phase.
