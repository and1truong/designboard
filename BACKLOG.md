# Wriven Studio · Việc còn mở

## Cam kết cần kiểm chứng hoặc hoàn thiện

- [x] A1–A3 · DONE · Audit P0 đã chạy và publish trong [CAPABILITIES](CAPABILITIES.md), [BENCHMARKS](BENCHMARKS.md), `audit/a3/`; xem PROGRESS. Phát hiện mở đã ticket hóa #11–#15.
- [ ] B1 · P0 · Registry đọc được bằng máy, schema từng lệnh, lỗi có cấu trúc và CI so sánh GUI/API. Thử bỏ một mapping để chứng minh CI báo lỗi. Tracked [issue #14](https://github.com/and1truong/designboard/issues/14); composition/layout GUI gaps ở [issue #12](https://github.com/and1truong/designboard/issues/12).
- [ ] B2 · P0 · So sánh render trình duyệt và headless, kiểm tra font, crop, shadow và overflow. Đo lại kéo 200 object. A3 đã có baseline; render parity FAIL 14.18% pixels trong [issue #11](https://github.com/and1truong/designboard/issues/11), interaction ~30–32 FPS trong [issue #15](https://github.com/and1truong/designboard/issues/15), môi trường/latency chưa đo trong [issue #13](https://github.com/and1truong/designboard/issues/13).
- [ ] B3 · P1 · v0.5 cần interface cho provider, mock offline và kiểm thử preview → đánh giá → sửa → kiểm tra lại. Dừng khi đạt hoặc hết số vòng. Tách kiểm thử mô hình thật khi có quyết định và credentials. Giữ bộ quy tắc offline.
- [ ] B5 · P1 · Bổ sung click regression cho các GUI control còn ở trạng thái structural parity trong CAPABILITIES: document rename/resize/background, page rename/duplicate/delete, data preview, animation enable/disable, visibility/lock, layer forward/backward, center, Inspect/Validate buttons.
- [x] B4 · DONE · Phase 5 restore đã xác minh bằng test hợp lệ/invalid, entitlement limits, quyền cô lập, production deploy App v29 và recording evidence; xem `PROGRESS.md` phase 5.

## Đề xuất mở rộng cần chọn phạm vi riêng

- Editor · Typography nâng cao, rich text, gradient, mask, vector/Bézier, Boolean, chỉnh ảnh, constraints, responsive layout, components, design tokens, SVG import/export, quản lý asset và template nâng cao.
- Agent · Diff/patch, xung đột revision, lịch sử theo tác nhân, truy vấn từng phần và kiểm thử workflow.
- Rendering · Profiling bộ nhớ, dirty regions, worker, WebGL/WASM khi có số đo. Fabric 7 theo [issue #2](https://github.com/and1truong/designboard/issues/2).
- AI · Bố cục theo ngữ nghĩa, tương phản, chấm điểm, Brand Kit, ảnh tham chiếu, tạo bitmap và tinh chỉnh qua hội thoại.
- SaaS · P2, tạm hoãn mở rộng. Giữ các hướng cũ bên dưới.

1. Archive/undelete grace period hoặc purge policy sau hard-delete/backup lifecycle.
2. Granular per-document permissions ngoài share links hiện tại.
3. External/tamper-proof audit shipping.
4. Email delivery thật cho invites và account flows.
5. Stripe thật khi đã có secrets/production payment decision.
6. Realtime collaboration/CRDT khi product cần multiplayer mạnh hơn polling.
7. Fabric 7 migration sau khi regression drag/text/crop được giải quyết, tracked ở issue #2.

Không tự ý làm các hướng cần secret/bên thứ ba như Stripe/email/generative LLM nếu chưa có quyết định và credentials.

