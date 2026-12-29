# Wriven Studio progress

Cập nhật gần nhất: 2026-12-29

## Trạng thái hiện tại

- App production: https://wriven-studio--owm78puo.preview.devinapps.com
- Branch local: `main`
- Commit production đang chạy: `9922520 feat: add templates export scales shortcuts and smart snapping`
- Repo remote: chưa có; card tạo GitHub repo vẫn chờ chú Hong xác nhận.
- App là Devin App gắn với session quản lý; archive/end session thì app offline cho tới khi session mở lại.

## v0.1 — đã hoàn thành

- Human editor: Canvas artboard, zoom/pan/fit, insert/select/multi-select, move/resize/rotate, inline text editing, rectangle/ellipse/line, image upload PNG/JPEG/WebP, layers, properties, clipboard, undo/redo, autosave IndexedDB, open/save JSON, PNG/JPEG export 1x/2x/3x.
- UX polish: smart snapping + alignment guides, templates, keyboard shortcuts, arrow nudge, Ctrl+A/Escape, validation preview.
- Agent-first: custom semantic JSON schema, pure EditorCore, command transactions rollback/dry-run, query/inspect/validate, browser SDK `window.wrivenStudio`.
- CLI: `npm run design -- create/apply/inspect/validate/render`.
- MCP: `npm run mcp`, stdio server với document/transaction/query/render/export/undo/redo tools.
- Verification: `npm run lint`, `npm run build`, `npm test` pass 17/17; production UI recording passed; PNG/JPEG export verified thật, PNG 2x đúng 2160×2160.
- Benchmark headless tham khảo: mở app ~327ms, tạo/render 204 objects ~417ms, preview ~76ms; drag 200 objects trong Chromium headless software rendering ~37fps.

## v0.2 — đang làm

Mục tiêu theo roadmap: layers/grouping, snapping, crop, effects. Snapping đã có từ v0.1.

### Scope chốt cho v0.2

1. Persistent grouping
   - Schema thêm `groupId` optional cho element.
   - Agent commands: `element.group`, `element.ungroup`.
   - GUI: Ctrl+G group selection, Ctrl+Shift+G ungroup; click một member chọn cả group; copy/paste/duplicate giữ quan hệ group hợp lý.
   - Layers panel hiển thị group membership.
2. Image crop
   - Schema thêm crop box cho image: `cropX/cropY/cropWidth/cropHeight` theo tọa độ source image.
   - Renderer dùng crop khi hiển thị; export/headless SVG cùng áp dụng.
   - Properties panel có crop inputs cho image; Agent API update được như mọi field khác.
3. Effects cơ bản
   - Schema thêm shadow optional cho mọi element: color/blur/offsetX/offsetY.
   - Fabric renderer/export renderer áp dụng shadow.
   - Properties panel cho phép bật/chỉnh shadow.
4. Regression/e2e/unit coverage cho grouping, crop, shadow và agent commands.
5. Deploy production v0.2 và cập nhật README/progress.

### Không đưa vào v0.2

- Multi-page document.
- Nested group hierarchy phức tạp.
- Full image crop interaction bằng mask/handles như Canva.
- Blend modes, filters nâng cao.
- WASM/rendering engine mới.

## Cách tiếp tục khi context cạn

1. `cd /home/ubuntu/repos/wriven-studio`
2. Đọc file này, `git status`, `git log --oneline -10`.
3. Chạy `npm test` trước khi sửa lớn.
4. Làm theo thứ tự: schema/core → renderer/export → GUI panels/shortcuts → tests → README → commit → deploy.
5. Commit từng phần hoàn chỉnh. Không force-push, không destructive git.
6. Production server hiện chạy port `4176`; deploy bản mới phải dùng port khác, chờ 15s rồi mới tắt server cũ.
7. Nếu repo GitHub đã được tạo sau khi user duyệt card, push `main` ngay.

## Log v0.2

- 2026-12-29: tạo `progress.md`; bắt đầu phân tích schema/core/renderer cho grouping, crop và shadow.
- 2026-12-29: implement xong phần đầu v0.2: schema thêm `groupId`, image crop fields, `shadow`; core có `element.group`/`element.ungroup`; GUI có Ctrl+G/Ctrl+Shift+G, nút Group/Ungroup, group badge, crop inputs, shadow controls; renderer Fabric + SVG/export áp dụng crop và shadow. Targeted checks: build/lint/unit pass; e2e grouping pass; e2e crop/shadow properties pass sau khi sửa clamp crop tự co vùng crop theo X/Y.
- 2026-12-29: hoàn thiện v0.2: SDK version `0.2.0`, package version `0.2.0`, MCP `find_elements` hỗ trợ `groupId`, inspection trả `groupId`, ví dụ promo transaction có shadow + grouped CTA, README cập nhật. Full validation pass: lint, build, **20/20 tests** (unit + MCP + browser e2e). CLI smoke test render PNG 1080×1080 pass.
- 2026-12-29: deploy v0.2 production version 5 trên port `4177`, commit `f0c9f80`. Production UI recording pass cho group/ungroup, click một member chọn cả group, drag cả group, crop image qua Properties và shadow effects; console sạch. Caveat không phải app logic: double-click row trong GTK file picker đóng dialog nhưng không import; chọn file rồi bấm Open hoạt động. Chưa test persistence grouping sau reload trong recording, nhưng autosave/schema có e2e persistence chung và groupId nằm trong document JSON.
