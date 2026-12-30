import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { mkdirSync, existsSync, createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { extname, join, normalize, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { validateDocument, type DesignDocument } from '../editor/models/document';

export interface CloudUser {
  id: string;
  email: string;
  name: string;
}

interface SessionRecord {
  token: string;
  userId: string;
  expiresAt: number;
}

type ShareRole = 'viewer' | 'editor';

interface ShareAccess {
  token: string;
  designId: string;
  ownerId: string;
  role: ShareRole;
  revision: number;
  updatedAt: string;
  documentJson: string;
  name: string;
}

export interface CloudServerOptions {
  port?: number;
  dataDir?: string;
  staticDir?: string;
  jsonLimitBytes?: number;
}

export interface CloudServerHandle {
  server: Server;
  port: number;
  close: () => Promise<void>;
}

const SESSION_COOKIE = 'wriven_session';
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const JSON_LIMIT_BYTES = 30 * 1024 * 1024;
const RATE_LIMIT_WINDOW_MS = 60 * 1000;

class RequestBodyError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

const baseSecurityHeaders: Record<string, string> = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'cross-origin-opener-policy': 'same-origin',
};

const contentSecurityPolicy = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "media-src 'self' blob:",
  "connect-src 'self'",
  "font-src 'self' data:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'self' https://app.devin.ai",
].join('; ');

const mimeTypes: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
};

function createId(prefix: string): string {
  return `${prefix}_${randomBytes(8).toString('hex')}`;
}

function hashPassword(password: string, salt = randomBytes(16).toString('hex')): string {
  return `${salt}:${scryptSync(password, salt, 64).toString('hex')}`;
}

function verifyPassword(password: string, stored: string): boolean {
  const [salt, expected] = stored.split(':');
  if (!salt || !expected) return false;
  const actual = scryptSync(password, salt, 64);
  const expectedBuffer = Buffer.from(expected, 'hex');
  return actual.length === expectedBuffer.length && timingSafeEqual(actual, expectedBuffer);
}

function sendJson(response: ServerResponse, status: number, value: unknown, headers: Record<string, string> = {}): void {
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    ...baseSecurityHeaders,
    ...headers,
  });
  response.end(JSON.stringify(value));
}

function sendError(response: ServerResponse, status: number, message: string): void {
  sendJson(response, status, { ok: false, error: message });
}

function parseCookies(request: IncomingMessage): Record<string, string> {
  const header = request.headers.cookie ?? '';
  return Object.fromEntries(header.split(';').map((part) => {
    const index = part.indexOf('=');
    if (index < 0) return ['', ''];
    return [part.slice(0, index).trim(), decodeURIComponent(part.slice(index + 1).trim())];
  }).filter(([key]) => key));
}

async function readJsonBody(request: IncomingMessage, maxBytes = JSON_LIMIT_BYTES): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.length;
    if (size > maxBytes) throw new RequestBodyError('JSON body is too large', 413);
    chunks.push(buffer);
  }
  if (!chunks.length) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new RequestBodyError('Malformed JSON body', 400);
  }
}

function mutationRejectedByOrigin(request: IncomingMessage): boolean {
  const method = request.method ?? 'GET';
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return false;
  if (request.headers['sec-fetch-site'] === 'cross-site') return true;
  const originHeader = request.headers.origin;
  if (!originHeader) return false;
  try {
    const originHost = new URL(originHeader).host.toLowerCase();
    const forwardedHosts = String(request.headers['x-forwarded-host'] ?? '').split(',').map((host) => host.trim().toLowerCase()).filter(Boolean);
    const requestHost = String(request.headers.host ?? '').toLowerCase();
    const allowedHosts = new Set([requestHost, ...forwardedHosts].filter(Boolean));
    if (allowedHosts.has(originHost)) return false;
    return !(isLoopbackHost(originHost) && isLoopbackHost(requestHost));
  } catch {
    return true;
  }
}

function isLoopbackHost(host: string): boolean {
  const hostname = host.replace(/^\[/, '').replace(/\](?::\d+)?$/, '').replace(/:\d+$/, '').toLowerCase();
  return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1' || hostname.endsWith('.localhost');
}

function clientRateLimitKey(request: IncomingMessage, scope: string, identity = ''): string {
  const forwarded = String(request.headers['x-forwarded-for'] ?? '').split(',')[0]?.trim();
  const remote = forwarded || request.socket.remoteAddress || 'unknown';
  return `${scope}:${remote}:${identity}`;
}


function sessionCookie(token: string, expiresAt: number, secure = false): string {
  return `${SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Expires=${new Date(expiresAt).toUTCString()}${secure ? '; Secure' : ''}`;
}

function clearSessionCookie(secure = false): string {
  return `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure ? '; Secure' : ''}`;
}

function isSecurePublicRequest(request: IncomingMessage): boolean {
  const host = String(request.headers.host ?? '').toLowerCase();
  return Boolean(host) && !host.startsWith('localhost') && !host.startsWith('127.0.0.1') && !host.startsWith('[::1]');
}

function normalizeEmail(value: unknown): string {
  return String(value ?? '').trim().toLowerCase();
}

function designSummary(row: Record<string, unknown>) {
  return {
    id: row.id,
    name: row.name,
    width: row.width,
    height: row.height,
    revision: row.revision,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function serveStatic(response: ServerResponse, staticDir: string, pathname: string): Promise<void> {
  const root = resolve(staticDir);
  const requested = pathname === '/' ? '/index.html' : pathname;
  let filePath = resolve(join(root, normalize(requested)));
  if (!filePath.startsWith(root)) {
    sendError(response, 403, 'Forbidden');
    return;
  }
  try {
    const info = await stat(filePath);
    if (info.isDirectory()) filePath = join(filePath, 'index.html');
  } catch {
    filePath = extname(requested) ? filePath : join(root, 'index.html');
  }
  try {
    const info = await stat(filePath);
    if (!info.isFile()) throw new Error('not found');
    response.writeHead(200, {
      'content-type': mimeTypes[extname(filePath).toLowerCase()] ?? 'application/octet-stream',
      'content-length': info.size,
      'cache-control': filePath.endsWith('index.html') ? 'no-cache' : 'public, max-age=31536000, immutable',
      ...baseSecurityHeaders,
      ...(filePath.endsWith('index.html') ? { 'content-security-policy': contentSecurityPolicy } : {}),
    });
    createReadStream(filePath).pipe(response);
  } catch {
    sendError(response, 404, 'Not found');
  }
}

export async function startCloudServer(options: CloudServerOptions = {}): Promise<CloudServerHandle> {
  const dataDir = options.dataDir ?? join(homedir(), '.wriven-studio');
  mkdirSync(dataDir, { recursive: true });
  const database = new DatabaseSync(join(dataDir, 'wriven-cloud.sqlite'));
  database.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at INTEGER NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS designs (
      id TEXT NOT NULL,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      width REAL NOT NULL,
      height REAL NOT NULL,
      revision INTEGER NOT NULL,
      document_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (id, user_id)
    );
    CREATE INDEX IF NOT EXISTS designs_user_updated ON designs(user_id, updated_at DESC);
    CREATE TABLE IF NOT EXISTS shares (
      token TEXT PRIMARY KEY,
      design_id TEXT NOT NULL,
      owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      role TEXT NOT NULL CHECK(role IN ('viewer', 'editor')),
      created_at TEXT NOT NULL,
      revoked_at TEXT
    );
    CREATE INDEX IF NOT EXISTS shares_design ON shares(design_id, owner_id);
    CREATE TABLE IF NOT EXISTS comments (
      id TEXT PRIMARY KEY,
      design_id TEXT NOT NULL,
      owner_id TEXT NOT NULL,
      page_id TEXT,
      element_id TEXT,
      body TEXT NOT NULL,
      author_name TEXT NOT NULL,
      author_user_id TEXT,
      client_id TEXT,
      created_at TEXT NOT NULL,
      resolved_at TEXT
    );
    CREATE INDEX IF NOT EXISTS comments_design ON comments(design_id, owner_id, created_at);
    CREATE TABLE IF NOT EXISTS presence (
      design_id TEXT NOT NULL,
      owner_id TEXT NOT NULL,
      client_id TEXT NOT NULL,
      name TEXT NOT NULL,
      page_id TEXT,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (design_id, owner_id, client_id)
    );
  `);

  const rateLimitBuckets = new Map<string, { count: number; resetAt: number }>();
  const serverStartedAt = Date.now();

  function rateLimitExceeded(key: string, limit: number, windowMs = RATE_LIMIT_WINDOW_MS): boolean {
    const now = Date.now();
    if (rateLimitBuckets.size > 5000) {
      for (const [bucketKey, bucket] of rateLimitBuckets) {
        if (bucket.resetAt <= now) rateLimitBuckets.delete(bucketKey);
      }
    }
    const bucket = rateLimitBuckets.get(key) ?? { count: 0, resetAt: now + windowMs };
    if (bucket.resetAt <= now) {
      bucket.count = 0;
      bucket.resetAt = now + windowMs;
    }
    bucket.count += 1;
    rateLimitBuckets.set(key, bucket);
    return bucket.count > limit;
  }

  function rateLimited(response: ServerResponse, key: string, limit: number, windowMs = RATE_LIMIT_WINDOW_MS): boolean {
    if (!rateLimitExceeded(key, limit, windowMs)) return false;
    sendError(response, 429, 'Too many requests, please retry later');
    return true;
  }

  function cleanupExpiredSessions(): void {
    database.prepare('DELETE FROM sessions WHERE expires_at < ?').run(Date.now());
  }

  function transaction<T>(work: () => T): T {
    database.exec('BEGIN IMMEDIATE');
    try {
      const result = work();
      database.exec('COMMIT');
      return result;
    } catch (error) {
      database.exec('ROLLBACK');
      throw error;
    }
  }

  const sessionCleanupTimer = setInterval(cleanupExpiredSessions, 60 * 60 * 1000);
  sessionCleanupTimer.unref();

  function shareAccess(token: string): ShareAccess | undefined {
    const row = database.prepare(`
      SELECT s.token, s.design_id as designId, s.owner_id as ownerId, s.role,
             d.revision, d.updated_at as updatedAt, d.document_json as documentJson, d.name
      FROM shares s
      JOIN designs d ON d.id = s.design_id AND d.user_id = s.owner_id
      WHERE s.token = ? AND s.revoked_at IS NULL
    `).get(token) as (ShareAccess & { role: ShareRole }) | undefined;
    return row;
  }

  function listComments(designId: string, ownerId: string) {
    const rows = database.prepare(`
      SELECT id, page_id as pageId, element_id as elementId, body, author_name as authorName,
             author_user_id as authorUserId, client_id as clientId, created_at as createdAt, resolved_at as resolvedAt
      FROM comments WHERE design_id = ? AND owner_id = ? ORDER BY created_at ASC
    `).all(designId, ownerId) as Array<Record<string, unknown>>;
    return rows;
  }

  function listPresence(designId: string, ownerId: string) {
    database.prepare('DELETE FROM presence WHERE updated_at < ?').run(Date.now() - 15000);
    return database.prepare(`
      SELECT client_id as clientId, name, page_id as pageId, updated_at as updatedAt
      FROM presence WHERE design_id = ? AND owner_id = ? ORDER BY updated_at DESC
    `).all(designId, ownerId) as Array<Record<string, unknown>>;
  }

  function sharedPayload(access: ShareAccess) {
    return {
      access: {
        token: access.token,
        designId: access.designId,
        ownerId: access.ownerId,
        role: access.role,
      },
      design: {
        id: access.designId,
        name: access.name,
        serverRevision: access.revision,
        updatedAt: access.updatedAt,
      },
      document: JSON.parse(access.documentJson),
      comments: listComments(access.designId, access.ownerId),
      presence: listPresence(access.designId, access.ownerId),
    };
  }

  function persistSharedDocument(access: ShareAccess, document: DesignDocument): { serverRevision: number; updatedAt: string } {
    const now = new Date().toISOString();
    const serverRevision = access.revision + 1;
    database.prepare(`
      UPDATE designs SET name = ?, width = ?, height = ?, revision = ?, document_json = ?, updated_at = ?
      WHERE id = ? AND user_id = ?
    `).run(document.name, document.width, document.height, serverRevision, JSON.stringify(document), now, access.designId, access.ownerId);
    return { serverRevision, updatedAt: now };
  }

  function userForRequest(request: IncomingMessage): CloudUser | undefined {
    const token = parseCookies(request)[SESSION_COOKIE];
    if (!token) return undefined;
    const session = database.prepare('SELECT token, user_id as userId, expires_at as expiresAt FROM sessions WHERE token = ?').get(token) as SessionRecord | undefined;
    if (!session) return undefined;
    if (session.expiresAt < Date.now()) {
      database.prepare('DELETE FROM sessions WHERE token = ?').run(token);
      return undefined;
    }
    return database.prepare('SELECT id, email, name FROM users WHERE id = ?').get(session.userId) as CloudUser | undefined;
  }

  function createSession(userId: string): { token: string; expiresAt: number } {
    const token = randomBytes(32).toString('base64url');
    const expiresAt = Date.now() + SESSION_TTL_MS;
    database.prepare('INSERT INTO sessions (token, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)').run(token, userId, expiresAt, new Date().toISOString());
    return { token, expiresAt };
  }

  const readBody = (request: IncomingMessage) => readJsonBody(request, options.jsonLimitBytes ?? JSON_LIMIT_BYTES);

  async function handleApi(request: IncomingMessage, response: ServerResponse, pathname: string): Promise<void> {
    const method = request.method ?? 'GET';

    if (pathname === '/api/health' && method === 'GET') {
      database.prepare('SELECT 1').get();
      return sendJson(response, 200, { ok: true, status: 'ok', uptimeSeconds: Math.floor((Date.now() - serverStartedAt) / 1000) });
    }

    if (mutationRejectedByOrigin(request)) return sendError(response, 403, 'Cross-site mutation rejected');

    if (pathname === '/api/auth/signup' && method === 'POST') {
      if (rateLimited(response, clientRateLimitKey(request, 'signup'), 5, 10 * 60 * 1000)) return;
      const body = await readBody(request) as Record<string, unknown>;
      const email = normalizeEmail(body.email);
      const password = String(body.password ?? '');
      const name = String(body.name ?? '').trim() || email.split('@')[0] || 'Designer';
      if (!/^\S+@\S+\.\S+$/.test(email)) return sendError(response, 400, 'Email không hợp lệ');
      if (password.length < 8) return sendError(response, 400, 'Password cần ít nhất 8 ký tự');
      if (database.prepare('SELECT id FROM users WHERE email = ?').get(email)) return sendError(response, 409, 'Email đã được đăng ký');
      const user: CloudUser = { id: createId('user'), email, name };
      const session = transaction(() => {
        database.prepare('INSERT INTO users (id, email, name, password_hash, created_at) VALUES (?, ?, ?, ?, ?)').run(user.id, user.email, user.name, hashPassword(password), new Date().toISOString());
        return createSession(user.id);
      });
      return sendJson(response, 200, { ok: true, user }, { 'set-cookie': sessionCookie(session.token, session.expiresAt, isSecurePublicRequest(request)) });
    }

    if (pathname === '/api/auth/login' && method === 'POST') {
      const bodyForLimit = await readBody(request) as Record<string, unknown>;
      const emailForLimit = normalizeEmail(bodyForLimit.email);
      if (rateLimited(response, clientRateLimitKey(request, 'login', emailForLimit), 10, 5 * 60 * 1000)) return;
      const body = bodyForLimit;
      const email = emailForLimit;
      const password = String(body.password ?? '');
      const row = database.prepare('SELECT id, email, name, password_hash as passwordHash FROM users WHERE email = ?').get(email) as (CloudUser & { passwordHash: string }) | undefined;
      if (!row || !verifyPassword(password, row.passwordHash)) return sendError(response, 401, 'Email hoặc password không đúng');
      const user = { id: row.id, email: row.email, name: row.name };
      const session = createSession(user.id);
      return sendJson(response, 200, { ok: true, user }, { 'set-cookie': sessionCookie(session.token, session.expiresAt, isSecurePublicRequest(request)) });
    }

    if (pathname === '/api/auth/logout' && method === 'POST') {
      const token = parseCookies(request)[SESSION_COOKIE];
      if (token) database.prepare('DELETE FROM sessions WHERE token = ?').run(token);
      return sendJson(response, 200, { ok: true }, { 'set-cookie': clearSessionCookie(isSecurePublicRequest(request)) });
    }

    if (pathname === '/api/auth/me' && method === 'GET') {
      const user = userForRequest(request);
      return sendJson(response, 200, { ok: true, user: user ?? null });
    }

    const sharedBaseMatch = pathname.match(/^\/api\/shared\/([^/]+)$/);
    if (sharedBaseMatch && method === 'GET') {
      const access = shareAccess(decodeURIComponent(sharedBaseMatch[1]));
      if (!access) return sendError(response, 404, 'Share link not found or revoked');
      return sendJson(response, 200, { ok: true, ...sharedPayload(access) });
    }

    const sharedDocumentMatch = pathname.match(/^\/api\/shared\/([^/]+)\/document$/);
    if (sharedDocumentMatch && method === 'POST') {
      const access = shareAccess(decodeURIComponent(sharedDocumentMatch[1]));
      if (!access) return sendError(response, 404, 'Share link not found or revoked');
      if (access.role !== 'editor') return sendError(response, 403, 'Share link is view-only');
      if (rateLimited(response, clientRateLimitKey(request, 'shared-document', access.token), 180)) return;
      const body = await readBody(request) as { document?: unknown; baseRevision?: unknown };
      let document: DesignDocument;
      try {
        document = validateDocument(body.document);
      } catch (error) {
        return sendError(response, 400, `Document không hợp lệ: ${error instanceof Error ? error.message : String(error)}`);
      }
      if (document.id !== access.designId) return sendError(response, 400, 'Shared document id mismatch');
      if (Number(body.baseRevision) !== access.revision) {
        return sendJson(response, 409, {
          ok: false,
          error: 'Document changed on server',
          serverRevision: access.revision,
          serverUpdatedAt: access.updatedAt,
          document: JSON.parse(access.documentJson),
        });
      }
      const saved = persistSharedDocument(access, document);
      return sendJson(response, 200, { ok: true, ...saved });
    }

    const sharedCommentsMatch = pathname.match(/^\/api\/shared\/([^/]+)\/comments$/);
    if (sharedCommentsMatch && method === 'POST') {
      const access = shareAccess(decodeURIComponent(sharedCommentsMatch[1]));
      if (!access) return sendError(response, 404, 'Share link not found or revoked');
      if (rateLimited(response, clientRateLimitKey(request, 'shared-comment', access.token), 40)) return;
      const body = await readBody(request) as Record<string, unknown>;
      const text = String(body.body ?? '').trim();
      if (!text) return sendError(response, 400, 'Comment body is required');
      if (text.length > 2000) return sendError(response, 400, 'Comment is too long');
      if (String(body.pageId ?? '').length > 120 || String(body.elementId ?? '').length > 120 || String(body.clientId ?? '').length > 120 || String(body.authorName ?? '').length > 120) {
        return sendError(response, 400, 'Comment metadata is too long');
      }
      const requestUser = userForRequest(request);
      const comment = {
        id: createId('comment'),
        designId: access.designId,
        ownerId: access.ownerId,
        pageId: body.pageId === undefined ? null : String(body.pageId),
        elementId: body.elementId === undefined ? null : String(body.elementId),
        body: text,
        authorName: requestUser?.name ?? (String(body.authorName ?? '').trim() || 'Guest'),
        authorUserId: requestUser?.id ?? null,
        clientId: body.clientId === undefined ? null : String(body.clientId),
        createdAt: new Date().toISOString(),
      };
      database.prepare(`
        INSERT INTO comments (id, design_id, owner_id, page_id, element_id, body, author_name, author_user_id, client_id, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(comment.id, comment.designId, comment.ownerId, comment.pageId, comment.elementId, comment.body, comment.authorName, comment.authorUserId, comment.clientId, comment.createdAt);
      return sendJson(response, 200, { ok: true, comment: { ...comment, resolvedAt: null } });
    }

    const sharedResolveMatch = pathname.match(/^\/api\/shared\/([^/]+)\/comments\/([^/]+)\/resolve$/);
    if (sharedResolveMatch && method === 'POST') {
      const access = shareAccess(decodeURIComponent(sharedResolveMatch[1]));
      if (!access) return sendError(response, 404, 'Share link not found or revoked');
      if (rateLimited(response, clientRateLimitKey(request, 'shared-resolve', access.token), 80)) return;
      const body = await readBody(request) as Record<string, unknown>;
      const resolvedAt = body.resolved === false ? null : new Date().toISOString();
      const result = database.prepare('UPDATE comments SET resolved_at = ? WHERE id = ? AND design_id = ? AND owner_id = ?')
        .run(resolvedAt, decodeURIComponent(sharedResolveMatch[2]), access.designId, access.ownerId);
      if (!result.changes) return sendError(response, 404, 'Comment not found');
      return sendJson(response, 200, { ok: true, resolvedAt });
    }

    const sharedPresenceMatch = pathname.match(/^\/api\/shared\/([^/]+)\/presence$/);
    if (sharedPresenceMatch && method === 'POST') {
      const access = shareAccess(decodeURIComponent(sharedPresenceMatch[1]));
      if (!access) return sendError(response, 404, 'Share link not found or revoked');
      if (rateLimited(response, clientRateLimitKey(request, 'shared-presence', access.token), 120)) return;
      const body = await readBody(request) as Record<string, unknown>;
      const clientId = String(body.clientId ?? '').trim();
      if (!clientId) return sendError(response, 400, 'clientId is required');
      if (clientId.length > 120 || String(body.name ?? '').length > 120 || String(body.pageId ?? '').length > 120) {
        return sendError(response, 400, 'Presence payload is too long');
      }
      const requestUser = userForRequest(request);
      const name = requestUser?.name ?? (String(body.name ?? '').trim() || 'Guest');
      database.prepare(`
        INSERT INTO presence (design_id, owner_id, client_id, name, page_id, updated_at)
        VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(design_id, owner_id, client_id) DO UPDATE SET
          name = excluded.name,
          page_id = excluded.page_id,
          updated_at = excluded.updated_at
      `).run(access.designId, access.ownerId, clientId, name, body.pageId === undefined ? null : String(body.pageId), Date.now());
      return sendJson(response, 200, { ok: true, presence: listPresence(access.designId, access.ownerId) });
    }

    const user = userForRequest(request);
    if (!user) return sendError(response, 401, 'Not signed in');

    if (pathname === '/api/designs' && method === 'GET') {
      const rows = database.prepare('SELECT id, name, width, height, revision, created_at, updated_at FROM designs WHERE user_id = ? ORDER BY updated_at DESC').all(user.id) as Array<Record<string, unknown>>;
      return sendJson(response, 200, { ok: true, designs: rows.map(designSummary) });
    }

    if (pathname === '/api/designs' && method === 'POST') {
      if (rateLimited(response, clientRateLimitKey(request, 'cloud-save', user.id), 180)) return;
      const body = await readBody(request) as { document?: unknown; baseRevision?: unknown };
      let document: DesignDocument;
      try {
        document = validateDocument(body.document);
      } catch (error) {
        return sendError(response, 400, `Document không hợp lệ: ${error instanceof Error ? error.message : String(error)}`);
      }
      const now = new Date().toISOString();
      const existing = database.prepare('SELECT created_at, revision FROM designs WHERE id = ? AND user_id = ?').get(document.id, user.id) as { created_at: string; revision: number } | undefined;
      if (existing && Number(body.baseRevision) !== existing.revision) {
        return sendJson(response, 409, { ok: false, error: 'Cloud document changed on server', serverRevision: existing.revision });
      }
      const serverRevision = existing ? existing.revision + 1 : document.revision;
      database.prepare(`
        INSERT INTO designs (id, user_id, name, width, height, revision, document_json, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id, user_id) DO UPDATE SET
          name = excluded.name,
          width = excluded.width,
          height = excluded.height,
          revision = excluded.revision,
          document_json = excluded.document_json,
          updated_at = excluded.updated_at
      `).run(document.id, user.id, document.name, document.width, document.height, serverRevision, JSON.stringify(document), existing?.created_at ?? now, now);
      return sendJson(response, 200, { ok: true, design: { id: document.id, name: document.name, width: document.width, height: document.height, revision: serverRevision, updatedAt: now } });
    }

    const sharesMatch = pathname.match(/^\/api\/designs\/([^/]+)\/shares$/);
    if (sharesMatch && method === 'GET') {
      const id = decodeURIComponent(sharesMatch[1]);
      if (!database.prepare('SELECT id FROM designs WHERE id = ? AND user_id = ?').get(id, user.id)) return sendError(response, 404, 'Design not found');
      const rows = database.prepare('SELECT token, role, created_at as createdAt FROM shares WHERE design_id = ? AND owner_id = ? AND revoked_at IS NULL ORDER BY created_at DESC')
        .all(id, user.id) as Array<Record<string, unknown>>;
      return sendJson(response, 200, { ok: true, shares: rows });
    }

    if (sharesMatch && method === 'POST') {
      if (rateLimited(response, clientRateLimitKey(request, 'create-share', user.id), 30)) return;
      const id = decodeURIComponent(sharesMatch[1]);
      if (!database.prepare('SELECT id FROM designs WHERE id = ? AND user_id = ?').get(id, user.id)) return sendError(response, 404, 'Design not found');
      const body = await readBody(request) as Record<string, unknown>;
      const role = body.role === 'editor' ? 'editor' : 'viewer';
      const share = { token: randomBytes(24).toString('base64url'), role, createdAt: new Date().toISOString() };
      database.prepare('INSERT INTO shares (token, design_id, owner_id, role, created_at) VALUES (?, ?, ?, ?, ?)')
        .run(share.token, id, user.id, share.role, share.createdAt);
      return sendJson(response, 200, { ok: true, share });
    }

    const revokeShareMatch = pathname.match(/^\/api\/designs\/([^/]+)\/shares\/([^/]+)$/);
    if (revokeShareMatch && method === 'DELETE') {
      const result = database.prepare('UPDATE shares SET revoked_at = ? WHERE token = ? AND design_id = ? AND owner_id = ? AND revoked_at IS NULL')
        .run(new Date().toISOString(), decodeURIComponent(revokeShareMatch[2]), decodeURIComponent(revokeShareMatch[1]), user.id);
      if (!result.changes) return sendError(response, 404, 'Share not found');
      return sendJson(response, 200, { ok: true });
    }

    const ownerCommentsMatch = pathname.match(/^\/api\/designs\/([^/]+)\/comments$/);
    if (ownerCommentsMatch && method === 'GET') {
      const id = decodeURIComponent(ownerCommentsMatch[1]);
      if (!database.prepare('SELECT id FROM designs WHERE id = ? AND user_id = ?').get(id, user.id)) return sendError(response, 404, 'Design not found');
      return sendJson(response, 200, { ok: true, comments: listComments(id, user.id), presence: listPresence(id, user.id) });
    }

    const designMatch = pathname.match(/^\/api\/designs\/([^/]+)$/);
    if (designMatch && method === 'GET') {
      const id = decodeURIComponent(designMatch[1]);
      const row = database.prepare('SELECT document_json FROM designs WHERE id = ? AND user_id = ?').get(id, user.id) as { document_json: string } | undefined;
      if (!row) return sendError(response, 404, 'Design not found');
      return sendJson(response, 200, { ok: true, document: JSON.parse(row.document_json) });
    }

    if (designMatch && method === 'DELETE') {
      const id = decodeURIComponent(designMatch[1]);
      const result = transaction(() => {
        const deleted = database.prepare('DELETE FROM designs WHERE id = ? AND user_id = ?').run(id, user.id);
        if (deleted.changes) {
          database.prepare('DELETE FROM shares WHERE design_id = ? AND owner_id = ?').run(id, user.id);
          database.prepare('DELETE FROM comments WHERE design_id = ? AND owner_id = ?').run(id, user.id);
          database.prepare('DELETE FROM presence WHERE design_id = ? AND owner_id = ?').run(id, user.id);
        }
        return deleted;
      });
      if (!result.changes) return sendError(response, 404, 'Design not found');
      return sendJson(response, 200, { ok: true });
    }

    return sendError(response, 404, 'API route not found');
  }

  const server = createServer((request, response) => {
    void (async () => {
      const url = new URL(request.url ?? '/', 'http://localhost');
      try {
        if (url.pathname.startsWith('/api/')) {
          await handleApi(request, response, url.pathname);
          return;
        }
        if (!options.staticDir) {
          sendError(response, 404, 'Static hosting disabled');
          return;
        }
        await serveStatic(response, options.staticDir, url.pathname);
      } catch (error) {
        if (!response.headersSent) {
          if (error instanceof RequestBodyError) sendError(response, error.status, error.message);
          else {
            console.error('Wriven cloud request failed', error);
            sendError(response, 500, 'Internal server error');
          }
        } else response.end();
      }
    })();
  });

  await new Promise<void>((resolveListen, rejectListen) => {
    server.once('error', rejectListen);
    server.listen(options.port ?? 0, () => resolveListen());
  });
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : options.port ?? 0;
  return {
    server,
    port,
    close: () => new Promise((resolveClose, rejectClose) => {
      clearInterval(sessionCleanupTimer);
      database.close();
      server.close((error) => error ? rejectClose(error) : resolveClose());
    }),
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const port = Number(process.env.PORT ?? 4179);
  const staticDir = process.env.WRIVEN_STATIC_DIR ?? resolve('dist');
  if (!existsSync(staticDir)) console.warn(`Static directory does not exist yet: ${staticDir}`);
  const handle = await startCloudServer({ port, staticDir, dataDir: process.env.WRIVEN_DATA_DIR });
  console.log(`Wriven cloud server listening on http://localhost:${handle.port}`);
}
