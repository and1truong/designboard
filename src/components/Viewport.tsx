import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { Copy, CopyPlus, Layers, Maximize, Minus, Pencil, Plus, ShieldCheck, Trash2, X } from 'lucide-react';
import { FabricRenderer } from '../editor/renderer/FabricRenderer';
import { VectorEditingOverlay, type VectorNodeSelection } from './VectorEditingOverlay';
import { MaskEditingOverlay, type MaskNodeSelection } from './MaskEditingOverlay';
import { ImagePanOverlay } from './ImagePanOverlay';
import { PageStrip } from './PageStrip';
import { getActivePageId, getPageElements, getPageFrame } from '../editor/models/document';
import { installStudioSdk } from '../editor/sdk';
import { useEditorStore } from '../stores/editorStore';
import { connectPresenceClient, registerActivePresenceClient, type PresenceClient } from '../editor/services/presenceClient';

const FormatPresetDialog = lazy(() => import('./FormatPresetDialog').then((module) => ({ default: module.FormatPresetDialog })));
const CreateVariantsDialog = lazy(() => import('./CreateVariantsDialog').then((module) => ({ default: module.CreateVariantsDialog })));

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || target.isContentEditable;
}

export function Viewport() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  const rendererRef = useRef<FabricRenderer | undefined>(undefined);
  const vectorNodeSelectionRef = useRef<VectorNodeSelection | undefined>(undefined);
  const [vectorNodeSelection, setVectorNodeSelection] = useState<VectorNodeSelection | undefined>(undefined);
  const maskNodeSelectionRef = useRef<MaskNodeSelection | undefined>(undefined);
  const [maskNodeSelection, setMaskNodeSelection] = useState<MaskNodeSelection | undefined>(undefined);
  const [rendererInstance, setRendererInstance] = useState<FabricRenderer | undefined>(undefined);
  const document = useEditorStore((state) => state.document);
  const zoom = useEditorStore((state) => state.zoom);
  const selectedIds = useEditorStore((state) => state.selectedIds);
  const activeTool = useEditorStore((state) => state.activeTool);
  const imagePanModeId = useEditorStore((state) => state.imagePanModeId);
  const maskEditingId = useEditorStore((state) => state.maskEditingId);
  const validateDesign = useEditorStore((state) => state.validateDesign);
  const execute = useEditorStore((state) => state.execute);
  const renderPreview = useEditorStore((state) => state.renderPreview);
  const [validation, setValidation] = useState<ReturnType<typeof validateDesign> | undefined>();
  const [preview, setPreview] = useState<string | undefined>();
  const [duplicateFormatOpen, setDuplicateFormatOpen] = useState(false);
  const [variantsOpen, setVariantsOpen] = useState(false);
  const presenceClientRef = useRef<PresenceClient | undefined>(undefined);
  const lastPresenceReportRef = useRef(0);
  const livePresences = useEditorStore((state) => state.livePresences);
  const cloudUser = useEditorStore((state) => state.cloudUser);
  const cloudWorkspaceId = useEditorStore((state) => state.cloudWorkspaceId);
  const activePageId = getActivePageId(document);
  const [presenceTick, setPresenceTick] = useState(0);

  // Realtime presence channel (#10): connect while a cloud design is open for a signed-in user.
  const documentId = document.id;
  const cloudDesigns = useEditorStore((state) => state.cloudDesigns);
  useEffect(() => {
    if (!cloudUser) return;
    if (!cloudDesigns.some((design) => design.id === documentId)) return; // local-only document: no presence room exists
    const client = connectPresenceClient(
      { designId: documentId, workspaceId: cloudWorkspaceId },
      {
        onRoster: (_self, users) => {
          useEditorStore.getState().clearLivePresences();
          for (const user of users) useEditorStore.getState().upsertLivePresence(user);
        },
        onJoin: (user) => useEditorStore.getState().upsertLivePresence(user),
        onPresence: (user) => useEditorStore.getState().upsertLivePresence(user),
        onLeave: (clientId) => useEditorStore.getState().removeLivePresence(clientId),
        onOp: ({ command }) => useEditorStore.getState().applyRemoteOp(command),
        onOpTransaction: ({ name, commands }) => useEditorStore.getState().applyRemoteTransaction(name, commands),
        onOpError: (error) => useEditorStore.setState({ cloudError: `Realtime sync: ${error}` }),
        onServerState: (state) => useEditorStore.getState().noteServerState(state),
        onSyncState: (state) => useEditorStore.getState().applySyncState(state),
      },
    );
    presenceClientRef.current = client;
    registerActivePresenceClient(client);
    return () => {
      client.close();
      registerActivePresenceClient(undefined);
      presenceClientRef.current = undefined;
      useEditorStore.getState().clearLivePresences();
    };
  }, [documentId, cloudUser, cloudWorkspaceId, cloudDesigns]);

  // Report selection changes as presence state.
  useEffect(() => {
    presenceClientRef.current?.report({ selectionIds: selectedIds.slice(0, 20) });
  }, [selectedIds]);

  // Re-render remote cursor positions when the viewport pan/zoom changes.
  useEffect(() => {
    const interval = window.setInterval(() => setPresenceTick((tick) => (tick + 1) % 100000), 500);
    return () => window.clearInterval(interval);
  }, []);

  useEffect(() => {
    installStudioSdk();
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    const host = hostRef.current;
    if (!canvas || !host) return;

    const renderer = new FabricRenderer(canvas, {
      onSelectionChange: (ids) => useEditorStore.getState().setSelectedIds(ids),
      onObjectsCommit: (commits) => useEditorStore.getState().commitObjects(commits),
      onSceneClick: (point, targetId) => {
        const state = useEditorStore.getState();
        if (state.activeTool !== 'select' && !targetId) {
          window.setTimeout(() => useEditorStore.getState().insertAt(point), 0);
        }
      },
      onZoomChange: (nextZoom) => useEditorStore.getState().setZoom(nextZoom),
      onElementDoubleClick: (targetId) => {
        const state = useEditorStore.getState();
        if (state.activeTool !== 'select' || !targetId) return;
        const element = state.document.elements.find((item) => item.id === targetId);
        if (element?.type !== 'image' || !element.visible || element.locked) return;
        if (!state.selectedIds.includes(targetId)) state.selectElements([targetId]);
        state.setImagePanMode(state.imagePanModeId === targetId ? undefined : targetId);
      },
      onTextEditingChange: (id) => useEditorStore.getState().setRichTextTarget(id),
      onScenePointerMove: (point) => {
        const client = presenceClientRef.current;
        if (!client) return;
        const now = Date.now();
        if (now - lastPresenceReportRef.current < 80) return;
        lastPresenceReportRef.current = now;
        client.report({ x: Math.round(point.x * 10) / 10, y: Math.round(point.y * 10) / 10, pageId: getActivePageId(useEditorStore.getState().document) });
      },
    });
    rendererRef.current = renderer;
    setRendererInstance(renderer);
    useEditorStore.getState().registerRenderer(renderer);

    let didInitialFit = false;
    const resizeObserver = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (!rect) return;
      renderer.resize(Math.max(320, rect.width), Math.max(240, rect.height));
      if (!didInitialFit && rect.width > 500) {
        didInitialFit = true;
        const current = useEditorStore.getState().document;
        const frame = getPageFrame(current);
        requestAnimationFrame(() => renderer.fit(frame.width, frame.height));
      }
    });
    resizeObserver.observe(host);

    return () => {
      resizeObserver.disconnect();
      useEditorStore.getState().registerRenderer(undefined);
      renderer.dispose();
      rendererRef.current = undefined;
      setRendererInstance(undefined);
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (isEditableTarget(event.target)) return;
      const state = useEditorStore.getState();
      const key = event.key.toLowerCase();
      if ((event.ctrlKey || event.metaKey) && key === 'z') {
        event.preventDefault();
        if (event.shiftKey) state.redo();
        else state.undo();
        return;
      }
      if ((event.ctrlKey || event.metaKey) && key === 'y') {
        event.preventDefault();
        state.redo();
        return;
      }
      if ((event.ctrlKey || event.metaKey) && key === 's') {
        event.preventDefault();
        void state.saveLocal();
        return;
      }
      if ((event.ctrlKey || event.metaKey) && key === 'a') {
        event.preventDefault();
        state.selectElements(getPageElements(state.document).filter((element) => element.visible && !element.locked).map((element) => element.id));
        return;
      }
      if ((event.ctrlKey || event.metaKey) && key === 'g') {
        event.preventDefault();
        if (event.shiftKey) state.ungroupSelected();
        else state.groupSelected();
        return;
      }
      if (event.key === 'Escape') {
        if (state.maskEditingId) {
          state.setMaskEditing(undefined);
          maskNodeSelectionRef.current = undefined;
          setMaskNodeSelection(undefined);
          event.preventDefault();
          return;
        }
        if (state.imagePanModeId) {
          state.setImagePanMode(undefined);
          return;
        }
        state.selectElements([]);
        return;
      }
      if (key.startsWith('arrow') && state.selectedIds.length) {
        event.preventDefault();
        const step = event.shiftKey ? 10 : 1;
        const dx = key === 'arrowleft' ? -step : key === 'arrowright' ? step : 0;
        const dy = key === 'arrowup' ? -step : key === 'arrowdown' ? step : 0;
        state.transaction('Nudge selection', state.selectedIds.map((id) => {
          const element = state.document.elements.find((item) => item.id === id);
          return {
            type: 'element.update',
            payload: { id, x: (element?.x ?? 0) + dx, y: (element?.y ?? 0) + dy },
          };
        }));
        return;
      }
      if ((event.ctrlKey || event.metaKey) && key === 'c') {
        event.preventDefault();
        state.copySelected();
        return;
      }
      if ((event.ctrlKey || event.metaKey) && key === 'v') {
        event.preventDefault();
        state.pasteClipboard();
        return;
      }
      if ((event.ctrlKey || event.metaKey) && key === 'd') {
        event.preventDefault();
        state.duplicateSelected();
        return;
      }
      if (event.key === 'Delete' || event.key === 'Backspace') {
        event.preventDefault();
        const maskSelection = maskNodeSelectionRef.current;
        const maskElement = maskSelection ? state.document.elements.find((element) => element.id === maskSelection.id) : undefined;
        if (state.maskEditingId && maskSelection && maskElement?.mask?.type === 'vector') {
          if (maskElement.mask.points.length <= 3) return; // masks need at least 3 nodes
          const points = maskElement.mask.points.filter((_, index) => index !== maskSelection.index);
          const result = state.execute({ type: 'element.update', payload: { id: maskElement.id, mask: { type: 'vector', points, closed: true } } });
          if (result.ok) {
            const nextElement = useEditorStore.getState().document.elements.find((element) => element.id === maskElement.id);
            const nextSelection = nextElement?.mask?.type === 'vector' && nextElement.mask.points.length
              ? { id: maskElement.id, index: Math.min(maskSelection.index, nextElement.mask.points.length - 1) }
              : undefined;
            maskNodeSelectionRef.current = nextSelection;
            setMaskNodeSelection(nextSelection);
          }
          return;
        }
        const nodeSelection = vectorNodeSelectionRef.current;
        const vector = nodeSelection ? state.document.elements.find((element) => element.id === nodeSelection.id) : undefined;
        if (nodeSelection && vector?.type === 'vector' && state.selectedIds.includes(vector.id)) {
          const result = state.execute({ type: 'vector.deleteNode', payload: { id: vector.id, index: nodeSelection.index } });
          if (result.ok) {
            const nextVector = useEditorStore.getState().document.elements.find((element) => element.id === vector.id);
            const nextSelection = nextVector?.type === 'vector' && nextVector.points.length
              ? { id: vector.id, index: Math.min(nodeSelection.index, nextVector.points.length - 1) }
              : undefined;
            vectorNodeSelectionRef.current = nextSelection;
            setVectorNodeSelection(nextSelection);
          }
          return;
        }
        state.deleteSelected();
        return;
      }
      if (!event.ctrlKey && !event.metaKey && !event.altKey && key === 'c' && state.selectedIds.length === 1) {
        const vector = state.document.elements.find((element) => element.id === state.selectedIds[0]);
        if (vector?.type === 'vector') {
          event.preventDefault();
          state.execute({ type: 'vector.setClosed', payload: { id: vector.id, closed: !vector.closed } });
          return;
        }
      }
      if (!event.ctrlKey && !event.metaKey && !event.altKey) {
        if (key === 'v') state.setActiveTool('select');
        if (key === 't') state.setActiveTool('text');
        if (key === 'r') state.setActiveTool('rectangle');
        if (key === 'o') state.setActiveTool('ellipse');
        if (key === 'l') state.setActiveTool('line');
        if (key === 'p') state.setActiveTool('vector');
        if (key === 'f') state.setActiveTool('layout');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const zoomBy = (factor: number) => {
    const renderer = rendererRef.current;
    if (!renderer) return;
    renderer.setZoom(renderer.getZoom() * factor);
  };

  const handleVectorNodeSelection = useCallback((selection: VectorNodeSelection | undefined) => {
    vectorNodeSelectionRef.current = selection;
    setVectorNodeSelection(selection);
  }, []);

  const handleMaskNodeSelection = useCallback((selection: MaskNodeSelection | undefined) => {
    maskNodeSelectionRef.current = selection;
    setMaskNodeSelection(selection);
  }, []);

  const runValidation = () => {
    const result = validateDesign();
    setValidation(result);
    if (!result.issues.length) {
      void renderPreview(420).then(setPreview).catch(() => setPreview(undefined));
    }
  };

  const vectorOverlayEnabled = activeTool === 'select' && selectedIds.length === 1 && document.elements.some((element) => element.id === selectedIds[0] && element.type === 'vector' && element.visible && !element.locked);
  const validationErrorCount = validation?.issues.filter((issue) => issue.severity === 'error').length ?? 0;
  const validationWarningCount = validation?.issues.filter((issue) => issue.severity === 'warning').length ?? 0;
  const validationTitle = !validation
    ? ''
    : !validation.valid
      ? `Document có ${validationErrorCount} lỗi${validationWarningCount ? ` · ${validationWarningCount} cảnh báo` : ''}`
      : validationWarningCount
        ? `Document hợp lệ — có ${validationWarningCount} cảnh báo`
        : 'Document hợp lệ';

  return (
    <main className="viewport-shell">
      <div ref={hostRef} className="canvas-host">
        <canvas ref={canvasRef} />
        {maskEditingId && <MaskEditingOverlay key={maskEditingId} renderer={rendererInstance} elementId={maskEditingId} selectedNodeIndex={maskNodeSelection?.id === maskEditingId ? maskNodeSelection.index : undefined} onNodeSelectionChange={handleMaskNodeSelection} />}
        {vectorOverlayEnabled && !maskEditingId && <VectorEditingOverlay key={selectedIds[0] ?? 'none'} renderer={rendererInstance} selectedNodeIndex={vectorNodeSelection?.id === selectedIds[0] ? vectorNodeSelection.index : undefined} onNodeSelectionChange={handleVectorNodeSelection} />}
        {imagePanModeId && <ImagePanOverlay key={imagePanModeId} renderer={rendererInstance} imageId={imagePanModeId} />}
        {rendererInstance && presenceTick >= 0 && Object.values(livePresences).filter((person) => person.x !== undefined && person.y !== undefined && (!person.pageId || person.pageId === activePageId)).map((person) => {
          const point = rendererInstance.sceneToClient({ x: person.x ?? 0, y: person.y ?? 0 });
          return (
            <div key={person.clientId} className="remote-presence-cursor" data-testid="remote-presence" data-user={person.name} style={{ left: point.x, top: point.y, borderColor: person.color }}>
              <svg width="14" height="18" viewBox="0 0 14 18" style={{ display: 'block', filter: `drop-shadow(0 1px 1px rgba(0,0,0,0.4))` }}>
                <path d="M1 1 L1 15 L5 11 L8 17 L10.5 15.5 L7.5 9.5 L13 9.5 Z" fill={person.color} stroke="#fff" strokeWidth="1" />
              </svg>
              <span className="remote-presence-name" style={{ background: person.color }}>{person.name}</span>
            </div>
          );
        })}
      </div>

      <PageStrip />

      <div className="statusbar">
        <span>{getPageFrame(document).width} × {getPageFrame(document).height}px</span>
        <select
          className="page-select"
          value={getActivePageId(document)}
          onChange={(event) => execute({ type: 'page.select', payload: { id: event.target.value } })}
          title="Active page"
        >
          {document.pages.map((page) => <option key={page.id} value={page.id}>{page.name}</option>)}
        </select>
        <button className="icon-button small" onClick={() => execute({ type: 'page.add', payload: {} })} title="Add page"><Plus size={14} /></button>
        <button className="icon-button small" onClick={() => execute({ type: 'page.duplicate', payload: {} })} title="Duplicate page"><Copy size={14} /></button>
        <button className="icon-button small" onClick={() => setDuplicateFormatOpen(true)} title="Duplicate to format"><CopyPlus size={14} /></button>
        <button className="icon-button small" onClick={() => setVariantsOpen(true)} title="Create format variants"><Layers size={14} /></button>
        <button className="icon-button small" onClick={() => {
          const id = getActivePageId(document);
          const current = document.pages.find((page) => page.id === id)?.name ?? '';
          const name = window.prompt('Tên page', current);
          if (name?.trim()) execute({ type: 'page.rename', payload: { id, name: name.trim() } });
        }} title="Rename page"><Pencil size={14} /></button>
        <button className="icon-button small" disabled={document.pages.length <= 1} onClick={() => {
          if (window.confirm('Xóa page hiện tại và các object trong page?')) execute({ type: 'page.delete', payload: {} });
        }} title="Delete page"><Trash2 size={14} /></button>
        <span>{getPageElements(document).length} objects</span>
        <span>{selectedIds.length ? `${selectedIds.length} selected` : 'No selection'}</span>
        <button className="status-button" onClick={runValidation} title="Validate document"><ShieldCheck size={14} /> Validate</button>
        <div className="status-spacer" />
        <button className="icon-button small" onClick={() => zoomBy(1 / 1.2)} title="Zoom out"><Minus size={15} /></button>
        <button className="zoom-value" data-zoom={zoom} onClick={() => rendererRef.current?.setZoom(1)}>{Math.round(zoom * 100)}%</button>
        <button className="icon-button small" onClick={() => zoomBy(1.2)} title="Zoom in"><Plus size={15} /></button>
        <button className="icon-button small" onClick={() => {
          const frame = getPageFrame(document);
          rendererRef.current?.fit(frame.width, frame.height);
        }} title="Fit to screen"><Maximize size={15} /></button>
      </div>

      {duplicateFormatOpen && <Suspense fallback={null}><FormatPresetDialog mode="duplicate-page" onClose={() => setDuplicateFormatOpen(false)} onApply={(selection) => execute({ type: 'preset.duplicatePage', payload: { ...selection } as Record<string, unknown> })} /></Suspense>}
      {variantsOpen && <Suspense fallback={null}><CreateVariantsDialog sourcePageId={getActivePageId(document)} onClose={() => setVariantsOpen(false)} /></Suspense>}

      {validation && (
        <div className="validation-popover">
          <div className="popover-title">
            <strong>{validationTitle}</strong>
            <button className="tiny-icon" onClick={() => { setValidation(undefined); setPreview(undefined); }}><X size={14} /></button>
          </div>
          {validation.issues.length === 0 && <p>Không phát hiện lỗi hoặc cảnh báo validation. Preview visual inspection có sẵn cho Agent.</p>}
          {validation.issues.length > 0 && (
            <ul>
              {validation.issues.slice(0, 8).map((issue, index) => (
                <li key={`${issue.code}-${issue.elementId ?? index}`} className={issue.severity}>
                  <code>{issue.code}</code> {issue.message}
                </li>
              ))}
            </ul>
          )}
          {preview && <img src={preview} alt="Validation preview" />}
        </div>
      )}
    </main>
  );
}
