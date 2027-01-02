# Wriven Studio notes
- 2027-01-02: Realtime reconciliation — server state hash phải update monotonic theo revision (stale broadcast của concurrent op có thể ghi đè ack hash mới hơn); local undo không forward nên divergence check phải re-arm từ core subscriber chứ không trông chờ ack.
- 2027-01-02 #61: version strings hardcoded ở src/editor/sdk.ts + src/mcp/designServer.ts — bump version phải sửa cả 3 chỗ (package.json + 2 file này), không thì deploy báo version cũ (đã xảy ra 2 lần: v55, v91).
- 2027-01-02 #2: Fabric 7 breaking changes gặp ở đây — originX/Y default center/center (patch lại trong fabricObjects.ts, module gốc chung cho app + headless harness; patch ở FabricRenderer.ts không đủ vì harness không import nó) và selection:updated payload chỉ còn objects mới thêm (đọc getActiveObjects() thay vì event payload).
- 2027-01-02 #43: headed vs headless chromium khác byte ở font antialiasing weight (92% diff pixels nằm trong text region) — không flag nào đổi được trên chromium hiện đại; same-mode exact là chuẩn regression, cross-mode là environment property.
- 2027-01-02 #62: GUI gọi `core.execute` trực tiếp ở nhiều path (insertion/canvas/property) — logic gắn ở store-level execute sẽ bị bypass. Hook đúng chỗ là trong EditorCore (localOpListener), và executeRemote phải suppress cả undo pollution lẫn re-forward.

Curated review notes for decisions, caveats, tech debt và operational gotchas. Không thay thế `GOAL.md`/`PROGRESS.md`: file này giữ những điểm đáng nhớ khi review hoặc tiếp tục phát triển.

## Hiện trạng cần nhớ
- 2027-01-01: Rich-text canonical normalization (#19) dùng interval sweep theo từng style key, không còn expand từng input range xuống từng UTF-16 character. Empty `{}` style ranges không có visual semantics và canonicalize away khi document validate; đừng tái introduce chúng như canonical output. Benchmark bắt buộc chạy bằng `npm run bench:richtext` khi sửa `textStyles.ts`.
- 2027-01-01: C4c ZIP writer hiện là uncompressed store-only ZIP tự implement để tránh dependency/bundle cost; hợp lệ với `zipfile`/browser download nhưng không nén ảnh (PNG/JPEG vốn đã nén). Batch variant scaling vẫn uniform-fit/center, chưa auto-layout theo constraints; safe-area validation cố ý bỏ qua role `background`/`decoration` nhưng vẫn flag text/image/content thường để tránh noise từ full-bleed artwork.
- 2027-01-01: Release version bump phải commit trước rồi build/copy `.deploy` sau. App v55 từng serve alpha.30 dù feature alpha.31 vì dist được copy trước rebuild; production evidence bắt đúng mismatch và corrected build phải deploy thành App v56.
- 2027-01-01: Fabric cache per-character text measurements theo font family/style/weight. Nếu text được đo trước khi webfont subset đúng load xong, cache bị poison và centered text/export lệch vị trí dù glyph vẽ giống hệt; phải clear `fabricCache.clearFontCache` sau khi font load và warm export bằng text thật của page. Font render parity cũng đòi font weights khớp giữa app và headless harness. Template promo dùng Inter 900 nhưng trước đây app/harness chỉ load tới 800, synthetic 900 rasterize khác nhau giữa browser instances và làm strict PNG comparison lệch 13k pixels dù hình nhìn giống. C4b regression hiện compare PNG bytes exact; nếu thêm font weight mới vào template/schema phải thêm cả `@fontsource` import và `INTER_FONT_WEIGHTS`.
- 2027-01-01: C4b safe-area overlay phải nằm trên cùng canvas object stack, sau mọi document elements; nếu đặt ngay sau artboard thì template background full-page che mất overlay. Overlay vẫn là viewport-only (`data.viewportOnly`) nên export/headless không chứa nó. Format preset scaling cần scale cả shadow blur/offsets và rich-text `styleRanges[].fontSize`; crop source-pixel fields không scale.
- 2027-01-01: C4a page-frame inheritance: `document.width/height/background` chỉ là defaults; optional `page.width/height/background` là overrides. Mọi renderer/exporter/validation/layout/page UI phải resolve qua `getPageFrame(document, pageId)`; `null` trong `page.update` xóa override để inherit lại. Không đọc document dimensions trực tiếp cho active artboard.
- 2027-01-01: C4a page strip làm viewport nhỏ hơn nên fit zoom thường fractional. Browser coordinate regression không được dùng label zoom đã round theo phần trăm; `.zoom-value` expose `data-zoom` exact và drag assertions cho phép sai số tối đa khoảng 2 scene px do fractional CSS/browser input rounding. Page thumbnails render thật qua shared Fabric export service, cache theo page+elements+asset fingerprint và chờ `document.fonts.ready`; nếu đổi font/render pipeline cần review cache key.

- 2026-12-31: Production hiện là single-node `node:sqlite` + in-memory rate limiting. Đây là MVP infrastructure, chưa phải HA/managed cloud; ticket scaling ở issue #7.
- 2026-12-31: Collaboration là polling/snapshot-based với conflict detection, không phải realtime CRDT; ticket evaluation ở issue #10.
- 2026-12-31: Workspace delete vẫn là destructive hard-delete sau exact-name confirmation; chưa có archive/undelete/grace period. Ticket ở issue #3.
- 2026-12-31: Workspace backup restore là security-preserving disaster recovery, không exact clone: members/invites/share links/audit cũ không restore; importer là sole owner và phải invite lại. Ticket thiết kế exact restore ở issue #4.
- 2026-12-31: Audit logs là local SQLite và retention cap 500/workspace, không tamper-proof/compliance-grade. Ticket external shipping ở issue #5.
- 2026-12-31: Workspace permissions hiện là workspace-wide owner/editor/viewer + anonymous share links, chưa granular per-document ACL. Ticket ở issue #6.
- 2026-12-31: Billing đã enforce entitlements và Stripe-ready lifecycle nhưng chưa dùng Stripe thật vì user defer credentials/payment decision. Ticket ở issue #9.
- 2026-12-31: Invite links copy thủ công; chưa email delivery/verification/password reset. Ticket ở issue #8.
- 2026-12-31: Fabric 7 migration vẫn risky vì đã regression drag/text/crop trong lần thử trước; issue #2.
- 2026-12-31: A1 xác nhận core dependency sạch và 50 command case labels có test coverage. Từ B1, `src/editor/core/commandRegistry.ts` là source of truth cho command metadata/schema/surface evidence; khi thêm/sửa command phải update registry trước rồi generate matrix.
- 2026-12-31: `document.save` là exception semantic: command chỉ serialize/read document, còn persistence là adapter-specific IndexedDB/CLI/cloud. Không nên diễn giải command này là persistence transaction.
- 2026-12-31: Render raster browser/CLI/MCP hiện dùng chung Fabric `ExportService` trong Chromium; `SvgRenderer` foreignObject đã bị xóa để tránh divergent semantics. Semantic text overflow là visible overflow: `height` ảnh hưởng bounds/selection/layout/validation nhưng không clip glyph. Fixture A3 khớp 0/1166400 pixels sau khi bootstrap chờ Inter và clear Fabric font cache; issue #11 đã xong.
- 2026-12-31: Benchmark interaction sau dirty-region/CSS viewport preview đạt median drag 60.1/zoom 60.1/pan 60.0 FPS trong Chromium headless SwiftShader 10s×5 runs; đây là strong reproducible evidence nhưng vẫn chưa kết luận production laptop/GPU thật. Issue #15 đạt trong môi trường audit; issue #13 còn real GPU và true hardware input latency.
- 2026-12-31: Sau B5 và issue #16, CAPABILITIES có 24/24 nhóm GUI outcome có direct browser/API regression. Regression metadata cũng phát hiện bug thật: Semantic metadata panel tự collapse khi edit Name; fixed bằng controlled details state và role select có aria-label.
- 2026-12-31: Generation provider interface ở B3 là synchronous/core-compatible vì `EditorCore.execute` và undo history hiện synchronous; default `offline-rules-v1` chạy local. External async LLM provider chưa được tích hợp và sẽ cần orchestration/credentials riêng thay vì gọi mạng trực tiếp từ core.
- 2026-12-31: B3 quality gate hiện structural/deterministic chứ không phải pixel visual review; raster visual evaluator được tách thành [issue #17](https://github.com/and1truong/designboard/issues/17) để không coupling core với Fabric/DOM.
- 2026-12-31: Issue #17/#18 implementation render từng visible text layer isolated trên nền trong suốt bằng shared Fabric headless pipeline, đo alpha ink theo rotation-aware local coordinates trên expanded analysis canvas để bắt horizontal/vertical/rotated/off-artboard glyph overflow và overlap thật. Raster contrast chỉ chấm khi ring backing uniform; non-uniform backing được skip với reason thay vì đoán. CLI `generate --visual` là surface hiện tại; GUI/MCP vẫn dùng synchronous structural gate.
- 2027-01-01: `style.copy` rich-text semantics are deterministic proportional scaling of canonical UTF-16 `styleRanges` when source/target content lengths differ; empty source/target content receives no ranges. Đây không phải exact character mapping ngữ nghĩa, nhưng tránh silently drop formatting và vẫn reproducible cho agent.
- 2027-01-01: Rich-text GUI selection formatting có hai paths: preset buttons giữ focus vào Fabric hidden textarea nên update live editing session, còn custom panel inputs cố ý finish editing rồi apply canonical `text.format` vào last valid UTF-16 selection. Fabric `text:selection:changed` fire trước khi selection properties settle trong một số path nên renderer defer snapshot một tick; snapshot mang content guard để không format stale offsets sau khi text thay đổi.
- 2027-01-01: Rich text semantic model là plain `content` + canonical UTF-16 `styleRanges`; Fabric styles là adapter representation theo visual wrapped lines, không phải source of truth. Renderer giữ live semantic editing state khi inline edit vì Fabric extraction có thể mất/misalign style khi wrapping. `patchAlreadyApplied` tránh duplicate object-modified commits làm bẩn undo history.
- 2027-01-01: C1 regression dùng keyboard path Ctrl+A → ArrowRight để collapse end rồi ArrowLeft/Shift+ArrowLeft vì Fabric intercept Home/End và map chúng thành movement một ký tự.
- 2027-01-01: C2 shape paint dùng canonical semantic gradient trước renderer: hex color stops + numeric opacity, linear angle degrees hoặc radial normalized center/radius. Fabric nhận percentage-unit object paint nên gradient xoay cùng object; stop opacity và strokeOpacity/shadow opacity nhân alpha, không ghi đè element opacity.
- 2027-01-01: C2 làm `fabric.Gradient` xuất hiện trong runtime canvas, nhưng ứng dụng vẫn không dùng `toSVG/fromSVG/loadSVG`; schema chỉ cho hex colors nên chuỗi injection trong colorStops không vào được document hợp lệ. Fabric 7 migration issue #2 vẫn phải đánh giá lại advisory vì npm audit không hiểu reduced exposure này.
- 2027-01-01: C3 image pan là frame-space semantic (`panX/panY`), không phải source crop offset. Renderer chỉ bọc image trong fixed-size Fabric Group khi có mask hoặc pan nonzero; group dùng relative clip path centered trong frame và child image evented/selectable false để object vẫn behave như một image layer. Rectangle mask radius được clamp theo nửa width/height frame.
- 2027-01-01: Fabric object angle có pivot semantics tương đương top-left semantic frame trong cách renderer commit x/y, dù internally matrix đi qua center point. Vì vậy SVG export hiện dùng `rotate(angle x y)` và importer decomposition xem transformed top-left là pivot; đổi renderer rotation origin trong tương lai phải cập nhật SVG roundtrip/transform tests.
- 2027-01-01: C4 SVG subset cố ý là interop subset, không phải full SVG engine: rect/circle/ellipse/line, single-style text, groups, solid paint, visibility, translate/scale/rotate và viewBox cơ bản. Parser là pure `fast-xml-parser` trong core model boundary, không phải Fabric SVG APIs; `data-wriven-*` metadata chỉ để round-trip chính xác hơn, còn generic SVG vẫn import theo SVG attrs/transform. Non-uniform/shear/negative transforms là approximation có warning; polygon/polyline/path/image/gradient/rich-text/shadow/animation/flip nằm ngoài subset và phải warning hoặc skip.
- 2027-01-01: Registry JSON schema phải generate theo input side (`z.toJSONSchema(..., { io: 'input' })`); nếu output side, các zod defaults như mask radius/adjustment contrast bị liệt kê required và agent schema trở nên misleading.

- 2027-01-01: C8 visual critique có hai ranh giới khác nhau: core `design.critique` là read-only structural command thuần TypeScript, còn visual repair là service ngoài core với provider/environment và cloned `EditorCore`. Provider commands phải qua whitelist `element.update`/`transform.move`/`transform.resize`, dry-run trước transaction thật và rollback trả original document nếu tối đa 3 rounds không pass. Browser raster evaluator từ alpha.27 evaluate mọi page với per-page dimensions và contrast trên uniform backing (#54); external multimodal provider chưa tích hợp (#55).
- 2027-01-01: Critique findings có thể chọn element để inspect, vì vậy `CritiqueSection` phải là direct child ở cùng vị trí của `properties-panel` trong cả document-only và selection branches. Nếu nó đổi parent/position, React unmount/remount làm mất finding list/status; #56 đã fix bằng stable placement và regression browser assert findings vẫn visible sau selection.

## Tickets đang mở

Các ticket đã đóng gần nhất: #20 rich-text range GUI parity, #21 style.copy rich-text scaling, #41 cloud row metadata tooltip, #39 warning-aware validation summary, #54 browser multi-page/raster contrast critique, #56 critique finding persistence, #11 render parity, #12 GUI convenience parity, #14 command registry, #15 interaction/undo performance, #16 GUI regression gaps, #17 raster visual evaluation, #18 raster geometry/contrast, #24 cloud autosync revisions/errors, #25 trusted proxy rate-limit identity, #27 collision-resistant IDs, #28 document complexity limits, #29 initial bundle splitting. Danh sách dưới đây chỉ giữ ticket mở.


- #55 — External multimodal visual critique provider decision/integration: https://github.com/and1truong/designboard/issues/55
- #53 — Nested component instances and lifecycle management: https://github.com/and1truong/designboard/issues/53
- #52 — Positional master propagation semantics for components: https://github.com/and1truong/designboard/issues/52
- #51 — Component override reset/reconcile UX: https://github.com/and1truong/designboard/issues/51
- #50 — Round-trip component/design-token metadata through SVG: https://github.com/and1truong/designboard/issues/50
- #49 — Define grouped elements inside auto-layout frames: https://github.com/and1truong/designboard/issues/49
- #48 — Recursive duplication semantics for auto-layout frames: https://github.com/and1truong/designboard/issues/48
- #47 — Round-trip auto-layout metadata through SVG: https://github.com/and1truong/designboard/issues/47
- #46 — Direct canvas interaction for auto-layout frames and child reordering: https://github.com/and1truong/designboard/issues/46
- #45 — Support nested auto-layout containers: https://github.com/and1truong/designboard/issues/45
- #44 — Direct canvas vector node and Bézier handle editing UX: https://github.com/and1truong/designboard/issues/44
- #32 — Expand SVG import/export fidelity beyond initial subset: https://github.com/and1truong/designboard/issues/32
- #31 — Invalid or empty mutation commands can report success/create undo history: https://github.com/and1truong/designboard/issues/31
- #23 — Direct drag/edit image position inside mask frame UX: https://github.com/and1truong/designboard/issues/23
- #22 — Visual gradient editor UX beyond numeric controls: https://github.com/and1truong/designboard/issues/22
- #19 — Rich text scaling/input bounds and normalization optimization: https://github.com/and1truong/designboard/issues/19
- #2 — Migrate renderer to Fabric.js 7 without interaction regressions: https://github.com/and1truong/designboard/issues/2
- #3 — Workspace archive/undelete grace period: https://github.com/and1truong/designboard/issues/3
- #4 — Safe exact restoration of members/invites/shares: https://github.com/and1truong/designboard/issues/4
- #5 — External/tamper-evident audit shipping: https://github.com/and1truong/designboard/issues/5
- #6 — Granular per-document workspace permissions: https://github.com/and1truong/designboard/issues/6
- #7 — Backend scaling beyond single-node SQLite/in-memory rate limits: https://github.com/and1truong/designboard/issues/7
- #8 — Real email delivery/account flows: https://github.com/and1truong/designboard/issues/8
- #9 — Real Stripe production billing: https://github.com/and1truong/designboard/issues/9
- #10 — Realtime collaboration beyond polling snapshots: https://github.com/and1truong/designboard/issues/10
- #13 — Real GPU/input-latency/memory benchmark coverage: https://github.com/and1truong/designboard/issues/13

## Component/design-token implementation notes từ C7

- Component instances vẫn là flat editable elements; master definition nodes nằm trong top-level `components` và không render trực tiếp. Đừng chuyển sang nested scene graph nếu chưa redesign copy/paste/render/history semantics.
- Derived patch order là tokens → component propagation → auto-layout solver trong cùng mutation/transaction. Đổi thứ tự này có thể làm token overwrite override hoặc layout measure stale geometry.
- `x/y` không propagate vì là placement của instance; positional master layout semantics là #52. `width/height/rotation` và visual/text fields non-positional propagate trừ khi override.
- Direct concrete edit unlink token reference tương ứng; direct instance edit thêm propagated field names vào `componentOverrides`. Hiện chưa có reset override UX (#51).
- SVG export materialize concrete layers và warning mất component/token references; metadata roundtrip là #50.
- Component master nodes được tính vào shared materialized element/text complexity budget và validate image/page metadata; nếu thêm hidden reusable structures khác, phải đếm chúng vào resource budget thay vì chỉ đếm visible `document.elements`.

## Auto-layout implementation notes từ C6

- Auto layout là element `layout` persistent trong flat list, không lồng nhau; `children` là ordered references theo ID và child vẫn editable độc lập. Một child chỉ thuộc một layout và phải cùng page; schema validate duplicate/self/missing/nested/cross-page/duplicate-owner. Frame resize/direction không tự grow container khi fixed children vượt inner bounds; overflow là trạng thái cần validation, không phải implicit resize. Long text giữ semantic height fixed cho tới khi user/agent đổi height, nên overlap được báo `TEXT_OVERFLOW` thay vì auto-measure/reflow theo glyph raster.
- Solver chạy trong `EditorCore.execute/transaction/replaceDocument` trước validation/history emission. Đừng tách solver thành mutation thứ hai nếu không undo sẽ bẻ reflow khỏi edit gốc.
- `fill` chia phần main-axis còn lại với minimum 1px; oversized fixed child vẫn giữ kích thước và được `AUTO_LAYOUT_OVERFLOW` cảnh báo. `crossAxis` absent thì inherit `layout.align`.
- Default fill/stroke opacity của auto-layout frame là 0 để bọc selection không làm đổi visual artifact. Nếu muốn frame visible phải chỉnh explicit fill/stroke opacity.
- Copy/paste, page duplication/format duplication và bulk generation phải remap layout child IDs. `element.duplicate` một layout hiện vẫn tạo frame rỗng; recursive semantics ở #48. Grouped members hiện được xem là flat children độc lập và có thể conflict với solver khi drag group; atomic group semantics/validation ở #49.
- SVG export hiện skip persistent layout container và warning, children vẫn export editable; metadata roundtrip ở #47.
- `PropertiesPanel`/`Sidebar` hiện lazy-load cùng Advanced/vector/dialog panels để giữ initial gzip dưới 300k sau C6. Nếu inline lại phải chạy `npm run check:bundle`.

## Vector/Bézier implementation notes từ C5

- Vector node positions là normalized `0..1` trong semantic element frame; handle offsets cũng normalized theo width/height. Đừng serialize pixel coordinates vào document nếu không resize sẽ phá geometry semantics.
- Fabric `Path` tự normalize quanh Bézier bounding box (`pathOffset`). Muốn frame semantic giữ đúng ngay cả khi handle/curve vượt khỏi node bbox, render path trong fixed-size Group và đặt path center bằng `pathOffset - frame/2`; không dùng trực tiếp `left=x/top=y` của Path.
- `strokeUniform: true` là bắt buộc khi vector/path bị scale theo frame; nếu không stroke width bị nhân theo scaleX và che fill hoàn toàn.
- SVG subset hiện chỉ hỗ trợ vector path M/L/C/Z cubic; nhiều subpath, H/V/Q/S/T/A và transform phức tạp phải warning/skip, không silently đổi hình học.
- PropertiesPanel và các dialog/panel phụ đang lazy-load để giữ initial gzip dưới 300k sau khi thêm vector/auto-layout core. Không inline lại các panel này nếu chưa kiểm tra `scripts/checkBundleBudget.ts`.

## Renderer/performance notes từ B2 interaction hardening

- Dirty-region rendering phải bao gồm cả stale/previous rect và new rect khi object move/update/delete; padding phải cover selection controls, stroke/shadow và rounding. Regression pixel test overlap delete/undo/drag là guard chính.
- Nếu dirty clipping bao nhiều vùng disjoint, không được union thành một bounding box lớn; canvas clip path có thể chứa nhiều rects disjoint.
- Snap guides là viewport overlay, không phải document/scene objects. Sau B2 chúng là DOM div trong canvas wrapper để tránh full-scene render và không ảnh hưởng export/reconciliation.
- Zoom/pan CSS transform preview phải commit vào Fabric viewport trước hit testing (`mouse:down:before`) và khi wheel idle/mouseup; nếu không input sẽ lệch dù hình ảnh đúng.
- Benchmark drag phải reset target trước mỗi run. Nếu không, run sau có thể click vào empty canvas và báo FPS cao giả vì không thật sự drag object.
- `renderOnAddRemove=false` chỉ an toàn vì renderer explicit full/dirty render sau reconcile; không bật/tắt flag này riêng lẻ.

## Test automation gotchas

- React controlled color inputs cần native `HTMLInputElement.prototype.value` setter trước khi dispatch `input`; gán trực tiếp `input.value` có thể không làm React nhận change trong browser regression.
- Layer action buttons trong `LayersPanel` chỉ render visible khi hover/selected; browser click regression phải hover row trước khi click Hide/Lock/forward/backward.

## Review/security decisions đáng nhớ

- Workspace backup export redacts invite/share tokens và cả token values trong audit `targetId`; backup là data portability artifact, không phải credential export.
- Restore backup remap design/comment ids để tránh collision và cho phép restore nhiều lần.
- Restore backup validate toàn bộ documents/comments trước khi transaction; max 200 designs và 1000 comments/design trong một backup.
- Restore backup enforce cả workspace ownership entitlement và cloud design entitlement của importer.
- Workspace export dùng POST vì nó ghi audit event, không phải pure read.
- Presence là ephemeral và cố ý không nằm trong backup export.
- User accounts không bao giờ bị xóa khi delete workspace.
- Share links không revive sau restore; muốn share phải tạo link mới.

## Testing/deployment gotchas đã gặp

- Luôn rebuild `dist` sau khi bump version/source trước khi deploy; v25 từng deploy bundle cũ alpha.3 dù source đã alpha.4.
- Khi thêm input/accessibility label trong Cloud panel, tránh label trùng substring với control cũ; `Restored workspace name` từng làm Playwright fill nhầm rename control. Dùng label rõ như `Restore name override`.
- Sau delete workspace, local document hiện tại có thể vẫn giữ id cũ cho tới khi load document khác; UI state phụ thuộc cloud membership phải react theo cloud design list, không chỉ document id.
- File picker GTK trên Linux đôi khi double-click đóng dialog nhưng không import; chọn file rồi bấm Open là hành vi ổn định, không phải app regression.
- Production testing nên dùng localhost-backed production server để tránh preview auth, nhưng phải ghi rõ đó là production process/static bundle.
- Khi tính canvas coordinates trong test harness, không trộn backing-store pixels (`canvas.width`) với CSS/client coordinates (`getBoundingClientRect`) hoặc tự suy fit-transform khi zoom/pan đã thay đổi; một automated drag v32 từng miss thành marquee selection vì lỗi harness này, không phải product bug.
- Disposable production users/workspaces/designs phải cleanup thủ công trong SQLite vì foreign-key cascade không được giả định.
- Deploy production phải dùng port mới, deploy xong chờ khoảng 15s trước khi tắt server cũ.

## Registry/hardening notes

- `src/editor/core/commandRegistry.ts` là canonical command source of truth. Khi thêm command phải cập nhật registry trước, rồi chạy `npm run generate:capabilities`; generated file không sửa tay.
- `payloadSchema` có thể strict hơn hành vi coerce cũ của core. Đây là intentional để agent nhận `INVALID_COMMAND_PAYLOAD` trước mutation, nhưng cần kiểm tra compatibility khi nới schema.
- Surface `evidencePattern` là regex CI guard, không phải proof UX đầy đủ. Nó chứng minh mapping còn tồn tại trong source; behavior vẫn cần browser regression.
- Negative proof B1: xóa literal `layout.align` khỏi PropertiesPanel làm `tests/unit/commandRegistry.test.ts` exit 1 với đúng lỗi mapping missing; restore file thì test pass.
- `layer.reorder` cố ý là composition helper: forward/backward có thể đạt mọi ordering, không expose numeric-index control riêng.

## Bugs/gotchas đáng nhớ từ audit A1–A3

- Dry-run transaction cần chạy cả batch tuần tự trong sandbox bằng transaction semantics, không map từng `execute` độc lập; nếu không failure không dừng đúng vị trí batch.
- Batch errors cần `errorCode`, `commandIndex`, `failedCommandIndex`; string error một mình không đủ cho agent recovery.
- CLI dry-run transaction phải truyền đúng cờ `dryRun`; chỉ dùng core tạm là chưa đủ vì output revision/semantics khác.
- Playwright + tsx có thể serialize browser-evaluate functions với helper `__name` không tồn tại trong page. Benchmark script tránh bằng string-evaluate cho complex nested async functions.
- Fabric `Textbox` tự tính height theo glyph/wrapping thay vì semantic `height`; quyết định hiện tại là visible overflow, không clip. Nếu đổi sang clipping/line-clipping sau này phải cập nhật document semantics, regression parity và benchmark cùng lúc.
- Median helper từng sai index khiến interaction FPS bị báo cao giả; benchmark evidence cần kiểm tra hàm thống kê trước khi publish.

## Bugs đáng nhớ đã fix trong phase lifecycle/restore

- v25/v26: persisted deleted workspace id gây stale workspace-details 404 sau reload; fixed bằng validate selection sau workspace refresh.
- v25/v26: personal cloud design Delete bị disabled do predicate workspace-only; fixed bằng chỉ khóa Delete cho workspace non-owner.
- v27: sau restore workspace, stale invite/share link UI từ workspace đã delete vẫn hiển thị dù backend rows không restore; fixed bằng derive link visibility từ current pending invites/share rows và scope feedback theo document.
- v28: ngay sau delete workspace nhưng trước khi load document mới, share UI cũ vẫn còn vì refresh chỉ phụ thuộc document id; fixed bằng refresh share links theo cloud design membership/workspace role changes.
- Vector direct-edit overlay là DOM/SVG trong `.canvas-host`, cố ý ngoài Fabric canvas objects để không thể pollute document/export rendering; production test assert 0 orange overlay pixels trong PNG export.
- Space+drag pan trong Fabric clear selection vì click empty canvas; `FabricRenderer` backup active objects ở `mouse:down:before` và restore ở pan end, re-emit selection về store.
- Vector node drag preview dùng transient shallow-copied Zustand document sync; canonical command chỉ commit một lần ở pointerup nên một drag = một undo entry.
- Fabric rotate object quanh top-left origin point (không phải center): mọi overlay/hit-test math phải dùng pivot = element x/y. Delta drag thì pivot-independent vì chỉ cần inverse rotation.
- DOM overlay chặn double-click xuống Fabric canvas — control nào cần dblclick phải tự handle trên overlay surface.
- Properties panel dài — Playwright tests phải `scrollIntoViewIfNeeded()` trước khi drag/click controls trong panel, nếu không mouse events rơi ngoài viewport và fail âm thầm.
