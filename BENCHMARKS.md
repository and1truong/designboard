# Hiệu năng và độ chính xác

## Kết quả audit A3 hiện hành

Nguồn đo: `audit/a3/benchmark-results.json`, worktree `9bbc2c0-dirty` được commit nguyên vẹn trong `7d3d215`. Fixture cố định: `tests/fixtures/benchmark-1080.design.json` — 1080×1080, 100 shapes, 80 text blocks tiếng Việt, 20 image elements. Lệnh: `npm run build && npx tsx scripts/auditBenchmark.ts`.

Môi trường đã đo: Linux VM `6.8.0-1060-aws`, Intel Xeon 8 cores, 31GB RAM, Chromium headless `161.0.8219.4`, SwiftShader/Vulkan software renderer, DPR 1, Node `v24.22.3`. **Chưa đo** desktop/laptop GPU thật, browser headed, DPR khác 1, memory toàn tab/process, và input-to-frame latency thật. Interaction audit dùng 2s/lượt thay vì 10s đề xuất.

| Phép đo | Mục tiêu tham khảo | Kết quả A3 | Đánh giá |
|---|---|---|---|
| Mở editor production | < 2 giây | median 173ms, range 165–195ms, 5 runs | PASS trong môi trường đo |
| Load fixture 200 objects | 200 object | median 146.3ms, range 142.4–256.9ms; first/cold 256.9ms | PASS trong môi trường đo |
| Renderer sync fixture | không có mục tiêu cũ | median 5.8ms warm, first 98.7ms; cache reuse 200 objects | Baseline mới |
| Kéo 200 objects | gần 60 FPS | median 29.9 FPS, range 29.7–59.1; p95 frame median 50.1ms | FAIL/UNSTABLE trong môi trường đo; issue #15 |
| Zoom 200 objects | gần 60 FPS | median 31.8 FPS, range 29.0–35.7; p95 frame median 66.7ms | FAIL trong môi trường đo; issue #15 |
| Pan 200 objects | gần 60 FPS | median 32.3 FPS, range 31.0–41.9; p95 frame median 50.0ms | FAIL trong môi trường đo; issue #15 |
| Undo 50 bước | 50 bước | 2823.6ms frame-aware, trung bình 56.5ms/undo frame | Baseline; chưa đạt tương tác mượt, issue #15 |
| Xuất PNG 1080×1080 | < 2 giây | median 184.2ms, range 151–192.5ms, 5 runs | PASS |
| Xuất PNG 2160×2160 | < 2 giây suy ra từ 2x | 296.1ms | PASS |
| Autosave | sau 1 giây kể từ thao tác cuối | median 1017ms, range 1016–1028ms, 3 runs | PASS đúng debounce+save trong môi trường đo |
| JS heap tăng sau fixture | < 300MB | delta đo được 0MB | UNVERIFIED vì `performance.memory` chịu GC và không đo process memory |
| Input-to-frame latency | < 50ms | chưa đo được đúng nghĩa | UNVERIFIED; issue #13 |

## So sánh hình ảnh browser vs headless

Artifacts:

- Browser/Fabric: `audit/a3/browser-fabric.png`
- Headless SVG/HTML: `audit/a3/headless-svg.png`
- Diff: `audit/a3/browser-vs-headless-diff.png`

Kết quả cùng fixture, cùng kích thước 1080×1080, DPR 1:

| Metric | Giá trị |
|---|---:|
| Pixels khác với delta > 8 | 165408 / 1166400 |
| Tỷ lệ pixel khác | 14.18% |
| Mean channel delta | 15.32 |
| Max channel delta | 239 |

Đánh giá: **FAIL render parity**, đặc biệt ở text wrapping/clipping/font. Issue: [#11](https://github.com/and1truong/designboard/issues/11). Nguyên nhân cần kiểm chứng gồm `Textbox` browser không nhận/clamp `height` như SVG foreignObject, font Inter chưa được embed/wait trong headless HTML, và semantic overflow chưa được định nghĩa pixel-test.

## Quy trình đo lặp lại

1. Commit/build trước khi đo. Chạy `npm run build && npx tsx scripts/auditBenchmark.ts` từ repo root. Script ghi fixture, PNG browser/headless/diff và `audit/a3/benchmark-results.json`.
2. Giữ fixture 1080×1080 cố định. Không đổi font/asset/text nếu muốn so sánh lịch sử. Nếu đổi fixture, ghi commit và lý do.
3. Đo 5 lượt cho open/load/export và tương tác; dùng median, min/max và p95 frame. Hiện interaction chỉ 2s/lượt; cần nâng lên 10s khi đo chính thức trên máy thật.
4. Tách kết quả desktop GPU, browser headed và headless software. Ghi browser, CPU/GPU, RAM, DPR, SHA, dirty state và command.
5. Trước khi so PNG, bảo đảm font và ảnh tải xong, không có selection/guides. Hiện chưa đạt điều kiện này hoàn toàn cho headless font, xem issue #11.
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
