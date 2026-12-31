# Wriven Studio · Việc còn mở

## C1–C8 · Mở rộng trình thiết kế

Áp dụng [điều kiện nghiệm thu chung](ROADMAP.md) cho từng mục. Ô trống là chưa nghiệm thu toàn bộ.

- [x] **C1 · P0** · Typography và rich text · DONE trong `a85450d`/`7445a9f`. Định dạng riêng hai cụm từ trong cùng ô chữ tiếng Việt qua GUI và agent; insert/delete/newline/width resize giữ dấu và phạm vi; undo và legacy document regression pass trong production App v37. Follow-ups #19–#21.
- [x] **C2 · P0** · Gradient, viền và bóng · DONE trong `ee4b3cd`/`2904fca`. Linear/radial multi-stop gradient qua GUI và agent; stroke/element/shadow opacity, blur và offset độc lập; undo/reopen/legacy regression và rotated preview/export/headless comparison pass trong production App v38. Visual editor UX nâng cao ở #22.
- [ ] **C3 · P0** · Mask, clipping và chỉnh ảnh · Áp mặt nạ hình học, dịch ảnh trong khung và chỉnh sáng, tương phản. Gỡ mặt nạ và đặt lại hiệu chỉnh phải phục hồi ảnh gốc, giữ crop đã lưu.
- [ ] **C4 · P0** · SVG import/export · Công bố tập hỗ trợ ban đầu gồm hình cơ bản, chữ, nhóm và transform. Xuất rồi nhập lại vẫn sửa từng lớp. Cảnh báo thuộc tính chưa hỗ trợ, chặn script và tham chiếu ngoài.
- [ ] **C5 · P1** · Vector và Bézier · Thêm, di chuyển, xóa nút, chỉnh tay nắm và đóng/mở đường. Kiểm tra undo từng thao tác và xuất/nhập SVG giữ hình học.
- [ ] **C6 · P1** · Auto layout và constraints · Bố trí ngang/dọc, chỉnh padding, gap và neo cạnh. Thử đổi khung từ vuông sang dọc và thay tiêu đề dài, kiểm tra vị trí và báo tràn.
- [ ] **C7 · P1** · Components và design tokens · Liên kết hai instance với một mẫu. Đổi màu và kiểu chữ qua token, giữ override riêng khi sửa mẫu. Kiểm tra tách instance và undo.
- [ ] **C8 · P1** · AI visual critique và LLM · Dùng preview để đánh giá bố cục, trả nhận xét gắn ID lớp và đề xuất lệnh sửa. Kiểm tra lại sau tối đa 3 vòng, rollback khi thất bại. Dùng mock trước, giữ offline. Chỉ gọi model ngoài khi có quyết định và credentials. Ghi riêng kết quả model thật.

## Cam kết cần kiểm chứng hoặc hoàn thiện

- [x] A1–A3 · DONE · Audit P0 đã chạy và publish trong [CAPABILITIES](CAPABILITIES.md), [BENCHMARKS](BENCHMARKS.md), `audit/a3/`; xem PROGRESS. Phát hiện mở đã ticket hóa #11–#15.
- [x] B1 · DONE · Canonical registry/schema/generated matrix đã publish; payload validation trả `INVALID_COMMAND_PAYLOAD`; GUI parity cho style copy/align/distribute; negative test xóa mapping `layout.align` exit 1 đúng kỳ vọng và restore pass. Issues #12/#14 được đóng kèm evidence production v30.
- [ ] B2 · P0 · Render parity #11 DONE; interaction/undo #15 code/test DONE trong `36aa6b9` với drag/zoom/pan near-60 FPS trong SwiftShader. Phần còn lại là real GPU/headed evidence và true hardware input latency trong [issue #13](https://github.com/and1truong/designboard/issues/13).
- [x] B3 · DONE · Generation có `DesignGenerationProvider` interface, default `offline-rules-v1`, mock offline tests và quality loop evaluate→repair→retest tối đa 3 rounds; fail sau max rounds thì command rollback/atomic. External model provider vẫn deferred cho tới khi có quyết định/credentials; raster visual evaluation được hoàn thiện trong B6/[issue #17](https://github.com/and1truong/designboard/issues/17).
- [x] B6 · DONE · Raster visual evaluator ngoài core cho generation: isolated transparent text renders qua shared Fabric/headless pipeline, alpha ink bounds/overlap theo element ID, bounded revise/repair/retest, CLI `generate --visual`, regression fixture cho horizontal overflow structural miss. [Issue #18](https://github.com/and1truong/designboard/issues/18) cũng DONE: rotated/off-artboard geometry và uniform-backing raster contrast có regression/repair coverage.
- [x] B5 · DONE · Click regression đã cover document rename/resize/background, page rename/duplicate/delete, data preview, animation enable/disable, visibility/lock, layer forward/backward, center, Inspect/Validate. CAPABILITIES hiện 24/24 direct sau khi [issue #16](https://github.com/and1truong/designboard/issues/16) được xử lý cho style fields và semantic metadata.
- [x] B4 · DONE · Phase 5 restore đã xác minh bằng test hợp lệ/invalid, entitlement limits, quyền cô lập, production deploy App v29 và recording evidence; xem `PROGRESS.md` phase 5.

## Đề xuất mở rộng cần chọn phạm vi riêng

- Editor · Boolean, responsive layout nâng cao, quản lý asset và template nâng cao.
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

