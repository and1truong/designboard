import { useRef } from 'react';
import { Circle, Copy, FileInput, Frame, Group, ImagePlus, Layers, Minus, MousePointer2, PenTool, Square, Trash2, Type, Ungroup } from 'lucide-react';
import { useEditorStore, type EditorTool } from '../stores/editorStore';
import { LayersPanel } from './LayersPanel';

const tools: Array<{ id: EditorTool; label: string; icon: typeof MousePointer2; hint: string }> = [
  { id: 'select', label: 'Select', icon: MousePointer2, hint: 'V' },
  { id: 'text', label: 'Text', icon: Type, hint: 'T' },
  { id: 'rectangle', label: 'Rectangle', icon: Square, hint: 'R' },
  { id: 'ellipse', label: 'Ellipse', icon: Circle, hint: 'O' },
  { id: 'line', label: 'Line', icon: Minus, hint: 'L' },
  { id: 'vector', label: 'Vector', icon: PenTool, hint: 'P' },
  { id: 'layout', label: 'Layout', icon: Frame, hint: 'F' },
];

export function Sidebar() {
  const activeTool = useEditorStore((state) => state.activeTool);
  const setActiveTool = useEditorStore((state) => state.setActiveTool);
  const importImage = useEditorStore((state) => state.importImage);
  const importSvg = useEditorStore((state) => state.importSvg);
  const copySelected = useEditorStore((state) => state.copySelected);
  const pasteClipboard = useEditorStore((state) => state.pasteClipboard);
  const deleteSelected = useEditorStore((state) => state.deleteSelected);
  const groupSelected = useEditorStore((state) => state.groupSelected);
  const ungroupSelected = useEditorStore((state) => state.ungroupSelected);
  const clipboard = useEditorStore((state) => state.clipboard);
  const selectedIds = useEditorStore((state) => state.selectedIds);
  const uploadInput = useRef<HTMLInputElement>(null);
  const svgInput = useRef<HTMLInputElement>(null);

  return (
    <aside className="sidebar">
      <div className="tool-stack" aria-label="Editor tools">
        {tools.map((tool) => {
          const Icon = tool.icon;
          return (
            <button
              key={tool.id}
              className={`side-tool ${activeTool === tool.id ? 'active' : ''}`}
              onClick={() => setActiveTool(tool.id)}
              title={`${tool.label} (${tool.hint})`}
            >
              <Icon size={18} />
              <span>{tool.label}</span>
            </button>
          );
        })}
        <button className="side-tool" onClick={() => uploadInput.current?.click()} title="Upload PNG, JPEG or WebP">
          <ImagePlus size={18} />
          <span>Image</span>
        </button>
        <button className="side-tool" onClick={() => svgInput.current?.click()} title="Import editable SVG subset">
          <FileInput size={18} />
          <span>SVG</span>
        </button>
      </div>

      <div className="sidebar-section compact-actions">
        <button className="mini-button" onClick={copySelected} disabled={!selectedIds.length}><Copy size={14} /> Copy</button>
        <button className="mini-button" onClick={pasteClipboard} disabled={!clipboard.length}>Paste</button>
        <button className="mini-button" onClick={groupSelected} disabled={selectedIds.length < 2} title="Group selection (Ctrl+G)"><Group size={14} /> Group</button>
        <button className="mini-button" onClick={ungroupSelected} disabled={!selectedIds.length} title="Ungroup selection (Ctrl+Shift+G)"><Ungroup size={14} /> Ungroup</button>
        <button className="mini-button danger" onClick={deleteSelected} disabled={!selectedIds.length}><Trash2 size={14} /> Delete</button>
      </div>

      <div className="layers-heading"><Layers size={15} /> Layers</div>
      <LayersPanel />

      <input
        ref={uploadInput}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        hidden
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) void importImage(file);
          event.currentTarget.value = '';
        }}
      />
      <input
        ref={svgInput}
        type="file"
        accept="image/svg+xml,.svg"
        hidden
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) void importSvg(file);
          event.currentTarget.value = '';
        }}
      />
    </aside>
  );
}
