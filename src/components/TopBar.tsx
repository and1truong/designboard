import { lazy, Suspense, useRef, useState } from 'react';
import { Download, FileDown, FileJson, FilePlus2, FolderOpen, ImageDown, LayoutTemplate, Redo2, Save, Undo2 } from 'lucide-react';
import { templateLabels, type TemplateId } from '../editor/templates';
import { useEditorStore } from '../stores/editorStore';

const templateEntries = Object.entries(templateLabels) as Array<[TemplateId, string]>;
const FormatPresetDialog = lazy(() => import('./FormatPresetDialog').then((module) => ({ default: module.FormatPresetDialog })));
const ExportPagesDialog = lazy(() => import('./ExportPagesDialog').then((module) => ({ default: module.ExportPagesDialog })));

export function TopBar() {
  const document = useEditorStore((state) => state.document);
  const canUndo = useEditorStore((state) => state.canUndo);
  const canRedo = useEditorStore((state) => state.canRedo);
  const saveState = useEditorStore((state) => state.saveState);
  const realtimeDiverged = useEditorStore((state) => state.realtimeDiverged);
  const realtimeResyncing = useEditorStore((state) => state.realtimeResyncing);
  const requestRealtimeResync = useEditorStore((state) => state.requestRealtimeResync);
  const undo = useEditorStore((state) => state.undo);
  const redo = useEditorStore((state) => state.redo);
  const execute = useEditorStore((state) => state.execute);
  const applyTemplate = useEditorStore((state) => state.applyTemplate);
  const openDocumentJson = useEditorStore((state) => state.openDocumentJson);
  const downloadDocument = useEditorStore((state) => state.downloadDocument);
  const saveLocal = useEditorStore((state) => state.saveLocal);
  const exportDesign = useEditorStore((state) => state.exportDesign);
  const exportSvg = useEditorStore((state) => state.exportSvg);
  const fileInput = useRef<HTMLInputElement>(null);
  const [exportScale, setExportScale] = useState(1);
  const [formatDialogOpen, setFormatDialogOpen] = useState(false);
  const [exportPagesOpen, setExportPagesOpen] = useState(false);

  const commitName = (draft: string) => {
    const next = draft.trim() || 'Untitled Design';
    if (next !== document.name) execute({ type: 'document.rename', payload: { name: next } });
  };

  const openFile = async (file: File | undefined) => {
    if (!file) return;
    const text = await file.text();
    if (!openDocumentJson(text)) window.alert('Không thể mở document JSON này. Schema không hợp lệ.');
  };

  const saveLabel = saveState === 'saving' ? 'Đang lưu…' : saveState === 'dirty' ? 'Chưa lưu' : saveState === 'error' ? 'Lỗi lưu' : 'Đã lưu';

  return (
    <header className="topbar">
      <div className="brand" title="Wriven Studio">
        <span className="brand-mark">◆</span>
        <span>Wriven Studio</span>
      </div>

      <input
        key={`${document.id}:${document.name}`}
        className="document-name"
        defaultValue={document.name}
        onBlur={(event) => commitName(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.currentTarget.blur();
        }}
        aria-label="Document name"
      />

      <div className="save-state">{saveLabel}</div>

      {realtimeDiverged && (
        <button
          className="tool-button divergence-banner"
          title="This copy diverged from the server (concurrent edits or local-only undo). Click to resync — local undo history resets."
          onClick={() => requestRealtimeResync()}
          disabled={realtimeResyncing}
        >
          {realtimeResyncing ? 'Resyncing…' : 'Out of sync — Resync'}
        </button>
      )}

      <div className="topbar-actions">
        <button className="icon-button" onClick={undo} disabled={!canUndo} title="Undo (Ctrl+Z)"><Undo2 size={17} /></button>
        <button className="icon-button" onClick={redo} disabled={!canRedo} title="Redo (Ctrl+Shift+Z)"><Redo2 size={17} /></button>
        <span className="toolbar-divider" />
        <button className="tool-button" onClick={() => setFormatDialogOpen(true)} title="New document"><FilePlus2 size={16} /> New</button>
        <details className="template-menu">
          <summary className="tool-button" title="Apply starter template"><LayoutTemplate size={16} /> Templates</summary>
          <div className="template-list">
            {templateEntries.map(([id, label]) => (
              <button
                key={id}
                onClick={(event) => {
                  applyTemplate(id);
                  event.currentTarget.closest('details')?.removeAttribute('open');
                }}
              >
                {label}
              </button>
            ))}
          </div>
        </details>
        <button className="tool-button" onClick={() => fileInput.current?.click()} title="Open document JSON"><FolderOpen size={16} /> Open</button>
        <button className="tool-button" onClick={() => void saveLocal()} title="Save locally"><Save size={16} /> Save</button>
        <button className="tool-button" onClick={downloadDocument} title="Download document JSON"><FileJson size={16} /> JSON</button>
        <span className="toolbar-divider" />
        <select
          className="scale-select"
          value={exportScale}
          onChange={(event) => setExportScale(Number(event.target.value))}
          title="Export scale"
          aria-label="Export scale"
        >
          <option value={1}>1x</option>
          <option value={2}>2x</option>
          <option value={3}>3x</option>
        </select>
        <button className="tool-button" onClick={() => exportSvg()} title="Export editable SVG subset"><FileDown size={16} /> SVG</button>
        <button className="tool-button" onClick={() => void exportDesign('png', exportScale)} title="Export PNG"><ImageDown size={16} /> PNG</button>
        <button className="tool-button" onClick={() => void exportDesign('jpeg', exportScale)} title="Export JPEG"><Download size={16} /> JPEG</button>
        <button className="tool-button" onClick={() => setExportPagesOpen(true)} title="Export page images as ZIP"><Download size={16} /> ZIP</button>
      </div>

      <input
        ref={fileInput}
        type="file"
        accept="application/json,.json"
        hidden
        onChange={(event) => {
          void openFile(event.target.files?.[0]);
          event.currentTarget.value = '';
        }}
      />
      {formatDialogOpen && <Suspense fallback={null}><FormatPresetDialog mode="document" onClose={() => setFormatDialogOpen(false)} onApply={(selection) => execute({ type: 'preset.createDocument', payload: { ...selection } as Record<string, unknown> })} /></Suspense>}
      {exportPagesOpen && <Suspense fallback={null}><ExportPagesDialog onClose={() => setExportPagesOpen(false)} /></Suspense>}
    </header>
  );
}
