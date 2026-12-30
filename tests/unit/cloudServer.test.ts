import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { EditorCore } from '../../src/editor/core/EditorCore';
import { createEmptyDocument, type DesignDocument } from '../../src/editor/models/document';
import { cloudDocumentFingerprint } from '../../src/editor/services/CloudService';
import { startCloudServer, type CloudServerHandle } from '../../src/server/cloudServer';

let directory: string;
let server: CloudServerHandle;
let baseUrl: string;

async function api(path: string, init: RequestInit = {}, cookie = ''): Promise<{ status: number; body: any; cookie: string }> {
  const response = await fetch(`${baseUrl}${path}`, {
    ...init,
    headers: {
      ...(init.body ? { 'content-type': 'application/json' } : {}),
      ...(cookie ? { cookie } : {}),
      ...init.headers,
    },
  });
  return {
    status: response.status,
    body: await response.json(),
    cookie: response.headers.get('set-cookie')?.split(';')[0] ?? cookie,
  };
}

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'wriven-cloud-'));
  server = await startCloudServer({ port: 0, dataDir: directory });
  baseUrl = `http://127.0.0.1:${server.port}`;
});

afterEach(async () => {
  await server.close();
  await rm(directory, { recursive: true, force: true });
});

describe('cloud server', () => {

  it('fingerprints canonical document content independent of key order and schema defaults', () => {
    const core = new EditorCore(createEmptyDocument(640, 480, 'Fingerprint'));
    const created = core.execute({ type: 'element.create', payload: { id: 'shape', type: 'ellipse', x: 20, y: 30, width: 100, height: 90 } });
    expect(created.ok).toBe(true);
    const document = core.getDocument();
    const fingerprint = cloudDocumentFingerprint(document);

    const reversedElement = Object.fromEntries(Object.entries(document.elements[0]).reverse());
    const reversedDocument = Object.fromEntries(
      Object.entries({ ...document, elements: [reversedElement] }).reverse(),
    ) as DesignDocument;
    expect(cloudDocumentFingerprint(reversedDocument)).toBe(fingerprint);

    const missingDefaults = structuredClone(document) as DesignDocument & { elements: Array<Record<string, unknown>> };
    delete (missingDefaults.elements[0] as Record<string, unknown>).rotation;
    delete (missingDefaults.elements[0] as Record<string, unknown>).tags;
    expect(cloudDocumentFingerprint(missingDefaults)).toBe(fingerprint);
  });

  it('signs up, authenticates with HttpOnly sessions, and isolates cloud documents per user', async () => {
    const weak = await api('/api/auth/signup', { method: 'POST', body: JSON.stringify({ email: 'weak@example.com', password: 'short' }) });
    expect(weak.status).toBe(400);

    const signup = await api('/api/auth/signup', { method: 'POST', body: JSON.stringify({ email: 'one@example.com', password: 'password123', name: 'One' }) });
    expect(signup.status).toBe(200);
    expect(signup.body.user).toMatchObject({ email: 'one@example.com', name: 'One' });
    expect(signup.cookie).toContain('wriven_session=');
    const cookie = signup.cookie;

    const me = await api('/api/auth/me', {}, cookie);
    expect(me.status).toBe(200);
    expect(me.body.user.email).toBe('one@example.com');

    const badLogin = await api('/api/auth/login', { method: 'POST', body: JSON.stringify({ email: 'one@example.com', password: 'wrong-password' }) });
    expect(badLogin.status).toBe(401);
    const login = await api('/api/auth/login', { method: 'POST', body: JSON.stringify({ email: 'one@example.com', password: 'password123' }) });
    expect(login.status).toBe(200);

    const document = createEmptyDocument(640, 480, 'Cloud design');
    const saved = await api('/api/designs', { method: 'POST', body: JSON.stringify({ document }) }, cookie);
    expect(saved.status).toBe(200);
    expect(saved.body.design).toMatchObject({ id: document.id, name: 'Cloud design', width: 640, height: 480 });

    const staleWrite = await api('/api/designs', { method: 'POST', body: JSON.stringify({ document }) }, cookie);
    expect(staleWrite.status).toBe(409);
    const conflictSafeWrite = await api('/api/designs', { method: 'POST', body: JSON.stringify({ document, baseRevision: saved.body.design.revision }) }, cookie);
    expect(conflictSafeWrite.status).toBe(200);
    expect(conflictSafeWrite.body.design.revision).toBe(saved.body.design.revision + 1);

    const listed = await api('/api/designs', {}, cookie);
    expect(listed.status).toBe(200);
    expect(listed.body.designs).toHaveLength(1);

    const loaded = await api(`/api/designs/${document.id}`, {}, cookie);
    expect(loaded.status).toBe(200);
    expect(loaded.body.document).toMatchObject({ id: document.id, width: 640, height: 480, activePageId: 'page_1' });

    const otherSignup = await api('/api/auth/signup', { method: 'POST', body: JSON.stringify({ email: 'two@example.com', password: 'password123' }) });
    const foreign = await api(`/api/designs/${document.id}`, {}, otherSignup.cookie);
    expect(foreign.status).toBe(404);

    const deleted = await api(`/api/designs/${document.id}`, { method: 'DELETE' }, cookie);
    expect(deleted.status).toBe(200);
    expect((await api('/api/designs', {}, cookie)).body.designs).toHaveLength(0);

    const logout = await api('/api/auth/logout', { method: 'POST' }, cookie);
    expect(logout.status).toBe(200);
    const signedOut = await api('/api/auth/me', {}, cookie);
    expect(signedOut.status).toBe(200);
    expect(signedOut.body.user).toBeNull();
  });

  it('shares documents with viewer/editor links, comments, presence, and revision conflicts', async () => {
    const signup = await api('/api/auth/signup', { method: 'POST', body: JSON.stringify({ email: 'owner@example.com', password: 'password123', name: 'Owner' }) });
    const cookie = signup.cookie;
    const document = createEmptyDocument(640, 480, 'Shared design');
    const saved = await api('/api/designs', { method: 'POST', body: JSON.stringify({ document }) }, cookie);
    expect(saved.status).toBe(200);
    const firstServerRevision = saved.body.design.revision;

    const badShare = await api(`/api/designs/${document.id}/shares`, { method: 'POST', body: JSON.stringify({ role: 'owner' }) }, cookie);
    expect(badShare.status).toBe(200);
    expect(badShare.body.share.role).toBe('viewer');
    const editorShare = await api(`/api/designs/${document.id}/shares`, { method: 'POST', body: JSON.stringify({ role: 'editor' }) }, cookie);
    expect(editorShare.status).toBe(200);
    const viewerToken = badShare.body.share.token;
    const editorToken = editorShare.body.share.token;

    const publicLoad = await api(`/api/shared/${viewerToken}`);
    expect(publicLoad.status).toBe(200);
    expect(publicLoad.body.access.role).toBe('viewer');
    expect(publicLoad.body.document).toMatchObject({ id: document.id, name: 'Shared design' });
    expect(publicLoad.body.design.serverRevision).toBe(firstServerRevision);

    const denied = await api(`/api/shared/${viewerToken}/document`, { method: 'POST', body: JSON.stringify({ document, baseRevision: firstServerRevision }) });
    expect(denied.status).toBe(403);

    const edited = structuredClone(document);
    edited.name = 'Edited by collaborator';
    const stale = await api(`/api/shared/${editorToken}/document`, { method: 'POST', body: JSON.stringify({ document: edited, baseRevision: firstServerRevision + 99 }) });
    expect(stale.status).toBe(409);
    expect(stale.body.serverRevision).toBe(firstServerRevision);

    const accepted = await api(`/api/shared/${editorToken}/document`, { method: 'POST', body: JSON.stringify({ document: edited, baseRevision: firstServerRevision }) });
    expect(accepted.status).toBe(200);
    expect(accepted.body.serverRevision).toBe(firstServerRevision + 1);

    const conflict = await api(`/api/shared/${editorToken}/document`, { method: 'POST', body: JSON.stringify({ document: edited, baseRevision: firstServerRevision }) });
    expect(conflict.status).toBe(409);
    expect(conflict.body.document.name).toBe('Edited by collaborator');

    const comment = await api(`/api/shared/${viewerToken}/comments`, {
      method: 'POST',
      body: JSON.stringify({ body: 'Please adjust headline', pageId: 'page_1', elementId: 'headline', authorName: 'Reviewer', clientId: 'client-a' }),
    });
    expect(comment.status).toBe(200);
    expect(comment.body.comment).toMatchObject({ body: 'Please adjust headline', authorName: 'Reviewer', pageId: 'page_1' });

    const presence = await api(`/api/shared/${viewerToken}/presence`, {
      method: 'POST',
      body: JSON.stringify({ clientId: 'client-a', name: 'Reviewer', pageId: 'page_1' }),
    });
    expect(presence.status).toBe(200);
    expect(presence.body.presence[0]).toMatchObject({ clientId: 'client-a', name: 'Reviewer', pageId: 'page_1' });

    const reloaded = await api(`/api/shared/${viewerToken}`);
    expect(reloaded.body.document.name).toBe('Edited by collaborator');
    expect(reloaded.body.comments).toHaveLength(1);
    expect(reloaded.body.presence).toHaveLength(1);

    const resolved = await api(`/api/shared/${viewerToken}/comments/${comment.body.comment.id}/resolve`, { method: 'POST', body: JSON.stringify({ resolved: true }) });
    expect(resolved.status).toBe(200);
    expect(resolved.body.resolvedAt).toBeTruthy();

    const ownerCollaboration = await api(`/api/designs/${document.id}/comments`, {}, cookie);
    expect(ownerCollaboration.status).toBe(200);
    expect(ownerCollaboration.body.comments).toHaveLength(1);

    const revoked = await api(`/api/designs/${document.id}/shares/${viewerToken}`, { method: 'DELETE' }, cookie);
    expect(revoked.status).toBe(200);
    expect((await api(`/api/shared/${viewerToken}`)).status).toBe(404);
    expect((await api(`/api/shared/${editorToken}`)).status).toBe(200);
  });

});
