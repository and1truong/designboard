import { useEffect } from 'react';
import { Sidebar } from './components/Sidebar';
import { TopBar } from './components/TopBar';
import { PropertiesPanel } from './components/PropertiesPanel';
import { Viewport } from './components/Viewport';
import { useEditorStore } from './stores/editorStore';

export default function App() {
  const initialize = useEditorStore((state) => state.initialize);
  const hydrated = useEditorStore((state) => state.hydrated);
  const isSharedViewer = useEditorStore((state) => Boolean(state.sharedToken && state.sharedRole === 'viewer'));

  useEffect(() => {
    void initialize();
  }, [initialize]);

  return (
    <div className="app-frame">
      <TopBar />
      {isSharedViewer && <div className="viewer-banner">View-only shared link — editing is disabled. Comments, presence and export remain available.</div>}
      <div className="workspace-row">
        <Sidebar />
        {hydrated ? <Viewport /> : <div className="loading-state">Đang khôi phục thiết kế local…</div>}
        <PropertiesPanel />
      </div>
    </div>
  );
}
