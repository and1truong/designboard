# Wriven Studio progress

Đọc `GOAL.md` trước để nắm north-star/architecture/non-goals; file này track trạng thái và evidence từng phase.

## 2027-01-02 — #67 per-agent operation history log DONE (App v94 / alpha.56, port 4264)

- DONE: server persist mọi realtime op vào `design_operation_logs` (command type, transaction name+count, actor user/email, clientId, revision, timestamp — không payload vì có thể chứa image data lớn; bounded 1000 entries/design); endpoint `GET /api/designs/:id/operations?limit=N` authenticated owner/workspace-member, newest-first.
- Scope decision: SDK/CLI/MCP là document-level nên không có surface tự nhiên cho cloud audit — REST là đúng surface cho agent dùng collaboration protocol; không thêm GUI panel (audit-grade, API-first).
- Validation: **27 files / 275 tests pass** (+3: attribution+REST shape, transaction counts, auth 401/404). Production evidence `rec-8f0997c4`: 5 GUI ops hai tab — types exact (`element.create`/`element.update`/`transaction:Duplicate selection`), revisions 6→2 newest-first, actor email exact, clientId khác nhau giữa hai tab, unauthenticated 401, console 0/0/0.

## 2027-01-02 — #66 GUI vector mask authoring DONE (App v93 / alpha.56, port 4264)

- DONE: vector masks giờ author được trực tiếp trong GUI — nút "Draw vector mask" trong Mask section tạo full-box 4-node vector mask rồi vào edit mode; overlay amber dashed outline + node/handle drag (reuse interaction model của #44); click outline segment insert node; Delete xóa node đã chọn (floor 3 nodes); Esc thoát; một undo mỗi thao tác qua `element.update` mask patch.
- Bug thật tìm được qua probe loop: chromium không hit-test svg stroke dưới root `pointer-events:none` (nodes thì được vì class CSS, stroke paths thì không kể cả opacity 1) — insertion chuyển sang capture-phase window listener tự hit-test geometric, swallow click gần outline trước khi fabric/selection thấy; click lên node circle được loại trừ khỏi insertion vì node nằm trên outline.
- Validation: **27 files / 272 tests pass** (+1 e2e: draw/drag/undo/redo/insert/delete/Esc full cycle). Regression tiền tồn: svg path getBoundingClientRect phủ stroke width nên bbox-bottom click lệch — test dùng midpoint giữa node circles thay vì bbox.

## 2027-01-02 — Realtime reconciliation (divergence detect + manual resync) DONE (App v92 / alpha.56, port 4264)

- DONE: follow-up cuối của collaboration track (#62/#63/#64) — hiện thực giới hạn đã document "last-writer-wins, chưa có reconciliation". Server gắn `revision` + content fingerprint (`cloudDocumentFingerprint`, FNV-1a trên canonical serialization, loại trừ `updatedAt` wall-clock) vào mọi op broadcast/ack; client so hash khi quiescent (800ms debounce, skip khi pending ops) và hiện banner "Out of sync — Resync"; click → sync-request/sync-state replace document về authoritative server state, undo history reset.
- Hai bug thật tìm được qua evidence loop: (1) **false-positive persistent banner** — ack hash mới bị broadcast hash cũ của concurrent op ghi đè (lastServerState regression), check quiescent so với fingerprint stale mãi mãi; fix bằng revision-guarded monotonic updates. (2) **undo detection gap** — local undo không forward nên không bao giờ có ack để trigger check; fix bằng cách re-arm check trong core subscriber cho mọi local mutation.
- Validation: **27 files / 271 tests pass** (+3 reconciliation protocol unit tests: op-ack hash consistency, sync-state round-trip, fingerprint stability/updatedAt-invariance). Production evidence `rec-8c15c52b`: rapid alternating edits hai tab converge exact không false-positive; Ctrl+Z tab 1 → banner chỉ ở tab 1 trong ~2s KHÔNG cần edit thêm; click resync converge 6/6 objects canonical identical; continued editing sync tiếp; console 0/0/0. Scripted repro `scripts/reconrepro.ts` confirm trên clean final build.
- Quyết định thiết kế: manual-only resync — auto-wipe local undo history sẽ phá user work; undo/redo vẫn local-only by design (cần product decision cho shared-history undo).

## 2027-01-02 — #61 vector clipping masks + SVG clipPath round-trip DONE (App v91 / alpha.55, port 4263)

- DONE: `mask` generalized từ image-only sang mọi element type; variant `vector` mới (normalized bezier points, range rộng hơn vector thường vì clip hợp lệ vượt khỏi element box). Renderer dùng fabric native clipPath. GUI có Mask section cho mọi element (select none/rectangle/ellipse + radius; vector mask hiển thị node count và remove được, authoring qua API/SVG import).
- SVG: export thành objectBoundingBox clipPath defs (độc lập rotation) + metadata exact; import third-party clipPath (rect/circle/ellipse/polygon/path) normalized vào element frame; full-box rect/circle collapse về semantic rectangle/ellipse masks; partial ellipse dùng bezier kappa approximation.
- Validation: **27 files / 268 tests pass** (+6 unit clipPath + 1 e2e pixel-exact clipping: triangle/ellipse clip pixels đúng, unmask restore đúng). Production evidence `rec-7558287c` + `rec-d0f49109`: triangle vector mask render đúng trên canvas, GUI switch ellipse/radius-32/none exact, undo/redo, SVG round-trip ellipse mask survive, save/reload persist, third-party userSpaceOnUse clipPath không metadata import thành left-half vector mask exact (x 0–0.5), console 0/0/0.
- Evidence vòng 1 bắt được 2 bug thật: SDK/MCP version strings hardcoded không theo package.json bump (giống incident v55 — cần nhớ bump cả 3 chỗ); `clip-path` bị unsupportedAttrs báo warning giả dù đã support. Cả hai đã fix.
- Commits: `2cda2d1` feature, fix deploy `alpha.55`. Giới hạn còn lại: nested svg/image preserveAspectRatio → [#65](https://github.com/and1truong/designboard/issues/65); vector mask authoring trong GUI (vẽ clip path trực tiếp) chưa có — chỉ qua API/import.

## 2027-01-02 — #2 Fabric.js 7.4.0 migration DONE (App v90 / alpha.54, port 4262)

- DONE: migrated Fabric 6.9.1 → 7.4.0. SVG serialization advisories fixed; remaining npm audit chain is parse5/jsdom — node-only transitive dependency, never loaded at runtime (harness bundles fabric for browser only; server never imports fabric). Documented as accepted residual exposure.
- Two root causes found and fixed: (1) Fabric 7 changed originX/originY defaults to center/center — restored left/top globally in `fabricObjects.ts`, the shared import root for BOTH the app renderer and the headless export harness (first attempt patched only FabricRenderer.ts, which broke parity because the harness never imports it — key architectural insight); (2) Fabric 7 changed `selection:updated` payload — `selected` now carries only newly-added objects, not the full selection — handler now reads canonical `getActiveObjects()`.
- Validation: **27 files / 261 tests pass** (+1 new shift+click regression test). All three previously-documented v0.9-attempt regressions (drag halving, inline text, crop) pass.
- Production evidence: `rec-2b46dfe4` — drag exact +120/+75, corner resize anchor exact, rotation center drift ~0.018px, inline text caret aligned, crop pixels exact, undo/redo correct, PNG export correct; `rec-428c767f` — shift+click multi-select 2 selected, toggle-back 1 selected, drag/text sanity. Console 0/0/0 throughout.
- Commits: `3f308ac` migration + origin defaults, `f3f0546` selection payload fix. Merge branch devin/fabric7-migration → main.

## 2027-01-02 — #64 autosave conflict elimination DONE (App v88 / alpha.54, port 4260)

- DONE: while the realtime room is connected, the client skips REST snapshot autosave for cloud designs — the server already persists every validated op, so snapshot saves only raced the advancing server revision and produced 409 noise. Autosave resumes automatically when the socket drops, covering offline edits.
- Evidence: production recording `rec-6648c9e5` PASS — 57s of alternating two-tab GUI editing with **0 HTTP 409s, 0 autosave POSTs, 0 errors ≥400**; after full reload + reopen, all 10 object ids byte-identical in both tabs; console 0/0/0.
- Design note: local-only undo in a realtime session still diverges the local copy from the server document by design (documented in #62) — reload restores the server state.
- Commit `5f491a8`. Chi tiết probe của #43 ở entry trước.

## 2027-01-02 — #43 headed/headless raster mismatch INVESTIGATED + closed (decision: same-mode exact is the standard)

- Findings (probe: 400×200 doc, Inter text + rectangle, production App v87): node-canvas, headless chromium and headless+lcd exports are byte-identical (SHA `e41092394ca63efb`); headed chromium is deterministic run-to-run but different (`fe815b4b5a813aca`). Neither `--disable-lcd-text`, `--font-render-hinting=none|slight|full`, `--disable-gpu`, `--disable-gpu-compositing` change anything; swiftshader produces a third distinct output. Modern chromium ignores these flags.
- Diff characterization: 2.095/80.000 diff pixels total, **1.938 confined to the text region, 27 in the shape region** — geometry/vector rendering matches exactly. Visual inspection of magnified crops: same font, same glyph shapes and positions — the only difference is antialiasing weight/gamma (headless slightly heavier). It is chromium's font rasterizer environment difference, not controllable from the product or flags, and not a product bug.
- Decision: same-mode exact comparison is the regression standard (already passing and enforced in e2e parity tests); headed-vs-headless cross-mode comparison is environment-dependent by chromium design — real users are self-consistent within their own browser, which is what export-vs-preview fidelity requires. No code change needed; documented as the accepted acceptance criterion.
- Evidence artifacts: `/tmp/parity-*.png` probe exports (ephemeral), script used during investigation removed after run.

## 2027-01-02 — #63 deterministic ids + transaction sync DONE (App v87 / alpha.54, port 4259)

- DONE: realtime replicas now reproduce identical ids for id-generating commands. Id generation during command execution derives deterministically from FNV-1a hash of the command (+batch) and pre-execution revision via `withIdGenerator` context in `document.ts`; outside execution ids stay cryptographically random. Transactions sync as atomic `op-transaction` units: forwarded as a batch, applied server-side through `roomCore.transaction`, broadcast, applied remotely via `executeRemoteTransaction` (no undo pollution, no re-forwarding).
- Evidence-driven fixes, three rounds: (1) v85 evidence proved deterministic ids worked for direct commands but GUI Ctrl+D never forwarded — transactions bypassed the listener entirely; (2) v86 still failed — the `localTransactionListener` assignment script edit was silently lost (python SystemExit before write — second instance of this failure mode); (3) v87 PASS.
- Evidence: production recording `rec-d99b59a2` PASS — GUI Ctrl+D duplicate appeared in tab 2 without reload with byte-identical element id `rectangle_3de4d162…` both tabs, exact geometry x729/y811, object counts 8=8; SDK deterministic duplicate `rectangle_180bdd6b0001` identical both tabs; normal create/move regression intact; console 0/0/0.
- Validation: **27 files / 260 tests pass** (+op-transaction relay unit test verifying server-side persistence and deterministic id shape), lint/build/bundle pass.
- Remaining documented limitations: autosave baseRevision conflicts as server revision advances; originating-client divergence possible when concurrent ops interleave (no reconciliation — last-writer-wins per server ordering); full OT remains deferred.
- Commits: `3cabba6` deterministic ids, `8f39xxx` transaction wiring + regression test. Deploys v85/v86/v87 iterative, final port 4259.

## 2027-01-02 — #62 operation-level realtime sync DONE (App v84 / alpha.54, port 4256)

- DONE: websocket collaboration rooms now relay validated document operations, not just cursors. Server sequences ops per design room through a lazy server-side EditorCore (validated, revision-bumped, persisted to the same designs rows), broadcasts to other room members; clients forward every successful local mutating execution and apply remote ops through `EditorCore.executeRemote` — the canonical command path, preserving agent-first semantics (GUI and agent/SDK edits sync identically).
- Architecture: `core.localOpListener` hook fires after any successful local mutating `execute` (covers GUI paths that call `core.execute` directly — insertion, canvas edits, property edits); `executeRemote` suppresses both undo-history pollution and re-forwarding (no loops). Undo/redo stay local-only per the collaboration evaluation.
- Evidence: production recording `rec-78e19323` PASS on backing server localhost:4256 — GUI rectangle create + X-move in tab 1 appeared in tab 2 exactly (`x:705,y:787`) without reload; reverse GUI edit (`x:155→215`) synced tab 2 → tab 1; SDK create/update synced both directions; undo local-only (tab1 `430→260`, tab2 stayed `430`); presence cursor intact; console 0/0/0 both tabs.
- Evidence-driven fix: first deploy FAILED evidence — GUI paths bypassed store-level forwarding. Moved forwarding into EditorCore hook; verified with unit-level check (local fires / remote does not / undo does not) then full production re-test PASS. First evidence run also caught a missing `invalidateRoomCore` declaration (python edit script never wrote the file) — fixed before deploy.
- Validation: lint/build pass, bundle budget pass, **27 files / 259 tests pass** (incl. 4 presence unit tests: unauthenticated rejection, cursor relay, op relay + server-side persistence, malformed payload sanitization).
- v1 limitations, ticketed [#63](https://github.com/and1truong/designboard/issues/63): id-generating commands (duplicate/paste/component instantiation) diverge across clients because id generation is non-deterministic; transactions don't forward inner ops atomically; autosave baseRevision conflicts as server revision advances. Deterministic-payload commands (create/move/style with ids in payload — the normal GUI/agent path) sync exactly. Full OT transformation remains deferred per evaluation.
- Commits: `9daeca7` implementation, `e4db21b` GUI-forwarding fix. Deploy: App v83 then corrected v84, port 4256 (4254/4255 stopped).

## 2027-01-02 — #10 realtime presence foundations — DONE (prototype + evaluation)

- Status: **DONE** cho phạm vi prototype/evaluation. Production **App v82 / alpha.53 / port 4254**, live tại https://wriven-studio--owm78puo.preview.devinapps.com
- Implementation: `/ws/presence` websocket endpoint với cookie auth + access check personal/workspace; room relay join/leave/presence với per-field sanitization, roster on join; browser client reconnect backoff, chỉ connect cho cloud designs; cursor reporting từ Fabric scene pointer (throttle 80ms) + selection sharing; remote cursor overlay màu theo user + name label.
- Validation: full suite **27 files / 258 tests pass** (3 presence unit tests mới: auth/access rejection, two-editor relay + roster/join/leave, malformed sanitization); build 0 TS errors; gzip 209.93 kB.
- Production evidence (rec-d501ec0f): hai tabs cùng cloud design — cursor đỏ `#EF4444` + label tên user xuất hiện cả hai chiều, vị trí bám movement ~169px/~162px, đóng tab mất cursor trong 3s, console 0/0/0 cả hai tabs.
- **Evaluation CRDT/OT vs command model**: command stream hiện tại là semantic operations đã validate atomic — CRDT document-level (Automerge/Yjs) merge được JSON nhưng xung đột undo/history semantics và mất validation ordering; OT cho command stream đòi hỏi transformation rules cho structural ops (z-order, page ops) — phức tạp cao. Hướng đi khuyến nghị: giữ server-authoritative command writes + mở rộng ws channel thành operation broadcast (server sequences commands, clients apply) trước khi cân nhắc CRDT — CRDT chỉ hợp lý nếu offline-first trở thành requirement.
- Follow-up: operation-level sync ticket hóa riêng. Full CRDT deferred.

## 2027-01-02 — #60 SVG tspan rich text round-trip — DONE

- Status: **DONE**. Production **App v81 / alpha.52 / port 4253**, live tại https://wriven-studio--owm78puo.preview.devinapps.com
- Implementation: export styleRanges thành tspans đúng thứ tự document với per-range fill/weight/size/family/style/decoration; import third-party tspans vào styleRanges với UTF-16 offsets chính xác; positioned spans (x/y/dx/dy) vẫn flatten với warning.
- Validation: full suite **26 files / 255 tests pass**; build 0 TS errors (sau fix unused vars); gzip 209.87 kB. Console production 0/0/0.
- Production evidence (rec-c530c563): GUI rich format `beautiful` red/bold/underline → export `<tspan fill="#EF4444" font-weight="700" text-decoration="underline">` → round-trip exact content + offsets 6-15; third-party `blue bold` tspan đúng offsets/color/weight và render xanh đậm.
- SVG fidelity series hoàn chỉnh (#32→#58→#59→#60); clipPath/preserveAspectRatio defer ở #61 vì cần vector-clipping trong document model trước.

## 2027-01-02 — #59 SVG shadows + flip/rotation fidelity — DONE

- Status: **DONE**. Production **App v80 / alpha.51 / port 4252**, live tại https://wriven-studio--owm78puo.preview.devinapps.com
- Implementation: feDropShadow native filter export + exact data-wriven-shadow metadata round-trip; native flip transforms scale(-1) center-compensated cho external viewers + exact data-wriven flip/rotation/frame metadata round-trip; decomposition warning noise suppressed khi metadata exact.
- Validation: full suite **26 files / 254 tests pass**; build 0 TS errors; gzip 209.43 kB. Console production 0/0/0.
- Production evidence (rec-5bbdb93d): GUI shadow → export feDropShadow+filter url → reimport exact blur 18/offsets 12,14; GUI flip-horizontal → scale(-1 1) → flipX true mirrored text visible; combined rotation+flip exact rotation 15; zero spurious warnings.
- Scope còn lại (tspans, clipPath/mask, preserveAspectRatio) ở #60.

## 2027-01-02 — #58 SVG arcs + embedded image round-trip — DONE

- Status: **DONE**. Production **App v79 / alpha.50 / port 4251**, live tại https://wriven-studio--owm78puo.preview.devinapps.com
- Implementation: arc commands A/a → cubic Bézier theo SVG spec F.6.5 (radii correction, x-axis-rotation, degenerate collapse thành line); `<image>` data-URI bitmaps import thành editable image elements + document assets; export embed `<image href="data:...">` với crop/pan/mask/adjustments metadata — round-trip exact.
- Bugs caught by production evidence: (1) SVG fill semantics — paths quay về start point phải implicitly closed kể cả không có `Z`; fix xong verify 3.345 green pixels render, closed:true, cubic handles editable. (2) external href blocking vẫn atomic.
- Validation: full suite **26 files / 252 tests pass**; build 0 TS errors; gzip 208.94 kB. Console production 0/0/0.
- Evidence: rec-1dc090e3 (FAIL arc), rec-2b2db7f2 (PASS arc fix), image round-trip exact geometry 20,30,100×80 + 1 asset; security reject document unchanged.
- Scope còn lại (filters, rich text spans, clipping, exact flip matrices, preserveAspectRatio) ở #59.

## 2027-01-02 — #32 SVG import/export fidelity expansion — DONE

- Status: **DONE**. Production **App v77 / alpha.49 / port 4249**, live tại https://wriven-studio--owm78puo.preview.devinapps.com
- Implementation: polygon/polyline import thành editable vector layers (path synthesis); extended path commands H/V lineto, Q/T quadratic→cubic elevation (T reflection), S smooth cubic; arcs vẫn skip với warning; linear/radial gradient export thành SVG `<linearGradient>`/`<radialGradient>` defs + exact `data-wriven-gradient` metadata round-trip; native third-party gradient import approximate (angle/position mapping); normalized control offsets clamped vào schema bounds ±2 cho degenerate geometry.
- Bugs fixed trong validation: `data-wriven-gradient` lẫn vào fallback chain của x trong path/text import (NaN x/y) — fix `5bdc384`; degenerate flat curve inflate normalized controls — clamp thay vì bbox inflation sau khi bbox inflation phá round-trip fidelity.
- Validation: full suite **26 files / 251 tests pass**; lint pass; build 0 TS errors; bundle gzip 207.80 kB (< 300 kB budget).
- Production evidence (rec-fa20c14e, SDK exactly 1.0.0-alpha.49): polygon/polyline editable với đúng fill/stroke; H/V/Q/T purple curve editable 5 points; gradient round-trip identical type/angle/stops và visually graduated (không flatten solid); warnings intact — `<image>` skip + arc skip hiện trong UI warning dialog; script SVG bị reject atomic, document unchanged exact; console errors/warnings/page errors = 0/0/0.
- Commits: implementation `3204999`, fix `5bdc384`. Follow-up scope còn lại (image embedding, arcs, filters, rich text spans, clipping, exact flip matrices) ticket hóa ở #58.

## 2027-01-02 — #53 component lifecycle + nested component instances — DONE

- Status: **DONE**. Production **App v76 / alpha.48 / port 4248**.
- Lifecycle: `component.update` rename + `component.delete` (instances detach safely, nested nodes flatten, undo restores exact linkage); GUI ✎/× controls in component list.
- Nested semantics (defined + implemented): a definition may contain instances of other components; nested linkage lives inside master definitions only — outer instances see flattened content. Topological propagation cascades inner master updates through outer definitions into every instance. Customizing a nested node inside the outer master = override against inner master, preserved across inner updates. Cyclic containment schema-rejected (invariant for imported/hand-edited docs; impossible by construction otherwise).
- Evidence: GUI rename/delete/undo exact; cascade fill into outer def + both instances; nested strokeWidth override survives while fill cascades; inner delete flattens nested node preserving visual values; console 0/0/0. Cycle rejection covered by unit test.
- Tests: 26 files / 246 tests pass. Registry now 82 commands. Commits: lifecycle + nested impl, type fixes, alpha.48.
- Recording: rec-495cb5bd.


## 2027-01-02 — #45 nested auto-layout containers — DONE

- Status: **DONE**. Production **App v75 / alpha.47 / port 4247**.
- Solver outer-first ordering; fill/stretch resize propagation through nesting; cycle prevention (schema invariant + command validation, friendly GUI error); recursive subtree duplication (core + clipboard); GUI: "Add to layout" vs "Wrap in new layout" disambiguation (evidence-driven design fix — first deploy only offered add-into).
- Evidence: Wrap creates correct 2-level hierarchy; outer +120 resize propagates exact +120 into nested inner frame; cycle rejection atomic with unchanged document; visible Ctrl+C/V duplicates all 5 subtree nodes remapped; undo/redo/save/reload exact; console 0/0/0.
- Tests: 26 files / 238 tests pass (5 new unit + 1 new e2e). Commits: nested solver + alpha.46, type fixes, Wrap button + e2e + alpha.47.
- Recordings: rec-4d026028 (FAIL evidence), rec-7bbf731c (PASS).


## 2027-01-02 — #57 object drag ±1px rounding noise — DONE

- Status: **DONE**. Production **App v73 / alpha.45 / port 4245**.
- Fix: commitObject/commitObjects write back only keys that actually changed beyond tolerance — Fabric drag rounding noise in width/height/rotation no longer persists. Multi-select transforms filtered identically.
- Evidence: 3 real move drags, width/height exact 260×180 throughout; corner-resize control updated 308.75×217.35 (intentional resizes unaffected); console 0/0/0; 232/232 tests pass.
- Recording: rec-c8f21e25. Commit: alpha.45 bump.


## 2027-01-02 — #52 positional master propagation semantics — DONE

- Status: **DONE**. Production **App v72 / alpha.44 / port 4244**.
- Master-internal rearrangement propagates relative to per-element anchors (`componentOriginX/Y`); uniform master movement is a no-op; direct instance drag marks only changed x/y as arrangement overrides; reset snaps back; anchors shift with copy/paste offsets.
- Evidence v71: master node +40 propagated exactly to both instances, other elements dx:0; direct drag gained x/y chips; second rearrangement +30 skipped the overridden element but moved its counterpart; reset snapped to exact propagated position; undo/redo/save/reload exact; console 0/0/0.
- Evidence-driven fix: direct drags originally also marked width/height/rotation/flipX/flipY/opacity overrides — fixed so only actually-changed fields count. Verified on v72: chips exactly `[x, y]` after drag.
- Tests: 26 files / 232 tests pass. Bundle budget passing. Commits: arrangement propagation + alpha.43, fix + alpha.44.
- Recordings: rec-88192140 (arrangement), rec-7b009e1b (override precision).


## Trạng thái điều phối

**#51 · DONE — component override inspection/reset UX.** Implementation và release alpha.41/42; production App v66/v67/v69/v70 port `4241/4242` recording pass. Instance panel hiện override chips theo field với nút × reset từng field + Reset all; canonical command mới `component.resetOverrides` (registry 80 commands) với token-companion semantics — reset fill kéo theo fillTokenId; companions bị ẩn khỏi chip list khi parent field cũng overridden (alpha.42 polish theo production observation). Undo exact từng command, save/reload identical. Full suite **231/231 tests pass**, console 0/0/0.

**#50 · DONE — round-trip component/design-token metadata qua SVG.** Implementation và release alpha.40; production App v65/v68 port `4240` recording pass. Root `<svg>` embed data-wriven-tokens/components definitions; elements mang linkage attrs (fill/stroke/color/textStyle token refs + component id/node/instance/overrides). Import merge definitions (skip conflicting ids kèm warning), restore linkage chính xác, strip dangling refs thay vì corrupt document. Production: token propagation trên imported layer hoạt động (#6366F1→#F97316 cả component master), undo/redo exact, save/reload identical, console 0/0/0. Negative branches (conflict skip, dangling refs) có unit coverage. Full suite **229/229 tests pass**. Lưu ý quy trình: build type-error bị che bởi pipe tail hai lần — đã ghi memory rule check `error TS` trước khi copy dist.

**#47 · DONE — round-trip auto-layout metadata qua SVG.** Implementation và release alpha.39; production App v64/v67 port `4239` recording pass. SVG export emit layout frame dạng `<rect>` kèm data-wriven metadata (direction/padding/gap/justify/align/fillOpacity/children+constraints) thay vì skip; import reconstruct editable layout container với children references remap sang svg_* ids, constraints preserved, solver reflow đúng khi reorder, undo/redo exact, save/reload identical JSON. Legacy SVG không metadata vẫn import như rect thường (unit coverage). Full suite **228/228 tests pass**, console 0/0/0. Lưu ý quy trình: type completeness của layout schema (justify/align/fillOpacity) được bắt nhờ build failure vòng đầu — deploy chỉ xảy ra sau khi build sạch.

**#49 · DONE — grouped elements không thể là auto-layout children (validation/rejection).** Implementation và release alpha.38; production App v63/v66 port `4238` recording pass. `layout.apply`/`layout.addChild` reject atomic grouped children với error "ungroup"; `element.group` reject atomic layout children; GUI Auto layout button hiện error đỏ visible thay vì fail silently; legacy documents migrate bằng cách ungroup members trong layout (unit-tested). Positive control: ungroup xong apply thành công. Full suite **228/228 tests pass**, console 0/0/0. Atomic group-as-child semantics (Figma-style group là một child) là hướng mở rộng lớn hơn chưa implement — rejection là thiết kế hiện tại theo ticket.

**#48 · DONE — recursive duplication semantics for auto-layout frames.** Implementation và release alpha.37; production App v62/v65 port `4237` recording pass. `element.duplicate` của layout frame recursive clone children với remapped ids + constraints preserved + offset consistent (frame và children cùng +24), một undo xóa cả batch; GUI copy/paste/duplicate chỉ cần select frame — children tự động đi kèm (paste offset +28 exact), một undo/redo exact. Save/reload persist 12 elements/3 layouts identical JSON. Full suite **225/225 tests pass**. Giới hạn: nested layout trong layout chưa hỗ trợ (#45) nên recursion hiện flat một cấp theo schema hiện tại.

**#46 · DONE — direct canvas auto-layout interactions.** Implementation và release alpha.36; production App v61/v64 port `4236` recording pass. Drag layout child dọc main-axis reorder qua canonical `layout.setChildren` (giữ per-child constraints, một undo), indigo drop indicator line 3px tại insertion slot; drag frame kéo children theo live trong lúc drag và solver cascade consistent tại commit; vertical layout reorder cũng pass. Production evidence: order A,B,C→B,A,C exact, frame+children delta dx50/dy29.5 exact, undo/redo exact, save/reload persist, console 0/0/0. Full suite **224/224 tests pass**. Notes: Auto layout button default vertical là design choice; phát hiện rounding noise ±1px width/height khi drag đã ticket hóa. "Resize cursors" trong scope issue gốc chưa implement — còn lại là polish.

**#22 · DONE — visual gradient editor UX.** Implementation `7eff593`, release alpha.35 `237d32a`; production App v60/v63 port `4235` recording pass. Gradient stop bar render preview thật, drag markers đổi offset với live canvas preview + một undo mỗi drag, click empty bar thêm stop (nearest color), angle slider cho linear; radial dùng chung bar. Production evidence: stop drag 0→0.25 exact, click-add stop tại 0.6, angle 0→103 đổi hướng gradient xác nhận bằng pixel analysis, radial drag 0.25→0.35, save/reload persist, console 0/0/0. Full suite **223/223 tests pass**. Numeric rows vẫn giữ nguyên làm precision fallback.

**#23 · DONE — direct drag image content inside mask/frame.** Implementation `9917899`, pivot/dblclick fix `58d11ab`, release alpha.34; production App v59/v62 port `4234` recording pass ×2. Double-click image (hoặc panel toggle) vào pan mode: drag nội dung ảnh trong frame với rotation-aware math, frame x/y không đổi, một undo mỗi drag, Esc/double-click/panel toggle thoát mode. Production evidence đợt 1 bắt được 2 bug thật: overlay misalign khi rotate và double-click không thoát mode. Root cause quan trọng: **Fabric rotate object quanh top-left origin, không phải center** — cả image pan overlay và vector node overlay (#44) đều đã fix pivot math; production verify rotated overlay bounds khớp trong 0.015px và vector node centers exact 0px tại 30°. Full suite **222/222 tests pass** trước pivot fix; focused direct-edit tests pass sau fix. Giới hạn: flipX/flipY drag direction chưa test riêng; locked/hidden gating có trong code nhưng chưa có production evidence.

**#44 · DONE — direct canvas vector node/handle editing.** Implementation `0c12b21`, overlay mount `b9701e7`, controlled selection `cd380ab`, registry evidence fix `d25bfb0`, release alpha.33 `ff204c0`, pan-selection fix `2b056ba`; production App v58/v60 port `4232` recording pass ×2. Vector nodes/handles giờ chọn và drag trực tiếp trên canvas qua DOM/SVG overlay trong `.canvas-host` (ngoài Fabric canvas nên không thể pollute export — production kiểm chứng 0 orange overlay pixels trong PNG). Một undo entry mỗi drag; Delete/Backspace xóa node đang chọn, C toggle open/closed; hit testing đúng dưới zoom/pan/rotation. Production evidence lần 1 phát hiện bug thật Space+drag pan clear selection; đã fix và verify lại trên production. Full suite **26/26 files · 221/221 tests pass**; lint/build pass; bundle budget 200,931/300,000 gzip. Giới hạn còn lại: direct insertion của node mới trên canvas chưa có (numeric dialog vẫn dùng cho `vector.addNode`); handle chưa tồn tại phải tạo qua numeric dialog.

**C8 · DONE — AI visual critique offline/mock.** Implementation `88f0507`, browser workflow `1c4c2cf`, CLI/MCP surfaces `8e6a616`, release/deploy `f708cfb`; production App v49 port `4222` recording pass; UX follow-up #56 fixed trong `64df870`/`59bf084`; browser multi-page/contrast follow-up #54 fixed trong `79709d2`, release/deploy `4cc9d1f` và production hiện là App v57 port `4230` recording pass sau typography follow-ups #39/#41/#21/#20/#19. `design.critique` là read-only core command trả findings gắn element ID và canonical repair command suggestions; visual repair service ngoài core dùng offline provider + raster preview, whitelist safe commands, retest tối đa 3 rounds và rollback original document khi thất bại. Browser raster evaluator giờ evaluate mọi page với per-page dimensions và contrast trên uniform backing; evaluated raster contrast supersede structural artboard-only false positives. GUI/CLI/MCP parity pass; registry hiện 79 commands. Controlled production browser export vs shared headless CLI byte-identical. Follow-up còn lại là external multimodal provider #55. Mục C1–C8 hiện đã hoàn thành; các việc tiếp theo là tickets/tech debt hoặc quyết định scope mới.

**C7 · DONE — components và design tokens.** Implementation `c1cb78c`, regression `3af05c4`/`009616f`, validation hardening `017b43e`, release/deploy `07fead5`; production App v48 port `4221` recording pass. Color/text-style tokens và hidden component master definitions propagate vào flat editable instances; direct concrete edit unlink token reference, direct instance edit lưu per-field `componentOverrides`, detach nguyên instance và undo re-link atomic. Registry hiện 78 commands với 8 canonical token/component commands qua SDK/CLI/MCP generic surfaces. Controlled production headless-browser export vs shared headless CLI byte-identical. Follow-ups là SVG metadata roundtrip #50, override reset UX #51, positional propagation semantics #52 và nested/lifecycle management #53. Mục tiếp theo là C8 AI visual critique/LLM.

**C6 · DONE — auto layout và constraints.** Implementation `53fd192`, reference-remap hardening/deploy `8bd2b14`; production App v47 port `4220` recording pass. Persistent `layout` elements hỗ trợ horizontal/vertical flow, padding/gap, justify và cross-axis start/center/end/stretch; child entries fixed/fill, ordered add/remove/reorder qua canonical commands và GUI. Solver chạy atomic trong cùng mutation/transaction nên resize/content edit + reflow có một undo; overflow validation deterministic. Controlled production headless-browser export vs shared headless CLI byte-identical. Nested auto layout, direct canvas interaction, SVG metadata roundtrip, recursive duplication và grouped atomic semantics là follow-up #45–#49. Mục tiếp theo là C7 components/design tokens.

**C5 · DONE — vector và Bézier editing.** Implementation `7c9b700`, semantic-validation merge fix `34c31c1`, SVG closing-control fix `38cee46`, release/deploy `a3ad770`; production App v46 port `4219` recording pass. Semantic vector elements dùng node positions normalized `0..1` trong frame và Bézier handle offsets normalized theo width/height; GUI Vector tool + numeric node dialog và canonical `vector.addNode/moveNode/deleteNode/setNodeHandles/setClosed` có SDK/CLI/MCP generic parity. SVG export/import giữ exact normalized geometry qua metadata và có fallback parser M/L/C/Z. Controlled production browser/headless render cho vector-only page byte-identical; direct canvas node/handle dragging là follow-up #44.

**C4c · DONE — multi-format variants và export ZIP.** Implementation `5880c52`, render/font-cache fix `4074760`, ZIP encoding hardening `ce62298`, release alpha.21 `a3b7e03`; production App v45 port `4218` recording pass. Canonical `preset.createVariants` tạo nhiều format variants trong một mutation atomic/one-undo, source page unchanged, image aspect/crop independent, safe-area validation trong default checks; GUI batch picker và Export pages ZIP có raster previews/current/selected/all, PNG/JPEG/scale, ordered unique filenames; SDK ZIP data, CLI/MCP render theo page ID. Production evidence pass với selected ZIP/JPEG ZIP hợp lệ, save/reload editable và explicit-page browser/headless export byte-identical. Mục tiếp theo sau C5 là C6 auto layout/constraints hoặc roadmap item kế tiếp sau khi đối chiếu GOAL/BACKLOG.

**C4a · DONE — multi-page frames/thumbnails/reorder.** Implementation `7a9e3e4`/`3ff8ac9`/`484dbdd`, docs/test hardening `ffa9ccf`/`bc3e2c6`, release/deploy `cd10a65`; production App v41 port `4214` recording pass. Sau đó main merge hardening song song #36–#38 và release/deploy production App v42 port `4215` từ `6076403` (alpha.18) với cùng C4a plus collision-resistant IDs/trusted-proxy rate limit/cloud autosync fixes; v42 focused production regression pass và full suite post-integration **146/146** pass. Optional per-page `width`/`height`/`background` overrides inherit document defaults, canonical `page.update`/`page.reorder` hoạt động qua GUI/SDK/CLI/MCP generic, raster thumbnails thật dùng shared Fabric pipeline, mixed-size fit/validation/layout/render/save-reopen đều pass. Mục tiếp theo là C4b format presets.

**C4 · DONE — SVG import/export.** Implementation commits `9ddc938`/`b024e6f`, GUI regression `5276c00`, docs `89f0430`, release/deploy `d937ecc`; production App v40 port `4213` recording pass. Canonical `svg.export`/`svg.import` qua registry, GUI/SDK/CLI/MCP surfaces; full suite final **131/131** pass. Mục tiếp theo là C4a multi-page size/background expansion; fidelity expansion SVG ở #32.

**C3 · DONE — mask, clipping và chỉnh ảnh.** Implementation `846798b`, release/deploy `7337280`; production App v39 port `4212` recording pass. GUI/agent rectangle+ellipse mask, frame-space pan và brightness/contrast; remove mask/reset adjustments giữ crop và khôi phục treatment gốc. Browser regression preview/export/headless exact `0/60000` pixels khác; full suite final **115/115** pass. Mục tiếp theo là C4 SVG import/export; follow-up direct visual pan-drag UX #23.

**C2 · DONE — gradient, viền và bóng.** Implementation `ee4b3cd`, regression `395ad4f`, metadata/polish `12382f9`, release/deploy `2904fca`; production App v38 port `4211` recording pass. Browser regression và production đều có rotated preview/export exact `0/150000` pixels khác; full suite **108/108** pass. Follow-up rich-text #19–#21 và visual gradient editor UX #22.

## Kết quả các đợt trước

- B3 generation provider/quality loop DONE trong commit `04cf8bc`; production App v34 port `4207` deployed và focused recording pass. Offline structural quality loop evaluate→revise/repair→retest tối đa 3 rounds đã có provider interface, mock tests, CLI/GUI/MCP summaries và atomic max-round rollback. Raster visual evaluation là extension [issue #17](https://github.com/and1truong/designboard/issues/17).
- B6/issue #17 raster visual evaluation DONE trong commit `3bea8cd`; production App v35 port `4208` deployed và regression recording pass. CLI `generate --visual` hiện đo raster glyph ink bằng shared Fabric/headless pipeline mà không coupling core.
- Issue #18 raster geometry/contrast extension DONE trong commits `58aad3b`/`77d72ff`; release/deploy commit `5abe290`, production App v36 port `4209` regression recording pass. Rotated/off-artboard glyph overflow và uniform-backing raster contrast đã có regression coverage và deterministic repair.
- B5 GUI regression coverage DONE trong commit `a897029`; follow-up issue #16 DONE trong commit `2586757`. CAPABILITIES hiện 24/24 GUI outcome groups có direct browser/API regression, full suite 79/79 pass. Commit `2586757` cũng fix bug thật Semantic metadata panel collapse khi edit Name và thêm accessible label cho Role select.
- B2 interaction/undo #15 DONE: code/test commit `36aa6b9`, docs/benchmark commit `50af1ec`, production App v32 port `4205` deployed. B2 render parity issue #11 DONE ở App v31 deploy commit `f3537a8`. B2 chỉ còn benchmark môi trường thật/true input latency #13. Vẫn tạm hoãn mở rộng thương mại phase 6.
- B1 command registry/parity DONE đầy đủ: production App v30 port `4203`, deploy commit `fc4a856`, recording evidence pass.
- Phase 5/B4 DONE về nghiệm thu restore: backend `6f1bdf1`, GUI `cc66704`, tests `2bcbf05`, stale-link fixes `dcc1707`/`ac31507`; production App v29 port `4202`, deploy commit `9b9c921`, 57/57 tests pass.
- Các mốc phía dưới ghi phạm vi từng đợt triển khai. Thông tin production là ảnh chụp lịch sử, cần xác minh lại trước khi dùng.

## Môi trường ghi nhận ngày 2027-01-01

- App production: https://wriven-studio--owm78puo.preview.devinapps.com
- Branch local: `main`
- Commit production đang chạy: release alpha.42 component override UX, production App v67/v70 port `4242`; v66 port `4241` stopped sau traffic switch
- Repo remote: https://github.com/and1truong/designboard
- App là Devin App gắn với session quản lý; archive/end session thì app offline cho tới khi session mở lại.






## C8 — DONE · AI visual critique offline/mock

Phạm vi đợt này: critique offline/mock trước, không gọi model ngoài; dùng preview/raster evaluation để phát hiện vấn đề bố cục/text, trả feedback gắn element ID và đề xuất canonical repair commands; kiểm tra lại tối đa 3 rounds; rollback khi không hội tụ; expose qua GUI, CLI và MCP.

### Kết quả code/test

- `design.critique` là canonical read-only core command trong registry số **79**. Nó không mutation, trả structural findings có `elementId`/`otherElementId`, severity, evidence và suggestions dùng command types canonical như `element.update`, `transform.move`, `transform.resize`; viewer share cũng được phép execute read-only command này.
- `src/editor/visualCritique.ts` là service ngoài core với `DesignVisualCritiqueProvider` và `VisualCritiqueEnvironment`. Offline provider mặc định merge structural/raster findings; provider commands được sanitize xuống whitelist `element.update`/`transform.move`/`transform.resize`, dry-run trước transaction thật trong cloned `EditorCore`, retest tối đa 3 rounds và trả original document + `rolledBack:true` khi failure.
- Node environment dùng shared headless Fabric raster evaluator đầy đủ cho overflow/off-artboard/overlap/contrast; browser environment từ alpha.27 evaluate mọi page với per-page dimensions, expanded analysis margin và contrast trên uniform local backing.
- GUI AI critique panel có `Critique design` read-only và `Repair visually`; findings click được để select layer và controls vẫn hiện. Browser regression bắt được bug panel ban đầu biến mất sau selection và đã fix trong `1c4c2cf`.
- CLI thêm `npm run design -- critique <design> [--output] [--preview-output] [--max-rounds] [--dry-run] [--structural]`; output JSON là summary compact không nhúng megabyte preview data URL, có thể ghi PNG preview artifact.
- MCP thêm tool `critique_design(documentPath,maxRounds,apply,outputPath,previewPath)`; persist chỉ khi repair pass và `apply=true`, ghi preview PNG khi được yêu cầu.
- External multimodal/LLM provider cố ý chưa tích hợp vì chưa có quyết định/credentials (#55); không có kết quả model thật trong đợt này.

### Validation local/CI

- `npm run lint` — PASS.
- `npm run build` — PASS.
- `npm run check:bundle` — PASS; initial JS gzip **299,584/300,000 bytes** cho alpha.25, **299,581/300,000 bytes** cho alpha.26 và **299,589/300,000 bytes** cho alpha.27.
- `npm test` — PASS **25/25 files, 214/214 tests** trong **171.84s** cho alpha.25; sau #56/alpha.26 PASS **25/25 files, 214/214 tests** trong **161.84s**; sau #54/alpha.27 PASS **25/25 files, 216/216 tests** trong **162.23s**.
- Focused C8 regression PASS: `designCritique`, `visualCritique`, CLI visual repair và MCP visual repair; browser e2e `critiques and repairs raster text overflow through the GUI with one undo` PASS trong 2.762s.
- Unit rollback coverage chứng minh commands đã apply trong isolated working copy không leak vào original khi không hội tụ; unsafe provider command `document.create` bị reject.
- CLI fixture `WWWWWW` width 100/font 40 repair thành fontSize 15 sau 2 rounds; MCP regression cùng fixture pass và preview artifact là PNG hợp lệ.

### Production/deploy evidence App v49

- Deploy commit `f708cfb`, package/SDK/MCP `1.0.0-alpha.25`; production static `.deploy/v49/dist`, port `4222`; v48 port `4221` stopped sau traffic switch. App URL: https://wriven-studio--owm78puo.preview.devinapps.com
- Production recording chạy trên localhost-backed production server `http://127.0.0.1:4222` vì preview authentication friction; anonymous local persistence, không tạo cloud users/workspaces và không mutate production cloud data.
- SDK production đúng `1.0.0-alpha.25`; registry count **79** và có `design.critique`; `/api/health` HTTP 200.
- Controlled fixture production 300×200 có white locked background và headline `WWWWWW` fontSize 40. `Critique design` trả `TEXT_OVERFLOW` gắn `critique_headline`, 1 error/1 suggested command. Click finding select layer và Critique/Repair controls vẫn visible.
- `Repair visually` pass trong 2 rounds với đúng 1 safe repair command; fontSize **40 → 15**, document/text vẫn editable. Ctrl+Z một lần khôi phục **40**, Ctrl+Y reapply **15**.
- GUI Save + reload production giữ fontSize **15**, content `WWWWWW` và headline selectable/editable.
- Console errors/warnings/page errors/actionable warnings đều **0**; chỉ có verbose Chromium password-field hints.
- Controlled production render parity: production browser export `/home/ubuntu/wriven-v49-browser-export.png` và shared headless CLI render `/home/ubuntu/wriven-v49-headless-render.png` cùng **300×200**, **3874 bytes**, byte-identical (`cmp exit 0`), cùng SHA256 `ffe0ef480bc438843f6a62280a761a8b5425141f64b9dacfae069c7c4a695c0a`.
- Recording `/home/ubuntu/screencasts/rec-a3ca766c-2618-487e-915a-77a644f71b1e/rec-a3ca766c-2618-487e-915a-77a644f71b1e-edited.mp4`, SHA256 `2706eda1fa4ab7bda6ff4cc7896563462ac4f036fd3c9ba6027b8b9923893ba3`.
- Machine results `/home/ubuntu/wriven-v49-critique-results.json`, SHA256 `764c0e92306229e5c990bb271ec11877d522a0bb75b3d4d3faf2384fcd6f2e81`.
- Composite `/home/ubuntu/screenshots/wriven_v49_visual_critique_composite.png`, SHA256 `351a726c39490e2878622e1df87031912730f64c5c230e63cf2a64a5e3b78d91`.

### Production follow-up evidence App v50 · issue #56

- Fix `64df870` giữ `CritiqueSection` là direct child ổn định của properties panel qua cả document/selection branches, nên React không unmount/remount nó khi click finding. Release `59bf084`, alpha.26, production App v50 port `4223`; v49 port `4222` stopped sau traffic switch.
- Focused production recording trên `http://127.0.0.1:4223` pass: sau khi click `TEXT_OVERFLOW/critique_headline`, layer selected và finding count vẫn **1**, target finding + status `Critique found issues` vẫn visible; Repair visually pass 2 rounds/1 command, fontSize **40 → 15**, text vẫn editable.
- Console errors/warnings/page errors **0/0/0**; `/api/health` HTTP 200.
- Recording `/home/ubuntu/screencasts/rec-82ebdd0b-1a63-4a7a-a7c5-758e9efcb8fe/rec-82ebdd0b-1a63-4a7a-a7c5-758e9efcb8fe-edited.mp4`, SHA256 `a4666976294640b4d620dc73c7ac0344c1edbabf5d43f72b92bf644379166260`.
- Machine results `/home/ubuntu/wriven-v50-critique-regression-results.json`, SHA256 `ace19d87317e347ec37e3eabce5fbb1028bbaaafc68dcd332bdc4b5f340347e2`.
- Composite `/home/ubuntu/screenshots/wriven_v50_critique_regression_composite.png`, SHA256 `4a5aeb9e5233f09128011b10ec756f93d4047daa04535c425dfeacad1176b120`.
- Issue [#56](https://github.com/and1truong/designboard/issues/56) đã đóng kèm evidence.

### Production follow-up evidence App v51 · issue #54

- Implementation `79709d2` mở browser raster critique khỏi active-page-only: evaluator loop qua mọi page, resolve `getPageFrame` cho mixed sizes, render expanded transparent full-page canvas riêng theo page, đo overflow/overlap/contrast và attach `pageId` vào metrics/details. Fix convergence trong cùng commit: khi raster contrast đã evaluate cho một text, structural artboard-only `LOW_CONTRAST` không còn override kết quả raster, tránh oscillation light/dark trên backing không phải role `background`.
- Regression mới: browser e2e repair low-contrast text trên non-active mixed-size page PASS trong 2.581s; unit regression chứng minh evaluated raster contrast supersede structural false positive. Release/deploy `4cc9d1f`, alpha.27, production App v51 port `4224`; v50 port `4223` stopped sau traffic switch.
- Focused production recording trên `http://127.0.0.1:4224` pass: SDK `1.0.0-alpha.27`, registry 79 commands; GUI fixture 300×200 page 1 + mixed-size 400×300 page 2, full-page dark decoration rectangle và low-contrast text trên page 2 trong khi page 1 active. `Repair visually` pass trong 2 rounds/1 command; inactive-page text đổi exact `#202020 → #F8FAFC`, active page vẫn `page_1`.
- Undo/redo pass: Ctrl+Z khôi phục `#202020`, Ctrl+Y reapply `#F8FAFC`; GUI save/reload giữ repaired editable text. Console errors/warnings/page errors **0/0/0**; `/api/health` HTTP 200.
- Controlled production render parity explicit `page_contrast`: production browser export `/home/ubuntu/wriven-v51-controlled-browser.png` và shared headless CLI `/home/ubuntu/wriven-v51-controlled-headless.png` byte-identical (`cmp exit 0`), cùng SHA256 `3333fbdae726d6a40fa6741ef5b80194c599281244143cc4dd1647570b937d03`.
- Recording `/home/ubuntu/screencasts/rec-679842c5-c50e-4312-8ae0-ec6ffc5e1689/rec-679842c5-c50e-4312-8ae0-ec6ffc5e1689-edited.mp4`, SHA256 `15a6c7c23200e73d489178fe4348f00eca4ecacb6da23dd623e4a6468f4a3c48`.
- Machine results `/home/ubuntu/wriven-v51-multipage-critique-results.json`, SHA256 `c3ad136cd3bbde984bcf7d5bc3bd197f31c3eaa5c7aabf3659916e1f9247ec63`; composite `/home/ubuntu/screenshots/wriven_v51_multipage_contrast_composite.png`, SHA256 `d932848b28237a2e37ad990959b5ebd9f3f678718a7e68a8d7c9b90d074d54b4`.
- Issue [#54](https://github.com/and1truong/designboard/issues/54) đã đóng kèm evidence. Non-blocking `OVERLAPPING_ELEMENTS` warning vẫn hiện khi full-page backing cố ý overlap text; warnings không fail visual critique.

### Production follow-up evidence App v52 · issue #39

- Implementation `69db417`, release/deploy `0fe6fd3`, alpha.28, production App v52 port `4225`; v51 port `4224` stopped sau traffic switch. Validation popover giờ phân biệt clean valid, warning-only valid và error states: warning-only title exact `Document hợp lệ — có 1 cảnh báo`, clean title `Document hợp lệ`, clean copy nói rõ không có lỗi/cảnh báo validation.
- Browser regression mới trong mixed-size OUT_OF_BOUNDS fixture PASS trong 5.487s; full suite alpha.28 PASS **25/25 files, 216/216 tests** trong **173.07s**; bundle budget **299,661/300,000 bytes**.
- Production recording trên `http://127.0.0.1:4225` pass: SDK `1.0.0-alpha.28`; warning-only rectangle fixture hiện exact title + row `OUT_OF_BOUNDS`, clean replacement document hiện plain valid title/copy và preview image. Console errors/warnings/page errors **0/0/0**; `/api/health` HTTP 200.
- Recording `/home/ubuntu/screencasts/rec-04c58f2f-ce68-4980-a3e1-97566a46a243/rec-04c58f2f-ce68-4980-a3e1-97566a46a243-edited.mp4`, SHA256 `47ee0f521e1c98f9bf685b88a1970531b64373c13e3f6678c69dc28881c2da8e`.
- Machine results `/home/ubuntu/wriven-v52-validation-results.json`, SHA256 `28f999cfad2176b66991499e6819c84c56c3870e838230129889799e3184955e`; composite `/home/ubuntu/screenshots/wriven_v52_validation_composite.png`, SHA256 `bca309a5faa1edeba8712b1fefc6eb1ff4b9a987e1c69f48f30825da199e87c2`.
- Issue [#39](https://github.com/and1truong/designboard/issues/39) đã đóng kèm evidence.

### Production follow-up evidence App v53 · issue #41

- Implementation `1ec2d05`, release/deploy `23ee42e`, alpha.29, production App v53 port `4226`; v52 port `4225` stopped sau traffic switch. Compact cloud design rows giữ layout ellipsized nhưng metadata `<small>` có native `title` chứa exact full workspace/role/revision/timestamp.
- Browser regression dùng workspace dài `Launch Team With A Very Long Workspace Name` và assert tooltip chứa full workspace + `owner` + `r1`; focused regression PASS trong 7.63s. Full suite alpha.29 PASS **25/25 files, 216/216 tests** trong **168.89s**; bundle budget **299,664/300,000 bytes**.
- Production recording trên `http://127.0.0.1:4226` pass: SDK `1.0.0-alpha.29`; disposable long workspace/design tạo qua visible cloud UI, compact row vẫn ellipsized (`clientWidth=112`, `scrollWidth=590`, row height 46px), exact title đầy đủ, hover OS hiện native tooltip rõ metadata. Console errors/warnings/page errors **0/0/0**; `/api/health` HTTP 200.
- Cleanup: disposable cloud design và workspace đã xóa qua UI; ba disposable test accounts còn lại vì product chưa có account deletion UI nhưng không còn workspace/design.
- Recording `/home/ubuntu/screencasts/rec-1cad6bf1-6712-4afb-bec8-510c2b1c98a6/rec-1cad6bf1-6712-4afb-bec8-510c2b1c98a6-edited.mp4`, SHA256 `a1cb6190ebd190f81e01697d64ee774c2369c409528f03b8aee605c5d7b11c40`.
- Machine results `/home/ubuntu/wriven-v53-cloud-tooltip-results.json`, SHA256 `b01d4253a1a6e241c9e6dbab16886603ebc296a5f6b939083a47d6a8f0e6af3f`; composite `/home/ubuntu/screenshots/wriven_v53_cloud_tooltip_composite.png`, SHA256 `3b4715b59d3d3b9bf1a4928ec2132e2f3b1e81f7d2798d1ff48b2e8838eb55e0`.
- Issue [#41](https://github.com/and1truong/designboard/issues/41) đã đóng kèm evidence.

### Production follow-up evidence App v54 · issue #21

- Implementation `bbf9c50`, release/deploy `2e7e597`, alpha.30, production App v54 port `4227`; v53 port `4226` stopped sau traffic switch. `style.copy` rich-text semantics đã được define: semantic `styleRanges` scale proportional theo canonical UTF-16 offsets khi source/target content length khác nhau; equal lengths giữ exact offsets, empty source/target không nhận ranges.
- Registry/generated `CAPABILITY_MATRIX.md` và NOTES đã ghi semantics này. Unit/core regression cover proportional scaling + empty target; CLI generic transaction regression cover agent surface; browser GUI regression dùng layer selection + Copy/Paste style thật.
- Focused validation: unit/CLI **14/14 tests pass** trong 18.23s; browser GUI regression PASS trong 3.545s. Full suite alpha.30 PASS **25/25 files, 217/217 tests** trong **166.88s**; bundle budget **299,805/300,000 bytes**.
- Production recording trên `http://127.0.0.1:4227` pass: SDK `1.0.0-alpha.30`; source `abcdef` range 2–4 copied qua GUI thành target `wxyz` range exact 1–3 bold `#EC4899`; target vẫn editable; canvas exact `#EC4899` pixel count right half **0 → 2752**; undo xóa copied ranges, redo restore exact range. Console errors/warnings/page errors **0/0/0**; `/api/health` HTTP 200.
- Recording `/home/ubuntu/screencasts/rec-484b0bc4-6fe5-4cfa-95ce-fe11e82a3e00/rec-484b0bc4-6fe5-4cfa-95ce-fe11e82a3e00-edited.mp4`, SHA256 `c5ab3bed83d9a28741235db01ad180bba04c3393f89b994512d787a80d0c9757`.
- Machine results `/home/ubuntu/wriven-v54-stylecopy-results.json`, SHA256 `75500b0d5cfbe30c5082ae706f1d483d0433482b391832ed1cc004125dbdcf96`; composite `/home/ubuntu/screenshots/wriven_v54_stylecopy_composite.png`, SHA256 `f5f0d4646c5283be0f1010b22d791096cb60db94400b8dd67df30973256ca6e7`.
- Issue [#21](https://github.com/and1truong/designboard/issues/21) đã đóng kèm evidence. Scope cố ý là UTF-16 proportional scaling, không phải grapheme-aware semantic mapping.

### Production follow-up evidence App v56 · issue #20

- Implementation `3477ab1`, bundle/stale-selection hardening `5385a89`, CLI coverage `ba172d7`, release/deploy `9bd66eb`, alpha.31. Production App v56 port `4229`; v55 port `4228` stopped sau traffic switch. App v55 ban đầu là deployment mismatch vì dist được copy trước rebuild version bump nên SDK vẫn alpha.30; production evidence bắt đúng lỗi này và v56 là corrected rebuild đúng alpha.31.
- Properties panel hiện có **Selected text range** controls cho font family, font size và color của rich-text selection: preset controls giữ focus trong canvas editing session, còn custom inputs finish editing rồi apply canonical `text.format` vào last valid UTF-16 selection. Selection snapshot có content guard để tránh format sai offset sau khi text đã thay đổi.
- Viewport/Fabric được lazy-split khỏi initial bundle để giữ performance budget. Full suite trước release PASS **25/25 files, 218/218 tests** trong **189.71s**; lint/build pass; initial JS gzip **200,243/300,000 bytes**.
- Focused browser regressions rich-text PASS **2/2** trong 8.80s. CLI generic transaction regression cover `text.format` với `fontFamily/fontSize/fontWeight/color` và `style.copy` propagation của cả bốn fields.
- Corrected production recording trên `http://127.0.0.1:4229` pass: SDK exact `1.0.0-alpha.31`; GUI canvas selection `Việt` UTF-16 0–4 dùng presets thành Georgia/32/`#EC4899`; undo xóa combined formatting và redo restore exact. Custom GUI inputs format `đẹp` 9–12 thành Courier New/28/`#2563EB`. Canonical API `text.format` format `Nam` 5–8 thành Arial/22/`#10B981`. Text vẫn editable, PNG export nonblank, console errors/warnings/page errors **0/0/0**, `/api/health` HTTP 200.
- Recording `/home/ubuntu/screencasts/rec-370942c0-8b71-49a3-8927-1bf3cebf6c14/rec-370942c0-8b71-49a3-8927-1bf3cebf6c14-edited.mp4`, SHA256 `dd68cdfdcb5b2fb010322acd07e5703e6e33d8f57aef51d827be1174b0ffd6cc`.
- Machine results `/home/ubuntu/wriven-v56-richtext-results.json`, SHA256 `53e2cb96e95083c5799d8107b804ae3c8540f174e083999d4af5f142edab214f`; composite `/home/ubuntu/screenshots/wriven_v56_richtext_composite.png`, SHA256 `f41fb2d929d8bd78e3d5a3e103d259bba2855c6b28bd6cb25da604b6eb8db64c`.
- Issue [#20](https://github.com/and1truong/designboard/issues/20) đã đóng kèm evidence. Production evidence dùng whole-word double-click selection; manual Unicode caret-drag vẫn được cover bởi browser keyboard-range regression nhưng chưa re-record riêng.

### Production follow-up evidence App v57 · issue #19

- Implementation `443c438`, release/deploy `c3da3e3`, alpha.32, production App v57 port `4230`; v56 port `4229` stopped sau traffic switch. Canonical rich-text normalization chuyển từ per-character expansion O(content length × input range count) sang interval sweep theo từng style key; input bounds hiện hữu được xác nhận là 20.000 UTF-16 characters và 500 style ranges/text qua `DOCUMENT_COMPLEXITY_LIMITS` + write-path validation.
- Semantics được giữ cho meaningful ranges: deterministic pseudo-random regression so implementation mới với expanded reference model 500 cases; overlapping independent keys resume đúng priority sau khi range cao hơn kết thúc. Empty `{}` style objects không có visual semantics nên canonicalize away; production cũng xác nhận điều này.
- `npm run bench:richtext` PASS: 20k chars/500 ranges, medians normalize overlapping **1.40ms**, normalize fragmented **1.06ms**, apply **30.07ms**, adjust-edit **4.75ms**. Baseline cùng fixture trước implementation là normalize **7,622.03ms** và apply **7,246.00ms**; benchmark script fail nếu normalize >500ms hoặc apply/adjust >250ms. Chi tiết ở [BENCHMARKS](BENCHMARKS.md).
- Full validation alpha.32: `npm run lint` PASS, `npm run build` PASS, initial JS gzip **200,812/300,000 bytes**, `npm test -- --reporter=dot` PASS **26/26 files, 220/220 tests** trong **189.44s**.
- Production recording trên localhost-backed production `http://127.0.0.1:4230` pass: SDK exact `1.0.0-alpha.32`, registry **79** commands, `/api/health` HTTP 200. Raw overlapping ranges `0–10` weight400/red, `4–12` weight700, `8–16` blue/italic canonicalize exact thành bốn ranges split tại 4/8/12; empty `{}` range bị loại; canvas hiện đúng red normal/bold, blue bold-italic overlap và blue italic tail.
- Production `text.format` underline UTF-16 `14–17` hoàn thành **2.5ms**, tạo exact sáu canonical ranges; GUI undo/redo restore/reapply exact; GUI save **12ms** + reload persist cả sáu ranges và text vẫn editable.
- Atomic input-bound evidence: `element.create` với 20.001 chars fail trong **2.2ms** với `DOCUMENT_TEXT_TOO_LONG`, document JSON unchanged và không tạo `huge_text`. Console errors/warnings/page errors **0/0/0**.
- Recording `/home/ubuntu/screencasts/rec-12bab841-fd0c-4a10-8bce-9157a6fcbf29/rec-12bab841-fd0c-4a10-8bce-9157a6fcbf29-edited.mp4`, SHA256 `e25101be32fc032ea499b6e6ad567fb9427e0c993a148da13bfe2ea925097cc1`.
- Machine results `/home/ubuntu/wriven-v57-normalization-results.json`, SHA256 `682ee615301d59e89bf4f4aaad7acd819cba29fe44c6c9485213b628a61c4864`; composite `/home/ubuntu/screenshots/wriven_v57_normalization_composite.png`, SHA256 `892b2ac7af11ed4017f1556d437895f9d596a05eaac6f82d1ff9758ed8eeac9d`.
- Issue [#19](https://github.com/and1truong/designboard/issues/19) đã đóng kèm evidence. Benchmark đo normalization/editing, không đo Fabric glyph layout/paint của 20k glyphs; large-render performance chưa phải scope ticket này.

### Giới hạn/chưa nghiệm thu trong phạm vi này

- Chưa có external multimodal/LLM critique vì chưa có provider decision/credentials (#55); offline provider là mock/deterministic theo đúng scope C8.
- Critique hiện tập trung text overflow/contrast/overlap/bounds/asset/validation; chưa phải full aesthetic/composition scoring.
- Production recording không exercise public preview auth hay cloud collaboration.

## C7 — DONE · components và design tokens

Phạm vi đợt này: reusable design tokens và linked component instances trong khi vẫn giữ flat editable document model; token màu/kiểu chữ, master propagation với per-instance overrides, detach nguyên instance và undo, GUI ↔ SDK/CLI/MCP parity, save/reopen, legacy compatibility và controlled browser/headless render regression.

### Kết quả code/test

- Schema mới có top-level `tokens` (color/textStyle, tối đa 200) và `components` (hidden master definitions, tối đa 100; mỗi definition tối đa 200 nodes). Instance vẫn là flat elements có `componentId`, `componentNodeId`, `componentInstanceId` và optional `componentOverrides`; token references gồm `fillTokenId`, `strokeTokenId`, `colorTokenId`, `textStyleTokenId`.
- Derived patch order deterministic là design tokens → component propagation → auto-layout solver trong cùng mutation/transaction. Direct concrete edit unlink token reference tương ứng; direct instance edit đánh dấu propagated field trong `componentOverrides`. `x/y` cố ý không propagate vì là placement của instance.
- Component definitions có thể chứa auto-layout structure khi layout và toàn bộ children được chọn cùng lúc; instantiate/copy/page duplication remap element IDs, group IDs, layout child references và component instance IDs. Nested component instances bị schema reject và là follow-up #53.
- Registry hiện **78 commands**. Tám canonical commands mới `token.upsert`, `token.apply`, `token.clear`, `token.delete`, `component.create`, `component.instantiate`, `component.updateNode`, `component.detach` có zod/JSON schema/examples, GUI direct evidence, SDK/CLI/MCP generic evidence và regression evidence; `CAPABILITY_MATRIX.md` regenerated.
- GUI `PropertiesPanel` có Design system section: create/edit/delete color/text-style tokens, apply token theo fill/stroke/color/text style, create/instantiate component, edit master content/paint/typography và detach instance. `Sidebar` được lazy-load cùng `PropertiesPanel` để giữ initial JS gzip dưới budget.
- SVG export vẫn materialize concrete editable layers và warning khi mất component/token metadata; metadata roundtrip là #50.
- Hardening `017b43e`: component master nodes giờ được tính vào shared 1000-materialized-element complexity budget, text/style-range limits cũng scan master nodes; hidden master image asset/crop references được validate, master nodes không được gán `pageId`; master bounds refresh sau `component.updateNode` để instantiate/future placement không dùng stale bbox.

### Validation local/CI

- `npm run lint` — PASS.
- `npm run build` — PASS.
- `npx tsx scripts/checkBundleBudget.ts` — PASS, initial JS gzip **298,306/300,000 bytes**.
- `npm test -- --reporter=dot` — PASS **23/23 files, 205/205 tests** trong **162.97s** sau hardening cuối.
- Focused hardening regression `npx vitest run tests/unit/documentComplexity.test.ts tests/unit/designSystem.test.ts` — PASS **14/14**.
- Browser C7 regression đã cover token/component GUI, detach undo, save/reload, SDK transaction parity và browser/headless PNG comparison `changed=0` cho document 700×500.

### Production/deploy evidence App v48

- Deploy commit `07fead5`, package/SDK/MCP `1.0.0-alpha.24`; production static `.deploy/v48/dist`, port `4221`; v47 port `4220` stopped sau traffic switch. App URL: https://wriven-studio--owm78puo.preview.devinapps.com
- Production recording pass trên localhost-backed production server `http://127.0.0.1:4221` dùng đúng production static bundle. Console errors/warnings/page errors/actionable warnings đều **0**.
- GUI evidence pass: tạo color/text-style tokens, apply Fill/Text style token, create component từ background+label, instantiate second copy; token color propagation `#6366F1 → #ef4444` vào cả hai instances, token font-size propagation `32 → 44px` vào cả hai labels.
- Override evidence pass: direct copied-background fill edit `#f59e0b` unlink `fillTokenId` và ghi overrides `fill`/`fillTokenId`; master fill propagation `#10b981` đổi first instance nhưng giữ copied override. Master content edit `Giảm giá đặc biệt` propagate vào cả hai labels.
- Detach/undo evidence pass: detach xóa metadata component khỏi cả copied rectangle/text; Ctrl+Z re-link nguyên instance với cùng component/instance metadata và override vẫn còn.
- Save/reload evidence pass: tokens, hidden component definition, cả linked instances, overrides, positions và Vietnamese content đều giữ editable; component instance controls/override count vẫn xuất hiện sau reload.
- Agent parity evidence pass: transaction `token.upsert` tạo `agent_color_token`/`#0EA5E9` và `component.instantiate` tạo third linked instance; generated nodes là editable elements và SDK `element.update` move generated label `x=230 → 235`.
- Controlled production render evidence: controlled headless-browser export và shared headless CLI render cùng dimensions **500×650**, nonblank, byte-identical; cả hai SHA256 `1c040252cd0ecfcdd235f5a015bc6d0abee1df79241e80d503c2690ac1b9da68`, `cmp exit 0`, ImageMagick AE **0**.
- Recording `/home/ubuntu/screencasts/rec-de327458-9851-49e6-9e02-c9302e65c27f/rec-de327458-9851-49e6-9e02-c9302e65c27f-edited.mp4`, SHA256 `8d1482abfe99ccbf88798029492969157afcfb3822e56abed863a400172cb3c8`.
- Machine results `/home/ubuntu/wriven-v48-design-system-results.json`, SHA256 `f124257ebe47d94df93652790be88a883fa6971f593be41a48ae3955591703d6`.
- Composite `/home/ubuntu/screenshots/wriven_v48_design_system_composite.png`, SHA256 `ac96c537cb027ecd436a59a91e59883b336140f0d56fab0d0c4b911036cae2db`.

### Giới hạn/chưa nghiệm thu trong phạm vi này

- SVG component/token metadata roundtrip chưa implement (#50); export hiện concrete-only có warnings.
- Override reset/reconcile UX chưa implement (#51); master positional propagation semantics chưa implement (#52); nested component instances/lifecycle management chưa implement (#53).
- Production recording không test cloud auth/sync; dùng local save/reload trên production server. SVG export warnings không nằm trong workflow recording này, nhưng có unit regression.
- Native OS color picker interaction không được manually exercise; input change được drive qua real React color controls.
- Headed Chromium raster vẫn có caveat môi trường #43; controlled production comparison dùng headless-browser export vs shared headless CLI và exact.

## C6 — DONE · auto layout và constraints

Phạm vi đợt này: bố trí ngang/dọc bằng persistent auto-layout frame; padding, gap, justify và neo cross-axis; fixed/fill main-axis sizing; đổi khung sang portrait và thay tiêu đề dài; vị trí deterministic cùng báo tràn; GUI ↔ SDK/CLI/MCP parity; undo/redo, save/reopen, legacy compatibility và browser/headless render regression.

### Kết quả code/test

- Schema mới thêm element type `layout` trong flat element list: `direction`, per-side `padding`, `gap`, `justify`, `align`, ordered `children` `{id,mainAxis,crossAxis}`, frame fill/stroke opacity. Child vẫn là element độc lập cùng page; validate reject self/missing/duplicate ownership/nested/cross-page references.
- Solver core-safe trong `src/editor/models/autoLayout.ts` xếp fixed/fill children theo main axis, fill chia phần còn lại với minimum 1px, hỗ trợ justify start/center/end/space-between và cross-axis start/center/end/stretch. `align` là default anchor; per-child `crossAxis` override.
- Solver chạy trong `execute`, `transaction`, constructor và `replaceDocument` trước validation/emission; resize frame, content/property edits và reflow nằm trong cùng mutation/transaction nên undo/redo atomic.
- Registry hiện 70 commands. Năm canonical commands mới `layout.apply`, `layout.setChildren`, `layout.addChild`, `layout.removeChild`, `layout.updateChild` có zod/JSON schema/examples, GUI direct evidence, SDK/CLI/MCP generic evidence và test evidence; `CAPABILITY_MATRIX.md` regenerated.
- Validation default có `auto-layout-overflow`; `AUTO_LAYOUT_OVERFLOW` warning gắn `elementId`, `otherElementId`, `overflowPx`. Overlap validation skip layout frame với chính child của nó để tránh false positive.
- GUI Properties có Auto layout cho multi-selection, thêm children vào existing layout, direction/gap/padding/justify/align/frame paint controls, per-child fixed/fill + anchor + remove và up/down ordering dùng canonical `layout.setChildren`. Frame mặc định transparent để wrap selection không đổi visual artwork.
- Fabric renderer vẽ layout frame bằng Rect stroke-uniform phía sau children. SVG export hiện skip persistent layout metadata với warning nhưng children vẫn export/import editable; roundtrip metadata là #47.
- Copy/paste, page duplication/format duplication và bulk generation remap ordered child IDs; direct `element.duplicate` của layout hiện copy frame rỗng và recursive semantics là #48. Reference remapping có unit regression trong `8bd2b14`.
- `PropertiesPanel` lazy-loaded để initial JS gzip ở **296,046/300,000 bytes** sau khi thêm C6.
- Backward compatibility: legacy elements thiếu `pageId` vẫn được migration fallback active/first page trong `validateDocument`; tài liệu cũ không có layout vẫn mở qua regression hiện hữu.

### Validation

- `npm run lint -- --quiet` PASS.
- `npm run check:bundle` PASS; build production PASS và initial JS gzip **296,046/300,000 bytes**.
- `npm test -- --reporter=dot` PASS **193/193 tests** trên 22 files trong 154.81s.
- Focused SVG auto-layout subset test PASS **16/16**; frame metadata không export, warning explicit, children vẫn import editable.
- Browser regression C6 PASS cho GUI multi-select/create, direction/padding/gap, resize portrait, fill/stretch/end anchors, reorder up/down, remove/re-add, undo/redo, long Vietnamese title + visible validation popover, agent transaction, save/reload và browser/headless render parity.
- CLI/MCP generic transaction fixtures PASS cho cả 5 canonical layout commands; bulk generation regression PASS cho remap child IDs độc lập trên từng page.

### Production evidence App v47

- Production App v47 port `4220` deployed từ commit `8bd2b14`; v46 port `4219` đã stop sau traffic switch. App URL: https://wriven-studio--owm78puo.preview.devinapps.com
- Localhost-backed production regression dùng đúng static bundle `.deploy/v47/dist`: SDK exact `1.0.0-alpha.23`; runtime registry exact 70 commands. Console errors/page errors/actionable warnings = 0; một raw Chromium Canvas2D warning là noise do harness đo pixel bằng `getImageData`.
- Recording pass `/home/ubuntu/screencasts/rec-4d478d3a-ae25-4369-b212-69f9be60bbe3/rec-4d478d3a-ae25-4369-b212-69f9be60bbe3-edited.mp4`, SHA256 `0acee61847eadf64c7c6af8db00557ebc2e1eb1b636f4ec1145df544adfb4fd9`; machine results `/home/ubuntu/wriven-v47-auto-layout-results.json`, SHA256 `cc5e5cc6d88b2e3068a491735388062eeb4a7e094d8670891822ac173cbaf2bf`.
- GUI evidence: 3 layers multi-select qua Layers panel → Auto layout tạo frame behind children `x=30,y=40,width=280,height=242`, padding 20/gap 12, order `title_text,body_text,cta_rect`; frame fill/stroke opacity 0 và CTA vẫn visible.
- GUI constraint evidence: direction horizontal/vertical, Gap và padding edit, frame resize `300×500`, title stretch width 250 tại x=60, body fill height 310 tại `x=70,y=132` với cross-axis end, CTA final y=466.
- Ordering/removal evidence: up/down ordering đổi `title,body,cta` ↔ `title,cta,body` và undo/redo exact; remove body không delete element, body vẫn edit X độc lập, chọn layout+body → Auto layout re-add qua `layout.addChild`, undo/redo exact.
- Long-title evidence: title tiếng Việt dài persist exact và visible validation popover hiện `TEXT_OVERFLOW Title may overflow vertically by 298px`; positions vẫn coherent/stable.
- Agent evidence: cả 5 canonical commands chạy qua `window.wrivenStudio.transaction/execute`, gồm object entries fixed/fill/crossAxis; final order `agent_body,agent_badge,agent_title`, removed `agent_cta` vẫn là independent element, undo/redo exact.
- Save/reload evidence: hai layout elements, constraints, positions, Vietnamese content, ordering và independent children persist exact; sau reload GUI Gap edit `24→25` thành công và undo restore 24.
- Controlled production render parity: explicit auto-layout page headless-browser export vs shared headless CLI byte-identical, cùng SHA256 `3b35859f099326cbdd8e7f2c76c839f449f412a9b56f972629dbb5d8df3f1d6e`, AE 0, dimensions 500×650; artifacts `/home/ubuntu/wriven-v47-layout-controlled.png`, `/home/ubuntu/wriven-v47-auto-layout-headless.png`.
- Composite evidence `/home/ubuntu/screenshots/wriven_v47_auto_layout_composite.png`, SHA256 `4f3f014b6097584d3492e7480eb2707b3313fc35f220eb039e26aa3a0baa52f3`; validation screenshot `/home/ubuntu/screenshots/wriven_v47_validation_popover.png`.

### Giới hạn/tickets

- Nested auto-layout containers intentionally rejected; follow-up [issue #45](https://github.com/and1truong/designboard/issues/45).
- Direct canvas drag/reorder/layout handles chưa có; follow-up [issue #46](https://github.com/and1truong/designboard/issues/46).
- SVG export/import chưa roundtrip persistent layout metadata; follow-up [issue #47](https://github.com/and1truong/designboard/issues/47).
- Recursive duplication semantics cho layout+children chưa chốt; follow-up [issue #48](https://github.com/and1truong/designboard/issues/48).
- Grouped members hiện được xem là flat independent children; atomic group-as-child semantics/validation là [issue #49](https://github.com/and1truong/designboard/issues/49).
- Horizontal direction trong fixed-size frame không tự grow frame; child fixed có thể overflow và solver/validation báo thay vì resize container. Long text cũng giữ semantic height fixed nên overlap được báo `TEXT_OVERFLOW`; đây là semantics đã nghiệm thu, không phải auto-measure text layout.
- Visible headed-browser export vẫn khác headless AE 12,892 do raster/font-antialiasing environment đã track ở #43; controlled headless-vs-headless byte-identical là parity gate có ý nghĩa.
- Cloud auth/sync không cần cho evidence C6 này; local save/reload pass.

## C5 — DONE · vector và Bézier

Phạm vi đợt này: semantic vector element có các node normalized trong khung element; mỗi node có incoming/outgoing Bézier handle offsets; commands canonical cho thêm/di chuyển/xóa node, chỉnh handles và đóng/mở đường; GUI numeric node editor mở từ Properties cùng vector insertion tool; Fabric/SVG render geometry nhất quán; export→import SVG giữ editable vector.

Quyết định thiết kế: node positions lưu normalized `0..1` theo width/height để resize object scale hình học nhất quán; handles là offsets normalized theo width/height tương ứng và có thể nằm ngoài khung node. MVP GUI chỉnh node/handle bằng numeric modal thay vì direct canvas pen/handle editing; direct visual manipulation đã ticket hóa ở #44.

### Kết quả code/test

- Implementation chính `7c9b700`; merge remote mutation-validation hardening `ac6a031`; whitelist semantic vector patch trong `34c31c1`; giữ incoming control của explicit SVG closing cubic trong `38cee46`; release alpha.22 `a3ad770`.
- Document schema có `vector` element: `points` 2–200 nodes, mỗi node `x/y` normalized 0–1 và optional `inX/inY/outX/outY` offsets clamped -2..2, `closed`, solid fill/gradient fallback và stroke metadata. `element.create` vector mặc định là closed curved triangle editable.
- Registry hiện 65 commands. Năm canonical commands vector đều có zod/JSON schema/example, GUI direct evidence trong `VectorNodeDialog`, SDK/CLI/MCP generic evidence và test evidence; `CAPABILITY_MATRIX.md` regenerated.
- GUI có Vector sidebar tool + shortcut `P`; chọn vector hiện closed checkbox và button `Edit vector nodes`. Lazy `VectorNodeDialog` hỗ trợ chọn node, Node X/Y, enable/edit incoming/outgoing handles, Add/Delete node và Closed path. Mỗi thao tác là một core mutation riêng nên undo/redo từng bước.
- Renderer dùng fixed-size Fabric `Group` chứa `Path` frame-space; path center được đặt theo `pathOffset - frame/2` để handles/curve vượt node bbox vẫn giữ đúng semantic frame. `strokeUniform: true` tránh stroke bị scale che fill. Browser regression có pixel probe fill chính xác và chứng minh negative handle vẽ lên phía trên frame y.
- SVG export dùng absolute scene `M/L/C/Z` cubic path và embed metadata `data-wriven-vector/x/y/width/height/fill/closed/points`; import metadata round-trip exact editable points. Fallback parser hỗ trợ absolute/relative M/L/C/Z, rejects/warns H/V/Q/S/T/A, nhiều subpath và unsupported input theo subset; explicit closing cubic endpoint transfer incoming control về start node.
- Advanced cloud/share/collaboration panels được lazy-load trong `AdvancedPanels` để giữ initial gzip dưới budget sau khi thêm vector core/parser. Đây là packaging optimization, không đổi workflow.

### Validation

- `npm run lint` PASS.
- `npm run build` PASS.
- `npx tsx scripts/checkBundleBudget.ts` PASS: initial JS gzip **298,733/300,000 bytes**; lazy chunks gồm AdvancedPanels, VectorNodeDialog, FormatPresetDialog, variant/export ZIP dialogs/services.
- `npm test -- --reporter=dot` PASS **180/180 tests** trên 21 files trong 150.50s trước copy helper-text cuối; sau copy helper-text/source polish, focused vector browser regression PASS lại và lint/build/budget PASS.
- Focused vector browser regression PASS: GUI insert/render pixel fill, numeric move/handle/add/delete/open-close, undo/redo từng operation, SVG export→import exact editable geometry và browser/headless render parity trong fixture.
- Focused combined registry/core/CLI/MCP/vector/SVG tests PASS; unit vector coverage gồm serialization, exact path data, undo/redo từng operation, atomic invalid operations, exact metadata roundtrip và generic M/L/C/Z fallback.
- Manual controlled CLI render production fixture PASS: `npx tsx src/cli/design.ts render /home/ubuntu/wriven-v46-controlled-vector-document.json --output /home/ubuntu/wriven-v46-controlled-vector-headless.png --page-id page_1`.

### Production evidence App v46

- Production App v46 port `4219` deployed từ commit `a3ad770`; v45 port `4218` đã stop sau traffic switch. App URL: https://wriven-studio--owm78puo.preview.devinapps.com
- Localhost-backed production regression dùng đúng static bundle `.deploy/v46/dist`: SDK exact `1.0.0-alpha.22`; console errors/warnings/page errors = 0 (chỉ verbose Chromium password hints). Cloud sync không cần cho evidence này; local save/reload pass.
- Recording pass `/home/ubuntu/screencasts/rec-a7662400-2fa2-4792-a9e6-62d21caf238a/rec-a7662400-2fa2-4792-a9e6-62d21caf238a-edited.mp4`, SHA256 `452de104f1ce4da45dbf7ac3814f3a67c8040469a6799b54faac7fdedfd20d26`; machine results `/home/ubuntu/wriven-v46-vector-results.json`, SHA256 `45bc49c8060f0318a17d3b97ee73cff8e173b2c0c6c4734df8259e0d018ca404`.
- GUI evidence: Vector tool insert visible vector với 59,698 purple pixels; numeric dialog move node X/Y, enable/edit Bézier handle, add node `3→4`, delete node `4→3`, closed off/on; undo/redo từng mutation khớp exact state. Final GUI vector closed=true, 4 nodes, first node `{x:0.2,y:0.1,inX:-0.18,inY:-0.12,outX:0.16,outY:0}` và inserted node `{x:0.38,y:0.28}`.
- SVG evidence: exported SVG có `data-wriven-vector="true"` + embedded normalized points, SHA256 `028e4cbea1bcee178be37545a67d8784e06877e57971b2fd862557655a1bfbae`; reimport qua GUI không warning và giữ exact points/closed/frame `x=663,y=491,width=240,height=180`, fill `#8B5CF6`, stroke `#4F46E5`, strokeWidth 3.
- Agent evidence: runtime registry exposes all 5 vector commands; `element.create`, `vector.addNode`, `vector.moveNode`, `vector.setNodeHandles`, `vector.setClosed`, `vector.deleteNode` đều execute thành công và final geometry exact `[{x:0.1,y:0.2},{x:1,y:0.2},{x:0.8,y:1}]`, closed=true.
- Save/reload evidence: cả original GUI vector, SVG-reimported vector và agent vector persist exact; imported vector reopen được `Edit vector nodes` với nodes/handles đúng. Một automated layer-row click của harness chạm row action thay vì label, nhưng cùng visible row được click lại và editor mở đúng; không thấy product bug.
- Controlled production render parity: vector-only explicit page, cả browser export và CLI headless render trong headless Chromium byte-identical exact. Browser/headless cùng SHA256 `116efadd3f61e3b2ae9ebbc9e771826290dea809a48b73abc88e2863ad2d99e3`, 17,830 bytes, 500×400, AE 0; artifacts `/home/ubuntu/wriven-v46-controlled-vector-browser.png`, `/home/ubuntu/wriven-v46-controlled-vector-headless.png`, `/home/ubuntu/wriven-v46-controlled-render-parity-results.json`.
- Recording-agent full-page comparison có mismatch AE 5,989 chủ yếu quanh starter-template text rasterization trong headed visible browser; straight-edged agent vector crop AE 0, curved-vector crop residual nhỏ AE 139/inner 41. Controlled headless/headless vector comparison byte-identical, nên residual này được ghi nhận là environment/headed raster caveat đã ticket ở #43, không phải vector command/geometry failure.
- Composite evidence `/home/ubuntu/screenshots/wriven_v46_vector_composite.png`, SHA256 `3bbca107b05e368dbdee60bcfc81a0b6fb298800e5585b7a12eb5c2fefd434e0`; render comparison `/home/ubuntu/screenshots/wriven_v46_render_comparison.png`, SHA256 `211897803387dfb52a0192b4d171e956b78e8d8cc1dd33284eca79616ea14a01`.

### Giới hạn/tickets

- Direct canvas node dragging, Bézier handle dragging và overlay vector editing UX chưa có; numeric modal là MVP và follow-up là [issue #44](https://github.com/and1truong/designboard/issues/44).
- SVG vector subset ban đầu chỉ M/L/C/Z cubic; H/V/Q/S/T/A, multiple subpaths, SVG image/native gradient/filter/exact flip/non-uniform transform vẫn nằm trong fidelity expansion #32.
- Vector fill gradient export SVG fallback solid và warning như paint subset hiện tại; không phải lossless gradient SVG.
- Cloud save/sync không cần cho evidence C5 này; local autosave/reload pass.
- Headed visible-browser raster khác headless ở mức antialiasing/text trong production recording comparison; caveat môi trường đã theo dõi ở #43. Controlled headless/headless vector render byte-identical exact.

## C4c — multi-format variants và export ZIP

Phạm vi đợt này: từ một source page tạo nhiều format variants trong một mutation/undo step; giữ aspect ratio ảnh và crop editable độc lập; cảnh báo text overflow/outside safe area; preview từng page; export current/selected/all pages thành PNG/JPEG trong ZIP ordered unique names; headless export theo page ID; GUI ↔ SDK/CLI/MCP parity.

### Kết quả code/test

- Registry hiện 60 commands. `preset.createVariants` validate toàn bộ preset IDs trước mutation, copy/scale/center từ source page sang từng format, remap page/element/group IDs, set active page cuối batch và rollback atomic khi có preset invalid hoặc complexity/document validation fail. `preset.duplicatePage` dùng lại cùng helper.
- Validation default có `safe-area`; `OUTSIDE_SAFE_AREA` là warning cho text/image/content thường vượt preset safe area, skip `background`/`decoration` để tránh noise full-bleed. MCP `validate_design` expose `safe-area` và `mixed-carousel-ratio`.
- `ExportService.render` nhận optional page ID và reject invalid ID thay vì silently fallback. `renderPageFiles/createPagesZip/exportPagesZip` render theo document page order, đặt tên `NN-page-name.png|jpg` bằng page index nên không trùng; browser ZIP writer là uncompressed store-only ZIP tự implement với CRC32, không thêm dependency.
- SDK có `exportPng(multiplier,pageId)`, `exportJpeg(multiplier,pageId)` và `exportPagesZip({format,multiplier,pageIds})` trả ZIP data URL + metadata files. CLI render có `--page-id`; MCP `render_preview/export_png/export_jpeg` có `pageId`.
- GUI viewport có lazy `CreateVariantsDialog`; TopBar có lazy `ExportPagesDialog` với thumbnails raster thật, scope current/all/selected, format PNG/JPEG, scale 1x/2x/3x và warning count text overflow/safe-area. Lazy dialogs giữ initial bundle trong budget.
- Font parity hardening trong `4074760`: export warm Inter bằng text thật của page và clear Fabric per-character measurement cache sau font loading; interactive renderer reset/init text dimensions sau `loadingdone`. Đây là bug thật vì cache đo trước khi subset font load làm centered text lệch vị trí dù glyphs vẽ giống hệt.
- ZIP base64 browser conversion chunked trong `ce62298` để tránh string concatenation tuyến tính/quadratic trên archive lớn.

### Validation

- `npx tsc --noEmit -p tsconfig.app.json` PASS.
- `npm run lint` PASS.
- `npm run build` PASS.
- `npm test -- --reporter=dot` PASS **169/169** trên 20 files.
- Focused browser regression PASS cho C4c batch variants/crop/ZIP và C4b strict parity; `c4b-strict-render-comparison` exact `0/1,023,360` pixels khác sau font-cache fix.
- `npx tsx scripts/checkBundleBudget.ts` PASS: initial JS gzip **299,117/300,000 bytes**; lazy chunks gồm CreateVariantsDialog, ExportPagesDialog, FormatPresetDialog, ExportService, zipArchive, AnimationExportService.
- Unit coverage mới: atomic invalid-preset rollback, independent variants/source/aspect/crop/one-undo, safe-area text+image warnings vs background skip, ZIP signatures/count/names/data/CRC, CLI `--page-id` dimensions, MCP batch variants + x-page export + atomic undo.

### Production evidence App v45

- Production App v45 port `4218` deployed từ commit `a3b7e03`; v44 port `4217` đã stop sau traffic switch. App URL: https://wriven-studio--owm78puo.preview.devinapps.com
- Localhost-backed production regression trong isolated browser profile dùng đúng production static bundle `.deploy/v45/dist`: SDK exact `1.0.0-alpha.21`; console errors/warnings/page errors = 0 (chỉ verbose Chromium password hints).
- Recording pass `/home/ubuntu/screencasts/rec-c65a2ee9-38fa-4b04-927f-4eddeeb549a0/rec-c65a2ee9-38fa-4b04-927f-4eddeeb549a0-edited.mp4`, SHA256 `6461816e5855672e143277dbfcb1f9d472e42e579c17edb0398acc213d6e3142`; machine results `/home/ubuntu/wriven-v45-format-variants-results.json`; composite `/home/ubuntu/screenshots/wriven_v45_format_variants_composite.png`.
- GUI evidence: Instagram Square promo source `1080×1080`, batch tạo X Post `1600×900`, Facebook Cover `1640×624`, Story `1080×1920` đúng preset metadata; source/elements unchanged; undo toolbar một lần đưa page count `4→1`, redo khôi phục `4`.
- Crop evidence: X-variant image Crop X đổi `20→25` qua Properties GUI trong khi source giữ `20`; aspect ratio copy giữ khoảng `1.25` (sai số rounding scaled dimensions), cropY/cropWidth/cropHeight giữ nguyên.
- Export dialog evidence: raster previews hiện đủ 4 pages; warning copy hiện `1 text overflow / safe-area warning need review before publishing.`; scope/format/scale controls hiện đúng.
- Selected PNG ZIP UI download hợp lệ: `instagram-post-carousel-square-pages.zip`, 153,380 bytes, SHA256 `a676aa0c0d2dda3e3596ee9fc12e3539c0e001972ec0a1340feaa8783f606422`; `zipfile.testzip()` null; entries ordered unique `01-instagram-post-carousel-square.png` `1080×1080` và `02-instagram-post-carousel-square-x-post-landscape.png` `1600×900`.
- Agent JPEG ZIP qua `exportPagesZip({format:'jpeg',pageIds})` hợp lệ: MIME `application/zip`, 2 entries ordered/unique đúng dimensions, SHA256 `f6466079d5b644b9bea62c4e37945696d058c3470adb3b83b9b4144135d8def3`. SDK `exportPng` explicit X page ID decode đúng `1600×900`.
- Local save/reload giữ 4 variant pages/order, X crop `25`, safe-area adjustment và layers editable.
- Controlled explicit-page production browser export vs shared headless render cho X variant byte-identical exact: cùng SHA256 `211e5c86e08103ece36f9a47e02d19bc3129e806940a842c3d92acb133b8ec94`, 77,415 bytes; artifacts `/home/ubuntu/wriven-v45-explicit-page-browser.png`, `/home/ubuntu/wriven-v45-explicit-page-headless.png`, results `/home/ubuntu/wriven-v45-render-parity-results.json`.

### Giới hạn/tickets

- Layout vẫn uniform-fit/center deterministic; chưa auto-layout theo constraints (chờ C6).
- ZIP writer uncompressed store-only; PNG/JPEG đã nén sẵn nhưng archive không giảm thêm kích thước.
- Production evidence download all-pages ZIP chưa tách riêng; selected-pages GUI và agent ZIP đã pass, còn all-pages dùng cùng code path/page ordering và có e2e/unit coverage. Cloud save/sync không cần cho C4c evidence này; local save/reload pass.

## C4b — social format presets và editable layout templates

Phạm vi đợt này: chọn format khi tạo document, thêm page hoặc duplicate sang tỷ lệ khác; catalog social preset ổn định; custom dimensions; blank/editable promo template; safe-area guides editor-only; agent list/apply preset; carousel ordering/export regression; campaign duplicate workflow; browser/CLI/MCP parity.

### Kết quả code/test

- `src/editor/presets.ts` chứa pure core-safe catalog 8 presets: `instagram-square`, `instagram-portrait`, `social-story`, `x-post`, `facebook-cover`, `facebook-square`, `facebook-portrait`, `facebook-link-post`; mỗi preset có stable ID, version/checkedAt `2027-01-01`, dimensions, ratio, source URLs và safe-area metadata khi áp dụng.
- Page schema lưu `width`/`height` thực cùng optional `presetId/presetVersion`; catalog update không mutate old documents. `preset.duplicatePage` remaps IDs/groups, scale/center elements, scale text/shadow và rich-text per-range fontSize; crop source-pixel fields không scale.
- Registry count hiện 59 commands; `preset.list` read-only và 3 mutation commands expose qua GUI/SDK/CLI/MCP generic surfaces. `CAPABILITY_MATRIX.md` regenerated.
- GUI `FormatPresetDialog` dùng canonical `preset.list`, hiển thị tên/kích thước/tỷ lệ/preview/custom/template; TopBar New document, PageStrip Create page và Viewport Duplicate to format execute canonical commands rồi fit active page.
- Editable promo template có image/text/shape layers semantic roles; repeated instantiation tạo unique IDs. Story/Facebook cover safe-area là Fabric viewport-only overlay topmost, không export vào raster/document.
- Mixed Instagram-only ratios produce warning `MIXED_CAROUSEL_RATIO`; cross-platform mixed campaign intentionally không warning.
- CLI regression tạo 5-page Instagram carousel, reorder, sửa page 3 và render đúng ordered outputs `01-slide-5.png`…`05-slide-4.png`, mỗi file 1080×1080.
- `976b050` fix product render bug: templates dùng Inter weight 900 nhưng app/headless trước đây chỉ load tới 800. Sau khi thêm weight 900 vào cả `src/index.css` và `HeadlessDesignService`, controlled browser/headless PNG trở thành byte-identical. E2E C4b hiện assert PNG bytes exact để chặn regression.
- Version/package/SDK/MCP/README release `1.0.0-alpha.20` trong `8ce12c5`.

### Validation

- `npx tsc --noEmit -p tsconfig.app.json` PASS.
- `npm run lint` PASS.
- `npm run build` PASS.
- `npm test -- --reporter=dot` PASS **162/162** trên 19 files sau font fix/release preparation.
- Focused C4b browser test PASS `creates, duplicates, persists, and renders social format presets through GUI and agent parity` trong 6.3s; strict browser/headless PNG byte equality pass.
- `npx tsx scripts/checkBundleBudget.ts` PASS: initial JS gzip **298,992/300,000 bytes**, lazy ExportService/AnimationExportService chunks vẫn tách.

### Production evidence App v44

- Production App v44 port `4217` deployed từ commit `8ce12c5`; v43 port `4216` đã stop sau traffic switch. App URL: https://wriven-studio--owm78puo.preview.devinapps.com
- Recording pass `/home/ubuntu/screencasts/rec-fe21038c-1b9a-4845-8096-dddba7f33312/rec-fe21038c-1b9a-4845-8096-dddba7f33312-edited.mp4`; machine results `/home/ubuntu/wriven-v44-render-parity-results.json`; composite `/home/ubuntu/screenshots/wriven_v44_render_parity_composite.png`.
- SDK exact `1.0.0-alpha.20`; correct port 4217; console errors/warnings/page errors = 0.
- Saved mixed-format document mở lại đúng 6 pages/thumbnails/order: Instagram Square 1080×1080, Instagram Portrait 1080×1350, Story 1080×1920, X Post 1600×900, Facebook Cover 1640×624, custom 700×500.
- Facebook Cover metadata đúng `presetId: facebook-cover`, `presetVersion: 2027-01-01`; Vietnamese headline `Khuyến mãi Tết — Ưu đãi đặc biệt`; copied image crop `20/10/60/50`; safe-area overlay chỉ còn trong editor viewport.
- Controlled production-browser export và shared headless render cùng SHA256 `c1fbd9616b50130e06465d5dc9722aba1576c1170a24c27e9c40abceef1bd935`, `cmp exit 0`, ImageMagick AE `0`, dimensions 1640×624.

### Giới hạn/tickets

- Visible headed Chromium export vẫn visually equivalent nhưng không byte-identical với shared headless: AE `14,149`, headed SHA256 `7c0f1a909afe812c9d6b5bccb22bae7455d28a9ef9959e2cc0084849c604520b`; headed offscreen control tái hiện. Đây có vẻ là Chromium headed-vs-headless raster/font-antialiasing environment divergence, không phải missing-font product bug đã fix. Theo dõi/quyết định acceptance ở [issue #43](https://github.com/and1truong/designboard/issues/43).
- Catalog cover/story safe-area metadata có editor heuristics/secondary sources cho một số format; nguồn và checkedAt nằm trong preset catalog. Không tự động refresh platform guidelines.
- Tại thời điểm đóng C4b chưa có C4c; C4c hiện đã DONE ở App v45 phía trên.

## Post-C4a integration — cloud hardening App v42

Phạm vi đợt này không thêm feature editor mới: integrate các fix song song đã merge vào main trong lúc chờ push C4a evidence, validate lại toàn bộ và đưa production lên bản có security/reliability fixes.

### Integration và validation

- Merge `32d2727` integrate PR #36 collision-resistant document/cloud IDs (closes #27), PR #37 trusted-proxy-aware rate-limit identity (closes #25), PR #38 serialized cloud autosync revision/error handling (closes #24). Commit `76be7c3` regenerate stale machine capability matrix sau merge.
- Full post-merge suite đầu tiên fail đúng 2 browser workspace tests: save response merge mới không có `workspaceName/workspaceRole`, nên cloud row không hiện `Launch Team · owner` cho design mới. Đây là product regression chứ không phải flake.
- Fix `9e9b655` enrich save summary từ selected workspace state trước khi merge, giữ correctness không phụ thuộc full list refresh; hai focused workspace browser tests pass lại. Final validation sau fix: lint/build pass, `npm test` PASS **146/146** trên 17 files.
- Release `6076403` bump package/SDK/MCP `1.0.0-alpha.18`; production App v42 port `4215` deployed và v41 port `4214` đã stop sau traffic switch.

### Production evidence App v42

- Focused localhost-backed production regression trong isolated browser profile. SDK exact `1.0.0-alpha.18`; app console errors/warnings/page errors = 0.
- C4a smoke pass trên v42: custom frame `420×620`, raster thumbnail/status/page settings/editing vẫn đúng.
- Duplicate page/object tạo unique full UUID-shaped IDs, ví dụ `page_097db720-f076-4e41-9b5a-4613e277580e` và `rectangle_31e80d47-e9e1-4854-8d2e-591254a14297`.
- Disposable signup/workspace/cloud save pass; cloud row ngay sau save chứa workspace metadata đúng `V42 Auto ... · owner · r4` mà không cần manual refresh. Auto-sync enable và 3 edit liên tiếp serialize thành revisions `r4 → r5 → r6 → r7 → r8`; mọi save POST 200, không 409/conflict/cloudError. Reload giữ state mới nhất và cloud/local semantic state khớp.
- Trusted-proxy regression production probe: 11 login request cùng email với `X-Forwarded-For` xoay vòng khác nhau trả `401` mười lần đầu rồi `429` ở request 11, chứng minh spoofed XFF không bypass rate limit khi server không cấu hình trusted proxy.
- Cleanup disposable production rows xong: users/sessions/workspaces/members/designs/invites/audit/shares/comments/presence đều 0 cho test data; global database còn dữ liệu pre-existing users 6/sessions 3/designs 5.
- Recording `/home/ubuntu/screencasts/rec-6669dce3-2bc6-47e3-8385-f3a21af9b569/rec-6669dce3-2bc6-47e3-8385-f3a21af9b569-edited.mp4`; machine results `/home/ubuntu/wriven-v42-cloud-autosync-results.json`; composite `/home/ubuntu/screenshots/wriven_v42_cloud_autosync_composite.png`.
- UX caveat: row fixed-width có thể ellipsize workspace dài trước role/revision dù DOM/state đầy đủ; ticket #41.

## C4a — multi-page frames, thumbnails và reorder

Phạm vi đợt này: optional per-page width/height/background overrides với inheritance từ document defaults; page thumbnail strip có drag reorder bằng ID; page settings GUI; renderer/export/validation/layout dùng effective frame của từng trang; legacy documents không đổi semantics.

### Implementation và regression

- `pageSchema` có optional positive `width`/`height` max 4096 và `background` hex; document cũ thiếu các trường vẫn parse nguyên và inherit document defaults.
- Registry có thêm `page.update` và `page.reorder`; machine matrix regenerate 55 commands. `null` trong `page.update` xóa override để quay về inheritance.
- `page.duplicate` copy page overrides, remap element/group IDs độc lập; bulk generated pages inherit source page overrides.
- Validation out-of-bounds/low-contrast, `layout.center`, single-element `layout.align`, `query.bounds` và default `element.create` đã chuyển sang effective frame của element/active page.
- SVG exported metadata background giờ restore vào target page override thay vì mutate document default; unit/CLI/MCP generic coverage pass targeted.
- `PageStrip` bottom strip render raster thumbnails thật qua shared Fabric export pipeline theo effective aspect/background, click select page, HTML5 drag/drop reorder vào canonical `page.reorder`; statusbar/fit dùng effective active frame.
- Properties panel tách Document defaults khỏi Active page; GUI chỉnh Page width/height/background và inherit size/background qua `page.update`.
- Fabric artboard/snapping/guides/dirty-render area, browser export/headless render, MCP preview, SVG export và WebM export đều dùng `getPageFrame` cho active/target page.
- Browser regression targeted pass: mixed-size thumbnails đúng aspect/background/layers, click page đổi statusbar/fit zoom, Validate bắt `OUT_OF_BOUNDS` theo 400px page thay vì document 800px, GUI center trong page frame, edit 500×650/background, drag reorder + undo/redo, save/reload mixed document, browser export vs headless exact `0/325000` pixels khác. CLI `render --all-pages` regression xuất reordered pages đúng tên/thứ tự và dimensions 400×700 + 800×600.
- Regression hiện có cần cập nhật selector exact cho Width/Height vì page settings thêm `Page width`/`Page height`; targeted legacy page tests đã pass sau cập nhật.
- Full validation trước release: lint/build pass, `npm test` PASS **137/137** trên 15 files. Hai failure đầu được phân tích là test-harness issues: drag assertion quá tight dưới fractional fit zoom sau khi page strip thu nhỏ viewport, workspace test chờ text `workspace-owner` có thể match account email trước khi member details load; cả hai đã harden và focused pass. Final thumbnail state cleanup lint clean và focused C4a browser regression pass lại.
- Release/deploy: package/SDK/MCP `1.0.0-alpha.17`; production App v41 port `4214` deployed từ `cd10a65`; old port `4213` đã stop sau traffic switch.

### Production evidence App v41

- Localhost-backed production regression trong isolated browser profiles, không cloud auth/data. SDK exact `1.0.0-alpha.17`; console errors/warnings/page errors = 0.
- Mixed fixture có legacy/default page 800×600 không overrides, tall 400×700 `#102030`, wide 900×400 và grouped pair. PageStrip có raster `<img>` thumbnails nonblank; tall thumb 72×126 đúng background, wide khoảng 86×38.
- Click page đổi active/statusbar; fit zoom tall `206%` khác wide `221%`. Validation hiển thị `OUT_OF_BOUNDS tall_overflow` theo width page 400px thay vì document default 800px; GUI Center horizontally cho `tall_target.x=160`.
- Visible controls đổi Page width/height/background; `Inherit size` và `Inherit background` xóa overrides đúng; custom frame cuối `500×650 #203040`.
- Real mouse HTML5 drag reorder đổi order `page_1,page_tall,page_wide → page_tall,page_wide,page_1`; GUI undo/redo đúng. Agent direct `page.update`/`page.reorder` cũng pass và reversible.
- Visible duplicate-page giữ overrides `500×650 #203040` nhưng remap element IDs (`rectangle_78b602fc`,`ellipse_f3f1f289`) và group ID (`group_6f1c27bc`); copy move x=150 trong khi original x=160 không đổi. Visible delete confirmation và delete duplicate pass.
- Save/reload persist order `page_tall,page_wide,page_1`, active `page_tall`, overrides và legacy inheritance. Browser PNG export đúng `500×650`, nonblank 10683 bytes, byte-identical shared headless render: ImageMagick AE `0`, cùng SHA256 `07d08aecbc238eda12c5fe8c553b0bdbc0b26610f2b5525a33f7e75093f036ca`.
- `inspect()` expose active/per-page effective dimensions/background; `commandRegistry()` có `page.update`/`page.reorder`.
- Recording `/home/ubuntu/screencasts/rec-372e550c-2db7-4305-80bf-f947fc50eec3/rec-372e550c-2db7-4305-80bf-f947fc50eec3-edited.mp4`; composite `/home/ubuntu/screenshots/wriven_v41_page_management_composite.png`; machine results `/home/ubuntu/wriven-v41-page-management-results.json`; browser/headless PNG evidence `/home/ubuntu/wriven-v41-custom-page-browser.png` và `/home/ubuntu/wriven-v41-custom-page-headless.png`.
- Harness note: first Playwright click deadlocked sau khi native delete confirmation mở; đây là dialog-handling issue của automation, không phải product bug. Corrected focused proof pass toàn bộ reorder/duplicate/delete.
- UX follow-up không chặn C4a: validation heading vẫn nói `Document hợp lệ` khi chỉ có warning `OUT_OF_BOUNDS`; semantics valid=errors-only nhưng copy dễ gây nhầm. Ticket #39.

## C4 — SVG import/export

Phạm vi đợt này là initial interoperable subset đã công bố, không phải full SVG engine: `rect`, `circle`, `ellipse`, `line`, single-style text, nested groups, solid colors, visibility, `translate`/`scale`/`rotate`, basic viewBox aspect-ratio mapping và metadata `data-wriven-*` để round-trip chính xác hơn. Không làm polygon/polyline/path vector, SVG image embedding, pattern/gradient SVG native, clipping/filter hay full CSS trong đợt này; enhancement ticket #32.

### Kết quả code/test hiện tại

- `9ddc938`: thêm pure core-safe `src/editor/models/svgDocument.ts` dùng `fast-xml-parser`, canonical `svg.export` read-only và `svg.import` mutating/atomic trong registry/core, GUI TopBar export và Sidebar import, machine matrix regenerate.
- Import scan security trước conversion: chặn script/foreignObject, event handlers, doctype/entity, `javascript:`, external href/paint/style references. Unsupported elements/attributes/transform functions trả warnings; import không có supported editable layer hoặc payload invalid sẽ fail trước mutation.
- `b024e6f`: hardening viewBox preserveAspectRatio mặc định/none, SVG paint defaults, visibility metadata, negative-slope line qua `flipY`, letter-spacing, unsupported skew warning và Wriven background metadata.
- Unit `tests/unit/svgDocument.test.ts`: 15 tests cho published subset, export→import shapes/text/group/rotation editable, generic group transform, warnings, script/event/external/doctype/style-content blocking, invalid payload atomicity.
- CLI/MCP generic transaction fixtures chứa cả `svg.export` và `svg.import`; command registry count hiện 53/53.
- `5276c00`: browser regression GUI pass cho TopBar SVG download, Sidebar import file, group/text/rotation semantic roundtrip, kéo layer imported bằng chuột, save/reload persistence, warning dialog cho `stroke-dasharray`, blocked dialog và không mutation cho SVG có script; imported document browser export vs shared headless export exact `0/60000` pixels khác.
- Validation final trước deploy: `npm run lint` PASS; `npm run build` PASS sau khi xóa hai unused parser params; `npm test` PASS **131/131** trên 15 files. Sau deploy, focused SVG browser regression cập nhật thêm render parity PASS với exact `0/60000` pixels khác. `d937ecc` bump package/SDK/MCP `1.0.0-alpha.16`.

### Production evidence App v40

- Production App v40 port `4213` deployed từ commit `d937ecc`; old port `4212` đã stop sau traffic switch. Localhost-backed production regression chạy trong isolated browser profile, không cloud auth/data.
- SDK exact `1.0.0-alpha.16`; app console errors/warnings/page errors = 0.
- Source document 300×200 qua SDK có rotated rectangle, ellipse, group và text. TopBar download `svg-gui-roundtrip.svg`; exported SVG chứa `<g id="shape_group"`, `id="box"`, `transform="rotate(10 20 30)"` và `SVG editable`.
- Import downloaded SVG qua actual hidden input tạo `svg_box`, `svg_badge`, `svg_caption`; rectangle/ellipse grouped dưới `svg_shape_group`, rotation 10, fill `#FF0000`, text/fontWeight 700 đúng.
- GUI drag đổi x `20 → 44`; undo về `20`, redo lại `44`; save/reload persist grouping/rotation/drag/text.
- Warning fixture `stroke-dasharray` hiện dialog `svg_dash: unsupported rect attribute "stroke-dasharray" ignored` và vẫn import layer. Malicious script hiện dialog `SVG import blocked unsafe element: script`, element count unchanged 4.
- Agent `svg.import` tạo `svg_agent_box`, update x `12 → 23` được; agent `svg.export` trả đúng `{ svg, warnings }`.
- Recording `/home/ubuntu/screencasts/rec-56b8fb94-0583-44ee-80c6-0bb3d65ddf0a/rec-56b8fb94-0583-44ee-80c6-0bb3d65ddf0a-edited.mp4`; composite `/home/ubuntu/screenshots/wriven_v40_svg_composite.png`; machine results `/home/ubuntu/wriven-v40-svg-results.json`.
- Giới hạn: initial subset không phải full SVG renderer. Polygon/polyline, SVG image embedding, pattern/gradient native, clipping/filter, rich text spans, exact flip reflection và non-uniform/shear fidelity nằm ngoài scope; ticket #32.

## C3 — mask, clipping và chỉnh ảnh

Phạm vi đợt này: semantic geometric mask rectangle radius/ellipse, frame-space pan, brightness/contrast adjustments, GUI và agent parity, undo/reopen/legacy compatibility, render/export regression. Không làm arbitrary vector/path mask, inverted mask, direct visual pan-drag hay filter ngoài brightness/contrast trong đợt này.

### Kết quả code/test

- `846798b`: schema `src/editor/models/imageEdit.ts` cho rectangle/ellipse mask và adjustments -1..1; image schema thêm `panX/panY` default 0, `mask`, `adjustments`; legacy image thiếu các trường parse được với pan 0 và không mask/adjustments.
- Registry `element.create`/`element.update` nhận crop/pan/mask/adjustments qua zod schema và expose qua SDK/CLI/MCP generic. `style.copy` copy mask/pan/adjustments giữa hai images nhưng không copy crop.
- Fabric renderer giữ direct `FabricImage` khi không cần clipping; khi có mask hoặc pan nonzero dùng fixed-size `Group`, relative clip path centered trong frame, child image evented/selectable false và Fabric Brightness/Contrast filters. Ảnh masked vẫn drag/select/undo như một layer.
- GUI Properties có Pan X/Y, Mask None/Rectangle/Ellipse, Mask radius, Brightness/Contrast sliders, Reset pan và Reset adjustments. Pan là frame pixels, độc lập source-space crop.
- Browser regression GUI commit crop/pan/ellipse mask, slider brightness/contrast, reset adjustments phục hồi pixel gốc, remove mask lộ pixel đã clip, reset pan giữ crop, drag masked group + undo restore x/y; agent tạo rotated masked/adjusted image và semantic reopen giữ fields.
- Render regression production-shape fixture: preview(300) vs exportPng(1) exact `0/60000` pixels khác và browser export vs shared headless export exact `0/60000`, maxDelta 0.
- Unit CLI/MCP surface fixtures chứa asset/image mask/pan/adjustments; manual CLI smoke `create/apply/render` xuất PNG hợp lệ 300×200. Registry JSON schema giờ generate input-side nên zod defaults không bị liệt kê required sai cho agent.

### Validation đợt cuối

- `npm run lint` PASS; chỉ còn dynamic-import/chunk warnings đã có trước.
- `npm run build` PASS.
- Targeted browser regression `edits image mask, pan and adjustments` PASS sau khi thêm group drag và preview comparison.
- `npm test` PASS **115/115** trên 14 files trong final run alpha.15.
- `7337280`: package/SDK/MCP/README bump `1.0.0-alpha.15`; input-side registry schema fix, docs/capability updates và regression polish included.

### Production evidence App v39

- Production App v39 port `4212` deployed từ commit `7337280`; old port `4211` đã stop sau traffic switch.
- Localhost-backed production regression pass trong isolated browser profile, không dùng cloud auth/data: SDK exact `1.0.0-alpha.15`.
- GUI commit cropX `20`, cropWidth `60`, panX `30`, panY `10`, ellipse mask. Masked export 300×200 có center red `[255,0,0]`, clipped frame-left/corner white.
- Brightness `0.2` + contrast `0.1` đổi center thành `[255,34,34]`; Reset adjustments xóa field và center về `[255,0,0]` trong khi crop/pan giữ nguyên.
- Masked image drag từ `100,100` thành `130,120`; undo restore `100,100`. Mask removal giữ crop/pan và expose green `[0,255,0]` ở corner trước đó bị ellipse clip. Reset pan giữ cropX/cropWidth.
- Agent SDK tạo rotated masked image với crop/pan/ellipse/adjustments đúng semantic; cả hai images selectable/editable; `document.open` serialized document giữ fields.
- Final export nonblank 300×200, 3706 bytes, mean 227.297/stddev 77.526, nonwhite 9880, red 4720, green 5058. Production preview/export exact `0/60000` pixels khác, maxDelta 0.
- App console errors/warnings/page errors = 0. Raw console có 4 Chromium `GPU stall due to ReadPixels` notices do test harness pixel sampling, không phải app warning/error.
- Recording `/home/ubuntu/screencasts/rec-786c72eb-0476-4b80-9ea4-0b5c508fb7fb/rec-786c72eb-0476-4b80-9ea4-0b5c508fb7fb-edited.mp4`; composite `/home/ubuntu/screenshots/wriven_v39_image_composite.png`; machine results `/home/ubuntu/wriven-v39-image-results.json`.
- Giới hạn: pan hiện là numeric GUI/API, chưa direct visual drag inside frame; follow-up #23. Chưa hỗ trợ arbitrary vector/path/inverted mask hay filter ngoài brightness/contrast.

## C2 — gradient, viền và bóng

Phạm vi đợt này: semantic linear/radial multi-stop gradient cho shape, stroke/element/shadow opacity độc lập, shadow blur/offset độc lập, GUI và agent parity, undo/reopen/legacy compatibility, rotated preview/export/headless comparison. Không làm visual gradient stop editor trên canvas hay gradient text/image trong đợt này.

### Kết quả code/test

- `ee4b3cd`: schema `src/editor/models/paint.ts` cho linear/radial gradient 2–16 stops, normalized sorted stops, stop opacity; shape schema thêm `gradient`, `strokeOpacity`; shadow schema thêm `opacity`.
- Registry `element.create`/`element.update` nhận paint payload có zod schema/examples; generated `CAPABILITY_MATRIX.md` cập nhật. `style.copy` copy gradient/strokeOpacity/shadow.
- Fabric renderer chuyển semantic paint thành percentage-unit object gradient; rectangle/ellipse dùng gradient fill, line dùng gradient stroke, alpha stop/stroke/shadow nhân độc lập với element opacity.
- GUI Properties có Gradient fill/type/angle/center/radius/stop color/offset/opacity/add/remove, Stroke opacity và Shadow opacity/blur/offset. Label `Gradient radius` tránh đụng rectangle radius.
- `395ad4f`: browser regression thao tác GUI linear/radial, 3 stops, stroke opacity, shadow controls, rotate undo/redo; agent tạo radial ellipse + line gradient; save/reopen model; preview/export/headless rotated comparison exact `0/150000` pixels khác, maxDelta 0.
- `12382f9`: element create/update registry evidence trỏ thêm browser regression; metadata matrix regenerate.
- Legacy raw shape thiếu gradient/strokeOpacity parse được với default `strokeOpacity=1` và không injection `gradient`.
- CLI smoke thủ công `design create/apply/render` xuất PNG hợp lệ từ transaction rotated linear rectangle + radial ellipse; unit CLI/MCP surface fixtures cũng chứa gradient/strokeOpacity/shadow opacity.

### Validation đợt cuối

- `npm run lint` PASS; chỉ còn dynamic-import warnings đã có trước.
- `npm run build` PASS.
- Targeted paint browser regression PASS sau khi thêm gradient line.
- `npm test` PASS **108/108** trên 13 files trong final run sau release alpha.14.
- `2904fca`: package/SDK/MCP/README bump `1.0.0-alpha.14`; line gradient stroke support, docs contract/security note và regression locator fix included.

### Production evidence App v38

- Production App v38 port `4211` deployed từ commit `2904fca`; old port `4210` đã stop sau traffic switch.
- Localhost-backed production regression pass trong isolated browser profile, không dùng cloud auth/data: SDK exact `1.0.0-alpha.14`.
- GUI controls commit đúng linear/radial switching, angle `35`, 3 stops `#FF0000/#FACC15/#0000FF`, middle stop offset `0.5`/opacity `0.8`, stroke width `8`, stroke opacity `0.55`, element opacity `0.85`, shadow opacity `0.4`, blur `18`, offset `7/9`, rotation `15`.
- Undo restore rotation `0`, redo restore `15`; shape vẫn editable. Agent tạo rotated radial ellipse và rotated linear-gradient line đúng semantic fields; cả hai selectable/editable.
- Semantic document reopen giữ paint fields. Browser `preview(500)` vs `exportPng(1)` exact `0/150000` pixels khác, maxDelta 0. Export PNG nonblank đúng `500×300`, 108210 bytes, mean 211.958/stddev 64.6997; pixel color evidence red 4680/yellow 22205/blue 3692/green 14452/nonwhite 59794/unique buckets 416.
- Console errors/warnings/page errors = 0. Recording `/home/ubuntu/screencasts/rec-9ec55091-390b-419b-87de-7e4ebe974b7f/rec-9ec55091-390b-419b-87de-7e4ebe974b7f-edited.mp4`; composite `/home/ubuntu/screenshots/wriven_v38_paint_composite.png`; machine results `/home/ubuntu/wriven-v38-paint-results.json`.
- Giới hạn: production harness không import trực tiếp headless renderer, nhưng e2e browser regression đã so browser/headless exact trên cùng fixture; production evidence so browser preview/export exact. Visual stop bar/on-canvas gradient handles là enhancement #22.

## C1 — typography và rich text

Phạm vi đợt này: hoàn thành nghiệm thu C1 bằng rich text spans semantic trong một ô chữ tiếng Việt, có GUI và agent parity, undo/legacy compatibility, và exported raster evidence. Không làm Markdown/HTML markup editor; source of truth vẫn là plain text content.

### Kết quả code/test

- `a85450d`: text schema có canonical UTF-16 `styleRanges` non-overlapping; overlap được normalize deterministic; legacy documents default `styleRanges=[]`; content edits từ agent/core adjust ranges theo prefix/suffix thay vì reset.
- `text.format` là command registry thứ 51, expose qua SDK/CLI/MCP generic transaction path với payload schema và evidence metadata; generated [CAPABILITY_MATRIX](CAPABILITY_MATRIX.md) cập nhật.
- GUI inline selection hỗ trợ Ctrl/Cmd+B/I/U. Renderer giữ live semantic editing state khi editing; Fabric visual styles chỉ là adapter representation, tránh mất ranges khi text wrap/newline.
- `7445a9f`: package/SDK/MCP/README bump `1.0.0-alpha.13`; width-resize e2e tweak committed; ARCHITECTURE/README ghi ranh giới rich text semantic renderer-independent.
- `editorStore` fix fit sau `document.open/document.create`, tránh wrong scene coordinates khi agent mở document nhỏ hơn.

### Validation

- `npm run lint` PASS.
- `npm run build` PASS; chỉ còn warning chunking/dynamic import không blocking đã có trước.
- `npm test` PASS **103/103** trên 12 files trong implementation run và final rerun sau release/docs cũng PASS **103/103**.
- Targeted rich-text e2e cover GUI formatting hai cụm tiếng Việt, insert/delete/newline/undo, agent `text.format`, width resize và magenta pixel export.
- CLI/MCP transaction regression assert persisted `styleRanges`; command coverage count 51 pass.

### Production evidence App v37

- Production App v37 port `4210` deployed từ commit `7445a9f`; old port `4209` đã stop sau traffic switch.
- Localhost-backed production regression pass: SDK exact `1.0.0-alpha.13`; actual inline keyboard selection format `Việt Nam` bold `9–17` và `đẹp` italic+underline `18–21`; ranges persist sau exit editing.
- Insert/delete trailing `!` và newline trước `đẹp` giữ dấu/content; range `đẹp` shift đúng `19–22`; hai GUI undo restore original content/ranges.
- Agent `text.format` tạo magenta+bold range `0–5`, resize width xuống `120` vẫn giữ range; exported PNG có 748 magenta pixels, nonblank và đúng 500×300 của fixture.
- Legacy raw document JSON thiếu `styleRanges` mở được qua SDK và default arrays không lỗi. Console errors/warnings/page errors = 0.
- Recording `/home/ubuntu/screencasts/rec-ba05f10f-d39a-43aa-9d3e-2b63db2747ed/rec-ba05f10f-d39a-43aa-9d3e-2b63db2747ed-edited.mp4`; composite `/home/ubuntu/screenshots/wriven_v37_rich_text_composite.png`; machine result `/home/ubuntu/wriven-v37-rich-text-results.json`.

### Giới hạn/tickets

- GUI rich-text controls lúc C1 mới cover inline bold/italic/underline; gap fontFamily/fontSize/color per-range đã được resolve sau đó trong [issue #20](https://github.com/and1truong/designboard/issues/20) ở App v56.
- Range normalization dùng canonical per-character compression, chưa có bounds/performance optimization cho text/range counts rất lớn: [issue #19](https://github.com/and1truong/designboard/issues/19).
- `style.copy` rich-text semantics lúc C1 chưa rõ; đã resolve trong [issue #21](https://github.com/and1truong/designboard/issues/21) ở App v54.


## B6 — raster visual evaluation cho generation quality loop

Phạm vi đợt này: xử lý [issue #17](https://github.com/and1truong/designboard/issues/17) bằng visual evaluator ngoài core, chạy được trong CI/headless Chromium, không làm `EditorCore` phụ thuộc Fabric/DOM. Không tích hợp external generative model; GUI/MCP generation vẫn giữ synchronous structural gate.

### Kết quả code/test

- `createHeadlessRenderSession` tách phần khởi tạo Chromium/font/harness từ `renderDocumentImage`, cho phép nhiều raster analysis trong cùng một headless session mà vẫn dùng shared Fabric `ExportService` pipeline.
- `VisualGenerationQualityService` render từng visible text layer isolated trên nền trong suốt, đo alpha ink bbox bằng canvas pixel data, phát hiện horizontal/vertical glyph overflow mà structural font-estimator miss và glyph overlap thật; findings có `elementId`/`otherElementId` và raster details.
- `generateVisuallyCheckedDesign` là orchestrator async ngoài core: structural gate trước, raster gate sau, provider nhận cùng `DesignGenerationFeedback`, fallback visual-aware repair giảm font theo measured ink, retest tối đa `maxRounds` và fail atomically nếu không đạt.
- CLI `design generate --visual [--max-rounds n]` expose visual path cho agent/CI và output thêm `visualMetrics`; failure visual trả JSON `ok:false` với exit code 2. GUI/MCP giữ nguyên command synchronous `design.generate` vì core/undo boundary.
- Regression fixture `wide_headline` chứng minh structural evaluator pass nhưng raster evaluator bắt horizontal overflow >100px; orchestrator repair pass ở round 2 và action có `raster ink measurement`. Unrepairable case stop sau max rounds.
- Version/package/SDK/MCP bump `1.0.0-alpha.11`; AGENTS/ARCHITECTURE/README/ROADMAP/BACKLOG/CAPABILITIES/NOTES đã cập nhật ranh giới core và cách dùng CLI visual.

### Validation

- `npm run lint` PASS.
- `npm run build` PASS sau final code; chỉ còn warning chunking/dynamic import không blocking đã có trước.
- `npm test` PASS **91/91** trên 11 files.
- Targeted `visualGenerationQuality` + `cliSurface` PASS **9/9** trước full suite.
- CLI smoke `npx tsx src/cli/design.ts generate --visual ...` PASS: output `mode=visual`, provider `offline-rules-v1`, quality passed round 1, `visualMetrics.evaluatedTexts=4`, document written đúng.
- Evidence before/after raster repair: `/home/ubuntu/screenshots/wriven_visual_quality_composite.png`; machine result `/home/ubuntu/wriven-visual-quality-results.json`.

### Production evidence App v35

- Production App v35 port `4208` deployed từ commit `3bea8cd`; old port `4207` đã stop sau traffic switch.
- Localhost-backed production regression trong isolated browser profile pass: SDK exact `1.0.0-alpha.11`, GUI promo generation vẫn status `Generated promo · tech palette · 8 editable objects · offline-rules-v1 · quality pass in 1 round`, generated elements semantic/editable, headline edit/undo đúng, PNG export nonblank đúng 1080×1080, console errors/warnings/page errors = 0.
- Recording `/home/ubuntu/screencasts/rec-7225d588-dfd3-4e3f-bead-bf96c04ed806/rec-7225d588-dfd3-4e3f-bead-bf96c04ed806-edited.mp4`; composite `/home/ubuntu/screenshots/wriven_v35_smoke_composite.png`; machine result `/home/ubuntu/wriven-v35-generation-results.json`.

### Giới hạn/ticket

- Visual evaluator hiện đo text ink overflow/overlap và raster contrast trên uniform backing; chưa phải full aesthetic/composition scoring và chưa phân tích shape/image composition.
- Rotated/off-artboard overflow đã xử lý trong issue #18. Measurement vẫn giới hạn trong analysis margin có giới nghiệm, flip transforms không overflow-evaluate, và backing không uniform được skip thay vì đoán.


## B6 follow-up — issue #18 raster geometry và raster contrast

Phạm vi đợt này: xử lý [issue #18](https://github.com/and1truong/designboard/issues/18) cho visual evaluator ngoài core: rotation-aware overflow, off-artboard glyph measurement và raster contrast chỉ khi backing đủ uniform. Không thay đổi GUI/MCP synchronous generation path.

### Kết quả code/test

- `58aad3b`: analysis canvas được mở rộng có margin quanh artboard, shift coordinates trong analysis rồi normalize output về artboard coordinates; rotation-aware inverse transform theo Fabric top-left rotation origin cho phép đo glyph overflow của rotated text thay vì skip. Regression cover rotated overflow >100px và glyph ink vượt artboard khi semantic box kết thúc đúng mép artboard.
- `77d72ff`: raster contrast scoring lấy core glyph color từ isolated transparent render và local backing từ ring quanh glyph trong full-page raster. Evaluator chỉ chấm khi backing uniform (`backgroundSpread <= 24`) và loại glyph text khác khỏi samples; non-uniform backing trả `contrastSkippedReason=non-uniform-raster-backing` thay vì đoán.
- Raster `LOW_CONTRAST` map đúng `elementId`, có measured colors/ratio/samples và deterministic repair chọn dark/light color theo measured backing. Khi raster contrast evaluated, orchestrator ưu tiên raster measurement hơn structural center-point inference để tránh vòng repair không hội tụ.
- `5abe290`: package/SDK/MCP/README bump `1.0.0-alpha.12` và docs architecture/release.

### Validation

- `npm run lint` PASS.
- `npm run build` PASS; chỉ còn warning chunking/dynamic import không blocking đã có trước.
- `npm test` PASS **96/96** trên 11 files.
- Targeted raster suite PASS **10/10**, gồm rotated overflow, off-artboard edge overflow, raster contrast structural miss, non-uniform backing skip và bounded contrast repair.
- CLI smoke `npx tsx src/cli/design.ts generate --visual ...` PASS: `mode=visual`, provider `offline-rules-v1`, quality passed round 1, `visualMetrics.evaluatedTexts=4`, cả 4 generated texts có raster contrast evaluated với ratios 8.25/16.86/12.02/8.28.

### Production evidence App v36

- Production App v36 port `4209` deployed từ commit `5abe290`; old port `4208` đã stop sau traffic switch.
- Localhost-backed production regression trong isolated browser profile pass: SDK exact `1.0.0-alpha.12`, GUI promo generation vẫn status `Generated promo · tech palette · 8 editable objects · offline-rules-v1 · quality pass in 1 round`, generated elements semantic/editable, headline edit/undo đúng, PNG export nonblank đúng 1080×1080, console errors/warnings/page errors = 0.
- Recording `/home/ubuntu/screencasts/rec-6c4be2fe-50d4-411c-9598-3867af38f46b/rec-6c4be2fe-50d4-411c-9598-3867af38f46b-edited.mp4`; composite `/home/ubuntu/screenshots/wriven_v36_smoke_composite.png`; machine result `/home/ubuntu/wriven-v36-generation-results.json`.

### Giới hạn còn lại

- Visual evaluator vẫn không phải full aesthetic/composition scoring và chưa phân tích shape/image composition.
- Contrast scoring cố ý skip non-uniform/photo/gradient-like backing để tránh false positive; điều này giảm coverage nhưng giữ behavior deterministic.
- Off-artboard measurement được capture trong analysis margin có giới hạn; nếu ink vượt cả margin, `measurementClipped=true` cho biết measurement là lower bound. Flip transforms hiện không overflow-evaluate.


## B3 — generation provider interface và offline quality loop

Phạm vi đợt này: hoàn thành backlog B3 cho generation offline: interface provider, mock offline, vòng đánh giá→sửa→kiểm tra lại có giới hạn và evidence trên production. Không tích hợp external generative model vì chưa có quyết định/credentials; không couple renderer/Fabric vào core.

### Kết quả code/test

- `DesignGenerationProvider` interface trong `src/editor/generation.ts` nhận normalized input và trả complete semantic document draft; provider có thể implement `revise(input, feedback)` để phản hồi quality issues trước khi fallback deterministic repair chạy.
- Default provider `offline-rules-v1` wrap rule-based generation hiện có; không đổi command payload schema và vẫn dùng chung `design.generate` cho GUI/SDK/CLI/MCP.
- Offline evaluator kiểm tra missing editable text/semantic roles, limited editability, out-of-bounds, estimated vertical text overflow, low contrast theo effective backing shape và meaningful text overlap. Error block pass; overlap hiện là warning.
- Pipeline chạy tối đa `maxRounds` mặc định 3, clamp 1–5. Nếu quality pass thì mới apply; nếu hết vòng vẫn fail thì throw trước mutation nên command rollback/atomic. Result summary ghi `provider`, `quality.rounds/maxRounds/issues/repairActions/attempts`.
- Deterministic repair clamp out-of-bounds, giảm font/mở rộng text box khi overflow và chọn màu text tương phản tốt hơn với backing shape/document background.
- `EditorCore` nhận `designProvider`/`generationMaxRounds` qua options và propagate vào dry-run sandbox; GUI Generate status hiển thị provider và số round quality pass.
- Unit coverage mới `tests/unit/generationQuality.test.ts`: default offline pass, faulty mock repair round 2, provider revise feedback path, core provider injection, unrepairable max-round failure, atomic core rollback và built-in quote quality round 2.
- GUI e2e generation assert status có `offline-rules-v1` và `quality pass`; CLI smoke output summary có provider/quality attempts.

### Validation

- `npm run lint` PASS.
- `npm run build` PASS; chỉ còn warning chunking/dynamic import không blocking đã có trước.
- `npm test` PASS **86/86** trên 10 files.
- `npx tsx src/cli/design.ts generate ...` PASS; summary example `provider=offline-rules-v1`, `passed=true`, `rounds=1`, `maxRounds=3`.
- Implementation/docs commit `04cf8bc` đã push. Production App v34 port `4207` deployed cùng commit đó; old production port `4206` đã stop sau traffic switch.

### Production evidence App v34

- Localhost-backed production test `http://127.0.0.1:4207` trong isolated browser profile pass; public preview auth không cần cho evidence này.
- SDK exact `1.0.0-alpha.10`.
- GUI quote generation visible status exact: `Generated quote · tech palette · 6 editable objects · offline-rules-v1 · quality pass in 2 rounds`.
- Generated document 1080×1080 có 6 editable generated elements, semantic roles và tags `editable-generation`/`quote`; quote text edit được qua Properties và GUI undo restore đúng.
- PNG export từ visible control nonblank và đúng 1080×1080, 66717 bytes.
- SDK promo generation trả `provider: offline-rules-v1`, `quality.passed: true`, `rounds: 1`, `maxRounds: 3`, attempts array round 1 pass.
- Console errors/warnings/page errors = 0. Chromium chỉ có benign verbose password-field hint không phải app warning/error.
- Recording `/home/ubuntu/screencasts/rec-73e9f899-e2d9-45f7-81ec-708d2ece9328/rec-73e9f899-e2d9-45f7-81ec-708d2ece9328-edited.mp4`; composite `/home/ubuntu/screenshots/wriven_v34_generation_composite.png`; machine evidence `/home/ubuntu/wriven-v34-generation-results.json` và `/home/ubuntu/wriven-v34-promo-generation-result.json`.

### Giới hạn/ticket

- Quality gate hiện structural/deterministic, không phải raster pixel review. Raster visual evaluation được tách thành [issue #17](https://github.com/and1truong/designboard/issues/17) để giữ core independent khỏi Fabric/DOM.
- Provider boundary synchronous vì `EditorCore.execute`/undo hiện synchronous. External async model adapter cần orchestration ngoài core trước khi apply; chưa có credentials/quyết định provider.


## B5 — GUI regression coverage hardening

Phạm vi đợt này: bổ sung browser click regression cho các GUI control còn structural parity trong CAPABILITIES, không thay đổi production UI behavior.

### Kết quả test/docs

- Thêm e2e `covers document, page, data preview, and animation controls through the GUI`: document rename/resize/background, add/duplicate/rename/delete page, Preview first row data binding, Enable animation set/clear.
- Thêm e2e `covers layer visibility, lock, ordering, center, inspect, and validate controls through the GUI`: hide/show, lock/unlock, layer forward/backward, center H/V, Inspect output, Validate output và statusbar validation popover.
- `CAPABILITIES.md` cập nhật từ 14/24 direct + 3 mostly + 7 structural thành **24/24 direct browser/API regression** sau follow-up [issue #16](https://github.com/and1truong/designboard/issues/16). Regression mới cover fill/stroke color, stroke width, radius, opacity range, Name/Role/Description/Tags; nó cũng phát hiện bug panel metadata collapse khi edit Name.

### Validation

- Targeted Vitest cho hai regression mới PASS.
- `npm run lint` PASS.
- `npm run build` PASS; chỉ còn warning chunking/dynamic import không blocking đã có trước.
- `npm test` PASS **79/79** trên 9 files sau follow-up issue #16.
- Commit `2586757` bump SDK/MCP/package version `1.0.0-alpha.9` vì có user-visible bug fix nhỏ trong Semantic metadata panel. Production App v33 port `4206` đã deploy ở docs commit `36eea9a`; focused production recording pass: SDK đúng alpha.9, metadata panel không collapse khi edit Name, Role/Description/Tags vẫn visible và commit đúng, fill/stroke/stroke width/radius/opacity commit đúng, console errors/warnings/page errors = 0. Evidence `/home/ubuntu/screencasts/rec-ef766232-4275-4367-ae28-72eb7b35d150/rec-ef766232-4275-4367-ae28-72eb7b35d150-edited.mp4`, composite `/home/ubuntu/screenshots/wriven_v33_semantic_style_composite.png`, machine results `/home/ubuntu/wriven-v33-semantic-results.json`.

## B2 performance — interaction/undo/benchmark hardening

Phạm vi đợt này: xử lý issue #15 trong môi trường benchmark hiện có và mở rộng harness phần còn làm được của issue #13 trên VM.

### Kết quả code/test

- Fabric renderer không rebuild/clear toàn scene mỗi document sync: giữ artboard/object instances theo cache, incremental remove/add/reorder, `renderOnAddRemove=false` và chỉ full-render khi scene/order/artboard đổi hoặc dirty region quá lớn.
- Dirty-region rendering dùng một hoặc nhiều clip rectangles cho object create/update/delete, undo và drag; overlap delete/undo/drag có pixel regression test không ghost.
- Snap guides chuyển từ Fabric scene objects sang DOM overlay trong canvas wrapper. Guides không còn ép full-scene render và không còn là scene/export objects.
- Zoom/pan dùng CSS transform preview trong input stream và commit vào Fabric viewport khi wheel idle/mouseup; regression click sau zoom commit xác nhận input alignment.
- `EditorCore` undo/redo không clone lại document snapshots khi di chuyển giữa stacks; regression test kiểm tra snapshot isolation qua undo/redo/mutation cycles.
- Benchmark drag được sửa để reset `benchmark_drag_target` trước mỗi run, tránh false-positive khi run sau click không trúng object; kịch bản drag quanh center có snapping.

### Validation

- `npm run lint` PASS.
- `npm run build` PASS; chỉ còn warning chunking/dynamic import không blocking đã có trước.
- `npm test` PASS **76/76** trên 9 files.
- Final benchmark 5 runs × 10s trong Chromium headless SwiftShader: drag median **60.1 FPS** range 60.0–60.2, zoom median **60.1 FPS** range 59.5–60.1, pan median **60.0 FPS** range 58.9–60.1; p95 frame median 16.7ms.
- Undo tạo object: 50 bước trong 950.5ms frame-aware, trung bình 19.0ms/undo frame. Undo move object đang selected: 30 bước trong 509.2ms, trung bình 17.0ms/undo frame.
- Render parity giữ exact zero: `changedPixels=0/1166400`, ratio/mean/max delta 0.
- Harness #13 mở rộng: mặc định 10s interactions, CDP JS heap, Linux Chromium process-tree RSS, input approximation `mousemove event.timeStamp → rAF`, cấu hình `WRIVEN_BENCH_HEADLESS=false` và `WRIVEN_BENCH_DPR` cho manual/headed GPU runs.
- Input approximation median 8.8ms range 1.0–30.6ms (24 samples). Renderer RSS 171.6MB trước fixture → 282.0MB sau fixture → 342.3MB sau interactions; delta tối đa +170.7MB. Chi tiết ở [BENCHMARKS](BENCHMARKS.md).

### Trạng thái/ticket

- Code/test evidence cho #15 đạt near-60 FPS trong môi trường audit; issue #15 đã đóng với benchmark/implementation evidence. Production App v32 port `4205` deploy commit `50af1ec`.
- Production localhost-backed smoke machine-readable `/home/ubuntu/wriven-v32-production-results.json`: SDK đúng `1.0.0-alpha.8`; snapping guides visible=2 trong drag và hidden=0 sau mouseup; delete làm blue=0/red tăng 5023→9932, undo khôi phục blue=10002/red=5023; click sau wheel-zoom commit chọn đúng rectangle; undo/redo x red 460→420→460; PNG export từ visible control đúng 1080×1080 và 27189 bytes. Console chỉ có warning `willReadFrequently` do chính test instrumentation đọc canvas nhiều lần, không phải app error.
- Production screenshots đã có `/home/ubuntu/wriven-v32-drag-guides.png`, `/home/ubuntu/wriven-v32-after-drag.png`, `/home/ubuntu/wriven-v32-after-undo.png`, `/home/ubuntu/wriven-v32-final.png` và composite guide `/home/ubuntu/screenshots/wriven_v32_snapping_guides_composite.png`. Partial recording evidence: `/home/ubuntu/screencasts/rec-5ce47441-43d4-4255-857a-e1af149a2b34/rec-5ce47441-43d4-4255-857a-e1af149a2b34-edited.mp4`; recording dừng sớm sau guide/drag theo yêu cầu status, còn delete/undo/zoom/export được cover bằng automated production smoke phía trên.
- #13 vẫn mở một phần vì VM không có desktop/laptop GPU thật và browser automation không đo được true hardware input-to-frame/presentation latency. Harness/manual command đã có nhưng evidence môi trường thật chưa có; issue #13 đã được comment partial progress.

## B2 — render parity browser/headless và benchmark refresh

Phạm vi đợt này: hoàn thành phần render parity của issue #11, publish overflow semantics, đo lại benchmark A3. Benchmark môi trường thật #13 và tối ưu interaction/undo #15 vẫn mở.

### Kết quả code/test

- Browser export, CLI render và MCP render dùng chung Fabric `ExportService` trong Chromium qua `src/editor/services/headlessRenderHarness.ts`; không còn rasterizer SVG/foreignObject song song.
- `src/editor/renderer/SvgRenderer.ts` đã xóa để tránh divergent text wrapping/clipping/font metrics; unit tests chuyển sang semantic assertions thay vì snapshot SVG.
- App bootstrap chờ Inter weights 400/500/600/700/800 và clear Fabric font cache trước khi render app; headless harness embed/wait cùng font trước khi đo text.
- Text overflow semantics được chốt là visible overflow: `height` ảnh hưởng bounds/selection/layout/validation nhưng không clip glyph. `validate.overflow` vẫn báo `TEXT_OVERFLOW`.
- Regression browser `matches browser and headless rendering for Vietnamese overflow text` assert changed ratio ≤0.5% và ink xuất hiện dưới semantic text box.
- `scripts/auditBenchmark.ts` xuất `headless-fabric.png`, fixture id deterministic `benchmark_1080`, threshold documented `changed pixels delta > 8 ≤ 0.5%`, và exit nonzero nếu parity vượt threshold.
- `esbuild` được khai báo runtime dependency vì CLI/MCP headless render bundle harness bằng esbuild khi chạy.

### Validation

- `npm run lint` PASS.
- `npm run build` PASS; chỉ còn warning chunking/dynamic import không blocking đã có trước.
- `npm test` PASS **73/73** trên 9 files sau version `1.0.0-alpha.7`.
- CLI smoke PASS: `npm run design -- render tests/fixtures/benchmark-1080.design.json --output /tmp/wriven-cli-test/bench.png` tạo PNG 443023 bytes.
- Benchmark sau implementation commit `2236063`: browser/headless exact parity `changedPixels=0/1166400`, `changedRatio=0`, `meanDelta=0`, `maxDelta=0`; artifacts trong `audit/a3/` và chi tiết ở [BENCHMARKS](BENCHMARKS.md).
- Benchmark performance cùng môi trường SwiftShader: open median 418ms, fixture load median 183.5ms, export 1080 median 414.1ms, drag 28.2 FPS, zoom 22.9 FPS, pan 26.5 FPS, undo50 3217.4ms. Interaction/undo vẫn chưa đạt mục tiêu gần 60 FPS và nằm ở issue #15.

### Production evidence v31

- Production App v31 port `4204`, version `1.0.0-alpha.7`, deploy commit `f3537a8`; server cũ 4203 đã cleanup, chỉ còn production server 4204.
- Recording: `/home/ubuntu/screencasts/rec-99f9e0b2-63da-4bb1-9306-ea4fa1c62326/rec-99f9e0b2-63da-4bb1-9306-ea4fa1c62326-edited.mp4`.
- Composite/screenshots: `/home/ubuntu/screenshots/wriven_v31_render_export_composite.png`, `/home/ubuntu/screenshots/wriven_v31_vietnamese_overflow_editor.png`, `/home/ubuntu/wriven-v31-export.png`.
- Machine-readable: `/home/ubuntu/wriven-v31-render-export-results.json`.
- Kết quả: SDK đúng `1.0.0-alpha.7`; document 600×400 có Vietnamese Inter text và orange rectangle; `validate.overflow` báo đúng `TEXT_OVERFLOW` 290px; text sửa được qua visible Properties UI; export PNG qua visible topbar PNG control ra đúng 600×400, nonblank 59808 bytes; console errors/warnings/page errors đều 0.
- Gap evidence: production smoke không invoke trực tiếp CLI/MCP endpoints, nhưng CLI smoke/benchmark/full tests cover shared headless render pipeline; JPEG và export scales 2x/3x không nằm trong smoke này.

### Quyết định/ticket

- Issue #11 đã đóng với evidence exact-zero parity và regression test.
- Issue #13 vẫn mở vì chưa có real GPU/headed browser/input-to-frame/process memory/10s interaction coverage.
- Issue #15 vẫn mở vì interaction/undo trong môi trường đo vẫn dưới mục tiêu.

## B1 — machine-readable command registry và GUI parity

Phạm vi: hoàn thành issue #14 và #12 sau audit A1.

### Kết quả code/test

- `src/editor/core/commandRegistry.ts` là canonical source of truth cho 50 command: description, mutation/read-only, zod payload schema, generated JSON schema, example payload, test evidence, GUI/SDK/CLI/MCP surface mapping và CI-checkable evidence regex.
- Core validate payload trước khi mutate; sai type trả structured `INVALID_COMMAND_PAYLOAD`, transaction rollback giữ nguyên document/revision.
- Registry được expose qua SDK `window.wrivenStudio.commandRegistry()`, CLI `npm run design -- commands`, MCP `list_commands`.
- `npm run generate:capabilities` generate [CAPABILITY_MATRIX.md](CAPABILITY_MATRIX.md); freshness được test bằng `tests/unit/commandRegistry.test.ts`.
- GUI parity mới: edge align (`left/centerX/right/top/centerY/bottom`), distribute horizontal/vertical, copy/paste style. `layer.reorder` được quyết định là composition helper vì forward/backward compose được arbitrary ordering; lý do nằm trong registry/generated matrix.
- Browser regression mới đi qua GUI thật: ctrl-select 3 layers, Align top, Distribute horizontally, Copy style từ Alpha, Paste style vào Beta.

### Validation

- `npm run lint` PASS.
- `npm run build` PASS; chỉ còn warning chunking/dynamic import không blocking đã có trước.
- `npm run test -- --reporter=dot` PASS **72/72** trên 9 files.
- Negative mapping proof: tạm xóa literal `layout.align` khỏi `PropertiesPanel.tsx` làm `tests/unit/commandRegistry.test.ts` exit 1 với đúng lỗi `layout.align mapping missing`; restore file thì test exit 0.

### Giới hạn/caveat

- `evidencePattern` là source-level CI guard, không thay thế UX/browser test; nó chỉ chứng minh mapping chưa bị xóa khỏi source.
- Một số alias/composition/read-model operations vẫn N/A trong GUI theo lý do đã document; đây là intentional exception, không phải gap mở.
- Production deploy/evidence: App v30 port `4203`, version `1.0.0-alpha.6`, deploy commit `fc4a856`; server cũ 4200/4202 đã cleanup, chỉ còn production server 4203.

### Production evidence v30

- Recording: `/home/ubuntu/screencasts/rec-1db4ae52-2084-484b-bd4c-74fb5b78969c/rec-1db4ae52-2084-484b-bd4c-74fb5b78969c-edited.mp4`.
- Composite/screenshots: `/home/ubuntu/screenshots/wriven_v30_regression_composite.png`, `/home/ubuntu/screenshots/wriven_v30_align_top_distribute_h_result.png`, `/home/ubuntu/screenshots/wriven_v30_style_copy_paste_result.png`.
- Machine-readable: `/home/ubuntu/wriven-v30-arrange-style-results.json`, `/home/ubuntu/wriven-v30-command-registry-summary.json`.
- Kết quả: SDK đúng `1.0.0-alpha.6`; ctrl-select 3 rectangles qua Layers; Align top cho `y=100`; Distribute horizontal cho Alpha x100/Beta x375/Gamma x700; Copy/Paste style copy fill `#FF0000` + opacity 0.45; `commandRegistry()` trả đúng 50 commands và mỗi command có `payloadJsonSchema`; invalid width string trả `INVALID_COMMAND_PAYLOAD`; console errors/warnings/page errors đều 0.
- Gaps evidence: production recording không invoke CLI/MCP registry endpoint trực tiếp, nhưng `cliSurface`/`mcpServer` tests đã cover; chỉ align top/distribute horizontal được click production, các edge còn lại có unit/registry/core coverage nhưng chưa click từng nút.

## Audit A1–A3 — baseline đã hoàn thành

Phạm vi theo [ROADMAP](ROADMAP.md): kiểm tra core/design operations, chạy hai chiều human ↔ agent, đo performance/render comparison, publish gaps trước khi mở rộng SaaS.

### A1 — dependency và capability matrix: DONE có gaps đã ticket

- Dependency core PASS: `tests/unit/coreDependencies.test.ts` guard `EditorCore`, document model, data binding, generation và templates không import React/Fabric/renderer/cloud/browser APIs.
- Command inventory PASS: 50/50 command case labels trong `EditorCore` được chạy trong `tests/unit/commandCoverage.test.ts`; test đồng bộ command list với core switch để CI báo khi thêm command chưa audit.
- Surface pass-through PASS: CLI generic `apply` trong `tests/unit/cliSurface.test.ts`, MCP `apply_transaction` trong `tests/unit/mcpServer.test.ts`, browser SDK `execute/transaction` trong browser regression. CAPABILITIES đánh giá theo quy ước generic apply đã kiểm chứng cùng core.
- Matrix đã publish trong [CAPABILITIES.md](CAPABILITIES.md): 24/24 nhóm outcome GUI có structural API mapping; 14/24 có browser/API regression khá trực tiếp, 3/24 mostly verified; 7/24 còn test/evidence gap, tracked B5.
- Gap phát hiện tại thời điểm audit: style copy/arbitrary reorder/edge align/distribute thiếu GUI hoặc justification — issue #12; thiếu machine-readable registry/payload schema — issue #14. Cả hai đã xử lý trong B1 phía trên.

### A2 — hai chiều human ↔ agent: DONE

Evidence hiện có, không thấy lỗi tái hiện được còn mở trong phạm vi này:

- Human → agent: GUI tạo/chỉnh text tiếng Việt, shapes, image, pages; agent `inspect/find/execute/validate/export` không điều khiển chuột trong browser regression.
- Agent → human: agent-generated JSON mở qua GUI và tiếp tục editable; generated offline design giữ semantic layers và undo được.
- Dry-run: core/CLI/MCP không đổi document file/revision/history.
- Lỗi giữa batch: rollback atomic, revision không đổi, có `errorCode`, `commandIndex`, `failedCommandIndex`.
- Undo: transaction là một undo step; GUI keyboard/buttons, CLI sequential history và MCP undo/redo đều có test.
- Save/open: semantic roundtrip JSON, open agent document, autosave/reload và cloud restore có regression.
- Preview vs PNG browser: cùng fixture text tiếng Việt/shadow/crop/rotation ở 200×150 cho `differentPixels=0/30000`, `maxDelta=0` trong e2e.

Trong audit này đã fix hai vấn đề core trước khi ghi DONE: dry-run trước đây chạy từng command bằng `execute` và không dừng đúng semantics sau failure; batch error chưa có structured code/index. Fix nằm trong `b34c830`/`9bbc2c0`.

### A3 — hiệu năng/render comparison: DONE baseline, FAIL gaps đã ticket

- Harness/fixture: `scripts/auditBenchmark.ts`, fixture cố định `tests/fixtures/benchmark-1080.design.json` gồm 100 shapes, 80 text blocks tiếng Việt, 20 image elements; artifacts trong `audit/a3/`.
- PASS trong môi trường đo: mở editor median 173ms; load fixture median 146.3ms; export PNG 1080 median 184.2ms; export 2160 296.1ms; autosave median 1017ms.
- FAIL/UNSTABLE trong Chromium headless SwiftShader: drag median 29.9 FPS, zoom 31.8 FPS, pan 32.3 FPS; frame-aware undo 50 bước 2823.6ms — [issue #15](https://github.com/and1truong/designboard/issues/15).
- FAIL render parity tại baseline lịch sử: browser Fabric vs headless SVG khác 165408/1166400 pixels (>8 delta), 14.18%, mean delta 15.32, max 239 — issue #11. Gap này đã được sửa trong B2 phía trên; giữ số liệu ở đây như baseline lịch sử, không phải trạng thái hiện hành.
- UNVERIFIED: desktop GPU thật, input-to-frame latency, memory process, interaction 10s — [issue #13](https://github.com/and1truong/designboard/issues/13).

Validation cho audit code trước tài liệu này: lint/build pass; full test suite cuối pass **67/67**. Benchmark command đã chạy sau production build và ghi artifacts trong `audit/a3/`.

## v0.1 — đã hoàn thành

- Human editor: Canvas artboard, zoom/pan/fit, insert/select/multi-select, move/resize/rotate, inline text editing, rectangle/ellipse/line, image upload PNG/JPEG/WebP, layers, properties, clipboard, undo/redo, autosave IndexedDB, open/save JSON, PNG/JPEG export 1x/2x/3x.
- UX polish: smart snapping + alignment guides, templates, keyboard shortcuts, arrow nudge, Ctrl+A/Escape, validation preview.
- Agent-first: custom semantic JSON schema, pure EditorCore, command transactions rollback/dry-run, query/inspect/validate, browser SDK `window.wrivenStudio`.
- CLI: `npm run design -- create/apply/inspect/validate/render`.
- MCP: `npm run mcp`, stdio server với document/transaction/query/render/export/undo/redo tools.
- Verification: `npm run lint`, `npm run build`, `npm test` pass 17/17; production UI recording passed; PNG/JPEG export verified thật, PNG 2x đúng 2160×2160.
- Benchmark headless tham khảo: mở app ~327ms, tạo/render 204 objects ~417ms, preview ~76ms; drag 200 objects trong Chromium headless software rendering ~37fps.

## v0.2 — đã hoàn thành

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

## v0.3 — đã hoàn thành

Mục tiêu theo roadmap: multi-page, template engine, asset manager. Template cơ bản đã có từ v0.1; v0.3 nâng lên template engine tối thiểu với variable substitution qua Agent command.

### Scope chốt hiện tại cho v0.3

1. Multi-page document
   - Schema thêm `pages`, `activePageId`, `pageId` trên element; backward-compatible với document một page cũ.
   - Agent commands: `page.add`, `page.select`, `page.rename`, `page.duplicate`, `page.delete`.
   - GUI chọn/thêm/duplicate/rename/delete page từ status bar.
   - Canvas, layers, Ctrl+A, copy/paste, export chỉ thao tác active page.
2. Template engine foundation
   - Template text dùng token `{{headline}}`, `{{subcopy}}`, `{{cta}}`, v.v.
   - Agent command `template.apply` nhận `variables`, apply atomic/undoable.
   - GUI vẫn apply template bằng default variables.
3. Asset manager cơ bản
   - Document properties hiển thị assets đã import với thumbnail/name/dimensions.
   - Nút Insert đưa asset hiện có vào active page mà không import lại file.
4. Regression/e2e/unit coverage cho multi-page + asset reuse + template variables.
5. Deploy production v0.3 và cập nhật README/progress.

### Giới hạn scope v0.3 hiện tại

- Pages dùng chung width/height/background của document; chưa có kích thước/background riêng từng page.
- Chưa export batch toàn bộ pages; export hiện là active page.
- Template engine mới chỉ substitute text token trong template có sẵn; chưa có template editor, data binding theo bảng/CSV hay batch generation.
- Apply template hiện thay toàn bộ document về một page mới, không merge vào các page hiện có.
- Text template chưa auto-layout/auto-fit; variable dài có thể overlap nếu vượt bounds cố định.

### Không đưa vào v0.2

- Multi-page document.
- Nested group hierarchy phức tạp.
- Full image crop interaction bằng mask/handles như Canva.
- Blend modes, filters nâng cao.
- WASM/rendering engine mới.

## Ghi chú vận hành lịch sử cho phiên Devin cũ

1. `cd /home/ubuntu/repos/wriven-studio`
2. Đọc `GOAL.md`, `NOTES.md`, file này, `git status`, `git log --oneline -10`.
3. Chạy `npm test` trước khi sửa lớn.
4. Làm theo thứ tự: schema/core → renderer/export → GUI panels/shortcuts → tests → README → commit → deploy.
5. Commit từng phần hoàn chỉnh. Không force-push, không destructive git.
6. Production server mới nhất hiện chạy port `4202`; deploy bản mới phải dùng port khác, chờ 15s rồi mới tắt server cũ.
7. Xem AGENTS.md và kiểm tra nhánh hiện tại trước khi đồng bộ.

## Log v0.2

- 2026-12-29: tạo `progress.md`; bắt đầu phân tích schema/core/renderer cho grouping, crop và shadow.
- 2026-12-29: implement xong phần đầu v0.2: schema thêm `groupId`, image crop fields, `shadow`; core có `element.group`/`element.ungroup`; GUI có Ctrl+G/Ctrl+Shift+G, nút Group/Ungroup, group badge, crop inputs, shadow controls; renderer Fabric + SVG/export áp dụng crop và shadow. Targeted checks: build/lint/unit pass; e2e grouping pass; e2e crop/shadow properties pass sau khi sửa clamp crop tự co vùng crop theo X/Y.
- 2026-12-29: hoàn thiện v0.2: SDK version `0.2.0`, package version `0.2.0`, MCP `find_elements` hỗ trợ `groupId`, inspection trả `groupId`, ví dụ promo transaction có shadow + grouped CTA, README cập nhật. Full validation pass: lint, build, **20/20 tests** (unit + MCP + browser e2e). CLI smoke test render PNG 1080×1080 pass.
- 2026-12-29: deploy v0.2 production version 5 trên port `4177`, commit `f0c9f80`. Production UI recording pass cho group/ungroup, click một member chọn cả group, drag cả group, crop image qua Properties và shadow effects; console sạch. Caveat không phải app logic: double-click row trong GTK file picker đóng dialog nhưng không import; chọn file rồi bấm Open hoạt động. Chưa test persistence grouping sau reload trong recording, nhưng autosave/schema có e2e persistence chung và groupId nằm trong document JSON.

## Log v0.3

- 2026-12-30: implement multi-page schema/backward migration, page commands trong EditorCore, active-page filtering cho Fabric/SVG/export/layers/copy-paste, page controls trong status bar, asset manager cơ bản trong Document properties, template token substitution + `template.apply`. Targeted checks: lint/build pass; unit multi-page/template pass; MCP page/query test pass; e2e page+asset reuse pass sau khi sửa Zustand selector trả array mới gây infinite render.
- 2026-12-30: deploy v0.3 production version 6 trên port `4178`, commit `e0c40df`. Full validation pass: lint/build/**23/23 tests**. CLI smoke render PNG pass; CLI multi-page render pixel-verified active page là đỏ `#FF0000`. Production UI recording pass cho add/switch/duplicate page, layer isolation, import asset, Assets Insert, template menu; console sạch. Bổ sung e2e persistence sau reload cho multi-page/assets và unit page.rename. Known product limitations: template apply replace whole document; text template chưa auto-fit nên variable quá dài có thể overlap.

## v0.4 — đã hoàn thành

Mục tiêu theo roadmap: authentication, backend, cloud storage. Scope MVP chọn cho đợt này:

1. Backend Node tích hợp production server, `node:sqlite`, không thêm native dependency.
2. Email/password auth bằng scrypt + HttpOnly session cookie.
3. Cloud documents per-user: list/save/load/delete; autosave local vẫn là fallback; cloud save manual mặc định, Auto-sync chỉ chạy khi user bật rõ ràng.
4. UI cloud trong Document properties: signup/login, cloud save/load/delete.
5. Regression/API/e2e coverage rồi deploy production.

Giới hạn MVP: chưa có email verification/password reset/OAuth/sharing/team permissions/realtime collaboration; backend là single-node SQLite, chưa phải managed cloud infrastructure.

## Log v0.4

- 2026-12-30: bắt đầu v0.4; chọn backend Node built-in HTTP + `node:sqlite` để tránh native dependency, auth scrypt + HttpOnly cookie, local-first fallback vẫn giữ.
- 2026-12-30: implement backend cloud MVP: Node built-in HTTP + `node:sqlite`; scrypt password hash; HttpOnly SameSite session cookie, Secure khi host public; signup/login/logout/me; per-user design list/save/load/delete; production server phục vụ cả static dist và API. UI Document properties có cloud signup/login/save/load/delete; autosave local vẫn giữ; cloud save manual mặc định, Auto-sync opt-in. Sau production validation, fix hai vấn đề: (1) `replaceDocument` không còn tự bump revision khi open/load/restore, tránh revision tăng ảo; (2) cloud không còn silently auto-sync mọi edit — user phải bấm Save hoặc bật Auto-sync. Validation hiện tại: lint/build pass, **26/26 tests pass** gồm backend API integration + browser signup/save/load/reload e2e.
- 2026-12-30: production UI recording phát hiện cloud auto-sync quá aggressive và revision tăng ảo sau load/reload. Đã fix ngay: cloud manual-by-default + checkbox Auto-sync opt-in; `EditorCore.replaceDocument` không bump revision khi chỉ open/load/restore. Targeted tests pass: unit revision regression, cloud API, browser cloud e2e giữ revision ổn định sau load/reload.
- 2026-12-30: full validation sau fix cloud sync/revision: lint/build pass, **26/26 tests pass**. Deploy production v0.4 fixed lần đầu ở App version 8, port `4181`.
- 2026-12-30: regression production version 8 phát hiện thêm hai lỗi: reload sau Cloud Load có thể restore local document mới hơn thay vì document vừa load; Auto-sync có thể ghi cloud một lần sau reload dù không có edit. Đã fix phần đầu: startup local ordering dùng `locallySavedAt`, Cloud Load persist local ngay, cloud sync lưu fingerprint document đã upload để skip upload idempotent sau reload. Deploy App version 9/port `4182`; production confirmation xác nhận restore regression đã hết.
- 2026-12-30: production confirmation version 9 vẫn phát hiện fingerprint miss sau real edit vì fingerprint phụ thuộc object key order/defaults trước khi reload validate canonicalize document. Đã fix bằng canonical stable fingerprint: validate document rồi serialize stable-sorted keys trước khi hash. Full validation: lint/build pass, **27/27 tests pass**, gồm unit fingerprint độc lập key order/defaults và e2e restore sau Cloud Load.
- 2026-12-30: deploy production v0.4 final ở App version 10, port `4183`, commit `ad0981e`. Production UI recording pass với fresh account: manual cloud save không silent sync; Cloud Load + reload restore đúng cloud document thay vì scratch; revision ổn định; Auto-sync sync real edits nhưng unchanged reload giữ nguyên backend revision và `updatedAt` qua hai vòng kiểm tra; console sạch. Đã cleanup server cũ, chỉ còn production port `4183`.

## v0.5 — PARTIAL · đã hoàn thành bộ quy tắc offline

Mục tiêu theo roadmap: AI-assisted design, editable generation. Scope MVP chọn cho đợt này:

1. Provider-agnostic design generation service trong editor core, không hard-code vào UI.
2. Local heuristic provider chạy offline không cần API key: prompt → document semantic gồm text/shape editable, roles/tags rõ ràng.
3. Agent command `design.generate` atomic/undoable; document tạo ra vẫn edit được hoàn toàn bằng GUI/API.
4. UI Generate panel nhập prompt, chọn kích thước/palette nếu cần, generate vào document hiện tại.
5. Unit/e2e coverage rồi deploy production.

Giới hạn MVP: chưa gọi external LLM vì chưa có provider API key; heuristic generation là nền editable generation, chưa phải model generative thật. Chưa generate ảnh bitmap, chưa brand kit, chưa iterative chat refinement.

## Log v0.5

- 2026-12-30: implement `generateEditableDesign` heuristic/local provider: prompt parsing, kind detection promo/quote/product/event, palette detection tech/nature/playful/luxury/minimal, semantic editable text/shape layers, auto-fit font sizing tránh overflow và landscape-safe layout.
- 2026-12-30: thêm undoable agent command `design.generate`, browser SDK `wrivenStudio.generate()`, Generate design panel trong Document properties, CLI `design generate`, MCP `generate_design`; package/SDK/MCP version `0.5.0`.
- 2026-12-30: validation trước deploy: lint/build pass, **30/30 tests pass** gồm unit generation/undo/landscape/no-overflow, MCP generation, GUI generation/edit/undo e2e. CLI smoke `generate` + `render` pass, PNG 800×800 đúng kích thước và visual kiểm tra không clip headline.
- 2026-12-30: deploy production v0.5 App version 11, port `4184`, commit `ec04165`. Production UI recording pass: Generate panel tạo Aurora Coffee luxury promo 8 objects, layers semantic, không clip; edit headline qua Properties; undo/redo edit và undo/redo generation đúng; SDK `wrivenStudio.generate` tạo Solar Lamp 800×800 7 objects có `editable-generation`; reload persist local; console sạch. Đã cleanup server cũ, chỉ còn port `4184`.

Giới hạn v0.5 hiện tại: generation provider là deterministic/local heuristic, chưa phải external generative LLM vì chưa có provider API key; chưa generate ảnh bitmap, brand kit, iterative chat refinement hay layout critique nâng cao. Text Properties textarea commit khi blur/Tab, không live-update từng keystroke.

## v0.6 — đã hoàn thành

Mục tiêu theo roadmap: bulk generation, data binding. Scope MVP chọn cho đợt này:

1. Data rows từ CSV hoặc JSON array, field là string; parser thuần TypeScript không dependency mới.
2. Token binding `{{field}}` vào text content/name/description; command `data.apply` apply row đầu vào active page.
3. Command `bulk.generate` dùng active page hiện tại làm template, tạo một page cho mỗi row, remap element/group/page ids, atomic/undoable.
4. UI Bulk panel paste CSV/JSON, apply first row hoặc generate pages.
5. CLI hỗ trợ bulk generation và render batch pages nếu implementation giữ được đơn giản/đáng tin.
6. Unit/e2e coverage rồi deploy production.

Giới hạn MVP: chưa connect Google Sheets/database/API data source; chưa batch export zip trong browser; chưa conditional logic/layout adaptation theo độ dài field ngoài validation hiện có; pages vẫn dùng chung width/height/background.

## Log v0.6

- 2026-12-30: implement data-binding core: CSV parser hỗ trợ quote/comma/multiline, JSON array rows, sanitize keys, token substitution `{{field}}`, `data.apply` active page, `bulk.generate` clone active page thành một page/row với element/group/page ids remap và cap 200 rows.
- 2026-12-30: expose v0.6 qua UI Bulk generation panel, SDK `dataApply`/`bulkGenerate`, CLI `bulk`/`bind`, CLI `render --all-pages`, MCP `bulk_generate`; package/SDK/MCP version `0.6.0`; thêm `examples/data/promo-rows.csv`.
- 2026-12-30: validation trước deploy: lint/build pass, **35/35 tests pass** gồm CSV parser, data.apply/bulk.generate atomic undo, MCP bulk, GUI bulk pages. CLI smoke bulk + render all pages pass, xuất 2 PNG 800×600 đúng nội dung First/Second.
- 2026-12-30: deploy production v0.6 App version 12, port `4185`, commit `8014edd`. Production UI recording pass: tạo token template qua GUI, Preview first row thay `{{headline}}`/`{{cta}}`, undo về tokens, Generate pages tạo 3 pages đúng tên/nội dung/layer isolation, SDK bulkGenerate đúng 3 pages, reload persist multipage document; console sạch. Repo đã push lên `https://github.com/and1truong/designboard`.

Ghi chú UX v0.6: `page.select` hiện vẫn nằm trong undo history, nên sau khi chuyển page cần undo các bước select trước khi undo bulk generation; textarea Bulk panel là component-local nên reload không giữ nội dung paste, nhưng document đã generate vẫn persist.

## v0.7 — đã hoàn thành

Mục tiêu theo roadmap: collaboration, sharing, comments. Scope MVP chọn cho đợt này:

1. Share link theo cloud document với role `viewer` hoặc `editor`; link không cần tài khoản để mở.
2. Shared editor save lên document gốc của owner qua server revision check; conflict HTTP 409 thay vì silently overwrite.
3. Shared viewer read-only về phía server và client guard tối thiểu.
4. Comments theo shared document, có thể gắn page/element hiện tại, resolve/unresolve, không realtime websocket.
5. Presence nhẹ bằng heartbeat/polling: hiển thị ai đang mở link và page hiện tại.
6. Collaboration sync foundation: polling server revision; auto-reload khi local chưa sửa, hiển thị conflict khi hai phía cùng sửa.
7. Unit/e2e coverage rồi deploy production.

Giới hạn MVP: chưa realtime co-editing từng operation/CRDT/websocket, chưa cursor/selection sync, chưa permissions theo email/team, chưa notification/mention, chưa threaded replies. Share link ai có link đều mở được; revoke link là cách thu hồi quyền.

## Log v0.7

- 2026-12-30: chốt scope v0.7 collaboration/sharing/comments và bắt đầu implement backend share/comment/presence foundation.
- 2026-12-30: implement backend v0.7: `shares`, `comments`, `presence` SQLite tables; owner share create/list/revoke routes; public shared load/document save/comment/resolve/presence routes; server-managed cloud sync revisions và stale write HTTP 409.
- 2026-12-30: implement editor collaboration client: shared link initialize/load, read-only viewer guards, editor autosync qua shared token, polling + presence heartbeat, clean auto-reload, dirty conflict state, reload/overwrite recovery, Share panel, Collaboration panel comments/presence, SDK `wrivenStudio.collaboration`; package/SDK/MCP version `0.7.0`.
- 2026-12-30: targeted validation trước full suite: lint/build pass, cloud unit **3/3** pass, collaboration e2e targeted pass cho editor link sync, presence/comment propagation và viewer read-only guard. Commit implementation `b4ced95` đã push.
- 2026-12-30: full validation sau implementation: lint/build pass, **37/37 tests pass**. Deploy production v0.7 App version 13 port `4186`, commit `b4ced95`.
- 2026-12-30: production testing v13 phát hiện 2 bug thật: tạo viewer link từ owner stale có thể overwrite collaborative edit; Collaboration panel biến mất khi select element nên không attach/comment/xử lý conflict được qua GUI. Đã fix bằng strict server revision cho `/api/designs`, share creation không implicit re-save document đã tồn tại, render Collaboration panel cả trong element Properties, thêm view-only banner.
- 2026-12-30: validation sau fix: lint/build pass, **37/37 tests pass**; thêm regression strict cloud revision + GUI collaboration visible/no-revert viewer-link. Deploy production App version 14 port `4187`, commit `6173d4b`; server cũ đã cleanup, chỉ còn `4187`.
- 2026-12-30: production retest App version 14 pass: owner signup/cloud save/editor link; hai unauthenticated editors sync rename qua polling; presence Alpha/Beta; GUI element-attached comment khi element đang selected; tạo viewer link không revert collaboration edit; viewer banner/read-only client+server 403; conflict controls visible khi selected và Reload server version hoạt động; stale `/api/designs` write trả 409; revoke links trả 404; production test data cleanup xong. Evidence: `/home/ubuntu/screencasts/rec-d39abab4-7bb3-4028-9461-0ce00d58351d/rec-d39abab4-7bb3-4028-9461-0ce00d58351d-edited.mp4`, `/home/ubuntu/screenshots/wriven_v14_collab_element_evidence.png`, `/home/ubuntu/screenshots/wriven_v14_viewer_conflict_cleanup_evidence.png`.

Giới hạn v0.7 hiện tại: collaboration vẫn polling/snapshot-based, chưa realtime CRDT/operation merge, cursor/selection sync, threaded replies/mentions/notifications hay team permissions. `Overwrite server` đã hiển thị nhưng chưa được production-test end-to-end; overwrite là thao tác destructive explicit. Viewer vẫn thấy editing controls nhưng có banner rõ và mutation bị chặn client+server.

## v0.8 — đã hoàn thành

Mục tiêu theo roadmap: animation, nâng cấp rendering nếu cần. Scope MVP chọn cho đợt này:

1. Animation metadata trong document schema cho mọi element: preset `fade`, `slide-up/down/left/right`, `zoom`, `spin`; `durationMs`, `delayMs`, `easing`, `loop`.
2. Agent commands `animation.set`/`animation.clear` atomic/undoable; `element.update` cũng patch được animation như mọi semantic field khác.
3. GUI Animation section cho selected object và playback preview trong editor mà không mutate document/history.
4. Page-level playback controls và WebM export nếu MediaRecorder/canvas capture ổn định trong Chromium.
5. Rendering performance improvement nhỏ nhưng đo được: tránh rebuild object không cần thiết hoặc benchmark rõ bottleneck hiện tại.
6. Unit/e2e coverage rồi deploy production.

Giới hạn MVP: chưa timeline editor/keyframe tracks nâng cao, chưa motion path/vector animation, chưa GIF/MP4 muxing chuẩn (WebM trước), chưa animated SVG/public player, static PNG/JPEG export vẫn là frame cuối/static document.

## Log v0.8

- 2026-12-30: chốt scope v0.8 animation/rendering và bắt đầu phân tích Fabric animation/playback/export pipeline.
- 2026-12-30: implement animation schema (`fade`, slide 4 hướng, `zoom`, `spin`; duration/delay/easing/loop), core commands `animation.set`/`animation.clear` atomic/undoable, inspection và `element.create` copy animation. Unit regression pass cho set/validate/undo/redo/clear.
- 2026-12-30: implement Fabric playback preview không mutate document/history, GUI Animation section cho selected object, page-level Animation playback controls, SDK convenience `setAnimation`/`clearAnimation`, MCP `set_animation`, package/SDK/MCP version `0.8.0`.
- 2026-12-30: implement WebM export bằng hidden StaticCanvas + `captureStream`/`MediaRecorder`, GUI Export WebM và SDK `exportAnimationWebm`; targeted browser e2e pass: preview không mutate semantic document và SDK export trả `data:video/webm` thật.
- 2026-12-30: rendering performance improvement: cache decoded `HTMLImageElement` theo image asset payload để renderer không decode lại cùng ảnh mỗi lần rebuild object; cache cap 50 entries. Benchmark browser với PNG ~376KB: first image object construction ~10ms, cached constructions trung bình ~0.04ms (8 lần), tức repeated rebuild gần như bỏ qua decode image. Commit implementation `eca8b23` đã push.
- 2026-12-30: full validation v0.8 pass: lint/build pass, **40/40 tests pass** gồm animation schema/command unit regression, browser e2e preview không mutate document + SDK WebM export thật, regression anonymous bootstrap không gọi cloud list/401. Commit docs/agent surface `65501b0`, commit auth bootstrap `0ce5558`, commit final anonymous cloud bootstrap `0ad38f6`; tất cả đã push lên GitHub.
- 2026-12-30: deploy production v0.8 final App version 17, port `4190`, commit `0ad38f6`. Production UI recording pass: fresh anonymous load sạch console/page errors, `/api/auth/me` trả 200 signed-out, không request `/api/designs` hay 401; SDK `0.8.0`; GUI animation slide-up 600ms preview chạy; document JSON/revision không đổi trong preview; undo không có preview step. Detailed v15 evidence vẫn chứng minh WebM export: GUI download WebM thật 68K, SDK export VP9 1080×1080, frame progression rõ, page playback/text edit/undo-redo pass. Đã cleanup server cũ, chỉ còn port `4190`.
- Evidence v0.8: recording final `/home/ubuntu/screencasts/rec-8c7753f3-32f3-4297-8417-ad0e8420931a/rec-8c7753f3-32f3-4297-8417-ad0e8420931a-edited.mp4`; screenshot final `/home/ubuntu/screenshots/wriven_v17_final_confirmation.png`; detailed recording `/home/ubuntu/screencasts/rec-e61ef7d7-6207-49b6-a8c9-bf495989555f/rec-e61ef7d7-6207-49b6-a8c9-bf495989555f-edited.mp4`; exported WebM `/home/ubuntu/screencasts/wriven_v08_gui_animation_1.webm`, `/home/ubuntu/screencasts/wriven_v08_sdk_animation.webm`; frame evidence `/home/ubuntu/screenshots/wriven_v08_exported_video_frames_grid.png`, `/home/ubuntu/screenshots/wriven_v08_animation_ui_evidence.png`, `/home/ubuntu/screenshots/wriven_v08_preview_motion_comparison.png`.

Giới hạn v0.8 hiện tại: animation là metadata playback hữu hạn theo object, chưa timeline/keyframe editor nâng cao, motion path/vector animation, animated SVG/public player hay MP4/GIF muxing; loop export bị cap quanh 5 giây để tránh video vô hạn; WebM export phụ thuộc Chromium/MediaRecorder. PNG/JPEG vẫn export static document/frame cuối. Image cache cải thiện decode nhưng renderer vẫn rebuild Fabric objects khi document sync; chưa có incremental scene graph diffing.

## v0.9 — hoàn thành

Mục tiêu theo roadmap: performance, security, reliability. Scope MVP chọn cho đợt này:

1. Renderer performance đo được: không full rebuild canvas khi chỉ đổi selection; reuse Fabric objects cho elements không đổi trong document sync nếu giữ được behavior hiện tại; benchmark tài liệu nhiều objects trước/sau hoặc ít nhất benchmark thao tác đã tối ưu.
2. Backend security hardening: security headers/CSP phù hợp production static+API, Origin/Fetch-Site guard cho authenticated mutating routes, rate limit in-memory cho login/signup và các shared mutation endpoints dễ bị abuse, cleanup expired sessions.
3. Reliability: `/api/health`, malformed JSON trả 400 thay vì 500, body quá lớn trả 413, giới hạn rõ ràng cho comment/presence/share payload, transaction cho auth signup/session creation nếu implementation an toàn với `node:sqlite`.
4. Regression tests cho security/reliability và renderer behavior; cập nhật README/progress, deploy production, record evidence.

Giới hạn MVP: chưa chuyển sang CRDT/websocket, chưa WASM/WebGL renderer, chưa distributed rate limit/session store, chưa external secrets manager hay managed backup; backend vẫn single-node SQLite. Security scan chuyên sâu bằng Devin Security không tự động chạy nếu chưa có approval riêng.

## Log v0.9

- 2026-12-30: chốt scope v0.9 performance/security/reliability và bắt đầu phân tích renderer sync + backend hardening.
- 2026-12-30: implement renderer performance optimization: selection từ Layers dùng `selectObjects` trực tiếp thay vì full document sync; document sync reuse Fabric objects không đổi theo stable semantic fingerprint + geometry check, prune objects ngoài active page, SDK `wrivenStudio.performance()` expose counters/timings. Benchmark browser với 84 canvas objects: full document sync sau update một shape ~26ms với 83 reused/1 created; selection sync ~0.2ms và không tăng document sync count. Targeted drag/multi-select/crop/animation e2e pass. Commit `2a35c2c` đã push.
- 2026-12-30: implement backend hardening/reliability: CSP + security headers cho production shell/API, Origin/Fetch-Site mutation guard có hỗ trợ loopback dev proxy/x-forwarded-host, in-memory rate limits cho signup/login/cloud save/share create/shared document/comments/resolve/presence, expired session cleanup, `/api/health`, malformed JSON 400/body-too-large 413, generic 500 không leak internal error, transactional signup, delete design cleanup shares/comments/presence trong transaction để share cũ không revive khi recreate cùng id. Unit regression 7/7 pass; cloud GUI và collaboration e2e targeted pass. Commits `a079203`/`5915905` đã push.
- 2026-12-30: production validation v18 phát hiện 2 lỗi thật: CSP chặn Google Fonts external stylesheet và Share panel request `/shares` 404 cho document chưa save cloud. Đã fix bằng self-host Inter qua `@fontsource/inter` và không fetch shares khi document id chưa tồn tại trong cloud list; thêm regression không request fonts.googleapis/gstatic và không nhận shares 404 trong signup/save/reload e2e.
- 2026-12-30: thử upgrade `fabric@7.4.0` để xử lý npm audit nhưng full browser regression fail 3 behavior quan trọng: drag precision, inline text editing, crop rendering. Quyết định giữ Fabric 6.x vì app không dùng vulnerable SVG serialization/gradient surfaces; đã tạo migration bug https://github.com/and1truong/designboard/issues/2. `npm audit` vẫn còn cảnh báo trong optional Node-only dependency chain của Fabric/canvas/jsdom (gồm tar/parse5 tùy cây install); các package này không nằm trong browser runtime và Fabric Node APIs không được app dùng, nhưng vẫn cần xử lý trong migration đó.
- 2026-12-30: sau fixes, validation local final: `npm run build` pass, `npm run lint` pass, `npm test` **45/45 pass** trên Fabric 6.x + self-hosted font + share guard.

- 2026-12-30: deploy production App version 19 trên port `4192`, commit `84fbf45`; cleanup server v17/v18, chỉ còn port `4192`. Production retest recording pass: fresh anonymous load usable, console/page errors clean, không CSP/font violation, không external Google Fonts, anonymous bootstrap chỉ `/api/auth/me` 200, không `/shares` 404 trước save, cloud signup/save/reload/restore/delete pass, health/security headers/origin 400/403 smoke pass. Renderer production quick stats: selection +1/document sync +0 (~0.3ms); update một object reuse 3/4 objects, create 1 (~5.3ms). Evidence: `/home/ubuntu/screencasts/rec-40fc8253-b1d3-4064-b5c1-4d5b6fb1acf6/rec-40fc8253-b1d3-4064-b5c1-4d5b6fb1acf6-edited.mp4`, `/home/ubuntu/screenshots/wriven_v19_load_performance_evidence.png`, `/home/ubuntu/screenshots/wriven_v19_cloud_flow_evidence.png`.

## v1.0 phase 1 — hoàn thành

Mục tiêu roadmap v1.0 là Commercial SaaS. Vì đây là phạm vi lớn, phase 1 chọn nền monetization/account entitlements trước khi mở rộng tiếp:

1. Plan model rõ ràng: Free/Pro, subscription status, billing metadata và migration SQLite an toàn cho existing users.
2. Entitlement enforcement đầu tiên: giới hạn số cloud designs theo plan, enforce server-side khi tạo cloud document mới; response lỗi có thông tin upgrade.
3. Stripe-ready billing foundation: endpoints status/checkout/portal/webhook, verify webhook signature, cập nhật plan từ Stripe events. Sandbox self-upgrade chỉ bật khi `WRIVEN_BILLING_SANDBOX=true`; production không bật nếu chưa cấu hình rõ.
4. Billing UI tối thiểu trong editor: plan hiện tại, usage/limit, upgrade/manage status, lỗi limit dễ hiểu.
5. Regression tests, docs, deploy production và recording evidence.

Giới hạn phase 1: chưa thu tiền thật nếu chưa có Stripe secret/price/webhook env; chưa team/workspace roles, invoice history, tax/currency localization, email verification/password reset/OAuth hay enterprise SSO. Phase này không tự cấu hình Stripe production vì cần secrets từ chú.

## Log v1.0

- 2026-12-30: chốt scope v1.0 phase 1 commercial SaaS billing/plans/entitlements.
- 2026-12-30: implement v1.0 phase 1 billing foundation: billing columns/migration cho existing users, Free/Pro entitlements (Free 3 cloud designs, Pro 100), `/api/billing/status`, sandbox self-upgrade dev-only, Stripe checkout/portal raw API integration, webhook signature verification + subscription lifecycle update, Stripe timeout 10s, usage/billing UI trong Cloud panel. Regression: legacy user migration, plan limit/sandbox upgrade, webhook valid/invalid signature + cancel lifecycle, Stripe checkout params mock, GUI billing display; full suite **49/49 pass**. Commits `1ec19c2`/`2227524` đã push.
- 2026-12-30: deploy production App version 20 trên port `4193`, code deploy commit `2227524`, docs/version commit `91a4ee8`; cleanup server v19. Production recording pass: SDK `1.0.0-alpha.1`, anonymous load/console/CSP/font sạch, GUI signup hiển thị Free plan `0/3`, Upgrade Pro disabled khi Stripe chưa cấu hình, cloud save cập nhật `1/3`, tạo thêm documents tới `3/3` thì document thứ 4 trả 403 `plan_limit_reached`, checkout/portal trả 503 đúng vì chưa cấu hình Stripe, sandbox-plan trả 404 đúng vì production không bật sandbox, renderer/animation/security smoke vẫn pass, disposable production data cleanup xong. Evidence: `/home/ubuntu/screencasts/rec-43fc6cbc-bb78-4614-950d-f057fd76d80d/rec-43fc6cbc-bb78-4614-950d-f057fd76d80d-edited.mp4`, `/home/ubuntu/screenshots/wriven_v20_editor_regression_evidence.png`, `/home/ubuntu/screenshots/wriven_v20_billing_cloud_evidence.png`.

## v1.0 phase 2 — hoàn thành

Mục tiêu theo lựa chọn của chú: bỏ qua Stripe thật, tiếp tục team/workspace permissions. Scope MVP cho phase này:

1. Workspace model rõ ràng: personal scope mặc định cho dữ liệu hiện có, team workspace có owner/editor/viewer, member list và migration SQLite an toàn.
2. Invite flow không cần email provider: owner tạo invite token/link theo email + role, người nhận login/signup rồi accept; token có expiry, email mismatch bị từ chối.
3. Cloud designs có `workspace_id`; personal designs hiện có vẫn thuộc owner. List/load/save/delete/share/comment enforce permission server-side: owner full quyền, editor đọc/sửa document trong workspace, viewer read-only.
4. UI tối thiểu trong Cloud panel: workspace selector/create, design badges, tạo/copy invite, accept invite, members/roles, lỗi quyền rõ ràng.
5. Regression tests cho permission matrix/invite/isolation, production deploy và recording evidence.

Giới hạn phase 2: chưa gửi email invite thật, chưa workspace-level billing/seat limits, chưa audit log, chưa transfer ownership, chưa granular per-document permission ngoài workspace/share links hiện có, chưa realtime CRDT. Existing anonymous share links vẫn hoạt động theo semantics hiện tại.

## Log v1.0 phase 2

- 2026-12-30: chốt scope team/workspace permissions sau khi chú chọn bỏ qua Stripe thật.
- 2026-12-30: implement backend workspace permissions: tables `workspaces`/`workspace_members`/`workspace_invites`, migration nullable `designs.workspace_id`, workspace create/list/details/invite/accept/remove APIs, invite expiry 7 ngày + email match + single-use, không downgrade role cao hiện có, cloud design list/load/save/delete/share/comment access theo owner/editor/viewer, editor update đúng row gốc bằng `rowid` thay vì tạo duplicate. Unit regression permission matrix/invite/isolation pass. Commit `b1660ee`.
- 2026-12-30: implement client workspace UI: CloudService workspace APIs, workspace selector/create/member list/remove/invite/copy link, auto accept `?invite=` sau signup/login/bootstrap, badge workspace/role trong cloud design list, Save disabled cho viewer scope, editor save workspace document giữ đúng `workspaceId`. E2E workspace owner/editor/viewer pass. Commit `4e8ae9f`.
- 2026-12-30: full validation trước deploy: lint/build pass, **51/51 tests pass** gồm backend workspace matrix và GUI invite acceptance/editor save/viewer read-only. Version bump `1.0.0-alpha.2`; production deploy/recording đang làm.
- 2026-12-30: deploy production App version 21 port `4194`; production recording phát hiện một UI/console regression thật: editor/viewer load workspace design thì Sharing panel tự gọi owner-only `/shares` và browser log 403, đồng thời vẫn hiển thị share buttons dù server deny. Không có permission bypass; editor save revision `r1→r2`, viewer direct save đúng 403.
- 2026-12-30: fix regression bằng cách skip `/shares` cho workspace non-owner và hiển thị owner-only note thay share controls. Commit `a59afeb`; metadata lock commit `4dbc3be`. Deploy production App version 22 port `4195`; focused recording pass: anonymous/editor/viewer/owner console đều sạch, editor/viewer không phát sinh `/shares` request, chỉ thấy owner-only note, viewer Save disabled và direct save 403, owner vẫn thấy share controls và `/shares` 200. Disposable production users/workspace/design đã cleanup; remaining rows kiểm tra = 0. Final validation sau fix: lint/build pass, **51/51 tests pass**. Evidence v22: `/home/ubuntu/screencasts/rec-43d77e00-de0f-4ed4-a5b8-d2172c1be298/rec-43d77e00-de0f-4ed4-a5b8-d2172c1be298-edited.mp4`, `/home/ubuntu/screenshots/wriven_v22_editor_viewer_sharing_readonly_composite.png`, `/home/ubuntu/screenshots/wriven_v22_owner_share_controls.png`; evidence workflow đầy đủ v21: `/home/ubuntu/screencasts/rec-f90bf8eb-14c0-45ba-b2ce-03596046cc87/rec-f90bf8eb-14c0-45ba-b2ce-03596046cc87-edited.mp4`, `/home/ubuntu/screenshots/wriven_v21_owner_workspace_evidence.png`, `/home/ubuntu/screenshots/wriven_v21_editor_viewer_permission_evidence.png`.

## v1.0 phase 5 — DONE

Mục tiêu tiếp theo của data governance là đóng vòng backup/restore sau khi phase 4 đã có export/delete:

1. Owner đăng nhập có thể import một backup JSON đúng format `wriven-workspace-backup` version 1 thành một workspace mới do chính user đó sở hữu; tên mặc định theo backup hoặc có thể override.
2. Restore cloud designs + comments vào workspace mới. Import remap design/comment ids để tránh conflict khi restore nhiều lần; importer trở thành owner của các design đã restore. Validate toàn bộ documents/comments trước khi ghi; tối đa 200 designs và 1000 comments/design trong một backup.
3. Enforce entitlements như create thủ công: workspace ownership limit theo plan và cloud design limit của importer. Import transactional: lỗi bất kỳ document/comment nào thì không tạo nửa workspace.
4. Security semantics: không restore members/invites/share links/audit cũ vì tokens và identities không nằm an toàn trong backup; importer là sole owner/member ban đầu và phải invite lại members. Workspace mới có audit `workspace.import` với counts và source workspace metadata.
5. UI trong Cloud panel: chọn file backup JSON, import, hiển thị lỗi validation/limit rõ ràng, auto chọn workspace mới sau restore.
6. Regression tests backend/GUI, production deploy và recording evidence.

Giới hạn phase 5: restore là disaster recovery/migration một chiều, không phải exact clone org cũ: members/invites/shares/audit history không được khôi phục; share links cũ không revive; server revision của designs reset theo rows mới. Chưa có archive/undelete grace period cho hard-delete, external audit shipping, Stripe/email thật hay realtime CRDT.

### Nghiệm thu B4/phase 5

- 2026-12-31: backend restore import commit `6f1bdf1`, GUI commit `cc66704`, test/docs version commit `2bcbf05`; full validation sau regression cuối lint/build pass, **57/57 tests pass**.
- 2026-12-31: production App v27 port `4200` pass backup restore workflow: export redacted backup, exact-name delete, import override name, auto-select restored workspace, một sole owner member, `workspace.import` audit, restored design/comment ids remapped, zero invites/shares restored. Test phát hiện bug UI thật: stale invite/share links từ workspace đã delete vẫn hiển thị trong restored UI dù backend không restore rows.
- 2026-12-31: fix stale links commit `dcc1707`, deploy App v28 port `4201`; critical after-restore assertions pass và valid new share vẫn hiển thị. Test phát hiện residual edge: ngay sau delete trước khi load document mới, share UI cũ vẫn còn.
- 2026-12-31: fix residual commit `ac31507` bằng refresh share rows theo cloud membership/workspace role changes; deploy final App v29 port `4202`, deploy commit `9b9c921`. Production recording pass: ngay sau delete `.share-row=0`, `.share-link-input=0`, không còn `Editor link đã sẵn sàng`; `.workspace-invite-link=0`; restore vẫn hoạt động; new share trên restored design vẫn hiển thị đúng; console zero errors/warnings; không stale workspace request/negative API; disposable rows cleanup zero. Evidence v27: `/home/ubuntu/screencasts/rec-98468dc5-91eb-4747-bc3e-4cfc61eb9ccd/rec-98468dc5-91eb-4747-bc3e-4cfc61eb9ccd-edited.mp4`, `/home/ubuntu/screenshots/wriven_v27_restore_result_and_cleanup_composite.png`; v28: `/home/ubuntu/screencasts/rec-b40be2a1-56fe-4e6d-bd2a-e3af48c60602/rec-b40be2a1-56fe-4e6d-bd2a-e3af48c60602-edited.mp4`, `/home/ubuntu/screenshots/wriven_v28_share_state_evolution_composite.png`; v29: `/home/ubuntu/screencasts/rec-ded2ea8b-6db4-4668-ab60-08f6c6f5d405/rec-ded2ea8b-6db4-4668-ab60-08f6c6f5d405-edited.mp4`, `/home/ubuntu/screenshots/wriven_v29_share_refresh_regression_composite.png`, `/home/ubuntu/screenshots/wriven_v29_workflow_composite.png`.
- 2026-12-31: user thêm hệ tài liệu điều phối `GOAL.md`/`PROGRESS.md`/`NOTES.md` và roadmap audit A1–A3; tạo tickets tech-debt/later tasks #3–#10. SaaS commercial expansion phase 6 tạm hoãn cho tới khi audit xong.

## v1.0 phase 4 — hoàn thành

Mục tiêu tiếp theo của commercial SaaS là workspace lifecycle/data governance sau khi entitlements/transfer/audit đã có:

1. Owner-only member role management: owner có thể đổi member giữa `editor`/`viewer` sau khi invite đã accept; không đổi owner hiện tại; audit `member.role` rõ previous/new role.
2. Owner-only workspace export backup JSON: metadata workspace, usage/entitlements, members, invites với token redacted, cloud designs + document JSON, comments, share metadata với token redacted, audit logs; export event được audit.
3. Owner-only workspace delete bằng explicit confirmation đúng tên workspace; xóa transactional workspace, members, invites, audit, cloud designs trong workspace và shares/comments/presence liên quan. Không hard-delete user accounts.
4. UI trong Cloud panel: role controls, Export backup download JSON, Delete workspace có nhập exact-name confirmation; lỗi quyền/confirmation dễ hiểu.
5. Regression tests backend/GUI, production deploy và recording evidence.

Giới hạn phase 4: export là backup/data portability một chiều, chưa có import/restore workspace; delete là destructive hard-delete sau confirmation, chưa có retention/grace period hoặc archive/undelete; chưa external audit shipping; vẫn chưa Stripe thật/email invite thật/realtime CRDT.

## v1.0 phase 3 — hoàn thành

Mục tiêu tiếp theo của commercial SaaS là hoàn thiện team/workspace operations mà không cần Stripe thật:

1. Workspace-level entitlements theo plan owner: Free tối đa 1 owned workspace và 3 seats/workspace; Pro tối đa 10 owned workspaces và 20 seats/workspace. Seat usage tính members hiện tại + pending invites để tránh vượt limit qua invite chờ accept. Dữ liệu đã tạo trước khi đổi plan vẫn hoạt động, nhưng không tạo/invite thêm khi đã chạm limit.
2. Workspace operations: owner rename workspace, transfer ownership cho một member hiện có; transfer transactional, target thành owner và owner cũ thành editor.
3. Audit log tối thiểu theo workspace: workspace create/rename/transfer, invite create/accept, member remove, design save/delete, share create/revoke. Owner xem audit qua API/UI; actor/timestamp/action/metadata rõ ràng.
4. UI trong Cloud panel: usage/seat limits, rename workspace, transfer ownership, audit activity list; lỗi limit/quyền dễ hiểu.
5. Regression tests backend/GUI, production deploy và recording evidence.

Giới hạn phase 3: vẫn chưa Stripe thật/email invite thật, chưa workspace delete/export retention policy, chưa audit tamper-proof shipping ra external log, chưa granular per-document roles hay realtime CRDT.

## Log v1.0 phase 4

- 2026-12-31: chốt scope workspace lifecycle/data governance: role updates, redacted export backup, exact-name workspace delete cascade.
- 2026-12-31: implement backend lifecycle: owner-only `POST /api/workspaces/:id/members/:userId/role`, redacted owner-only backup export, exact-name transactional workspace delete cascade cho workspace/members/invites/audit/designs/shares/comments/presence. Audit export che token targets của share/invite. Unit regression 15/15 cloud tests pass. Commit `1a9d0d8`.
- 2026-12-31: implement UI lifecycle: role select per member, Export backup download JSON, Delete workspace exact-name confirmation, refresh audit/workspace state sau thao tác. E2E GUI targeted pass cho role change/export/delete. Commit `c51220b`; docs/version `1.0.0-alpha.4` commit `2aed5c8`.
- 2026-12-31: full validation trước deploy: lint/build pass, **56/56 tests pass**. Production deploy/recording đang làm.
- 2026-12-31: deploy production App version 25 port `4198`; production recording pass cho role demotion, viewer read-only/direct 403, redacted backup export, exact-name delete cascade và post-delete access loss. Test phát hiện 3 vấn đề: dist chưa rebuild nên SDK vẫn alpha.3, editor reload sau workspace delete phát sinh stale workspace-details 404 dù UI recover, và personal cloud design Delete bị disabled do permission predicate workspace-only.
- 2026-12-31: fix production regressions: rebuild alpha.4, validate persisted workspace selection sau membership refresh và không fetch details cho workspace không còn trong list, personal design Delete enabled còn workspace non-owner vẫn disabled. Commits `7122982`/`e795d3f`. Full validation sau fix: lint/build pass, **56/56 tests pass** gồm regression không còn stale workspace details request.
- 2026-12-31: deploy production final App version 26 port `4199`, commit deploy `e795d3f`; cleanup server v25. Focused production recording pass: SDK đúng `1.0.0-alpha.4`, personal Delete enabled, workspace editor Delete disabled, export backup hoạt động, exact-name delete thành công, owner/editor recover personal-only, editor reload không request `/api/workspaces/workspace_<id>` và console hoàn toàn sạch. SQLite xác nhận workspace rows hard-deleted. Disposable users/sessions/personal design đã cleanup; remaining rows kiểm tra = 0. Evidence workflow v25: `/home/ubuntu/screencasts/rec-cd08c3b7-2521-43b6-8aab-bcfdea151210/rec-cd08c3b7-2521-43b6-8aab-bcfdea151210-edited.mp4`, `/home/ubuntu/screenshots/wriven_v25_roles_lifecycle_composite.png`, `/home/ubuntu/screenshots/wriven_v25_export_delete_composite.png`, `/home/ubuntu/screenshots/wriven_v25_backup_validation.png`; evidence fix v26: `/home/ubuntu/screencasts/rec-962bf441-7b63-4a36-8232-36e267d46633/rec-962bf441-7b63-4a36-8232-36e267d46633-edited.mp4`, `/home/ubuntu/screenshots/wriven_v26_delete_button_states_composite.png`, `/home/ubuntu/screenshots/wriven_v26_postdelete_recovery_composite.png`.

## Log v1.0 phase 3

- 2026-12-31: chốt scope workspace commercial operations.

- 2026-12-31: implement backend workspace commercial operations: Free/Pro workspace + seat entitlements, seat usage = members + pending invites, owner workspace ownership limit kể cả khi transfer, audit schema/helper với retention 500 entries/workspace, audit events cho workspace/invite/member/design/share, rename + transfer ownership transactional. Unit regression 14/14 cloud tests pass. Commit `168d3bf`.
- 2026-12-31: implement UI workspace operations: owned workspace usage, seat usage, rename control, transfer ownership confirmation, audit activity list, refresh audit ngay sau rename, persist workspace selection qua reload. E2E workspace operations pass. Commits `4f30771`/`129d9f3`.
- 2026-12-31: full validation trước deploy: lint/build pass, **54/54 tests pass**. Phát hiện test harness full-suite bị production signup rate limit khi số lượng test tăng, nên thêm `disableRateLimit` test-only option cho e2e server; production default vẫn enforce 429. Version bump `1.0.0-alpha.3`; production deploy/recording đang làm.
- 2026-12-31: deploy production App version 23 port `4196`; production recording pass cho Free workspace limit, seat usage `1/3→3/3`, seat limit, rename/audit, invite auto-accept, workspace selection persistence, transfer ownership và owner-tool removal. Hai lỗi 403 trong console là expected negative resource logs của limit tests, không phải unexpected app error. Test cũng phát hiện minor UX issue: cloud error render trùng trong Cloud storage và Sharing.
- 2026-12-31: fix duplicate cloud error bằng cách chỉ render error trong Cloud storage. Commit `751f03a`. Deploy production App version 24 port `4197`; focused recording pass: seat-limit error xuất hiện đúng 1 lần trong DOM/right panel, không còn duplicate trong Sharing, owner audit vẫn có `workspace transfer`. Disposable v23 users/workspace/invites/audit rows đã cleanup; remaining rows kiểm tra = 0. Final validation sau fix: lint/build pass, **54/54 tests pass**. Evidence workflow chính: `/home/ubuntu/screencasts/rec-e384b26d-06c9-4524-b7de-a7aaa3c0bc00/rec-e384b26d-06c9-4524-b7de-a7aaa3c0bc00-edited.mp4`, `/home/ubuntu/screenshots/wriven_v23_entitlements_rename_audit_composite.png`, `/home/ubuntu/screenshots/wriven_v23_transfer_owner_tools_composite.png`; evidence fix v24: `/home/ubuntu/screencasts/rec-51360294-d715-4924-9fb4-a4c6f417fa25/rec-51360294-d715-4924-9fb4-a4c6f417fa25-edited.mp4`, `/home/ubuntu/screenshots/wriven_v24_single_error_crop.png`.
