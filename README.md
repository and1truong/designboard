# Wriven Studio

Agent-native, browser-based 2D design editor v0.1.

The product is built around a shared editor engine for two clients:

- humans, through the React + Canvas GUI;
- agents and automation, through structured commands, the browser SDK, and the CLI.

## Stack

- Vite + React + TypeScript
- Fabric.js Canvas renderer
- Pure TypeScript editor core with a custom JSON document schema
- Zustand UI state
- IndexedDB local-first persistence through Dexie
- Playwright-powered headless rendering for the CLI

## Run the editor

```bash
npm install
npm run dev
```

Build production assets:

```bash
npm run build
npm run preview
```

Run tests and lint:

```bash
npm test
npm run lint
```

## Browser Agent API

The editor installs `window.wrivenStudio` in the browser console:

```js
wrivenStudio.inspect()
wrivenStudio.find({ role: 'headline' })
wrivenStudio.execute({
  type: 'element.update',
  payload: { id: 'headline', content: 'Giảm giá 70%' },
})
wrivenStudio.transaction('Create banner', commands, true) // dry run
wrivenStudio.validate()
await wrivenStudio.preview(768)
await wrivenStudio.exportPng(2)
```

Every GUI mutation goes through the same command-oriented document model, so agent-created documents remain editable by humans.

## CLI

```bash
npm run design -- create --width 1080 --height 1080 --name "Poster" --output poster.design.json
npm run design -- apply poster.design.json examples/commands/promo-banner.json --output poster.design.json
npm run design -- inspect poster.design.json
npm run design -- validate poster.design.json
npm run design -- render poster.design.json --output poster.png
```

`apply` supports batch transactions with rollback and one-step undo semantics in the core. `asset.import` accepts either `asset.dataUrl` or a local `asset.path` that the CLI embeds as a data URL.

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

- `create_document`
- `get_document`
- `apply_transaction`
- `inspect_document`
- `validate_design`
- `render_preview`
- `export_png`
- `export_jpeg`

`apply_transaction` is atomic: every command is validated, all mutations roll back on failure, successful batches create one undo step, and `dryRun` never writes to disk. Inspection and query commands are read-only and do not increment document revisions.

## Document principles

- serializable custom JSON schema, validated with Zod;
- semantic metadata (`name`, `role`, `description`, `tags`) for agent inspection;
- commands and transactions instead of renderer-specific mutations;
- renderer adapter separation: Fabric.js for interaction, SVG/HTML through Chromium for headless rendering;
- deterministic inspection and validation loops for agent feedback.
