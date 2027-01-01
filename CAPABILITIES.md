# Ma trận chức năng thiết kế

Audit A1 tại commit `7d3d215`; B1 registry/parity update bắt đầu sau commit `736322c`. Trạng thái:

- **V** = có test tự động hoặc bằng chứng browser gắn với commit.
- **G** = code path GUI/API tồn tại nhưng chưa có regression riêng cho đúng thao tác đó.
- **X** = đã xác nhận thiếu trong kênh đó.
- **N/A** = alias, composition helper hoặc read-model API không có human operation tương đương; lý do ghi trong evidence.

## Bằng chứng chung

| Mã | Bằng chứng |
|---|---|
| C1 | `tests/unit/commandCoverage.test.ts` chạy đủ 79/79 command case labels trong `EditorCore`; test cũng fail CI nếu switch thêm command chưa audit. |
| D1 | `tests/unit/coreDependencies.test.ts` quét core/model/data/generation/template không import React/Fabric/renderer/cloud và không dùng browser globals. |
| CLI1 | `tests/unit/cliSurface.test.ts` chứng minh CLI `apply` generic, rare commands (`style.copy`, `transform.flip`, `layout.distribute`), dry-run, rollback, sequential history/read-only, visual critique repair with preview artifact. |
| MCP1 | `tests/unit/mcpServer.test.ts` chứng minh MCP `apply_transaction`, dry-run không ghi file, structured failure, undo/redo/render/export, visual critique repair with preview artifact. |
| SDK1 | `tests/e2e/editor.e2e.test.ts` dùng `window.wrivenStudio.execute/transaction` trong browser cho nhiều mutation representative; SDK pass-through trực tiếp cùng core. |
| GUI1 | `tests/e2e/editor.e2e.test.ts` regression browser cho canvas/properties/pages/assets/generation/bulk/group/crop/mask/pan/adjustments/shadow/share/animation/gradient/stroke-opacity/vector-node editing/auto-layout constraints/design tokens/component instances/visual critique repair. |
| ERR1 | `tests/unit/editorCore.test.ts` chứng minh dry-run không đổi document/revision/history, batch lỗi rollback, `errorCode`, `commandIndex`, `failedCommandIndex`. |
| REG1 | `src/editor/core/commandRegistry.ts` là canonical machine-readable registry cho 79 commands; `CAPABILITY_MATRIX.md` được generate từ registry; `tests/unit/commandRegistry.test.ts` kiểm đồng bộ core/registry, schema/examples, evidence files và regex mapping. |

Kết luận dependency A1: **PASS có bằng chứng**. Core command/model/data/generation/template chỉ phụ thuộc TypeScript/Zod và các module cùng core; không phụ thuộc React, DOM, Canvas, Fabric, MCP, browser APIs hay cloud services. Điều này được guard bằng D1.


## B1 canonical registry update

Sau audit A1, canonical source of truth không còn là test constant. `src/editor/core/commandRegistry.ts` hiện chứa cho mỗi command: mô tả, mutation/read-only classification, zod payload schema, JSON schema generated, example payload, test evidence, và GUI/SDK/CLI/MCP surface mapping. `npm run generate:capabilities` render [CAPABILITY_MATRIX.md](CAPABILITY_MATRIX.md); `tests/unit/commandRegistry.test.ts` fail khi:

- core switch và registry lệch nhau;
- thiếu schema/example/evidence;
- generated matrix stale;
- evidence file không tồn tại hoặc regex mapping không còn match, nghĩa là xóa GUI/API mapping sẽ phá build;
- payload sai type được thực thi thay vì trả `INVALID_COMMAND_PAYLOAD` trước mutation.

Registry được expose qua SDK `window.wrivenStudio.commandRegistry()`, CLI `npm run design -- commands`, và MCP tool `list_commands`. Bảng dưới vẫn là human-readable audit matrix; generated file là machine-facing matrix.

## Ma trận command core

GUI ở bảng này có nghĩa “có control GUI trực tiếp cho đúng command/semantic operation”, không phải outcome tương đương có thể đạt bằng thao tác khác. SDK/CLI/MCP được đánh **V** khi command core đã qua C1 và kênh generic được chứng minh pass-through bằng CLI1/MCP1/SDK1; điều này tuân theo quy ước “lệnh chung apply được tính nếu kiểm thử chứng minh cùng kết quả”.

| Command | Nhóm | GUI | SDK | CLI | MCP | Evidence / ngoại lệ |
|---|---|---|---|---|---|---|
| `data.apply` | data | V | V | V | V | GUI Preview first row có browser click regression B5; core C1, surface CLI/MCP/SDK. |
| `bulk.generate` | data | V | V | V | V | GUI bulk pages E2E; core C1; CLI/MCP generic. |
| `design.generate` | generation | V | V | V | V | GUI generate E2E hiển thị provider/quality; CLI generate và CLI `generate --visual` raster quality; MCP generate_design; core C1 + generationQuality tests cho provider injection/mock repair/max-round atomic failure + visualGenerationQuality tests cho raster overflow/rotated/off-artboard/contrast defect và repair loop. |
| `design.critique` | generation | V | V | V | V | GUI critique/repair browser regression C8, gồm non-active mixed-size page raster contrast repair; CLI `critique` và MCP `critique_design` visual repair/preview artifact; unit coverage cho read-only structural findings gắn element ID, canonical repair commands, raster-contrast precedence, provider sanitization, max-3-round loop và rollback khi thất bại. |
| `template.apply` | generation | V | V | V | V | GUI template E2E; core C1; generic agent surfaces. |
| `document.create` | document | G | V | V | V | GUI New có code path; chưa có click regression riêng. Core C1. |
| `document.open` | document | V | V | V | V | GUI mở JSON agent-generated E2E; schema roundtrip C1. |
| `document.save` | document | N/A | V | V | V | Ngoại lệ semantic: command chỉ serialize/đọc document; persistence thuộc IndexedDB/CLI file/cloud, không phải mutation core. |
| `svg.export` | interoperability | V | V | V | V | TopBar SVG download browser regression; subset/roundtrip/security unit tests; CLI/MCP generic transaction fixtures. |
| `svg.import` | interoperability | V | V | V | V | Sidebar SVG file browser regression: editable drag/reopen, warning dialog và script blocking; atomic/security unit tests; CLI/MCP generic transaction fixtures. |
| `document.rename` | document | V | V | V | V | GUI input có browser typing regression B5; core C1. |
| `document.resize` | document | V | V | V | V | GUI Width/Height fields có browser regression B5; core C1. |
| `document.background` | document | V | V | V | V | GUI color field có browser regression B5; MCP test dùng command; core C1. |
| `preset.list` | format | V | V | V | V | GUI picker hiển thị canonical catalog qua command; browser regression C4b; core C1. |
| `preset.createDocument` | format | V | V | V | V | GUI New document picker tạo preset/custom + editable template; browser regression C4b; CLI carousel fixture; core C1. |
| `preset.addPage` | format | V | V | V | V | GUI Create page picker thêm preset/custom/template; browser regression C4b; MCP transaction fixture; core C1. |
| `preset.duplicatePage` | format | V | V | V | V | GUI Duplicate to format + agent duplicate regression C4b chứng minh independent IDs, crop semantics, scale/center, save/reopen và render parity; core/CLI/MCP generic coverage. |
| `preset.createVariants` | format | V | V | V | V | GUI batch variants browser regression C4c chứng minh source unchanged, one-undo batch, image aspect/crop adjust, safe-area warning và ZIP export; MCP dedicated fixture; CLI/generic coverage. |
| `page.add` | page | V | V | V | V | GUI Add page E2E; MCP test; core C1. |
| `page.select` | page | V | V | V | V | GUI page select E2E; core C1. |
| `page.rename` | page | V | V | V | V | GUI prompt có browser regression B5; core C1. |
| `page.update` | page | V | V | V | V | GUI Active page width/height/background + inherit controls có mixed-size browser regression C4a; core/CLI/MCP generic coverage. |
| `page.reorder` | page | V | V | V | V | GUI page thumbnail drag reorder + undo/redo có mixed-size browser regression C4a; core/CLI/MCP generic coverage. |
| `page.duplicate` | page | V | V | V | V | GUI button có browser regression B5; core C1. |
| `page.delete` | page | V | V | V | V | GUI confirm/button có browser regression B5; core C1. |
| `element.create` | element | V | V | V | V | GUI insert text/shape/image E2E; paint creation có gradient/radial/stroke-opacity và image mask/pan/adjustments trong browser/CLI/MCP fixtures; core C1. |
| `element.update` | element | V | V | V | V | GUI canvas/properties/text/crop/mask/pan/adjustments/shadow E2E; C2 regression edit linear/radial gradient stops, stroke opacity, shadow opacity/blur/offset và rotated paint; C3 regression remove-mask/reset-adjustments giữ crop và rotated mask/pan/filter render parity; core C1. |
| `text.format` | typography | V | V | V | V | GUI inline Ctrl/Cmd+B/I/U và Selected text range controls cho family/size/color; browser regression cho hai cụm tiếng Việt, custom inputs, undo/redo; agent SDK/CLI/MCP generic cùng core command; pixel export chứng minh styled ranges render. |
| `vector.addNode` | vector | V | V | V | V | GUI vector dialog Add node browser regression C5; CLI/MCP generic transaction fixtures; undo/min-node unit coverage. |
| `vector.moveNode` | vector | V | V | V | V | GUI vector dialog Node X/Y browser regression C5; CLI generic fixture; exact path-data unit coverage. |
| `vector.deleteNode` | vector | V | V | V | V | GUI vector dialog Delete node browser regression C5; atomic invalid/min-node unit coverage. |
| `vector.setNodeHandles` | vector | V | V | V | V | GUI vector dialog handle coordinates browser regression C5; CLI/MCP fixtures; SVG exact geometry unit coverage. |
| `vector.setClosed` | vector | V | V | V | V | GUI vector dialog Closed path browser regression C5; min-node/open-close undo unit coverage. |
| `element.style` | element | N/A | V | V | V | Alias của element.update trong core; GUI dùng element.update, không cần GUI riêng. |
| `style.set` | element | N/A | V | V | V | Alias của element.update trong core; GUI dùng element.update, không cần GUI riêng. |
| `transform.move` | transform | N/A | V | V | V | Alias semantic của element.update; GUI drag/properties commit element.update. |
| `transform.resize` | transform | N/A | V | V | V | Alias semantic của element.update; GUI resize commit element.update. |
| `transform.rotate` | transform | N/A | V | V | V | Alias semantic của element.update; GUI rotate/properties commit element.update. |
| `style.apply` | element | N/A | V | V | V | Batch convenience; GUI multi-edit dùng transaction element.update cùng kết quả. |
| `style.copy` | element | V | V | V | V | GUI Copy/Paste style + browser regression arrange/style-copy/rich-text proportional range scaling; core/CLI C1/#21. |
| `transform.flip` | transform | V | V | V | V | GUI flip buttons + E2E từ audit commit 7d3d215; core C1. |
| `animation.set` | animation | V | V | V | V | GUI Enable animation checkbox có browser click regression B5; core C1. |
| `animation.clear` | animation | V | V | V | V | GUI Enable animation uncheck có browser click regression B5; core C1. |
| `element.delete` | element | V | V | V | V | GUI Delete/keyboard E2E; core C1. |
| `element.duplicate` | element | N/A | V | V | V | GUI Ctrl+D đạt cùng outcome bằng transaction element.create có remap id/group; command là convenience. |
| `element.group` | element | V | V | V | V | GUI Ctrl+G E2E; MCP test; core C1. |
| `element.ungroup` | element | V | V | V | V | GUI Ctrl+Shift+G E2E; core C1. |
| `asset.import` | asset | V | V | V | V | GUI image upload E2E; hydration path CLI/MCP; core C1. |
| `asset.list` | asset | V | V | V | V | GUI asset panel/reinsert E2E; read-only command trong C1. |
| `asset.inspect` | asset | N/A | V | V | V | Metadata read-only API; GUI asset panel không hiển thị đủ metadata nên không có human operation tương đương. |
| `layer.forward` | layer | V | V | V | V | GUI layer row button có browser click regression B5; core C1. |
| `layer.backward` | layer | V | V | V | V | GUI layer row button có browser click regression B5; core C1. |
| `layer.reorder` | layer | N/A | V | V | V | Composition helper documented trong registry/CAPABILITY_MATRIX: GUI forward/backward compose arbitrary reordering; không cần numeric-index control riêng. |
| `layout.apply` | auto layout | V | V | V | V | GUI multi-selection Auto layout browser regression C6; CLI/MCP generic transaction fixtures; core ordering/padding/gap/undo unit coverage. |
| `layout.setChildren` | auto layout | V | V | V | V | GUI child up/down rows execute canonical atomic child-list replacement; browser reorder/undo/redo regression C6; core/CLI/MCP coverage. |
| `layout.addChild` | auto layout | V | V | V | V | GUI select existing layout plus elements then Auto layout browser regression C6; core reorder/index/unit và CLI/MCP generic fixtures. |
| `layout.removeChild` | auto layout | V | V | V | V | GUI child Remove row browser regression C6; undo keeps detached element editable; CLI/MCP generic fixtures. |
| `layout.updateChild` | auto layout | V | V | V | V | GUI Fixed/Fill size và Start/Center/End/Stretch anchor selects browser regression C6; resize/fill/anchor unit coverage và CLI/MCP fixtures. |
| `token.upsert` | design system | V | V | V | V | GUI token editor creates/edits color and typography tokens in C7 browser regression; direct overrides/token master unlink unit coverage; CLI/MCP generic fixtures. |
| `token.apply` | design system | V | V | V | V | GUI Fill/Text style token selects link elements in C7 browser regression; type/applicability atomic validation unit coverage; CLI/MCP generic fixtures. |
| `token.clear` | design system | V | V | V | V | GUI token select No token executes canonical clear; detach-preserves-concrete-value unit coverage; CLI/MCP generic fixtures. |
| `token.delete` | design system | V | V | V | V | GUI token delete button executes canonical delete; delete detaches references while preserving concrete values in unit coverage; CLI/MCP generic fixtures. |
| `component.create` | design system | V | V | V | V | GUI multi-selection Create component browser regression C7; same-page/selection/auto-layout closure validation unit coverage; CLI/MCP generic fixtures. |
| `component.instantiate` | design system | V | V | V | V | GUI component list Instantiate browser regression C7; ID/group/layout reference remap unit coverage; CLI/MCP generic fixtures. |
| `component.updateNode` | design system | V | V | V | V | GUI Master content/fill/color controls browser regression C7; per-instance override and token unlink propagation unit coverage; CLI/MCP generic fixtures. |
| `component.detach` | design system | V | V | V | V | GUI Detach instance plus undo browser regression C7; whole-instance atomic detach unit coverage; CLI/MCP generic fixtures. |
| `layout.center` | layout | V | V | V | V | GUI Center H/V buttons có browser click regression B5; core C1. |
| `layout.align` | layout | V | V | V | V | GUI Align edge buttons + browser regression arrange/style-copy; core C1. |
| `layout.distribute` | layout | V | V | V | V | GUI Distribute H/V buttons + browser regression arrange/style-copy; core/CLI test. |
| `query.find` | query | N/A | V | V | V | API/read model, không phải human design operation; core C1/MCP find. |
| `query.get` | query | N/A | V | V | V | API/read model; core C1. |
| `query.list` | query | N/A | V | V | V | API/read model; CLI sequential apply test. |
| `query.bounds` | query | N/A | V | V | V | API/read model; core C1. |
| `document.inspect` | query | V | V | V | V | GUI Inspect button có browser click regression B5; SDK/MCP tested. |
| `validate.document` | validation | V | V | V | V | GUI Validate buttons có browser click regression B5; core/MCP tested. |
| `validate.layout` | validation | N/A | V | V | V | Subset validation preset; GUI chỉ validate tổng hợp. |
| `validate.overflow` | validation | N/A | V | V | V | Subset validation preset; GUI chỉ validate tổng hợp. |
| `history.undo` | history | V | V | V | V | GUI keyboard/buttons E2E; CLI sequential apply test; MCP undo test. |
| `history.redo` | history | V | V | V | V | GUI keyboard/buttons E2E; CLI sequential apply test; MCP redo test. |

## Ma trận hai chiều human ↔ agent theo nhóm thao tác GUI

Nhóm này trả lời đúng nguyên tắc agent-first: mọi outcome người dùng tạo được qua GUI có thể tạo/sửa qua API không. Các thao tác view-only như zoom/pan/selection không phải document mutation nên không đưa vào mẫu số.

| Nhóm outcome GUI | Mapping API | GUI evidence | Kết luận |
|---|---|---|---|
| Tạo/mở/lưu/download document | `document.create/open`, `getDocument`, storage/CLI/cloud adapters | autosave/open JSON E2E | V cho outcome chính; `document.save` là exception semantic đã ghi |
| Đổi tên/resize/background document | `document.rename/resize/background` | browser regression B5 cho input rename, Width/Height và background color | V |
| Template/offline generation/data binding/bulk | `template.apply/design.generate/data.apply/bulk.generate` | template/generate/bulk E2E + Preview first row click regression B5 | V |
| Visual design critique/repair | `design.critique` + external visual repair service | GUI Critique/Repair visually regression, CLI `critique`, MCP `critique_design`, unit rollback/provider-safety coverage | V |
| Quản lý page | `page.add/select/rename/update/reorder/duplicate/delete` | add/select E2E + rename/duplicate/delete click regression B5 + mixed-size thumbnail/settings/drag-reorder regression C4a | V |
| Thêm text/shape/image/vector | `element.create`, `asset.import` | insert/upload/reinsert/vector E2E | V |
| Move/resize/rotate/nudge | `element.update` / transform aliases | drag/snap/resize/text E2E | V |
| Typography và nội dung tiếng Việt | `element.update` / `text.format` | inline text E2E + roundtrip Vietnamese + rich text ranges E2E | V |
| Vector node/handle và đóng/mở đường | `vector.addNode/moveNode/deleteNode/setNodeHandles/setClosed` | numeric vector dialog browser regression C5; SVG export/import geometry roundtrip và pixel/render parity | V |
| Fill/gradient/stroke/radius/opacity | `element.create` / `element.update` | browser regression cho fill/stroke color, stroke width, radius, opacity range, linear/radial multi-stop gradients, stop color/offset/opacity và stroke opacity | V |
| Crop/mask/pan/adjust image | `element.update(crop*, pan*, mask, adjustments)` | image panel E2E + C3 pixel/render parity regression | V |
| Shadow | `element.update(shadow)` | shadow panel E2E + C2 regression cho opacity/blur/offset độc lập và rotated export parity | V |
| Visibility/lock | `element.update` | Hide/Show và Lock/Unlock layer buttons có browser click regression B5 | V |
| Semantic metadata | `element.update(name/role/tags/description)` | browser regression cho Name/Role/Description/Tags và panel vẫn mở khi edit | V |
| Animation | `element.update(animation)` hoặc `animation.set/clear` | panel/export/preview E2E + Enable animation set/clear click regression B5 | V |
| Copy/paste/duplicate/delete | transaction `element.create/delete` | keyboard workflow E2E | V |
| Group/ungroup | `element.group/ungroup` | GUI E2E | V |
| Layer forward/backward | `layer.forward/backward` | layer row forward/backward click regression B5 | V |
| Center selection | `layout.center` | Center horizontally/vertically click regression B5 | V |
| Multi-select transform | transaction `element.update` | multi-select drag E2E | V |
| Auto layout/constraints | `layout.apply/setChildren/addChild/removeChild/updateChild` | C6 browser regression cho create/add/remove/reorder, direction/padding/gap, resize portrait, fill/anchors, long-title overflow validation, save/reopen và render parity | V |
| Components/design tokens | `component.create/instantiate/updateNode/detach`, `token.upsert/apply/clear/delete` | C7 browser regression cho create/link/edit token, instantiate, master propagation, per-instance override, detach+undo, save/reopen và render parity | V |
| Flip | `transform.flip` | flip GUI E2E | V |
| Undo/redo | `history.undo/redo` hoặc SDK undo/redo | keyboard E2E + transaction tests | V |
| Export/import SVG editable subset | `svg.export` / `svg.import` | TopBar download + Sidebar file browser regression, drag/reopen, warning/error dialogs | V |
| Export PNG/JPEG/preview | SDK/export service/CLI/MCP adapters | export/preview pixel E2E | V |
| Export animation WebM | SDK `exportAnimationWebm` / animation export adapter | GUI/WebM export E2E | V |
| Inspect/validate | `document.inspect/validate.*` | SDK/MCP tests + GUI Inspect/Validate click regression B5 | V |

Ước tính audit sau B5/issue #16, C2 paint regression và C5 vector regression: **28/28 nhóm outcome GUI có mapping API structural và browser/API regression khá trực tiếp**. Không còn nhóm structural parity/test gap trong ma trận outcome; các N/A trong command matrix là alias/composition/read-model đã ghi ngoại lệ riêng.

## Phát hiện A1 cần xử lý

1. **DONE trong audit** — batch lỗi/dry-run đã được sửa và test: structured `errorCode`, `commandIndex`, `failedCommandIndex`; dry-run chạy sequential trong sandbox và không đổi document/revision/history.
2. **DONE trong audit** — flip đã có GUI control và browser regression; trước audit đây là agent-only visual operation.
3. **DONE trong B1** — `style.copy`, edge `layout.align`, `layout.distribute` có GUI và browser regression; arbitrary `layer.reorder` được document là composition helper của forward/backward trong canonical registry.
4. **DONE trong B1** — `src/editor/core/commandRegistry.ts` là source of truth cho command metadata/payload schema/surface mapping; `CAPABILITY_MATRIX.md` generated và CI freshness/mapping guards trong `tests/unit/commandRegistry.test.ts`.
5. **DONE trong B2** — render parity browser/headless đã được sửa bằng shared Fabric export pipeline; fixture A3 khớp 0/1166400 pixels, regression test Vietnamese overflow đã thêm trong `tests/e2e/editor.e2e.test.ts`. Xem [BENCHMARKS](BENCHMARKS.md).
