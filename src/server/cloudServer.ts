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

export interface CloudServerOptions {
  port?: number;
  dataDir?: string;
  staticDir?: string;
}

export interface CloudServerHandle {
  server: Server;
  port: number;
  close: () => Promise<void>;
}

const SESSION_COOKIE = 'wriven_session';
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const JSON_LIMIT_BYTES = 30 * 1024 * 1024;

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

async function readJsonBody(request: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.length;
    if (size > JSON_LIMIT_BYTES) throw new Error('JSON body is too large');
    chunks.push(buffer);
  }
  if (!chunks.length) return {};
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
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
  `);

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

  async function handleApi(request: IncomingMessage, response: ServerResponse, pathname: string): Promise<void> {
    const method = request.method ?? 'GET';

    if (pathname === '/api/auth/signup' && method === 'POST') {
      const body = await readJsonBody(request) as Record<string, unknown>;
      const email = normalizeEmail(body.email);
      const password = String(body.password ?? '');
      const name = String(body.name ?? '').trim() || email.split('@')[0] || 'Designer';
      if (!/^\S+@\S+\.\S+$/.test(email)) return sendError(response, 400, 'Email không hợp lệ');
      if (password.length < 8) return sendError(response, 400, 'Password cần ít nhất 8 ký tự');
      if (database.prepare('SELECT id FROM users WHERE email = ?').get(email)) return sendError(response, 409, 'Email đã được đăng ký');
      const user: CloudUser = { id: createId('user'), email, name };
      database.prepare('INSERT INTO users (id, email, name, password_hash, created_at) VALUES (?, ?, ?, ?, ?)').run(user.id, user.email, user.name, hashPassword(password), new Date().toISOString());
      const session = createSession(user.id);
      return sendJson(response, 200, { ok: true, user }, { 'set-cookie': sessionCookie(session.token, session.expiresAt, isSecurePublicRequest(request)) });
    }

    if (pathname === '/api/auth/login' && method === 'POST') {
      const body = await readJsonBody(request) as Record<string, unknown>;
      const email = normalizeEmail(body.email);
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
      return sendJson(response, user ? 200 : 401, user ? { ok: true, user } : { ok: false, error: 'Not signed in' });
    }

    const user = userForRequest(request);
    if (!user) return sendError(response, 401, 'Not signed in');

    if (pathname === '/api/designs' && method === 'GET') {
      const rows = database.prepare('SELECT id, name, width, height, revision, created_at, updated_at FROM designs WHERE user_id = ? ORDER BY updated_at DESC').all(user.id) as Array<Record<string, unknown>>;
      return sendJson(response, 200, { ok: true, designs: rows.map(designSummary) });
    }

    if (pathname === '/api/designs' && method === 'POST') {
      const body = await readJsonBody(request) as { document?: unknown };
      let document: DesignDocument;
      try {
        document = validateDocument(body.document);
      } catch (error) {
        return sendError(response, 400, `Document không hợp lệ: ${error instanceof Error ? error.message : String(error)}`);
      }
      const now = new Date().toISOString();
      const existing = database.prepare('SELECT created_at FROM designs WHERE id = ? AND user_id = ?').get(document.id, user.id) as { created_at: string } | undefined;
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
      `).run(document.id, user.id, document.name, document.width, document.height, document.revision, JSON.stringify(document), existing?.created_at ?? now, now);
      return sendJson(response, 200, { ok: true, design: { id: document.id, name: document.name, width: document.width, height: document.height, revision: document.revision, updatedAt: now } });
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
      const result = database.prepare('DELETE FROM designs WHERE id = ? AND user_id = ?').run(id, user.id);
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
        if (!response.headersSent) sendError(response, 500, error instanceof Error ? error.message : String(error));
        else response.end();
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
