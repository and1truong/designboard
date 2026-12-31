# Wriven Studio · Việc còn mở

## Cam kết cần kiểm chứng hoặc hoàn thiện

- [x] A1–A3 · DONE · Audit P0 đã chạy và publish trong [CAPABILITIES](CAPABILITIES.md), [BENCHMARKS](BENCHMARKS.md), `audit/a3/`; xem PROGRESS. Phát hiện mở đã ticket hóa #11–#15.
- [x] B1 · DONE · Canonical registry/schema/generated matrix đã publish; payload validation trả `INVALID_COMMAND_PAYLOAD`; GUI parity cho style copy/align/distribute; negative test xóa mapping `layout.align` exit 1 đúng kỳ vọng và restore pass. Issues #12/#14 được đóng kèm evidence production v30.
- [ ] B2 · P0 · Render parity #11 DONE; interaction/undo #15 code/test DONE trong `36aa6b9` với drag/zoom/pan near-60 FPS trong SwiftShader. Phần còn lại là real GPU/headed evidence và true hardware input latency trong [issue #13](https://github.com/and1truong/designboard/issues/13).
- [ ] B3 · P1 · v0.5 cần interface cho provider, mock offline và kiểm thử preview → đánh giá → sửa → kiểm tra lại. Dừng khi đạt hoặc hết số vòng. Tách kiểm thử mô hình thật khi có quyết định và credentials. Giữ bộ quy tắc offline.
- [x] B5 · DONE · Click regression đã cover document rename/resize/background, page rename/duplicate/delete, data preview, animation enable/disable, visibility/lock, layer forward/backward, center, Inspect/Validate. CAPABILITIES hiện 22/24 direct; 2 evidence gap còn lại là style fields và semantic metadata ở [issue #16](https://github.com/and1truong/designboard/issues/16).
- [x] B4 · DONE · Phase 5 restore đã xác minh bằng test hợp lệ/invalid, entitlement limits, quyền cô lập, production deploy App v29 và recording evidence; xem `PROGRESS.md` phase 5.

## Đề xuất mở rộng cần chọn phạm vi riêng

- Editor · Typography nâng cao, rich text, gradient, mask, vector/Bézier, Boolean, chỉnh ảnh, constraints, responsive layout, components, design tokens, SVG import/export, quản lý asset và template nâng cao.
- Agent · Diff/patch, xung đột revision, lịch sử theo tác nhân, truy vấn từng phần và kiểm thử workflow.
- Rendering · Profiling bộ nhớ sâu hơn, worker, WebGL/WASM khi có số đo. Dirty regions/CSS viewport preview đã có baseline B2. Fabric 7 theo [issue #2](https://github.com/and1truong/designboard/issues/2).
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

