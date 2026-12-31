# Hiệu năng và độ chính xác

## Kết quả audit/B2 hiện hành

Nguồn đo: `audit/a3/benchmark-results.json` cho increment dirty-region/viewport-preview sau commit `3204dd3` (SHA ghi trong lần đo là `3204dd3-dirty` vì working tree đang chứa chính thay đổi được đo). Fixture cố định: `tests/fixtures/benchmark-1080.design.json` — 1080×1080, 100 shapes, 80 text blocks tiếng Việt, 20 image elements. Lệnh: `npm run build && npx tsx scripts/auditBenchmark.ts`.

Môi trường đã đo: Linux VM `6.8.0-1060-aws`, Intel Xeon 8 cores, 31GB RAM, Chromium headless `161.0.8219.4`, SwiftShader/Vulkan software renderer, DPR 1, Node `v24.22.3`. **Chưa đo** desktop/laptop GPU thật hoặc input-to-frame latency thật ở thiết bị cuối. Script hiện đo interaction 10s/lượt mặc định, JS heap qua CDP, RSS toàn process tree Chromium trên Linux và approximation `event.timeStamp → rAF sau renderer work`; các phép đo này vẫn là headless automation evidence, không phải hardware input latency. Vài phép đo có first-run/cold-cache noise lớn trong môi trường này.

| Phép đo | Mục tiêu tham khảo | Kết quả hiện hành | Đánh giá |
|---|---|---|---|
| Mở editor production | < 2 giây | median 281ms, range 252–285ms, 5 runs | PASS trong môi trường đo |
| Load fixture 200 objects | 200 object | median 58.4ms warm, range 50.8–363.9ms; first/cold 363.9ms | PASS trong môi trường đo; cold-cache noise còn lớn |
| Renderer sync fixture | không có mục tiêu cũ | median 3.9ms warm, range 2.5–146.1ms; first/cold 146.1ms | Baseline mới; cache reuse/incremental reconciliation |
| Kéo 200 objects 10s/lượt | gần 60 FPS | median 60.1 FPS, range 60.0–60.2; p95 frame median 16.7ms | PASS trong headless SwiftShader; kịch bản có snapping quanh center |
| Zoom 200 objects 10s/lượt | gần 60 FPS | median 60.1 FPS, range 59.5–60.1; p95 frame median 16.7ms | PASS trong headless SwiftShader nhờ CSS preview + commit sau wheel idle |
| Pan 200 objects 10s/lượt | gần 60 FPS | median 60.0 FPS, range 58.9–60.1; p95 frame median 16.7ms | PASS trong headless SwiftShader nhờ CSS transform preview |
| Undo 50 bước tạo object | 50 bước | 950.5ms frame-aware, trung bình 19.0ms/undo frame | PASS tương đương gần 60 FPS trong môi trường đo |
| Undo 30 bước move object đang selected | 30 bước | 509.2ms frame-aware, trung bình 17.0ms/undo frame | PASS tương đương gần 60 FPS trong môi trường đo |
| Xuất PNG 1080×1080 | < 2 giây | median 274.7ms, range 255.3–327.4ms, 5 runs | PASS |
| Xuất PNG 2160×2160 | < 2 giây suy ra từ 2x | 415.8ms trong cùng lượt đo | PASS |
| Autosave | sau 1 giây kể từ thao tác cuối | median 1016ms, range 1016–1017ms, 3 runs | PASS đúng debounce+save trong môi trường đo |
| Bộ nhớ fixture/interactions | < 300MB | renderer RSS 171.6MB trước fixture → 282.0MB sau fixture → 342.3MB sau interactions; delta tối đa +170.7MB. CDP JS heap 7.2MB → 16.9MB sau fixture → 17.9MB sau interactions | PASS theo delta document workload <300MB; absolute process RSS bao gồm browser overhead |
| Input-to-frame approximation | < 50ms | median 8.8ms, range 1.0–30.6ms, 24 samples; method `mousemove event.timeStamp → rAF` | PASS cho approximation trong browser automation; true hardware input-to-frame vẫn UNVERIFIED ở issue #13 |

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
3. Mặc định đo 5 lượt và 10s/lượt cho drag/zoom/pan; dùng median, min/max và p95 frame. Có thể đổi bằng `WRIVEN_BENCH_RUNS` và `WRIVEN_BENCH_INTERACTION_MS` cho smoke test nhanh, nhưng không dùng smoke làm acceptance evidence.
4. Tách kết quả desktop GPU, browser headed và headless software. Ghi browser, CPU/GPU, RAM, DPR, SHA, dirty state và command. Trên máy desktop/laptop thật chạy `WRIVEN_BENCH_HEADLESS=false WRIVEN_BENCH_DPR=<devicePixelRatio> npm run build && npx tsx scripts/auditBenchmark.ts`; script vẫn ghi cùng JSON schema để so sánh, nhưng true input-to-frame của thiết bị vẫn cần phần mềm đo presentation ngoài browser automation.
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
