export type PresenceUserState = {
  clientId: string;
  userId: string;
  name: string;
  color: string;
  x?: number;
  y?: number;
  pageId?: string;
  selectionIds?: string[];
};

export type PresenceClientHandlers = {
  onRoster: (self: string, users: PresenceUserState[]) => void;
  onJoin: (user: PresenceUserState) => void;
  onPresence: (user: PresenceUserState) => void;
  onLeave: (clientId: string) => void;
  onOp?: (message: { command: unknown; revision: number; userId: string }) => void;
  onOpTransaction?: (message: { name: string; commands: unknown[]; revision: number; userId: string }) => void;
  onOpError?: (error: string) => void;
  // Server-authoritative state notifications used for divergence detection (#62 follow-up).
  onServerState?: (state: { revision: number; hash: string }) => void;
  onSyncState?: (state: { document: unknown; revision: number; hash: string }) => void;
  onClose?: () => void;
};

// Module-level registry so non-React code (editorStore execute) can forward operations
// through the active collaboration channel without prop drilling.
let activeClient: PresenceClient | undefined;
export function registerActivePresenceClient(client: PresenceClient | undefined): void {
  activeClient = client;
}
export function getActivePresenceClient(): PresenceClient | undefined {
  return activeClient;
}

export type PresenceClient = {
  report: (state: { x?: number; y?: number; pageId?: string; selectionIds?: string[] }) => void;
  reportOp: (command: unknown) => void;
  reportTransaction: (name: string, commands: unknown[]) => void;
  requestSync: () => void;
  close: () => void;
  readonly connected: boolean;
  readonly pendingOps: number;
};

// Realtime presence channel (#10): relays cursor/selection state between editors of the
// same cloud design. Best-effort with reconnect; presence data is ephemeral by design.
export function connectPresenceClient(input: { designId: string; workspaceId?: string | null }, handlers: PresenceClientHandlers): PresenceClient {
  let socket: WebSocket | undefined;
  let closed = false;
  let reconnectTimer: number | undefined;
  let lastState: { x?: number; y?: number; pageId?: string; selectionIds?: string[] } = {};
  let attempts = 0;
  let pendingOps = 0;

  const url = () => {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const params = new URLSearchParams({ designId: input.designId });
    if (input.workspaceId) params.set('workspaceId', input.workspaceId);
    return `${protocol}//${window.location.host}/ws/presence?${params.toString()}`;
  };

  const connect = () => {
    if (closed) return;
    socket = new WebSocket(url());
    socket.onmessage = (event) => {
      let message: Record<string, unknown>;
      try {
        message = JSON.parse(String(event.data)) as Record<string, unknown>;
      } catch {
        return;
      }
      if (message.type === 'roster') {
        attempts = 0;
        handlers.onRoster(String(message.self ?? ''), (Array.isArray(message.users) ? message.users : []) as PresenceUserState[]);
      } else if (message.type === 'join') {
        handlers.onJoin(message as unknown as PresenceUserState);
      } else if (message.type === 'presence') {
        handlers.onPresence(message as unknown as PresenceUserState);
      } else if (message.type === 'leave') {
        handlers.onLeave(String(message.clientId ?? ''));
      } else if (message.type === 'op') {
        handlers.onOp?.({ command: message.command, revision: Number(message.revision ?? 0), userId: String(message.userId ?? '') });
        if (typeof message.hash === 'string') handlers.onServerState?.({ revision: Number(message.revision ?? 0), hash: message.hash });
      } else if (message.type === 'op-transaction') {
        handlers.onOpTransaction?.({ name: String(message.name ?? 'transaction'), commands: Array.isArray(message.commands) ? message.commands : [], revision: Number(message.revision ?? 0), userId: String(message.userId ?? '') });
        if (typeof message.hash === 'string') handlers.onServerState?.({ revision: Number(message.revision ?? 0), hash: message.hash });
      } else if (message.type === 'op-ack') {
        pendingOps = Math.max(0, pendingOps - 1);
        if (typeof message.hash === 'string') handlers.onServerState?.({ revision: Number(message.revision ?? 0), hash: message.hash });
      } else if (message.type === 'sync-state') {
        if (message.document && typeof message.hash === 'string') {
          handlers.onSyncState?.({ document: message.document, revision: Number(message.revision ?? 0), hash: message.hash });
        }
      } else if (message.type === 'op-error') {
        handlers.onOpError?.(String(message.error ?? 'operation rejected'));
      }
    };
    socket.onclose = () => {
      handlers.onClose?.();
      if (closed) return;
      attempts += 1;
      const delay = Math.min(10000, 500 * 2 ** Math.min(attempts, 5));
      reconnectTimer = window.setTimeout(connect, delay);
    };
  };
  connect();

  return {
    reportOp(command) {
      if (socket?.readyState === WebSocket.OPEN) {
        pendingOps += 1;
        socket.send(JSON.stringify({ type: 'op', command }));
      }
    },
    reportTransaction(name, commands) {
      if (socket?.readyState === WebSocket.OPEN) {
        pendingOps += 1;
        socket.send(JSON.stringify({ type: 'op-transaction', name, commands }));
      }
    },
    requestSync() {
      if (socket?.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify({ type: 'sync-request' }));
      }
    },
    report(state) {
      lastState = { ...lastState, ...state };
      if (socket?.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify({ type: 'presence', ...state }));
      }
    },
    close() {
      closed = true;
      if (reconnectTimer !== undefined) window.clearTimeout(reconnectTimer);
      socket?.close();
    },
    get connected() {
      return socket?.readyState === WebSocket.OPEN;
    },
    get pendingOps() {
      return pendingOps;
    },
  };
}
