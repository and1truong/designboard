# Wriven Studio · Kiến trúc

## Kiến trúc nền đã chọn

- Browser UI: React + HTML DOM.
- Interactive canvas: Canvas 2D qua Fabric hiện tại.
- Document/render core: TypeScript.
- Chưa cần WASM ở giai đoạn này.
- CLI headless render và MCP server là các agent surfaces chính ngoài browser SDK.
- Backend hiện tại: Node built-in HTTP + `node:sqlite`, single-node, phục vụ static production bundle và API.
- Collaboration hiện tại: polling/snapshot-based, không phải CRDT realtime.

## Hợp đồng cần duy trì và kiểm chứng

- GUI, SDK, CLI và MCP dùng chung schema có phiên bản, ID ổn định và metadata ngữ nghĩa. ID phần tử/page/group/asset chỉ cần duy nhất trong document chứa nó; ID mới dùng UUID đầy đủ/128 bit ngẫu nhiên an toàn, còn ID ngắn legacy vẫn hợp lệ khi đọc document cũ. Core chạy trong Node mà không khởi tạo DOM, renderer hay nhà cung cấp AI.
- Complexity budget dùng chung cho browser/SDK/CLI/MCP/cloud/shared save/workspace import: tối đa 1000 elements, 100 pages, 100 assets, 20 MiB asset payload, 20.000 ký tự cho một text element, 500 style ranges cho một text element và 28 MiB serialized JSON. Quá giới hạn trả lỗi structured `DOCUMENT_*` (413 ở cloud API). Document legacy đã mở sẵn có thể vượt budget để không mất dữ liệu, nhưng mutation tiếp theo phải đưa document về trong budget; escape hatch là một transaction xóa/gộp phần dư hoặc sửa JSON offline rồi mở lại.
- Khi kéo, renderer có thể hiển thị tạm. Khi thả, commit một transaction. Dry-run giữ nguyên tài liệu và history. Lỗi giữa batch phải trả mã lỗi, vị trí lệnh và giữ nguyên revision. Undo một lần khôi phục cả batch.
- Agent đọc cấu trúc, bounds và preview. Kiểm tra overflow, font, asset và vùng vẽ trước khi xuất. Giới hạn số vòng sửa, báo lỗi còn lại và giữ bản có thể phục hồi.
- Generation provider là boundary synchronous/core-compatible để command/undo giữ atomic. Evaluator offline kiểm tra editability, bounds, overflow, contrast và overlap; provider có thể `revise` từ feedback, còn fallback repair deterministic. External async model adapter phải orchestrate bên ngoài core trước khi apply, không gọi mạng trực tiếp trong core.
- Raster visual evaluation là orchestrator ngoài core (`VisualGenerationQualityService`) và chỉ dùng shared Fabric/headless pipeline ở CLI/CI. Nó render text layer isolated trên nền trong suốt để đo rotation-aware ink bounds/off-artboard overflow/overlap theo element ID, chấm raster contrast chỉ trên uniform local backing, rồi đưa findings vào cùng bounded revision feedback; không import service này từ `EditorCore`.
- So sánh GUI với headless bằng cùng fixture, font, asset và kích thước. Ghi khác biệt giữa các renderer theo [benchmark](BENCHMARKS.md).
- Format preset là catalog metadata có version/source/check-date, không phải source of truth kích thước document. Page/document vẫn lưu width/height thật; `presetId/presetVersion` chỉ là provenance để hiển thị safe-area và audit. Safe area là viewport-only Fabric object, không nằm trong semantic document, export, thumbnail hay headless render. Duplicate sang format remap IDs và scale/center content deterministic; catalog update không được mutate tài liệu cũ. Batch `preset.createVariants` phải là một mutation atomic/one-undo, giữ source page unchanged và tạo variants độc lập; raster export theo page phải resolve đúng page ID, còn ZIP browser giữ document page order và tên file unique bằng prefix order.
- Page frame là inheritance semantic: `document.width/height/background` là defaults, còn optional `page.width/height/background` override cho từng trang. Mọi interactive artboard, validation/layout, export/preview/thumbnail/headless render phải resolve qua `getPageFrame(document, pageId)` thay vì đọc document dimensions trực tiếp; `null` trong `page.update` xóa override để inherit lại.
- Rich text là metadata semantic độc lập renderer: `content` vẫn là plain text source of truth, còn `styleRanges` dùng offset UTF-16 non-overlapping canonical. Core normalize overlap, adjust ranges khi agent thay content, Fabric adapter map ranges sang visual wrapped lines và renderer commit không lấy Fabric styles làm source of truth.
- Shape paint là semantic trước renderer: rectangle/ellipse có `fill` solid fallback và optional fill `gradient`; line dùng cùng gradient làm stroke paint (`linear` theo angle degrees hoặc `radial` theo center/radius normalized 0–1, 2–16 stops sorted theo offset). Stroke width/opacity, element opacity và shadow color/opacity/blur/offset độc lập. Fabric adapter chuyển paint này sang percentage-unit canvas gradient và alpha-adjusted stroke/shadow; core không phụ thuộc Fabric.
- SVG interoperability là core-safe conversion boundary: `src/editor/models/svgDocument.ts` serialize/parse tập hỗ trợ công bố (`rect`, `circle`, `ellipse`, `line`, `path` M/L/C/Z vector cubic subset, single-style text, groups, solid colors, visibility, translate/scale/rotate, viewBox cơ bản) mà không dùng DOM/Fabric. Import scan security trước khi convert, reject script/event/foreignObject/doctype/entity/javascript/external references; unsupported elements/attributes chỉ warning/skip. Export giữ metadata `data-wriven-*` tối thiểu để round-trip các layer hỗ trợ thành semantic editable elements.
- Vector geometry là semantic trước renderer: node positions normalized `0..1` trong element frame và Bézier handle offsets normalized theo width/height tương ứng, nên resize scale geometry nhất quán. Canonical vector commands mutate `points`/`closed` atomic và undoable; SVG export/import round-trip exact metadata cho tập M/L/C/Z đã publish.
- Auto layout là persistent semantic container trong flat element list, không phải transient selection/group. Layout lưu `direction`, `padding`, `gap`, `justify`, `align` và ordered child entries `{id, mainAxis, crossAxis}`; child vẫn là editable element độc lập cùng page, nested layout bị reject. Solver chạy trong cùng mutation/transaction trước validate/history emission để resize/content edit và reflow có một undo atomic. `fill` chia phần main-axis còn lại với minimum 1px; `stretch/start/center/end` là cross-axis anchoring. Default frame fill/stroke transparent để việc bọc auto layout không làm đổi visual artifact; SVG export hiện skip container metadata và warning cho tới khi có round-trip design riêng.
- Image treatment là semantic trước renderer: source crop vẫn là `cropX/cropY/cropWidth/cropHeight`; pan là frame-space `panX/panY`; mask là rectangle radius hoặc ellipse; brightness/contrast nằm trong `adjustments` từ -1 đến 1. Fabric adapter chỉ dùng fixed-size group + relative clip path khi cần mask/pan clipping, còn ảnh không mask/pan vẫn render trực tiếp. Xóa mask/reset adjustments không làm mất crop đã lưu.
- Giữ khả năng đọc tài liệu cũ. Thay đổi schema cần fixture trước và sau migration. Chỉ cân nhắc thay renderer sau khi đo nút thắt.

## Non-goals trừ khi user chốt lại

- Không realtime CRDT/multiplayer cursor sync trong các phase hiện tại.
- Không timeline/keyframe editor nâng cao, motion path, MP4/GIF muxing chuyên sâu.
- Không plugin ecosystem, mobile editor, print-specialized PDF hay WASM renderer nếu chưa có scope riêng.
- Không external generative AI provider khi chưa có key.
- Không bypass security/compliance gates; không commit secrets; không destructive git.

