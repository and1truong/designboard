import { z } from 'zod';
import { assetSchema, designDocumentSchema, layoutChildSchema, shadowSchema } from '../models/document';
import { shapeGradientSchema } from '../models/paint';
import { imageAdjustmentsSchema, imageMaskSchema } from '../models/imageEdit';
import { richTextStyleSchema } from '../models/textStyles';
import { vectorPointSchema } from '../models/vector';

const id = z.string().min(1);
const optionalId = id.optional();
const numberValue = z.number();
const stringValue = z.string();
const booleanValue = z.boolean();
const unknownValue = z.unknown();
const stringArray = z.array(z.string());
const ids = z.array(id).min(1);
const patch = z.record(z.string(), z.unknown());

const layoutPaddingInputSchema = z.union([
  z.number().min(0).max(500),
  z.looseObject({
    top: z.number().min(0).max(500).optional(),
    right: z.number().min(0).max(500).optional(),
    bottom: z.number().min(0).max(500).optional(),
    left: z.number().min(0).max(500).optional(),
  }),
]);
const layoutChildInputSchema = z.union([
  id,
  z.looseObject({
    id,
    mainAxis: z.enum(['fixed', 'fill']).optional(),
    crossAxis: z.enum(['start', 'center', 'end', 'stretch']).optional(),
  }),
]);
const layoutConfigFields = {
  direction: z.enum(['horizontal', 'vertical']).optional(),
  padding: layoutPaddingInputSchema.optional(),
  gap: z.number().min(0).max(500).optional(),
  justify: z.enum(['start', 'center', 'end', 'space-between']).optional(),
  align: z.enum(['start', 'center', 'end', 'stretch']).optional(),
};
const layoutChildMutationFields = {
  childId: optionalId,
  elementId: optionalId,
  mainAxis: z.enum(['fixed', 'fill']).optional(),
  crossAxis: z.enum(['start', 'center', 'end', 'stretch']).optional(),
};

const textStyleTokenValueInputSchema = z.looseObject({
  fontFamily: stringValue.optional(),
  fontSize: z.number().positive().optional(),
  fontWeight: numberValue.optional(),
  color: stringValue.optional(),
  lineHeight: z.number().positive().optional(),
  fontStyle: z.enum(['normal', 'italic']).optional(),
  underline: booleanValue.optional(),
  letterSpacing: z.number().min(-20).max(100).optional(),
});
const tokenTargetSchema = z.enum(['fill', 'stroke', 'color', 'textStyle']);
const componentNodePatchSchema = z.record(z.string(), z.unknown());


const emptyPayload = z.looseObject({});
const idPayload = z.looseObject({ id });
const optionalIdPayload = z.looseObject({ id: optionalId });
const elementPatchPayload = z.looseObject({
  id,
  x: numberValue.optional(),
  y: numberValue.optional(),
  width: numberValue.optional(),
  height: numberValue.optional(),
  rotation: numberValue.optional(),
  opacity: numberValue.optional(),
  visible: booleanValue.optional(),
  locked: booleanValue.optional(),
  fill: stringValue.optional(),
  gradient: shapeGradientSchema.optional(),
  stroke: stringValue.optional(),
  strokeWidth: numberValue.optional(),
  strokeOpacity: numberValue.optional(),
  radius: numberValue.optional(),
  panX: numberValue.optional(),
  panY: numberValue.optional(),
  mask: imageMaskSchema.optional(),
  adjustments: imageAdjustmentsSchema.optional(),
  direction: z.enum(['horizontal', 'vertical']).optional(),
  padding: layoutPaddingInputSchema.optional(),
  gap: z.number().min(0).max(500).optional(),
  justify: z.enum(['start', 'center', 'end', 'space-between']).optional(),
  align: z.enum(['start', 'center', 'end', 'stretch']).optional(),
  children: z.array(layoutChildSchema).max(200).optional(),
  fillOpacity: z.number().min(0).max(1).optional(),
  shadow: shadowSchema.optional(),
});
const transformMovePayload = z.union([
  z.looseObject({ id, x: numberValue }),
  z.looseObject({ id, y: numberValue }),
]);
const transformResizePayload = z.union([
  z.looseObject({ id, width: numberValue }),
  z.looseObject({ id, height: numberValue }),
]);
const transformRotatePayload = z.looseObject({ id, rotation: numberValue });
const alignEdgeValue = z.enum(['left', 'right', 'centerX', 'horizontal', 'top', 'bottom', 'centerY', 'vertical']);

const queryPayload = z.looseObject({
  id: optionalId,
  type: z.enum(['text', 'image', 'rectangle', 'ellipse', 'line', 'vector', 'layout']).optional(),
  role: stringValue.optional(),
  groupId: stringValue.optional(),
  pageId: stringValue.optional(),
  tag: stringValue.optional(),
  text: stringValue.optional(),
});
const validationPayload = z.looseObject({ checks: stringArray.optional() });
const templateIdSchema = z.enum(['blank', 'promo', 'quote', 'product']);
const formatTargetFields = {
  presetId: id.optional(),
  width: z.number().positive().max(4096).optional(),
  height: z.number().positive().max(4096).optional(),
  template: templateIdSchema.optional(),
  variables: z.record(z.string(), z.unknown()).optional(),
  name: stringValue.optional(),
  background: stringValue.optional(),
};
function requireFormatTarget(value: { presetId?: string; width?: number; height?: number }, ctx: z.RefinementCtx): void {
  if (value.presetId) return;
  if (typeof value.width === 'number' && typeof value.height === 'number') return;
  ctx.addIssue({ code: 'custom', message: 'Provide presetId or both custom width and height' });
}
const presetMutationPayload = z.looseObject(formatTargetFields).superRefine(requireFormatTarget);
const presetPageMutationPayload = z.looseObject({ ...formatTargetFields, id: optionalId }).superRefine(requireFormatTarget);
const presetDuplicateMutationPayload = z.looseObject({ ...formatTargetFields, id: optionalId, newId: optionalId }).superRefine(requireFormatTarget);
const vectorNodeIndex = z.number().int().min(0).max(199);
const vectorNodeMutationPayload = z.looseObject({ id, index: vectorNodeIndex });
const vectorHandleSideSchema = z.union([z.looseObject({ x: z.number().min(-2).max(2).optional(), y: z.number().min(-2).max(2).optional() }), z.null()]);
export type GuiSupport = 'direct' | 'composition' | 'agent-facing' | 'adapter';
export type SurfaceSupport = 'generic' | 'convenience' | 'direct';

export interface SurfaceMapping {
  support: SurfaceSupport | GuiSupport;
  evidence: string;
  evidencePattern?: string;
  notes?: string;
}

export interface CommandDefinition {
  type: string;
  description: string;
  mutating: boolean;
  payloadSchema: z.ZodTypeAny;
  payloadJsonSchema: Record<string, unknown>;
  examplePayload?: Record<string, unknown>;
  testEvidence: string[];
  surfaces: {
    gui: SurfaceMapping;
    sdk: SurfaceMapping;
    cli: SurfaceMapping;
    mcp: SurfaceMapping;
  };
}

function guiMapping(support: GuiSupport, evidence: string, notes?: string, evidencePattern?: string): SurfaceMapping {
  return { support, evidence, ...(evidencePattern ? { evidencePattern } : {}), ...(notes ? { notes } : {}) };
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function defaultSurfaces(gui: SurfaceMapping, notes?: string): CommandDefinition['surfaces'] {
  return {
    gui,
    sdk: { support: 'generic', evidence: 'src/editor/sdk.ts', evidencePattern: 'execute:\\s*\\(command\\)', notes: 'window.wrivenStudio.execute/transaction pass core commands through' },
    cli: { support: 'generic', evidence: 'src/cli/design.ts', evidencePattern: "command === 'apply'", notes: 'design apply accepts arbitrary core command JSON' },
    mcp: { support: 'generic', evidence: 'src/mcp/designServer.ts', evidencePattern: 'apply_transaction', notes: 'apply_transaction accepts arbitrary core command JSON', ...(notes ? { notes } : {}) },
  };
}

function defineCommand(input: {
  type: string;
  description: string;
  mutating?: boolean;
  payloadSchema?: z.ZodTypeAny;
  examplePayload?: Record<string, unknown>;
  testEvidence?: string[];
  gui?: SurfaceMapping;
}): CommandDefinition {
  const payloadSchema = input.payloadSchema ?? emptyPayload;
  return {
    type: input.type,
    description: input.description,
    mutating: input.mutating ?? true,
    payloadSchema,
    payloadJsonSchema: z.toJSONSchema(payloadSchema, { io: 'input' }) as Record<string, unknown>,
    ...(input.examplePayload ? { examplePayload: input.examplePayload } : {}),
    testEvidence: input.testEvidence ?? ['tests/unit/commandCoverage.test.ts'],
    surfaces: defaultSurfaces((() => {
      const gui = input.gui ?? guiMapping('agent-facing', 'src/editor/core/EditorCore.ts', 'Agent/read-model operation without a direct user editing gesture');
      return !gui.evidencePattern ? { ...gui, evidencePattern: escapeRegExp(input.type) } : gui;
    })()),
  };
}

const directGui = (evidence: string, notes?: string, evidencePattern?: string) => guiMapping('direct', evidence, notes, evidencePattern);
const compositionGui = (notes: string, evidencePattern?: string) => guiMapping('composition', 'src/components/PropertiesPanel.tsx', notes, evidencePattern);
const agentFacing = (notes: string, evidencePattern?: string) => guiMapping('agent-facing', 'src/editor/core/EditorCore.ts', notes, evidencePattern);

export const COMMAND_REGISTRY: readonly CommandDefinition[] = [
  defineCommand({
    type: 'data.apply', description: 'Apply one CSV/JSON-like data row to token fields in the current document.',
    payloadSchema: z.looseObject({ row: unknownValue.optional(), values: unknownValue.optional(), rows: unknownValue.optional(), data: unknownValue.optional(), pageId: stringValue.optional() }),
    examplePayload: { row: { headline: 'Tết Sale 50%' } }, gui: directGui('src/components/PropertiesPanel.tsx'),
  }),
  defineCommand({
    type: 'bulk.generate', description: 'Generate one page per data row using the active page as a token template.',
    payloadSchema: z.looseObject({ rows: unknownValue.optional(), data: unknownValue.optional(), csv: unknownValue.optional() }),
    examplePayload: { rows: 'headline\nOne\nTwo' }, gui: directGui('src/components/PropertiesPanel.tsx'),
  }),
  defineCommand({
    type: 'design.generate', description: 'Generate a provider-backed editable design from a prompt, quality-check/repair it offline, and replace the document atomically.',
    payloadSchema: z.looseObject({ prompt: stringValue.optional(), width: numberValue.optional(), height: numberValue.optional(), name: stringValue.optional() }),
    examplePayload: { prompt: 'Coffee launch poster', width: 1080, height: 1080 }, gui: directGui('src/components/PropertiesPanel.tsx', undefined, 'generateDesign\\('),
  }),
  defineCommand({
    type: 'design.critique', description: 'Critique the current design structurally, return element-linked findings and canonical repair command suggestions without mutating the document.', mutating: false,
    payloadSchema: z.looseObject({ checks: z.array(stringValue).max(20).optional() }),
    examplePayload: {}, gui: directGui('src/components/PropertiesPanel.tsx', 'AI critique button executes this canonical read-only command and displays element-linked findings', 'critiqueDesign'),
  }),
  defineCommand({
    type: 'preset.list', description: 'List stable social format presets, versions, dimensions, aspect ratios, safe areas and source metadata.', mutating: false,
    payloadSchema: emptyPayload,
    examplePayload: {}, gui: directGui('src/components/FormatPresetDialog.tsx', 'Format picker displays the canonical preset catalog returned by this command', 'preset.list'),
  }),
  defineCommand({
    type: 'preset.createDocument', description: 'Create a new document from a stable format preset and an optional editable layout template.',
    payloadSchema: presetMutationPayload,
    examplePayload: { presetId: 'instagram-square', template: 'promo', variables: { headline: 'Tết Sale' } }, gui: directGui('src/components/TopBar.tsx', 'New document format picker executes this canonical command', 'preset.createDocument'),
  }),
  defineCommand({
    type: 'preset.addPage', description: 'Add a page using a stable format preset and optionally populate it with an editable layout template.',
    payloadSchema: presetPageMutationPayload,
    examplePayload: { presetId: 'instagram-portrait', template: 'quote' }, gui: directGui('src/components/PageStrip.tsx', 'Create page format picker executes this canonical command', 'preset.addPage'),
  }),
  defineCommand({
    type: 'preset.duplicatePage', description: 'Duplicate a page into another format preset, remapping IDs and uniformly scaling/centering editable content.',
    payloadSchema: presetDuplicateMutationPayload,
    examplePayload: { presetId: 'x-post', id: 'page_1' }, gui: directGui('src/components/Viewport.tsx', 'Duplicate to format picker executes this canonical command', 'preset.duplicatePage'),
  }),
  defineCommand({
    type: 'preset.createVariants', description: 'Create multiple independent format variants from one source page in a single undoable mutation, preserving editable layers and image aspect ratio.',
    payloadSchema: z.looseObject({ id: optionalId, sourceId: optionalId, presetIds: z.array(id).min(1) }),
    examplePayload: { id: 'page_1', presetIds: ['x-post', 'facebook-cover'] }, gui: directGui('src/components/CreateVariantsDialog.tsx', 'Batch variants dialog executes this canonical command once for all selected presets', 'preset.createVariants'),
  }),
  defineCommand({
    type: 'template.apply', description: 'Replace the document with a built-in template rendered with variable values.',
    payloadSchema: z.looseObject({ template: templateIdSchema.optional(), width: numberValue.optional(), height: numberValue.optional(), variables: z.record(z.string(), z.unknown()).optional() }),
    examplePayload: { template: 'promo', variables: { headline: 'New collection' } }, gui: directGui('src/stores/editorStore.ts'),
  }),
  defineCommand({
    type: 'document.create', description: 'Create a new empty document with the requested size and name.',
    payloadSchema: z.looseObject({ width: numberValue.optional(), height: numberValue.optional(), name: stringValue.optional() }),
    examplePayload: { width: 1080, height: 1080, name: 'Untitled Design' }, gui: directGui('src/stores/editorStore.ts'),
  }),
  defineCommand({
    type: 'document.open', description: 'Replace the editing session with a validated semantic design document.',
    payloadSchema: z.looseObject({ document: designDocumentSchema }), examplePayload: { document: { id: 'doc', version: 1, revision: 0, name: 'Opened', width: 1080, height: 1080, background: '#FFFFFF', pages: [{ id: 'page_1', name: 'Page 1' }], activePageId: 'page_1', assets: [], elements: [], createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' } }, gui: directGui('src/components/TopBar.tsx', undefined, 'openDocumentJson'),
  }),
  defineCommand({
    type: 'document.save', description: 'Serialize and return the current semantic document; persistence belongs to adapters.', mutating: false,
    gui: guiMapping('adapter', 'src/editor/services/StorageService.ts', 'GUI persistence uses autosave/cloud/file adapters; this core command is a read/serialize operation', 'save\\(document'), testEvidence: ['tests/unit/commandCoverage.test.ts', 'tests/e2e/editor.e2e.test.ts'],
  }),
  defineCommand({
    type: 'svg.export', description: 'Export the active or requested page as SVG using the published editable subset and report unsupported semantics as warnings.', mutating: false,
    payloadSchema: z.looseObject({ pageId: stringValue.optional() }),
    examplePayload: {},
    gui: directGui('src/stores/editorStore.ts', 'TopBar SVG export downloads the active page through the canonical command', 'exportSvg'),
    testEvidence: ['tests/unit/svgDocument.test.ts', 'tests/unit/commandCoverage.test.ts'],
  }),
  defineCommand({
    type: 'svg.import', description: 'Securely import supported SVG layers as editable semantic elements on the active or requested page.',
    payloadSchema: z.looseObject({ svg: stringValue, pageId: stringValue.optional(), x: numberValue.optional(), y: numberValue.optional(), scale: z.number().positive().optional() }),
    examplePayload: { svg: '<svg xmlns="http://www.w3.org/2000/svg"><rect x="10" y="10" width="100" height="60" fill="#6366F1"/></svg>' },
    gui: directGui('src/stores/editorStore.ts', 'Sidebar SVG import reads a .svg file and inserts editable layers through the canonical command', 'importSvg'),
    testEvidence: ['tests/unit/svgDocument.test.ts', 'tests/unit/commandCoverage.test.ts'],
  }),
  defineCommand({
    type: 'document.rename', description: 'Rename the current design document.',
    payloadSchema: z.looseObject({ name: stringValue.optional() }), examplePayload: { name: 'Tết poster' }, gui: directGui('src/components/TopBar.tsx'),
  }),
  defineCommand({
    type: 'document.resize', description: 'Resize the design canvas.',
    payloadSchema: z.looseObject({ width: numberValue, height: numberValue }), examplePayload: { width: 1080, height: 1080 }, gui: directGui('src/components/PropertiesPanel.tsx'),
  }),
  defineCommand({
    type: 'document.background', description: 'Set the canvas background color.',
    payloadSchema: z.looseObject({ color: stringValue }), examplePayload: { color: '#FFFFFF' }, gui: directGui('src/components/PropertiesPanel.tsx'),
  }),
  defineCommand({
    type: 'page.add', description: 'Add a page and select it, optionally overriding size/background.',
    payloadSchema: z.looseObject({ id: optionalId, name: stringValue.optional(), width: z.number().positive().max(4096).optional(), height: z.number().positive().max(4096).optional(), background: stringValue.optional() }), examplePayload: { name: 'Page 2' }, gui: directGui('src/components/Viewport.tsx'),
  }),
  defineCommand({
    type: 'page.select', description: 'Select the active page.',
    payloadSchema: z.looseObject({ id }), examplePayload: { id: 'page_1' }, gui: directGui('src/components/Viewport.tsx'),
  }),
  defineCommand({
    type: 'page.rename', description: 'Rename a page, defaulting to the active page.',
    payloadSchema: optionalIdPayload.extend({ name: stringValue.optional() }), examplePayload: { id: 'page_1', name: 'Cover' }, gui: directGui('src/components/Viewport.tsx'),
  }),
  defineCommand({
    type: 'page.update', description: 'Update page metadata and per-page width/height/background overrides; null restores document inheritance.',
    payloadSchema: optionalIdPayload.extend({
      name: stringValue.optional(),
      width: z.union([z.number().positive().max(4096), z.null()]).optional(),
      height: z.union([z.number().positive().max(4096), z.null()]).optional(),
      background: z.union([stringValue, z.null()]).optional(),
    }), examplePayload: { id: 'page_1', width: 1080, height: 1350, background: '#111827' }, gui: directGui('src/components/PropertiesPanel.tsx', undefined, 'Active page'),
  }),
  defineCommand({
    type: 'page.reorder', description: 'Move a page to an arbitrary index using its stable page ID.',
    payloadSchema: z.looseObject({ id, index: z.number().int().min(0) }), examplePayload: { id: 'page_1', index: 1 }, gui: directGui('src/components/PageStrip.tsx', 'Page thumbnail cards are drag-reordered into this canonical command', 'page.reorder'),

  }),
  defineCommand({
    type: 'page.duplicate', description: 'Duplicate a page and its elements with remapped ids.',
    payloadSchema: z.looseObject({ id: optionalId, newId: optionalId, name: stringValue.optional() }), examplePayload: { id: 'page_1' }, gui: directGui('src/components/Viewport.tsx'),
  }),
  defineCommand({
    type: 'page.delete', description: 'Delete a page and its elements, except the last remaining page.',
    payloadSchema: optionalIdPayload, examplePayload: { id: 'page_2' }, gui: directGui('src/components/Viewport.tsx'),
  }),
  defineCommand({
    type: 'element.create', description: 'Create a text, image, rectangle, ellipse, or line element.',
    payloadSchema: z.looseObject({
      id: optionalId,
      type: z.enum(['text', 'image', 'rectangle', 'ellipse', 'line', 'vector', 'layout']).optional(),
      x: numberValue.optional(), y: numberValue.optional(), width: numberValue.optional(), height: numberValue.optional(),
      pageId: stringValue.optional(), assetId: stringValue.optional(), content: stringValue.optional(),
      fill: stringValue.optional(), gradient: shapeGradientSchema.optional(), stroke: stringValue.optional(), strokeWidth: numberValue.optional(), strokeOpacity: numberValue.optional(), radius: numberValue.optional(), shadow: shadowSchema.optional(),
      points: z.array(vectorPointSchema).min(2).max(200).optional(), closed: booleanValue.optional(),
      direction: z.enum(['horizontal', 'vertical']).optional(), padding: layoutPaddingInputSchema.optional(), gap: z.number().min(0).max(500).optional(), justify: z.enum(['start', 'center', 'end', 'space-between']).optional(), align: z.enum(['start', 'center', 'end', 'stretch']).optional(), children: z.array(layoutChildSchema).max(200).optional(), fillOpacity: z.number().min(0).max(1).optional(),
      cropX: numberValue.optional(), cropY: numberValue.optional(), cropWidth: numberValue.optional(), cropHeight: numberValue.optional(), panX: numberValue.optional(), panY: numberValue.optional(), mask: imageMaskSchema.optional(), adjustments: imageAdjustmentsSchema.optional(),
    }),
    examplePayload: { type: 'rectangle', x: 100, y: 100, width: 240, height: 120, gradient: { type: 'linear', angle: 25, stops: [{ offset: 0, color: '#6366F1' }, { offset: 1, color: '#EC4899' }] } }, gui: directGui('src/stores/editorStore.ts'),
    testEvidence: ['tests/unit/commandCoverage.test.ts', 'tests/e2e/editor.e2e.test.ts'],
  }),
  defineCommand({
    type: 'element.update', description: 'Patch arbitrary semantic fields on one element.',
    payloadSchema: elementPatchPayload, examplePayload: { id: 'headline', x: 120 }, gui: directGui('src/stores/editorStore.ts'),
    testEvidence: ['tests/unit/commandCoverage.test.ts', 'tests/e2e/editor.e2e.test.ts'],
  }),
  defineCommand({
    type: 'text.format', description: 'Apply or remove rich-text style attributes for a character range inside one text element.',
    payloadSchema: z.looseObject({
      id,
      start: numberValue,
      end: numberValue,
      style: richTextStyleSchema.optional(),
      remove: z.array(z.enum(['fontFamily', 'fontSize', 'fontWeight', 'color', 'fontStyle', 'underline'])).optional(),
    }),
    examplePayload: { id: 'headline', start: 0, end: 8, style: { fontWeight: 700, color: '#4F46E5' } },
    gui: directGui('src/components/PropertiesPanel.tsx', 'Selected rich text controls format family, size and color for the current or last canvas text selection; keyboard Ctrl/Cmd+B/I/U remains supported inline', 'formatActiveTextSelection'),
    testEvidence: ['tests/unit/typography.test.ts', 'tests/e2e/editor.e2e.test.ts'],
  }),
  defineCommand({
    type: 'vector.addNode', description: 'Insert a normalized vector node at an index; node x/y are 0..1 frame coordinates and handles are normalized offsets.',
    payloadSchema: z.looseObject({ id, index: vectorNodeIndex.optional(), x: z.number().min(0).max(1), y: z.number().min(0).max(1), inX: z.number().min(-2).max(2).optional(), inY: z.number().min(-2).max(2).optional(), outX: z.number().min(-2).max(2).optional(), outY: z.number().min(-2).max(2).optional() }),
    examplePayload: { id: 'vector_1', index: 1, x: 0.5, y: 0.5, outX: 0.12, outY: -0.2 },
    gui: directGui('src/components/VectorNodeDialog.tsx', 'Vector node editor inserts nodes through this canonical command', 'vector.addNode'),
    testEvidence: ['tests/unit/vector.test.ts', 'tests/e2e/editor.e2e.test.ts'],
  }),
  defineCommand({
    type: 'vector.moveNode', description: 'Move one normalized vector node within its element frame.',
    payloadSchema: vectorNodeMutationPayload.extend({ x: z.number().min(0).max(1), y: z.number().min(0).max(1) }),
    examplePayload: { id: 'vector_1', index: 0, x: 0.2, y: 0.4 },
    gui: directGui('src/components/VectorEditingOverlay.tsx', 'Direct canvas node dragging moves nodes through this canonical command; numeric dialog remains the precision fallback', 'vector.moveNode'),
    testEvidence: ['tests/unit/vector.test.ts', 'tests/e2e/editor.e2e.test.ts'],
  }),
  defineCommand({
    type: 'vector.deleteNode', description: 'Delete one vector node while enforcing the minimum node count for open or closed paths.',
    payloadSchema: vectorNodeMutationPayload,
    examplePayload: { id: 'vector_1', index: 1 },
    gui: directGui('src/components/Viewport.tsx', 'Delete/Backspace removes the selected canvas vector node through this canonical command when node count allows; numeric dialog remains the precision fallback', 'vector.deleteNode'),
    testEvidence: ['tests/unit/vector.test.ts', 'tests/e2e/editor.e2e.test.ts'],
  }),
  defineCommand({
    type: 'vector.setNodeHandles', description: 'Set or clear incoming/outgoing Bézier handle offsets for one vector node; null clears a side.',
    payloadSchema: vectorNodeMutationPayload.extend({ in: vectorHandleSideSchema.optional(), out: vectorHandleSideSchema.optional() }),
    examplePayload: { id: 'vector_1', index: 1, in: { x: -0.2, y: 0.1 }, out: { x: 0.2, y: -0.1 } },
    gui: directGui('src/components/VectorEditingOverlay.tsx', 'Direct canvas Bézier handle dragging adjusts handles through this canonical command; numeric dialog remains the precision fallback', 'vector.setNodeHandles'),
    testEvidence: ['tests/unit/vector.test.ts', 'tests/e2e/editor.e2e.test.ts'],
  }),
  defineCommand({
    type: 'vector.setClosed', description: 'Open or close a vector path; closing requires at least three nodes.',
    payloadSchema: z.looseObject({ id, closed: z.boolean() }),
    examplePayload: { id: 'vector_1', closed: true },
    gui: directGui('src/components/Viewport.tsx', 'C toggles open/closed for the selected canvas vector through this canonical command; properties checkbox and numeric dialog remain available', 'vector.setClosed'),
    testEvidence: ['tests/unit/vector.test.ts', 'tests/e2e/editor.e2e.test.ts'],
  }),
  defineCommand({
    type: 'element.style', description: 'Compatibility alias for patching style fields on one element.',
    payloadSchema: elementPatchPayload, examplePayload: { id: 'shape', fill: '#111827' }, gui: compositionGui('GUI edits style through element.update/property controls; alias exists for API compatibility', 'updateElement'),
  }),
  defineCommand({
    type: 'style.set', description: 'Compatibility alias for setting style fields on one element.',
    payloadSchema: elementPatchPayload, examplePayload: { id: 'shape', opacity: 0.8 }, gui: compositionGui('GUI edits style through element.update/property controls; alias exists for API compatibility', 'updateElement'),
  }),
  defineCommand({
    type: 'transform.move', description: 'Move an element by setting its x/y position.',
    payloadSchema: transformMovePayload, examplePayload: { id: 'shape', x: 100, y: 100 }, gui: compositionGui('GUI moves elements through pointer transforms and numeric fields committed as element.update', 'label="X"'),
  }),
  defineCommand({
    type: 'transform.resize', description: 'Resize an element by setting width/height.',
    payloadSchema: transformResizePayload, examplePayload: { id: 'shape', width: 200, height: 100 }, gui: compositionGui('GUI resizes elements through handles and numeric fields committed as element.update', 'label="W"'),
  }),
  defineCommand({
    type: 'transform.rotate', description: 'Rotate an element by setting its rotation angle.',
    payloadSchema: transformRotatePayload, examplePayload: { id: 'shape', rotation: 15 }, gui: compositionGui('GUI rotates through canvas controls/numeric fields committed as element.update', 'label="Rotate"'),
  }),
  defineCommand({
    type: 'style.apply', description: 'Apply the same style patch to multiple elements.',
    payloadSchema: z.looseObject({ id: optionalId, ids: ids.optional(), style: patch.optional(), patch: patch.optional() }), examplePayload: { ids: ['a', 'b'], style: { opacity: 0.8 } }, gui: compositionGui('GUI multi-selection property edits produce equivalent per-element updates', 'selectedIds'),
  }),
  defineCommand({
    type: 'style.copy', description: 'Copy compatible visual style fields from one source element to target elements; rich-text style ranges are scaled proportionally in UTF-16 offsets when target content length differs.',
    payloadSchema: z.looseObject({ sourceId: optionalId, from: optionalId, targetId: optionalId, targetIds: ids.optional(), id: optionalId }), examplePayload: { sourceId: 'a', targetIds: ['b', 'c'] }, gui: directGui('src/components/PropertiesPanel.tsx'),
  }),
  defineCommand({
    type: 'transform.flip', description: 'Flip an element horizontally, vertically, or both.',
    payloadSchema: z.looseObject({ id, axis: z.enum(['horizontal', 'vertical', 'both']).optional(), flipX: booleanValue.optional(), flipY: booleanValue.optional() }), examplePayload: { id: 'shape', axis: 'horizontal' }, gui: directGui('src/components/PropertiesPanel.tsx'), testEvidence: ['tests/unit/commandCoverage.test.ts', 'tests/e2e/editor.e2e.test.ts'],
  }),
  defineCommand({
    type: 'animation.set', description: 'Set semantic animation metadata on an element.',
    payloadSchema: z.looseObject({ id, preset: z.enum(['fade', 'slide-up', 'slide-down', 'slide-left', 'slide-right', 'zoom', 'spin']).optional(), durationMs: numberValue.optional(), delayMs: numberValue.optional(), easing: z.enum(['linear', 'ease-in', 'ease-out', 'ease-in-out']).optional(), loop: booleanValue.optional() }), examplePayload: { id: 'headline', preset: 'fade', durationMs: 700 }, gui: directGui('src/components/PropertiesPanel.tsx', undefined, 'updateAnimation'),
  }),
  defineCommand({
    type: 'animation.clear', description: 'Remove animation metadata from an element.',
    payloadSchema: idPayload, examplePayload: { id: 'headline' }, gui: directGui('src/components/PropertiesPanel.tsx', undefined, 'Enable animation'),
  }),
  defineCommand({
    type: 'element.delete', description: 'Delete one element.',
    payloadSchema: idPayload, examplePayload: { id: 'shape' }, gui: directGui('src/stores/editorStore.ts'),
  }),
  defineCommand({
    type: 'element.duplicate', description: 'Duplicate one element with a remapped id and positional offset; layout frames recursively clone their children with remapped layout entries.',
    payloadSchema: z.looseObject({ id, newId: optionalId, offsetX: numberValue.optional(), offsetY: numberValue.optional() }), examplePayload: { id: 'shape' }, gui: directGui('src/stores/editorStore.ts', undefined, 'duplicateSelected'),
  }),
  defineCommand({
    type: 'element.group', description: 'Assign two or more elements to a semantic group.',
    payloadSchema: z.looseObject({ id: optionalId, ids: z.array(id).min(2).optional(), groupId: optionalId }), examplePayload: { ids: ['a', 'b'] }, gui: directGui('src/stores/editorStore.ts'),
  }),
  defineCommand({
    type: 'element.ungroup', description: 'Remove grouping from element ids or every member of a group.',
    payloadSchema: z.looseObject({ id: optionalId, ids: ids.optional(), groupId: optionalId }), examplePayload: { groupId: 'group_1' }, gui: directGui('src/stores/editorStore.ts'),
  }),
  defineCommand({
    type: 'asset.import', description: 'Import or replace an embedded asset in the document.',
    payloadSchema: z.looseObject({ asset: assetSchema }), examplePayload: { asset: { id: 'asset_1', name: 'image.png', mimeType: 'image/png', dataUrl: 'data:image/png;base64,xxx' } }, gui: directGui('src/stores/editorStore.ts'),
  }),
  defineCommand({
    type: 'asset.list', description: 'List document assets without embedded data URLs.', mutating: false,
    gui: directGui('src/components/PropertiesPanel.tsx', 'Asset manager UI lists document assets', 'asset-row'),
  }),
  defineCommand({
    type: 'asset.inspect', description: 'Inspect one asset without returning its data URL.', mutating: false,
    payloadSchema: idPayload, examplePayload: { id: 'asset_1' }, gui: agentFacing('Asset metadata is visible in the asset/image UI, but there is no separate user-facing inspect operation'),
  }),
  defineCommand({
    type: 'layer.forward', description: 'Move an element one step upward in layer order.',
    payloadSchema: idPayload, examplePayload: { id: 'shape' }, gui: directGui('src/components/LayersPanel.tsx'),
  }),
  defineCommand({
    type: 'layer.backward', description: 'Move an element one step downward in layer order.',
    payloadSchema: idPayload, examplePayload: { id: 'shape' }, gui: directGui('src/components/LayersPanel.tsx'),
  }),
  defineCommand({
    type: 'layer.reorder', description: 'Move an element to an arbitrary layer index.',
    payloadSchema: z.looseObject({ id, index: numberValue }), examplePayload: { id: 'shape', index: 0 }, gui: compositionGui('Forward/backward controls compose arbitrary reordering; no separate index field is exposed', 'reorderSelected'),
  }),
  defineCommand({
    type: 'layout.apply', description: 'Create a persistent auto-layout frame around ordered child elements and immediately solve their positions.',
    payloadSchema: z.looseObject({
      id: optionalId,
      pageId: stringValue.optional(),
      childIds: z.array(id).min(1).max(200).optional(),
      ids: z.array(id).min(1).max(200).optional(),
      children: z.array(layoutChildInputSchema).min(1).max(200).optional(),
      x: numberValue.optional(), y: numberValue.optional(), width: numberValue.optional(), height: numberValue.optional(),
      fill: stringValue.optional(), fillOpacity: z.number().min(0).max(1).optional(), stroke: stringValue.optional(), strokeWidth: numberValue.optional(), strokeOpacity: numberValue.optional(),
      ...layoutConfigFields,
    }),
    examplePayload: { childIds: ['headline', 'cta'], direction: 'vertical', padding: 24, gap: 16 },
    gui: directGui('src/components/PropertiesPanel.tsx', 'Multi-selection Auto layout button executes this canonical command', 'layout.apply'),
    testEvidence: ['tests/unit/autoLayout.test.ts', 'tests/unit/commandCoverage.test.ts', 'tests/e2e/editor.e2e.test.ts'],
  }),
  defineCommand({
    type: 'layout.setChildren', description: 'Replace the ordered child list and per-child constraints of an auto-layout frame atomically.',
    payloadSchema: z.looseObject({
      id,
      childIds: z.array(id).max(200).optional(),
      ids: z.array(id).max(200).optional(),
      children: z.array(layoutChildInputSchema).max(200).optional(),
    }),
    examplePayload: { id: 'layout_1', children: [{ id: 'headline', mainAxis: 'fixed', crossAxis: 'stretch' }] },
    gui: directGui('src/components/PropertiesPanel.tsx', 'Auto-layout child constraint controls update the canonical child list', 'layout.setChildren'),
    testEvidence: ['tests/unit/autoLayout.test.ts', 'tests/unit/commandCoverage.test.ts', 'tests/e2e/editor.e2e.test.ts'],
  }),
  defineCommand({
    type: 'layout.addChild', description: 'Add an element to an auto-layout frame or move an existing child to a new order index.',
    payloadSchema: z.looseObject({ id, ...layoutChildMutationFields, index: z.number().int().min(0).max(200).optional() }),
    examplePayload: { id: 'layout_1', childId: 'cta', index: 1, crossAxis: 'center' },
    gui: directGui('src/components/PropertiesPanel.tsx', 'Selecting an existing layout plus additional elements appends them through this canonical command', 'layout.addChild'),
    testEvidence: ['tests/unit/autoLayout.test.ts', 'tests/unit/commandCoverage.test.ts', 'tests/e2e/editor.e2e.test.ts'],
  }),
  defineCommand({
    type: 'layout.removeChild', description: 'Remove one element from an auto-layout frame without deleting the element.',
    payloadSchema: z.looseObject({ id, childId: optionalId, elementId: optionalId }),
    examplePayload: { id: 'layout_1', childId: 'cta' },
    gui: directGui('src/components/PropertiesPanel.tsx', 'Auto-layout child rows expose remove controls for this canonical command', 'layout.removeChild'),
    testEvidence: ['tests/unit/autoLayout.test.ts', 'tests/unit/commandCoverage.test.ts', 'tests/e2e/editor.e2e.test.ts'],
  }),
  defineCommand({
    type: 'layout.updateChild', description: 'Update fixed/fill main-axis sizing and start/center/end/stretch cross-axis anchoring for one auto-layout child.',
    payloadSchema: z.looseObject({ id, ...layoutChildMutationFields }),
    examplePayload: { id: 'layout_1', childId: 'headline', mainAxis: 'fixed', crossAxis: 'stretch' },
    gui: directGui('src/components/PropertiesPanel.tsx', 'Auto-layout child rows expose size and anchor selects for this canonical command', 'layout.updateChild'),
    testEvidence: ['tests/unit/autoLayout.test.ts', 'tests/unit/commandCoverage.test.ts', 'tests/e2e/editor.e2e.test.ts'],
  }),
  defineCommand({
    type: 'token.upsert', description: 'Create or update a reusable color or typography design token and propagate it to linked elements.',
    payloadSchema: z.looseObject({
      id,
      type: z.enum(['color', 'textStyle']),
      name: stringValue.optional(),
      value: z.union([stringValue, textStyleTokenValueInputSchema]).optional(),
      description: stringValue.optional(),
    }),
    examplePayload: { id: 'color.primary', type: 'color', name: 'Primary', value: '#6366F1' },
    gui: directGui('src/components/PropertiesPanel.tsx', 'Design token editor creates and edits color/text-style tokens', 'token.upsert'),
    testEvidence: ['tests/unit/designSystem.test.ts', 'tests/unit/commandCoverage.test.ts', 'tests/e2e/editor.e2e.test.ts'],
  }),
  defineCommand({
    type: 'token.apply', description: 'Link one element fill, stroke, text color or typography style to a design token.',
    payloadSchema: z.looseObject({ id, tokenId: id, target: tokenTargetSchema }),
    examplePayload: { id: 'headline', tokenId: 'type.heading', target: 'textStyle' },
    gui: directGui('src/components/PropertiesPanel.tsx', 'Token apply controls link selected elements to color/text-style tokens', 'token.apply'),
    testEvidence: ['tests/unit/designSystem.test.ts', 'tests/unit/commandCoverage.test.ts', 'tests/e2e/editor.e2e.test.ts'],
  }),
  defineCommand({
    type: 'token.clear', description: 'Detach one element property from a design token while keeping the current concrete value.',
    payloadSchema: z.looseObject({ id, target: tokenTargetSchema }),
    examplePayload: { id: 'headline', target: 'textStyle' },
    gui: directGui('src/components/PropertiesPanel.tsx', 'Token clear controls detach selected element token references', 'token.clear'),
    testEvidence: ['tests/unit/designSystem.test.ts', 'tests/unit/commandCoverage.test.ts', 'tests/e2e/editor.e2e.test.ts'],
  }),
  defineCommand({
    type: 'token.delete', description: 'Delete a design token and detach all references while keeping current concrete values.',
    payloadSchema: idPayload,
    examplePayload: { id: 'color.primary' },
    gui: directGui('src/components/PropertiesPanel.tsx', 'Token list delete action uses this canonical command', 'token.delete'),
    testEvidence: ['tests/unit/designSystem.test.ts', 'tests/unit/commandCoverage.test.ts', 'tests/e2e/editor.e2e.test.ts'],
  }),
  defineCommand({
    type: 'component.create', description: 'Create a reusable component definition from selected elements and link the source selection as its first instance.',
    payloadSchema: z.looseObject({ id: optionalId, name: stringValue.optional(), elementIds: ids.optional(), ids: ids.optional() }),
    examplePayload: { name: 'Promo card', elementIds: ['card_bg', 'headline', 'cta'] },
    gui: directGui('src/components/PropertiesPanel.tsx', 'Selection Create component button executes this canonical command', 'component.create'),
    testEvidence: ['tests/unit/designSystem.test.ts', 'tests/unit/commandCoverage.test.ts', 'tests/e2e/editor.e2e.test.ts'],
  }),
  defineCommand({
    type: 'component.instantiate', description: 'Materialize a linked editable instance of a component definition on a page.',
    payloadSchema: z.looseObject({ componentId: id, pageId: stringValue.optional(), x: numberValue.optional(), y: numberValue.optional() }),
    examplePayload: { componentId: 'component_card', x: 420, y: 160 },
    gui: directGui('src/components/PropertiesPanel.tsx', 'Component list Instantiate button executes this canonical command', 'component.instantiate'),
    testEvidence: ['tests/unit/designSystem.test.ts', 'tests/unit/commandCoverage.test.ts', 'tests/e2e/editor.e2e.test.ts'],
  }),
  defineCommand({
    type: 'component.updateNode', description: 'Update one master component node and propagate supported fields to linked instances unless overridden.',
    payloadSchema: z.looseObject({ componentId: id, nodeId: id, patch: componentNodePatchSchema }),
    examplePayload: { componentId: 'component_card', nodeId: 'headline', patch: { color: '#7C3AED', fontWeight: 800 } },
    gui: directGui('src/components/PropertiesPanel.tsx', 'Master style controls edit component definition nodes through this canonical command', 'component.updateNode'),
    testEvidence: ['tests/unit/designSystem.test.ts', 'tests/unit/commandCoverage.test.ts', 'tests/e2e/editor.e2e.test.ts'],
  }),
  defineCommand({
    type: 'component.update', description: 'Rename a component definition or update its description.',
    payloadSchema: z.looseObject({ componentId: optionalId, id: optionalId, name: z.string().optional(), description: z.string().optional() }),
    fixtureCommands: [
      { type: 'element.create', payload: { id: 'rename_shape', type: 'rectangle', x: 40, y: 40, width: 80, height: 60 } },
      { type: 'component.create', payload: { elementIds: ['rename_shape'], id: 'rename_component', name: 'Old name' } },
      { type: 'component.update', payload: { componentId: 'rename_component', name: 'New name' } },
    ],
    gui: directGui('src/components/PropertiesPanel.tsx', 'Component list rename input commits through this canonical command', 'component.update'),
    testEvidence: ['tests/unit/designSystem.test.ts', 'tests/unit/commandCoverage.test.ts', 'tests/e2e/editor.e2e.test.ts'],
  }),
  defineCommand({
    type: 'component.delete', description: 'Delete a component definition after detaching all linked instances into plain editable elements.',
    payloadSchema: z.looseObject({ componentId: optionalId, id: optionalId }),
    fixtureCommands: [
      { type: 'element.create', payload: { id: 'delete_shape', type: 'rectangle', x: 40, y: 40, width: 80, height: 60 } },
      { type: 'component.create', payload: { elementIds: ['delete_shape'], id: 'delete_component', name: 'Disposable' } },
      { type: 'component.delete', payload: { componentId: 'delete_component' } },
    ],
    gui: directGui('src/components/PropertiesPanel.tsx', 'Component list Delete button executes this canonical command', 'component.delete'),
    testEvidence: ['tests/unit/designSystem.test.ts', 'tests/unit/commandCoverage.test.ts', 'tests/e2e/editor.e2e.test.ts'],
  }),
  defineCommand({
    type: 'component.detach', description: 'Detach a whole component instance from its master while keeping the current editable element values.',
    payloadSchema: z.looseObject({ id: optionalId, elementId: optionalId, instanceId: optionalId }),
    examplePayload: { elementId: 'headline_instance' },
    gui: directGui('src/components/PropertiesPanel.tsx', 'Component instance Detach button executes this canonical command', 'component.detach'),
    testEvidence: ['tests/unit/designSystem.test.ts', 'tests/unit/commandCoverage.test.ts', 'tests/e2e/editor.e2e.test.ts'],
  }),
  defineCommand({
    type: 'component.resetOverrides', description: 'Reset selected or all overridden fields of a component instance element back to the master node values.',
    payloadSchema: z.looseObject({ id: optionalId, elementId: optionalId, fields: z.array(z.string()).optional() }),
    examplePayload: { elementId: 'headline_instance', fields: ['fill'] },
    gui: directGui('src/components/PropertiesPanel.tsx', 'Override chips and Reset all button execute this canonical command', 'component.resetOverrides'),
    testEvidence: ['tests/unit/designSystem.test.ts', 'tests/unit/commandCoverage.test.ts', 'tests/e2e/editor.e2e.test.ts'],
  }),
  defineCommand({
    type: 'layout.center', description: 'Center an element on the canvas horizontally, vertically, or both.',
    payloadSchema: z.looseObject({ id, axis: z.enum(['horizontal', 'vertical', 'both']).optional() }), examplePayload: { id: 'shape', axis: 'both' }, gui: directGui('src/components/PropertiesPanel.tsx', undefined, 'centerSelected'),
  }),
  defineCommand({
    type: 'layout.align', description: 'Align one or more elements to a shared edge/center or to the canvas when one element is supplied.',
    payloadSchema: z.looseObject({ id: optionalId, ids: ids.optional(), edge: alignEdgeValue.optional(), axis: alignEdgeValue.optional() }), examplePayload: { ids: ['a', 'b'], edge: 'left' }, gui: directGui('src/components/PropertiesPanel.tsx'),
  }),
  defineCommand({
    type: 'layout.distribute', description: 'Distribute three or more elements evenly along horizontal or vertical space.',
    payloadSchema: z.looseObject({ ids: z.array(id).min(3), axis: z.enum(['horizontal', 'vertical']).optional() }), examplePayload: { ids: ['a', 'b', 'c'], axis: 'horizontal' }, gui: directGui('src/components/PropertiesPanel.tsx'),
  }),
  defineCommand({
    type: 'query.find', description: 'Find elements by semantic id/type/role/group/page/tag/text.', mutating: false,
    payloadSchema: queryPayload, examplePayload: { role: 'headline' }, gui: agentFacing('Read-model query intended for agents; humans inspect elements visually/in layers'),
  }),
  defineCommand({
    type: 'query.get', description: 'Return one full semantic element by id.', mutating: false,
    payloadSchema: idPayload, examplePayload: { id: 'headline' }, gui: agentFacing('Read-model query intended for agents'),
  }),
  defineCommand({
    type: 'query.list', description: 'Return all elements in document layer order.', mutating: false,
    gui: agentFacing('Read-model query intended for agents; humans use the Layers panel'),
  }),
  defineCommand({
    type: 'query.bounds', description: 'Return document bounds or one element bounds.', mutating: false,
    payloadSchema: optionalIdPayload, examplePayload: { id: 'headline' }, gui: agentFacing('Read-model query intended for agents'),
  }),
  defineCommand({
    type: 'document.inspect', description: 'Return a compact semantic map of pages, elements, roles, tags, bounds, and layer order.', mutating: false,
    gui: directGui('src/components/PropertiesPanel.tsx', 'Agent-first Inspect button', 'showInspection'),
  }),
  defineCommand({
    type: 'validate.document', description: 'Run deterministic document validation checks.', mutating: false,
    payloadSchema: validationPayload, gui: directGui('src/components/PropertiesPanel.tsx', 'Agent-first Validate button and pre-export validation', 'showValidation'),
  }),
  defineCommand({
    type: 'validate.layout', description: 'Run layout validation checks for bounds and overlap.', mutating: false,
    payloadSchema: emptyPayload, gui: compositionGui('Validate button runs document validation including layout rules', 'showValidation'),
  }),
  defineCommand({
    type: 'validate.overflow', description: 'Run text-overflow validation.', mutating: false,
    payloadSchema: emptyPayload, gui: compositionGui('Validate button runs document validation including overflow rules', 'showValidation'),
  }),
  defineCommand({
    type: 'history.undo', description: 'Undo the latest mutation batch.',
    gui: directGui('src/components/TopBar.tsx', undefined, 'onClick=\\{undo\\}'), testEvidence: ['tests/unit/commandCoverage.test.ts', 'tests/e2e/editor.e2e.test.ts'],
  }),
  defineCommand({
    type: 'history.redo', description: 'Redo the latest undone mutation batch.',
    gui: directGui('src/components/TopBar.tsx', undefined, 'onClick=\\{redo\\}'), testEvidence: ['tests/unit/commandCoverage.test.ts', 'tests/e2e/editor.e2e.test.ts'],
  }),
] as const;

export const COMMAND_REGISTRY_MAP: ReadonlyMap<string, CommandDefinition> = new Map(COMMAND_REGISTRY.map((definition) => [definition.type, definition]));

export function getCommandDefinition(type: string): CommandDefinition | undefined {
  return COMMAND_REGISTRY_MAP.get(type);
}

export function commandRegistrySnapshot(): Array<Omit<CommandDefinition, 'payloadSchema'>> {
  return COMMAND_REGISTRY.map(({ payloadSchema: _payloadSchema, ...definition }) => structuredClone(definition));
}

export function validatePayloadForCommand(type: string, payload: unknown): string | undefined {
  const definition = getCommandDefinition(type);
  if (!definition) return `Unknown command: ${type}`;
  const result = definition.payloadSchema.safeParse(payload ?? {});
  if (result.success) return undefined;
  return `Invalid command payload for ${type}: ${result.error.issues.map((issue) => `${issue.path.join('.') || 'payload'} ${issue.message}`).join('; ')}`;
}
