import {
  cloneDocument,
  createEmptyDocument,
  assertDocumentComplexity,
  DocumentComplexityError,
  createId, fnv1a, withIdGenerator,
  createUniqueId,
  validateDocument,
  getActivePageId,
  getPageElements,
  getPageFrame,
  type DesignAsset,
  type DesignDocument,
  type DesignElement,
  type ElementPatch,
  type LayoutElement,
  type LayoutPadding,
} from '../models/document';
import { applyDataRowToDocument, generateBulkDocument, parseDataRows } from '../dataBinding';
import { generateEditableDesign, type DesignGenerationProvider } from '../generation';
import { critiqueDocument } from '../critique';
import { createTemplateDocument, type TemplateId, type TemplateVariables } from '../templates';
import { validatePayloadForCommand } from './commandRegistry';
import { adjustTextStyleRangesForEdit, applyTextStyleRange, normalizeTextStyleRanges, scaleTextStyleRanges, type RichTextStyleKey, type TextStyleRange } from '../models/textStyles';
import { normalizeShapeGradient } from '../models/paint';
import { deleteVectorPoint, insertVectorPoint, moveVectorPoint, setVectorPointHandles } from '../models/vector';
import { exportDocumentToSvg, importSvgToElements } from '../models/svgDocument';
import { applyAutoLayoutPatches, autoLayoutFrameForChildren, layoutForChild, normalizeLayoutChildren, moveLayoutBehindChildren, removeLayoutChildReferences, remapLayoutChildIds, validateLayoutChildSelection, type LayoutChildInput } from '../models/autoLayout';
import { applyComponentPatches, createComponentDefinition, refreshComponentDefinitionBounds, detachComponentInstance, instantiateComponent, linkComponentInstance, markComponentOverrides, remapComponentInstanceIds } from '../models/components';
import { applyDesignTokenPatches, normalizeTokenForUpsert, tokenReferenceField, unlinkTokenReferencesForPatch, tokenTypeForTarget, type TokenApplyTarget } from '../models/designTokens';
import { createPresetDocument, createPresetPagePayload, findFormatPreset, getFormatPreset, instantiateTemplateElements, listFormatPresets, safeAreaForPage, scaleElementsToFrame } from '../presets';

export type CommandPayload = Record<string, unknown>;

export interface EditorCommand {
  type: string;
  payload?: CommandPayload;
}

export interface CommandResult<T = unknown> {
  ok: boolean;
  command?: string;
  commandIndex?: number;
  data?: T;
  error?: string;
  errorCode?: string;
}

export interface EditorCoreOptions {
  designProvider?: DesignGenerationProvider;
  generationMaxRounds?: number;
}

export interface TransactionResult {
  ok: boolean;
  name: string;
  revision: number;
  results: CommandResult[];
  error?: string;
  errorCode?: string;
  failedCommandIndex?: number;
}

export interface InspectionElement {
  id: string;
  type: DesignElement['type'];
  name?: string;
  role?: string;
  groupId?: string;
  pageId?: string;
  bounds: [number, number, number, number];
  visible: boolean;
  locked: boolean;
  tags: string[];
  animation?: DesignElement['animation'];
}

export interface ValidationIssue {
  code: 'OUT_OF_BOUNDS' | 'TEXT_OVERFLOW' | 'MISSING_ASSET' | 'LOW_CONTRAST' | 'OVERLAPPING_ELEMENTS' | 'MIXED_CAROUSEL_RATIO' | 'OUTSIDE_SAFE_AREA' | 'AUTO_LAYOUT_OVERFLOW';
  elementId?: string;
  otherElementId?: string;
  severity: 'error' | 'warning';
  message: string;
  overflowPx?: number;
}

type Listener = (document: DesignDocument) => void;

type Snapshot = {
  document: DesignDocument;
  label: string;
};

const HISTORY_LIMIT = 50;
const READ_ONLY_COMMANDS = new Set([
  'asset.inspect',
  'design.critique',
  'asset.list',
  'document.inspect',
  'document.save',
  'query.bounds',
  'query.find',
  'query.get',
  'preset.list',
  'query.list',
  'svg.export',
  'validate.document',
  'validate.layout',
  'validate.overflow',
]);

function isReadOnlyCommand(type: string): boolean {
  return READ_ONLY_COMMANDS.has(type);
}

function errorDetails(error: unknown): { message: string; code: string } {
  const message = error instanceof Error ? error.message : String(error);
  let code = 'COMMAND_FAILED';
  if (message.startsWith('Unknown command:')) code = 'UNKNOWN_COMMAND';
  else if (message.startsWith('Element not found:')) code = 'ELEMENT_NOT_FOUND';
  else if (message.startsWith('Page not found:')) code = 'PAGE_NOT_FOUND';
  else if (message.startsWith('Asset not found:')) code = 'ASSET_NOT_FOUND';
  else if (message.startsWith('Duplicate page id:')) code = 'DUPLICATE_PAGE_ID';
  else if (error instanceof DocumentComplexityError) code = error.issues[0]?.code ?? 'DOCUMENT_COMPLEXITY_LIMIT';
  else if (message.startsWith('Invalid command payload')) code = 'INVALID_COMMAND_PAYLOAD';

  else if (message.includes('validation') || message.includes('Invalid')) code = 'INVALID_DOCUMENT';
  return { message, code };
}


const ELEMENT_PATCH_KEYS = new Set([
  'groupId', 'pageId', 'shadow', 'animation',
  'x', 'y', 'width', 'height', 'rotation', 'flipX', 'flipY', 'opacity', 'locked', 'visible',
  'name', 'role', 'description', 'tags',
  'content', 'fontFamily', 'fontSize', 'fontWeight', 'color', 'align', 'lineHeight', 'fontStyle', 'underline', 'letterSpacing', 'styleRanges',
  'assetId', 'cropX', 'cropY', 'cropWidth', 'cropHeight', 'panX', 'panY', 'mask', 'adjustments',
  'fill', 'fillOpacity', 'gradient', 'stroke', 'strokeWidth', 'strokeOpacity', 'radius', 'points', 'closed',
  'direction', 'padding', 'gap', 'justify', 'align', 'children',
  'componentOverrides', 'fillTokenId', 'strokeTokenId', 'colorTokenId', 'textStyleTokenId',
]);

function cloneElement(element: DesignElement): DesignElement {
  return structuredClone(element);
}

type PaintElement = Extract<DesignElement, { type: 'rectangle' | 'ellipse' | 'line' | 'vector' }>;

function isPaintElement(element: DesignElement): element is PaintElement {
  return element.type === 'rectangle' || element.type === 'ellipse' || element.type === 'line' || element.type === 'vector';
}

function templateVariables(payload: CommandPayload): TemplateVariables {
  const rawVariables = (payload.variables ?? {}) as Record<string, unknown>;
  return Object.fromEntries(Object.entries(rawVariables).map(([key, value]) => [key, String(value)]));
}

const DEFAULT_LAYOUT_PADDING: LayoutPadding = { top: 16, right: 16, bottom: 16, left: 16 };

function layoutPaddingFromPayload(value: unknown, fallback: LayoutPadding = DEFAULT_LAYOUT_PADDING): LayoutPadding {
  if (typeof value === 'number' && Number.isFinite(value)) {
    const padding = Math.max(0, Math.min(500, value));
    return { top: padding, right: padding, bottom: padding, left: padding };
  }
  const input = (value ?? {}) as Partial<LayoutPadding>;
  const read = (key: keyof LayoutPadding) => {
    const next = Number(input[key] ?? fallback[key]);
    return Number.isFinite(next) ? Math.max(0, Math.min(500, next)) : fallback[key];
  };
  return { top: read('top'), right: read('right'), bottom: read('bottom'), left: read('left') };
}

function layoutChildInputs(payload: CommandPayload): LayoutChildInput[] {
  const raw = payload.children ?? payload.childIds ?? payload.ids;
  if (!Array.isArray(raw)) throw new Error('Auto layout command requires children or childIds');
  return raw as LayoutChildInput[];
}

function assertUniqueLayoutEntries(entries: readonly { id: string }[]): void {
  if (new Set(entries.map((entry) => entry.id)).size !== entries.length) throw new Error('Auto layout children must be unique');
}

function applyDerivedDocumentPatches(document: DesignDocument): void {
  applyDesignTokenPatches(document);
  applyComponentPatches(document);
  applyAutoLayoutPatches(document);
}

function formatTarget(payload: CommandPayload): { width: number; height: number; preset?: ReturnType<typeof getFormatPreset> } {
  if (payload.presetId !== undefined) {
    const preset = getFormatPreset(String(payload.presetId));
    return { width: preset.width, height: preset.height, preset };
  }
  const width = Number(payload.width);
  const height = Number(payload.height);
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0 || width > 4096 || height > 4096) {
    throw new Error('Format target requires presetId or valid custom width/height');
  }
  return { width, height };
}

function patchElement(element: DesignElement, patch: ElementPatch): DesignElement {
  const next = { ...structuredClone(element), ...structuredClone(patch) } as DesignElement;
  next.width = Math.max(0, Number(next.width) || 0);
  next.height = Math.max(0, Number(next.height) || 0);
  next.rotation = Number(next.rotation) || 0;
  next.opacity = Math.min(1, Math.max(0, Number(next.opacity ?? 1)));
  return next;
}

function luminance(hex: string): number {
  const normalized = hex.replace('#', '').slice(0, 6);
  const value = normalized.length === 3
    ? normalized.split('').map((c) => c + c).join('')
    : normalized.padEnd(6, '0');
  const channels = [0, 2, 4].map((index) => parseInt(value.slice(index, index + 2), 16) / 255);
  const linear = channels.map((channel) => channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4);
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
}

function boundsOverlap(a: DesignElement, b: DesignElement): boolean {
  return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
}

export class EditorCore {
  private document: DesignDocument;
  private undoStack: Snapshot[] = [];
  private redoStack: Snapshot[] = [];
  private listeners = new Set<Listener>();
  private applyingRemote = false;
  // #62: fired after every successful local mutating execute; used by the realtime
  // collaboration client to forward operations. executeRemote never fires it.
  localOpListener?: (command: EditorCommand) => void;
  // #63: fired after a successful local mutating transaction; realtime clients forward
  // the transaction as a unit so replicas reproduce identical deterministic ids.
  localTransactionListener?: (name: string, commands: EditorCommand[]) => void;
  private readonly designProvider?: DesignGenerationProvider;
  private readonly generationMaxRounds?: number;

  constructor(document?: DesignDocument, options: EditorCoreOptions = {}) {
    this.document = validateDocument(document ?? createEmptyDocument());
    applyDerivedDocumentPatches(this.document);
    this.designProvider = options.designProvider;
    this.generationMaxRounds = options.generationMaxRounds;
  }

  getDocument(): DesignDocument {
    return cloneDocument(this.document);
  }

  get revision(): number {
    return this.document.revision;
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  replaceDocument(document: DesignDocument, label = 'document.open'): void {
    this.pushHistory(label);
    this.document = validateDocument(document);
    applyDerivedDocumentPatches(this.document);
    this.redoStack = [];
    this.emit();
  }

  // Applies a realtime remote operation without touching the local undo history (#62).
  // Undo/redo semantics stay local-only per the collaboration evaluation; shared-history
  // undo needs a product decision before implementation.
  executeRemote<T = unknown>(command: EditorCommand): CommandResult<T> {
    if (command.type === 'history.undo' || command.type === 'history.redo') {
      return { ok: false, command: command.type, error: 'Remote history operations are not supported' };
    }
    const depthBefore = this.undoStack.length;
    this.applyingRemote = true;
    try {
      const result = this.execute<T>(command);
      if (this.undoStack.length > depthBefore) this.undoStack.pop();
      return result;
    } finally {
      this.applyingRemote = false;
    }
  }

  // #63: applies a realtime remote transaction atomically without polluting the
  // local undo history or re-forwarding.
  executeRemoteTransaction(name: string, commands: EditorCommand[]): TransactionResult {
    const depthBefore = this.undoStack.length;
    this.applyingRemote = true;
    try {
      const result = this.transaction(name, commands);
      if (this.undoStack.length > depthBefore) this.undoStack.pop();
      return result;
    } finally {
      this.applyingRemote = false;
    }
  }

  execute<T = unknown>(command: EditorCommand): CommandResult<T> {
    if (command.type === 'history.undo' || command.type === 'history.redo') {
      const changed = command.type === 'history.undo' ? this.undo() : this.redo();
      return { ok: true, command: command.type, data: { changed } as T };
    }
    if (isReadOnlyCommand(command.type)) {
      try {
        return { ok: true, command: command.type, data: this.applyCommand(command) as T };
      } catch (error) {
        const details = errorDetails(error);
        return {
          ok: false,
          command: command.type,
          error: details.message,
          errorCode: details.code,
        };
      }
    }

    const before = cloneDocument(this.document);
    try {
      this.pushHistory(command.type, before);
      // #63: ids generated during execution derive deterministically from the command
      // and pre-execution revision, so every realtime replica produces identical ids.
      const seed = fnv1a(`${JSON.stringify(command)}${this.document.revision}`);
      const data = withIdGenerator(seed, () => this.applyCommand(command) as T);
      applyDerivedDocumentPatches(this.document);
      this.document = validateDocument(this.document);
      assertDocumentComplexity(this.document);
      this.bumpRevision();
      this.redoStack = [];
      this.emit();
      if (!this.applyingRemote && !isReadOnlyCommand(command.type)) this.localOpListener?.(command);
      return { ok: true, command: command.type, data };
    } catch (error) {
      this.document = before;
      this.undoStack.pop();
      const details = errorDetails(error);
      return {
        ok: false,
        command: command.type,
        error: details.message,
        errorCode: details.code,
      };
    }
  }

  transaction(name: string, commands: EditorCommand[], dryRun = false): TransactionResult {
    if (dryRun) {
      const sandbox = new EditorCore(cloneDocument(this.document), { designProvider: this.designProvider, generationMaxRounds: this.generationMaxRounds });
      const simulated = sandbox.transaction(name, commands, false);
      return {
        ...simulated,
        revision: this.revision,
      };
    }

    const before = cloneDocument(this.document);
    const hasMutation = commands.some((command) => !isReadOnlyCommand(command.type));
    const results: CommandResult[] = [];
    if (hasMutation) this.pushHistory(name, before);
    let failure: CommandResult | undefined;
    let validationError: { message: string; code: string } | undefined;

    // #63: seed deterministic id generation from the whole batch + pre-execution
    // revision so every realtime replica reproduces identical ids.
    const transactionSeed = fnv1a(`${JSON.stringify(commands)}${this.document.revision}`);
    const applyAll = () => {
    for (const [commandIndex, command] of commands.entries()) {
      try {
        results.push({ ok: true, command: command.type, commandIndex, data: this.applyCommand(command) });
      } catch (error) {
        const details = errorDetails(error);
        failure = {
          ok: false,
          command: command.type,
          commandIndex,
          error: details.message,
          errorCode: details.code,
        };
        results.push(failure);
        break;
      }
    }
    };
    withIdGenerator(transactionSeed, applyAll);

    if (!failure) {
      try {
        applyDerivedDocumentPatches(this.document);
        validateDocument(this.document);
        assertDocumentComplexity(this.document);
      } catch (error) {
        validationError = errorDetails(error);
      }
    }

    if (!failure && !validationError) {
      if (hasMutation) {
        applyDerivedDocumentPatches(this.document);
        this.document = validateDocument(this.document);
        assertDocumentComplexity(this.document);
        this.bumpRevision();
        this.redoStack = [];
        this.emit();
        if (!this.applyingRemote) this.localTransactionListener?.(name, commands);
      }
      return { ok: true, name, revision: this.revision, results };
    }

    this.document = before;
    if (hasMutation) this.undoStack.pop();
    return {
      ok: false,
      name,
      revision: this.revision,
      results,
      error: failure?.error ?? validationError?.message,
      errorCode: failure?.errorCode ?? validationError?.code ?? 'INVALID_DOCUMENT',
      failedCommandIndex: failure?.commandIndex,
    };
  }

  undo(): boolean {
    const snapshot = this.undoStack.pop();
    if (!snapshot) return false;
    this.redoStack.push({ document: this.document, label: snapshot.label });
    this.document = snapshot.document;
    this.bumpRevision();
    this.emit();
    return true;
  }

  redo(): boolean {
    const snapshot = this.redoStack.pop();
    if (!snapshot) return false;
    this.undoStack.push({ document: this.document, label: snapshot.label });
    this.document = snapshot.document;
    this.bumpRevision();
    this.emit();
    return true;
  }

  canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  find(query: { id?: string; type?: string; role?: string; groupId?: string; pageId?: string; tag?: string; text?: string }): DesignElement[] {
    return this.document.elements.filter((element) => {
      if (query.id && element.id !== query.id) return false;
      if (query.type && element.type !== query.type) return false;
      if (query.role && element.role !== query.role) return false;
      if (query.groupId && element.groupId !== query.groupId) return false;
      if (query.pageId && element.pageId !== query.pageId) return false;
      if (query.tag && !element.tags.includes(query.tag)) return false;
      if (query.text && (element.type !== 'text' || !element.content.toLowerCase().includes(query.text.toLowerCase()))) return false;
      return true;
    }).map(cloneElement);
  }

  inspect() {
    return {
      id: this.document.id,
      name: this.document.name,
      width: this.document.width,
      height: this.document.height,
      revision: this.document.revision,
      elementCount: this.document.elements.length,
      activePageElementCount: getPageElements(this.document).length,
      pageCount: this.document.pages.length,
      activePageId: getActivePageId(this.document),
      activePage: getPageFrame(this.document),
      pages: this.document.pages.map((page) => ({
        id: page.id,
        name: page.name,
        width: page.width,
        height: page.height,
        background: page.background,
        presetId: page.presetId,
        presetVersion: page.presetVersion,
        effectiveWidth: getPageFrame(this.document, page.id).width,
        effectiveHeight: getPageFrame(this.document, page.id).height,
        effectiveBackground: getPageFrame(this.document, page.id).background,
      })),
      assetCount: this.document.assets.length,
      elements: this.document.elements.map((element): InspectionElement => ({
        id: element.id,
        type: element.type,
        name: element.name,
        role: element.role,
        groupId: element.groupId,
        pageId: element.pageId,
        bounds: [element.x, element.y, element.width, element.height],
        visible: element.visible,
        locked: element.locked,
        tags: [...element.tags],
        animation: element.animation ? { ...element.animation } : undefined,
      })),
    };
  }

  validate(checks: string[] = ['out-of-bounds', 'text-overflow', 'missing-assets', 'low-contrast', 'overlapping-elements', 'mixed-carousel-ratio', 'safe-area', 'auto-layout-overflow']) {
    const issues: ValidationIssue[] = [];
    const check = (name: string) => checks.includes(name);

    if (check('out-of-bounds')) {
      for (const element of this.document.elements) {
        if (!element.visible) continue;
        const frame = getPageFrame(this.document, element.pageId);
        const outside = element.x < 0 || element.y < 0 || element.x + element.width > frame.width || element.y + element.height > frame.height;
        if (outside) {
          issues.push({
            code: 'OUT_OF_BOUNDS',
            elementId: element.id,
            severity: 'warning',
            message: `${element.name ?? element.id} extends beyond the artboard`,
          });
        }
      }
    }

    if (check('text-overflow')) {
      for (const element of this.document.elements) {
        if (element.type !== 'text' || !element.visible) continue;
        const averageGlyphWidth = Math.max(1, element.fontSize * 0.56 + element.letterSpacing);
        const charsPerLine = Math.max(1, Math.floor(element.width / averageGlyphWidth));
        const lines = Math.ceil(element.content.length / charsPerLine);
        const requiredHeight = lines * element.fontSize * element.lineHeight;
        if (requiredHeight > element.height + 1) {
          issues.push({
            code: 'TEXT_OVERFLOW',
            elementId: element.id,
            severity: 'error',
            overflowPx: Math.ceil(requiredHeight - element.height),
            message: `${element.name ?? element.id} may overflow vertically by ${Math.ceil(requiredHeight - element.height)}px`,
          });
        }
      }
    }

    if (check('auto-layout-overflow')) {
      const byId = new Map(this.document.elements.map((element) => [element.id, element]));
      for (const layout of this.document.elements) {
        if (layout.type !== 'layout' || !layout.visible) continue;
        const innerLeft = layout.x + layout.padding.left;
        const innerTop = layout.y + layout.padding.top;
        const innerRight = layout.x + layout.width - layout.padding.right;
        const innerBottom = layout.y + layout.height - layout.padding.bottom;
        for (const childEntry of layout.children) {
          const child = byId.get(childEntry.id);
          if (!child || !child.visible) continue;
          const overflowRight = Math.max(0, child.x + child.width - innerRight);
          const overflowBottom = Math.max(0, child.y + child.height - innerBottom);
          const overflowLeft = Math.max(0, innerLeft - child.x);
          const overflowTop = Math.max(0, innerTop - child.y);
          const overflowPx = Math.ceil(Math.max(overflowRight, overflowBottom, overflowLeft, overflowTop));
          if (overflowPx > 1) {
            issues.push({
              code: 'AUTO_LAYOUT_OVERFLOW',
              elementId: child.id,
              otherElementId: layout.id,
              severity: 'warning',
              overflowPx,
              message: `${child.name ?? child.id} overflows auto layout ${layout.name ?? layout.id} by about ${overflowPx}px`,
            });
          }
        }
      }
    }

    if (check('missing-assets')) {
      const assets = new Set(this.document.assets.map((asset) => asset.id));
      for (const element of this.document.elements) {
        if (element.type === 'image' && !assets.has(element.assetId)) {
          issues.push({
            code: 'MISSING_ASSET',
            elementId: element.id,
            severity: 'error',
            message: `${element.id} references missing asset ${element.assetId}`,
          });
        }
      }
    }

    if (check('low-contrast')) {
      for (const element of this.document.elements) {
        if (element.type !== 'text' || !element.visible) continue;
        const frame = getPageFrame(this.document, element.pageId);
        const backgroundElement = this.document.elements.find((candidate) =>
          candidate.pageId === element.pageId
          && candidate.role === 'background'
          && candidate.visible
          && candidate.type !== 'text'
          && candidate.type !== 'image'
          && candidate.x <= 0
          && candidate.y <= 0
          && candidate.x + candidate.width >= frame.width
          && candidate.y + candidate.height >= frame.height,
        );
        const effectiveBackground = backgroundElement && 'fill' in backgroundElement ? backgroundElement.fill : frame.background;
        const backgroundLuminance = luminance(effectiveBackground);
        const textLuminance = luminance(element.color);
        const contrast = (Math.max(textLuminance, backgroundLuminance) + 0.05) / (Math.min(textLuminance, backgroundLuminance) + 0.05);
        if (contrast < 3) {
          issues.push({
            code: 'LOW_CONTRAST',
            elementId: element.id,
            severity: 'warning',
            message: `${element.name ?? element.id} contrast is ${contrast.toFixed(2)}:1 against the artboard background`,
          });
        }
      }
    }


    if (check('safe-area')) {
      for (const page of this.document.pages) {
        const safeArea = safeAreaForPage(page);
        if (!safeArea) continue;
        for (const element of getPageElements(this.document, page.id)) {
          if (!element.visible || element.role === 'background' || element.role === 'decoration') continue;
          const outside = element.x < safeArea.x
            || element.y < safeArea.y
            || element.x + element.width > safeArea.x + safeArea.width
            || element.y + element.height > safeArea.y + safeArea.height;
          if (!outside) continue;
          issues.push({
            code: 'OUTSIDE_SAFE_AREA',
            elementId: element.id,
            severity: 'warning',
            message: `${element.name ?? element.id} extends outside ${safeArea.label}`,
          });
        }
      }
    }

    if (check('mixed-carousel-ratio')) {
      const instagramPages = this.document.pages.filter((page) => page.presetId?.startsWith('instagram-'));
      if (instagramPages.length > 1 && instagramPages.length === this.document.pages.length) {
        const ratios = new Set(instagramPages.map((page) => {
          const frame = getPageFrame(this.document, page.id);
          return Math.round((frame.width / frame.height) * 1000) / 1000;
        }));
        if (ratios.size > 1) {
          issues.push({
            code: 'MIXED_CAROUSEL_RATIO',
            severity: 'warning',
            message: 'Instagram carousel pages use mixed aspect ratios; choose one ratio before exporting the carousel',
          });
        }
      }
    }

    if (check('overlapping-elements')) {
      const visible = this.document.elements.filter((element) => element.visible && element.role !== 'background');
      const samePage = (first: DesignElement, second: DesignElement) => first.pageId === second.pageId;
      for (let index = 0; index < visible.length; index += 1) {
        for (let otherIndex = index + 1; otherIndex < visible.length; otherIndex += 1) {
          const first = visible[index];
          const second = visible[otherIndex];
          if (!samePage(first, second)) continue;
          if (first.type !== 'text' && second.type !== 'text') continue;
          if ((first.type === 'layout' && first.children.some((child) => child.id === second.id)) || (second.type === 'layout' && second.children.some((child) => child.id === first.id))) continue;
          if (boundsOverlap(first, second)) {
            issues.push({
              code: 'OVERLAPPING_ELEMENTS',
              elementId: first.id,
              otherElementId: second.id,
              severity: 'warning',
              message: `${first.name ?? first.id} overlaps ${second.name ?? second.id}`,
            });
          }
        }
      }
    }

    return { valid: !issues.some((issue) => issue.severity === 'error'), issues };
  }

  private duplicatePageToFormat(payload: CommandPayload): { page: unknown; activePageId: string; elements: DesignElement[]; preset: ReturnType<typeof findFormatPreset>; scale: number } {
    const target = formatTarget(payload);
    const sourceId = String(payload.id ?? getActivePageId(this.document));
    const source = this.document.pages.find((page) => page.id === sourceId);
    if (!source) throw new Error(`Page not found: ${sourceId}`);
    const id = String(payload.newId ?? createId('page'));
    if (this.document.pages.some((page) => page.id === id)) throw new Error(`Duplicate page id: ${id}`);
    const targetName = target.preset?.name ?? `Custom ${target.width} × ${target.height}`;
    const page = {
      ...structuredClone(source),
      id,
      name: String(payload.name ?? `${source.name} · ${targetName}`),
      width: target.width,
      height: target.height,
      ...(target.preset ? { presetId: target.preset.id, presetVersion: target.preset.version } : {}),
    };
    if (!target.preset) {
      delete page.presetId;
      delete page.presetVersion;
    }
    if (payload.background !== undefined) page.background = String(payload.background);
    const sourceFrame = getPageFrame(this.document, sourceId);
    const targetFrame = { id, width: target.width, height: target.height, background: page.background ?? sourceFrame.background };
    const groupMap = new Map<string, string>();
    const idMap = new Map<string, string>();
    const takenElementIds = new Set(this.document.elements.map((element) => element.id));
    const takenGroupIds = new Set(this.document.elements.flatMap((element) => element.groupId ? [element.groupId] : []));
    const copied = getPageElements(this.document, sourceId).map((element) => {
      const copy = cloneElement(element);
      copy.id = createUniqueId(element.type, takenElementIds);
      idMap.set(element.id, copy.id);
      takenElementIds.add(copy.id);
      copy.pageId = id;
      if (copy.groupId) {
        if (!groupMap.has(copy.groupId)) {
          const groupId = createUniqueId('group', takenGroupIds);
          takenGroupIds.add(groupId);
          groupMap.set(copy.groupId, groupId);
        }
        copy.groupId = groupMap.get(copy.groupId);
      }
      return copy;
    });
    remapLayoutChildIds(copied, idMap);
    remapComponentInstanceIds(copied);
    const copies = scaleElementsToFrame(copied, sourceFrame, targetFrame);
    this.document.pages.push(page);
    this.document.elements.push(...copies);
    this.document.activePageId = id;
    return { page, activePageId: id, elements: copies.map(cloneElement), preset: target.preset, scale: Math.min(target.width / sourceFrame.width, target.height / sourceFrame.height) };
  }

  private applyCommand(command: EditorCommand): unknown {
    const payloadError = validatePayloadForCommand(command.type, command.payload);
    if (payloadError) throw new Error(payloadError);
    const payload = command.payload ?? {};
    switch (command.type) {
      case 'data.apply': {
        const rows = parseDataRows(payload.row ?? payload.values ?? payload.rows ?? payload.data);
        if (!rows.length) throw new Error('data.apply requires one data row');
        this.document = applyDataRowToDocument(this.document, rows[0], payload.pageId === undefined ? undefined : String(payload.pageId));
        return { row: rows[0], inspection: this.inspect() };
      }
      case 'bulk.generate': {
        const rows = parseDataRows(payload.rows ?? payload.data ?? payload.csv);
        this.document = generateBulkDocument(this.document, rows);
        return { rowCount: rows.length, inspection: this.inspect() };
      }
      case 'design.generate': {
        const generated = generateEditableDesign({
          prompt: String(payload.prompt ?? ''),
          width: payload.width === undefined ? this.document.width : Number(payload.width),
          height: payload.height === undefined ? this.document.height : Number(payload.height),
          name: payload.name === undefined ? undefined : String(payload.name),
        }, { provider: this.designProvider, maxRounds: this.generationMaxRounds });
        this.document = generated.document;
        return { summary: generated.summary, inspection: this.inspect() };
      }
      case 'design.critique': {
        const checks = Array.isArray(payload.checks) ? payload.checks.map((check) => String(check)) : undefined;
        const validation = this.validate(checks);
        const critique = critiqueDocument(this.document, validation.issues);
        return { critique, validation, inspection: this.inspect() };
      }
      case 'preset.list':
        return { presets: listFormatPresets() };
      case 'preset.createDocument': {
        const target = formatTarget(payload);
        const template = String(payload.template ?? 'blank') as TemplateId;
        if (target.preset) {
          this.document = createPresetDocument(target.preset.id, template, templateVariables(payload), payload.name === undefined ? undefined : String(payload.name));
        } else {
          this.document = createTemplateDocument(template, target.width, target.height, templateVariables(payload));
          this.document.name = String(payload.name ?? 'Untitled Design');
          this.document.pages[0].width = target.width;
          this.document.pages[0].height = target.height;
        }
        return this.inspect();
      }
      case 'preset.addPage': {
        const target = formatTarget(payload);
        const id = String(payload.id ?? createId('page'));
        if (this.document.pages.some((page) => page.id === id)) throw new Error(`Duplicate page id: ${id}`);
        const defaultName = target.preset?.name ?? `Custom ${target.width} × ${target.height}`;
        const page = target.preset
          ? createPresetPagePayload(target.preset.id, id, String(payload.name ?? defaultName))
          : { id, name: String(payload.name ?? defaultName), width: target.width, height: target.height };
        if (payload.background !== undefined) page.background = String(payload.background);
        const template = String(payload.template ?? 'blank') as TemplateId;
        let copies: DesignElement[] = [];
        if (template !== 'blank') {
          const templateDocument = createTemplateDocument(template, target.width, target.height, templateVariables(payload));
          copies = instantiateTemplateElements(templateDocument, id, this.document.elements.map((element) => element.id));
          if (payload.background === undefined) page.background = templateDocument.background;
        }
        this.document.pages.push(page);
        this.document.elements.push(...copies);
        this.document.activePageId = id;
        return { page, activePageId: id, elements: copies.map(cloneElement), preset: target.preset };
      }
      case 'preset.duplicatePage':
        return this.duplicatePageToFormat(payload);
      case 'preset.createVariants': {
        const sourceId = String(payload.id ?? payload.sourceId ?? getActivePageId(this.document));
        if (!this.document.pages.some((page) => page.id === sourceId)) throw new Error(`Page not found: ${sourceId}`);
        const rawPresetIds = Array.isArray(payload.presetIds) ? payload.presetIds : [];
        const presetIds = [...new Set(rawPresetIds.map((presetId) => String(presetId)))];
        if (!presetIds.length) throw new Error('preset.createVariants requires at least one presetId');
        for (const presetId of presetIds) formatTarget({ presetId });
        const variants = presetIds.map((presetId) => this.duplicatePageToFormat({ presetId, id: sourceId }));
        return {
          sourcePageId: sourceId,
          activePageId: variants[variants.length - 1]?.activePageId,
          variantCount: variants.length,
          variants,
        };
      }
      case 'template.apply': {
        const template = String(payload.template ?? 'blank') as TemplateId;
        const width = Number(payload.width ?? this.document.width);
        const height = Number(payload.height ?? this.document.height);
        this.document = createTemplateDocument(template, width, height, templateVariables(payload));
        return this.inspect();
      }
      case 'document.create': {
        const width = Number(payload.width ?? this.document.width);
        const height = Number(payload.height ?? this.document.height);
        const name = String(payload.name ?? 'Untitled Design');
        this.document = createEmptyDocument(width, height, name);
        return this.inspect();
      }
      case 'document.open': {
        const next = validateDocument(structuredClone(payload.document));
        this.document = next;
        return this.inspect();
      }
      case 'document.save':
        return this.getDocument();
      case 'svg.export': {
        const pageId = payload.pageId === undefined ? undefined : String(payload.pageId);
        if (pageId && !this.document.pages.some((page) => page.id === pageId)) throw new Error(`Page not found: ${pageId}`);
        return exportDocumentToSvg(this.document, pageId);
      }
      case 'svg.import': {
        const pageId = String(payload.pageId ?? getActivePageId(this.document));
        if (!this.document.pages.some((page) => page.id === pageId)) throw new Error(`Page not found: ${pageId}`);
        const imported = importSvgToElements(String(payload.svg ?? ''), {
          pageId,
          existingIds: this.document.elements.map((element) => element.id),
          x: payload.x === undefined ? 0 : Number(payload.x),
          y: payload.y === undefined ? 0 : Number(payload.y),
          scale: payload.scale === undefined ? 1 : Number(payload.scale),
        });
        if (imported.background) {
          const page = this.document.pages.find((item) => item.id === pageId);
          if (page) page.background = imported.background;
        }
        if (imported.assets) {
          const knownAssets = new Set(this.document.assets.map((asset) => asset.id));
          for (const asset of imported.assets) {
            if (!knownAssets.has(asset.id)) {
              this.document.assets.push(structuredClone(asset));
              knownAssets.add(asset.id);
            }
          }
        }
        const warnings = [...imported.warnings];
        // Merge embedded token/component definitions, skipping ids already defined.
        if (imported.tokens) {
          const known = new Set(this.document.tokens.map((token) => token.id));
          for (const token of imported.tokens) {
            if (known.has(token.id)) {
              warnings.push(`design token ${token.id} already exists in the document; embedded definition skipped`);
            } else {
              this.document.tokens.push(structuredClone(token));
              known.add(token.id);
            }
          }
        }
        if (imported.components) {
          const known = new Set(this.document.components.map((component) => component.id));
          for (const component of imported.components) {
            if (known.has(component.id)) {
              warnings.push(`component ${component.id} already exists in the document; embedded definition skipped`);
            } else {
              this.document.components.push(structuredClone(component));
              known.add(component.id);
            }
          }
        }
        this.document.elements.push(...imported.elements);
        // Strip element references that cannot resolve in the merged document.
        const tokenIds = new Set(this.document.tokens.map((token) => token.id));
        const componentIds = new Set(this.document.components.map((component) => component.id));
        const instanceIds = new Set(this.document.elements.flatMap((element) => element.componentInstanceId ? [element.componentInstanceId] : []));
        void instanceIds;
        for (const element of this.document.elements) {
          if (!imported.elements.some((item) => item.id === element.id)) continue;
          for (const key of ['fillTokenId', 'strokeTokenId', 'colorTokenId', 'textStyleTokenId'] as const) {
            const ref = element[key];
            if (ref && !tokenIds.has(ref)) {
              warnings.push(`${element.id}: ${key} references missing token ${ref} and was dropped`);
              delete element[key];
            }
          }
          if (element.componentId && !componentIds.has(element.componentId)) {
            warnings.push(`${element.id}: component linkage references missing component ${element.componentId} and was dropped`);
            delete element.componentId;
            delete element.componentNodeId;
            delete element.componentInstanceId;
            delete element.componentOverrides;
          }
        }
        return {
          elementIds: imported.elements.map((element) => element.id),
          elements: imported.elements.map(cloneElement),
          warnings: [...new Set(warnings)],
        };
      }
      case 'document.rename': {
        this.document.name = String(payload.name ?? this.document.name);
        return { name: this.document.name };
      }
      case 'document.resize': {
        this.document.width = Number(payload.width);
        this.document.height = Number(payload.height);
        validateDocument(this.document);
        return { width: this.document.width, height: this.document.height };
      }
      case 'document.background': {
        this.document.background = String(payload.color);
        validateDocument(this.document);
        return { background: this.document.background };
      }
      case 'page.add': {
        const id = String(payload.id ?? createId('page'));
        if (this.document.pages.some((page) => page.id === id)) throw new Error(`Duplicate page id: ${id}`);
        const page = {
          id,
          name: String(payload.name ?? `Page ${this.document.pages.length + 1}`),
          ...(payload.width === undefined ? {} : { width: Number(payload.width) }),
          ...(payload.height === undefined ? {} : { height: Number(payload.height) }),
          ...(payload.background === undefined ? {} : { background: String(payload.background) }),
        };
        this.document.pages.push(page);
        this.document.activePageId = id;
        return { page, activePageId: id };
      }
      case 'page.select': {
        const id = String(payload.id);
        if (!this.document.pages.some((page) => page.id === id)) throw new Error(`Page not found: ${id}`);
        this.document.activePageId = id;
        return { activePageId: id };
      }
      case 'page.rename': {
        const id = String(payload.id ?? getActivePageId(this.document));
        const page = this.document.pages.find((item) => item.id === id);
        if (!page) throw new Error(`Page not found: ${id}`);
        page.name = String(payload.name ?? page.name);
        return { page };
      }
      case 'page.update': {
        const id = String(payload.id ?? getActivePageId(this.document));
        const page = this.document.pages.find((item) => item.id === id);
        if (!page) throw new Error(`Page not found: ${id}`);
        if (payload.name !== undefined) page.name = String(payload.name);
        if (payload.width !== undefined) {
          if (payload.width === null) delete page.width;
          else page.width = Number(payload.width);
        }
        if (payload.height !== undefined) {
          if (payload.height === null) delete page.height;
          else page.height = Number(payload.height);
        }
        if (payload.background !== undefined) {
          if (payload.background === null) delete page.background;
          else page.background = String(payload.background);
        }
        if (page.presetId) {
          const preset = findFormatPreset(page.presetId);
          if (!preset || page.width !== preset.width || page.height !== preset.height) {
            delete page.presetId;
            delete page.presetVersion;
          }
        }
        return { page, frame: getPageFrame(this.document, id) };
      }
      case 'page.reorder': {
        const id = String(payload.id);
        const index = this.document.pages.findIndex((page) => page.id === id);
        if (index < 0) throw new Error(`Page not found: ${id}`);
        const target = Math.max(0, Math.min(this.document.pages.length - 1, Number(payload.index)));
        const [page] = this.document.pages.splice(index, 1);
        this.document.pages.splice(target, 0, page);
        return { id, index: target, order: this.document.pages.map((item) => item.id) };
      }
      case 'page.duplicate': {
        const sourceId = String(payload.id ?? getActivePageId(this.document));
        const source = this.document.pages.find((page) => page.id === sourceId);
        if (!source) throw new Error(`Page not found: ${sourceId}`);
        const id = String(payload.newId ?? createId('page'));
        if (this.document.pages.some((page) => page.id === id)) throw new Error(`Duplicate page id: ${id}`);
        const page = {
          ...structuredClone(source),
          id,
          name: String(payload.name ?? `${source.name} copy`),
        };
        const groupMap = new Map<string, string>();
        const idMap = new Map<string, string>();
        const takenElementIds = new Set(this.document.elements.map((element) => element.id));
        const takenGroupIds = new Set(this.document.elements.flatMap((element) => element.groupId ? [element.groupId] : []));
        const copies = getPageElements(this.document, sourceId).map((element) => {
          const copy = cloneElement(element);
          copy.id = createUniqueId(element.type, takenElementIds);
          idMap.set(element.id, copy.id);
          takenElementIds.add(copy.id);
          copy.pageId = id;
          if (copy.groupId) {
            if (!groupMap.has(copy.groupId)) {
              const groupId = createUniqueId('group', takenGroupIds);
              takenGroupIds.add(groupId);
              groupMap.set(copy.groupId, groupId);
            }
            copy.groupId = groupMap.get(copy.groupId);
          }
          return copy;
        });
        remapLayoutChildIds(copies, idMap);
        remapComponentInstanceIds(copies);
        this.document.pages.push(page);
        this.document.elements.push(...copies);
        this.document.activePageId = id;
        return { page, activePageId: id, elements: copies.map(cloneElement) };
      }
      case 'page.delete': {
        const id = String(payload.id ?? getActivePageId(this.document));
        if (this.document.pages.length <= 1) throw new Error('Cannot delete the last page');
        const index = this.document.pages.findIndex((page) => page.id === id);
        if (index < 0) throw new Error(`Page not found: ${id}`);
        const [page] = this.document.pages.splice(index, 1);
        this.document.elements = this.document.elements.filter((element) => element.pageId !== id);
        if (getActivePageId(this.document) === id) {
          this.document.activePageId = this.document.pages[Math.min(index, this.document.pages.length - 1)].id;
        }
        return { page, activePageId: getActivePageId(this.document) };
      }
      case 'element.create': {
        const element = this.createElement(payload);
        this.document.elements.push(element);
        return cloneElement(element);
      }
      case 'element.update':
      case 'element.style':
      case 'style.set':
      case 'transform.move':
      case 'transform.resize':
      case 'transform.rotate': {
        const id = String(payload.id);
        const patch = { ...payload } as ElementPatch;
        delete (patch as CommandPayload).id;
        return this.updateElement(id, patch);
      }
      case 'text.format': {
        const id = String(payload.id);
        const element = this.requireElement(id);
        if (element.type !== 'text') throw new Error(`text.format requires a text element: ${id}`);
        const style = structuredClone((payload.style ?? {}) as Record<string, unknown>);
        const remove = Array.isArray(payload.remove) ? payload.remove.map(String) as RichTextStyleKey[] : [];
        const styleRanges = applyTextStyleRange(
          element.content,
          element.styleRanges,
          Number(payload.start ?? 0),
          Number(payload.end ?? element.content.length),
          style,
          remove,
        );
        return this.updateElement(id, { styleRanges });
      }
      case 'vector.addNode':
      case 'vector.moveNode':
      case 'vector.deleteNode':
      case 'vector.setNodeHandles':
      case 'vector.setClosed': {
        const id = String(payload.id);
        const element = this.requireElement(id);
        if (element.type !== 'vector') throw new Error(`${command.type} requires a vector element: ${id}`);
        if (command.type === 'vector.addNode') {
          const updated = insertVectorPoint(element, payload, payload.index === undefined ? undefined : Number(payload.index));
          return this.updateElement(id, { points: updated.points });
        }
        const index = Number(payload.index);
        if (command.type === 'vector.moveNode') {
          const updated = moveVectorPoint(element, index, Number(payload.x), Number(payload.y));
          return this.updateElement(id, { points: updated.points });
        }
        if (command.type === 'vector.deleteNode') {
          const updated = deleteVectorPoint(element, index);
          return this.updateElement(id, { points: updated.points });
        }
        if (command.type === 'vector.setNodeHandles') {
          const updated = setVectorPointHandles(element, index, {
            in: payload.in === null ? null : payload.in as { x?: number; y?: number } | undefined,
            out: payload.out === null ? null : payload.out as { x?: number; y?: number } | undefined,
          });
          return this.updateElement(id, { points: updated.points });
        }
        const closed = Boolean(payload.closed);
        if (closed && element.points.length < 3) throw new Error('Closing a vector path requires at least three nodes');
        return this.updateElement(id, { closed });
      }
      case 'style.apply': {
        const ids = Array.isArray(payload.ids) ? payload.ids.map(String) : [String(payload.id)];
        const style = structuredClone((payload.style ?? payload.patch ?? {}) as ElementPatch);
        return ids.map((id) => this.updateElement(id, style));
      }
      case 'style.copy': {
        const source = this.requireElement(String(payload.sourceId ?? payload.from));
        const ids = Array.isArray(payload.targetIds) ? payload.targetIds.map(String) : [String(payload.targetId ?? payload.id)];
        const updated = ids.map((id) => {
          const target = this.requireElement(id);
          const patch: ElementPatch = {
            opacity: source.opacity,
            rotation: source.rotation,
            flipX: source.flipX,
            flipY: source.flipY,
            shadow: source.shadow ? structuredClone(source.shadow) : undefined,
          };
          if (source.type === 'text' && target.type === 'text') {
            Object.assign(patch, {
              fontFamily: source.fontFamily,
              fontSize: source.fontSize,
              fontWeight: source.fontWeight,
              color: source.color,
              align: source.align,
              lineHeight: source.lineHeight,
              fontStyle: source.fontStyle,
              underline: source.underline,
              letterSpacing: source.letterSpacing,
              styleRanges: scaleTextStyleRanges(source.content, target.content, source.styleRanges),
            });
          }
          if (source.type === 'image' && target.type === 'image') {
            Object.assign(patch, {
              panX: source.panX,
              panY: source.panY,
              mask: source.mask ? structuredClone(source.mask) : undefined,
              adjustments: source.adjustments ? structuredClone(source.adjustments) : undefined,
            });
          }
          if (isPaintElement(source) && isPaintElement(target)) {
            Object.assign(patch, {
              fill: source.fill,
              stroke: source.stroke,
              strokeWidth: source.strokeWidth,
              gradient: source.gradient ? structuredClone(source.gradient) : undefined,
              strokeOpacity: source.strokeOpacity,
            });
            if ((source.type === 'rectangle' || source.type === 'ellipse' || source.type === 'line') && (target.type === 'rectangle' || target.type === 'ellipse' || target.type === 'line')) patch.radius = source.radius;
          }
          return this.updateElement(id, patch);
        });
        return updated;
      }
      case 'transform.flip': {
        const id = String(payload.id);
        const element = this.requireElement(id);
        const axis = String(payload.axis ?? 'horizontal');
        const patch: ElementPatch = {};
        if (axis === 'horizontal' || axis === 'both') {
          patch.flipX = payload.flipX === undefined ? !element.flipX : Boolean(payload.flipX);
        }
        if (axis === 'vertical' || axis === 'both') {
          patch.flipY = payload.flipY === undefined ? !element.flipY : Boolean(payload.flipY);
        }
        return this.updateElement(id, patch);
      }
      case 'animation.set': {
        const id = String(payload.id);
        const animation = {
          preset: payload.preset === undefined ? 'fade' : String(payload.preset),
          durationMs: payload.durationMs === undefined ? 700 : Number(payload.durationMs),
          delayMs: payload.delayMs === undefined ? 0 : Number(payload.delayMs),
          easing: payload.easing === undefined ? 'ease-out' : String(payload.easing),
          loop: Boolean(payload.loop ?? false),
        };
        return this.updateElement(id, { animation } as ElementPatch);
      }
      case 'animation.clear': {
        const id = String(payload.id);
        return this.updateElement(id, { animation: undefined } as ElementPatch);
      }
      case 'element.delete': {
        const id = String(payload.id);
        const before = this.document.elements.length;
        this.document.elements = this.document.elements.filter((element) => element.id !== id);
        if (this.document.elements.length === before) throw new Error(`Element not found: ${id}`);
        removeLayoutChildReferences(this.document, id);
        return { id };
      }
      case 'element.duplicate': {
        const id = String(payload.id);
        const source = this.requireElement(id);
        const copy = cloneElement(source);
        copy.id = String(payload.newId ?? createUniqueId(source.type, new Set(this.document.elements.map((element) => element.id))));
        copy.x += Number(payload.offsetX ?? 24);
        copy.y += Number(payload.offsetY ?? 24);
        if (copy.componentOriginX !== undefined) copy.componentOriginX += Number(payload.offsetX ?? 24);
        if (copy.componentOriginY !== undefined) copy.componentOriginY += Number(payload.offsetY ?? 24);
        copy.name = source.name ? `${source.name} copy` : undefined;
        if (copy.componentInstanceId) copy.componentInstanceId = createId('component_instance');
        this.document.elements.push(copy);
        if (copy.type === 'layout' && source.type === 'layout') {
          // Children may themselves be nested layouts — clone the subtree recursively,
          // remapping child references level by level.
          const taken = new Set(this.document.elements.map((element) => element.id));
          const offsetX = Number(payload.offsetX ?? 24);
          const offsetY = Number(payload.offsetY ?? 24);
          const spawned: DesignElement[] = [];
          const cloneSubtree = (sourceElement: DesignElement): { id: string } | undefined => {
            const childCopy = cloneElement(sourceElement);
            childCopy.id = createUniqueId(sourceElement.type, taken);
            taken.add(childCopy.id);
            childCopy.x += offsetX;
            childCopy.y += offsetY;
            if (childCopy.componentOriginX !== undefined) childCopy.componentOriginX += offsetX;
            if (childCopy.componentOriginY !== undefined) childCopy.componentOriginY += offsetY;
            if (childCopy.componentInstanceId) childCopy.componentInstanceId = createId('component_instance');
            if (childCopy.type === 'layout' && sourceElement.type === 'layout') {
              const nestedEntries: typeof childCopy.children = [];
              for (const nestedEntry of sourceElement.children) {
                const nestedSource = this.document.elements.find((element) => element.id === nestedEntry.id);
                if (!nestedSource) continue;
                const nestedCopyEntry = cloneSubtree(nestedSource);
                if (nestedCopyEntry) nestedEntries.push({ ...nestedEntry, id: nestedCopyEntry.id });
              }
              childCopy.children = nestedEntries;
            }
            spawned.push(childCopy);
            return { id: childCopy.id };
          };
          const remappedChildren: typeof copy.children = [];
          for (const entry of source.children) {
            const childSource = this.document.elements.find((element) => element.id === entry.id);
            if (!childSource) continue;
            const childCopyEntry = cloneSubtree(childSource);
            if (childCopyEntry) remappedChildren.push({ ...entry, id: childCopyEntry.id });
          }
          copy.children = remappedChildren;
          for (const child of spawned) this.document.elements.push(child);
        }
        return cloneElement(copy);
      }
      case 'element.group': {
        const ids = Array.isArray(payload.ids) ? payload.ids.map(String) : [String(payload.id)];
        if (ids.length < 2) throw new Error('element.group requires at least two element ids');
        for (const id of ids) {
          if (layoutForChild(this.document, id)) throw new Error(`Element ${id} is an auto layout child; remove it from the layout before grouping`);
        }
        const groupId = String(payload.groupId ?? createId('group'));
        const updated = ids.map((id) => this.updateElement(id, { groupId }));
        return { groupId, elements: updated };
      }
      case 'element.ungroup': {
        const requested = Array.isArray(payload.ids) ? payload.ids.map(String) : payload.id ? [String(payload.id)] : [];
        const groupId = payload.groupId === undefined ? undefined : String(payload.groupId);
        const ids = groupId
          ? this.document.elements.filter((element) => element.groupId === groupId).map((element) => element.id)
          : requested;
        if (!ids.length) throw new Error('element.ungroup requires element ids or a groupId');
        const expanded = new Set(ids);
        for (const element of this.document.elements) {
          if (expanded.has(element.id) && element.groupId) {
            for (const member of this.document.elements.filter((item) => item.groupId === element.groupId)) expanded.add(member.id);
          }
        }
        const updated = [...expanded].map((id) => this.updateElement(id, { groupId: undefined }));
        return { elements: updated };
      }
      case 'asset.import': {
        const asset = structuredClone(payload.asset) as DesignAsset;
        if (!asset?.id || !asset.dataUrl) throw new Error('asset.import requires an asset object');
        this.document.assets = [...this.document.assets.filter((item) => item.id !== asset.id), asset];
        return structuredClone(asset);
      }
      case 'asset.list':
        return this.document.assets.map((asset) => ({ ...asset, dataUrl: undefined, byteLength: asset.dataUrl.length }));
      case 'asset.inspect': {
        const asset = this.document.assets.find((item) => item.id === String(payload.id));
        if (!asset) throw new Error(`Asset not found: ${String(payload.id)}`);
        return { ...asset, dataUrl: undefined, byteLength: asset.dataUrl.length };
      }
      case 'layer.forward':
      case 'layer.backward': {
        const id = String(payload.id);
        const index = this.document.elements.findIndex((element) => element.id === id);
        if (index < 0) throw new Error(`Element not found: ${id}`);
        const delta = command.type === 'layer.forward' ? 1 : -1;
        const target = Math.max(0, Math.min(this.document.elements.length - 1, index + delta));
        const [element] = this.document.elements.splice(index, 1);
        this.document.elements.splice(target, 0, element);
        return { id, index: target };
      }
      case 'layer.reorder': {
        const id = String(payload.id);
        const index = this.document.elements.findIndex((element) => element.id === id);
        if (index < 0) throw new Error(`Element not found: ${id}`);
        const target = Math.max(0, Math.min(this.document.elements.length - 1, Number(payload.index)));
        const [element] = this.document.elements.splice(index, 1);
        this.document.elements.splice(target, 0, element);
        return { id, index: target };
      }
      case 'token.upsert': {
        const tokenId = String(payload.id ?? '');
        const type = payload.type === 'textStyle' ? 'textStyle' : 'color';
        const existingIndex = this.document.tokens.findIndex((token) => token.id === tokenId);
        const existing = existingIndex >= 0 ? this.document.tokens[existingIndex] : undefined;
        if (existing && existing.type !== type) throw new Error(`Design token ${tokenId} already exists as ${existing.type}`);
        const token = normalizeTokenForUpsert({
          id: tokenId,
          type,
          ...(payload.name !== undefined ? { name: String(payload.name) } : {}),
          ...(payload.value !== undefined ? { value: payload.value as never } : {}),
          ...(payload.description !== undefined ? { description: String(payload.description) } : {}),
        }, existing);
        if (existingIndex >= 0) this.document.tokens[existingIndex] = token;
        else this.document.tokens.push(token);
        applyDesignTokenPatches(this.document);
        return structuredClone(token);
      }
      case 'token.apply': {
        const element = this.requireElement(String(payload.id));
        const tokenId = String(payload.tokenId ?? '');
        const target = String(payload.target) as TokenApplyTarget;
        if (!['fill', 'stroke', 'color', 'textStyle'].includes(target)) throw new Error(`Unsupported token target: ${target}`);
        const token = this.requireToken(tokenId);
        const expectedType = tokenTypeForTarget(target);
        if (token.type !== expectedType) throw new Error(`Design token ${tokenId} is ${token.type}, not ${expectedType}`);
        const paintTarget = target === 'fill' || target === 'stroke';
        const supportsPaint = element.type === 'rectangle' || element.type === 'ellipse' || element.type === 'line' || element.type === 'vector' || element.type === 'layout';
        if (paintTarget && !supportsPaint) throw new Error(`Element ${element.id} cannot use a paint token`);
        if ((target === 'color' || target === 'textStyle') && element.type !== 'text') throw new Error(`Element ${element.id} cannot use a text token`);
        const updated = this.updateElement(element.id, { [tokenReferenceField(target)]: token.id } as ElementPatch);
        applyDesignTokenPatches(this.document);
        return { element: cloneElement(this.requireElement(element.id)), token: structuredClone(token), target, previous: updated };
      }
      case 'token.clear': {
        const element = this.requireElement(String(payload.id));
        const target = String(payload.target) as TokenApplyTarget;
        if (!['fill', 'stroke', 'color', 'textStyle'].includes(target)) throw new Error(`Unsupported token target: ${target}`);
        const updated = this.updateElement(element.id, { [tokenReferenceField(target)]: undefined } as ElementPatch);
        return { element: updated, target };
      }
      case 'token.delete': {
        const tokenId = String(payload.id);
        const index = this.document.tokens.findIndex((token) => token.id === tokenId);
        if (index < 0) throw new Error(`Design token not found: ${tokenId}`);
        const [token] = this.document.tokens.splice(index, 1);
        let detached = 0;
        const detach = (element: DesignElement) => {
          for (const field of ['fillTokenId', 'strokeTokenId', 'colorTokenId', 'textStyleTokenId'] as const) {
            if (element[field] === tokenId) {
              delete element[field];
              detached += 1;
            }
          }
        };
        for (const component of this.document.components) for (const node of component.elements) detach(node);
        for (const element of this.document.elements) detach(element);
        return { token: structuredClone(token), detached };
      }
      case 'component.create': {
        const rawIds = payload.elementIds ?? payload.ids;
        if (!Array.isArray(rawIds) || !rawIds.length) throw new Error('component.create requires elementIds');
        const componentId = String(payload.id ?? createId('component'));
        if (this.document.components.some((component) => component.id === componentId)) throw new Error(`Duplicate component id: ${componentId}`);
        const created = createComponentDefinition(this.document, rawIds.map(String), componentId, String(payload.name ?? 'Component'));
        this.document.components.push(created.definition);
        linkComponentInstance(created.elements, created.definition.id, created.instanceId);
        for (const element of created.elements) {
          element.componentOriginX = created.definition.x;
          element.componentOriginY = created.definition.y;
        }
        return {
          component: structuredClone(created.definition),
          instanceId: created.instanceId,
          elementIds: created.elements.map((element) => element.id),
        };
      }
      case 'component.instantiate': {
        const component = this.requireComponent(String(payload.componentId ?? payload.id ?? ''));
        const copies = instantiateComponent(this.document, component, {
          ...(payload.pageId !== undefined ? { pageId: String(payload.pageId) } : {}),
          ...(payload.x !== undefined ? { x: Number(payload.x) } : {}),
          ...(payload.y !== undefined ? { y: Number(payload.y) } : {}),
        });
        this.document.elements.push(...copies);
        return {
          component: structuredClone(component),
          instanceId: copies[0]?.componentInstanceId,
          elements: copies.map(cloneElement),
        };
      }
      case 'component.updateNode': {
        const component = this.requireComponent(String(payload.componentId ?? ''));
        const nodeId = String(payload.nodeId ?? '');
        const nodeIndex = component.elements.findIndex((node) => node.id === nodeId);
        if (nodeIndex < 0) throw new Error(`Component node not found: ${nodeId}`);
        const patchInput = (payload.patch ?? payload) as ElementPatch;
        const previous = component.elements[nodeIndex];
        const next = patchElement(previous, patchInput);
        if (previous.type === 'text' && next.type === 'text' && typeof patchInput.content === 'string' && patchInput.styleRanges === undefined) {
          next.styleRanges = adjustTextStyleRangesForEdit(previous.content, next.content, previous.styleRanges);
        }
        unlinkTokenReferencesForPatch(next, patchInput as Record<string, unknown>, this.document.tokens);
        // Nested-instance nodes (#53): editing them inside this master is an override against
        // their own master — only actually-changed fields count, same rule as canvas drags.
        if (next.componentId) {
          const previousRecord = previous as unknown as Record<string, unknown>;
          const changedPatch: Record<string, unknown> = {};
          for (const [key, value] of Object.entries(patchInput as Record<string, unknown>)) {
            const current = previousRecord[key];
            if (typeof value === 'number' && typeof current === 'number') {
              if (Math.abs(value - current) > 0.51) changedPatch[key] = value;
            } else if (JSON.stringify(value ?? null) !== JSON.stringify(current ?? null)) {
              changedPatch[key] = value;
            }
          }
          markComponentOverrides(next, changedPatch);
        }
        component.elements[nodeIndex] = next;
        refreshComponentDefinitionBounds(component);
        applyDesignTokenPatches(this.document);
        applyComponentPatches(this.document);
        return {
          component: structuredClone(component),
          node: cloneElement(next),
          elements: this.document.elements.filter((element) => element.componentId === component.id && element.componentNodeId === nodeId).map(cloneElement),
        };
      }
      case 'component.update': {
        const component = this.requireComponent(String(payload.componentId ?? payload.id ?? ''));
        if (payload.name !== undefined) {
          const name = String(payload.name).trim();
          if (!name) throw new Error('component.update requires a non-empty name');
          component.name = name;
        }
        if (payload.description !== undefined) component.description = String(payload.description);
        return { component: structuredClone(component) };
      }
      case 'component.delete': {
        const componentId = String(payload.componentId ?? payload.id ?? '');
        this.requireComponent(componentId);
        // Detach every linked instance first — deleting the master never destroys user content.
        const instanceIds = [...new Set(this.document.elements
          .filter((element) => element.componentId === componentId && element.componentInstanceId)
          .map((element) => element.componentInstanceId as string))];
        const detached: string[] = [];
        for (const instanceId of instanceIds) {
          detached.push(...detachComponentInstance(this.document, instanceId));
        }
        this.document.components = this.document.components.filter((component) => component.id !== componentId);
        // Nested-instance nodes inside other definitions flatten in place — content survives.
        let flattenedNestedNodes = 0;
        for (const component of this.document.components) {
          for (const node of component.elements) {
            if (node.componentId === componentId) {
              delete node.componentId;
              delete node.componentNodeId;
              delete node.componentInstanceId;
              delete node.componentOverrides;
              delete node.componentOriginX;
              delete node.componentOriginY;
              flattenedNestedNodes += 1;
            }
          }
        }
        return { componentId, detachedInstanceCount: instanceIds.length, detachedElementIds: detached, flattenedNestedNodes };
      }
      case 'component.detach': {
        let instanceId = payload.instanceId === undefined ? '' : String(payload.instanceId);
        if (!instanceId) {
          const elementId = String(payload.elementId ?? payload.id ?? '');
          if (!elementId) throw new Error('component.detach requires instanceId or elementId');
          instanceId = this.requireElement(elementId).componentInstanceId ?? '';
        }
        if (!instanceId) throw new Error('component.detach target is not linked to a component instance');
        const elementIds = detachComponentInstance(this.document, instanceId);
        return { instanceId, elementIds };
      }
      case 'component.resetOverrides': {
        const id = String(payload.id ?? payload.elementId ?? '');
        const element = this.requireElement(id);
        if (!element.componentId || !element.componentNodeId) throw new Error(`Element ${id} is not linked to a component`);
        const component = this.document.components.find((item) => item.id === element.componentId);
        const master = component?.elements.find((node) => node.id === element.componentNodeId);
        if (!master) throw new Error(`Component master node not found for ${id}`);
        const current = element.componentOverrides ?? [];
        const explicitFields = Array.isArray(payload.fields) ? payload.fields.map(String) : undefined;
        if (!current.length) {
          if (explicitFields?.length) throw new Error(`Element ${id} has no matching overridden fields to reset`);
          return { id, resetFields: [], remainingOverrides: [] };
        }
        const requested = explicitFields ?? current;
        // Token-backed companions reset together with their concrete paint/typography field.
        const companions: Record<string, string[]> = {
          fill: ['fillTokenId'], fillTokenId: ['fill'],
          stroke: ['strokeTokenId'], strokeTokenId: ['stroke'],
          color: ['colorTokenId'], colorTokenId: ['color'],
          textStyleTokenId: ['fontFamily', 'fontSize', 'fontWeight', 'lineHeight', 'fontStyle', 'underline', 'letterSpacing'],
        };
        const expanded = new Set(requested);
        for (const key of [...expanded]) {
          for (const companion of companions[key] ?? []) expanded.add(companion);
        }
        const resettable = current.filter((key) => expanded.has(key));
        if (!resettable.length) throw new Error(`Element ${id} has no matching overridden fields to reset`);
        const masterRecord = master as unknown as Record<string, unknown>;
        const target = element as unknown as Record<string, unknown>;
        for (const key of resettable) {
          const value = masterRecord[key];
          if (value === undefined) delete target[key];
          else target[key] = structuredClone(value);
        }
        const remaining = current.filter((key) => !resettable.includes(key));
        if (remaining.length) element.componentOverrides = remaining;
        else delete element.componentOverrides;
        return { id, resetFields: resettable, remainingOverrides: remaining };
      }
      case 'layout.apply': {
        const entries = normalizeLayoutChildren(layoutChildInputs(payload));
        assertUniqueLayoutEntries(entries);
        if (!entries.length) throw new Error('layout.apply requires at least one child element');
        const first = this.requireElement(entries[0].id);
        const pageId = payload.pageId === undefined ? first.pageId ?? getActivePageId(this.document) : String(payload.pageId);
        const children = validateLayoutChildSelection(this.document, entries.map((entry) => entry.id), pageId);
        const direction = payload.direction === 'horizontal' ? 'horizontal' : 'vertical';
        const padding = layoutPaddingFromPayload(payload.padding);
        const gap = Math.max(0, Number(payload.gap ?? 12));
        const frame = autoLayoutFrameForChildren(children, direction, padding, gap);
        const layout = this.createElement({
          ...payload,
          type: 'layout',
          pageId,
          x: payload.x ?? frame.x,
          y: payload.y ?? frame.y,
          width: payload.width ?? frame.width,
          height: payload.height ?? frame.height,
          direction,
          padding,
          gap,
          children: entries,
        });
        if (layout.type !== 'layout') throw new Error('layout.apply could not create a layout element');
        const childIndexes = entries.map((entry) => this.document.elements.findIndex((element) => element.id === entry.id)).filter((index) => index >= 0);
        const insertIndex = childIndexes.length ? Math.min(...childIndexes) : this.document.elements.length;
        this.document.elements.splice(insertIndex, 0, layout);
        moveLayoutBehindChildren(this.document, layout);
        applyAutoLayoutPatches(this.document);
        return {
          layout: cloneElement(layout),
          elements: entries.map((entry) => cloneElement(this.requireElement(entry.id))),
        };
      }
      case 'layout.setChildren': {
        const layout = this.requireLayout(String(payload.id));
        const entries = normalizeLayoutChildren(layoutChildInputs(payload));
        assertUniqueLayoutEntries(entries);
        if (entries.length) validateLayoutChildSelection(this.document, entries.map((entry) => entry.id), layout.pageId, layout.id);
        const updated = this.updateElement(layout.id, { children: entries });
        moveLayoutBehindChildren(this.document, layout);
        applyAutoLayoutPatches(this.document);
        return {
          layout: updated,
          elements: entries.map((entry) => cloneElement(this.requireElement(entry.id))),
        };
      }
      case 'layout.addChild': {
        const layout = this.requireLayout(String(payload.id));
        const childId = String(payload.childId ?? payload.elementId ?? '');
        if (!childId) throw new Error('layout.addChild requires childId');
        const child = this.requireElement(childId);
        if (child.pageId !== layout.pageId) throw new Error(`Auto layout child ${childId} must be on the same page as its container`);
        const crossAxis = ['start', 'center', 'end', 'stretch'].includes(String(payload.crossAxis)) ? String(payload.crossAxis) as 'start' | 'center' | 'end' | 'stretch' : undefined;
        const nextEntry = normalizeLayoutChildren([{
          id: childId,
          mainAxis: payload.mainAxis === 'fill' ? 'fill' : 'fixed',
          ...(crossAxis ? { crossAxis } : {}),
        }])[0];
        const entries = layout.children.filter((entry) => entry.id !== childId);
        if (entries.length === layout.children.length) {
          validateLayoutChildSelection(this.document, [childId], layout.pageId, layout.id);
        }
        const index = payload.index === undefined ? entries.length : Math.max(0, Math.min(entries.length, Math.trunc(Number(payload.index))));
        entries.splice(index, 0, nextEntry);
        const updated = this.updateElement(layout.id, { children: entries });
        moveLayoutBehindChildren(this.document, layout);
        applyAutoLayoutPatches(this.document);
        return { layout: updated, element: cloneElement(this.requireElement(childId)), index };
      }
      case 'layout.removeChild': {
        const layout = this.requireLayout(String(payload.id));
        const childId = String(payload.childId ?? payload.elementId ?? '');
        if (!layout.children.some((entry) => entry.id === childId)) throw new Error(`Auto layout child not found: ${childId}`);
        const updated = this.updateElement(layout.id, { children: layout.children.filter((entry) => entry.id !== childId) });
        applyAutoLayoutPatches(this.document);
        return { layout: updated, childId };
      }
      case 'layout.updateChild': {
        const layout = this.requireLayout(String(payload.id));
        const childId = String(payload.childId ?? payload.elementId ?? '');
        const index = layout.children.findIndex((entry) => entry.id === childId);
        if (index < 0) throw new Error(`Auto layout child not found: ${childId}`);
        const entries = layout.children.map((entry, entryIndex) => entryIndex === index
          ? {
              ...entry,
              ...(payload.mainAxis === undefined ? {} : { mainAxis: payload.mainAxis === 'fill' ? 'fill' as const : 'fixed' as const }),
              ...(payload.crossAxis === undefined ? {} : { crossAxis: String(payload.crossAxis) as 'start' | 'center' | 'end' | 'stretch' }),
            }
          : entry);
        const updated = this.updateElement(layout.id, { children: entries });
        applyAutoLayoutPatches(this.document);
        return { layout: updated, child: entries[index], element: cloneElement(this.requireElement(childId)) };
      }
      case 'layout.center': {
        const id = String(payload.id);
        const axis = String(payload.axis ?? 'both');
        const patch: ElementPatch = {};
        const element = this.requireElement(id);
        const pageFrame = getPageFrame(this.document, element.pageId);
        if (axis === 'horizontal' || axis === 'both') patch.x = (pageFrame.width - element.width) / 2;
        if (axis === 'vertical' || axis === 'both') patch.y = (pageFrame.height - element.height) / 2;
        return this.updateElement(id, patch);
      }
      case 'layout.align': {
        const ids = Array.isArray(payload.ids) ? payload.ids.map(String) : [String(payload.id)];
        const edge = String(payload.edge ?? payload.axis ?? 'centerX');
        const elements = ids.map((id) => this.requireElement(id));
        if (!elements.length) throw new Error('layout.align requires at least one element');
        const singlePageFrame = elements.length === 1 ? getPageFrame(this.document, elements[0].pageId) : undefined;
        const frame = singlePageFrame
          ? { x: 0, y: 0, width: singlePageFrame.width, height: singlePageFrame.height }
          : {
              x: Math.min(...elements.map((element) => element.x)),
              y: Math.min(...elements.map((element) => element.y)),
              width: Math.max(...elements.map((element) => element.x + element.width)) - Math.min(...elements.map((element) => element.x)),
              height: Math.max(...elements.map((element) => element.y + element.height)) - Math.min(...elements.map((element) => element.y)),
            };
        const updated = elements.map((element) => {
          const patch: ElementPatch = {};
          if (edge === 'left') patch.x = frame.x;
          if (edge === 'right') patch.x = frame.x + frame.width - element.width;
          if (edge === 'centerX' || edge === 'horizontal') patch.x = frame.x + (frame.width - element.width) / 2;
          if (edge === 'top') patch.y = frame.y;
          if (edge === 'bottom') patch.y = frame.y + frame.height - element.height;
          if (edge === 'centerY' || edge === 'vertical') patch.y = frame.y + (frame.height - element.height) / 2;
          return this.updateElement(element.id, patch);
        });
        return updated;
      }
      case 'layout.distribute': {
        const ids = Array.isArray(payload.ids) ? payload.ids.map(String) : [];
        if (ids.length < 3) throw new Error('layout.distribute requires at least three element ids');
        const axis = String(payload.axis ?? 'horizontal');
        const elements = ids.map((id) => this.requireElement(id));
        const horizontal = axis === 'horizontal';
        const sorted = [...elements].sort((a, b) => horizontal ? a.x - b.x : a.y - b.y);
        const start = horizontal ? sorted[0].x : sorted[0].y;
        const last = sorted[sorted.length - 1];
        const end = horizontal ? last.x + last.width : last.y + last.height;
        const occupied = sorted.reduce((sum, element) => sum + (horizontal ? element.width : element.height), 0);
        const gap = (end - start - occupied) / (sorted.length - 1);
        let cursor = start;
        return sorted.map((element) => {
          const patch: ElementPatch = horizontal ? { x: cursor } : { y: cursor };
          cursor += (horizontal ? element.width : element.height) + gap;
          return this.updateElement(element.id, patch);
        });
      }
      case 'query.find':
        return this.find(payload as { id?: string; type?: string; role?: string; groupId?: string; pageId?: string; tag?: string; text?: string });
      case 'query.get':
        return cloneElement(this.requireElement(String(payload.id)));
      case 'query.list':
        return this.document.elements.map(cloneElement);
      case 'query.bounds': {
        if (!payload.id) {
          const frame = getPageFrame(this.document);
          return { bounds: [0, 0, frame.width, frame.height] };
        }
        const element = this.requireElement(String(payload.id));
        return { id: element.id, bounds: [element.x, element.y, element.width, element.height] };
      }
      case 'document.inspect':
        return this.inspect();
      case 'validate.document':
        return this.validate((payload.checks as string[] | undefined) ?? undefined);
      case 'validate.layout':
        return this.validate(['out-of-bounds', 'overlapping-elements', 'auto-layout-overflow']);
      case 'validate.overflow':
        return this.validate(['text-overflow']);
      case 'history.undo':
      case 'history.redo':
        throw new Error('History commands cannot be nested inside transactions');
      default:
        throw new Error(`Unknown command: ${command.type}`);
    }
  }

  private createElement(payload: CommandPayload): DesignElement {
    const type = String(payload.type ?? 'rectangle');
    const targetPageId = payload.pageId === undefined ? getActivePageId(this.document) : String(payload.pageId);
    const pageFrame = getPageFrame(this.document, targetPageId);
    const base = {
      id: String(payload.id ?? createId(type)),
      x: Number(payload.x ?? pageFrame.width / 2 - 150),
      y: Number(payload.y ?? pageFrame.height / 2 - 100),
      width: Number(payload.width ?? 300),
      height: Number(payload.height ?? 200),
      groupId: payload.groupId === undefined ? undefined : String(payload.groupId),
      pageId: targetPageId,
      shadow: payload.shadow === undefined ? undefined : structuredClone(payload.shadow) as DesignElement['shadow'],
      animation: payload.animation === undefined ? undefined : structuredClone(payload.animation) as DesignElement['animation'],
      rotation: Number(payload.rotation ?? 0),
      flipX: Boolean(payload.flipX ?? false),
      flipY: Boolean(payload.flipY ?? false),
      opacity: Number(payload.opacity ?? 1),
      locked: Boolean(payload.locked ?? false),
      visible: Boolean(payload.visible ?? true),
      name: payload.name === undefined ? undefined : String(payload.name),
      role: payload.role === undefined ? undefined : String(payload.role),
      description: payload.description === undefined ? undefined : String(payload.description),
      tags: Array.isArray(payload.tags) ? payload.tags.map(String) : [],
    };
    if (this.document.elements.some((element) => element.id === base.id)) {
      throw new Error(`Duplicate element id: ${base.id}`);
    }
    if (type === 'text') {
      const element: Extract<DesignElement, { type: 'text' }> = {
        ...base,
        type: 'text',
        content: String(payload.content ?? 'Double-click to edit'),
        fontFamily: String(payload.fontFamily ?? 'Inter'),
        fontSize: Number(payload.fontSize ?? 48),
        fontWeight: Number(payload.fontWeight ?? 500),
        color: String(payload.color ?? '#111827'),
        align: (payload.align as 'left' | 'center' | 'right' | undefined) ?? 'left',
        lineHeight: Number(payload.lineHeight ?? 1.2),
        fontStyle: (payload.fontStyle as 'normal' | 'italic' | undefined) ?? 'normal',
        underline: Boolean(payload.underline ?? false),
        letterSpacing: Number(payload.letterSpacing ?? 0),
        styleRanges: Array.isArray(payload.styleRanges) ? structuredClone(payload.styleRanges) as TextStyleRange[] : [],
      };
      element.styleRanges = normalizeTextStyleRanges(element.content, element.styleRanges);
      return element;
    }
    if (type === 'image') {
      return {
        ...base,
        type,
        assetId: String(payload.assetId),
        cropX: payload.cropX === undefined ? undefined : Number(payload.cropX),
        cropY: payload.cropY === undefined ? undefined : Number(payload.cropY),
        cropWidth: payload.cropWidth === undefined ? undefined : Number(payload.cropWidth),
        cropHeight: payload.cropHeight === undefined ? undefined : Number(payload.cropHeight),
        panX: Number(payload.panX ?? 0),
        panY: Number(payload.panY ?? 0),
        mask: payload.mask === undefined ? undefined : structuredClone(payload.mask) as Extract<DesignElement, { type: 'image' }>['mask'],
        adjustments: payload.adjustments === undefined ? undefined : structuredClone(payload.adjustments) as Extract<DesignElement, { type: 'image' }>['adjustments'],
      };
    }
    if (type === 'vector') {
      const vectorPoints = Array.isArray(payload.points) ? structuredClone(payload.points) as Extract<DesignElement, { type: 'vector' }>['points'] : undefined;
      return {
        ...base,
        type: 'vector',
        points: vectorPoints ?? [
          { x: 0.5, y: 0, outX: 0.16, outY: 0 },
          { x: 1, y: 1, inX: 0.12, inY: -0.28 },
          { x: 0, y: 1, inX: -0.12, inY: -0.28 },
        ],
        closed: Boolean(payload.closed ?? true),
        fill: String(payload.fill ?? '#6366F1'),
        stroke: String(payload.stroke ?? '#4F46E5'),
        strokeWidth: Number(payload.strokeWidth ?? 2),
        strokeOpacity: Number(payload.strokeOpacity ?? 1),
        gradient: payload.gradient === undefined ? undefined : structuredClone(payload.gradient) as Extract<DesignElement, { type: 'vector' }>['gradient'],
      };
    }
    if (type === 'layout') {
      return {
        ...base,
        type: 'layout',
        direction: payload.direction === 'horizontal' ? 'horizontal' : 'vertical',
        padding: layoutPaddingFromPayload(payload.padding),
        gap: Math.max(0, Number(payload.gap ?? 12)),
        justify: ['start', 'center', 'end', 'space-between'].includes(String(payload.justify)) ? String(payload.justify) as 'start' | 'center' | 'end' | 'space-between' : 'start',
        align: ['start', 'center', 'end', 'stretch'].includes(String(payload.align)) ? String(payload.align) as 'start' | 'center' | 'end' | 'stretch' : 'start',
        children: Array.isArray(payload.children) ? normalizeLayoutChildren(payload.children as LayoutChildInput[]) : [],
        fill: String(payload.fill ?? '#FFFFFF'),
        fillOpacity: Number(payload.fillOpacity ?? 0),
        stroke: String(payload.stroke ?? '#64748B'),
        strokeWidth: Number(payload.strokeWidth ?? 1),
        strokeOpacity: Number(payload.strokeOpacity ?? 0),
      };
    }
    if (type === 'rectangle' || type === 'ellipse' || type === 'line') {
      return {
        ...base,
        type,
        fill: String(payload.fill ?? (type === 'line' ? '#111827' : '#6366F1')),
        stroke: String(payload.stroke ?? (type === 'line' ? '#111827' : '#4F46E5')),
        strokeWidth: Number(payload.strokeWidth ?? (type === 'line' ? 4 : 0)),
        radius: Number(payload.radius ?? 0),
        gradient: payload.gradient === undefined ? undefined : structuredClone(payload.gradient) as Extract<DesignElement, { type: 'rectangle' }>['gradient'],
        strokeOpacity: Number(payload.strokeOpacity ?? 1),
      };
    }
    throw new Error(`Unsupported element type: ${type}`);
  }

  private updateElement(id: string, patch: ElementPatch): DesignElement {
    if (!Object.keys(patch).some((key) => ELEMENT_PATCH_KEYS.has(key))) {
      throw new Error('Invalid command payload: patch does not contain any semantic element fields');
    }
    const index = this.document.elements.findIndex((element) => element.id === id);
    if (index < 0) throw new Error(`Element not found: ${id}`);
    const previous = this.document.elements[index];
    const next = patchElement(previous, patch);
    // Only fields that actually change count as overrides — canvas drags carry a full
    // position/size/rotation patch even when only x/y moved.
    const previousRecord = previous as unknown as Record<string, unknown>;
    const changedPatch: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(patch as Record<string, unknown>)) {
      const current = previousRecord[key];
      if (typeof value === 'number' && typeof current === 'number') {
        if (Math.abs(value - current) > 0.51) changedPatch[key] = value;
      } else if (JSON.stringify(value ?? null) !== JSON.stringify(current ?? null)) {
        changedPatch[key] = value;
      }
    }
    markComponentOverrides(next, changedPatch);
    unlinkTokenReferencesForPatch(next, patch as Record<string, unknown>, this.document.tokens);
    if (previous.type === 'layout' && next.type === 'layout' && patch.padding !== undefined) {
      next.padding = layoutPaddingFromPayload(patch.padding, previous.padding);
    }
    if (previous.type === 'text' && next.type === 'text') {
      if (typeof patch.content === 'string' && patch.styleRanges === undefined) {
        next.styleRanges = adjustTextStyleRangesForEdit(previous.content, next.content, previous.styleRanges);
      }
      next.styleRanges = normalizeTextStyleRanges(next.content, next.styleRanges);
    }
    const validated = validateDocument({ ...this.document, elements: this.document.elements.map((element, itemIndex) => itemIndex === index ? next : element) });
    const canonicalNext = validated.elements[index];
    if ((canonicalNext.type === 'rectangle' || canonicalNext.type === 'ellipse' || canonicalNext.type === 'line') && canonicalNext.gradient) {
      canonicalNext.gradient = normalizeShapeGradient(canonicalNext.gradient);
    }
    this.document.elements[index] = canonicalNext;
    return cloneElement(canonicalNext);
  }

  private requireToken(id: string) {
    const token = this.document.tokens.find((item) => item.id === id);
    if (!token) throw new Error(`Design token not found: ${id}`);
    return token;
  }

  private requireComponent(id: string) {
    const component = this.document.components.find((item) => item.id === id);
    if (!component) throw new Error(`Component not found: ${id}`);
    return component;
  }

  private requireLayout(id: string): LayoutElement {
    const element = this.requireElement(id);
    if (element.type !== 'layout') throw new Error(`Auto layout command requires a layout element: ${id}`);
    return element;
  }

  private requireElement(id: string): DesignElement {
    const element = this.document.elements.find((item) => item.id === id);
    if (!element) throw new Error(`Element not found: ${id}`);
    return element;
  }

  private pushHistory(label: string, snapshotDocument = cloneDocument(this.document)): void {
    this.undoStack.push({ document: snapshotDocument, label });
    if (this.undoStack.length > HISTORY_LIMIT) this.undoStack.shift();
  }

  private bumpRevision(): void {
    this.document.revision += 1;
    this.document.updatedAt = new Date().toISOString();
  }

  private emit(): void {
    const snapshot = this.getDocument();
    for (const listener of this.listeners) listener(snapshot);
  }
}
