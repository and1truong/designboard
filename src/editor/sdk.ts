import type { EditorCommand } from './core/EditorCore';
import type { DataRow } from './dataBinding';
import { getEditorCore, useEditorStore } from '../stores/editorStore';

export interface WrivenStudioSdk {
  version: string;
  execute: (command: EditorCommand) => unknown;
  generate: (prompt: string, width?: number, height?: number) => unknown;
  dataApply: (row: DataRow) => unknown;
  bulkGenerate: (rows: DataRow[] | string) => unknown;
  transaction: (name: string, commands: EditorCommand[], dryRun?: boolean) => unknown;
  inspect: () => unknown;
  validate: (checks?: string[]) => unknown;
  find: (query: { id?: string; type?: string; role?: string; groupId?: string; pageId?: string; tag?: string; text?: string }) => unknown;
  getDocument: () => unknown;
  undo: () => boolean;
  redo: () => boolean;
  preview: (width?: number) => Promise<string>;
  exportPng: (multiplier?: number) => Promise<string>;
}

export function createStudioSdk(): WrivenStudioSdk {
  return {
    version: '0.6.0',
    execute: (command) => useEditorStore.getState().execute(command),
    generate: (prompt, width, height) => useEditorStore.getState().generateDesign(prompt, width, height),
    dataApply: (row) => useEditorStore.getState().execute({ type: 'data.apply', payload: { row } }),
    bulkGenerate: (rows) => useEditorStore.getState().execute({ type: 'bulk.generate', payload: { rows } }),
    transaction: (name, commands, dryRun = false) => useEditorStore.getState().transaction(name, commands, dryRun),
    inspect: () => useEditorStore.getState().inspect(),
    validate: (checks) => getEditorCore().validate(checks),
    find: (query) => getEditorCore().find(query),
    getDocument: () => useEditorStore.getState().document,
    undo: () => getEditorCore().undo(),
    redo: () => getEditorCore().redo(),
    preview: (width = 768) => useEditorStore.getState().renderPreview(width),
    exportPng: (multiplier = 1) => {
      const state = useEditorStore.getState();
      return import('./services/ExportService').then(({ exportService }) => exportService.render(state.document, 'png', multiplier));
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
