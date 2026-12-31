# Hiệu năng và độ chính xác

## Kết quả audit/B2 hiện hành

Nguồn đo: `audit/a3/benchmark-results.json` tại commit `2236063`. Fixture cố định: `tests/fixtures/benchmark-1080.design.json` — 1080×1080, 100 shapes, 80 text blocks tiếng Việt, 20 image elements. Lệnh: `npm run build && npx tsx scripts/auditBenchmark.ts`.

Môi trường đã đo: Linux VM `6.8.0-1060-aws`, Intel Xeon 8 cores, 31GB RAM, Chromium headless `161.0.8219.4`, SwiftShader/Vulkan software renderer, DPR 1, Node `v24.22.3`. **Chưa đo** desktop/laptop GPU thật, browser headed, DPR khác 1, memory toàn tab/process, và input-to-frame latency thật. Interaction audit dùng 2s/lượt thay vì 10s đề xuất; vài phép đo có first-run/cold-cache noise lớn trong môi trường này.

| Phép đo | Mục tiêu tham khảo | Kết quả hiện hành | Đánh giá |
|---|---|---|---|
| Mở editor production | < 2 giây | median 418ms, range 323–603ms, 5 runs | PASS trong môi trường đo |
| Load fixture 200 objects | 200 object | median 183.5ms, range 166.5–322.6ms; first/cold 322.6ms | PASS trong môi trường đo |
| Renderer sync fixture | không có mục tiêu cũ | median 11.8ms warm, first 112.5ms; cache reuse 200 objects | Baseline mới |
| Kéo 200 objects | gần 60 FPS | median 28.2 FPS, range 23.0–54.6; p95 frame median 83.4ms | FAIL/UNSTABLE trong môi trường đo; issue #15 |
| Zoom 200 objects | gần 60 FPS | median 22.9 FPS, range 16.9–27.5; p95 frame median 150.1ms | FAIL trong môi trường đo; issue #15 |
| Pan 200 objects | gần 60 FPS | median 26.5 FPS, range 21.4–28.1; p95 frame median 100.1ms | FAIL trong môi trường đo; issue #15 |
| Undo 50 bước | 50 bước | 3217.4ms frame-aware, trung bình 64.3ms/undo frame | Baseline; chưa đạt tương tác mượt, issue #15 |
| Xuất PNG 1080×1080 | < 2 giây | median 414.1ms, range 313.7–456.8ms, 5 runs | PASS, nhưng cần xem noise cold/system trong #15 |
| Xuất PNG 2160×2160 | < 2 giây suy ra từ 2x | 221.5ms trong cùng lượt đo | PASS; mâu thuẫn với median 1x cho thấy noise môi trường/caching |
| Autosave | sau 1 giây kể từ thao tác cuối | median 1031ms, range 1017–1039ms, 3 runs | PASS đúng debounce+save trong môi trường đo |
| JS heap tăng sau fixture | < 300MB | delta đo được 0MB | UNVERIFIED vì `performance.memory` chịu GC và không đo process memory |
| Input-to-frame latency | < 50ms | chưa đo được đúng nghĩa | UNVERIFIED; issue #13 |

## So sánh hình ảnh browser vs headless

Artifacts:

- Browser/Fabric export: `audit/a3/browser-fabric.png`
- Headless Fabric export: `audit/a3/headless-fabric.png`
- Diff: `audit/a3/browser-vs-headless-diff.png`

Kết quả cùng fixture, cùng font Inter, cùng assets, cùng kích thước 1080×1080, DPR 1:

| Metric | Giá trị |
|---|---:|
| Pixels khác với max RGB delta > 8 | 0 / 1166400 |
| Tỷ lệ pixel khác | 0% |
| Mean channel delta | 0 |
| Max channel delta | 0 |
| Ngưỡng nghiệm thu | changed pixels delta > 8 phải ≤ 0.5% |
| Kết luận | PASS render parity |

Quyết định architecture/semantics:

- Browser export, CLI render và MCP render dùng chung Fabric `ExportService` trong Chromium thông qua `src/editor/services/headlessRenderHarness.ts`; pipeline SVG/foreignObject cũ đã bị xóa để tránh divergent text wrapping/clipping/font metrics.
- Text overflow semantic hiện là **visible overflow**: `height` của text element ảnh hưởng bounds/selection/layout/validation nhưng không clip glyph. `validate.overflow` vẫn báo `TEXT_OVERFLOW` khi estimated glyph height vượt semantic height. Nếu đổi sang clipping hoặc line-clipping sau này, phải đổi cả browser/headless cùng regression test.
- App bootstrap chờ các weight Inter cần dùng rồi clear Fabric font measurement cache; headless harness cũng embed/wait Inter trước khi đo text. Điều này tránh wrap/center alignment sai do measure bằng fallback font.
- Regression test `matches browser and headless rendering for Vietnamese overflow text` trong `tests/e2e/editor.e2e.test.ts` assert changed ratio ≤ 0.5% và assert ink xuất hiện dưới semantic text box để khóa visible-overflow semantics cho text tiếng Việt.

## Quy trình đo lặp lại

1. Commit/build trước khi đo. Chạy `npm run build && npx tsx scripts/auditBenchmark.ts` từ repo root. Script ghi fixture, PNG browser/headless/diff và `audit/a3/benchmark-results.json`.
2. Giữ fixture 1080×1080 cố định. Không đổi font/asset/text nếu muốn so sánh lịch sử. Nếu đổi fixture, ghi commit và lý do.
3. Đo 5 lượt cho open/load/export và tương tác; dùng median, min/max và p95 frame. Hiện interaction chỉ 2s/lượt; cần nâng lên 10s khi đo chính thức trên máy thật.
4. Tách kết quả desktop GPU, browser headed và headless software. Ghi browser, CPU/GPU, RAM, DPR, SHA, dirty state và command.
5. Trước khi so PNG, bảo đảm font và ảnh tải xong, không có selection/guides. Browser và headless phải dùng cùng export pipeline; nếu xuất hiện pipeline mới, phải thêm parity fixture/threshold riêng trước khi dùng production.
6. Mọi chênh lệch render hoặc regression hiệu năng phải vào BACKLOG/issue và liên kết evidence.

## Mục tiêu giữ nguyên

| Phép đo | Mục tiêu |
|---|---|
| Mở editor | < 2 giây |
| Tạo và render | 200 object |
| Kéo, zoom, pan | gần 60 FPS |
| Độ trễ tương tác input-to-frame | < 50 ms |
| Undo | 50 bước |
| Artboard | 4096 × 4096 px |
| Xuất PNG 1080 × 1080 | < 2 giây |
| Autosave | sau 1 giây kể từ thao tác cuối |
| Bộ nhớ tài liệu mẫu | < 300 MB |
