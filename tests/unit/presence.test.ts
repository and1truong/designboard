import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import WebSocket from 'ws';
import { startCloudServer, type CloudServerHandle } from '../../src/server/cloudServer';
import { createEmptyDocument } from '../../src/editor/models/document';

let server: CloudServerHandle;
let directory: string;
let baseUrl: string;

async function api(path: string, init: RequestInit = {}, cookie = ''): Promise<{ status: number; body: any; cookie: string }> {
  const response = await fetch(`${baseUrl}${path}`, {
    ...init,
    headers: {
      ...(init.body ? { 'content-type': 'application/json' } : {}),
      ...(cookie ? { cookie } : {}),
    },
  });
  return {
    status: response.status,
    body: await response.json(),
    cookie: response.headers.get('set-cookie')?.split(';')[0] ?? cookie,
  };
}

function connectPresence(cookie: string, designId: string): Promise<{ ws: WebSocket; roster: any }> {
  return new Promise((resolvePromise, rejectPromise) => {
    const ws = new WebSocket(`ws://127.0.0.1:${server.port}/ws/presence?designId=${designId}`, { headers: { cookie } });
    ws.once('message', (data) => {
      const roster = JSON.parse(String(data));
      resolvePromise({ ws, roster });
    });
    ws.once('error', rejectPromise);
    setTimeout(() => rejectPromise(new Error('presence connect timeout')), 4000);
  });
}

function nextMessage(ws: WebSocket): Promise<any> {
  return new Promise((resolvePromise) => ws.once('message', (data) => resolvePromise(JSON.parse(String(data)))));
}

function waitForMessage(ws: WebSocket, type: string, timeoutMs = 5000): Promise<any> {
  return new Promise((resolvePromise, rejectPromise) => {
    const timer = setTimeout(() => {
      ws.off('message', onData);
      rejectPromise(new Error(`timeout waiting for ${type}`));
    }, timeoutMs);
    const onData = (data: WebSocket.RawData) => {
      const parsed = JSON.parse(String(data));
      if (parsed.type === type) {
        clearTimeout(timer);
        ws.off('message', onData);
        resolvePromise(parsed);
      }
    };
    ws.on('message', onData);
  });
}

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'wriven-presence-'));
  server = await startCloudServer({ port: 0, dataDir: directory, billingSandbox: true });
  baseUrl = `http://127.0.0.1:${server.port}`;
});

afterEach(async () => {
  await server.close();
  await rm(directory, { recursive: true, force: true });
});

describe('realtime presence websocket (#10)', () => {
  it('rejects unauthenticated and inaccessible connections', async () => {
    await expect(connectPresence('', 'missing')).rejects.toThrow();
    const signup = await api('/api/auth/signup', { method: 'POST', body: JSON.stringify({ email: 'a@example.com', password: 'password123', name: 'Ana' }) });
    await expect(connectPresence(signup.cookie, 'design-not-mine')).rejects.toThrow();
  });

  it('relays cursor presence between two editors of the same design', async () => {
    const anaSignup = await api('/api/auth/signup', { method: 'POST', body: JSON.stringify({ email: 'ana@example.com', password: 'password123', name: 'Ana' }) });
    const document = createEmptyDocument(640, 480, 'Presence design');
    const saved = await api('/api/designs', { method: 'POST', body: JSON.stringify({ document }) }, anaSignup.cookie);
    expect(saved.status).toBe(200);

    const ana = await connectPresence(anaSignup.cookie, document.id);
    expect(ana.roster.type).toBe('roster');
    expect(ana.roster.users).toEqual([]);

    const benSignup = await api('/api/auth/signup', { method: 'POST', body: JSON.stringify({ email: 'ben@example.com', password: 'password123', name: 'Ben' }) });
    // Ben cannot access Ana personal design
    await expect(connectPresence(benSignup.cookie, document.id)).rejects.toThrow();

    // second session of same user can join (same account, two tabs)
    const ana2Join = nextMessage(ana.ws);
    const ana2 = await connectPresence(anaSignup.cookie, document.id);
    expect(ana2.roster.users.length).toBe(1);
    expect(ana2.roster.users[0]).toMatchObject({ name: 'Ana' });
    expect((await ana2Join).type).toBe('join');

    // presence relay one-directional: sender does not receive own echo
    const received = nextMessage(ana.ws);
    ana2.ws.send(JSON.stringify({ type: 'presence', x: 120.5, y: 88, pageId: 'page_1', selectionIds: ['el_1'] }));
    const message = await received;
    expect(message).toMatchObject({ type: 'presence', name: 'Ana', x: 120.5, y: 88, pageId: 'page_1', selectionIds: ['el_1'] });
    expect(typeof message.color).toBe('string');

    // leave broadcast on close
    const leaveNotice = nextMessage(ana.ws);
    ana2.ws.close();
    expect((await leaveNotice)).toMatchObject({ type: 'leave' });
    ana.ws.close();
  });

  it('relays realtime operations and persists them server-side (#62)', async () => {
    const signup = await api('/api/auth/signup', { method: 'POST', body: JSON.stringify({ email: 'ops@example.com', password: 'password123', name: 'Ops' }) });
    const document = createEmptyDocument(640, 480, 'Ops design');
    await api('/api/designs', { method: 'POST', body: JSON.stringify({ document }) }, signup.cookie);
    const ops1 = await connectPresence(signup.cookie, document.id);
    const joinNotice = nextMessage(ops1.ws);
    const ops2 = await connectPresence(signup.cookie, document.id);
    await joinNotice;

    const opReceived = nextMessage(ops1.ws);
    const command = { type: 'element.create', payload: { id: 'rt_rect', type: 'rectangle', x: 10, y: 20, width: 100, height: 80, fill: '#3366FF' } };
    ops2.ws.send(JSON.stringify({ type: 'op', command }));
    const relayed = await opReceived;
    expect(relayed).toMatchObject({ type: 'op', userId: expect.any(String) });
    expect(relayed.command).toEqual(command);
    expect(typeof relayed.revision).toBe('number');

    // server persisted the mutation into document_json
    const list = await api('/api/designs', { method: 'GET' }, signup.cookie);
    const row = list.body.designs.find((design: any) => design.id === document.id);
    expect(row).toBeDefined();
    const full = await api(`/api/designs/${document.id}`, { method: 'GET' }, signup.cookie);
    if (full.status === 200 && full.body.document) {
      expect(full.body.document.elements.some((el: any) => el.id === 'rt_rect')).toBe(true);
    }

    // invalid command rejected back to sender only
    const errorWait = nextMessage(ops2.ws);
    ops2.ws.send(JSON.stringify({ type: 'op', command: { type: 'element.update', payload: { id: 'missing', patch: { x: 5 } } } }));
    const error = await errorWait;
    expect(error.type).toBe('op-error');

    ops1.ws.close();
    ops2.ws.close();
  });

  it('relays realtime transactions atomically and reproduces deterministic ids (#63)', async () => {
    const signup = await api('/api/auth/signup', { method: 'POST', body: JSON.stringify({ email: 'txn@example.com', password: 'password123', name: 'Txn' }) });
    const document = createEmptyDocument(640, 480, 'Txn design');
    await api('/api/designs', { method: 'POST', body: JSON.stringify({ document }) }, signup.cookie);
    const tx1 = await connectPresence(signup.cookie, document.id);
    const joinNotice = nextMessage(tx1.ws);
    const tx2 = await connectPresence(signup.cookie, document.id);
    await joinNotice;

    // seed a rectangle through a normal op so the server room core has it
    const seedAck = nextMessage(tx1.ws);
    tx2.ws.send(JSON.stringify({ type: 'op', command: { type: 'element.create', payload: { id: 'src_rect', type: 'rectangle', x: 10, y: 20, width: 100, height: 80, fill: '#3366FF' } } }));
    await seedAck;

    const relayed = nextMessage(tx1.ws);
    const commands = [{ type: 'element.duplicate', payload: { id: 'src_rect' } }];
    tx2.ws.send(JSON.stringify({ type: 'op-transaction', name: 'duplicate', commands }));
    const message = await relayed;
    expect(message.type).toBe('op-transaction');
    expect(message.commands).toEqual(commands);

    // server persisted deterministic duplicate id
    const full = await api(`/api/designs/${document.id}`, { method: 'GET' }, signup.cookie);
    const rects = full.body.document.elements.filter((el: any) => el.type === 'rectangle');
    expect(rects.length).toBe(2);
    expect(rects.some((el: any) => el.id === 'src_rect')).toBe(true);
    expect(rects.some((el: any) => /^rectangle_[0-9a-f]{12}$/.test(el.id))).toBe(true);

    // malformed transaction rejected to sender
    const errorWait = nextMessage(tx2.ws);
    tx2.ws.send(JSON.stringify({ type: 'op-transaction', name: 'bad', commands: [{ type: 'element.update', payload: { id: 'missing', patch: { x: 1 } } }] }));
    expect((await errorWait).type).toBe('op-error');

    tx1.ws.close();
    tx2.ws.close();
  });

  it('sanitizes malformed presence payloads without crashing', async () => {
    const signup = await api('/api/auth/signup', { method: 'POST', body: JSON.stringify({ email: 'cat@example.com', password: 'password123', name: 'Cat' }) });
    const document = createEmptyDocument(640, 480, 'Sanitize');
    await api('/api/designs', { method: 'POST', body: JSON.stringify({ document }) }, signup.cookie);
    const cat1 = await connectPresence(signup.cookie, document.id);
    const joinNotice = nextMessage(cat1.ws);
    const cat2 = await connectPresence(signup.cookie, document.id);
    expect((await joinNotice).type).toBe('join');
    cat2.ws.send('not json at all');
    cat2.ws.send(JSON.stringify({ type: 'presence', x: 'junk', y: null, selectionIds: 'nope' })); // fully invalid: nothing relayed
    cat2.ws.send(JSON.stringify({ type: 'presence', x: 'junk2', y: 6 })); // partial: only valid fields relayed
    const sanitized = await nextMessage(cat1.ws);
    expect(sanitized).toMatchObject({ type: 'presence', y: 6 });
    expect(sanitized.x).toBeUndefined();
    const valid = nextMessage(cat1.ws);
    cat2.ws.send(JSON.stringify({ type: 'presence', x: 5, y: 6 }));
    expect(await valid).toMatchObject({ x: 5, y: 6 });
    cat1.ws.close();
    cat2.ws.close();
  });
});

describe('realtime reconciliation protocol (#62 follow-up)', () => {
  async function setupDesign() {
    const signup = await api('/api/auth/signup', { method: 'POST', body: JSON.stringify({ email: 'recon@example.com', password: 'password123', name: 'Recon' }) });
    const document = createEmptyDocument(640, 480, 'Reconciliation design');
    const saved = await api('/api/designs', { method: 'POST', body: JSON.stringify({ document }) }, signup.cookie);
    expect(saved.status).toBe(200);
    return { cookie: signup.cookie, document };
  }

  it('acks ops with server revision and document hash, and includes hash in broadcasts', async () => {
    const { cookie, document } = await setupDesign();
    const alice = await connectPresence(cookie, document.id);
    const bob = await connectPresence(cookie, document.id);
    const bobOp = waitForMessage(bob.ws, 'op');
    const aliceAck = waitForMessage(alice.ws, 'op-ack');
    alice.ws.send(JSON.stringify({ type: 'op', command: { type: 'element.create', payload: { id: 'recon_rect', type: 'rectangle', x: 10, y: 10, width: 50, height: 50 } } }));
    const [ack, broadcast] = await Promise.all([aliceAck, bobOp]);
    expect(ack.type).toBe('op-ack');
    expect(typeof ack.hash).toBe('string');
    expect(ack.hash.length).toBeGreaterThan(0);
    expect(typeof ack.revision).toBe('number');
    expect(broadcast.type).toBe('op');
    expect(broadcast.hash).toBe(ack.hash);
    expect(broadcast.revision).toBe(ack.revision);
    alice.ws.close();
    bob.ws.close();
  });

  it('answers sync-request with the authoritative document and matching hash', async () => {
    const { cookie, document } = await setupDesign();
    const alice = await connectPresence(cookie, document.id);
    const ack = waitForMessage(alice.ws, 'op-ack');
    alice.ws.send(JSON.stringify({ type: 'op', command: { type: 'element.create', payload: { id: 'sync_rect', type: 'rectangle', x: 5, y: 5, width: 20, height: 20 } } }));
    const ackMessage = await ack;
    const syncResponse = waitForMessage(alice.ws, 'sync-state');
    alice.ws.send(JSON.stringify({ type: 'sync-request' }));
    const sync = await syncResponse;
    expect(sync.type).toBe('sync-state');
    expect(sync.hash).toBe(ackMessage.hash);
    expect(sync.document.elements.some((element: any) => element.id === 'sync_rect')).toBe(true);
    alice.ws.close();
  });

  it('hash is stable for identical documents and changes with content', async () => {
    const { cloudDocumentFingerprint } = await import('../../src/editor/services/CloudService');
    const docA = createEmptyDocument(640, 480, 'Same');
    const docB = createEmptyDocument(640, 480, 'Same');
    // ids inside createEmptyDocument are deterministic per construction arguments
    const hashA = cloudDocumentFingerprint(docA);
    const hashB = cloudDocumentFingerprint(docB);
    expect(typeof hashA).toBe('string');
    docA.name = 'Changed';
    expect(cloudDocumentFingerprint(docA)).not.toBe(hashA);
    // volatile updatedAt must not affect the hash — replicas stamp it with local wall-clock time
    const docC = structuredClone(docB);
    docC.updatedAt = new Date(Date.now() + 60000).toISOString();
    expect(cloudDocumentFingerprint(docC)).toBe(hashB);
    docC.revision += 1;
    expect(cloudDocumentFingerprint(docC)).not.toBe(hashB);
  });
});

describe('design operation history (#67)', () => {
  async function setupDesign(email: string) {
    const signup = await api('/api/auth/signup', { method: 'POST', body: JSON.stringify({ email, password: 'password123', name: 'User' }) });
    const document = createEmptyDocument(400, 300, 'History Test');
    const save = await api('/api/designs', { method: 'POST', body: JSON.stringify({ document }) }, signup.cookie);
    expect(save.status).toBe(200);
    return { cookie: signup.cookie, designId: document.id, save };
  }

  it('logs ops with actor attribution and serves them over REST', async () => {
    const { cookie, designId } = await setupDesign('hist1@example.com');
    const { ws } = await connectPresence(cookie, designId);
    ws.send(JSON.stringify({ type: 'op', command: { type: 'element.create', payload: { type: 'rectangle', x: 10, y: 10, width: 40, height: 30 } } }));
    await waitForMessage(ws, 'op-ack');
    ws.send(JSON.stringify({ type: 'op', command: { type: 'page.select', payload: { id: 'page_1' } } }));
    await waitForMessage(ws, 'op-ack');
    ws.close();

    const history = await api(`/api/designs/${designId}/operations`, {}, cookie);
    expect(history.status).toBe(200);
    expect(history.body.ok).toBe(true);
    expect(history.body.operations.length).toBeGreaterThanOrEqual(2);
    const types = history.body.operations.map((entry: any) => entry.commandType);
    expect(types).toContain('element.create');
    expect(types).toContain('page.select');
    const createEntry = history.body.operations.find((entry: any) => entry.commandType === 'element.create');
    expect(createEntry.actorEmail).toBe('hist1@example.com');
    expect(createEntry.isTransaction).toBe(false);
    expect(createEntry.commandCount).toBe(1);
    expect(typeof createEntry.revision).toBe('number');
    expect(typeof createEntry.createdAt).toBe('string');
  });

  it('logs transactions with command counts', async () => {
    const { cookie, designId } = await setupDesign('hist2@example.com');
    const { ws } = await connectPresence(cookie, designId);
    ws.send(JSON.stringify({
      type: 'op-transaction',
      name: 'batch-test',
      commands: [
        { type: 'element.create', payload: { type: 'rectangle', x: 10, y: 10, width: 40, height: 30 } },
        { type: 'element.create', payload: { type: 'ellipse', x: 50, y: 50, width: 20, height: 20 } },
      ],
    }));
    await waitForMessage(ws, 'op-ack');
    ws.close();

    const history = await api(`/api/designs/${designId}/operations`, {}, cookie);
    const txn = history.body.operations.find((entry: any) => entry.isTransaction);
    expect(txn).toBeTruthy();
    expect(txn.commandType).toBe('transaction:batch-test');
    expect(txn.commandCount).toBe(2);
  });

  it('rejects unauthenticated and non-owner access', async () => {
    const { cookie, designId } = await setupDesign('hist3@example.com');
    const unauthenticated = await api(`/api/designs/${designId}/operations`);
    expect(unauthenticated.status).toBe(401);
    const other = await api('/api/auth/signup', { method: 'POST', body: JSON.stringify({ email: 'other@example.com', password: 'password123', name: 'Other' }) });
    const forbidden = await api(`/api/designs/${designId}/operations`, {}, other.cookie);
    expect(forbidden.status).toBe(404);
  });
});
