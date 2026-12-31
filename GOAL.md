# Wriven Studio goal

## North star

Xây **Wriven Studio** thành một nền tảng thiết kế đồ họa 2D chạy hoàn toàn trên browser, có thể phát triển thành commercial SaaS tương tự Canva nhưng **agent-first** từ nền tảng.

Outcome người dùng cốt lõi: mở browser, tạo thiết kế từ trang trắng, thêm/chỉnh sửa image/text/shape bằng chuột, lưu lại, cộng tác/chia sẻ và export sản phẩm đồ họa.

## Nguyên tắc bất biến

1. **Agent-first parity:** mọi thứ con người tạo được qua GUI phải tạo/chỉnh được qua Agent API; mọi thứ agent tạo ra phải vẫn editable đầy đủ bằng GUI.
2. **Một document format thống nhất:** semantic JSON document schema thuộc sở hữu Wriven, không phụ thuộc serialization riêng của Fabric.
3. **Editor Core độc lập:** core TypeScript thuần, không phụ thuộc React/DOM/Canvas/Fabric/MCP/OpenAI/browser APIs; UI, CLI, MCP và cloud cùng đi qua command/document core.
4. **Human GUI và agent API cùng thao tác một core:** không tạo tính năng GUI-only hoặc agent-only nếu không có lý do rõ ràng được ghi lại.
5. **Local-first:** autosave IndexedDB là nền; cloud sync/commerce/collaboration là lớp bổ sung explicit và an toàn.
6. **Commercial SaaS nhưng incremental:** mỗi phase phải chạy được, test được, deploy được; không để roadmap lớn làm hỏng editor hiện có.

## Kiến trúc nền đã chọn

- Browser UI: React + HTML DOM.
- Interactive canvas: Canvas 2D qua Fabric hiện tại.
- Document/render core: TypeScript.
- Chưa cần WASM ở giai đoạn này.
- CLI headless render và MCP server là các agent surfaces chính ngoài browser SDK.
- Backend hiện tại: Node built-in HTTP + `node:sqlite`, single-node, phục vụ static production bundle và API.
- Collaboration hiện tại: polling/snapshot-based, không phải CRDT realtime.

## Roadmap lớn

Đã hoàn thành theo từng phase; chi tiết evidence/log nằm trong `PROGRESS.md`:

- v0.1 editor nền, semantic document, command core, browser SDK, CLI/MCP, PNG/JPEG export.
- v0.2 grouping, crop image, shadow effects.
- v0.3 multi-page, template variables, asset reuse.
- v0.4 authentication, backend, cloud documents.
- v0.5 editable design generation.
- v0.6 CSV/JSON data binding và bulk page generation.
- v0.7 sharing links, comments, presence, polling collaboration.
- v0.8 animation presets/playback/WebM export và renderer reuse optimization.
- v0.9 security headers/rate limits/body limits/health/performance hardening.
- v1.0 phase 1 billing foundation và plan entitlements.
- v1.0 phase 2 team workspace permissions.
- v1.0 phase 3 workspace commercial operations, rename/transfer/audit.
- v1.0 phase 4 member role lifecycle, workspace backup export, exact-name workspace delete.
- v1.0 phase 5 workspace backup restore/import.

## Hướng tiếp theo sau phase 5

Ưu tiên tiếp theo nên chọn từ các hướng còn thiếu có giá trị commercial rõ:

1. Archive/undelete grace period hoặc purge policy sau hard-delete/backup lifecycle.
2. Granular per-document permissions ngoài share links hiện tại.
3. External/tamper-proof audit shipping.
4. Email delivery thật cho invites và account flows.
5. Stripe thật khi đã có secrets/production payment decision.
6. Realtime collaboration/CRDT khi product cần multiplayer mạnh hơn polling.
7. Fabric 7 migration sau khi regression drag/text/crop được giải quyết, tracked ở issue #2.

Không tự ý làm các hướng cần secret/bên thứ ba như Stripe/email/generative LLM nếu chưa có quyết định và credentials.

## Non-goals trừ khi user chốt lại

- Không realtime CRDT/multiplayer cursor sync trong các phase hiện tại.
- Không timeline/keyframe editor nâng cao, motion path, MP4/GIF muxing chuyên sâu.
- Không plugin ecosystem, mobile editor, print-specialized PDF hay WASM renderer nếu chưa có scope riêng.
- Không external generative AI provider khi chưa có key.
- Không bypass security/compliance gates; không commit secrets; không destructive git.

## Cách dùng file này

- `GOAL.md` giữ phương hướng dài hạn và các nguyên tắc ít đổi.
- `PROGRESS.md` giữ trạng thái hiện tại, phase đang làm/hoàn thành, validation evidence, deployment và gotchas.
- `NOTES.md` giữ curated review notes, decisions/caveats, tech-debt tickets và operational gotchas đáng lưu tâm.
- Khi context cạn: đọc `GOAL.md` trước để biết “vì sao/đi đâu”, sau đó đọc đầu và các log cuối của `PROGRESS.md` để biết “đang ở đâu/việc tiếp theo”.
