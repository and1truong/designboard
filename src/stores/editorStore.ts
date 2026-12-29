import { create } from 'zustand';
import { EditorCore, type CommandResult, type EditorCommand, type TransactionResult } from '../editor/core/EditorCore';
import {
  cloneDocument,
  createId,
  createStarterDocument,
  parseDocument,
  serializeDocument,
  getActivePageId,
  getPageElements,
  type DesignAsset,
  type DesignDocument,
  type DesignElement,
} from '../editor/models/document';
import type { FabricRenderer } from '../editor/renderer/FabricRenderer';
import { exportService, type ExportFormat } from '../editor/services/ExportService';
import { cloudDocumentFingerprint, cloudService, type CloudDesignSummary, type CloudUser } from '../editor/services/CloudService';
import { storageService } from '../editor/services/StorageService';
import type { TemplateId, TemplateVariables } from '../editor/templates';

export type EditorTool = 'select' | 'text' | 'rectangle' | 'ellipse' | 'line';

type SaveState = 'saved' | 'saving' | 'dirty' | 'error';

interface EditorState {
  document: DesignDocument;
  selectedIds: string[];
  activeTool: EditorTool;
  zoom: number;
  hydrated: boolean;
  saveState: SaveState;
  clipboard: DesignElement[];
  cloudUser?: CloudUser;
  cloudDesigns: CloudDesignSummary[];
  cloudError?: string;
  cloudAutoSync: boolean;
  canUndo: boolean;
  canRedo: boolean;
  initialize: () => Promise<void>;
  registerRenderer: (renderer: FabricRenderer | undefined) => void;
  execute: (command: EditorCommand) => CommandResult;
  transaction: (name: string, commands: EditorCommand[], dryRun?: boolean) => TransactionResult;
  undo: () => void;
  redo: () => void;
  setActiveTool: (tool: EditorTool) => void;
  setSelectedIds: (ids: string[]) => void;
  selectElements: (ids: string[]) => void;
  setZoom: (zoom: number) => void;
  insertAt: (point: { x: number; y: number }) => void;
  commitObject: (id: string, patch: Record<string, unknown>) => void;
  commitObjects: (commits: Array<{ id: string; patch: Record<string, unknown> }>) => void;
  updateElement: (id: string, patch: Record<string, unknown>) => void;
  updateSelected: (patch: Record<string, unknown>) => void;
  deleteSelected: () => void;
  duplicateSelected: () => void;
  groupSelected: () => void;
  ungroupSelected: () => void;
  copySelected: () => void;
  pasteClipboard: () => void;
  reorderSelected: (direction: 'forward' | 'backward') => void;
  centerSelected: (axis: 'horizontal' | 'vertical' | 'both') => void;
  importImage: (file: File) => Promise<void>;
  insertAsset: (assetId: string) => void;
  newDocument: (width?: number, height?: number) => void;
  applyTemplate: (template: TemplateId, variables?: TemplateVariables) => void;
  generateDesign: (prompt: string, width?: number, height?: number) => CommandResult;
  openDocumentJson: (json: string) => boolean;
  downloadDocument: () => void;
  saveLocal: () => Promise<void>;
  exportDesign: (format: ExportFormat, multiplier?: number) => Promise<void>;
  renderPreview: (width?: number) => Promise<string>;
  cloudSignup: (email: string, password: string, name: string) => Promise<boolean>;
  cloudLogin: (email: string, password: string) => Promise<boolean>;
  cloudLogout: () => Promise<void>;
  refreshCloudDesigns: () => Promise<void>;
  saveCloud: () => Promise<boolean>;
  loadCloudDesign: (id: string) => Promise<boolean>;
  deleteCloudDesign: (id: string) => Promise<boolean>;
  setCloudAutoSync: (enabled: boolean) => void;
  validateDesign: () => ReturnType<EditorCore['validate']>;
  inspect: () => ReturnType<EditorCore['inspect']>;
}

const core = new EditorCore(createStarterDocument());
let renderer: FabricRenderer | undefined;
let autosaveTimer: number | undefined;
let initializationStarted = false;

function revisionFlags() {
  return { canUndo: core.canUndo(), canRedo: core.canRedo() };
}


function cloudFingerprintStorageKey(userId: string, documentId: string): string {
  return `wriven.cloudFingerprint.${userId}.${documentId}`;
}

function storedCloudFingerprint(userId: string, documentId: string): string | null {
  try {
    return window.localStorage.getItem(cloudFingerprintStorageKey(userId, documentId));
  } catch {
    return null;
  }
}

function markCloudDocumentSynced(userId: string, document: DesignDocument): void {
  try {
    window.localStorage.setItem(cloudFingerprintStorageKey(userId, document.id), cloudDocumentFingerprint(document));
  } catch {
    // Fingerprint persistence is an optimization; cloud sync still works without it.
  }
}

function scheduleAutosave(document: DesignDocument) {
  useEditorStore.setState({ saveState: 'dirty' });
  if (autosaveTimer !== undefined) window.clearTimeout(autosaveTimer);
  autosaveTimer = window.setTimeout(() => {
    useEditorStore.setState({ saveState: 'saving' });
    storageService.save(document)
      .then(() => {
        useEditorStore.setState({ saveState: 'saved' });
        const state = useEditorStore.getState();
        const cloudUser = state.cloudUser;
        if (cloudUser && state.cloudAutoSync) {
          const fingerprint = cloudDocumentFingerprint(document);
          if (storedCloudFingerprint(cloudUser.id, document.id) !== fingerprint) {
            void cloudService.saveDesign(document)
              .then(() => markCloudDocumentSynced(cloudUser.id, document))
              .catch(() => undefined);
          }
        }
      })
      .catch(() => useEditorStore.setState({ saveState: 'error' }));
  }, 1000);
}

function download(filename: string, text: string, type = 'application/json') {
  const blob = new Blob([text], { type });
  const url = URL.createObjectURL(blob);
  const anchor = window.document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

function imageDimensions(dataUrl: string): Promise<{ width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve({ width: image.naturalWidth, height: image.naturalHeight });
    image.onerror = () => reject(new Error('Could not decode image'));
    image.src = dataUrl;
  });
}

function expandIdsToGroups(document: DesignDocument, ids: string[]): string[] {
  const selected = new Set(ids);
  const groupIds = new Set(document.elements.filter((element) => selected.has(element.id) && element.groupId).map((element) => element.groupId as string));
  if (!groupIds.size) return ids;
  const expanded = new Set(ids);
  for (const element of document.elements) {
    if (element.groupId && groupIds.has(element.groupId)) expanded.add(element.id);
  }
  return document.elements.filter((element) => expanded.has(element.id)).map((element) => element.id);
}

function copiesWithRemappedGroups(elements: DesignElement[], offsetX: number, offsetY: number, targetPageId?: string): Array<{ copy: DesignElement; sourceId: string }> {
  const groupCounts = new Map<string, number>();
  for (const element of elements) {
    if (element.groupId) groupCounts.set(element.groupId, (groupCounts.get(element.groupId) ?? 0) + 1);
  }
  const groupMap = new Map<string, string>();
  return elements.map((element) => {
    const copy = structuredClone(element);
    const sourceId = element.id;
    copy.id = createId(element.type);
    copy.x += offsetX;
    copy.y += offsetY;
    copy.locked = false;
    if (targetPageId) copy.pageId = targetPageId;
    if (element.groupId && (groupCounts.get(element.groupId) ?? 0) > 1) {
      if (!groupMap.has(element.groupId)) groupMap.set(element.groupId, createId('group'));
      copy.groupId = groupMap.get(element.groupId);
    } else {
      delete copy.groupId;
    }
    return { copy, sourceId };
  });
}

export const useEditorStore = create<EditorState>((set, get) => ({
  document: core.getDocument(),
  selectedIds: [],
  activeTool: 'select',
  zoom: 0.65,
  hydrated: false,
  saveState: 'saved',
  clipboard: [],
  cloudUser: undefined,
  cloudDesigns: [],
  cloudError: undefined,
  cloudAutoSync: typeof window !== 'undefined' && window.localStorage.getItem('wriven.cloudAutoSync') === 'true',
  ...revisionFlags(),

  initialize: async () => {
    if (initializationStarted) return;
    initializationStarted = true;
    try {
      const designs = await storageService.list();
      if (designs[0]) {
        const stored = await storageService.load(designs[0].id);
        if (stored) core.replaceDocument(stored, 'storage.restore');
      }
    } catch (error) {
      console.warn('Could not restore local design', error);
    } finally {
      set({ hydrated: true, document: core.getDocument(), ...revisionFlags() });
      try {
        const user = await cloudService.me();
        const designs = await cloudService.listDesigns();
        set({ cloudUser: user, cloudDesigns: designs, cloudError: undefined });
      } catch {
        set({ cloudUser: undefined, cloudDesigns: [] });
      }
    }
  },

  registerRenderer: (nextRenderer) => {
    renderer = nextRenderer;
    if (renderer) {
      void renderer.sync(get().document, get().selectedIds);
      renderer.fit(get().document.width, get().document.height);
    }
  },

  execute: (command) => core.execute(command),
  transaction: (name, commands, dryRun = false) => core.transaction(name, commands, dryRun),

  undo: () => {
    core.undo();
    set(revisionFlags());
  },
  redo: () => {
    core.redo();
    set(revisionFlags());
  },
  setActiveTool: (tool) => set({ activeTool: tool }),
  setSelectedIds: (ids) => set({ selectedIds: ids }),
  selectElements: (ids) => {
    const expanded = expandIdsToGroups(get().document, ids);
    set({ selectedIds: expanded });
    void renderer?.sync(get().document, expanded);
  },
  setZoom: (zoom) => set({ zoom }),

  insertAt: (point) => {
    const tool = get().activeTool;
    if (tool === 'select') return;
    const defaults: Record<Exclude<EditorTool, 'select'>, Record<string, unknown>> = {
      text: { width: 360, height: 72, content: 'Double-click to edit', fontSize: 42, fontWeight: 600, role: 'body' },
      rectangle: { width: 260, height: 180, fill: '#6366F1', stroke: '#4F46E5', strokeWidth: 0, radius: 12, role: 'decoration' },
      ellipse: { width: 220, height: 220, fill: '#F59E0B', stroke: '#D97706', strokeWidth: 0, role: 'decoration' },
      line: { width: 260, height: 1, fill: '#111827', stroke: '#111827', strokeWidth: 5, role: 'decoration' },
    };
    const size = defaults[tool];
    const width = Number(size.width);
    const height = Number(size.height);
    const id = createId(tool);
    const result = core.execute({
      type: 'element.create',
      payload: {
        ...size,
        id,
        type: tool,
        x: Math.round(point.x - width / 2),
        y: Math.round(point.y - height / 2),
      },
    });
    if (result.ok) {
      set({ activeTool: 'select' });
      get().selectElements([id]);
    }
  },

  commitObject: (id, patch) => {
    const result = core.execute({ type: 'element.update', payload: { id, ...patch } });
    if (!result.ok) console.warn(result.error);
  },

  commitObjects: (commits) => {
    if (!commits.length) return;
    if (commits.length === 1) {
      get().commitObject(commits[0].id, commits[0].patch);
      return;
    }
    const result = core.transaction('Transform selection', commits.map(({ id, patch }) => ({
      type: 'element.update',
      payload: { id, ...patch },
    })));
    if (!result.ok) console.warn(result.error);
  },

  updateElement: (id, patch) => {
    const result = core.execute({ type: 'element.update', payload: { id, ...patch } });
    if (!result.ok) console.warn(result.error);
  },

  updateSelected: (patch) => {
    const ids = get().selectedIds;
    if (!ids.length) return;
    core.transaction('Update selected elements', ids.map((id) => ({
      type: 'element.update',
      payload: { id, ...patch },
    })));
  },

  deleteSelected: () => {
    const ids = get().selectedIds;
    if (!ids.length) return;
    core.transaction('Delete selection', ids.map((id) => ({ type: 'element.delete', payload: { id } })));
    set({ selectedIds: [] });
  },

  duplicateSelected: () => {
    const ids = new Set(get().selectedIds);
    if (!ids.size) return;
    const sources = get().document.elements.filter((element) => ids.has(element.id));
    const copies = copiesWithRemappedGroups(sources, 24, 24);
    const result = core.transaction('Duplicate selection', copies.map(({ copy }) => ({
      type: 'element.create',
      payload: copy as unknown as Record<string, unknown>,
    })));
    if (result.ok) get().selectElements(copies.map(({ copy }) => copy.id));
  },

  groupSelected: () => {
    const ids = get().selectedIds;
    if (ids.length < 2) return;
    const result = core.execute({ type: 'element.group', payload: { ids } });
    if (!result.ok) console.warn(result.error);
  },

  ungroupSelected: () => {
    const ids = get().selectedIds;
    if (!ids.length) return;
    const result = core.execute({ type: 'element.ungroup', payload: { ids } });
    if (!result.ok) console.warn(result.error);
  },

  copySelected: () => {
    const selected = new Set(get().selectedIds);
    const clipboard = get().document.elements.filter((element) => selected.has(element.id)).map((element) => structuredClone(element));
    set({ clipboard });
  },

  pasteClipboard: () => {
    const clipboard = get().clipboard;
    if (!clipboard.length) return;
    const copies = copiesWithRemappedGroups(clipboard, 28, 28, getActivePageId(get().document));
    const commands = copies.map(({ copy }) => ({ type: 'element.create', payload: copy as unknown as Record<string, unknown> }));
    core.transaction('Paste selection', commands);
    get().selectElements(copies.map(({ copy }) => copy.id));
  },

  reorderSelected: (direction) => {
    const ids = get().selectedIds;
    if (!ids.length) return;
    core.transaction('Reorder selection', ids.map((id) => ({
      type: direction === 'forward' ? 'layer.forward' : 'layer.backward',
      payload: { id },
    })));
  },

  centerSelected: (axis) => {
    const ids = get().selectedIds;
    if (!ids.length) return;
    core.transaction('Center selection', ids.map((id) => ({ type: 'layout.center', payload: { id, axis } })));
  },

  importImage: async (file) => {
    const dataUrl = await readFileAsDataUrl(file);
    const dimensions = await imageDimensions(dataUrl);
    const doc = get().document;
    const maxWidth = doc.width * 0.72;
    const scale = Math.min(1, maxWidth / dimensions.width);
    const width = Math.round(dimensions.width * scale);
    const height = Math.round(dimensions.height * scale);
    const asset: DesignAsset = {
      id: createId('asset'),
      name: file.name,
      mimeType: file.type,
      dataUrl,
      width: dimensions.width,
      height: dimensions.height,
    };
    const elementId = createId('image');
    const result = core.transaction('Import image', [
      { type: 'asset.import', payload: { asset } },
      {
        type: 'element.create',
        payload: {
          id: elementId,
          type: 'image',
          assetId: asset.id,
          x: Math.round((doc.width - width) / 2),
          y: Math.round((doc.height - height) / 2),
          width,
          height,
          name: file.name,
          role: 'image',
        },
      },
    ]);
    if (result.ok) {
      set({ activeTool: 'select' });
      get().selectElements([elementId]);
    }
  },

  insertAsset: (assetId) => {
    const document = get().document;
    const asset = document.assets.find((item) => item.id === assetId);
    if (!asset) return;
    const maxWidth = document.width * 0.72;
    const sourceWidth = asset.width ?? 400;
    const sourceHeight = asset.height ?? 300;
    const scale = Math.min(1, maxWidth / sourceWidth);
    const width = Math.round(sourceWidth * scale);
    const height = Math.round(sourceHeight * scale);
    const elementId = createId('image');
    const result = core.execute({
      type: 'element.create',
      payload: {
        id: elementId,
        type: 'image',
        assetId,
        x: Math.round((document.width - width) / 2),
        y: Math.round((document.height - height) / 2),
        width,
        height,
        name: asset.name,
        role: 'image',
      },
    });
    if (result.ok) get().selectElements([elementId]);
  },

  newDocument: (width = 1080, height = 1080) => {
    core.execute({ type: 'document.create', payload: { width, height, name: 'Untitled Design' } });
    set({ selectedIds: [], activeTool: 'select' });
    renderer?.fit(width, height);
  },

  applyTemplate: (template, variables = {}) => {
    const current = get().document;
    core.execute({ type: 'template.apply', payload: { template, width: current.width, height: current.height, variables } });
    const document = get().document;
    set({ selectedIds: [], activeTool: 'select' });
    renderer?.fit(document.width, document.height);
  },

  generateDesign: (prompt, width, height) => {
    const result = core.execute({ type: 'design.generate', payload: { prompt, width, height } });
    if (result.ok) {
      const document = get().document;
      set({ selectedIds: [], activeTool: 'select' });
      renderer?.fit(document.width, document.height);
    }
    return result;
  },

  openDocumentJson: (json) => {
    try {
      const document = parseDocument(json);
      core.replaceDocument(document, 'document.open');
      set({ selectedIds: [], activeTool: 'select' });
      renderer?.fit(document.width, document.height);
      return true;
    } catch (error) {
      console.error(error);
      return false;
    }
  },

  downloadDocument: () => {
    const document = get().document;
    download(`${document.name.replace(/[^a-z0-9-_]+/gi, '-').toLowerCase() || 'wriven-design'}.design.json`, serializeDocument(document));
  },

  saveLocal: async () => {
    set({ saveState: 'saving' });
    try {
      await storageService.save(get().document);
      set({ saveState: 'saved' });
    } catch {
      set({ saveState: 'error' });
    }
  },

  exportDesign: async (format, multiplier = 1) => {
    await exportService.exportFile(get().document, format, multiplier);
  },

  renderPreview: async (width = 768) => {
    const document = get().document;
    return exportService.render(document, 'png', width / document.width);
  },

  cloudSignup: async (email, password, name) => {
    try {
      const user = await cloudService.signup(email, password, name);
      const designs = await cloudService.listDesigns();
      set({ cloudUser: user, cloudDesigns: designs, cloudError: undefined });
      return true;
    } catch (error) {
      set({ cloudError: error instanceof Error ? error.message : String(error) });
      return false;
    }
  },
  cloudLogin: async (email, password) => {
    try {
      const user = await cloudService.login(email, password);
      const designs = await cloudService.listDesigns();
      set({ cloudUser: user, cloudDesigns: designs, cloudError: undefined });
      return true;
    } catch (error) {
      set({ cloudError: error instanceof Error ? error.message : String(error) });
      return false;
    }
  },
  cloudLogout: async () => {
    try {
      await cloudService.logout();
    } finally {
      set({ cloudUser: undefined, cloudDesigns: [], cloudError: undefined });
    }
  },
  refreshCloudDesigns: async () => {
    if (!get().cloudUser) return;
    try {
      const designs = await cloudService.listDesigns();
      set({ cloudDesigns: designs, cloudError: undefined });
    } catch (error) {
      set({ cloudError: error instanceof Error ? error.message : String(error) });
    }
  },
  saveCloud: async () => {
    if (!get().cloudUser) return false;
    try {
      const document = get().document;
      const user = get().cloudUser;
      await cloudService.saveDesign(document);
      if (user) markCloudDocumentSynced(user.id, document);
      await get().refreshCloudDesigns();
      set({ cloudError: undefined });
      return true;
    } catch (error) {
      set({ cloudError: error instanceof Error ? error.message : String(error) });
      return false;
    }
  },
  loadCloudDesign: async (id) => {
    try {
      const document = await cloudService.loadDesign(id);
      core.replaceDocument(document, 'cloud.load');
      await storageService.save(document).catch(() => undefined);
      set({ selectedIds: [], activeTool: 'select', cloudError: undefined });
      renderer?.fit(document.width, document.height);
      return true;
    } catch (error) {
      set({ cloudError: error instanceof Error ? error.message : String(error) });
      return false;
    }
  },
  deleteCloudDesign: async (id) => {
    try {
      await cloudService.deleteDesign(id);
      await get().refreshCloudDesigns();
      set({ cloudError: undefined });
      return true;
    } catch (error) {
      set({ cloudError: error instanceof Error ? error.message : String(error) });
      return false;
    }
  },

  setCloudAutoSync: (enabled) => {
    if (typeof window !== 'undefined') window.localStorage.setItem('wriven.cloudAutoSync', String(enabled));
    set({ cloudAutoSync: enabled });
    if (enabled && get().cloudUser) void get().saveCloud();
  },

  validateDesign: () => core.validate(),
  inspect: () => core.inspect(),
}));

core.subscribe((document) => {
  const state = useEditorStore.getState();
  const activeIds = new Set(getPageElements(document).map((element) => element.id));
  const selectedIds = state.selectedIds.filter((id) => activeIds.has(id));
  useEditorStore.setState({ document, selectedIds, ...revisionFlags() });
  void renderer?.sync(document, selectedIds);
  scheduleAutosave(document);
});

export function getEditorCore(): EditorCore {
  return core;
}

export function getSerializableDocument(): string {
  return serializeDocument(cloneDocument(useEditorStore.getState().document));
}
