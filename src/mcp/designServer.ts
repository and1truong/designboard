import { stat, writeFile } from 'node:fs/promises';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { EditorCore, type EditorCommand } from '../editor/core/EditorCore';
import { commandRegistrySnapshot } from '../editor/core/commandRegistry';
import { createEmptyDocument, getPageFrame, type DesignAsset, type DesignDocument } from '../editor/models/document';
import {
  hydrateAssetPaths,
  loadDocument,
  renderDocumentFile,
  renderDocumentImage,
  saveDocument,
} from '../editor/services/HeadlessDesignService';
import { nodeVisualCritiqueEnvironment } from '../editor/services/NodeVisualCritiqueService';
import { repairDesignVisually, summarizeVisualCritiqueRepair } from '../editor/visualCritique';

const commandSchema = z.object({
  type: z.string().min(1).describe('Editor command type, for example element.create or transform.move'),
  payload: z.record(z.string(), z.unknown()).optional().describe('Command-specific payload'),
});

const checkSchema = z.enum([
  'out-of-bounds',
  'text-overflow',
  'missing-assets',
  'low-contrast',
  'overlapping-elements',
  'mixed-carousel-ratio',
  'safe-area',
]);

function jsonResult(value: unknown) {
  return {
    content: [{ type: 'text' as const, text: JSON.stringify(value, null, 2) }],
  };
}

type DocumentWithoutAssetPayloads = Omit<DesignDocument, 'assets'> & {
  assets: Array<Omit<DesignAsset, 'dataUrl'> & { byteLength: number }>;
};

function documentWithoutAssetPayloads(document: DesignDocument): DocumentWithoutAssetPayloads {
  return {
    ...document,
    assets: document.assets.map((asset) => {
      const { dataUrl, ...summary } = asset;
      return { ...summary, byteLength: dataUrl.length };
    }),
  };
}

export function createDesignMcpServer(): McpServer {
  const server = new McpServer({
    name: 'wriven-design',
    version: '1.0.0-alpha.37',
  });
  const cores = new Map<string, { core: EditorCore; mtimeMs: number }>();

  async function coreFor(documentPath: string): Promise<EditorCore> {
    const file = await stat(documentPath);
    const cached = cores.get(documentPath);
    if (cached && cached.mtimeMs === file.mtimeMs) return cached.core;
    const core = new EditorCore(await loadDocument(documentPath));
    cores.set(documentPath, { core, mtimeMs: file.mtimeMs });
    return core;
  }

  async function persistCore(documentPath: string, core: EditorCore): Promise<void> {
    await saveDocument(documentPath, core);
    const file = await stat(documentPath);
    cores.set(documentPath, { core, mtimeMs: file.mtimeMs });
  }

  server.registerTool(
    'list_commands',
    {
      title: 'List design commands',
      description: 'Return the canonical machine-readable command registry, payload JSON schemas, examples, surface mappings, and test evidence.',
      inputSchema: {},
    },
    async () => jsonResult(commandRegistrySnapshot()),
  );

  server.registerTool(
    'create_document',
    {
      title: 'Create design document',
      description: 'Create a semantic Wriven design JSON document on disk.',
      inputSchema: {
        outputPath: z.string().min(1).describe('Where to write the .design.json document'),
        width: z.number().positive().max(4096).default(1080),
        height: z.number().positive().max(4096).default(1080),
        name: z.string().default('Untitled Design'),
      },
    },
    async ({ outputPath, width, height, name }) => {
      const core = new EditorCore(createEmptyDocument(width, height, name));
      await persistCore(outputPath, core);
      return jsonResult({ ok: true, outputPath, width, height, name });
    },
  );

  server.registerTool(
    'generate_design',
    {
      title: 'Generate editable design',
      description: 'Generate an editable semantic design document from a text prompt using Wriven editable generation.',
      inputSchema: {
        outputPath: z.string().min(1).describe('Where to write the generated .design.json document'),
        prompt: z.string().min(1).describe('Design prompt, for example a poster/product/event/quote brief'),
        width: z.number().positive().max(4096).default(1080),
        height: z.number().positive().max(4096).default(1080),
        name: z.string().optional(),
      },
    },
    async ({ outputPath, prompt, width, height, name }) => {
      const core = new EditorCore(createEmptyDocument(width, height, name ?? 'Generated Design'));
      const result = core.execute({ type: 'design.generate', payload: { prompt, width, height, name } });
      if (!result.ok) return jsonResult(result);
      await persistCore(outputPath, core);
      return jsonResult({ ...result, outputPath });
    },
  );

  server.registerTool(
    'critique_design',
    {
      title: 'Critique and repair design visually',
      description: 'Render a preview, run offline raster/structural visual critique, apply safe repair commands in at most three rounds, and leave the document untouched if repair does not converge.',
      inputSchema: {
        documentPath: z.string().min(1),
        maxRounds: z.number().int().min(1).max(3).default(3),
        apply: z.boolean().default(true),
        outputPath: z.string().optional().describe('Defaults to overwriting documentPath when apply is true'),
        previewPath: z.string().optional().describe('Optional PNG path for the final analyzed preview'),
      },
    },
    async ({ documentPath, maxRounds, apply, outputPath, previewPath }) => {
      const document = await loadDocument(documentPath);
      const result = await repairDesignVisually(document, nodeVisualCritiqueEnvironment, { maxRounds });
      if (previewPath && result.finalAnalysis?.previewDataUrl) {
        await writeFile(previewPath, Buffer.from(result.finalAnalysis.previewDataUrl.split(',')[1], 'base64'));
      }
      const writtenPath = apply && result.ok ? outputPath ?? documentPath : undefined;
      if (writtenPath) await persistCore(writtenPath, new EditorCore(result.document));
      return jsonResult({ ...summarizeVisualCritiqueRepair(result), outputPath: writtenPath, previewPath });
    },
  );

  server.registerTool(
    'bulk_generate',
    {
      title: 'Bulk generate data-bound pages',
      description: 'Use the active page of an existing document as a token template and generate one page per CSV/JSON data row.',
      inputSchema: {
        documentPath: z.string().min(1),
        rows: z.string().min(1).describe('CSV with header row or JSON array of row objects'),
        outputPath: z.string().optional().describe('Defaults to overwriting documentPath'),
      },
    },
    async ({ documentPath, rows, outputPath }) => {
      const core = await coreFor(documentPath);
      const result = core.execute({ type: 'bulk.generate', payload: { rows } });
      if (result.ok) await persistCore(outputPath ?? documentPath, core);
      return jsonResult({ ...result, outputPath: result.ok ? outputPath ?? documentPath : undefined });
    },
  );

  server.registerTool(
    'set_animation',
    {
      title: 'Set element animation',
      description: 'Set or clear finite playback animation metadata on a design element. Animation remains semantic JSON and fully editable.',
      inputSchema: {
        documentPath: z.string().min(1),
        elementId: z.string().min(1),
        enabled: z.boolean().default(true),
        preset: z.enum(['fade', 'slide-up', 'slide-down', 'slide-left', 'slide-right', 'zoom', 'spin']).default('fade'),
        durationMs: z.number().min(100).max(10000).default(700),
        delayMs: z.number().min(0).max(10000).default(0),
        easing: z.enum(['linear', 'ease-in', 'ease-out', 'ease-in-out']).default('ease-out'),
        loop: z.boolean().default(false),
        outputPath: z.string().optional().describe('Defaults to overwriting documentPath'),
      },
    },
    async ({ documentPath, elementId, enabled, outputPath, ...animation }) => {
      const core = await coreFor(documentPath);
      const result = core.execute({
        type: enabled ? 'animation.set' : 'animation.clear',
        payload: enabled ? { id: elementId, ...animation } : { id: elementId },
      });
      if (result.ok) await persistCore(outputPath ?? documentPath, core);
      return jsonResult({ ...result, outputPath: result.ok ? outputPath ?? documentPath : undefined });
    },
  );

  server.registerTool(
    'get_document',
    {
      title: 'Get design document',
      description: 'Read the full semantic document. Asset data URLs are omitted unless includeAssets is true.',
      inputSchema: {
        documentPath: z.string().min(1),
        includeAssets: z.boolean().default(false),
      },
    },
    async ({ documentPath, includeAssets }) => {
      const document = (await coreFor(documentPath)).getDocument();
      return jsonResult(includeAssets ? document : documentWithoutAssetPayloads(document));
    },
  );

  server.registerTool(
    'apply_transaction',
    {
      title: 'Apply atomic design transaction',
      description: 'Validate and apply editor commands as one atomic transaction with rollback and one undo step.',
      inputSchema: {
        documentPath: z.string().min(1),
        commands: z.array(commandSchema).min(1),
        name: z.string().default('MCP design transaction'),
        dryRun: z.boolean().default(false),
        outputPath: z.string().optional().describe('Defaults to overwriting documentPath when dryRun is false'),
      },
    },
    async ({ documentPath, commands, name, dryRun, outputPath }) => {
      const core = await coreFor(documentPath);
      const hydrated = await hydrateAssetPaths(commands as EditorCommand[]);
      const result = core.transaction(name, hydrated, dryRun);
      if (!dryRun && result.ok) await persistCore(outputPath ?? documentPath, core);
      return jsonResult({ ...result, outputPath: !dryRun && result.ok ? outputPath ?? documentPath : undefined });
    },
  );

  server.registerTool(
    'find_elements',
    {
      title: 'Find elements',
      description: 'Find design elements by id, type, semantic role, tag, or text content.',
      inputSchema: {
        documentPath: z.string().min(1),
        id: z.string().optional(),
        type: z.enum(['text', 'image', 'rectangle', 'ellipse', 'line']).optional(),
        role: z.string().optional(),
        groupId: z.string().optional(),
        pageId: z.string().optional(),
        tag: z.string().optional(),
        text: z.string().optional(),
      },
    },
    async ({ documentPath, ...query }) => jsonResult((await coreFor(documentPath)).find(query)),
  );

  server.registerTool(
    'inspect_document',
    {
      title: 'Inspect design structure',
      description: 'Return a compact semantic map of document bounds, roles, names, tags, visibility, and layer order.',
      inputSchema: { documentPath: z.string().min(1) },
    },
    async ({ documentPath }) => jsonResult((await coreFor(documentPath)).inspect()),
  );

  server.registerTool(
    'validate_design',
    {
      title: 'Validate design',
      description: 'Run deterministic design checks: bounds, text overflow, missing assets, contrast, overlaps, carousel ratio, and safe-area placement.',
      inputSchema: {
        documentPath: z.string().min(1),
        checks: z.array(checkSchema).optional(),
      },
    },
    async ({ documentPath, checks }) => jsonResult((await coreFor(documentPath)).validate(checks)),
  );

  server.registerTool(
    'undo',
    {
      title: 'Undo design change',
      description: 'Undo the latest mutation in the server-side editing session for a document and save the result.',
      inputSchema: { documentPath: z.string().min(1) },
    },
    async ({ documentPath }) => {
      const core = await coreFor(documentPath);
      const changed = core.undo();
      if (changed) await persistCore(documentPath, core);
      return jsonResult({ ok: true, changed, revision: core.revision });
    },
  );

  server.registerTool(
    'redo',
    {
      title: 'Redo design change',
      description: 'Redo the latest undone mutation in the server-side editing session for a document and save the result.',
      inputSchema: { documentPath: z.string().min(1) },
    },
    async ({ documentPath }) => {
      const core = await coreFor(documentPath);
      const changed = core.redo();
      if (changed) await persistCore(documentPath, core);
      return jsonResult({ ok: true, changed, revision: core.revision });
    },
  );

  server.registerTool(
    'render_preview',
    {
      title: 'Render visual preview',
      description: 'Render the design headlessly and return a PNG data URL for visual inspection by an agent.',
      inputSchema: {
        documentPath: z.string().min(1),
        width: z.number().positive().max(1024).default(512),
        pageId: z.string().optional(),
      },
    },
    async ({ documentPath, width, pageId }) => {
      const document = await loadDocument(documentPath);
      const frame = getPageFrame(document, pageId);
      const scale = width / frame.width;
      const png = await renderDocumentImage(document, 'png', scale, undefined, pageId);
      return jsonResult({
        width,
        height: Math.round(frame.height * scale),
        dataUrl: `data:image/png;base64,${png.toString('base64')}`,
      });
    },
  );

  server.registerTool(
    'export_png',
    {
      title: 'Export PNG',
      description: 'Render the design headlessly and write a PNG file at the requested scale.',
      inputSchema: {
        documentPath: z.string().min(1),
        outputPath: z.string().min(1),
        scale: z.number().positive().max(4).default(1),
        pageId: z.string().optional(),
      },
    },
    async ({ documentPath, outputPath, scale, pageId }) => {
      await renderDocumentFile(documentPath, outputPath, 'png', scale, pageId);
      return jsonResult({ ok: true, outputPath, format: 'png', scale, pageId });
    },
  );

  server.registerTool(
    'export_jpeg',
    {
      title: 'Export JPEG',
      description: 'Render the design headlessly and write a JPEG file at the requested scale.',
      inputSchema: {
        documentPath: z.string().min(1),
        outputPath: z.string().min(1),
        scale: z.number().positive().max(4).default(1),
        pageId: z.string().optional(),
      },
    },
    async ({ documentPath, outputPath, scale, pageId }) => {
      await renderDocumentFile(documentPath, outputPath, 'jpeg', scale, pageId);
      return jsonResult({ ok: true, outputPath, format: 'jpeg', scale, pageId });
    },
  );

  return server;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const server = createDesignMcpServer();
  await server.connect(new StdioServerTransport());
}
