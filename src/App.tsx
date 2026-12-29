import { useEffect } from 'react';
import { Sidebar } from './components/Sidebar';
import { TopBar } from './components/TopBar';
import { PropertiesPanel } from './components/PropertiesPanel';
import { Viewport } from './components/Viewport';
import { useEditorStore } from './stores/editorStore';

export default function App() {
  const initialize = useEditorStore((state) => state.initialize);
  const hydrated = useEditorStore((state) => state.hydrated);

  useEffect(() => {
    void initialize();
  }, [initialize]);

  return (
    <div className="app-frame">
      <TopBar />
      <div className="workspace-row">
        <Sidebar />
        {hydrated ? <Viewport /> : <div className="loading-state">Đang khôi phục thiết kế local…</div>}
        <PropertiesPanel />
      </div>
      <a
        className="session-link"
        href="https://app.devin.ai/sessions/36b8832682714cc59b290455b5c94e49"
        target="_blank"
        rel="noreferrer"
      >
        Request changes
      </a>
    </div>
  );
}
