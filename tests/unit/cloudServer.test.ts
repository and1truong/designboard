import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { scryptSync } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { EditorCore } from '../../src/editor/core/EditorCore';
import { DOCUMENT_COMPLEXITY_LIMITS, createEmptyDocument, type DesignDocument } from '../../src/editor/models/document';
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


function documentWithTooManyElements(): DesignDocument {
  const document = createEmptyDocument(640, 480, 'Too complex');
  document.elements = Array.from({ length: DOCUMENT_COMPLEXITY_LIMITS.elements + 1 }, (_, index) => ({
    id: `shape_${index}`,
    type: 'rectangle' as const,
    x: 0,
    y: 0,
    width: 10,
    height: 10,
  }));
  return document;
}

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'wriven-cloud-'));
  server = await startCloudServer({ port: 0, dataDir: directory, billingSandbox: true });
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


  it('exposes health, request-body error semantics, security headers, origin guard, and rate limits', async () => {
    const health = await api('/api/health');
    expect(health.status).toBe(200);
    expect(health.body).toMatchObject({ ok: true, status: 'ok' });

    const malformed = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{"email":',
    });
    expect(malformed.status).toBe(400);
    expect(malformed.headers.get('x-content-type-options')).toBe('nosniff');

    const crossSite = await api('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: 'nobody@example.com', password: 'password123' }),
      headers: { origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' },
    });
    expect(crossSite.status).toBe(403);
    const mismatchedOrigin = await api('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: 'nobody@example.com', password: 'password123' }),
      headers: { origin: 'https://evil.example' },
    });
    expect(mismatchedOrigin.status).toBe(403);

    for (let attempt = 0; attempt < 10; attempt += 1) {
      const wrong = await api('/api/auth/login', { method: 'POST', body: JSON.stringify({ email: 'missing-rate@example.com', password: 'wrong-password' }) });
      expect(wrong.status).toBe(401);
    }
    const limited = await api('/api/auth/login', { method: 'POST', body: JSON.stringify({ email: 'missing-rate@example.com', password: 'wrong-password' }) });
    expect(limited.status).toBe(429);
  });


  it('rejects oversized cloud saves with structured complexity errors', async () => {
    const signup = await api('/api/auth/signup', { method: 'POST', body: JSON.stringify({ email: 'complexity-owner@example.com', password: 'password123', name: 'Owner' }) });
    const response = await api('/api/designs', { method: 'POST', body: JSON.stringify({ document: documentWithTooManyElements() }) }, signup.cookie);
    expect(response.status).toBe(413);
    expect(response.body).toMatchObject({ ok: false, code: 'DOCUMENT_TOO_MANY_ELEMENTS' });
    expect(response.body.issues[0]).toMatchObject({ code: 'DOCUMENT_TOO_MANY_ELEMENTS', limit: DOCUMENT_COMPLEXITY_LIMITS.elements, actual: DOCUMENT_COMPLEXITY_LIMITS.elements + 1 });
  });

  it('rejects oversized shared-editor saves before persisting public link abuse', async () => {
    const signup = await api('/api/auth/signup', { method: 'POST', body: JSON.stringify({ email: 'complexity-share@example.com', password: 'password123', name: 'Owner' }) });
    const document = createEmptyDocument(640, 480, 'Shared complexity base');
    const saved = await api('/api/designs', { method: 'POST', body: JSON.stringify({ document }) }, signup.cookie);
    expect(saved.status).toBe(200);
    const share = await api(`/api/designs/${document.id}/shares`, { method: 'POST', body: JSON.stringify({ role: 'editor' }) }, signup.cookie);
    expect(share.status).toBe(200);

    const response = await api(`/api/shared/${share.body.share.token}/document`, {
      method: 'POST',
      body: JSON.stringify({ document: documentWithTooManyElements(), baseRevision: saved.body.design.revision }),
    });
    expect(response.status).toBe(413);
    expect(response.body).toMatchObject({ ok: false, code: 'DOCUMENT_TOO_MANY_ELEMENTS' });
    const reloaded = await api(`/api/shared/${share.body.share.token}`);
    expect(reloaded.body.document.elements).toHaveLength(0);
  });


  it('ignores spoofed X-Forwarded-For for rate limits unless the peer is trusted', async () => {
    const statuses: number[] = [];
    for (let attempt = 0; attempt < 12; attempt += 1) {
      const response = await api('/api/auth/login', {
        method: 'POST',
        headers: { 'x-forwarded-for': `203.0.113.${attempt}` },
        body: JSON.stringify({ email: 'xff-spoof@example.com', password: 'wrong-password' }),
      });
      statuses.push(response.status);
    }
    expect(statuses.slice(0, 10)).toEqual(Array.from({ length: 10 }, () => 401));
    expect(statuses.slice(10)).toEqual([429, 429]);
  });

  it('honors X-Forwarded-For only from configured trusted proxies', async () => {
    const trustedDirectory = await mkdtemp(join(tmpdir(), 'wriven-cloud-trusted-'));
    const trustedServer = await startCloudServer({ port: 0, dataDir: trustedDirectory, trustedProxies: ['127.0.0.1', '::1'] });
    const originalBaseUrl = baseUrl;
    baseUrl = `http://127.0.0.1:${trustedServer.port}`;
    try {
      const fixedStatuses: number[] = [];
      for (let attempt = 0; attempt < 11; attempt += 1) {
        const response = await api('/api/auth/login', {
          method: 'POST',
          headers: { 'x-forwarded-for': '198.51.100.10' },
          body: JSON.stringify({ email: 'xff-fixed@example.com', password: 'wrong-password' }),
        });
        fixedStatuses.push(response.status);
      }
      expect(fixedStatuses.slice(0, 10)).toEqual(Array.from({ length: 10 }, () => 401));
      expect(fixedStatuses[10]).toBe(429);

      const rotatingStatuses: number[] = [];
      for (let attempt = 0; attempt < 11; attempt += 1) {
        const response = await api('/api/auth/login', {
          method: 'POST',
          headers: { 'x-forwarded-for': `198.51.100.${attempt + 20}` },
          body: JSON.stringify({ email: 'xff-rotating@example.com', password: 'wrong-password' }),
        });
        rotatingStatuses.push(response.status);
      }
      expect(rotatingStatuses).toEqual(Array.from({ length: 11 }, () => 401));
    } finally {
      baseUrl = originalBaseUrl;
      await trustedServer.close();
      await rm(trustedDirectory, { recursive: true, force: true });
    }
  });

  it('rejects oversized JSON bodies with 413 instead of a generic server error', async () => {
    const smallDirectory = await mkdtemp(join(tmpdir(), 'wriven-cloud-small-limit-'));
    const smallServer = await startCloudServer({ port: 0, dataDir: smallDirectory, jsonLimitBytes: 1024 });
    try {
      const response = await fetch(`http://127.0.0.1:${smallServer.port}/api/auth/signup`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: `{"email":"oversized@example.com","password":"password123","name":"${'x'.repeat(2048)}"}`,
      });
      expect(response.status).toBe(413);
    } finally {
      await smallServer.close();
      await rm(smallDirectory, { recursive: true, force: true });
    }
  });

  it('deletes share access permanently when a cloud design is deleted and recreated', async () => {
    const signup = await api('/api/auth/signup', { method: 'POST', body: JSON.stringify({ email: 'cleanup@example.com', password: 'password123' }) });
    const cookie = signup.cookie;
    const document = createEmptyDocument(640, 480, 'Delete cleanup');
    expect((await api('/api/designs', { method: 'POST', body: JSON.stringify({ document }) }, cookie)).status).toBe(200);
    const share = await api(`/api/designs/${document.id}/shares`, { method: 'POST', body: JSON.stringify({ role: 'editor' }) }, cookie);
    expect(share.status).toBe(200);
    expect((await api(`/api/shared/${share.body.share.token}`)).status).toBe(200);

    expect((await api(`/api/designs/${document.id}`, { method: 'DELETE' }, cookie)).status).toBe(200);
    expect((await api('/api/designs', { method: 'POST', body: JSON.stringify({ document }) }, cookie)).status).toBe(200);
    expect((await api(`/api/shared/${share.body.share.token}`)).status).toBe(404);
  });


  it('enforces cloud design plan limits and sandbox upgrades', async () => {
    const signup = await api('/api/auth/signup', { method: 'POST', body: JSON.stringify({ email: 'billing@example.com', password: 'password123' }) });
    expect(signup.status).toBe(200);
    const cookie = signup.cookie;

    const initial = await api('/api/billing/status', {}, cookie);
    expect(initial.status).toBe(200);
    expect(initial.body.billing).toMatchObject({
      plan: 'free',
      subscriptionStatus: 'none',
      usage: { cloudDesigns: 0 },
      limits: { cloudDesigns: 3 },
    });
    expect(initial.body.billing.stripe.checkoutConfigured).toBe(false);
    expect((await api('/api/billing/checkout', { method: 'POST', body: JSON.stringify({ plan: 'pro' }) }, cookie)).status).toBe(503);
    expect((await api('/api/billing/portal', { method: 'POST', body: JSON.stringify({}) }, cookie)).status).toBe(503);

    for (let index = 0; index < 3; index += 1) {
      const document = createEmptyDocument(640, 480, `Limited ${index}`);
      const saved = await api('/api/designs', { method: 'POST', body: JSON.stringify({ document }) }, cookie);
      expect(saved.status).toBe(200);
    }

    const fourth = createEmptyDocument(640, 480, 'Limited fourth');
    const limited = await api('/api/designs', { method: 'POST', body: JSON.stringify({ document: fourth }) }, cookie);
    expect(limited.status).toBe(403);
    expect(limited.body.code).toBe('plan_limit_reached');
    expect(limited.body.billing.limits.cloudDesigns).toBe(3);

    const upgrade = await api('/api/billing/sandbox-plan', { method: 'POST', body: JSON.stringify({ plan: 'pro' }) }, cookie);
    expect(upgrade.status).toBe(200);
    expect(upgrade.body.billing).toMatchObject({ plan: 'pro', subscriptionStatus: 'active', limits: { cloudDesigns: 100 } });

    const savedFourth = await api('/api/designs', { method: 'POST', body: JSON.stringify({ document: fourth }) }, cookie);
    expect(savedFourth.status).toBe(200);
  });

  it('migrates legacy users to the billing schema without breaking login', async () => {
    const legacyDirectory = await mkdtemp(join(tmpdir(), 'wriven-cloud-legacy-'));
    const databasePath = join(legacyDirectory, 'wriven-cloud.sqlite');
    const legacy = new DatabaseSync(databasePath);
    const salt = '1234567890abcdef';
    legacy.exec(`
      CREATE TABLE users (
        id TEXT PRIMARY KEY,
        email TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        password_hash TEXT NOT NULL,
        created_at TEXT NOT NULL
      )
    `);
    legacy.prepare('INSERT INTO users (id, email, name, password_hash, created_at) VALUES (?, ?, ?, ?, ?)')
      .run('user_legacy', 'legacy@example.com', 'Legacy', `${salt}:${scryptSync('password123', salt, 64).toString('hex')}`, new Date().toISOString());
    legacy.close();

    const migratedServer = await startCloudServer({ port: 0, dataDir: legacyDirectory });
    const migratedBase = `http://127.0.0.1:${migratedServer.port}`;
    try {
      const loginResponse = await fetch(`${migratedBase}/api/auth/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'legacy@example.com', password: 'password123' }),
      });
      expect(loginResponse.status).toBe(200);
      const cookie = loginResponse.headers.get('set-cookie')?.split(';')[0] ?? '';
      const billingResponse = await fetch(`${migratedBase}/api/billing/status`, { headers: { cookie } });
      const billingBody = await billingResponse.json();
      expect(billingResponse.status).toBe(200);
      expect(billingBody.billing).toMatchObject({ plan: 'free', subscriptionStatus: 'none', limits: { cloudDesigns: 3 } });
    } finally {
      await migratedServer.close();
      await rm(legacyDirectory, { recursive: true, force: true });
    }
  });

  it('verifies Stripe webhook signatures and applies subscription lifecycle events', async () => {
    const previousSecret = process.env.STRIPE_WEBHOOK_SECRET;
    process.env.STRIPE_WEBHOOK_SECRET = 'whsec_test';
    const webhookDirectory = await mkdtemp(join(tmpdir(), 'wriven-cloud-webhook-'));
    const webhookServer = await startCloudServer({ port: 0, dataDir: webhookDirectory });
    const webhookBase = `http://127.0.0.1:${webhookServer.port}`;
    try {
      const signupResponse = await fetch(`${webhookBase}/api/auth/signup`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'stripe@example.com', password: 'password123' }),
      });
      const signupBody = await signupResponse.json();
      const cookie = signupResponse.headers.get('set-cookie')?.split(';')[0] ?? '';
      const userId = signupBody.user.id;

      async function postStripeEvent(event: unknown, tamper = false) {
        const payload = JSON.stringify(event);
        const timestamp = Math.floor(Date.now() / 1000);
        const { createHmac } = await import('node:crypto');
        const signature = createHmac('sha256', 'whsec_test').update(`${timestamp}.${tamper ? `${payload}x` : payload}`).digest('hex');
        return fetch(`${webhookBase}/api/billing/webhook`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'stripe-signature': `t=${timestamp},v1=${signature}` },
          body: payload,
        });
      }

      const bad = await postStripeEvent({ type: 'checkout.session.completed', data: { object: {} } }, true);
      expect(bad.status).toBe(401);

      const completed = await postStripeEvent({
        type: 'checkout.session.completed',
        data: { object: { metadata: { user_id: userId }, customer: 'cus_123', subscription: 'sub_123' } },
      });
      expect(completed.status).toBe(200);
      let billing = await (await fetch(`${webhookBase}/api/billing/status`, { headers: { cookie } })).json();
      expect(billing.billing).toMatchObject({ plan: 'pro', subscriptionStatus: 'active' });

      const deleted = await postStripeEvent({
        type: 'customer.subscription.deleted',
        data: { object: { id: 'sub_123', customer: 'cus_123', status: 'canceled' } },
      });
      expect(deleted.status).toBe(200);
      billing = await (await fetch(`${webhookBase}/api/billing/status`, { headers: { cookie } })).json();
      expect(billing.billing).toMatchObject({ plan: 'free', subscriptionStatus: 'canceled' });
    } finally {
      await webhookServer.close();
      await rm(webhookDirectory, { recursive: true, force: true });
      if (previousSecret === undefined) delete process.env.STRIPE_WEBHOOK_SECRET;
      else process.env.STRIPE_WEBHOOK_SECRET = previousSecret;
    }
  });

  it('creates Stripe checkout sessions with user metadata when configured', async () => {
    const previousSecret = process.env.STRIPE_SECRET_KEY;
    const previousPrice = process.env.STRIPE_PRICE_PRO;
    process.env.STRIPE_SECRET_KEY = 'sk_test_123';
    process.env.STRIPE_PRICE_PRO = 'price_pro_123';
    const stripeDirectory = await mkdtemp(join(tmpdir(), 'wriven-cloud-stripe-checkout-'));
    const stripeServer = await startCloudServer({ port: 0, dataDir: stripeDirectory });
    const stripeBase = `http://127.0.0.1:${stripeServer.port}`;
    const originalFetch = globalThis.fetch;
    const stripeRequests: Array<{ path: string; body: string }> = [];
    globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.startsWith('https://api.stripe.com/v1')) {
        stripeRequests.push({ path: url.replace('https://api.stripe.com/v1', ''), body: String(init?.body ?? '') });
        return new Response(JSON.stringify({ url: 'https://checkout.stripe.com/session-test' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return originalFetch(input, init);
    };
    try {
      const signupResponse = await originalFetch(`${stripeBase}/api/auth/signup`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'checkout@example.com', password: 'password123' }),
      });
      const signupBody = await signupResponse.json();
      const cookie = signupResponse.headers.get('set-cookie')?.split(';')[0] ?? '';

      const checkoutResponse = await originalFetch(`${stripeBase}/api/billing/checkout`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie },
        body: JSON.stringify({ plan: 'pro' }),
      });
      const checkoutBody = await checkoutResponse.json();
      expect(checkoutResponse.status).toBe(200);
      expect(checkoutBody.url).toBe('https://checkout.stripe.com/session-test');
      expect(stripeRequests).toHaveLength(1);
      expect(stripeRequests[0].path).toBe('/checkout/sessions');
      const params = new URLSearchParams(stripeRequests[0].body);
      expect(params.get('mode')).toBe('subscription');
      expect(params.get('line_items[0][price]')).toBe('price_pro_123');
      expect(params.get('customer_email')).toBe('checkout@example.com');
      expect(params.get('metadata[user_id]')).toBe(signupBody.user.id);
      expect(params.get('subscription_data[metadata][user_id]')).toBe(signupBody.user.id);
    } finally {
      globalThis.fetch = originalFetch;
      await stripeServer.close();
      await rm(stripeDirectory, { recursive: true, force: true });
      if (previousSecret === undefined) delete process.env.STRIPE_SECRET_KEY;
      else process.env.STRIPE_SECRET_KEY = previousSecret;
      if (previousPrice === undefined) delete process.env.STRIPE_PRICE_PRO;
      else process.env.STRIPE_PRICE_PRO = previousPrice;
    }
  });

  it('enforces workspace invite and owner/editor/viewer design permissions', async () => {
    const ownerSignup = await api('/api/auth/signup', { method: 'POST', body: JSON.stringify({ email: 'workspace-owner@example.com', password: 'password123', name: 'Owner' }) });
    const editorSignup = await api('/api/auth/signup', { method: 'POST', body: JSON.stringify({ email: 'workspace-editor@example.com', password: 'password123', name: 'Editor' }) });
    const viewerSignup = await api('/api/auth/signup', { method: 'POST', body: JSON.stringify({ email: 'workspace-viewer@example.com', password: 'password123', name: 'Viewer' }) });
    const outsiderSignup = await api('/api/auth/signup', { method: 'POST', body: JSON.stringify({ email: 'workspace-outsider@example.com', password: 'password123', name: 'Outsider' }) });
    const ownerCookie = ownerSignup.cookie;
    const editorCookie = editorSignup.cookie;
    const viewerCookie = viewerSignup.cookie;
    const outsiderCookie = outsiderSignup.cookie;

    const created = await api('/api/workspaces', { method: 'POST', body: JSON.stringify({ name: 'Launch Team' }) }, ownerCookie);
    expect(created.status).toBe(200);
    const workspace = created.body.workspace;
    expect(workspace).toMatchObject({ name: 'Launch Team', role: 'owner', memberCount: 1 });

    const editorInvite = await api(`/api/workspaces/${workspace.id}/invites`, { method: 'POST', body: JSON.stringify({ email: 'workspace-editor@example.com', role: 'editor' }) }, ownerCookie);
    expect(editorInvite.status).toBe(200);
    const viewerInvite = await api(`/api/workspaces/${workspace.id}/invites`, { method: 'POST', body: JSON.stringify({ email: 'workspace-viewer@example.com', role: 'viewer' }) }, ownerCookie);
    expect(viewerInvite.status).toBe(200);

    const wrongEmail = await api('/api/workspaces/accept-invite', { method: 'POST', body: JSON.stringify({ token: editorInvite.body.invite.token }) }, viewerCookie);
    expect(wrongEmail.status).toBe(403);
    const acceptedEditor = await api('/api/workspaces/accept-invite', { method: 'POST', body: JSON.stringify({ token: editorInvite.body.invite.token }) }, editorCookie);
    expect(acceptedEditor.status).toBe(200);
    expect(acceptedEditor.body.workspace).toMatchObject({ id: workspace.id, role: 'editor' });
    const acceptedViewer = await api('/api/workspaces/accept-invite', { method: 'POST', body: JSON.stringify({ token: viewerInvite.body.invite.token }) }, viewerCookie);
    expect(acceptedViewer.status).toBe(200);

    const downgradeInvite = await api(`/api/workspaces/${workspace.id}/invites`, { method: 'POST', body: JSON.stringify({ email: 'workspace-editor@example.com', role: 'viewer' }) }, ownerCookie);
    const acceptedDowngrade = await api('/api/workspaces/accept-invite', { method: 'POST', body: JSON.stringify({ token: downgradeInvite.body.invite.token }) }, editorCookie);
    expect(acceptedDowngrade.status).toBe(200);
    expect(acceptedDowngrade.body.workspace.role).toBe('editor');

    const details = await api(`/api/workspaces/${workspace.id}`, {}, editorCookie);
    expect(details.status).toBe(200);
    expect(details.body.members).toHaveLength(3);
    expect(details.body.invites).toHaveLength(0);

    const document = createEmptyDocument(640, 480, 'Workspace design');
    const ownerSave = await api('/api/designs', { method: 'POST', body: JSON.stringify({ document, workspaceId: workspace.id }) }, ownerCookie);
    expect(ownerSave.status).toBe(200);
    expect(ownerSave.body.design).toMatchObject({ workspaceId: workspace.id, workspaceName: 'Launch Team', workspaceRole: 'owner', ownerId: ownerSignup.body.user.id });

    const editorList = await api('/api/designs', {}, editorCookie);
    expect(editorList.status).toBe(200);
    expect(editorList.body.designs).toHaveLength(1);
    expect(editorList.body.designs[0]).toMatchObject({ id: document.id, workspaceId: workspace.id, workspaceName: 'Launch Team', workspaceRole: 'editor' });

    const editorLoad = await api(`/api/designs/${document.id}`, {}, editorCookie);
    expect(editorLoad.status).toBe(200);
    expect(editorLoad.body.access).toMatchObject({ role: 'editor', workspaceId: workspace.id });

    const edited = structuredClone(document);
    edited.name = 'Edited by workspace editor';
    const stale = await api('/api/designs', { method: 'POST', body: JSON.stringify({ document: edited, workspaceId: workspace.id, baseRevision: 999 }) }, editorCookie);
    expect(stale.status).toBe(409);
    const editorSave = await api('/api/designs', { method: 'POST', body: JSON.stringify({ document: edited, workspaceId: workspace.id, baseRevision: ownerSave.body.design.revision }) }, editorCookie);
    expect(editorSave.status).toBe(200);
    expect(editorSave.body.design.revision).toBe(ownerSave.body.design.revision + 1);

    expect((await api(`/api/designs/${document.id}`, {}, viewerCookie)).status).toBe(200);
    const viewerSave = await api('/api/designs', { method: 'POST', body: JSON.stringify({ document: edited, workspaceId: workspace.id, baseRevision: editorSave.body.design.revision }) }, viewerCookie);
    expect(viewerSave.status).toBe(403);
    expect((await api(`/api/designs/${document.id}/shares`, { method: 'POST', body: JSON.stringify({ role: 'viewer' }) }, editorCookie)).status).toBe(403);
    expect((await api(`/api/designs/${document.id}`, { method: 'DELETE' }, editorCookie)).status).toBe(403);

    const outsiderLoad = await api(`/api/designs/${document.id}`, {}, outsiderCookie);
    expect(outsiderLoad.status).toBe(404);
    expect((await api('/api/designs', {}, outsiderCookie)).body.designs).toHaveLength(0);

    const removed = await api(`/api/workspaces/${workspace.id}/members/${viewerSignup.body.user.id}`, { method: 'DELETE' }, ownerCookie);
    expect(removed.status).toBe(200);
    expect((await api(`/api/designs/${document.id}`, {}, viewerCookie)).status).toBe(404);

    const ownerDelete = await api(`/api/designs/${document.id}`, { method: 'DELETE' }, ownerCookie);
    expect(ownerDelete.status).toBe(200);
  });

  it('enforces workspace commercial entitlements and audits rename transfer design and share operations', async () => {
    const signupUser = async (email: string, name: string) => api('/api/auth/signup', { method: 'POST', body: JSON.stringify({ email, password: 'password123', name }) });
    const ownerSignup = await signupUser('commercial-owner@example.com', 'Owner');
    const editorSignup = await signupUser('commercial-editor@example.com', 'Editor');
    const viewerSignup = await signupUser('commercial-viewer@example.com', 'Viewer');
    const ownerCookie = ownerSignup.cookie;
    const editorCookie = editorSignup.cookie;
    const viewerCookie = viewerSignup.cookie;

    const created = await api('/api/workspaces', { method: 'POST', body: JSON.stringify({ name: 'Commercial Team' }) }, ownerCookie);
    expect(created.status).toBe(200);
    const workspace = created.body.workspace;
    expect(workspace.usage).toMatchObject({ seats: 1, limits: { ownedWorkspaces: 1, seatsPerWorkspace: 3 } });

    const secondWorkspace = await api('/api/workspaces', { method: 'POST', body: JSON.stringify({ name: 'Second Team' }) }, ownerCookie);
    expect(secondWorkspace.status).toBe(403);
    expect(secondWorkspace.body.code).toBe('workspace_plan_limit_reached');

    const editorInvite = await api(`/api/workspaces/${workspace.id}/invites`, { method: 'POST', body: JSON.stringify({ email: 'commercial-editor@example.com', role: 'editor' }) }, ownerCookie);
    const viewerInvite = await api(`/api/workspaces/${workspace.id}/invites`, { method: 'POST', body: JSON.stringify({ email: 'commercial-viewer@example.com', role: 'viewer' }) }, ownerCookie);
    expect(editorInvite.status).toBe(200);
    expect(viewerInvite.status).toBe(200);
    const overSeatInvite = await api(`/api/workspaces/${workspace.id}/invites`, { method: 'POST', body: JSON.stringify({ email: 'commercial-extra@example.com', role: 'viewer' }) }, ownerCookie);
    expect(overSeatInvite.status).toBe(403);
    expect(overSeatInvite.body.code).toBe('workspace_seat_limit_reached');

    expect((await api('/api/workspaces/accept-invite', { method: 'POST', body: JSON.stringify({ token: editorInvite.body.invite.token }) }, editorCookie)).status).toBe(200);
    expect((await api('/api/workspaces/accept-invite', { method: 'POST', body: JSON.stringify({ token: viewerInvite.body.invite.token }) }, viewerCookie)).status).toBe(200);

    const upgrade = await api('/api/billing/sandbox-plan', { method: 'POST', body: JSON.stringify({ plan: 'pro' }) }, ownerCookie);
    expect(upgrade.status).toBe(200);
    const proSecondWorkspace = await api('/api/workspaces', { method: 'POST', body: JSON.stringify({ name: 'Second Team' }) }, ownerCookie);
    expect(proSecondWorkspace.status).toBe(200);

    const document = createEmptyDocument(640, 480, 'Commercial workspace design');
    const saved = await api('/api/designs', { method: 'POST', body: JSON.stringify({ document, workspaceId: workspace.id }) }, ownerCookie);
    expect(saved.status).toBe(200);
    const share = await api(`/api/designs/${document.id}/shares`, { method: 'POST', body: JSON.stringify({ role: 'viewer' }) }, ownerCookie);
    expect(share.status).toBe(200);
    expect((await api(`/api/designs/${document.id}/shares/${share.body.share.token}`, { method: 'DELETE' }, ownerCookie)).status).toBe(200);

    const renamed = await api(`/api/workspaces/${workspace.id}/rename`, { method: 'POST', body: JSON.stringify({ name: 'Commercial Team Renamed' }) }, ownerCookie);
    expect(renamed.status).toBe(200);

    const transferred = await api(`/api/workspaces/${workspace.id}/transfer`, { method: 'POST', body: JSON.stringify({ userId: editorSignup.body.user.id }) }, ownerCookie);
    expect(transferred.status).toBe(200);
    expect(transferred.body.workspace.ownerId).toBe(editorSignup.body.user.id);
    expect(transferred.body.members.find((member: any) => member.id === ownerSignup.body.user.id)?.role).toBe('editor');
    expect(transferred.body.members.find((member: any) => member.id === editorSignup.body.user.id)?.role).toBe('owner');

    expect((await api(`/api/workspaces/${workspace.id}/rename`, { method: 'POST', body: JSON.stringify({ name: 'Old owner cannot rename' }) }, ownerCookie)).status).toBe(403);
    const renamedByNewOwner = await api(`/api/workspaces/${workspace.id}/rename`, { method: 'POST', body: JSON.stringify({ name: 'Editor Owned Team' }) }, editorCookie);
    expect(renamedByNewOwner.status).toBe(200);

    const details = await api(`/api/workspaces/${workspace.id}`, {}, editorCookie);
    expect(details.status).toBe(200);
    expect(details.body.workspace.role).toBe('owner');
    expect(details.body.usage.seats).toBe(3);
    const actions = details.body.auditLogs.map((entry: any) => entry.action);
    expect(actions).toEqual(expect.arrayContaining([
      'workspace.create',
      'invite.create',
      'invite.accept',
      'design.create',
      'share.create',
      'share.revoke',
      'workspace.rename',
      'workspace.transfer',
    ]));
    const transferEntry = details.body.auditLogs.find((entry: any) => entry.action === 'workspace.transfer');
    expect(JSON.parse(transferEntry.metadataJson ?? transferEntry.metadata_json ?? '{}')).toMatchObject({ newOwnerEmail: 'commercial-editor@example.com' });
  });

  it('prevents transfering ownership to a member at their workspace ownership limit', async () => {
    const ownerSignup = await api('/api/auth/signup', { method: 'POST', body: JSON.stringify({ email: 'transfer-owner@example.com', password: 'password123', name: 'Owner' }) });
    const targetSignup = await api('/api/auth/signup', { method: 'POST', body: JSON.stringify({ email: 'transfer-target@example.com', password: 'password123', name: 'Target' }) });
    const ownerCookie = ownerSignup.cookie;
    const targetCookie = targetSignup.cookie;
    const ownerWorkspace = await api('/api/workspaces', { method: 'POST', body: JSON.stringify({ name: 'Source Team' }) }, ownerCookie);
    const targetWorkspace = await api('/api/workspaces', { method: 'POST', body: JSON.stringify({ name: 'Target Team' }) }, targetCookie);
    expect(ownerWorkspace.status).toBe(200);
    expect(targetWorkspace.status).toBe(200);

    const invite = await api(`/api/workspaces/${ownerWorkspace.body.workspace.id}/invites`, { method: 'POST', body: JSON.stringify({ email: 'transfer-target@example.com', role: 'editor' }) }, ownerCookie);
    expect((await api('/api/workspaces/accept-invite', { method: 'POST', body: JSON.stringify({ token: invite.body.invite.token }) }, targetCookie)).status).toBe(200);
    const transferred = await api(`/api/workspaces/${ownerWorkspace.body.workspace.id}/transfer`, { method: 'POST', body: JSON.stringify({ userId: targetSignup.body.user.id }) }, ownerCookie);
    expect(transferred.status).toBe(403);
    expect(transferred.body.code).toBe('workspace_plan_limit_reached');
  });

  it('serves the production shell with restrictive security headers', async () => {
    const staticDirectory = await mkdtemp(join(tmpdir(), 'wriven-static-'));
    const dataDirectory = await mkdtemp(join(tmpdir(), 'wriven-static-data-'));
    await writeFile(join(staticDirectory, 'index.html'), '<!doctype html><title>Wriven</title>');
    const staticServer = await startCloudServer({ port: 0, dataDir: dataDirectory, staticDir: staticDirectory });
    try {
      const response = await fetch(`http://127.0.0.1:${staticServer.port}/`);
      expect(response.status).toBe(200);
      expect(response.headers.get('content-security-policy')).toContain("default-src 'self'");
      expect(response.headers.get('content-security-policy')).toContain("object-src 'none'");
      expect(response.headers.get('x-content-type-options')).toBe('nosniff');
      expect(response.headers.get('referrer-policy')).toBe('no-referrer');
    } finally {
      await staticServer.close();
      await rm(staticDirectory, { recursive: true, force: true });
      await rm(dataDirectory, { recursive: true, force: true });
    }
  });

  it('manages member roles, exports redacted workspace backups, and deletes workspaces transactionally', async () => {
    const ownerSignup = await api('/api/auth/signup', { method: 'POST', body: JSON.stringify({ email: 'lifecycle-owner@example.com', password: 'password123', name: 'Owner' }) });
    const editorSignup = await api('/api/auth/signup', { method: 'POST', body: JSON.stringify({ email: 'lifecycle-editor@example.com', password: 'password123', name: 'Editor' }) });
    const ownerCookie = ownerSignup.cookie;
    const editorCookie = editorSignup.cookie;

    const created = await api('/api/workspaces', { method: 'POST', body: JSON.stringify({ name: 'Lifecycle Team' }) }, ownerCookie);
    expect(created.status).toBe(200);
    const workspace = created.body.workspace;
    const invite = await api(`/api/workspaces/${workspace.id}/invites`, { method: 'POST', body: JSON.stringify({ email: 'lifecycle-editor@example.com', role: 'editor' }) }, ownerCookie);
    expect(invite.status).toBe(200);
    expect((await api('/api/workspaces/accept-invite', { method: 'POST', body: JSON.stringify({ token: invite.body.invite.token }) }, editorCookie)).status).toBe(200);

    const document = createEmptyDocument(640, 480, 'Lifecycle design');
    const saved = await api('/api/designs', { method: 'POST', body: JSON.stringify({ document, workspaceId: workspace.id }) }, ownerCookie);
    expect(saved.status).toBe(200);
    const share = await api(`/api/designs/${document.id}/shares`, { method: 'POST', body: JSON.stringify({ role: 'editor' }) }, ownerCookie);
    expect(share.status).toBe(200);
    const shareToken = share.body.share.token;
    const comment = await api(`/api/shared/${shareToken}/comments`, {
      method: 'POST',
      body: JSON.stringify({ body: 'Lifecycle comment', pageId: 'page_1', authorName: 'Reviewer', clientId: 'lifecycle-client' }),
    });
    expect(comment.status).toBe(200);
    const presence = await api(`/api/shared/${shareToken}/presence`, {
      method: 'POST',
      body: JSON.stringify({ clientId: 'lifecycle-client', name: 'Reviewer', pageId: 'page_1' }),
    });
    expect(presence.status).toBe(200);

    expect((await api(`/api/workspaces/${workspace.id}/members/${editorSignup.body.user.id}/role`, { method: 'POST', body: JSON.stringify({ role: 'viewer' }) }, editorCookie)).status).toBe(403);
    const demoted = await api(`/api/workspaces/${workspace.id}/members/${editorSignup.body.user.id}/role`, { method: 'POST', body: JSON.stringify({ role: 'viewer' }) }, ownerCookie);
    expect(demoted.status).toBe(200);
    expect(demoted.body.members.find((member: any) => member.id === editorSignup.body.user.id)?.role).toBe('viewer');
    const viewerSave = await api('/api/designs', { method: 'POST', body: JSON.stringify({ document, workspaceId: workspace.id, baseRevision: saved.body.design.revision }) }, editorCookie);
    expect(viewerSave.status).toBe(403);
    const ownerRoleUpdate = await api(`/api/workspaces/${workspace.id}/members/${ownerSignup.body.user.id}/role`, { method: 'POST', body: JSON.stringify({ role: 'viewer' }) }, ownerCookie);
    expect(ownerRoleUpdate.status).toBe(400);
    const promoted = await api(`/api/workspaces/${workspace.id}/members/${editorSignup.body.user.id}/role`, { method: 'POST', body: JSON.stringify({ role: 'editor' }) }, ownerCookie);
    expect(promoted.status).toBe(200);
    expect(promoted.body.members.find((member: any) => member.id === editorSignup.body.user.id)?.role).toBe('editor');

    expect((await api(`/api/workspaces/${workspace.id}/export`, { method: 'POST', body: '{}' }, editorCookie)).status).toBe(403);
    const exported = await api(`/api/workspaces/${workspace.id}/export`, { method: 'POST', body: '{}' }, ownerCookie);
    expect(exported.status).toBe(200);
    const backup = exported.body.backup;
    expect(backup).toMatchObject({ format: 'wriven-workspace-backup', version: 1 });
    expect(backup.workspace).toMatchObject({ id: workspace.id, name: 'Lifecycle Team', ownerId: ownerSignup.body.user.id });
    expect(backup.members).toHaveLength(2);
    expect(backup.invites[0]).toMatchObject({ email: 'lifecycle-editor@example.com', tokenRedacted: true });
    expect(backup.invites[0].token).toBeUndefined();
    expect(backup.designs).toHaveLength(1);
    expect(backup.designs[0]).toMatchObject({ id: document.id, ownerId: ownerSignup.body.user.id, name: 'Lifecycle design' });
    expect(backup.designs[0].document).toMatchObject({ id: document.id, width: 640, height: 480 });
    expect(backup.designs[0].comments).toHaveLength(1);
    expect(backup.designs[0].shares[0]).toMatchObject({ role: 'editor', tokenRedacted: true });
    expect(backup.designs[0].shares[0].token).toBeUndefined();
    expect(backup.designs[0].presenceExported).toBe(false);
    const auditActions = backup.auditLogs.map((entry: any) => entry.action);
    expect(auditActions).toEqual(expect.arrayContaining(['workspace.export', 'member.role', 'workspace.create']));
    const serializedBackup = JSON.stringify(backup);
    expect(serializedBackup).not.toContain(shareToken);
    expect(serializedBackup).not.toContain(invite.body.invite.token);
    expect(backup.auditLogs.find((entry: any) => entry.action === 'share.create')).toMatchObject({ targetId: null, targetTokenRedacted: true });

    expect((await api(`/api/workspaces/${workspace.id}/delete`, { method: 'POST', body: JSON.stringify({ confirmation: 'wrong name' }) }, ownerCookie)).status).toBe(400);
    expect((await api(`/api/workspaces/${workspace.id}/delete`, { method: 'POST', body: JSON.stringify({ confirmation: 'Lifecycle Team' }) }, editorCookie)).status).toBe(403);
    const deleted = await api(`/api/workspaces/${workspace.id}/delete`, { method: 'POST', body: JSON.stringify({ confirmation: 'Lifecycle Team' }) }, ownerCookie);
    expect(deleted.status).toBe(200);
    expect(deleted.body.removed).toMatchObject({ designs: 1, shares: 1, comments: 1, presence: 1, members: 2 });
    expect(deleted.body.removed.auditLogs).toBeGreaterThan(0);
    expect((await api(`/api/shared/${shareToken}`)).status).toBe(404);
    expect((await api(`/api/workspaces/${workspace.id}`, {}, ownerCookie)).status).toBe(404);
    expect((await api('/api/designs', {}, ownerCookie)).body.designs).toHaveLength(0);
    expect((await api('/api/workspaces', {}, editorCookie)).body.workspaces).toHaveLength(0);

    const imported = await api('/api/workspaces/import', { method: 'POST', body: JSON.stringify({ backup }) }, ownerCookie);
    expect(imported.status).toBe(200);
    expect(imported.body.restored).toEqual({ designs: 1, comments: 1 });
    const restoredWorkspace = imported.body.workspace;
    expect(restoredWorkspace.id).not.toBe(workspace.id);
    expect(restoredWorkspace).toMatchObject({ name: 'Lifecycle Team', ownerId: ownerSignup.body.user.id, role: 'owner' });
    const restoredDesignId = imported.body.idMap[document.id];
    expect(restoredDesignId).toBeTruthy();
    expect(restoredDesignId).not.toBe(document.id);

    const restoredDetails = await api(`/api/workspaces/${restoredWorkspace.id}`, {}, ownerCookie);
    expect(restoredDetails.status).toBe(200);
    expect(restoredDetails.body.usage.seats).toBe(1);
    expect((await api('/api/designs', {}, ownerCookie)).body.designs.filter((design: any) => design.workspaceId === restoredWorkspace.id)).toHaveLength(1);
    expect(restoredDetails.body.members).toHaveLength(1);
    expect(restoredDetails.body.members[0]).toMatchObject({ id: ownerSignup.body.user.id, role: 'owner' });
    expect(restoredDetails.body.invites).toHaveLength(0);
    expect(restoredDetails.body.auditLogs.map((entry: any) => entry.action)).toContain('workspace.import');

    const restoredDesign = await api(`/api/designs/${restoredDesignId}`, {}, ownerCookie);
    expect(restoredDesign.status).toBe(200);
    expect(restoredDesign.body.document).toMatchObject({ id: restoredDesignId, name: 'Lifecycle design', width: 640, height: 480 });
    expect(restoredDesign.body.access).toMatchObject({ role: 'owner', workspaceId: restoredWorkspace.id });
    const restoredComments = await api(`/api/designs/${restoredDesignId}/comments`, {}, ownerCookie);
    expect(restoredComments.status).toBe(200);
    expect(restoredComments.body.comments).toHaveLength(1);
    expect(restoredComments.body.comments[0]).toMatchObject({ body: 'Lifecycle comment', authorName: 'Reviewer', authorUserId: null });

    expect((await api(`/api/designs/${restoredDesignId}`, {}, editorCookie)).status).toBe(404);
    expect((await api(`/api/shared/${shareToken}`)).status).toBe(404);
  });

  it('validates workspace backup imports and enforces restore entitlements atomically', async () => {
    const signup = await api('/api/auth/signup', { method: 'POST', body: JSON.stringify({ email: 'import-owner@example.com', password: 'password123', name: 'Owner' }) });
    const cookie = signup.cookie;

    const invalid = await api('/api/workspaces/import', { method: 'POST', body: JSON.stringify({ backup: { format: 'wrong', version: 1, workspace: { name: 'Bad' }, designs: [] } }) }, cookie);
    expect(invalid.status).toBe(400);
    expect(invalid.body.error).toContain('wriven-workspace-backup');

    const document = createEmptyDocument(640, 480, 'Import source');
    const backup = {
      format: 'wriven-workspace-backup',
      version: 1,
      workspace: { id: 'workspace_source', name: 'Import Source Team', ownerId: 'user_source', createdAt: new Date().toISOString() },
      members: [],
      invites: [],
      designs: [{
        id: document.id,
        ownerId: 'user_source',
        name: document.name,
        width: document.width,
        height: document.height,
        revision: 9,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        document,
        comments: [],
        shares: [],
      }],
      auditLogs: [],
    };

    const existingWorkspace = await api('/api/workspaces', { method: 'POST', body: JSON.stringify({ name: 'Existing Team' }) }, cookie);
    expect(existingWorkspace.status).toBe(200);
    const workspaceLimited = await api('/api/workspaces/import', { method: 'POST', body: JSON.stringify({ backup }) }, cookie);
    expect(workspaceLimited.status).toBe(403);
    expect(workspaceLimited.body.code).toBe('workspace_plan_limit_reached');
    expect((await api('/api/workspaces', {}, cookie)).body.workspaces).toHaveLength(1);
    expect((await api('/api/designs', {}, cookie)).body.designs).toHaveLength(0);

    await api(`/api/workspaces/${existingWorkspace.body.workspace.id}/delete`, { method: 'POST', body: JSON.stringify({ confirmation: 'Existing Team' }) }, cookie);
    for (let index = 0; index < 3; index += 1) {
      const existing = createEmptyDocument(640, 480, `Existing design ${index}`);
      expect((await api('/api/designs', { method: 'POST', body: JSON.stringify({ document: existing }) }, cookie)).status).toBe(200);
    }
    const designLimited = await api('/api/workspaces/import', { method: 'POST', body: JSON.stringify({ backup }) }, cookie);
    expect(designLimited.status).toBe(403);
    expect(designLimited.body.code).toBe('plan_limit_reached');
    expect(designLimited.body.requiredDesigns).toBe(1);
    expect((await api('/api/workspaces', {}, cookie)).body.workspaces).toHaveLength(0);
    expect((await api('/api/designs', {}, cookie)).body.designs).toHaveLength(3);

    const malformedDocumentBackup = structuredClone(backup) as any;
    malformedDocumentBackup.designs[0].document = { ...document, elements: [{ id: 'broken' }] };
    const malformed = await api('/api/workspaces/import', { method: 'POST', body: JSON.stringify({ backup: malformedDocumentBackup }) }, cookie);
    expect(malformed.status).toBe(400);
    expect(malformed.body.error).toContain('is invalid');

    const oversizedBackup = structuredClone(backup) as any;
    oversizedBackup.designs[0].document = documentWithTooManyElements();
    const oversized = await api('/api/workspaces/import', { method: 'POST', body: JSON.stringify({ backup: oversizedBackup }) }, cookie);
    expect(oversized.status).toBe(413);
    expect(oversized.body).toMatchObject({ ok: false, code: 'DOCUMENT_TOO_MANY_ELEMENTS' });
    expect((await api('/api/workspaces', {}, cookie)).body.workspaces).toHaveLength(0);
  });

});
