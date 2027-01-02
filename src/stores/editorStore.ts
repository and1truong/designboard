import { create } from 'zustand';
import { EditorCore, type CommandResult, type EditorCommand, type TransactionResult } from '../editor/core/EditorCore';
import {
  cloneDocument,
  createId, createUniqueId,
  assertDocumentComplexity,
  createStarterDocument,
  parseDocument,
  serializeDocument,
  validateDocument,
  getActivePageId,
  getPageElements,
  getPageFrame,
  type DesignAsset,
  type DesignDocument,
  type DesignElement,
} from '../editor/models/document';
import { remapComponentInstanceIds } from '../editor/models/components';
import { layoutDropSlot, layoutForChild } from '../editor/models/autoLayout';
import type { FabricRenderer } from '../editor/renderer/FabricRenderer';
import type { RichTextStyle } from '../editor/models/textStyles';
import type { ExportFormat } from '../editor/services/ExportService';
import { getActivePresenceClient } from '../editor/services/presenceClient';
import { cloudDocumentFingerprint, cloudService, type CloudBillingStatus, type CloudComment, type CloudDesignSummary, type CloudPresence, type CloudShare, type CloudShareRole, type CloudUser, type CloudWorkspace, type SharedDesignPayload } from '../editor/services/CloudService';
import { CloudAutosaveQueue, formatCloudSyncError, mergeCloudDesignSummary } from '../editor/services/cloudSync';
import { storageService } from '../editor/services/StorageService';
import type { TemplateId, TemplateVariables } from '../editor/templates';


function stableSerializePatchValue(value: unknown): string {
  return JSON.stringify(value ?? null);
}

export type EditorTool = 'select' | 'text' | 'rectangle' | 'ellipse' | 'line' | 'vector' | 'layout';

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
  cloudBilling?: CloudBillingStatus;
  cloudWorkspaces: CloudWorkspace[];
  cloudWorkspaceId: string | null;
  livePresences: Record<string, import('../editor/services/presenceClient').PresenceUserState>;
  upsertLivePresence: (user: import('../editor/services/presenceClient').PresenceUserState) => void;
  removeLivePresence: (clientId: string) => void;
  clearLivePresences: () => void;
  applyRemoteOp: (command: unknown) => void;
  applyRemoteTransaction: (name: unknown, commands: unknown[]) => void;
  noteServerState: (state: { revision: number; hash: string }) => void;
  requestRealtimeResync: () => void;
  applySyncState: (state: { document: unknown; revision: number; hash: string }) => void;
  realtimeDiverged?: boolean;
  realtimeResyncing?: boolean;
  cloudError?: string;
  cloudAutoSync: boolean;
  cloudShares: CloudShare[];
  sharedToken?: string;
  sharedRole?: CloudShareRole;
  sharedServerRevision?: number;
  sharedUpdatedAt?: string;
  sharedBaseFingerprint?: string;
  sharedComments: CloudComment[];
  sharedPresence: CloudPresence[];
  sharedClientId: string;
  sharedGuestName: string;
  sharedConflict?: string;
  canUndo: boolean;
  canRedo: boolean;
  richTextTargetId?: string;
  imagePanModeId?: string;
  maskEditingId?: string;
  initialize: () => Promise<void>;
  registerRenderer: (renderer: FabricRenderer | undefined) => void;
  setRichTextTarget: (id?: string) => void;
  setImagePanMode: (id?: string) => void;
  setMaskEditing: (id?: string) => void;
  formatActiveTextSelection: (style: RichTextStyle) => boolean;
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
  importSvg: (file: File) => Promise<boolean>;
  exportSvg: () => boolean;
  insertAsset: (assetId: string) => void;
  newDocument: (width?: number, height?: number) => void;
  applyTemplate: (template: TemplateId, variables?: TemplateVariables) => void;
  generateDesign: (prompt: string, width?: number, height?: number) => CommandResult;
  openDocumentJson: (json: string) => boolean;
  downloadDocument: () => void;
  saveLocal: () => Promise<void>;
  exportDesign: (format: ExportFormat, multiplier?: number, pageId?: string) => Promise<void>;
  exportPagesZip: (format: ExportFormat, multiplier?: number, pageIds?: string[]) => Promise<void>;
  renderPreview: (width?: number, pageId?: string) => Promise<string>;
  playAnimation: (ids?: string[]) => number;
  stopAnimation: () => void;
  exportAnimationWebm: () => Promise<boolean>;
  cloudSignup: (email: string, password: string, name: string) => Promise<boolean>;
  cloudLogin: (email: string, password: string) => Promise<boolean>;
  cloudLogout: () => Promise<void>;
  refreshCloudDesigns: () => Promise<void>;
  refreshBilling: () => Promise<void>;
  refreshWorkspaces: () => Promise<void>;
  selectCloudWorkspace: (workspaceId: string | null) => void;
  createWorkspace: (name: string) => Promise<boolean>;
  importWorkspaceBackup: (backup: unknown, name?: string) => Promise<boolean>;
  renameWorkspace: (workspaceId: string, name: string) => Promise<boolean>;
  transferWorkspaceOwnership: (workspaceId: string, userId: string) => Promise<boolean>;
  updateWorkspaceMemberRole: (workspaceId: string, userId: string, role: 'editor' | 'viewer') => Promise<boolean>;
  exportWorkspaceBackup: (workspaceId: string) => Promise<Record<string, unknown> | undefined>;
  deleteWorkspace: (workspaceId: string, confirmation: string) => Promise<boolean>;
  createWorkspaceInvite: (workspaceId: string, email: string, role: 'editor' | 'viewer') => Promise<string | undefined>;
  acceptWorkspaceInvite: (token: string) => Promise<boolean>;
  openBillingCheckout: () => Promise<boolean>;
  openBillingPortal: () => Promise<boolean>;
  saveCloud: () => Promise<boolean>;
  loadCloudDesign: (id: string) => Promise<boolean>;
  deleteCloudDesign: (id: string) => Promise<boolean>;
  setCloudAutoSync: (enabled: boolean) => void;
  createShareLink: (role: CloudShareRole) => Promise<string | undefined>;
  refreshShareLinks: () => Promise<void>;
  revokeShareLink: (token: string) => Promise<boolean>;
  loadSharedDesign: (token: string) => Promise<boolean>;
  refreshSharedSession: () => Promise<void>;
  syncSharedNow: () => Promise<boolean>;
  addSharedComment: (body: string, elementId?: string) => Promise<boolean>;
  setSharedCommentResolved: (commentId: string, resolved: boolean) => Promise<boolean>;
  reloadSharedDocument: () => Promise<boolean>;
  overwriteSharedDocument: () => Promise<boolean>;
  setSharedGuestName: (name: string) => void;
  validateDesign: () => ReturnType<EditorCore['validate']>;
  inspect: () => ReturnType<EditorCore['inspect']>;
  rendererPerformance: () => ReturnType<FabricRenderer['getPerformanceStats']> | undefined;
}

const core = new EditorCore(createStarterDocument());
// #62: every successful local mutating execution — including GUI paths that call
// core.execute directly — is forwarded to the realtime room for cloud designs.
const forwardIfCloud = () => {
  const state = useEditorStore.getState();
  if (!state.cloudUser) return undefined;
  if (!state.cloudDesigns.some((design) => design.id === state.document.id)) return undefined;
  return getActivePresenceClient();
};
core.localOpListener = (command) => {
  forwardIfCloud()?.reportOp(command);
};
core.localTransactionListener = (name, commands) => {
  forwardIfCloud()?.reportTransaction(name, commands);
};
let renderer: FabricRenderer | undefined;
let autosaveTimer: number | undefined;
let initializationStarted = false;
let sharedPollTimer: number | undefined;
let sharedSyncInFlight = false;
let applyingSharedDocument = false;
let lastFittedFrameKey = '';

function fittedFrameKey(document: DesignDocument): string {
  const frame = getPageFrame(document);
  return `${frame.id}:${frame.width}x${frame.height}:${frame.background}`;
}

function fitActivePage(document: DesignDocument): void {
  if (!renderer) return;
  const frame = getPageFrame(document);
  renderer.fit(frame.width, frame.height);
  lastFittedFrameKey = fittedFrameKey(document);
}

const VIEWER_ALLOWED_COMMANDS = new Set([
  'asset.inspect',
  'design.critique',
  'asset.list',
  'document.inspect',
  'document.save',
  'page.select',
  'query.bounds',
  'query.find',
  'query.get',
  'query.list',
  'svg.export',
  'validate.document',
  'validate.layout',
  'validate.overflow',
]);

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

function shareTokenFromUrl(): string | undefined {
  if (typeof window === 'undefined') return undefined;
  return new URLSearchParams(window.location.search).get('share') ?? undefined;
}

function workspaceInviteTokenFromUrl(): string | undefined {
  if (typeof window === 'undefined') return undefined;
  return new URLSearchParams(window.location.search).get('invite') ?? undefined;
}

function persistCloudWorkspaceId(workspaceId: string | null): void {
  if (typeof window === 'undefined') return;
  if (workspaceId) window.localStorage.setItem('wriven.cloudWorkspaceId', workspaceId);
  else window.localStorage.removeItem('wriven.cloudWorkspaceId');
}

function storedCloudWorkspaceId(): string | null {
  if (typeof window === 'undefined') return null;
  return window.localStorage.getItem('wriven.cloudWorkspaceId');
}

function clearWorkspaceInviteFromUrl(): void {
  if (typeof window === 'undefined') return;
  const url = new URL(window.location.href);
  url.searchParams.delete('invite');
  window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
}

function sharedClientId(): string {
  try {
    const key = 'wriven.sharedClientId';
    const existing = window.localStorage.getItem(key);
    if (existing) return existing;
    const created = createId('client');
    window.localStorage.setItem(key, created);
    return created;
  } catch {
    return createId('client');
  }
}

function sharedGuestName(): string {
  try {
    return window.localStorage.getItem('wriven.sharedGuestName') ?? '';
  } catch {
    return '';
  }
}

function sharedContentFingerprint(document: DesignDocument): string {
  const content = structuredClone(document) as DesignDocument & { activePageId?: string };
  delete content.activePageId;
  return cloudDocumentFingerprint(content);
}

function isSharedViewer(): boolean {
  const state = useEditorStore.getState();
  return Boolean(state.sharedToken && state.sharedRole === 'viewer');
}

function readOnlyCommand(command: EditorCommand): CommandResult {
  return { ok: false, command: command.type, error: 'Shared link is view-only' };
}

function replaceWithSharedDocument(payload: SharedDesignPayload): void {
  applyingSharedDocument = true;
  try {
    core.replaceDocument(payload.document, 'shared.sync');
  } finally {
    applyingSharedDocument = false;
  }
  useEditorStore.setState({
    document: core.getDocument(),
    selectedIds: [],
    sharedServerRevision: payload.design.serverRevision,
    sharedUpdatedAt: payload.design.updatedAt,
    sharedBaseFingerprint: sharedContentFingerprint(payload.document),
    sharedComments: payload.comments,
    sharedPresence: payload.presence,
    sharedConflict: undefined,
    ...revisionFlags(),
  });
  void storageService.save(payload.document).catch(() => undefined);
  fitActivePage(payload.document);
}

async function syncSharedDocument(document: DesignDocument): Promise<boolean> {
  const state = useEditorStore.getState();
  if (!state.sharedToken || state.sharedRole !== 'editor' || state.sharedServerRevision === undefined || sharedSyncInFlight) return false;
  sharedSyncInFlight = true;
  try {
    const saved = await cloudService.saveSharedDocument(state.sharedToken, document, state.sharedServerRevision);
    useEditorStore.setState({
      sharedServerRevision: saved.serverRevision,
      sharedUpdatedAt: saved.updatedAt,
      sharedBaseFingerprint: sharedContentFingerprint(document),
      sharedConflict: undefined,
    });
    return true;
  } catch (error) {
    if ((error as { status?: number }).status === 409) {
      useEditorStore.setState({ sharedConflict: 'Document changed on server while you were editing.' });
    } else {
      useEditorStore.setState({ sharedConflict: error instanceof Error ? error.message : String(error) });
    }
    return false;
  } finally {
    sharedSyncInFlight = false;
  }
}

function startSharedPolling(): void {
  if (sharedPollTimer !== undefined) window.clearInterval(sharedPollTimer);
  sharedPollTimer = window.setInterval(() => {
    void useEditorStore.getState().refreshSharedSession();
  }, 3000);
}


const cloudAutosaveQueue = new CloudAutosaveQueue();

function applyCloudSaveSuccess(userId: string, document: DesignDocument, summary: CloudDesignSummary): void {
  const state = useEditorStore.getState();
  const merged = mergeCloudDesignSummary(state.cloudDesigns, summary);
  if (!merged.accepted) return;
  markCloudDocumentSynced(userId, document);
  useEditorStore.setState({ cloudDesigns: merged.designs, cloudError: undefined });
}

async function saveCloudSnapshot(userId: string, document: DesignDocument, workspaceId?: string | null): Promise<CloudDesignSummary> {
  const state = useEditorStore.getState();
  const existingSummary = state.cloudDesigns.find((design) => design.id === document.id);
  const baseRevision = existingSummary?.revision;
  const resolvedWorkspaceId = workspaceId !== undefined
    ? workspaceId
    : existingSummary ? existingSummary.workspaceId ?? null : state.cloudWorkspaceId;
  const summary = await cloudService.saveDesign(document, baseRevision, resolvedWorkspaceId);
  const workspace = resolvedWorkspaceId ? state.cloudWorkspaces.find((item) => item.id === resolvedWorkspaceId) : undefined;
  const enrichedSummary: CloudDesignSummary = {
    ...summary,
    ownerId: summary.ownerId ?? userId,
    workspaceId: summary.workspaceId ?? resolvedWorkspaceId ?? null,
    workspaceName: summary.workspaceName ?? workspace?.name ?? null,
    workspaceRole: summary.workspaceRole ?? workspace?.role,
  };
  applyCloudSaveSuccess(userId, document, enrichedSummary);
  return enrichedSummary;
}

function queueCloudAutosave(userId: string, document: DesignDocument): void {
  const key = `${userId}:${document.id}`;
  void cloudAutosaveQueue.enqueue(
    key,
    async () => {
      await saveCloudSnapshot(userId, document);
    },
    (error) => useEditorStore.setState({ cloudError: formatCloudSyncError(error, 'Cloud auto-sync') }),
  );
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
          // #64: while the realtime room is connected, every mutation is already
          // persisted server-side per-op — REST snapshot autosave would only race the
          // advancing server revision and produce 409 noise. When the socket drops,
          // autosave resumes so local edits made offline still reach the server.
          const realtimeActive = Boolean(getActivePresenceClient()?.connected);
          if (!realtimeActive && storedCloudFingerprint(cloudUser.id, document.id) !== fingerprint) {
            queueCloudAutosave(cloudUser.id, document);
          }
        }
        if (state.sharedToken && state.sharedRole === 'editor' && sharedContentFingerprint(document) !== state.sharedBaseFingerprint) {
          void syncSharedDocument(document);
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

function expandWithLayoutChildren(elements: DesignElement[], document: DesignDocument): DesignElement[] {
  const included = new Set(elements.map((element) => element.id));
  const expanded = [...elements];
  const queue = elements.filter((element) => element.type === 'layout');
  while (queue.length) {
    const layout = queue.shift()!;
    for (const child of layout.children) {
      if (included.has(child.id)) continue;
      const childElement = document.elements.find((element) => element.id === child.id);
      if (!childElement) continue;
      included.add(childElement.id);
      expanded.push(childElement);
      if (childElement.type === 'layout') queue.push(childElement);
    }
  }
  return expanded;
}

function copiesWithRemappedGroups(elements: DesignElement[], offsetX: number, offsetY: number, targetPageId?: string, targetDocument?: DesignDocument): Array<{ copy: DesignElement; sourceId: string }> {
  const groupCounts = new Map<string, number>();
  for (const element of elements) {
    if (element.groupId) groupCounts.set(element.groupId, (groupCounts.get(element.groupId) ?? 0) + 1);
  }
  const groupMap = new Map<string, string>();
  const takenElementIds = new Set(targetDocument?.elements.map((element) => element.id) ?? []);
  const takenGroupIds = new Set(targetDocument?.elements.flatMap((element) => element.groupId ? [element.groupId] : []) ?? []);
  const copies = elements.map((element) => {
    const copy = structuredClone(element);
    const sourceId = element.id;
    copy.id = createUniqueId(element.type, takenElementIds);
    takenElementIds.add(copy.id);
    copy.x += offsetX;
    copy.y += offsetY;
    if (copy.componentOriginX !== undefined) copy.componentOriginX += offsetX;
    if (copy.componentOriginY !== undefined) copy.componentOriginY += offsetY;
    copy.locked = false;
    if (targetPageId) copy.pageId = targetPageId;
    if (element.groupId && (groupCounts.get(element.groupId) ?? 0) > 1) {
      if (!groupMap.has(element.groupId)) {
        const groupId = createUniqueId('group', takenGroupIds);
        takenGroupIds.add(groupId);
        groupMap.set(element.groupId, groupId);
      }
      copy.groupId = groupMap.get(element.groupId);
    } else {
      delete copy.groupId;
    }
    return { copy, sourceId };
  });
  const idMap = new Map(copies.map(({ copy, sourceId }) => [sourceId, copy.id]));
  for (const { copy } of copies) {
    if (copy.type !== 'layout') continue;
    copy.children = copy.children.flatMap((child) => {
      const remapped = idMap.get(child.id);
      return remapped ? [{ ...child, id: remapped }] : [];
    });
  }
  remapComponentInstanceIds(copies.map(({ copy }) => copy));
  return copies;
}

// Realtime divergence detection (#62 follow-up): the server attaches a document
// fingerprint to every op ack/broadcast. Clients compare it against their local copy
// only when quiescent (no unacknowledged local ops and a quiet debounce window), since
// in-flight ops legitimately produce transient mismatches. A persistent mismatch means
// the copies diverged — surfaced as a user-visible state with manual resync rather than
// silently overwriting local work (undo history is local-only by design).
let lastServerState: { revision: number; hash: string } | undefined;
let divergenceTimer: ReturnType<typeof setTimeout> | undefined;

function scheduleDivergenceCheck(set: (partial: Record<string, unknown>) => void, get: () => { document: import('../editor/models/document').DesignDocument }): void {
  if (divergenceTimer !== undefined) clearTimeout(divergenceTimer);
  divergenceTimer = setTimeout(() => {
    divergenceTimer = undefined;
    const client = getActivePresenceClient();
    if (!client?.connected || client.pendingOps > 0 || !lastServerState) return;
    try {
      const localHash = cloudDocumentFingerprint(get().document);
      set({ realtimeDiverged: localHash !== lastServerState!.hash });
    } catch {
      // fingerprint failure is non-fatal; skip the check
    }
  }, 800);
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
  cloudBilling: undefined,
  cloudWorkspaces: [],
  cloudWorkspaceId: storedCloudWorkspaceId(),
  livePresences: {},
  cloudError: undefined,
  cloudAutoSync: typeof window !== 'undefined' && window.localStorage.getItem('wriven.cloudAutoSync') === 'true',
  cloudShares: [],
  sharedComments: [],
  sharedPresence: [],
  sharedClientId: typeof window !== 'undefined' ? sharedClientId() : createId('client'),
  sharedGuestName: typeof window !== 'undefined' ? sharedGuestName() : '',
  ...revisionFlags(),
  richTextTargetId: undefined,
  imagePanModeId: undefined,
  maskEditingId: undefined,

  initialize: async () => {
    if (initializationStarted) return;
    initializationStarted = true;
    const shareToken = shareTokenFromUrl();
    try {
      if (!shareToken) {
        const designs = await storageService.list();
        if (designs[0]) {
          const stored = await storageService.load(designs[0].id);
          if (stored) core.replaceDocument(stored, 'storage.restore');
        }
      }
    } catch (error) {
      console.warn('Could not restore local design', error);
    } finally {
      set({ hydrated: true, document: core.getDocument(), ...revisionFlags() });
      try {
        const user = await cloudService.me();
        const designs = user ? await cloudService.listDesigns() : [];
        const billing = user ? await cloudService.billingStatus().catch(() => undefined) : undefined;
        const workspaces = user ? await cloudService.listWorkspaces().catch(() => undefined) : undefined;
        const selectedWorkspaceId = get().cloudWorkspaceId;
        const validWorkspaceId = user && workspaces && selectedWorkspaceId && workspaces.some((workspace) => workspace.id === selectedWorkspaceId)
          ? selectedWorkspaceId
          : user && workspaces ? null : selectedWorkspaceId;
        if (user && workspaces) persistCloudWorkspaceId(validWorkspaceId);
        set({ cloudUser: user, cloudDesigns: designs, cloudBilling: billing, cloudWorkspaces: workspaces ?? [], cloudWorkspaceId: validWorkspaceId, cloudError: undefined });
        const inviteToken = workspaceInviteTokenFromUrl();
        if (user && inviteToken && await get().acceptWorkspaceInvite(inviteToken)) clearWorkspaceInviteFromUrl();
      } catch {
        set({ cloudUser: undefined, cloudDesigns: [], cloudBilling: undefined, cloudWorkspaces: [] });
      }
      if (shareToken) await get().loadSharedDesign(shareToken);
    }
  },

  registerRenderer: (nextRenderer) => {
    renderer = nextRenderer;
    if (renderer) {
      void renderer.sync(get().document, get().selectedIds);
      fitActivePage(get().document);
    }
  },
  setRichTextTarget: (id) => {
    if (id) set({ richTextTargetId: id });
  },
  setImagePanMode: (id) => set({ imagePanModeId: id }),
  setMaskEditing: (id) => set({ maskEditingId: id, imagePanModeId: undefined }),
  formatActiveTextSelection: (style) => {
    if (!renderer || isSharedViewer()) return false;
    const canvasEditingFocused = document.activeElement instanceof HTMLTextAreaElement;
    if (canvasEditingFocused && renderer.formatTextSelection(style)) return true;
    const selectionBeforeExit = renderer.getTextSelectionSnapshot();
    renderer.finishTextEditing();
    const selection = selectionBeforeExit ?? renderer.getTextSelectionSnapshot();
    if (!selection) return false;
    const element = core.getDocument().elements.find((item) => item.id === selection.id);
    if (element?.type !== 'text' || (selection.content !== undefined && element.content !== selection.content)) return false;
    const result = core.execute({
      type: 'text.format',
      payload: { id: selection.id, start: selection.start, end: selection.end, style },
    });
    return result.ok;
  },

  execute: (command) => {
    if (isSharedViewer() && !VIEWER_ALLOWED_COMMANDS.has(command.type)) return readOnlyCommand(command);
    const result = core.execute(command);
    if (result.ok && ['document.open', 'document.create', 'preset.createDocument', 'preset.addPage', 'preset.duplicatePage'].includes(command.type)) {
      const document = get().document;
      fitActivePage(document);
    }
    return result;
  },
  transaction: (name, commands, dryRun = false) => {
    if (isSharedViewer() && !dryRun) return { ok: false, name, revision: core.revision, results: [], error: 'Shared link is view-only' };
    return core.transaction(name, commands, dryRun);
  },

  undo: () => {
    if (isSharedViewer()) return;
    core.undo();
    set(revisionFlags());
    scheduleDivergenceCheck(set, get);
  },
  redo: () => {
    if (isSharedViewer()) return;
    core.redo();
    set(revisionFlags());
    scheduleDivergenceCheck(set, get);
  },
  setActiveTool: (tool) => set((state) => ({ activeTool: tool, imagePanModeId: tool === 'select' ? state.imagePanModeId : undefined })),
  noteServerState: (serverState) => {
    if (!lastServerState || serverState.revision >= lastServerState.revision) {
      lastServerState = serverState;
    }
    scheduleDivergenceCheck(set, get);
  },
  requestRealtimeResync: () => {
    const client = getActivePresenceClient();
    if (!client?.connected) return;
    set({ realtimeResyncing: true });
    client.requestSync();
  },
  applySyncState: (syncState) => {
    try {
      const document = validateDocument(syncState.document);
      if (document.id !== get().document.id) return; // stale room response
      core.replaceDocument(document, 'realtime.resync');
      lastServerState = { revision: syncState.revision, hash: syncState.hash };
      set({ realtimeDiverged: false, realtimeResyncing: false, selectedIds: [], cloudError: undefined });
      fitActivePage(document);
    } catch {
      set({ realtimeResyncing: false, cloudError: 'Realtime resync failed — reload the cloud design' });
    }
  },
  applyRemoteOp: (command) => {
    if (!command || typeof command !== 'object' || typeof (command as EditorCommand).type !== 'string') return;
    // Remote ops skip the local undo stack by design (#62 evaluation); a failed apply means
    // the local copy diverged — surface it instead of pretending sync.
    const result = core.executeRemote(command as EditorCommand);
    if (!result.ok) {
      set({ cloudError: `Realtime sync diverged: ${result.error ?? 'remote operation failed'} — reload the cloud design to resync` });
    }
  },
  applyRemoteTransaction: (name, commands) => {
    const valid = Array.isArray(commands) && commands.every((cmd) => cmd && typeof cmd === 'object' && typeof (cmd as EditorCommand).type === 'string');
    if (!valid) return;
    const result = core.executeRemoteTransaction(String(name ?? 'transaction'), commands as EditorCommand[]);
    if (!result.ok) {
      set({ cloudError: `Realtime sync diverged: ${result.error ?? 'remote transaction failed'} — reload the cloud design to resync` });
    }
  },
  upsertLivePresence: (user) => set((state) => ({ livePresences: { ...state.livePresences, [user.clientId]: { ...state.livePresences[user.clientId], ...user } } })),
  removeLivePresence: (clientId) => set((state) => {
    const next = { ...state.livePresences };
    delete next[clientId];
    return { livePresences: next };
  }),
  clearLivePresences: () => set({ livePresences: {} }),
  setSelectedIds: (ids) => set((state) => ({
    selectedIds: ids,
    richTextTargetId: state.richTextTargetId && ids.includes(state.richTextTargetId) ? state.richTextTargetId : undefined,
    imagePanModeId: state.imagePanModeId && ids.includes(state.imagePanModeId) ? state.imagePanModeId : undefined,
    maskEditingId: state.maskEditingId && ids.includes(state.maskEditingId) ? state.maskEditingId : undefined,
  })),
  selectElements: (ids) => {
    const expanded = expandIdsToGroups(get().document, ids);
    set({ selectedIds: expanded });
    if (!renderer?.selectObjects(expanded)) void renderer?.sync(get().document, expanded);
  },
  setZoom: (zoom) => set({ zoom }),

  insertAt: (point) => {
    if (isSharedViewer()) return;
    const tool = get().activeTool;
    if (tool === 'select') return;
    const defaults: Record<Exclude<EditorTool, 'select'>, Record<string, unknown>> = {
      text: { width: 360, height: 72, content: 'Double-click to edit', fontSize: 42, fontWeight: 600, role: 'body' },
      rectangle: { width: 260, height: 180, fill: '#6366F1', stroke: '#4F46E5', strokeWidth: 0, radius: 12, role: 'decoration' },
      ellipse: { width: 220, height: 220, fill: '#F59E0B', stroke: '#D97706', strokeWidth: 0, role: 'decoration' },
      line: { width: 260, height: 1, fill: '#111827', stroke: '#111827', strokeWidth: 5, role: 'decoration' },
      vector: { width: 240, height: 180, fill: '#8B5CF6', stroke: '#4F46E5', strokeWidth: 3, closed: true, role: 'decoration' },
      layout: { width: 360, height: 260, direction: 'vertical', padding: 20, gap: 12, fill: '#FFFFFF', fillOpacity: 0, stroke: '#64748B', strokeWidth: 1, strokeOpacity: 0, role: 'decoration' },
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
    if (isSharedViewer()) return;
    const document = core.getDocument();
    const element = document.elements.find((item) => item.id === id);
    const changedKeys = element
      ? Object.keys(patch).filter((key) => {
        const next = patch[key];
        const current = (element as unknown as Record<string, unknown>)[key];
        if (typeof next === 'number' && typeof current === 'number') return Math.abs(next - current) > 0.51;
        return stableSerializePatchValue(next) !== stableSerializePatchValue(current);
      })
      : [];
    const positionOnly = changedKeys.length > 0 && changedKeys.every((key) => key === 'x' || key === 'y');
    if (positionOnly) {
      const layout = layoutForChild(document, id);
      if (layout && element) {
        const centerX = Number(patch.x ?? element.x) + element.width / 2;
        const centerY = Number(patch.y ?? element.y) + element.height / 2;
        const slot = layoutDropSlot(document, layout, id, centerX, centerY);
        if (slot) {
          const selfEntry = layout.children.find((entry) => entry.id === id);
          const entries = layout.children.filter((entry) => entry.id !== id);
          if (selfEntry) entries.splice(slot.index, 0, selfEntry);
          const changed = entries.map((entry) => entry.id).join('\u0000') !== layout.children.map((entry) => entry.id).join('\u0000');
          if (changed) {
            const result = core.execute({ type: 'layout.setChildren', payload: { id: layout.id, children: entries } });
            if (!result.ok) console.warn(result.error);
          }
        }
        return;
      }
    }
    if (!changedKeys.length) return;
    // Fabric drag patches carry rounding noise in width/height/rotation even when the user
    // only moved the object — write back only the keys that actually changed.
    const filteredPatch = Object.fromEntries(changedKeys.map((key) => [key, patch[key]]));
    const result = core.execute({ type: 'element.update', payload: { id, ...filteredPatch } });
    if (!result.ok) console.warn(result.error);
  },

  commitObjects: (commits) => {
    if (isSharedViewer() || !commits.length) return;
    if (commits.length === 1) {
      get().commitObject(commits[0].id, commits[0].patch);
      return;
    }
    const document = core.getDocument();
    const filteredCommits = commits.map(({ id, patch }) => {
      const element = document.elements.find((item) => item.id === id);
      const changedKeys = element
        ? Object.keys(patch).filter((key) => {
          const next = patch[key];
          const current = (element as unknown as Record<string, unknown>)[key];
          if (typeof next === 'number' && typeof current === 'number') return Math.abs(next - current) > 0.51;
          return stableSerializePatchValue(next) !== stableSerializePatchValue(current);
        })
        : Object.keys(patch);
      return { id, patch: Object.fromEntries(changedKeys.map((key) => [key, patch[key]])) };
    }).filter(({ patch }) => Object.keys(patch).length > 0);
    if (!filteredCommits.length) return;
    const result = core.transaction('Transform selection', filteredCommits.map(({ id, patch }) => ({
      type: 'element.update',
      payload: { id, ...patch },
    })));
    if (!result.ok) console.warn(result.error);
  },

  updateElement: (id, patch) => {
    if (isSharedViewer()) return;
    const result = core.execute({ type: 'element.update', payload: { id, ...patch } });
    if (!result.ok) console.warn(result.error);
  },

  updateSelected: (patch) => {
    if (isSharedViewer()) return;
    const ids = get().selectedIds;
    if (!ids.length) return;
    core.transaction('Update selected elements', ids.map((id) => ({
      type: 'element.update',
      payload: { id, ...patch },
    })));
  },

  deleteSelected: () => {
    if (isSharedViewer()) return;
    const ids = get().selectedIds;
    if (!ids.length) return;
    core.transaction('Delete selection', ids.map((id) => ({ type: 'element.delete', payload: { id } })));
    set({ selectedIds: [] });
  },

  duplicateSelected: () => {
    if (isSharedViewer()) return;
    const ids = new Set(get().selectedIds);
    if (!ids.size) return;
    const sources = expandWithLayoutChildren(get().document.elements.filter((element) => ids.has(element.id)), get().document);
    const copies = copiesWithRemappedGroups(sources, 24, 24, undefined, get().document);
    const result = core.transaction('Duplicate selection', copies.map(({ copy }) => ({
      type: 'element.create',
      payload: copy as unknown as Record<string, unknown>,
    })));
    if (result.ok) get().selectElements(copies.map(({ copy }) => copy.id));
  },

  groupSelected: () => {
    if (isSharedViewer()) return;
    const ids = get().selectedIds;
    if (ids.length < 2) return;
    const result = core.execute({ type: 'element.group', payload: { ids } });
    if (!result.ok) console.warn(result.error);
  },

  ungroupSelected: () => {
    if (isSharedViewer()) return;
    const ids = get().selectedIds;
    if (!ids.length) return;
    const result = core.execute({ type: 'element.ungroup', payload: { ids } });
    if (!result.ok) console.warn(result.error);
  },

  copySelected: () => {
    const selected = new Set(get().selectedIds);
    const clipboard = expandWithLayoutChildren(get().document.elements.filter((element) => selected.has(element.id)), get().document).map((element) => structuredClone(element));
    set({ clipboard });
  },

  pasteClipboard: () => {
    if (isSharedViewer()) return;
    const clipboard = get().clipboard;
    if (!clipboard.length) return;
    const copies = copiesWithRemappedGroups(clipboard, 28, 28, getActivePageId(get().document), get().document);
    const commands = copies.map(({ copy }) => ({ type: 'element.create', payload: copy as unknown as Record<string, unknown> }));
    core.transaction('Paste selection', commands);
    get().selectElements(copies.map(({ copy }) => copy.id));
  },

  reorderSelected: (direction) => {
    if (isSharedViewer()) return;
    const ids = get().selectedIds;
    if (!ids.length) return;
    core.transaction('Reorder selection', ids.map((id) => ({
      type: direction === 'forward' ? 'layer.forward' : 'layer.backward',
      payload: { id },
    })));
  },

  centerSelected: (axis) => {
    if (isSharedViewer()) return;
    const ids = get().selectedIds;
    if (!ids.length) return;
    core.transaction('Center selection', ids.map((id) => ({ type: 'layout.center', payload: { id, axis } })));
  },

  importImage: async (file) => {
    if (isSharedViewer()) return;
    const dataUrl = await readFileAsDataUrl(file);
    const dimensions = await imageDimensions(dataUrl);
    const doc = get().document;
    const frame = getPageFrame(doc);
    const maxWidth = frame.width * 0.72;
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
          x: Math.round((frame.width - width) / 2),
          y: Math.round((frame.height - height) / 2),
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

  importSvg: async (file) => {
    if (isSharedViewer()) return false;
    const text = await file.text();
    const result = core.execute<{ elementIds: string[]; warnings: string[] }>({ type: 'svg.import', payload: { svg: text } });
    if (!result.ok) {
      window.alert(result.error ?? 'Không thể nhập SVG này.');
      return false;
    }
    if (result.data?.warnings.length) window.alert(`SVG import warnings:\n${result.data.warnings.join('\n')}`);
    set({ activeTool: 'select' });
    get().selectElements(result.data?.elementIds ?? []);
    return true;
  },

  exportSvg: () => {
    const result = core.execute<{ svg: string; warnings: string[] }>({ type: 'svg.export', payload: {} });
    if (!result.ok || !result.data) {
      window.alert(result.error ?? 'Không thể xuất SVG.');
      return false;
    }
    const document = get().document;
    download(`${document.name.replace(/[^a-z0-9-_]+/gi, '-').toLowerCase() || 'wriven-design'}.svg`, result.data.svg, 'image/svg+xml');
    if (result.data.warnings.length) window.alert(`SVG export warnings:\n${result.data.warnings.join('\n')}`);
    return true;
  },

  insertAsset: (assetId) => {
    if (isSharedViewer()) return;
    const document = get().document;
    const asset = document.assets.find((item) => item.id === assetId);
    if (!asset) return;
    const frame = getPageFrame(document);
    const maxWidth = frame.width * 0.72;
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
        x: Math.round((frame.width - width) / 2),
        y: Math.round((frame.height - height) / 2),
        width,
        height,
        name: asset.name,
        role: 'image',
      },
    });
    if (result.ok) get().selectElements([elementId]);
  },

  newDocument: (width = 1080, height = 1080) => {
    if (isSharedViewer()) return;
    core.execute({ type: 'document.create', payload: { width, height, name: 'Untitled Design' } });
    set({ selectedIds: [], activeTool: 'select' });
    fitActivePage(get().document);
  },

  applyTemplate: (template, variables = {}) => {
    if (isSharedViewer()) return;
    const current = get().document;
    core.execute({ type: 'template.apply', payload: { template, width: current.width, height: current.height, variables } });
    const document = get().document;
    set({ selectedIds: [], activeTool: 'select' });
    fitActivePage(document);
  },

  generateDesign: (prompt, width, height) => {
    if (isSharedViewer()) return { ok: false, command: 'design.generate', error: 'Shared link is view-only' };
    const result = core.execute({ type: 'design.generate', payload: { prompt, width, height } });
    if (result.ok) {
      const document = get().document;
      set({ selectedIds: [], activeTool: 'select' });
      fitActivePage(document);
    }
    return result;
  },

  openDocumentJson: (json) => {
    if (isSharedViewer()) return false;
    try {
      const document = parseDocument(json);
      assertDocumentComplexity(document);
      core.replaceDocument(document, 'document.open');
      set({ selectedIds: [], activeTool: 'select' });
      fitActivePage(document);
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

  exportDesign: async (format, multiplier = 1, pageId) => {
    const { exportService } = await import('../editor/services/ExportService');
    await exportService.exportFile(get().document, format, multiplier, pageId);
  },

  exportPagesZip: async (format, multiplier = 1, pageIds) => {
    const { exportService } = await import('../editor/services/ExportService');
    await exportService.exportPagesZip(get().document, format, multiplier, pageIds);
  },

  renderPreview: async (width = 768, pageId) => {
    const document = get().document;
    const frame = getPageFrame(document, pageId);
    const { exportService } = await import('../editor/services/ExportService');
    return exportService.render(document, 'png', width / frame.width, pageId);
  },

  playAnimation: (ids) => renderer?.playAnimations(ids) ?? 0,
  stopAnimation: () => renderer?.stopAnimations(),
  exportAnimationWebm: async () => {
    try {
      const document = get().document;
      const { exportAnimationWebm, downloadBlob } = await import('../editor/services/AnimationExportService');
      const result = await exportAnimationWebm(document);
      downloadBlob(result.blob, `${document.name.replace(/[^a-z0-9-_]+/gi, '-').toLowerCase() || 'wriven-design'}.webm`);
      return true;
    } catch (error) {
      console.warn(error instanceof Error ? error.message : String(error));
      return false;
    }
  },

  cloudSignup: async (email, password, name) => {
    try {
      const user = await cloudService.signup(email, password, name);
      const designs = await cloudService.listDesigns();
      const billing = await cloudService.billingStatus().catch(() => undefined);
      const workspaces = await cloudService.listWorkspaces().catch(() => []);
      set({ cloudUser: user, cloudDesigns: designs, cloudBilling: billing, cloudWorkspaces: workspaces, cloudError: undefined });
      const inviteToken = workspaceInviteTokenFromUrl();
      if (inviteToken && await get().acceptWorkspaceInvite(inviteToken)) clearWorkspaceInviteFromUrl();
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
      const billing = await cloudService.billingStatus().catch(() => undefined);
      const workspaces = await cloudService.listWorkspaces().catch(() => []);
      set({ cloudUser: user, cloudDesigns: designs, cloudBilling: billing, cloudWorkspaces: workspaces, cloudError: undefined });
      const inviteToken = workspaceInviteTokenFromUrl();
      if (inviteToken && await get().acceptWorkspaceInvite(inviteToken)) clearWorkspaceInviteFromUrl();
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
      persistCloudWorkspaceId(null);
      set({ cloudUser: undefined, cloudDesigns: [], cloudBilling: undefined, cloudWorkspaces: [], cloudWorkspaceId: null, cloudError: undefined });
    }
  },
  refreshCloudDesigns: async () => {
    if (!get().cloudUser) return;
    try {
      const designs = await cloudService.listDesigns();
      set({ cloudDesigns: designs, cloudError: undefined });
      void get().refreshBilling();
    } catch (error) {
      set({ cloudError: error instanceof Error ? error.message : String(error) });
    }
  },
  refreshBilling: async () => {
    if (!get().cloudUser) return;
    try {
      const billing = await cloudService.billingStatus();
      set({ cloudBilling: billing });
    } catch {
      set({ cloudBilling: undefined });
    }
  },
  refreshWorkspaces: async () => {
    if (!get().cloudUser) return;
    try {
      const workspaces = await cloudService.listWorkspaces();
      const selected = get().cloudWorkspaceId;
      const nextWorkspaceId = selected && workspaces.some((workspace) => workspace.id === selected) ? selected : null;
      persistCloudWorkspaceId(nextWorkspaceId);
      set({ cloudWorkspaces: workspaces, cloudWorkspaceId: nextWorkspaceId });
    } catch (error) {
      set({ cloudError: error instanceof Error ? error.message : String(error) });
    }
  },
  selectCloudWorkspace: (workspaceId) => {
    persistCloudWorkspaceId(workspaceId);
    set({ cloudWorkspaceId: workspaceId });
  },
  createWorkspace: async (name) => {
    try {
      const workspace = await cloudService.createWorkspace(name);
      await get().refreshWorkspaces();
      persistCloudWorkspaceId(workspace.id);
      set({ cloudWorkspaceId: workspace.id, cloudError: undefined });
      return true;
    } catch (error) {
      set({ cloudError: error instanceof Error ? error.message : String(error) });
      return false;
    }
  },
  importWorkspaceBackup: async (backup, name) => {
    try {
      const result = await cloudService.importWorkspaceBackup(backup, name);
      await Promise.all([get().refreshWorkspaces(), get().refreshCloudDesigns()]);
      persistCloudWorkspaceId(result.workspace.id);
      set({ cloudWorkspaceId: result.workspace.id, cloudError: undefined });
      return true;
    } catch (error) {
      set({ cloudError: error instanceof Error ? error.message : String(error) });
      return false;
    }
  },
  renameWorkspace: async (workspaceId, name) => {
    try {
      await cloudService.renameWorkspace(workspaceId, name);
      await get().refreshWorkspaces();
      set({ cloudError: undefined });
      return true;
    } catch (error) {
      set({ cloudError: error instanceof Error ? error.message : String(error) });
      return false;
    }
  },
  transferWorkspaceOwnership: async (workspaceId, userId) => {
    try {
      await cloudService.transferWorkspaceOwnership(workspaceId, userId);
      await get().refreshWorkspaces();
      set({ cloudError: undefined });
      return true;
    } catch (error) {
      set({ cloudError: error instanceof Error ? error.message : String(error) });
      return false;
    }
  },
  updateWorkspaceMemberRole: async (workspaceId, userId, role) => {
    try {
      await cloudService.updateWorkspaceMemberRole(workspaceId, userId, role);
      await get().refreshWorkspaces();
      set({ cloudError: undefined });
      return true;
    } catch (error) {
      set({ cloudError: error instanceof Error ? error.message : String(error) });
      return false;
    }
  },
  exportWorkspaceBackup: async (workspaceId) => {
    try {
      const backup = await cloudService.exportWorkspaceBackup(workspaceId);
      set({ cloudError: undefined });
      return backup;
    } catch (error) {
      set({ cloudError: error instanceof Error ? error.message : String(error) });
      return undefined;
    }
  },
  deleteWorkspace: async (workspaceId, confirmation) => {
    try {
      await cloudService.deleteWorkspace(workspaceId, confirmation);
      await Promise.all([get().refreshWorkspaces(), get().refreshCloudDesigns()]);
      set({ cloudError: undefined });
      return true;
    } catch (error) {
      set({ cloudError: error instanceof Error ? error.message : String(error) });
      return false;
    }
  },
  createWorkspaceInvite: async (workspaceId, email, role) => {
    try {
      const invite = await cloudService.createWorkspaceInvite(workspaceId, email, role);
      set({ cloudError: undefined });
      return `${window.location.origin}${window.location.pathname}?invite=${encodeURIComponent(invite.token)}`;
    } catch (error) {
      set({ cloudError: error instanceof Error ? error.message : String(error) });
      return undefined;
    }
  },
  acceptWorkspaceInvite: async (token) => {
    try {
      const workspace = await cloudService.acceptWorkspaceInvite(token);
      await Promise.all([get().refreshWorkspaces(), get().refreshCloudDesigns()]);
      if (workspace) {
        persistCloudWorkspaceId(workspace.id);
        set({ cloudWorkspaceId: workspace.id, cloudError: undefined });
      }
      return true;
    } catch (error) {
      set({ cloudError: error instanceof Error ? error.message : String(error) });
      return false;
    }
  },
  openBillingCheckout: async () => {
    try {
      const url = await cloudService.createBillingCheckout();
      window.location.assign(url);
      return true;
    } catch (error) {
      set({ cloudError: error instanceof Error ? error.message : String(error) });
      return false;
    }
  },
  openBillingPortal: async () => {
    try {
      const url = await cloudService.createBillingPortal();
      window.location.assign(url);
      return true;
    } catch (error) {
      set({ cloudError: error instanceof Error ? error.message : String(error) });
      return false;
    }
  },
  saveCloud: async () => {
    if (!get().cloudUser) return false;
    try {
      const document = get().document;
      const user = get().cloudUser;
      const existingSummary = get().cloudDesigns.find((design) => design.id === document.id);
      const workspaceId = existingSummary ? existingSummary.workspaceId ?? null : get().cloudWorkspaceId;
      if (!user) return false;
      await saveCloudSnapshot(user.id, document, workspaceId);
      set({ cloudError: undefined });
      void get().refreshBilling();
      return true;
    } catch (error) {
      const payload = (error as { payload?: { billing?: CloudBillingStatus } }).payload;
      set({ cloudBilling: payload?.billing ?? get().cloudBilling, cloudError: formatCloudSyncError(error, 'Cloud save') });
      return false;
    }
  },
  loadCloudDesign: async (id) => {
    try {
      const document = await cloudService.loadDesign(id);
      core.replaceDocument(document, 'cloud.load');
      await storageService.save(document).catch(() => undefined);
      const workspaceId = get().cloudDesigns.find((design) => design.id === document.id)?.workspaceId ?? null;
      persistCloudWorkspaceId(workspaceId);
      set({ selectedIds: [], activeTool: 'select', cloudWorkspaceId: workspaceId, cloudError: undefined });
      fitActivePage(document);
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

  createShareLink: async (role) => {
    try {
      await get().refreshCloudDesigns();
      const existing = get().cloudDesigns.some((design) => design.id === get().document.id);
      if (!existing) {
        const saved = await get().saveCloud();
        if (!saved) throw new Error(get().cloudError ?? 'Save current document to cloud first');
      }
      const share = await cloudService.createShare(get().document.id, role);
      await get().refreshShareLinks();
      set({ cloudError: undefined });
      return `${window.location.origin}${window.location.pathname}?share=${encodeURIComponent(share.token)}`;
    } catch (error) {
      set({ cloudError: error instanceof Error ? error.message : String(error) });
      return undefined;
    }
  },
  refreshShareLinks: async () => {
    if (!get().cloudUser) return;
    const currentCloudDesign = get().cloudDesigns.find((design) => design.id === get().document.id);
    if (!currentCloudDesign || (currentCloudDesign.workspaceId && currentCloudDesign.workspaceRole !== 'owner')) {
      set({ cloudShares: [] });
      return;
    }
    try {
      const shares = await cloudService.listShares(get().document.id);
      set({ cloudShares: shares });
    } catch {
      set({ cloudShares: [] });
    }
  },
  revokeShareLink: async (token) => {
    try {
      await cloudService.revokeShare(get().document.id, token);
      await get().refreshShareLinks();
      return true;
    } catch (error) {
      set({ cloudError: error instanceof Error ? error.message : String(error) });
      return false;
    }
  },
  loadSharedDesign: async (token) => {
    try {
      const payload = await cloudService.loadShared(token);
      replaceWithSharedDocument(payload);
      set({
        sharedToken: token,
        sharedRole: payload.access.role,
        cloudError: undefined,
      });
      startSharedPolling();
      return true;
    } catch (error) {
      set({ sharedConflict: error instanceof Error ? error.message : String(error) });
      return false;
    }
  },
  refreshSharedSession: async () => {
    const state = get();
    if (!state.sharedToken) return;
    try {
      const activePageId = getActivePageId(state.document);
      const presence = await cloudService.heartbeatSharedPresence(state.sharedToken, {
        clientId: state.sharedClientId,
        name: state.cloudUser?.name ?? (state.sharedGuestName || 'Guest'),
        pageId: activePageId,
      }).catch(() => state.sharedPresence);
      const payload = await cloudService.loadShared(state.sharedToken);
      const currentFingerprint = sharedContentFingerprint(get().document);
      const localDirty = Boolean(state.sharedBaseFingerprint) && currentFingerprint !== state.sharedBaseFingerprint;
      if (payload.design.serverRevision !== state.sharedServerRevision) {
        if (!localDirty) {
          replaceWithSharedDocument(payload);
        } else {
          set({
            sharedConflict: `Document changed on server to revision ${payload.design.serverRevision}.`,
            sharedComments: payload.comments,
            sharedPresence: presence,
          });
          return;
        }
      }
      set({ sharedComments: payload.comments, sharedPresence: presence });
    } catch {
      // Keep editing locally if the collaboration server is temporarily unreachable.
    }
  },
  syncSharedNow: async () => syncSharedDocument(get().document),
  addSharedComment: async (body, elementId) => {
    const state = get();
    if (!state.sharedToken) return false;
    try {
      await cloudService.addSharedComment(state.sharedToken, {
        body,
        pageId: getActivePageId(state.document),
        elementId,
        authorName: state.cloudUser?.name ?? (state.sharedGuestName || 'Guest'),
        clientId: state.sharedClientId,
      });
      await get().refreshSharedSession();
      return true;
    } catch (error) {
      set({ sharedConflict: error instanceof Error ? error.message : String(error) });
      return false;
    }
  },
  setSharedCommentResolved: async (commentId, resolved) => {
    const state = get();
    if (!state.sharedToken) return false;
    try {
      await cloudService.resolveSharedComment(state.sharedToken, commentId, resolved);
      await get().refreshSharedSession();
      return true;
    } catch (error) {
      set({ sharedConflict: error instanceof Error ? error.message : String(error) });
      return false;
    }
  },
  reloadSharedDocument: async () => {
    const token = get().sharedToken;
    return token ? get().loadSharedDesign(token) : false;
  },
  overwriteSharedDocument: async () => {
    const state = get();
    if (!state.sharedToken || state.sharedRole !== 'editor') return false;
    try {
      const payload = await cloudService.loadShared(state.sharedToken);
      const saved = await cloudService.saveSharedDocument(state.sharedToken, get().document, payload.design.serverRevision);
      set({
        sharedServerRevision: saved.serverRevision,
        sharedUpdatedAt: saved.updatedAt,
        sharedBaseFingerprint: sharedContentFingerprint(get().document),
        sharedConflict: undefined,
      });
      return true;
    } catch (error) {
      set({ sharedConflict: error instanceof Error ? error.message : String(error) });
      return false;
    }
  },
  setSharedGuestName: (name) => {
    try {
      window.localStorage.setItem('wriven.sharedGuestName', name);
    } catch {
      // Guest names are a convenience only.
    }
    set({ sharedGuestName: name });
  },

  validateDesign: () => core.validate(),
  inspect: () => core.inspect(),
  rendererPerformance: () => renderer?.getPerformanceStats(),
}));

core.subscribe((document) => {
  const state = useEditorStore.getState();
  const activeIds = new Set(getPageElements(document).map((element) => element.id));
  const selectedIds = state.selectedIds.filter((id) => activeIds.has(id));
  useEditorStore.setState({ document, selectedIds, ...revisionFlags() });
  void renderer?.sync(document, selectedIds);
  if (fittedFrameKey(document) !== lastFittedFrameKey) fitActivePage(document);
  if (!applyingSharedDocument) scheduleAutosave(document);
  // Every local mutation — including undo/redo, which never forwards and therefore never
  // produces an ack — re-arms the quiescent divergence check. Debounce coalesces op bursts.
  scheduleDivergenceCheck(useEditorStore.setState, useEditorStore.getState);
});

export function getRenderer(): FabricRenderer | undefined {
  return renderer;
}

export function getEditorCore(): EditorCore {
  return core;
}

export function getSerializableDocument(): string {
  return serializeDocument(cloneDocument(useEditorStore.getState().document));
}
