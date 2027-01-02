import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { mkdirSync, existsSync, createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { extname, join, normalize, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { DocumentComplexityError, validateDocumentForWrite, type DesignDocument } from '../editor/models/document';
import { cloudDocumentFingerprint } from '../editor/services/CloudService';
import { EditorCore } from '../editor/core/EditorCore';
import type { EditorCommand } from '../editor/core/EditorCore';
import { WebSocketServer, type WebSocket } from 'ws';

export interface CloudUser {
  id: string;
  email: string;
  name: string;
}

export type BillingPlanId = 'free' | 'pro';
export type WorkspaceRole = 'owner' | 'editor' | 'viewer';

interface WorkspaceRow {
  id: string;
  name: string;
  ownerId: string;
  createdAt: string;
}

interface StoredDesignRow {
  rowId: number;
  id: string;
  user_id: string;
  workspace_id: string | null;
  name: string;
  created_at: string;
  revision: number;
}

type BillingSubscriptionStatus = 'none' | 'active' | 'trialing' | 'past_due' | 'canceled' | 'incomplete';

interface BillingUserRow extends CloudUser {
  plan: BillingPlanId;
  subscriptionStatus: BillingSubscriptionStatus;
  stripeCustomerId?: string | null;
  stripeSubscriptionId?: string | null;
  currentPeriodEnd?: string | null;
  cancelAtPeriodEnd: number;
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
  billingSandbox?: boolean;
  disableRateLimit?: boolean;
  trustedProxies?: string[];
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
  return `${prefix}_${randomBytes(16).toString('hex')}`;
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

function sendError(response: ServerResponse, status: number, message: string, extra: Record<string, unknown> = {}): void {
  sendJson(response, status, { ok: false, error: message, ...extra });
}

function sendDocumentValidationError(response: ServerResponse, error: unknown): void {
  if (error instanceof DocumentComplexityError) {
    sendError(response, 413, error.message, {
      code: error.issues[0]?.code ?? 'DOCUMENT_COMPLEXITY_LIMIT',
      issues: error.issues,
    });
    return;
  }
  sendError(response, 400, `Document không hợp lệ: ${error instanceof Error ? error.message : String(error)}`);
}

function parseCookies(request: IncomingMessage): Record<string, string> {
  const header = request.headers.cookie ?? '';
  return Object.fromEntries(header.split(';').map((part) => {
    const index = part.indexOf('=');
    if (index < 0) return ['', ''];
    return [part.slice(0, index).trim(), decodeURIComponent(part.slice(index + 1).trim())];
  }).filter(([key]) => key));
}

async function readRawBody(request: IncomingMessage, maxBytes = JSON_LIMIT_BYTES): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.length;
    if (size > maxBytes) throw new RequestBodyError('JSON body is too large', 413);
    chunks.push(buffer);
  }
  return Buffer.concat(chunks);
}

async function readJsonBody(request: IncomingMessage, maxBytes = JSON_LIMIT_BYTES): Promise<unknown> {
  const raw = await readRawBody(request, maxBytes);
  if (!raw.length) return {};
  try {
    return JSON.parse(raw.toString('utf8'));
  } catch {
    throw new RequestBodyError('Malformed JSON body', 400);
  }
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

interface WorkspaceBackupCommentInput {
  body: string;
  pageId: string | null;
  elementId: string | null;
  authorName: string;
  clientId: string | null;
  createdAt: string;
  resolvedAt: string | null;
}

interface WorkspaceBackupDesignInput {
  sourceId: string;
  document: DesignDocument;
  createdAt: string;
  updatedAt: string;
  comments: WorkspaceBackupCommentInput[];
}

interface WorkspaceBackupImportInput {
  sourceWorkspaceId: string;
  sourceWorkspaceName: string;
  designs: WorkspaceBackupDesignInput[];
}

function backupTimestamp(value: unknown, fallback: string): string {
  const text = String(value ?? '');
  const time = Date.parse(text);
  return Number.isFinite(time) ? new Date(time).toISOString() : fallback;
}

function normalizeWorkspaceBackup(input: unknown): WorkspaceBackupImportInput {
  const backup = asRecord(input);
  if (backup.format !== 'wriven-workspace-backup' || Number(backup.version) !== 1) {
    throw new Error('Backup must be wriven-workspace-backup version 1');
  }
  const workspace = asRecord(backup.workspace);
  const sourceWorkspaceName = String(workspace.name ?? '').trim();
  if (sourceWorkspaceName.length < 2 || sourceWorkspaceName.length > 80) throw new Error('Backup workspace name is invalid');
  const rawDesigns = backup.designs;
  if (!Array.isArray(rawDesigns)) throw new Error('Backup designs must be an array');
  if (rawDesigns.length > 200) throw new Error('Backup cannot contain more than 200 designs');
  const now = new Date().toISOString();
  const designs = rawDesigns.map((rawDesign, designIndex) => {
    const row = asRecord(rawDesign);
    const sourceId = String(row.id ?? '').trim();
    if (!sourceId) throw new Error(`Backup design ${designIndex + 1} is missing an id`);
    let document: DesignDocument;
    try {
      document = validateDocumentForWrite(row.document);
    } catch (error) {
      if (error instanceof DocumentComplexityError) throw error;
      const detail = error instanceof Error ? error.message.slice(0, 240) : String(error).slice(0, 240);
      throw new Error(`Backup design ${sourceId} is invalid: ${detail}`);
    }
    const rawComments = row.comments;
    if (!Array.isArray(rawComments)) throw new Error(`Backup design ${sourceId} comments must be an array`);
    if (rawComments.length > 1000) throw new Error(`Backup design ${sourceId} cannot contain more than 1000 comments`);
    const comments = rawComments.map((rawComment, commentIndex) => {
      const comment = asRecord(rawComment);
      const body = String(comment.body ?? '').trim();
      if (!body) throw new Error(`Backup comment ${commentIndex + 1} in design ${sourceId} is empty`);
      if (body.length > 2000) throw new Error(`Backup comment ${commentIndex + 1} in design ${sourceId} is too long`);
      const pageId = comment.pageId === undefined || comment.pageId === null ? null : String(comment.pageId);
      const elementId = comment.elementId === undefined || comment.elementId === null ? null : String(comment.elementId);
      const clientId = comment.clientId === undefined || comment.clientId === null ? null : String(comment.clientId);
      const authorName = String(comment.authorName ?? '').trim() || 'Guest';
      if ((pageId?.length ?? 0) > 120 || (elementId?.length ?? 0) > 120 || (clientId?.length ?? 0) > 120 || authorName.length > 120) {
        throw new Error(`Backup comment ${commentIndex + 1} in design ${sourceId} metadata is too long`);
      }
      return {
        body,
        pageId,
        elementId,
        authorName,
        clientId,
        createdAt: backupTimestamp(comment.createdAt, now),
        resolvedAt: comment.resolvedAt ? backupTimestamp(comment.resolvedAt, now) : null,
      };
    });
    return {
      sourceId,
      document,
      createdAt: backupTimestamp(row.createdAt, now),
      updatedAt: backupTimestamp(row.updatedAt, now),
      comments,
    };
  });
  return {
    sourceWorkspaceId: String(workspace.id ?? ''),
    sourceWorkspaceName,
    designs,
  };
}

function verifyStripeSignature(rawBody: Buffer, header: string, secret: string, toleranceSeconds = 300): boolean {
  const parts = Object.fromEntries(header.split(',').map((part) => {
    const index = part.indexOf('=');
    return index < 0 ? ['', ''] : [part.slice(0, index), part.slice(index + 1)];
  }));
  const timestamp = Number(parts.t);
  const signature = parts.v1;
  if (!Number.isFinite(timestamp) || !signature) return false;
  if (Math.abs(Math.floor(Date.now() / 1000) - timestamp) > toleranceSeconds) return false;
  const expected = createHmac('sha256', secret).update(`${timestamp}.${rawBody.toString('utf8')}`).digest('hex');
  const expectedBuffer = Buffer.from(expected, 'hex');
  const signatureBuffer = Buffer.from(signature, 'hex');
  return expectedBuffer.length === signatureBuffer.length && timingSafeEqual(expectedBuffer, signatureBuffer);
}

function ensureColumn(database: DatabaseSync, table: string, column: string, definition: string): void {
  const columns = database.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name?: string }>;
  if (!columns.some((item) => item.name === column)) {
    database.exec(`ALTER TABLE ${table} ADD COLUMN ${definition}`);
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

function normalizeIpAddress(address: string): string {
  const normalized = address.trim().toLowerCase();
  return normalized.startsWith('::ffff:') ? normalized.slice('::ffff:'.length) : normalized;
}

function trustedForwardedClientAddress(request: IncomingMessage, trustedProxies: readonly string[]): string | undefined {
  if (!trustedProxies.length) return undefined;
  const socketAddress = normalizeIpAddress(request.socket.remoteAddress ?? '');
  const trusted = new Set(trustedProxies.map(normalizeIpAddress));
  if (!socketAddress || !trusted.has(socketAddress)) return undefined;

  const forwarded = String(request.headers['x-forwarded-for'] ?? '')
    .split(',')
    .map((part) => normalizeIpAddress(part))
    .filter(Boolean);
  for (let index = forwarded.length - 1; index >= 0; index -= 1) {
    if (!trusted.has(forwarded[index])) return forwarded[index];
  }
  return undefined;
}

function clientRateLimitKey(request: IncomingMessage, scope: string, identity = '', trustedProxies: readonly string[] = []): string {
  const remote = trustedForwardedClientAddress(request, trustedProxies) || request.socket.remoteAddress || 'unknown';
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
    ownerId: row.user_id,
    workspaceId: row.workspace_id ?? null,
    workspaceName: row.workspace_name ?? null,
    workspaceRole: row.workspace_role ?? (row.workspace_id ? undefined : 'owner'),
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
    CREATE TABLE IF NOT EXISTS design_operation_logs (
      id TEXT PRIMARY KEY,
      design_id TEXT NOT NULL,
      revision INTEGER NOT NULL,
      command_type TEXT NOT NULL,
      is_transaction INTEGER NOT NULL DEFAULT 0,
      command_count INTEGER NOT NULL DEFAULT 1,
      actor_user_id TEXT NOT NULL,
      actor_email TEXT NOT NULL,
      client_id TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS design_operation_logs_design ON design_operation_logs(design_id, created_at DESC);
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
    CREATE TABLE IF NOT EXISTS workspaces (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS workspace_members (
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      role TEXT NOT NULL CHECK(role IN ('owner', 'editor', 'viewer')),
      created_at TEXT NOT NULL,
      PRIMARY KEY (workspace_id, user_id)
    );
    CREATE INDEX IF NOT EXISTS workspace_members_user ON workspace_members(user_id);
    CREATE TABLE IF NOT EXISTS workspace_invites (
      token TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      email TEXT NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('editor', 'viewer')),
      inviter_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL,
      expires_at INTEGER NOT NULL,
      accepted_at TEXT
    );
    CREATE INDEX IF NOT EXISTS workspace_invites_workspace ON workspace_invites(workspace_id);
    CREATE TABLE IF NOT EXISTS workspace_audit_logs (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL,
      actor_user_id TEXT,
      actor_email TEXT,
      action TEXT NOT NULL,
      target_type TEXT,
      target_id TEXT,
      metadata_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS workspace_audit_workspace ON workspace_audit_logs(workspace_id, created_at DESC);
  `);

  ensureColumn(database, 'users', 'plan', "plan TEXT NOT NULL DEFAULT 'free'");
  ensureColumn(database, 'users', 'subscription_status', "subscription_status TEXT NOT NULL DEFAULT 'none'");
  ensureColumn(database, 'users', 'stripe_customer_id', 'stripe_customer_id TEXT');
  ensureColumn(database, 'users', 'stripe_subscription_id', 'stripe_subscription_id TEXT');
  ensureColumn(database, 'users', 'current_period_end', 'current_period_end TEXT');
  ensureColumn(database, 'users', 'cancel_at_period_end', 'cancel_at_period_end INTEGER NOT NULL DEFAULT 0');
  ensureColumn(database, 'designs', 'workspace_id', 'workspace_id TEXT');
  database.exec('CREATE INDEX IF NOT EXISTS designs_workspace ON designs(workspace_id)');


  const stripeSecretKey = process.env.STRIPE_SECRET_KEY ?? '';
  const stripeProPriceId = process.env.STRIPE_PRICE_PRO ?? '';
  const stripeWebhookSecret = process.env.STRIPE_WEBHOOK_SECRET ?? '';
  const billingSandboxEnabled = options.billingSandbox === true || process.env.WRIVEN_BILLING_SANDBOX === 'true';

  const trustedProxies = options.trustedProxies ?? [];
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
    if (options.disableRateLimit) return false;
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
    invalidateRoomCore(access.designId);
    return { serverRevision, updatedAt: now };
  }

  // Operation history is audit-grade metadata only: command type/count/actor,
  // never payloads (they can carry megabytes of image data).
  function logDesignOperation(entry: {
    designId: string;
    revision: number;
    commandType: string;
    isTransaction: boolean;
    commandCount: number;
    actorUserId: string;
    actorEmail: string;
    clientId?: string;
  }): void {
    database.prepare(`
      INSERT INTO design_operation_logs (id, design_id, revision, command_type, is_transaction, command_count, actor_user_id, actor_email, client_id, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(createId('oplog'), entry.designId, entry.revision, entry.commandType, entry.isTransaction ? 1 : 0, entry.commandCount, entry.actorUserId, entry.actorEmail, entry.clientId ?? null, new Date().toISOString());
    // bound growth: keep the most recent 1000 operations per design
    database.prepare(`
      DELETE FROM design_operation_logs WHERE design_id = ? AND id NOT IN (
        SELECT id FROM design_operation_logs WHERE design_id = ? ORDER BY created_at DESC LIMIT 1000
      )
    `).run(entry.designId, entry.designId);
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

  function workspaceRoleFor(userId: string, workspaceId: string): WorkspaceRole | undefined {
    const member = database.prepare('SELECT role FROM workspace_members WHERE workspace_id = ? AND user_id = ?').get(workspaceId, userId) as { role: WorkspaceRole } | undefined;
    if (member) return member.role;
    const workspace = database.prepare('SELECT owner_id as ownerId FROM workspaces WHERE id = ?').get(workspaceId) as { ownerId: string } | undefined;
    return workspace?.ownerId === userId ? 'owner' : undefined;
  }

  function listWorkspacesForUser(userId: string) {
    const rows = database.prepare(`
      SELECT w.id, w.name, w.owner_id as ownerId, w.created_at as createdAt, wm.role,
        (SELECT COUNT(*) FROM workspace_members count_members WHERE count_members.workspace_id = w.id) as memberCount
      FROM workspaces w
      JOIN workspace_members wm ON wm.workspace_id = w.id AND wm.user_id = ?
      ORDER BY w.created_at ASC
    `).all(userId) as unknown as Array<WorkspaceRow & { role: WorkspaceRole; memberCount: number }>;
    return rows.map((row) => ({ ...row, usage: workspaceUsagePayload(row.id) }));
  }

  function workspaceMembers(workspaceId: string) {
    return database.prepare(`
      SELECT u.id, u.email, u.name, wm.role, wm.created_at as createdAt
      FROM workspace_members wm JOIN users u ON u.id = wm.user_id
      WHERE wm.workspace_id = ? ORDER BY wm.created_at ASC
    `).all(workspaceId) as Array<Record<string, unknown>>;
  }

  function workspaceInvites(workspaceId: string) {
    database.prepare('DELETE FROM workspace_invites WHERE expires_at < ? AND accepted_at IS NULL').run(Date.now());
    return database.prepare(`
      SELECT token, email, role, created_at as createdAt, expires_at as expiresAt, accepted_at as acceptedAt
      FROM workspace_invites WHERE workspace_id = ? ORDER BY created_at DESC
    `).all(workspaceId) as Array<Record<string, unknown>>;
  }

  function workspacePlanLimits(plan: BillingPlanId): { ownedWorkspaces: number; seatsPerWorkspace: number } {
    return plan === 'pro' ? { ownedWorkspaces: 10, seatsPerWorkspace: 20 } : { ownedWorkspaces: 1, seatsPerWorkspace: 3 };
  }

  function workspaceSeatUsage(workspaceId: string): number {
    const members = database.prepare('SELECT COUNT(*) as count FROM workspace_members WHERE workspace_id = ?').get(workspaceId) as { count: number };
    const pendingInvites = database.prepare(`
      SELECT COUNT(*) as count FROM workspace_invites invite
      WHERE invite.workspace_id = ? AND invite.accepted_at IS NULL AND invite.expires_at >= ?
        AND NOT EXISTS (
          SELECT 1 FROM workspace_members member
          JOIN users member_user ON member_user.id = member.user_id
          WHERE member.workspace_id = invite.workspace_id AND lower(member_user.email) = lower(invite.email)
        )
    `).get(workspaceId, Date.now()) as { count: number };
    return members.count + pendingInvites.count;
  }

  function workspaceOwnerPlan(workspaceId: string): BillingPlanId {
    const row = database.prepare(`
      SELECT owner.plan FROM workspaces workspace JOIN users owner ON owner.id = workspace.owner_id WHERE workspace.id = ?
    `).get(workspaceId) as { plan?: BillingPlanId } | undefined;
    return row?.plan === 'pro' ? 'pro' : 'free';
  }

  function workspaceUsagePayload(workspaceId: string) {
    const limits = workspacePlanLimits(workspaceOwnerPlan(workspaceId));
    return { seats: workspaceSeatUsage(workspaceId), limits };
  }

  function auditWorkspace(
    workspaceId: string,
    actor: CloudUser,
    action: string,
    targetType?: string,
    targetId?: string,
    metadata: Record<string, unknown> = {},
  ): void {
    database.prepare(`
      INSERT INTO workspace_audit_logs (id, workspace_id, actor_user_id, actor_email, action, target_type, target_id, metadata_json, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(createId('audit'), workspaceId, actor.id, actor.email, action, targetType ?? null, targetId ?? null, JSON.stringify(metadata), new Date().toISOString());
    database.prepare(`
      DELETE FROM workspace_audit_logs
      WHERE workspace_id = ? AND id NOT IN (
        SELECT id FROM workspace_audit_logs WHERE workspace_id = ? ORDER BY created_at DESC LIMIT 500
      )
    `).run(workspaceId, workspaceId);
  }

  function workspaceAuditLogs(workspaceId: string) {
    return database.prepare(`
      SELECT id, actor_user_id as actorUserId, actor_email as actorEmail, action, target_type as targetType, target_id as targetId,
             metadata_json as metadataJson, created_at as createdAt
      FROM workspace_audit_logs WHERE workspace_id = ? ORDER BY created_at DESC LIMIT 100
    `).all(workspaceId) as Array<Record<string, unknown>>;
  }

  function workspaceExportPayload(workspaceId: string) {
    const workspace = database.prepare('SELECT id, name, owner_id as ownerId, created_at as createdAt FROM workspaces WHERE id = ?')
      .get(workspaceId) as WorkspaceRow | undefined;
    if (!workspace) return undefined;
    const designRows = database.prepare(`
      SELECT id, user_id as userId, name, width, height, revision, document_json as documentJson, created_at as createdAt, updated_at as updatedAt
      FROM designs WHERE workspace_id = ? ORDER BY created_at ASC
    `).all(workspaceId) as Array<Record<string, unknown>>;
    return {
      exportedAt: new Date().toISOString(),
      format: 'wriven-workspace-backup',
      version: 1,
      workspace: { ...workspace, usage: workspaceUsagePayload(workspaceId) },
      members: workspaceMembers(workspaceId),
      invites: workspaceInvites(workspaceId).map((invite) => ({
        email: invite.email,
        role: invite.role,
        createdAt: invite.createdAt,
        expiresAt: invite.expiresAt,
        acceptedAt: invite.acceptedAt,
        tokenRedacted: true,
      })),
      designs: designRows.map((row) => {
        const designId = String(row.id);
        const ownerId = String(row.userId);
        const shares = database.prepare(`
          SELECT role, created_at as createdAt, revoked_at as revokedAt
          FROM shares WHERE design_id = ? AND owner_id = ? ORDER BY created_at ASC
        `).all(designId, ownerId) as Array<Record<string, unknown>>;
        return {
          id: designId,
          ownerId,
          name: row.name,
          width: row.width,
          height: row.height,
          revision: row.revision,
          createdAt: row.createdAt,
          updatedAt: row.updatedAt,
          document: JSON.parse(String(row.documentJson)),
          comments: listComments(designId, ownerId),
          shares: shares.map((share) => ({ ...share, tokenRedacted: true })),
          presenceExported: false,
        };
      }),
      auditLogs: workspaceAuditLogs(workspaceId).map((entry) => {
        const tokenTarget = entry.targetType === 'share' || entry.targetType === 'workspace_invite';
        return {
          ...entry,
          targetId: tokenTarget ? null : entry.targetId,
          targetTokenRedacted: tokenTarget,
        };
      }),
    };
  }

  function personalDesignRow(id: string, userId: string): StoredDesignRow | undefined {
    return database.prepare('SELECT rowid as rowId, id, user_id, workspace_id, name, created_at, revision FROM designs WHERE id = ? AND user_id = ? AND workspace_id IS NULL')
      .get(id, userId) as StoredDesignRow | undefined;
  }

  function workspaceDesignRow(id: string, workspaceId: string): StoredDesignRow | undefined {
    return database.prepare('SELECT rowid as rowId, id, user_id, workspace_id, name, created_at, revision FROM designs WHERE id = ? AND workspace_id = ? LIMIT 1')
      .get(id, workspaceId) as StoredDesignRow | undefined;
  }

  function designRoleFor(row: StoredDesignRow, user: CloudUser): WorkspaceRole | undefined {
    if (!row.workspace_id) return row.user_id === user.id ? 'owner' : undefined;
    return workspaceRoleFor(user.id, row.workspace_id);
  }

  function findAccessibleDesign(id: string, user: CloudUser): { row: StoredDesignRow; role: WorkspaceRole } | undefined {
    const personal = personalDesignRow(id, user.id);
    if (personal) return { row: personal, role: 'owner' };
    const rows = database.prepare('SELECT rowid as rowId, id, user_id, workspace_id, name, created_at, revision FROM designs WHERE id = ? AND workspace_id IS NOT NULL')
      .all(id) as unknown as StoredDesignRow[];
    for (const row of rows) {
      const role = designRoleFor(row, user);
      if (role) return { row, role };
    }
    return undefined;
  }

  function canWriteWorkspaceDesign(role: WorkspaceRole | undefined): boolean {
    return role === 'owner' || role === 'editor';
  }

  function billingUser(userId: string): BillingUserRow | undefined {
    return database.prepare(`
      SELECT id, email, name, plan, subscription_status as subscriptionStatus,
             stripe_customer_id as stripeCustomerId, stripe_subscription_id as stripeSubscriptionId,
             current_period_end as currentPeriodEnd, cancel_at_period_end as cancelAtPeriodEnd
      FROM users WHERE id = ?
    `).get(userId) as BillingUserRow | undefined;
  }

  function billingUserForStripe(customerId: string, subscriptionId: string): BillingUserRow | undefined {
    return database.prepare(`
      SELECT id, email, name, plan, subscription_status as subscriptionStatus,
             stripe_customer_id as stripeCustomerId, stripe_subscription_id as stripeSubscriptionId,
             current_period_end as currentPeriodEnd, cancel_at_period_end as cancelAtPeriodEnd
      FROM users WHERE stripe_subscription_id = ? OR stripe_customer_id = ? LIMIT 1
    `).get(subscriptionId, customerId) as BillingUserRow | undefined;
  }

  function updateUserBilling(userId: string, patch: Partial<Omit<BillingUserRow, 'id' | 'email' | 'name'>>): void {
    const current = billingUser(userId);
    if (!current) return;
    const cleanPatch = Object.fromEntries(Object.entries(patch).filter(([, value]) => value !== undefined));
    const merged = { ...current, ...cleanPatch };
    database.prepare(`
      UPDATE users SET plan = ?, subscription_status = ?, stripe_customer_id = ?, stripe_subscription_id = ?,
        current_period_end = ?, cancel_at_period_end = ?
      WHERE id = ?
    `).run(
      merged.plan,
      merged.subscriptionStatus,
      merged.stripeCustomerId ?? null,
      merged.stripeSubscriptionId ?? null,
      merged.currentPeriodEnd ?? null,
      merged.cancelAtPeriodEnd ? 1 : 0,
      userId,
    );
  }

  function cloudDesignLimit(plan: BillingPlanId): number {
    return plan === 'pro' ? 100 : 3;
  }

  function billingPayload(user: CloudUser) {
    const row = billingUser(user.id);
    const plan: BillingPlanId = row?.plan === 'pro' ? 'pro' : 'free';
    const usage = database.prepare('SELECT COUNT(*) as count FROM designs WHERE user_id = ?').get(user.id) as { count: number };
    return {
      plan,
      subscriptionStatus: row?.subscriptionStatus ?? 'none',
      currentPeriodEnd: row?.currentPeriodEnd ?? null,
      cancelAtPeriodEnd: Boolean(row?.cancelAtPeriodEnd),
      usage: { cloudDesigns: usage.count },
      limits: { cloudDesigns: cloudDesignLimit(plan) },
      hasStripeCustomer: Boolean(row?.stripeCustomerId),
      stripe: {
        checkoutConfigured: Boolean(stripeSecretKey && stripeProPriceId),
        portalConfigured: Boolean(stripeSecretKey),
        webhookConfigured: Boolean(stripeWebhookSecret),
      },
    };
  }

  async function stripePost(path: string, params: Record<string, string>): Promise<Record<string, unknown>> {
    if (!stripeSecretKey) throw new Error('Stripe is not configured');
    const response = await fetch(`https://api.stripe.com/v1${path}`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${stripeSecretKey}`,
        'content-type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams(params).toString(),
      signal: AbortSignal.timeout(10_000),
    });
    const payload = asRecord(await response.json().catch(() => ({})));
    if (!response.ok) {
      const stripeError = asRecord(payload.error);
      throw new Error(String(stripeError.message ?? `Stripe request failed (${response.status})`));
    }
    return payload;
  }

  function requestPublicOrigin(request: IncomingMessage): string {
    const host = String(request.headers['x-forwarded-host'] ?? request.headers.host ?? '').split(',')[0]?.trim() || 'localhost';
    const proto = String(request.headers['x-forwarded-proto'] ?? '').split(',')[0]?.trim() || (isLoopbackHost(host) ? 'http' : 'https');
    return `${proto}://${host}`;
  }

  function applySubscriptionToUser(userId: string, input: { customerId?: string; subscriptionId?: string; status?: string; currentPeriodEnd?: number; cancelAtPeriodEnd?: boolean }): void {
    const status = (input.status ?? 'active') as BillingSubscriptionStatus;
    const activeLike = status === 'active' || status === 'trialing' || status === 'past_due';
    updateUserBilling(userId, {
      plan: activeLike ? 'pro' : 'free',
      subscriptionStatus: status,
      stripeCustomerId: input.customerId,
      stripeSubscriptionId: input.subscriptionId,
      currentPeriodEnd: input.currentPeriodEnd ? new Date(input.currentPeriodEnd * 1000).toISOString() : null,
      cancelAtPeriodEnd: input.cancelAtPeriodEnd ? 1 : 0,
    });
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
      if (rateLimited(response, clientRateLimitKey(request, 'signup', '', trustedProxies), 5, 10 * 60 * 1000)) return;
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
      if (rateLimited(response, clientRateLimitKey(request, 'login', emailForLimit, trustedProxies), 10, 5 * 60 * 1000)) return;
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
      if (rateLimited(response, clientRateLimitKey(request, 'shared-document', access.token, trustedProxies), 180)) return;
      const body = await readBody(request) as { document?: unknown; baseRevision?: unknown };
      let document: DesignDocument;
      try {
        document = validateDocumentForWrite(body.document);
      } catch (error) {
        return sendDocumentValidationError(response, error);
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
      if (rateLimited(response, clientRateLimitKey(request, 'shared-comment', access.token, trustedProxies), 40)) return;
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
      if (rateLimited(response, clientRateLimitKey(request, 'shared-resolve', access.token, trustedProxies), 80)) return;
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
      if (rateLimited(response, clientRateLimitKey(request, 'shared-presence', access.token, trustedProxies), 120)) return;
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

    if (pathname === '/api/billing/webhook' && method === 'POST') {
      if (!stripeWebhookSecret) return sendError(response, 503, 'Stripe webhook is not configured');
      const signature = request.headers['stripe-signature'];
      const rawBody = await readRawBody(request, 1024 * 1024);
      if (typeof signature !== 'string' || !verifyStripeSignature(rawBody, signature, stripeWebhookSecret)) {
        return sendError(response, 401, 'Invalid Stripe webhook signature');
      }
      let event: Record<string, unknown>;
      try {
        event = asRecord(JSON.parse(rawBody.toString('utf8')));
      } catch {
        return sendError(response, 400, 'Malformed Stripe webhook body');
      }
      const type = String(event.type ?? '');
      const object = asRecord(asRecord(event.data).object);

      if (type === 'checkout.session.completed') {
        const metadata = asRecord(object.metadata);
        const userId = String(metadata.user_id ?? object.client_reference_id ?? '');
        if (userId) {
          applySubscriptionToUser(userId, {
            customerId: String(object.customer ?? '') || undefined,
            subscriptionId: String(object.subscription ?? '') || undefined,
            status: 'active',
          });
        }
      }

      if (type === 'customer.subscription.updated' || type === 'customer.subscription.deleted') {
        const customerId = String(object.customer ?? '');
        const subscriptionId = String(object.id ?? '');
        const row = billingUserForStripe(customerId, subscriptionId);
        if (row) {
          applySubscriptionToUser(row.id, {
            customerId,
            subscriptionId,
            status: type.endsWith('deleted') ? 'canceled' : String(object.status ?? 'active'),
            currentPeriodEnd: Number(object.current_period_end ?? 0) || undefined,
            cancelAtPeriodEnd: Boolean(object.cancel_at_period_end),
          });
        }
      }

      return sendJson(response, 200, { ok: true, received: true });
    }

    const user = userForRequest(request);
    if (!user) return sendError(response, 401, 'Not signed in');

    if (pathname === '/api/billing/status' && method === 'GET') {
      return sendJson(response, 200, { ok: true, billing: billingPayload(user) });
    }

    if (pathname === '/api/billing/sandbox-plan' && method === 'POST') {
      if (!billingSandboxEnabled) return sendError(response, 404, 'API route not found');
      if (rateLimited(response, clientRateLimitKey(request, 'sandbox-plan', user.id, trustedProxies), 20)) return;
      const body = await readBody(request) as Record<string, unknown>;
      const plan: BillingPlanId = body.plan === 'pro' ? 'pro' : 'free';
      updateUserBilling(user.id, {
        plan,
        subscriptionStatus: plan === 'pro' ? 'active' : 'none',
        stripeCustomerId: null,
        stripeSubscriptionId: null,
        currentPeriodEnd: null,
        cancelAtPeriodEnd: 0,
      });
      return sendJson(response, 200, { ok: true, billing: billingPayload(user) });
    }

    if (pathname === '/api/billing/checkout' && method === 'POST') {
      if (rateLimited(response, clientRateLimitKey(request, 'billing-checkout', user.id, trustedProxies), 20)) return;
      if (!stripeSecretKey || !stripeProPriceId) return sendError(response, 503, 'Stripe checkout is not configured');
      const row = billingUser(user.id);
      const origin = requestPublicOrigin(request);
      const params: Record<string, string> = {
        mode: 'subscription',
        'line_items[0][price]': stripeProPriceId,
        'line_items[0][quantity]': '1',
        success_url: `${origin}/?billing=success`,
        cancel_url: `${origin}/?billing=cancel`,
        client_reference_id: user.id,
        'metadata[user_id]': user.id,
        'subscription_data[metadata][user_id]': user.id,
      };
      if (row?.stripeCustomerId) params.customer = row.stripeCustomerId;
      else params.customer_email = user.email;
      try {
        const session = await stripePost('/checkout/sessions', params);
        return sendJson(response, 200, { ok: true, url: session.url });
      } catch (error) {
        return sendError(response, 502, error instanceof Error ? error.message : 'Stripe checkout failed');
      }
    }

    if (pathname === '/api/billing/portal' && method === 'POST') {
      if (rateLimited(response, clientRateLimitKey(request, 'billing-portal', user.id, trustedProxies), 20)) return;
      if (!stripeSecretKey) return sendError(response, 503, 'Stripe portal is not configured');
      const row = billingUser(user.id);
      if (!row?.stripeCustomerId) return sendError(response, 409, 'No Stripe customer is linked to this account');
      try {
        const session = await stripePost('/billing_portal/sessions', {
          customer: row.stripeCustomerId,
          return_url: requestPublicOrigin(request),
        });
        return sendJson(response, 200, { ok: true, url: session.url });
      } catch (error) {
        return sendError(response, 502, error instanceof Error ? error.message : 'Stripe portal failed');
      }
    }

    if (pathname === '/api/workspaces' && method === 'GET') {
      return sendJson(response, 200, { ok: true, workspaces: listWorkspacesForUser(user.id) });
    }

    if (pathname === '/api/workspaces' && method === 'POST') {
      if (rateLimited(response, clientRateLimitKey(request, 'create-workspace', user.id, trustedProxies), 20)) return;
      const body = await readBody(request) as Record<string, unknown>;
      const name = String(body.name ?? '').trim();
      if (name.length < 2 || name.length > 80) return sendError(response, 400, 'Workspace name needs 2-80 characters');
      const billing = billingUser(user.id);
      const plan: BillingPlanId = billing?.plan === 'pro' ? 'pro' : 'free';
      const ownedCount = database.prepare('SELECT COUNT(*) as count FROM workspaces WHERE owner_id = ?').get(user.id) as { count: number };
      const workspaceLimits = workspacePlanLimits(plan);
      if (ownedCount.count >= workspaceLimits.ownedWorkspaces) {
        return sendJson(response, 403, {
          ok: false,
          error: `${plan === 'free' ? 'Free' : 'Pro'} plan workspace limit reached`,
          code: 'workspace_plan_limit_reached',
          usage: { ownedWorkspaces: ownedCount.count },
          limits: workspaceLimits,
        });
      }
      const workspace = { id: createId('workspace'), name, ownerId: user.id, createdAt: new Date().toISOString() };
      transaction(() => {
        database.prepare('INSERT INTO workspaces (id, name, owner_id, created_at) VALUES (?, ?, ?, ?)')
          .run(workspace.id, workspace.name, workspace.ownerId, workspace.createdAt);
        database.prepare('INSERT INTO workspace_members (workspace_id, user_id, role, created_at) VALUES (?, ?, ?, ?)')
          .run(workspace.id, user.id, 'owner', workspace.createdAt);
        auditWorkspace(workspace.id, user, 'workspace.create', 'workspace', workspace.id, { name });
      });
      return sendJson(response, 200, { ok: true, workspace: { ...workspace, role: 'owner', memberCount: 1, usage: workspaceUsagePayload(workspace.id) } });
    }

    if (pathname === '/api/workspaces/import' && method === 'POST') {
      if (rateLimited(response, clientRateLimitKey(request, 'import-workspace', user.id, trustedProxies), 10)) return;
      const body = await readBody(request) as Record<string, unknown>;
      let backup: WorkspaceBackupImportInput;
      try {
        backup = normalizeWorkspaceBackup(body.backup);
      } catch (error) {
        if (error instanceof DocumentComplexityError) return sendDocumentValidationError(response, error);
        return sendError(response, 400, error instanceof Error ? error.message : 'Invalid workspace backup');
      }
      const name = String(body.name ?? backup.sourceWorkspaceName).trim();
      if (name.length < 2 || name.length > 80) return sendError(response, 400, 'Workspace name needs 2-80 characters');

      const billing = billingPayload(user);
      const workspaceLimits = workspacePlanLimits(billing.plan);
      const ownedCount = database.prepare('SELECT COUNT(*) as count FROM workspaces WHERE owner_id = ?').get(user.id) as { count: number };
      if (ownedCount.count >= workspaceLimits.ownedWorkspaces) {
        return sendJson(response, 403, {
          ok: false,
          error: `${billing.plan === 'free' ? 'Free' : 'Pro'} plan workspace limit reached`,
          code: 'workspace_plan_limit_reached',
          usage: { ownedWorkspaces: ownedCount.count },
          limits: workspaceLimits,
        });
      }
      if (billing.usage.cloudDesigns + backup.designs.length > billing.limits.cloudDesigns) {
        return sendJson(response, 403, {
          ok: false,
          error: `${billing.plan === 'free' ? 'Free' : 'Pro'} plan cloud design limit reached`,
          code: 'plan_limit_reached',
          usage: billing.usage,
          limits: billing.limits,
          requiredDesigns: backup.designs.length,
        });
      }

      const createdAt = new Date().toISOString();
      const workspace = { id: createId('workspace'), name, ownerId: user.id, createdAt };
      const idMap: Record<string, string> = {};
      let restoredComments = 0;
      try {
        transaction(() => {
          database.prepare('INSERT INTO workspaces (id, name, owner_id, created_at) VALUES (?, ?, ?, ?)')
            .run(workspace.id, workspace.name, workspace.ownerId, workspace.createdAt);
          database.prepare('INSERT INTO workspace_members (workspace_id, user_id, role, created_at) VALUES (?, ?, ?, ?)')
            .run(workspace.id, user.id, 'owner', workspace.createdAt);
          for (const designInput of backup.designs) {
            const designId = createId('design');
            idMap[designInput.sourceId] = designId;
            const restoredDocument = validateDocumentForWrite({ ...designInput.document, id: designId });
            database.prepare(`
              INSERT INTO designs (id, user_id, workspace_id, name, width, height, revision, document_json, created_at, updated_at)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            `).run(
              designId,
              user.id,
              workspace.id,
              restoredDocument.name,
              restoredDocument.width,
              restoredDocument.height,
              1,
              JSON.stringify(restoredDocument),
              designInput.createdAt,
              designInput.updatedAt,
            );
            for (const comment of designInput.comments) {
              database.prepare(`
                INSERT INTO comments (id, design_id, owner_id, page_id, element_id, body, author_name, author_user_id, client_id, created_at, resolved_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
              `).run(
                createId('comment'),
                designId,
                user.id,
                comment.pageId,
                comment.elementId,
                comment.body,
                comment.authorName,
                null,
                comment.clientId,
                comment.createdAt,
                comment.resolvedAt,
              );
              restoredComments += 1;
            }
          }
          auditWorkspace(workspace.id, user, 'workspace.import', 'workspace', workspace.id, {
            name,
            sourceWorkspaceId: backup.sourceWorkspaceId || null,
            sourceWorkspaceName: backup.sourceWorkspaceName,
            designs: backup.designs.length,
            comments: restoredComments,
          });
        });
      } catch (error) {
        if (error instanceof DocumentComplexityError) return sendDocumentValidationError(response, error);
        throw error;
      }
      return sendJson(response, 200, {
        ok: true,
        workspace: { ...workspace, role: 'owner', memberCount: 1, usage: workspaceUsagePayload(workspace.id) },
        restored: { designs: backup.designs.length, comments: restoredComments },
        idMap,
      });
    }

    if (pathname === '/api/workspaces/accept-invite' && method === 'POST') {
      if (rateLimited(response, clientRateLimitKey(request, 'accept-invite', user.id, trustedProxies), 30)) return;
      const body = await readBody(request) as Record<string, unknown>;
      const token = String(body.token ?? '').trim();
      if (!token || token.length > 200) return sendError(response, 400, 'Invite token is required');
      const invite = database.prepare(`
        SELECT token, workspace_id as workspaceId, email, role, expires_at as expiresAt, accepted_at as acceptedAt
        FROM workspace_invites WHERE token = ?
      `).get(token) as { token: string; workspaceId: string; email: string; role: Exclude<WorkspaceRole, 'owner'>; expiresAt: number; acceptedAt?: string | null } | undefined;
      if (!invite || invite.acceptedAt) return sendError(response, 404, 'Invite not found or already accepted');
      if (invite.expiresAt < Date.now()) return sendError(response, 410, 'Invite expired');
      if (normalizeEmail(invite.email) !== normalizeEmail(user.email)) return sendError(response, 403, 'Invite belongs to a different email');
      const membership = transaction(() => {
        const existing = database.prepare('SELECT role FROM workspace_members WHERE workspace_id = ? AND user_id = ?').get(invite.workspaceId, user.id) as { role: WorkspaceRole } | undefined;
        const roleRank: Record<WorkspaceRole, number> = { owner: 3, editor: 2, viewer: 1 };
        const role = existing && roleRank[existing.role] >= roleRank[invite.role] ? existing.role : invite.role;
        database.prepare(`
          INSERT INTO workspace_members (workspace_id, user_id, role, created_at) VALUES (?, ?, ?, ?)
          ON CONFLICT(workspace_id, user_id) DO UPDATE SET role = excluded.role
        `).run(invite.workspaceId, user.id, role, new Date().toISOString());
        database.prepare('UPDATE workspace_invites SET accepted_at = ? WHERE token = ?').run(new Date().toISOString(), token);
        auditWorkspace(invite.workspaceId, user, 'invite.accept', 'workspace_invite', token, { role, email: invite.email });
        return role;
      });
      const workspace = database.prepare('SELECT id, name, owner_id as ownerId, created_at as createdAt FROM workspaces WHERE id = ?').get(invite.workspaceId) as WorkspaceRow | undefined;
      return sendJson(response, 200, { ok: true, workspace: workspace ? { ...workspace, role: membership } : undefined });
    }

    const workspaceMatch = pathname.match(/^\/api\/workspaces\/([^/]+)$/);
    if (workspaceMatch && method === 'GET') {
      const workspaceId = decodeURIComponent(workspaceMatch[1]);
      const role = workspaceRoleFor(user.id, workspaceId);
      if (!role) return sendError(response, 404, 'Workspace not found');
      const workspace = database.prepare('SELECT id, name, owner_id as ownerId, created_at as createdAt FROM workspaces WHERE id = ?').get(workspaceId) as WorkspaceRow | undefined;
      if (!workspace) return sendError(response, 404, 'Workspace not found');
      return sendJson(response, 200, {
        ok: true,
        workspace: { ...workspace, role },
        members: workspaceMembers(workspaceId),
        invites: role === 'owner' ? workspaceInvites(workspaceId) : [],
        usage: workspaceUsagePayload(workspaceId),
        auditLogs: role === 'owner' ? workspaceAuditLogs(workspaceId) : [],
      });
    }

    const workspaceInvitesMatch = pathname.match(/^\/api\/workspaces\/([^/]+)\/invites$/);
    if (workspaceInvitesMatch && method === 'POST') {
      const workspaceId = decodeURIComponent(workspaceInvitesMatch[1]);
      if (workspaceRoleFor(user.id, workspaceId) !== 'owner') return sendError(response, 403, 'Only workspace owners can invite members');
      if (rateLimited(response, clientRateLimitKey(request, 'workspace-invite', user.id, trustedProxies), 40)) return;
      const body = await readBody(request) as Record<string, unknown>;
      const email = normalizeEmail(body.email);
      const role = body.role === 'viewer' ? 'viewer' : 'editor';
      if (!/^\S+@\S+\.\S+$/.test(email)) return sendError(response, 400, 'Invite email không hợp lệ');
      const existingMemberForEmail = database.prepare(`
        SELECT member.user_id as userId FROM workspace_members member
        JOIN users member_user ON member_user.id = member.user_id
        WHERE member.workspace_id = ? AND lower(member_user.email) = ?
      `).get(workspaceId, email) as { userId: string } | undefined;
      const usage = workspaceUsagePayload(workspaceId);
      if (!existingMemberForEmail && usage.seats >= usage.limits.seatsPerWorkspace) {
        return sendJson(response, 403, {
          ok: false,
          error: 'Workspace seat limit reached',
          code: 'workspace_seat_limit_reached',
          usage: { seats: usage.seats },
          limits: usage.limits,
        });
      }
      const invite = {
        token: randomBytes(24).toString('base64url'),
        workspaceId,
        email,
        role,
        createdAt: new Date().toISOString(),
        expiresAt: Date.now() + 7 * 24 * 60 * 60 * 1000,
      };
      database.prepare(`
        INSERT INTO workspace_invites (token, workspace_id, email, role, inviter_id, created_at, expires_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(invite.token, workspaceId, email, role, user.id, invite.createdAt, invite.expiresAt);
      auditWorkspace(workspaceId, user, 'invite.create', 'workspace_invite', invite.token, { email, role });
      return sendJson(response, 200, { ok: true, invite });
    }

    const workspaceRenameMatch = pathname.match(/^\/api\/workspaces\/([^/]+)\/rename$/);
    if (workspaceRenameMatch && method === 'POST') {
      const workspaceId = decodeURIComponent(workspaceRenameMatch[1]);
      if (workspaceRoleFor(user.id, workspaceId) !== 'owner') return sendError(response, 403, 'Only workspace owners can rename workspaces');
      const body = await readBody(request) as Record<string, unknown>;
      const name = String(body.name ?? '').trim();
      if (name.length < 2 || name.length > 80) return sendError(response, 400, 'Workspace name needs 2-80 characters');
      const workspace = database.prepare('SELECT name FROM workspaces WHERE id = ?').get(workspaceId) as { name: string } | undefined;
      if (!workspace) return sendError(response, 404, 'Workspace not found');
      database.prepare('UPDATE workspaces SET name = ? WHERE id = ?').run(name, workspaceId);
      auditWorkspace(workspaceId, user, 'workspace.rename', 'workspace', workspaceId, { previousName: workspace.name, name });
      return sendJson(response, 200, { ok: true, workspace: { id: workspaceId, name } });
    }

    const workspaceTransferMatch = pathname.match(/^\/api\/workspaces\/([^/]+)\/transfer$/);
    if (workspaceTransferMatch && method === 'POST') {
      const workspaceId = decodeURIComponent(workspaceTransferMatch[1]);
      if (workspaceRoleFor(user.id, workspaceId) !== 'owner') return sendError(response, 403, 'Only workspace owners can transfer ownership');
      const body = await readBody(request) as Record<string, unknown>;
      const targetUserId = String(body.userId ?? '').trim();
      if (!targetUserId) return sendError(response, 400, 'Target member is required');
      const workspace = database.prepare('SELECT owner_id as ownerId, name FROM workspaces WHERE id = ?').get(workspaceId) as { ownerId: string; name: string } | undefined;
      if (!workspace) return sendError(response, 404, 'Workspace not found');
      if (workspace.ownerId !== user.id) return sendError(response, 403, 'Only the current workspace owner can transfer ownership');
      if (targetUserId === workspace.ownerId) return sendError(response, 400, 'Target is already the workspace owner');
      const target = database.prepare(`
        SELECT u.id, u.email, u.name, wm.role FROM workspace_members wm JOIN users u ON u.id = wm.user_id WHERE wm.workspace_id = ? AND wm.user_id = ?
      `).get(workspaceId, targetUserId) as { id: string; email: string; name: string; role: WorkspaceRole } | undefined;
      if (!target) return sendError(response, 404, 'Target must be an existing workspace member');
      const targetBilling = billingUser(targetUserId);
      const targetPlan: BillingPlanId = targetBilling?.plan === 'pro' ? 'pro' : 'free';
      const targetLimits = workspacePlanLimits(targetPlan);
      const targetOwnedCount = database.prepare('SELECT COUNT(*) as count FROM workspaces WHERE owner_id = ?').get(targetUserId) as { count: number };
      if (targetOwnedCount.count >= targetLimits.ownedWorkspaces) {
        return sendJson(response, 403, {
          ok: false,
          error: 'Target member workspace ownership limit reached',
          code: 'workspace_plan_limit_reached',
          usage: { ownedWorkspaces: targetOwnedCount.count },
          limits: targetLimits,
        });
      }
      const now = new Date().toISOString();
      transaction(() => {
        database.prepare('UPDATE workspaces SET owner_id = ? WHERE id = ?').run(targetUserId, workspaceId);
        database.prepare(`
          INSERT INTO workspace_members (workspace_id, user_id, role, created_at) VALUES (?, ?, ?, ?)
          ON CONFLICT(workspace_id, user_id) DO UPDATE SET role = excluded.role
        `).run(workspaceId, workspace.ownerId, 'editor', now);
        database.prepare(`
          INSERT INTO workspace_members (workspace_id, user_id, role, created_at) VALUES (?, ?, ?, ?)
          ON CONFLICT(workspace_id, user_id) DO UPDATE SET role = excluded.role
        `).run(workspaceId, targetUserId, 'owner', now);
        auditWorkspace(workspaceId, user, 'workspace.transfer', 'workspace', workspaceId, {
          previousOwnerId: workspace.ownerId,
          newOwnerId: targetUserId,
          newOwnerEmail: target.email,
        });
      });
      return sendJson(response, 200, {
        ok: true,
        workspace: { id: workspaceId, name: workspace.name, ownerId: targetUserId },
        members: workspaceMembers(workspaceId),
      });
    }

    const workspaceExportMatch = pathname.match(/^\/api\/workspaces\/([^/]+)\/export$/);
    if (workspaceExportMatch && method === 'POST') {
      const workspaceId = decodeURIComponent(workspaceExportMatch[1]);
      if (workspaceRoleFor(user.id, workspaceId) !== 'owner') return sendError(response, 403, 'Only workspace owners can export workspace backups');
      if (rateLimited(response, clientRateLimitKey(request, 'workspace-export', user.id, trustedProxies), 20)) return;
      const workspace = database.prepare('SELECT owner_id as ownerId FROM workspaces WHERE id = ?').get(workspaceId) as { ownerId: string } | undefined;
      if (!workspace) return sendError(response, 404, 'Workspace not found');
      if (workspace.ownerId !== user.id) return sendError(response, 403, 'Only the current workspace owner can export workspace backups');
      auditWorkspace(workspaceId, user, 'workspace.export', 'workspace', workspaceId);
      const payload = workspaceExportPayload(workspaceId);
      if (!payload) return sendError(response, 404, 'Workspace not found');
      return sendJson(response, 200, { ok: true, backup: payload });
    }

    const workspaceDeleteMatch = pathname.match(/^\/api\/workspaces\/([^/]+)\/delete$/);
    if (workspaceDeleteMatch && method === 'POST') {
      const workspaceId = decodeURIComponent(workspaceDeleteMatch[1]);
      if (workspaceRoleFor(user.id, workspaceId) !== 'owner') return sendError(response, 403, 'Only workspace owners can delete workspaces');
      if (rateLimited(response, clientRateLimitKey(request, 'workspace-delete', user.id, trustedProxies), 10)) return;
      const body = await readBody(request) as Record<string, unknown>;
      const workspace = database.prepare('SELECT name, owner_id as ownerId FROM workspaces WHERE id = ?').get(workspaceId) as { name: string; ownerId: string } | undefined;
      if (!workspace) return sendError(response, 404, 'Workspace not found');
      if (workspace.ownerId !== user.id) return sendError(response, 403, 'Only the current workspace owner can delete workspaces');
      if (String(body.confirmation ?? '').trim() !== workspace.name) {
        return sendJson(response, 400, { ok: false, error: 'Type the exact workspace name to delete it', code: 'workspace_confirmation_mismatch' });
      }
      const designRows = database.prepare('SELECT id, user_id as userId FROM designs WHERE workspace_id = ?')
        .all(workspaceId) as Array<{ id: string; userId: string }>;
      const removed = { designs: 0, shares: 0, comments: 0, presence: 0, invites: 0, members: 0, auditLogs: 0 };
      transaction(() => {
        for (const design of designRows) {
          removed.shares += Number(database.prepare('DELETE FROM shares WHERE design_id = ? AND owner_id = ?').run(design.id, design.userId).changes);
          removed.comments += Number(database.prepare('DELETE FROM comments WHERE design_id = ? AND owner_id = ?').run(design.id, design.userId).changes);
          removed.presence += Number(database.prepare('DELETE FROM presence WHERE design_id = ? AND owner_id = ?').run(design.id, design.userId).changes);
        }
        removed.designs = Number(database.prepare('DELETE FROM designs WHERE workspace_id = ?').run(workspaceId).changes);
        removed.invites = Number(database.prepare('DELETE FROM workspace_invites WHERE workspace_id = ?').run(workspaceId).changes);
        removed.members = Number(database.prepare('DELETE FROM workspace_members WHERE workspace_id = ?').run(workspaceId).changes);
        removed.auditLogs = Number(database.prepare('DELETE FROM workspace_audit_logs WHERE workspace_id = ?').run(workspaceId).changes);
        database.prepare('DELETE FROM workspaces WHERE id = ?').run(workspaceId);
      });
      return sendJson(response, 200, { ok: true, removed });
    }

    const workspaceMemberRoleMatch = pathname.match(/^\/api\/workspaces\/([^/]+)\/members\/([^/]+)\/role$/);
    if (workspaceMemberRoleMatch && method === 'POST') {
      const workspaceId = decodeURIComponent(workspaceMemberRoleMatch[1]);
      const memberId = decodeURIComponent(workspaceMemberRoleMatch[2]);
      if (workspaceRoleFor(user.id, workspaceId) !== 'owner') return sendError(response, 403, 'Only workspace owners can update member roles');
      const body = await readBody(request) as Record<string, unknown>;
      const role = body.role === 'editor' || body.role === 'viewer' ? body.role : undefined;
      if (!role) return sendError(response, 400, 'Role must be editor or viewer');
      const workspace = database.prepare('SELECT owner_id as ownerId FROM workspaces WHERE id = ?').get(workspaceId) as { ownerId: string } | undefined;
      if (!workspace) return sendError(response, 404, 'Workspace not found');
      if (workspace.ownerId !== user.id) return sendError(response, 403, 'Only the current workspace owner can update member roles');
      if (memberId === workspace.ownerId) return sendError(response, 400, 'Use transfer ownership to change the workspace owner');
      const member = database.prepare('SELECT u.email, u.name, wm.role FROM workspace_members wm JOIN users u ON u.id = wm.user_id WHERE wm.workspace_id = ? AND wm.user_id = ?')
        .get(workspaceId, memberId) as { email: string; name: string; role: WorkspaceRole } | undefined;
      if (!member) return sendError(response, 404, 'Workspace member not found');
      if (member.role !== role) {
        transaction(() => {
          database.prepare('UPDATE workspace_members SET role = ? WHERE workspace_id = ? AND user_id = ?').run(role, workspaceId, memberId);
          auditWorkspace(workspaceId, user, 'member.role', 'workspace_member', memberId, {
            email: member.email,
            previousRole: member.role,
            role,
          });
        });
      }
      return sendJson(response, 200, { ok: true, members: workspaceMembers(workspaceId) });
    }

    const workspaceMemberMatch = pathname.match(/^\/api\/workspaces\/([^/]+)\/members\/([^/]+)$/);
    if (workspaceMemberMatch && method === 'DELETE') {
      const workspaceId = decodeURIComponent(workspaceMemberMatch[1]);
      const memberId = decodeURIComponent(workspaceMemberMatch[2]);
      if (workspaceRoleFor(user.id, workspaceId) !== 'owner') return sendError(response, 403, 'Only workspace owners can remove members');
      const workspace = database.prepare('SELECT owner_id as ownerId FROM workspaces WHERE id = ?').get(workspaceId) as { ownerId: string } | undefined;
      if (!workspace) return sendError(response, 404, 'Workspace not found');
      if (memberId === workspace.ownerId) return sendError(response, 400, 'Workspace owner cannot be removed');
      const member = database.prepare('SELECT u.email, u.name, wm.role FROM workspace_members wm JOIN users u ON u.id = wm.user_id WHERE wm.workspace_id = ? AND wm.user_id = ?')
        .get(workspaceId, memberId) as { email: string; name: string; role: WorkspaceRole } | undefined;
      const result = database.prepare('DELETE FROM workspace_members WHERE workspace_id = ? AND user_id = ?').run(workspaceId, memberId);
      if (!result.changes) return sendError(response, 404, 'Workspace member not found');
      auditWorkspace(workspaceId, user, 'member.remove', 'workspace_member', memberId, { email: member?.email, role: member?.role });
      return sendJson(response, 200, { ok: true });
    }

    const operationsMatch = pathname.match(/^\/api\/designs\/([^/]+)\/operations$/);
    if (operationsMatch && method === 'GET') {
      const designId = operationsMatch[1];
      const personal = personalDesignRow(designId, user.id);
      let authorized = Boolean(personal);
      if (!authorized) {
        const shared = database.prepare(`
          SELECT d.id FROM designs d
          JOIN workspace_members wm ON wm.workspace_id = d.workspace_id AND wm.user_id = ?
          WHERE d.id = ?
        `).get(user.id, designId);
        authorized = Boolean(shared);
      }
      if (!authorized) return sendError(response, 404, 'Design not found');
      const url = new URL(request.url ?? '', 'http://localhost');
      const limit = Math.min(200, Math.max(1, Number(url.searchParams.get('limit')) || 100));
      const rows = database.prepare(`
        SELECT revision, command_type as commandType, is_transaction as isTransaction, command_count as commandCount,
               actor_user_id as actorUserId, actor_email as actorEmail, client_id as clientId, created_at as createdAt
        FROM design_operation_logs WHERE design_id = ? ORDER BY created_at DESC, revision DESC LIMIT ?
      `).all(designId, limit) as Array<Record<string, unknown>>;
      return sendJson(response, 200, {
        ok: true,
        operations: rows.map((row) => ({ ...row, isTransaction: Boolean(row.isTransaction) })),
      });
    }

    if (pathname === '/api/designs' && method === 'GET') {
      const personalRows = database.prepare(`
        SELECT id, user_id, workspace_id, name, width, height, revision, created_at, updated_at
        FROM designs WHERE user_id = ? AND workspace_id IS NULL
      `).all(user.id) as Array<Record<string, unknown>>;
      const workspaceRows = database.prepare(`
        SELECT d.id, d.user_id, d.workspace_id, d.name, d.width, d.height, d.revision, d.created_at, d.updated_at,
               w.name as workspace_name, wm.role as workspace_role
        FROM designs d
        JOIN workspace_members wm ON wm.workspace_id = d.workspace_id AND wm.user_id = ?
        JOIN workspaces w ON w.id = d.workspace_id
      `).all(user.id) as Array<Record<string, unknown>>;
      const rows = [...personalRows, ...workspaceRows]
        .sort((left, right) => String(right.updated_at).localeCompare(String(left.updated_at)));
      return sendJson(response, 200, { ok: true, designs: rows.map(designSummary) });
    }

    if (pathname === '/api/designs' && method === 'POST') {
      if (rateLimited(response, clientRateLimitKey(request, 'cloud-save', user.id, trustedProxies), 180)) return;
      const body = await readBody(request) as { document?: unknown; baseRevision?: unknown; workspaceId?: unknown };
      let document: DesignDocument;
      try {
        document = validateDocumentForWrite(body.document);
      } catch (error) {
        return sendDocumentValidationError(response, error);
      }
      const workspaceId = typeof body.workspaceId === 'string' && body.workspaceId.trim() ? body.workspaceId.trim() : null;
      let role: WorkspaceRole = 'owner';
      if (workspaceId) {
        const workspaceRole = workspaceRoleFor(user.id, workspaceId);
        if (!workspaceRole) return sendError(response, 404, 'Workspace not found');
        role = workspaceRole;
        if (!canWriteWorkspaceDesign(role)) return sendError(response, 403, 'Workspace role is read-only');
      }
      const now = new Date().toISOString();
      const existing = workspaceId
        ? workspaceDesignRow(document.id, workspaceId)
        : personalDesignRow(document.id, user.id);
      if (!existing) {
        const billing = billingPayload(user);
        if (billing.usage.cloudDesigns >= billing.limits.cloudDesigns) {
          return sendJson(response, 403, {
            ok: false,
            error: `${billing.plan === 'free' ? 'Free' : 'Pro'} plan cloud design limit reached`,
            code: 'plan_limit_reached',
            billing,
          });
        }
        const conflictingOwnRow = database.prepare('SELECT workspace_id as workspaceId FROM designs WHERE id = ? AND user_id = ? LIMIT 1')
          .get(document.id, user.id) as { workspaceId: string | null } | undefined;
        if (conflictingOwnRow) {
          return sendError(response, 409, 'Document id already exists in another cloud scope');
        }
      }
      if (existing && Number(body.baseRevision) !== existing.revision) {
        return sendJson(response, 409, { ok: false, error: 'Cloud document changed on server', serverRevision: existing.revision });
      }
      const serverRevision = existing ? existing.revision + 1 : document.revision;
      if (existing) {
        database.prepare(`
          UPDATE designs SET name = ?, width = ?, height = ?, revision = ?, document_json = ?, updated_at = ?
          WHERE rowid = ?
        `).run(document.name, document.width, document.height, serverRevision, JSON.stringify(document), now, existing.rowId);
      } else {
        database.prepare(`
          INSERT INTO designs (id, user_id, workspace_id, name, width, height, revision, document_json, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(document.id, user.id, workspaceId, document.name, document.width, document.height, serverRevision, JSON.stringify(document), now, now);
      }
      if (workspaceId) {
        auditWorkspace(workspaceId, user, existing ? 'design.update' : 'design.create', 'design', document.id, {
          name: document.name,
          revision: serverRevision,
        });
      }
      invalidateRoomCore(document.id);
      const workspaceName = workspaceId
        ? (database.prepare('SELECT name FROM workspaces WHERE id = ?').get(workspaceId) as { name?: string } | undefined)?.name ?? null
        : null;
      return sendJson(response, 200, {
        ok: true,
        design: {
          id: document.id,
          name: document.name,
          width: document.width,
          height: document.height,
          revision: serverRevision,
          createdAt: existing?.created_at ?? now,
          updatedAt: now,
          ownerId: existing?.user_id ?? user.id,
          workspaceId,
          workspaceName,
          workspaceRole: workspaceId ? role : 'owner',
        },
      });
    }

    const sharesMatch = pathname.match(/^\/api\/designs\/([^/]+)\/shares$/);
    if (sharesMatch && method === 'GET') {
      const id = decodeURIComponent(sharesMatch[1]);
      const access = findAccessibleDesign(id, user);
      if (!access) return sendError(response, 404, 'Design not found');
      if (access.role !== 'owner') return sendError(response, 403, 'Only workspace owners can manage share links');
      const rows = database.prepare('SELECT token, role, created_at as createdAt FROM shares WHERE design_id = ? AND owner_id = ? AND revoked_at IS NULL ORDER BY created_at DESC')
        .all(id, access.row.user_id) as Array<Record<string, unknown>>;
      return sendJson(response, 200, { ok: true, shares: rows });
    }

    if (sharesMatch && method === 'POST') {
      if (rateLimited(response, clientRateLimitKey(request, 'create-share', user.id, trustedProxies), 30)) return;
      const id = decodeURIComponent(sharesMatch[1]);
      const access = findAccessibleDesign(id, user);
      if (!access) return sendError(response, 404, 'Design not found');
      if (access.role !== 'owner') return sendError(response, 403, 'Only workspace owners can manage share links');
      const body = await readBody(request) as Record<string, unknown>;
      const role = body.role === 'editor' ? 'editor' : 'viewer';
      const share = { token: randomBytes(24).toString('base64url'), role, createdAt: new Date().toISOString() };
      database.prepare('INSERT INTO shares (token, design_id, owner_id, role, created_at) VALUES (?, ?, ?, ?, ?)')
        .run(share.token, id, access.row.user_id, share.role, share.createdAt);
      if (access.row.workspace_id) auditWorkspace(access.row.workspace_id, user, 'share.create', 'share', share.token, { designId: id, role });
      return sendJson(response, 200, { ok: true, share });
    }

    const revokeShareMatch = pathname.match(/^\/api\/designs\/([^/]+)\/shares\/([^/]+)$/);
    if (revokeShareMatch && method === 'DELETE') {
      const designId = decodeURIComponent(revokeShareMatch[1]);
      const access = findAccessibleDesign(designId, user);
      if (!access) return sendError(response, 404, 'Design not found');
      if (access.role !== 'owner') return sendError(response, 403, 'Only workspace owners can manage share links');
      const result = database.prepare('UPDATE shares SET revoked_at = ? WHERE token = ? AND design_id = ? AND owner_id = ? AND revoked_at IS NULL')
        .run(new Date().toISOString(), decodeURIComponent(revokeShareMatch[2]), designId, access.row.user_id);
      if (!result.changes) return sendError(response, 404, 'Share not found');
      if (access.row.workspace_id) auditWorkspace(access.row.workspace_id, user, 'share.revoke', 'share', decodeURIComponent(revokeShareMatch[2]), { designId });
      return sendJson(response, 200, { ok: true });
    }

    const ownerCommentsMatch = pathname.match(/^\/api\/designs\/([^/]+)\/comments$/);
    if (ownerCommentsMatch && method === 'GET') {
      const id = decodeURIComponent(ownerCommentsMatch[1]);
      const access = findAccessibleDesign(id, user);
      if (!access) return sendError(response, 404, 'Design not found');
      return sendJson(response, 200, { ok: true, comments: listComments(id, access.row.user_id), presence: listPresence(id, access.row.user_id) });
    }

    const designMatch = pathname.match(/^\/api\/designs\/([^/]+)$/);
    if (designMatch && method === 'GET') {
      const id = decodeURIComponent(designMatch[1]);
      const access = findAccessibleDesign(id, user);
      if (!access) return sendError(response, 404, 'Design not found');
      const row = database.prepare('SELECT document_json FROM designs WHERE rowid = ?').get(access.row.rowId) as { document_json: string } | undefined;
      if (!row) return sendError(response, 404, 'Design not found');
      return sendJson(response, 200, {
        ok: true,
        document: JSON.parse(row.document_json),
        access: { role: access.role, workspaceId: access.row.workspace_id, ownerId: access.row.user_id },
      });
    }

    if (designMatch && method === 'DELETE') {
      const id = decodeURIComponent(designMatch[1]);
      const access = findAccessibleDesign(id, user);
      if (!access) return sendError(response, 404, 'Design not found');
      if (access.role !== 'owner') return sendError(response, 403, 'Only workspace owners can delete cloud designs');
      const designOwnerId = access.row.user_id;
      const result = transaction(() => {
        const deleted = database.prepare('DELETE FROM designs WHERE rowid = ?').run(access.row.rowId);
        if (deleted.changes) {
          database.prepare('DELETE FROM shares WHERE design_id = ? AND owner_id = ?').run(id, designOwnerId);
          database.prepare('DELETE FROM comments WHERE design_id = ? AND owner_id = ?').run(id, designOwnerId);
          database.prepare('DELETE FROM presence WHERE design_id = ? AND owner_id = ?').run(id, designOwnerId);
        }
        return deleted;
      });
      if (!result.changes) return sendError(response, 404, 'Design not found');
      if (access.row.workspace_id) auditWorkspace(access.row.workspace_id, user, 'design.delete', 'design', id, { name: access.row.name });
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

  // ---- realtime presence (websocket) ----
  const presenceColors = ['#EF4444', '#F59E0B', '#10B981', '#3B82F6', '#8B5CF6', '#EC4899', '#14B8A6', '#F97316'];
  const colorForUser = (userId: string): string => {
    let hash = 0;
    for (const char of userId) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
    return presenceColors[hash % presenceColors.length];
  };
  type PresenceState = { x?: number; y?: number; pageId?: string; selectionIds?: string[] };
  type PresenceClient = {
    clientId: string;
    user: CloudUser;
    socket: WebSocket;
    state: PresenceState;
  };
  type CollabRoom = Map<string, PresenceClient> & { core?: EditorCore; designId?: string; workspaceId?: string | null };
  const presenceRooms = new Map<string, CollabRoom>();
  const wss = new WebSocketServer({ noServer: true });
  const designAccessible = (designId: string, workspaceId: string | null, user: CloudUser): boolean => {
    if (workspaceId) {
      const row = database.prepare('SELECT 1 as ok FROM designs WHERE id = ? AND workspace_id = ? LIMIT 1').get(designId, workspaceId);
      return Boolean(row) && Boolean(workspaceRoleFor(user.id, workspaceId));
    }
    if (database.prepare('SELECT 1 as ok FROM designs WHERE id = ? AND user_id = ? AND workspace_id IS NULL LIMIT 1').get(designId, user.id)) return true;
    // any workspace design the user can see through membership
    const shared = database.prepare(`
      SELECT 1 as ok FROM designs d
      JOIN workspace_members wm ON wm.workspace_id = d.workspace_id AND wm.user_id = ?
      WHERE d.id = ? LIMIT 1
    `).get(user.id, designId);
    return Boolean(shared);
  };
  const invalidateRoomCore = (designId: string) => {
    for (const [key, room] of presenceRooms) {
      if (key.endsWith(`:${designId}`)) room.core = undefined; // REST snapshot writes supersede in-memory realtime state
    }
  };
  const designWritable = (designId: string, workspaceId: string | null, user: CloudUser): boolean => {
    if (workspaceId) {
      const role = workspaceRoleFor(user.id, workspaceId);
      return Boolean(database.prepare('SELECT 1 as ok FROM designs WHERE id = ? AND workspace_id = ? LIMIT 1').get(designId, workspaceId)) && Boolean(role && canWriteWorkspaceDesign(role));
    }
    if (database.prepare('SELECT 1 as ok FROM designs WHERE id = ? AND user_id = ? AND workspace_id IS NULL LIMIT 1').get(designId, user.id)) return true;
    const row = database.prepare(`
      SELECT wm.role as role FROM designs d
      JOIN workspace_members wm ON wm.workspace_id = d.workspace_id AND wm.user_id = ?
      WHERE d.id = ? LIMIT 1
    `).get(user.id, designId) as { role: WorkspaceRole } | undefined;
    return Boolean(row && canWriteWorkspaceDesign(row.role));
  };
  const broadcastPresence = (room: Map<string, PresenceClient>, message: Record<string, unknown>, exceptClientId?: string) => {
    const raw = JSON.stringify(message);
    for (const client of room.values()) {
      if (client.clientId === exceptClientId) continue;
      if (client.socket.readyState === 1) client.socket.send(raw);
    }
  };
  server.on('upgrade', (request, socket, head) => {
    const url = new URL(request.url ?? '', 'http://localhost');
    if (url.pathname !== '/ws/presence') {
      socket.destroy();
      return;
    }
    const user = userForRequest(request);
    const designId = url.searchParams.get('designId') ?? '';
    const workspaceId = url.searchParams.get('workspaceId') || null;
    if (!user || !designId || !designAccessible(designId, workspaceId, user)) {
      socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
      socket.destroy();
      return;
    }
    wss.handleUpgrade(request, socket, head, (ws) => {
      const roomKey = `${workspaceId ?? 'personal'}:${designId}`;
      let room = presenceRooms.get(roomKey);
      if (!room) {
        room = new Map();
        presenceRooms.set(roomKey, room);
      }
      const client: PresenceClient = {
        clientId: randomBytes(8).toString('base64url'),
        user,
        socket: ws,
        state: {},
      };
      room.set(client.clientId, client);
      ws.send(JSON.stringify({
        type: 'roster',
        self: client.clientId,
        users: [...room.values()].filter((other) => other.clientId !== client.clientId).map((other) => ({
          clientId: other.clientId,
          userId: other.user.id,
          name: other.user.name,
          color: colorForUser(other.user.id),
          ...other.state,
        })),
      }));
      broadcastPresence(room, { type: 'join', clientId: client.clientId, userId: user.id, name: user.name, color: colorForUser(user.id) }, client.clientId);
      ws.on('message', (data) => {
        let message: Record<string, unknown>;
        try {
          message = JSON.parse(String(data)) as Record<string, unknown>;
        } catch {
          return;
        }
        const ensureRoomCore = (): EditorCore => {
          const currentRoom = presenceRooms.get(roomKey);
          if (!currentRoom) throw new Error('room unavailable');
          if (!currentRoom.core) {
            const row = workspaceId
              ? database.prepare('SELECT document_json as documentJson FROM designs WHERE id = ? AND workspace_id = ? LIMIT 1').get(designId, workspaceId) as { documentJson: string } | undefined
              : database.prepare('SELECT document_json as documentJson FROM designs WHERE id = ? AND user_id = ? AND workspace_id IS NULL LIMIT 1').get(designId, user.id) as { documentJson: string } | undefined
                ?? database.prepare(`SELECT d.document_json as documentJson FROM designs d JOIN workspace_members wm ON wm.workspace_id = d.workspace_id AND wm.user_id = ? WHERE d.id = ? LIMIT 1`).get(user.id, designId) as { documentJson: string } | undefined;
            if (!row) throw new Error('design not found');
            currentRoom.core = new EditorCore(validateDocumentForWrite(JSON.parse(row.documentJson)));
          }
          return currentRoom.core;
        };
        const persistRoomCore = () => {
          const currentRoom = presenceRooms.get(roomKey);
          if (!currentRoom?.core) return;
          const updated = currentRoom.core.getDocument();
          const now = new Date().toISOString();
          if (workspaceId) {
            database.prepare('UPDATE designs SET revision = ?, document_json = ?, updated_at = ? WHERE id = ? AND workspace_id = ?')
              .run(updated.revision, JSON.stringify(updated), now, designId, workspaceId);
          } else {
            database.prepare('UPDATE designs SET revision = ?, document_json = ?, updated_at = ? WHERE id = ? AND user_id = ? AND workspace_id IS NULL')
              .run(updated.revision, JSON.stringify(updated), now, designId, user.id);
          }
        };
        if (message.type === 'sync-request') {
          try {
            const roomCore = ensureRoomCore();
            const document = roomCore.getDocument();
            if (ws.readyState === 1) ws.send(JSON.stringify({ type: 'sync-state', document, revision: document.revision, hash: cloudDocumentFingerprint(document) }));
          } catch (error) {
            if (ws.readyState === 1) ws.send(JSON.stringify({ type: 'op-error', error: error instanceof Error ? error.message : 'Sync failed' }));
          }
          return;
        }
        if (message.type === 'op-transaction') {
          if (!designWritable(designId, workspaceId, user)) {
            if (ws.readyState === 1) ws.send(JSON.stringify({ type: 'op-error', error: 'Write access required for realtime operations' }));
            return;
          }
          const commands = Array.isArray(message.commands) ? message.commands as EditorCommand[] : [];
          if (!commands.length || commands.some((cmd) => !cmd || typeof cmd.type !== 'string')) return;
          if (commands.some((cmd) => cmd.type === 'history.undo' || cmd.type === 'history.redo')) return;
          const txnName = typeof message.name === 'string' ? message.name : 'transaction';
          const currentRoom = presenceRooms.get(roomKey);
          if (!currentRoom) return;
          try {
            const roomCore = ensureRoomCore();
            const result = roomCore.transaction(txnName, commands);
            if (!result.ok) {
              if (ws.readyState === 1) ws.send(JSON.stringify({ type: 'op-error', error: result.error ?? 'Transaction rejected by server' }));
              return;
            }
            persistRoomCore();
            logDesignOperation({
              designId,
              revision: roomCore.revision,
              commandType: `transaction:${txnName}`,
              isTransaction: true,
              commandCount: commands.length,
              actorUserId: user.id,
              actorEmail: user.email,
              clientId: client.clientId,
            });
            const txnHash = cloudDocumentFingerprint(roomCore.getDocument());
            broadcastPresence(currentRoom, { type: 'op-transaction', name: txnName, commands, revision: roomCore.revision, hash: txnHash, clientId: client.clientId, userId: user.id }, client.clientId);
            if (ws.readyState === 1) ws.send(JSON.stringify({ type: 'op-ack', revision: roomCore.revision, hash: txnHash }));
          } catch (error) {
            if (ws.readyState === 1) ws.send(JSON.stringify({ type: 'op-error', error: error instanceof Error ? error.message : 'Transaction failed' }));
          }
          return;
        }
        if (message.type === 'op') {
          if (!designWritable(designId, workspaceId, user)) {
            if (ws.readyState === 1) ws.send(JSON.stringify({ type: 'op-error', error: 'Write access required for realtime operations' }));
            return;
          }
          const command = message.command as EditorCommand | undefined;
          if (!command || typeof command.type !== 'string') return;
          const currentRoom = presenceRooms.get(roomKey);
          if (!currentRoom) return;
          try {
            const roomCore = ensureRoomCore();
            const result = roomCore.execute(command);
            if (!result.ok) {
              if (ws.readyState === 1) ws.send(JSON.stringify({ type: 'op-error', error: result.error ?? 'Command rejected by server' }));
              return;
            }
            persistRoomCore();
            logDesignOperation({
              designId,
              revision: roomCore.revision,
              commandType: command.type,
              isTransaction: false,
              commandCount: 1,
              actorUserId: user.id,
              actorEmail: user.email,
              clientId: client.clientId,
            });
            const opHash = cloudDocumentFingerprint(roomCore.getDocument());
            broadcastPresence(currentRoom, { type: 'op', command, revision: roomCore.revision, hash: opHash, clientId: client.clientId, userId: user.id }, client.clientId);
            if (ws.readyState === 1) ws.send(JSON.stringify({ type: 'op-ack', revision: roomCore.revision, hash: opHash }));
          } catch (error) {
            if (ws.readyState === 1) ws.send(JSON.stringify({ type: 'op-error', error: error instanceof Error ? error.message : 'Operation failed' }));
          }
          return;
        }
        if (message.type !== 'presence') return;
        const next: PresenceState = {};
        if (typeof message.x === 'number' && Number.isFinite(message.x)) next.x = message.x;
        if (typeof message.y === 'number' && Number.isFinite(message.y)) next.y = message.y;
        if (typeof message.pageId === 'string') next.pageId = message.pageId;
        if (Array.isArray(message.selectionIds)) next.selectionIds = message.selectionIds.filter((id): id is string => typeof id === 'string').slice(0, 50);
        if (!Object.keys(next).length) return;
        client.state = { ...client.state, ...next };
        broadcastPresence(room!, {
          type: 'presence',
          clientId: client.clientId,
          userId: user.id,
          name: user.name,
          color: colorForUser(user.id),
          ...next,
        }, client.clientId);
      });
      ws.on('close', () => {
        const current = presenceRooms.get(roomKey);
        if (!current) return;
        current.delete(client.clientId);
        broadcastPresence(current, { type: 'leave', clientId: client.clientId });
        if (!current.size) presenceRooms.delete(roomKey);
      });
    });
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
      wss.close();
      server.close((error) => error ? rejectClose(error) : resolveClose());
    }),
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const port = Number(process.env.PORT ?? 4179);
  const staticDir = process.env.WRIVEN_STATIC_DIR ?? resolve('dist');
  if (!existsSync(staticDir)) console.warn(`Static directory does not exist yet: ${staticDir}`);
  const handle = await startCloudServer({
    port,
    staticDir,
    dataDir: process.env.WRIVEN_DATA_DIR,
    trustedProxies: String(process.env.WRIVEN_TRUSTED_PROXIES ?? '').split(',').map((value) => value.trim()).filter(Boolean),
  });
  console.log(`Wriven cloud server listening on http://localhost:${handle.port}`);
}
