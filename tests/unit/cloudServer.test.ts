import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createEmptyDocument } from '../../src/editor/models/document';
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
    expect((await api('/api/auth/me', {}, cookie)).status).toBe(401);
  });
});
