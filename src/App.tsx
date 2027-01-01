import { lazy, Suspense, useEffect } from 'react';
import { TopBar } from './components/TopBar';
import { Viewport } from './components/Viewport';
import { useEditorStore } from './stores/editorStore';

const Sidebar = lazy(() => import('./components/Sidebar').then((module) => ({ default: module.Sidebar })));
const PropertiesPanel = lazy(() => import('./components/PropertiesPanel').then((module) => ({ default: module.PropertiesPanel })));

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
        <Suspense fallback={<aside className="sidebar" />}><Sidebar /></Suspense>
        {hydrated ? <Viewport /> : <div className="loading-state">Đang khôi phục thiết kế local…</div>}
        <Suspense fallback={<aside className="properties-panel"><div className="loading-state">Đang tải properties…</div></aside>}><PropertiesPanel /></Suspense>
      </div>
    </div>
  );
}
