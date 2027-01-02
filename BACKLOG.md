# Wriven Studio · Việc còn mở

## C1–C8 · Mở rộng trình thiết kế

Áp dụng [điều kiện nghiệm thu chung](ROADMAP.md) cho từng mục. Ô trống là chưa nghiệm thu toàn bộ.

- [x] **C1 · P0** · Typography và rich text · DONE trong `a85450d`/`7445a9f`. Định dạng riêng hai cụm từ trong cùng ô chữ tiếng Việt qua GUI và agent; insert/delete/newline/width resize giữ dấu và phạm vi; undo và legacy document regression pass trong production App v37. Follow-up typography #19/#20/#21 đều đã xong; #19 production evidence ở App v57.
- [x] **C2 · P0** · Gradient, viền và bóng · DONE trong `ee4b3cd`/`2904fca`. Linear/radial multi-stop gradient qua GUI và agent; stroke/element/shadow opacity, blur và offset độc lập; undo/reopen/legacy regression và rotated preview/export/headless comparison pass trong production App v38. Visual editor UX nâng cao ở #22.
- [x] **C3 · P0** · Mask, clipping và chỉnh ảnh · DONE trong `846798b`/`7337280`. Rectangle/ellipse mask, frame-space pan và brightness/contrast qua GUI/agent; remove mask/reset adjustments phục hồi treatment gốc và giữ crop; undo/drag/reopen/legacy/render parity regression pass trong production App v39. Direct visual pan-drag UX ở #23.
- [x] **C4 · P0** · SVG import/export · DONE trong `9ddc938`/`b024e6f`/`5276c00`, release/deploy `d937ecc`; production App v40 recording pass. Published subset rect/circle/ellipse/line, single-style text, groups, transforms; export→import editable layers, warnings cho unsupported attributes và atomic blocking cho script/external references. Fidelity expansion xong trong #32 (alpha.49) và #58 arcs+images (alpha.50/App v79); shadows+flip fidelity xong trong #59 (alpha.51/App v80); tspans xong trong #60 (alpha.52/App v81); clipPath xong trong #61 (alpha.55/App v91); nested preserveAspectRatio defer ở #65.
- [x] **C4a · P0** · Mở rộng trang v0.3 · DONE trong `7a9e3e4`/`cd10a65`; production App v41 recording pass. Thêm thumbnail, kéo đổi thứ tự và lệnh tương đương theo ID. Cho từng trang ghi đè chiều rộng, chiều cao và nền. Trang cũ kế thừa mặc định tài liệu. Khi nhân bản, giữ lớp và nhóm độc lập. Kiểm tra đổi trang, fit, căn chỉnh, kiểm tra tràn, undo/redo và lưu/mở trên cả tài liệu cũ lẫn tài liệu nhiều kích thước.
- [x] **C4b · P0** · DONE trong `a250d15`/`976b050`, release/deploy `8ce12c5`; production App v44 recording pass. Cho chọn định dạng khi tạo tài liệu, thêm trang hoặc nhân bản sang tỷ lệ khác. Hiển thị tên, kích thước, tỷ lệ và preview. Có kích thước tùy chỉnh và lựa chọn trang trắng hoặc mẫu editable. Hỗ trợ agent liệt kê và áp dụng preset theo ID. Controlled browser/headless render exact byte parity pass; headed Chromium raster caveat ở #43. Xem danh mục bên dưới.
- [x] **C4c · P0** · DONE trong `5880c52`/`4074760`/`ce62298`, release/deploy `a3b7e03`; production App v45 recording pass. Batch variants atomic/one-undo, source unchanged, aspect/crop independent, safe-area warnings, raster page previews, current/selected/all PNG/JPEG ZIP ordered unique names, SDK ZIP và CLI/MCP page-ID render. Controlled explicit-page browser/headless export byte-identical; layout constraints tiếp tục ở C6.
- [x] **C5 · P1** · Vector và Bézier · DONE trong `7c9b700`/`38cee46`, release/deploy `a3ad770`; production App v46 recording pass. Thêm, di chuyển, xóa nút, chỉnh tay nắm và đóng/mở đường qua numeric GUI + canonical agent commands; undo từng thao tác, SVG export/import giữ normalized geometry, controlled browser/headless render byte-identical. Direct canvas node/handle dragging xong trong follow-up #44 tại alpha.33/App v58.
- [x] **C6 · P1** · Auto layout và constraints · DONE trong `53fd192`, hardening/deploy `8bd2b14`; production App v47 recording pass. Persistent layout frame hỗ trợ horizontal/vertical, padding, gap, justify, neo cross-axis và fixed/fill; child ordering/add/remove GUI ↔ agent, resize portrait, long-title overflow validation, undo/redo, save/reopen và controlled browser/headless render byte-identical. Follow-ups #45–#49.
- [x] **C7 · P1** · Components và design tokens · DONE trong `c1cb78c`/`009616f`/`017b43e`, release/deploy `07fead5`; production App v48 recording pass. Hai instance liên kết một master, color/text-style token propagation, per-instance override được giữ khi master propagate, detach nguyên instance và undo re-link; SDK/CLI/MCP generic parity, save/reopen/legacy/render parity regression pass. Follow-ups #50–#53.
- [x] **C8 · P1** · AI visual critique và LLM · DONE trong `88f0507`/`1c4c2cf`/`8e6a616`, release/deploy `f708cfb`; production App v49 recording pass. Preview/raster critique trả findings gắn element ID và canonical repair command suggestions, retest tối đa 3 rounds, rollback khi thất bại; offline/mock only, external model chưa gọi vì chưa có quyết định/credentials. GUI/CLI/MCP parity và controlled browser/headless render parity pass. Follow-up còn lại #55; #54/#56 đã đóng trong App v51/v50.

## Danh mục khởi đầu cho C4b

Kích thước gợi ý cho thiết kế, có thể chỉnh. Mỗi preset có ID ổn định, phiên bản, kích thước pixel và vùng an toàn nếu có. Lưu kích thước thực trong trang để cập nhật danh mục không làm đổi tài liệu cũ. Kiểm tra hướng dẫn từng nền tảng và ghi nguồn, ngày kiểm tra trước khi phát hành.

| Định dạng | Kích thước gợi ý (px) | Bố cục mẫu |
|---|---|---|
| Instagram Post / Carousel | 1080 × 1080 hoặc 1080 × 1350 | Bìa, nội dung, lời kêu gọi hành động |
| Instagram / Facebook Story | 1080 × 1920 | Ảnh dọc, tiêu đề và nút nằm trong vùng an toàn |
| X Post | 1600 × 900 | Ảnh ngang và tiêu đề ngắn |
| Facebook Page Cover / Banner | 1640 × 624 | Logo, tiêu đề, xem trước vùng cắt desktop và mobile |
| Facebook Photos | 1080 × 1080 hoặc 1080 × 1350 | Ảnh chính và chú thích |
| Facebook Post | 1080 × 1080 hoặc 1200 × 630 | Ảnh sản phẩm, ưu đãi và lời kêu gọi hành động |

Mỗi mẫu có lớp ảnh, chữ và hình riêng với vai trò ngữ nghĩa. Vùng an toàn chỉ hiển thị trong editor. Kiểm thử qua GUI, SDK, CLI và MCP theo tiêu chí chung của [roadmap](ROADMAP.md).

- **Carousel** — Tạo 5 trang Instagram 1:1, đổi thứ tự, sửa trang 3 và xuất đúng 5 ảnh 1080 × 1080 theo thứ tự mới. Cảnh báo nếu chọn lẫn tỷ lệ khi xuất carousel.
- **Chiến dịch** — Nhân bản bài Instagram sang X Post và Facebook Cover, chỉnh riêng tiêu đề tiếng Việt. Mở lại và xuất đúng 3 kích thước. So preview với ảnh headless, kiểm tra lớp gốc, crop và liên kết bình luận theo ID sau khi đổi thứ tự.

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
6. Realtime collaboration/CRDT khi product cần multiplayer mạnh hơn polling. — presence prototype xong #10 (alpha.53/App v82); operation sync xong #62 (alpha.54/App v84); id-determinism+transactions xong #63; autosave conflict xong #64; divergence detect+manual resync xong (alpha.56/App v92).
7. Fabric 7 migration sau khi regression drag/text/crop được giải quyết, tracked ở issue #2.

Không tự ý làm các hướng cần secret/bên thứ ba như Stripe/email/generative LLM nếu chưa có quyết định và credentials.

