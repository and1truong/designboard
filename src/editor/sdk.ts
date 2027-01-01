import type { EditorCommand } from './core/EditorCore';
import { commandRegistrySnapshot } from './core/commandRegistry';
import type { DataRow } from './dataBinding';
import type { ElementAnimation } from './models/document';
import { getEditorCore, useEditorStore } from '../stores/editorStore';

export interface WrivenStudioSdk {
  version: string;
  execute: (command: EditorCommand) => unknown;
  commandRegistry: () => unknown;
  generate: (prompt: string, width?: number, height?: number) => unknown;
  dataApply: (row: DataRow) => unknown;
  bulkGenerate: (rows: DataRow[] | string) => unknown;
  setAnimation: (id: string, animation: Partial<ElementAnimation>) => unknown;
  clearAnimation: (id: string) => unknown;
  transaction: (name: string, commands: EditorCommand[], dryRun?: boolean) => unknown;
  inspect: () => unknown;
  performance: () => unknown;
  validate: (checks?: string[]) => unknown;
  find: (query: { id?: string; type?: string; role?: string; groupId?: string; pageId?: string; tag?: string; text?: string }) => unknown;
  getDocument: () => unknown;
  undo: () => boolean;
  redo: () => boolean;
  preview: (width?: number) => Promise<string>;
  exportPng: (multiplier?: number, pageId?: string) => Promise<string>;
  exportJpeg: (multiplier?: number, pageId?: string) => Promise<string>;
  exportPagesZip: (options?: { format?: 'png' | 'jpeg'; multiplier?: number; pageIds?: string[] }) => Promise<{ dataUrl: string; mimeType: string; files: Array<{ pageId: string; name: string; width: number; height: number }> }>;
  exportAnimationWebm: () => Promise<{ dataUrl: string; durationMs: number; mimeType: string }>;
  collaboration: {
    state: () => unknown;
    createShareLink: (role: 'viewer' | 'editor') => Promise<string | undefined>;
    addComment: (body: string, elementId?: string) => Promise<boolean>;
    resolveComment: (commentId: string, resolved: boolean) => Promise<boolean>;
    syncNow: () => Promise<boolean>;
    reload: () => Promise<boolean>;
    overwrite: () => Promise<boolean>;
  };
}

export function createStudioSdk(): WrivenStudioSdk {
  return {
    version: '1.0.0-alpha.26',
    execute: (command) => useEditorStore.getState().execute(command),
    commandRegistry: () => commandRegistrySnapshot(),
    generate: (prompt, width, height) => useEditorStore.getState().generateDesign(prompt, width, height),
    dataApply: (row) => useEditorStore.getState().execute({ type: 'data.apply', payload: { row } }),
    bulkGenerate: (rows) => useEditorStore.getState().execute({ type: 'bulk.generate', payload: { rows } }),
    setAnimation: (id, animation) => useEditorStore.getState().execute({ type: 'animation.set', payload: { id, ...animation } }),
    clearAnimation: (id) => useEditorStore.getState().execute({ type: 'animation.clear', payload: { id } }),
    transaction: (name, commands, dryRun = false) => useEditorStore.getState().transaction(name, commands, dryRun),
    inspect: () => useEditorStore.getState().inspect(),
    performance: () => useEditorStore.getState().rendererPerformance(),
    validate: (checks) => getEditorCore().validate(checks),
    find: (query) => getEditorCore().find(query),
    getDocument: () => useEditorStore.getState().document,
    undo: () => {
      const state = useEditorStore.getState();
      if (state.sharedToken && state.sharedRole === 'viewer') return false;
      const changed = getEditorCore().undo();
      useEditorStore.setState({ canUndo: getEditorCore().canUndo(), canRedo: getEditorCore().canRedo() });
      return changed;
    },
    redo: () => {
      const state = useEditorStore.getState();
      if (state.sharedToken && state.sharedRole === 'viewer') return false;
      const changed = getEditorCore().redo();
      useEditorStore.setState({ canUndo: getEditorCore().canUndo(), canRedo: getEditorCore().canRedo() });
      return changed;
    },
    preview: (width = 768) => useEditorStore.getState().renderPreview(width),
    exportPng: (multiplier = 1, pageId) => {
      const state = useEditorStore.getState();
      return import('./services/ExportService').then(({ exportService }) => exportService.render(state.document, 'png', multiplier, pageId));
    },
    exportJpeg: (multiplier = 1, pageId) => {
      const state = useEditorStore.getState();
      return import('./services/ExportService').then(({ exportService }) => exportService.render(state.document, 'jpeg', multiplier, pageId));
    },
    exportPagesZip: async (options = {}) => {
      const state = useEditorStore.getState();
      const [{ exportService }, { bytesToBase64 }] = await Promise.all([import('./services/ExportService'), import('./services/zipArchive')]);
      const format = options.format ?? 'png';
      const result = await exportService.createPagesZip(state.document, format, options.multiplier ?? 1, options.pageIds);
      return {
        dataUrl: `data:application/zip;base64,${bytesToBase64(result.bytes)}`,
        mimeType: 'application/zip',
        files: result.files,
      };
    },
    exportAnimationWebm: async () => {
      const state = useEditorStore.getState();
      const result = await import('./services/AnimationExportService').then(({ exportAnimationWebm }) => exportAnimationWebm(state.document));
      return { dataUrl: result.dataUrl, durationMs: result.durationMs, mimeType: result.mimeType };
    },
    collaboration: {
      state: () => {
        const state = useEditorStore.getState();
        return {
          token: state.sharedToken,
          role: state.sharedRole,
          serverRevision: state.sharedServerRevision,
          updatedAt: state.sharedUpdatedAt,
          comments: state.sharedComments,
          presence: state.sharedPresence,
          conflict: state.sharedConflict,
        };
      },
      createShareLink: (role) => useEditorStore.getState().createShareLink(role),
      addComment: (body, elementId) => useEditorStore.getState().addSharedComment(body, elementId),
      resolveComment: (commentId, resolved) => useEditorStore.getState().setSharedCommentResolved(commentId, resolved),
      syncNow: () => useEditorStore.getState().syncSharedNow(),
      reload: () => useEditorStore.getState().reloadSharedDocument(),
      overwrite: () => useEditorStore.getState().overwriteSharedDocument(),
    },
  };
}

declare global {
  interface Window {
    wrivenStudio?: WrivenStudioSdk;
  }
}

export function installStudioSdk(): void {
  window.wrivenStudio = createStudioSdk();
}
