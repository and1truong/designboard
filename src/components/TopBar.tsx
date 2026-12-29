import { useEffect, useRef, useState } from 'react';
import { Download, FileJson, FilePlus2, FolderOpen, ImageDown, Redo2, Save, Undo2 } from 'lucide-react';
import { useEditorStore } from '../stores/editorStore';

export function TopBar() {
  const document = useEditorStore((state) => state.document);
  const canUndo = useEditorStore((state) => state.canUndo);
  const canRedo = useEditorStore((state) => state.canRedo);
  const saveState = useEditorStore((state) => state.saveState);
  const undo = useEditorStore((state) => state.undo);
  const redo = useEditorStore((state) => state.redo);
  const execute = useEditorStore((state) => state.execute);
  const newDocument = useEditorStore((state) => state.newDocument);
  const openDocumentJson = useEditorStore((state) => state.openDocumentJson);
  const downloadDocument = useEditorStore((state) => state.downloadDocument);
  const saveLocal = useEditorStore((state) => state.saveLocal);
  const exportDesign = useEditorStore((state) => state.exportDesign);
  const fileInput = useRef<HTMLInputElement>(null);
  const [name, setName] = useState(document.name);

  useEffect(() => setName(document.name), [document.name, document.id]);

  const commitName = () => {
    const next = name.trim() || 'Untitled Design';
    if (next !== document.name) execute({ type: 'document.rename', payload: { name: next } });
    setName(next);
  };

  const createDocument = () => {
    const size = window.prompt('Kích thước artboard (ví dụ 1080x1080)', `${document.width}x${document.height}`);
    if (!size) return;
    const match = size.match(/^(\d{2,4})\s*[x×,]\s*(\d{2,4})$/i);
    const width = match ? Number(match[1]) : 1080;
    const height = match ? Number(match[2]) : 1080;
    newDocument(Math.min(4096, Math.max(100, width)), Math.min(4096, Math.max(100, height)));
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
        className="document-name"
        value={name}
        onChange={(event) => setName(event.target.value)}
        onBlur={commitName}
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.currentTarget.blur();
        }}
        aria-label="Document name"
      />

      <div className="save-state">{saveLabel}</div>

      <div className="topbar-actions">
        <button className="icon-button" onClick={undo} disabled={!canUndo} title="Undo (Ctrl+Z)"><Undo2 size={17} /></button>
        <button className="icon-button" onClick={redo} disabled={!canRedo} title="Redo (Ctrl+Shift+Z)"><Redo2 size={17} /></button>
        <span className="toolbar-divider" />
        <button className="tool-button" onClick={createDocument} title="New document"><FilePlus2 size={16} /> New</button>
        <button className="tool-button" onClick={() => fileInput.current?.click()} title="Open document JSON"><FolderOpen size={16} /> Open</button>
        <button className="tool-button" onClick={() => void saveLocal()} title="Save locally"><Save size={16} /> Save</button>
        <button className="tool-button" onClick={downloadDocument} title="Download document JSON"><FileJson size={16} /> JSON</button>
        <span className="toolbar-divider" />
        <button className="tool-button" onClick={() => void exportDesign('png', 1)} title="Export PNG"><ImageDown size={16} /> PNG</button>
        <button className="tool-button" onClick={() => void exportDesign('jpeg', 1)} title="Export JPEG"><Download size={16} /> JPEG</button>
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
    </header>
  );
}
