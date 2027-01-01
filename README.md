# Wriven Studio

Agent-native, browser-based 2D design editor v1.0.0-alpha.28.

The product is built around a shared editor engine for two clients:

- humans, through the React + Canvas GUI;
- agents and automation, through structured commands, the browser SDK, and the CLI.

## Stack

- Vite + React + TypeScript
- Fabric.js Canvas renderer
- Pure TypeScript editor core with a custom JSON document schema
- Zustand UI state
- IndexedDB local-first persistence through Dexie
- Playwright-powered headless rendering for the CLI/MCP using the same Fabric export pipeline as the browser

## Run the editor

```bash
npm install
npm run dev
```

Run the cloud backend in development (Vite proxies `/api` to port 4179):

```bash
npm run server
npm run dev
```

Build production assets and start the integrated static + API server:

```bash
npm run build
PORT=4179 npm run start
```

When deploying behind a reverse proxy or CDN, rate limiting uses the direct socket peer by default and ignores client-supplied `X-Forwarded-For`. Set `WRIVEN_TRUSTED_PROXIES` to a comma-separated list of exact proxy IP addresses (for example `127.0.0.1,::1`) only when those proxies are the immediate peer. The proxy/CDN must append or rewrite `X-Forwarded-For` with the real downstream peer; Wriven then strips trusted proxy hops from the right and uses the first untrusted client address. Do not set this variable for a direct internet-facing server.

Run tests and lint:

```bash
npm test
npm run lint
```

## Browser Agent API

The editor installs `window.wrivenStudio` in the browser console:

```js
wrivenStudio.commandRegistry() // canonical command metadata + payload JSON schemas
wrivenStudio.inspect()
wrivenStudio.find({ role: 'headline', pageId: 'page_1' })
wrivenStudio.execute({
  type: 'element.update',
  payload: { id: 'headline', content: 'Giảm giá 70%' },
})
wrivenStudio.transaction('Create banner', commands, true) // dry run
wrivenStudio.execute({
  type: 'page.add',
  payload: { name: 'Version B', width: 1080, height: 1350, background: '#111827' },
})
wrivenStudio.execute({ type: 'preset.list', payload: {} })
wrivenStudio.execute({
  type: 'preset.duplicatePage',
  payload: { presetId: 'x-post', id: 'page_1' },
})
wrivenStudio.execute({
  type: 'preset.createVariants',
  payload: { id: 'page_1', presetIds: ['x-post', 'facebook-cover'] },
})
wrivenStudio.execute({
  type: 'vector.setNodeHandles',
  payload: { id: 'vector_1', index: 0, out: { x: 0.2, y: -0.2 } },
})
wrivenStudio.execute({
  type: 'page.reorder',
  payload: { id: 'page_1', index: 1 },
})
wrivenStudio.generate('Create a luxury poster for Aurora Coffee launch', 1080, 1080)
wrivenStudio.dataApply({ headline: 'AURORA LAUNCH', cta: 'SHOP NOW' })
wrivenStudio.bulkGenerate([{ headline: 'First', cta: 'BUY' }, { headline: 'Second', cta: 'LEARN' }])
wrivenStudio.execute({
  type: 'template.apply',
  payload: { template: 'promo', variables: { headline: 'TET SALE', cta: 'MUA NGAY' } },
})
wrivenStudio.execute({
  type: 'element.group',
  payload: { ids: ['headline', 'cta'] },
})
wrivenStudio.validate()
wrivenStudio.execute({ type: 'design.critique', payload: {} }) // read-only element-linked findings + repair command suggestions
wrivenStudio.execute({ type: 'svg.export', payload: {} })
wrivenStudio.performance() // renderer sync/reuse timings and counters
await wrivenStudio.preview(768)
await wrivenStudio.exportPng(2)
await wrivenStudio.exportPng(1, 'page_1')
await wrivenStudio.exportPagesZip({ format: 'png', multiplier: 1, pageIds: ['page_1'] })

// Animation workflows
wrivenStudio.setAnimation('headline', { preset: 'slide-up', durationMs: 700, easing: 'ease-out' })
wrivenStudio.clearAnimation('headline')
await wrivenStudio.exportAnimationWebm()

// Collaboration/share workflows
await wrivenStudio.collaboration.createShareLink('editor')
wrivenStudio.collaboration.state()
await wrivenStudio.collaboration.addComment('Please tighten this headline', 'headline')
await wrivenStudio.collaboration.syncNow()
```

Every GUI mutation goes through the same command-oriented document model, so agent-created documents remain editable by humans.

### Generation provider contract

`design.generate` accepts a synchronous, core-compatible provider through `new EditorCore(document, { designProvider, generationMaxRounds })`. A provider returns a complete semantic document draft and may implement `revise(input, feedback)` to react to quality findings before deterministic repair is applied:

```ts
interface DesignGenerationProvider {
  id: string;
  generate(input: NormalizedDesignGenerationInput): DesignProviderDraft;
  revise?(input: NormalizedDesignGenerationInput, feedback: DesignGenerationFeedback): DesignProviderDraft | undefined;
}
```

The offline evaluator checks editability, semantic roles, artboard bounds, estimated text overflow, effective contrast and text overlap. Generation stops when quality passes or after `maxRounds` (default 3, clamped 1–5); a failed generation throws before mutation, so command execution remains atomic. External asynchronous model adapters are intentionally outside the synchronous core boundary until a provider decision and credentials exist.

For raster visual verification, the CLI exposes an external headless-Chromium orchestrator that keeps `EditorCore` renderer-independent:

```bash
npm run design -- generate --visual --prompt "Create a luxury coffee poster" --output poster.design.json
```

`--visual` first applies the fast structural evaluator, then renders visible text layers in isolation through the same Fabric export pipeline. It measures real glyph ink bounds with rotation-aware geometry on an expanded analysis canvas, catches horizontal/vertical/off-artboard overflow that font-size estimates miss, detects actual glyph overlap, scores raster contrast only when the local backing is uniform enough to avoid guesses, maps findings back to element IDs, and feeds them into the same bounded revise/repair/retest loop. The visual path is intentionally CLI/CI-only for generation; GUI/MCP generation keep the synchronous structural gate.

Existing designs can also be audited and repaired through the C8 visual critique workflow. `design.critique` is a read-only core command returning element-linked structural findings plus canonical repair command suggestions. Browser GUI, CLI `critique` and MCP `critique_design` use an offline provider plus raster preview evaluation outside the core, whitelist only safe element movement/update/resize commands, retest for at most three rounds, write the final PNG preview artifact on CLI/MCP, and return the original document with `rolledBack: true` when convergence fails. Browser raster critique evaluates every page with per-page dimensions and scores contrast only on uniform local backing; Node CLI/MCP use the fuller headless raster evaluator. External multimodal critique providers are intentionally absent until a provider decision and credentials exist.

## Editor capabilities

- Social format presets: stable/versioned Instagram, Facebook, X and Story catalog entries expose pixel dimensions, aspect ratios, source/check-date metadata and editor-only safe areas. The New document/Create page/Duplicate-to-format pickers support presets or custom dimensions plus editable blank/promo/quote/product starter layouts; agents use `preset.list`, `preset.createDocument`, `preset.addPage`, `preset.duplicatePage` and one-undo batch `preset.createVariants`. Actual page dimensions persist in the document, so later catalog updates do not mutate old designs. Instagram-only multi-page documents warn when mixed carousel aspect ratios would produce inconsistent carousel exports; validation also warns when meaningful text/role content extends outside a preset safe area. The export-pages dialog previews pages and downloads current/selected/all pages as ordered uniquely named PNG or JPEG files inside a ZIP; SDK exposes the same ZIP bytes, and CLI/MCP can render a requested page ID headlessly.
- Mixed-size multi-page documents: page add/select/rename/update/reorder/duplicate/delete, backward-compatible JSON inheritance, raster page thumbnails, drag reorder, and agent commands `page.add`, `page.select`, `page.rename`, `page.update`, `page.reorder`, `page.duplicate`, `page.delete`. `document.width/height/background` are defaults; optional per-page overrides control the active artboard, validation/layout, thumbnails, browser export, SVG export, WebM export, MCP preview and headless page rendering.
- Canvas artboard with zoom, pan, fit, click insertion, inline text editing, multi-select drag/resize/rotate, smart snapping and alignment guides.
- Rich text inside one text element: semantic UTF-16 `styleRanges` support per-range font family/size/weight/color/italic/underline through `text.format`; inline GUI selection supports Ctrl/Cmd+B/I/U, ranges survive content edits, wrapping, resize, save/reload and undo.
- Rectangle, ellipse, line, editable vector paths, text, PNG/JPEG/WebP image assets, layer ordering, lock/hide, copy/paste/duplicate/delete. Vector geometry uses normalized frame coordinates `0..1`; GUI node editing is numeric in the vector dialog, while agents use canonical `vector.addNode`, `vector.moveNode`, `vector.deleteNode`, `vector.setNodeHandles` and `vector.setClosed` commands. SVG export/import preserves vector points and cubic handles for the published M/L/C/Z subset.
- Persistent flat grouping: Ctrl+G/Ctrl+Shift+G or sidebar buttons; selecting one member transforms the whole group and agents can use `element.group`/`element.ungroup`.
- Persistent auto-layout frames: horizontal/vertical flow, ordered child IDs, padding, gap, justify, cross-axis start/center/end/stretch anchoring and fixed/fill main-axis sizing. Multi-select elements and choose Auto layout in Properties, or use canonical `layout.apply`, `layout.setChildren`, `layout.addChild`, `layout.removeChild` and `layout.updateChild` through SDK/CLI/MCP. Frame resize reflows children in the same undoable mutation; fixed oversized children and long text surface deterministic overflow validation. Nested auto-layout containers are not supported yet.
- Linked components and design tokens: create a component from a multi-selection, instantiate linked editable copies, edit supported master fields once and propagate them to instances while preserving per-instance overrides; detach a whole instance with undo. Top-level color/text-style tokens can be applied to fill/stroke/text color/typography, edited centrally, cleared or deleted while concrete values remain editable. Agents use canonical `component.create`, `component.instantiate`, `component.updateNode`, `component.detach`, `token.upsert`, `token.apply`, `token.clear` and `token.delete`. Nested component instances, positional master propagation and SVG metadata roundtrip are documented follow-ups.
- Image cropping through source-space crop fields (`cropX`, `cropY`, `cropWidth`, `cropHeight`), geometric rectangle/ellipse masks, frame-space pan (`panX`, `panY`), and brightness/contrast adjustments (`adjustments`), all editable by GUI and Agent API. Removing a mask or resetting adjustments preserves the saved crop and original image treatment. Shadow effects (`shadow.color`, `shadow.opacity`, `blur`, `offsetX`, `offsetY`) are also editable by GUI and Agent API.
- Semantic linear/radial shape fill gradients (and gradient line strokes) with 2–16 stops, stop opacity, angle-in-degrees direction, rotation-aware object paint, independent stroke width/opacity and element opacity. GUI controls and the same `element.create`/`element.update` payloads are available through SDK/CLI/MCP; solid `fill` remains the fallback when `gradient` is absent.
- Keyboard shortcuts: `V/T/R/O/L/P/F`, arrows to nudge, Shift+arrows for 10px, Ctrl+A, Ctrl+G, Ctrl+Shift+G, Escape, Ctrl+Z/Y, Ctrl+C/V/D, Ctrl+S, Delete.
- Semantic properties, edge alignment/distribution, copy/paste style, centering commands, border radius, stroke, opacity, validation and agent inspection output.
- Starter templates with variable substitution (`{{headline}}`, `{{cta}}`, etc.): blank canvas, promo poster, quote card, product showcase.
- Asset manager: imported image assets can be inspected in Document properties and inserted again into any active page without re-uploading.
- Bulk generation/data binding MVP: CSV or JSON rows bind into `{{field}}` tokens through `data.apply` and `bulk.generate`; active page acts as the template, each row becomes an editable page, the Bulk generation panel supports paste-and-generate, and CLI/MCP expose the same workflow.
- Editable generation MVP: prompt-to-document generation through `design.generate`, `wrivenStudio.generate()`, the Generate design panel, CLI `generate`, and MCP `generate_design`. Generation uses a core-compatible `DesignGenerationProvider` interface with default deterministic `offline-rules-v1`; every candidate is quality-evaluated for editability, bounds, text overflow, contrast and text overlap, repaired up to 3 rounds, and rejected atomically if it still fails. The CLI visual gate adds raster glyph overflow/overlap and uniform-backing contrast checks. Summaries expose provider, rounds, repair actions and attempt history. Generated objects are semantic text/shape layers humans can keep editing; real external model providers remain deferred until credentials/product decisions exist.
- Cloud storage MVP: email/password signup/login with scrypt password hashes and HttpOnly session cookies, per-user cloud document list/save/load/delete, manual cloud save by default, explicit opt-in Auto-sync after local autosave while signed in, local-first offline fallback.
- Collaboration foundation: owner-created viewer/editor share links, public shared-document loading by unguessable token, comments attached to the current page or selected element, resolve/reopen workflow, lightweight presence heartbeats, polling sync, server-revision conflict detection, explicit reload/overwrite recovery, and view-only client/server enforcement. This is not CRDT realtime co-editing yet.
- Finite object animation metadata and preview: fade, slide, zoom and spin presets with duration/delay/easing/loop, editable through GUI or `animation.set`/`animation.clear`; page playback and Chromium WebM export through MediaRecorder.
- Renderer performance hardening: selection changes use direct Fabric selection synchronization instead of a document rebuild, document sync reuses unchanged Fabric objects by semantic fingerprint + geometry check, and image-object construction caches decoded image elements per asset payload. `wrivenStudio.performance()` exposes sync timing/reuse counters.
- SVG import/export initial editable subset: `rect`, `circle`, `ellipse`, `line`, `path` M/L/C/Z vector cubics, single-style text, nested groups, solid colors, visibility, `translate`/`scale`/`rotate` transforms and basic viewBox aspect-ratio mapping. Exported Wriven SVG carries metadata so supported layers re-import as independently editable semantic elements; gradients/rich text/images/shadows/animation/flip and unsupported SVG elements/attributes are warned or skipped rather than silently upgraded. Import is atomic and rejects scripts, event handlers, `foreignObject`, doctype/entities, `javascript:` URLs and external href/paint/style references.
- Local autosave/open/save JSON and PNG/JPEG export at 1x, 2x, or 3x. Browser export supports active-page files and multi-page ZIP archives; CLI/MCP support `--page-id`/`pageId` headless rendering.

## CLI

```bash
npm run design -- create --width 1080 --height 1080 --name "Poster" --output poster.design.json
npm run design -- generate --prompt "Create a minimal product poster for Solar Lamp" --output generated.design.json
npm run design -- generate --visual --prompt "Create a minimal product poster for Solar Lamp" --output generated-visual.design.json
npm run design -- bulk generated.design.json rows.csv --output bulk.design.json
npm run design -- render bulk.design.json --all-pages --output-dir exports/pages
npm run design -- apply poster.design.json examples/commands/promo-banner.json --output poster.design.json
npm run design -- inspect poster.design.json
npm run design -- validate poster.design.json
npm run design -- critique poster.design.json --output repaired.design.json --preview-output critique-preview.png
npm run design -- commands
npm run design -- render poster.design.json --output poster.png
npm run design -- render poster.design.json --output page.png --page-id page_1
```

`commands` prints the canonical machine-readable command registry: descriptions, payload JSON schemas, examples, surface mappings and test evidence. `apply` supports batch transactions with rollback and one-step undo semantics in the core. `asset.import` accepts either `asset.dataUrl` or a local `asset.path` that the CLI embeds as a data URL.

## Cloud API

The integrated backend stores users, sessions and documents in `node:sqlite` under `~/.wriven-studio` by default (`WRIVEN_DATA_DIR` overrides it). Main routes:

- `POST /api/auth/signup`
- `POST /api/auth/login`
- `POST /api/auth/logout`
- `GET /api/auth/me`
- `GET /api/health`
- `GET /api/billing/status`
- `POST /api/billing/checkout`
- `POST /api/billing/portal`
- `POST /api/billing/webhook`
- `GET|POST /api/workspaces`
- `GET /api/workspaces/:id`
- `POST /api/workspaces/accept-invite`
- `POST /api/workspaces/:id/invites`
- `DELETE /api/workspaces/:id/members/:userId`
- `GET|POST /api/designs`
- `GET|DELETE /api/designs/:id`
- `GET|POST /api/designs/:id/shares`
- `DELETE /api/designs/:id/shares/:token`
- `GET /api/designs/:id/comments`
- `GET /api/shared/:token`
- `POST /api/shared/:token/document`
- `POST /api/shared/:token/comments`
- `POST /api/shared/:token/comments/:commentId/resolve`
- `POST /api/shared/:token/presence`

### Team workspaces

v1.0 phase 2 adds personal-by-default cloud scoping plus team workspaces. Workspace owners can create workspaces, invite members by email-generated invite links, and remove non-owner members. Invite links expire after 7 days, are single-use, and can only be accepted by a signed-in account whose email matches the invite; accepting a lower-role invite never downgrades an existing higher role.

Roles are enforced server-side for cloud designs: owners can manage/delete/share workspace documents, editors can load and save document content, and viewers can load but cannot save, delete, or manage share links. Existing personal cloud documents migrate with `workspace_id = NULL` and remain private to their owner. The Cloud panel includes workspace creation/selection, member roles, invite link creation/copying, automatic invite acceptance after signup/login, workspace badges in the cloud design list, and persisted workspace selection across reloads.

v1.0 phase 3 adds workspace commercial operations. Plan-based entitlements are Free = 1 owned workspace and 3 seats/workspace, Pro = 10 owned workspaces and 20 seats/workspace; seats count current members plus pending invites. Owners can rename workspaces and transfer ownership to an existing member; transfer is transactional, makes the target owner, and demotes the previous owner to editor. Owner-visible workspace audit activity records workspace create/rename/transfer, invite create/accept, member removal, workspace design create/update/delete, and share create/revoke, with a per-workspace 500-entry retention cap.

v1.0 phase 4 adds workspace lifecycle/data governance. Owners can change accepted members between editor and viewer, export an owner-only JSON backup, and delete a workspace only after typing its exact name. Backup exports include workspace metadata/usage, members, redacted invite metadata, workspace cloud documents, comments, redacted share metadata, and audit logs with share/invite token targets redacted; presence is ephemeral and intentionally omitted. Workspace deletion is transactional and removes workspace memberships/invites/audit rows plus workspace cloud designs and their shares/comments/presence, but never deletes user accounts.

v1.0 phase 5 adds workspace backup restore. A signed-in owner can import a `wriven-workspace-backup` version 1 JSON file as a new workspace owned by that user. Restore validates every document/comment before writing, remaps design/comment ids so a backup can be restored repeatedly, enforces workspace ownership and cloud-design entitlements, and writes the workspace/design/comment rows transactionally. For security, members, invites, share links and old audit history are not restored: the importer is the initial sole owner/member and must re-invite collaborators.

Additional workspace routes:

- `POST /api/workspaces/:id/rename`
- `POST /api/workspaces/:id/transfer`
- `POST /api/workspaces/:id/members/:userId/role`
- `POST /api/workspaces/:id/export`
- `POST /api/workspaces/:id/delete`
- `POST /api/workspaces/import`

Workspace limitations: no real email delivery, exact member/share/audit-history restoration, archive/undelete grace period, external/tamper-proof audit shipping, granular per-document roles beyond existing share links, or CRDT realtime collaboration. Anonymous share links keep their existing viewer/editor token semantics. Workspace delete is a destructive hard-delete after explicit exact-name confirmation.

### Billing plans

v1.0 phase 1 adds Free/Pro plan metadata, server-side cloud-design entitlements, and Stripe-ready checkout/portal/webhook endpoints. Current limits are Free = 3 cloud designs and Pro = 100 cloud designs; existing documents remain editable after downgrade, but new cloud creates are blocked when usage is at the plan limit.

Required production environment variables for real payments:

- `STRIPE_SECRET_KEY` — Stripe secret key for Checkout/Portal API calls.
- `STRIPE_PRICE_PRO` — recurring Stripe Price id for the Pro plan.
- `STRIPE_WEBHOOK_SECRET` — signing secret for the `/api/billing/webhook` endpoint.

Configure Stripe to send at least `checkout.session.completed`, `customer.subscription.updated`, and `customer.subscription.deleted`. `WRIVEN_BILLING_SANDBOX=true` enables `/api/billing/sandbox-plan` for local development/tests only; do not enable it in production. Stripe API calls use a 10 second timeout and webhook signatures are HMAC-verified with timestamp tolerance.

Cloud document `revision` values returned by the API are server-side sync revisions. Shared editor saves require the current `baseRevision`; owner cloud saves also send their known base revision. Stale writes return HTTP 409 instead of silently overwriting another collaborator.

v0.9 hardening adds restrictive static security headers/CSP, origin/fetch-site rejection for cross-site mutations, in-memory rate limits for authentication/cloud/share mutation endpoints, expired-session cleanup, `/api/health`, correct 400/413 request-body errors, transactional signup + design deletion cleanup, and generic 500 responses that do not leak internal exception details. Rate limiting is single-node/in-memory, not distributed. Inter is self-hosted through `@fontsource/inter` so the strict CSP does not need Google Fonts access.

Dependency-security note: Fabric remains on 6.x because the Fabric 7.4.0 migration regressed drag precision, inline text editing, and crop rendering in browser tests; migration is tracked in [designboard#2](https://github.com/and1truong/designboard/issues/2). The current app still does not use vulnerable Fabric SVG parsing/serialization surfaces (`toSVG`, `fromSVG`, `loadSVG`); C4 SVG import uses the separate pure `fast-xml-parser` boundary plus explicit script/external-reference rejection before semantic conversion. C2 does use canvas-only `fabric.Gradient` rendering, but gradient colors are constrained by the document schema to hex values and numeric opacity, so attacker-controlled SVG/color-stop injection strings cannot enter that path; the Fabric 7 migration should still re-check the advisory because `npm audit` cannot distinguish this reduced exposure. Optional Node-only `canvas`/`jsdom`/`tar` dependency exposure is not part of the browser runtime but remains visible to `npm audit` and should be revisited during the Fabric 7 migration.

v0.7 collaboration remains single-node and polling-based. Email verification, password reset, OAuth, CRDT/operation realtime co-editing, cursor sync, threaded replies, mentions and notifications are intentionally out of scope; workspace roles are now covered by the team workspace section above.

v0.8 animation is finite object playback metadata, not a full timeline editor. Advanced keyframe tracks, motion paths, animated SVG/public players and MP4/GIF muxing are out of scope; PNG/JPEG exports remain static frames. WebM export depends on browser MediaRecorder/canvas capture support.

## MCP server

Start the stdio MCP server:

```bash
npm run mcp
```

Example MCP client configuration:

```json
{
  "mcpServers": {
    "wriven-design": {
      "command": "npx",
      "args": ["tsx", "src/mcp/designServer.ts"],
      "cwd": "/path/to/wriven-studio"
    }
  }
}
```

Exposed tools:

- `list_commands`
- `create_document`
- `generate_design`
- `bulk_generate`
- `set_animation`
- `get_document`
- `find_elements`
- `apply_transaction`
- `inspect_document`
- `validate_design`
- `undo` / `redo`
- `render_preview`
- `export_png`
- `export_jpeg`

`list_commands` returns the same canonical registry as the browser SDK and CLI. `apply_transaction` is atomic: every command is validated, all mutations roll back on failure, successful batches create one undo step, and `dryRun` never writes to disk. Inspection and query commands are read-only and do not increment document revisions.

## Document principles

- serializable custom JSON schema, validated with Zod;
- semantic metadata (`name`, `role`, `description`, `tags`, `groupId`, `pageId`) for agent inspection;
- commands and transactions instead of renderer-specific mutations;
- renderer adapter separation: Fabric.js for interaction and one shared Fabric export pipeline through Chromium for browser/CLI/MCP raster rendering;
- deterministic inspection and validation loops for agent feedback.
