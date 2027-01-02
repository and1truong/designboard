import { validateDocument, type DesignDocument } from '../models/document';

export interface CloudUser {
  id: string;
  email: string;
  name: string;
}

export interface CloudDesignSummary {
  id: string;
  name: string;
  width: number;
  height: number;
  revision: number;
  createdAt?: string;
  updatedAt: string;
  ownerId?: string;
  workspaceId?: string | null;
  workspaceName?: string | null;
  workspaceRole?: 'owner' | 'editor' | 'viewer';
}

export type WorkspaceRole = 'owner' | 'editor' | 'viewer';

export interface WorkspaceUsage {
  seats: number;
  limits: {
    ownedWorkspaces: number;
    seatsPerWorkspace: number;
  };
}

export interface CloudWorkspace {
  id: string;
  name: string;
  ownerId: string;
  createdAt: string;
  role: WorkspaceRole;
  memberCount?: number;
  usage?: WorkspaceUsage;
}

export interface CloudWorkspaceMember {
  id: string;
  email: string;
  name: string;
  role: WorkspaceRole;
  createdAt: string;
}

export interface CloudWorkspaceInvite {
  token: string;
  email: string;
  role: 'editor' | 'viewer';
  createdAt: string;
  expiresAt: number;
  acceptedAt?: string | null;
}

export interface CloudWorkspaceAuditLog {
  id: string;
  actorUserId?: string | null;
  actorEmail?: string | null;
  action: string;
  targetType?: string | null;
  targetId?: string | null;
  metadataJson?: string;
  createdAt: string;
}

export interface CloudWorkspaceDetails {
  workspace: CloudWorkspace;
  members: CloudWorkspaceMember[];
  invites: CloudWorkspaceInvite[];
  usage?: WorkspaceUsage;
  auditLogs: CloudWorkspaceAuditLog[];
}

export interface CloudWorkspaceImportResult {
  workspace: CloudWorkspace;
  restored: { designs: number; comments: number };
  idMap: Record<string, string>;
}

export type CloudShareRole = 'viewer' | 'editor';

export interface CloudShare {
  token: string;
  role: CloudShareRole;
  createdAt: string;
}

export interface CloudComment {
  id: string;
  pageId?: string | null;
  elementId?: string | null;
  body: string;
  authorName: string;
  authorUserId?: string | null;
  clientId?: string | null;
  createdAt: string;
  resolvedAt?: string | null;
}

export interface CloudPresence {
  clientId: string;
  name: string;
  pageId?: string | null;
  updatedAt: number;
}

export interface CloudBillingStatus {
  plan: 'free' | 'pro';
  subscriptionStatus: 'none' | 'active' | 'trialing' | 'past_due' | 'canceled' | 'incomplete';
  currentPeriodEnd?: string | null;
  cancelAtPeriodEnd: boolean;
  hasStripeCustomer: boolean;
  usage: { cloudDesigns: number };
  limits: { cloudDesigns: number };
  stripe: {
    checkoutConfigured: boolean;
    portalConfigured: boolean;
    webhookConfigured: boolean;
  };
}

export interface SharedDesignPayload {
  access: {
    token: string;
    designId: string;
    ownerId: string;
    role: CloudShareRole;
  };
  design: {
    id: string;
    name: string;
    serverRevision: number;
    updatedAt: string;
  };
  document: DesignDocument;
  comments: CloudComment[];
  presence: CloudPresence[];
}


function stableSerialize(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map((item) => item === undefined ? 'null' : stableSerialize(item)).join(',')}]`;
  }
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, item]) => item !== undefined)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, item]) => `${JSON.stringify(key)}:${stableSerialize(item)}`);
    return `{${entries.join(',')}}`;
  }
  return JSON.stringify(value);
}

export function cloudDocumentFingerprint(document: DesignDocument): string {
  // updatedAt is wall-clock per replica (EditorCore.bumpRevision stamps it locally),
  // so including it would make semantically identical replicas hash differently —
  // the realtime reconciliation protocol depends on content-only equality.
  const validated = validateDocument(document);
  const content = { ...validated, updatedAt: undefined };
  const text = stableSerialize(content);
  let hash = 2166136261;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return `${text.length}:${(hash >>> 0).toString(36)}`;
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(path, {
    credentials: 'same-origin',
    headers: init.body ? { 'content-type': 'application/json', ...init.headers } : init.headers,
    ...init,
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || payload.ok === false) {
    const error = new Error(String(payload.error ?? `Cloud request failed (${response.status})`)) as Error & { status?: number; payload?: unknown };
    error.status = response.status;
    error.payload = payload;
    throw error;
  }
  return payload as T;
}

export const cloudService = {
  async signup(email: string, password: string, name: string): Promise<CloudUser> {
    const result = await request<{ user: CloudUser }>('/api/auth/signup', { method: 'POST', body: JSON.stringify({ email, password, name }) });
    return result.user;
  },
  async login(email: string, password: string): Promise<CloudUser> {
    const result = await request<{ user: CloudUser }>('/api/auth/login', { method: 'POST', body: JSON.stringify({ email, password }) });
    return result.user;
  },
  async logout(): Promise<void> {
    await request('/api/auth/logout', { method: 'POST' });
  },
  async me(): Promise<CloudUser | undefined> {
    const result = await request<{ user: CloudUser | null }>('/api/auth/me');
    return result.user ?? undefined;
  },
  async listDesigns(): Promise<CloudDesignSummary[]> {
    const result = await request<{ designs: CloudDesignSummary[] }>('/api/designs');
    return result.designs;
  },
  async saveDesign(document: DesignDocument, baseRevision?: number, workspaceId?: string | null): Promise<CloudDesignSummary> {
    const result = await request<{ design: CloudDesignSummary }>('/api/designs', { method: 'POST', body: JSON.stringify({ document, baseRevision, workspaceId }) });
    return result.design;
  },
  async loadDesign(id: string): Promise<DesignDocument> {
    const result = await request<{ document: DesignDocument }>(`/api/designs/${encodeURIComponent(id)}`);
    return result.document;
  },
  async deleteDesign(id: string): Promise<void> {
    await request(`/api/designs/${encodeURIComponent(id)}`, { method: 'DELETE' });
  },
  async listWorkspaces(): Promise<CloudWorkspace[]> {
    const result = await request<{ workspaces: CloudWorkspace[] }>('/api/workspaces');
    return result.workspaces;
  },
  async createWorkspace(name: string): Promise<CloudWorkspace> {
    const result = await request<{ workspace: CloudWorkspace }>('/api/workspaces', { method: 'POST', body: JSON.stringify({ name }) });
    return result.workspace;
  },
  async importWorkspaceBackup(backup: unknown, name?: string): Promise<CloudWorkspaceImportResult> {
    return request<CloudWorkspaceImportResult>('/api/workspaces/import', { method: 'POST', body: JSON.stringify({ backup, name }) });
  },
  async workspaceDetails(id: string): Promise<CloudWorkspaceDetails> {
    return request<CloudWorkspaceDetails>(`/api/workspaces/${encodeURIComponent(id)}`);
  },
  async renameWorkspace(workspaceId: string, name: string): Promise<void> {
    await request(`/api/workspaces/${encodeURIComponent(workspaceId)}/rename`, { method: 'POST', body: JSON.stringify({ name }) });
  },
  async transferWorkspaceOwnership(workspaceId: string, userId: string): Promise<void> {
    await request(`/api/workspaces/${encodeURIComponent(workspaceId)}/transfer`, { method: 'POST', body: JSON.stringify({ userId }) });
  },
  async updateWorkspaceMemberRole(workspaceId: string, userId: string, role: 'editor' | 'viewer'): Promise<CloudWorkspaceMember[]> {
    const result = await request<{ members: CloudWorkspaceMember[] }>(`/api/workspaces/${encodeURIComponent(workspaceId)}/members/${encodeURIComponent(userId)}/role`, {
      method: 'POST',
      body: JSON.stringify({ role }),
    });
    return result.members;
  },
  async exportWorkspaceBackup(workspaceId: string): Promise<Record<string, unknown>> {
    const result = await request<{ backup: Record<string, unknown> }>(`/api/workspaces/${encodeURIComponent(workspaceId)}/export`, { method: 'POST', body: JSON.stringify({}) });
    return result.backup;
  },
  async deleteWorkspace(workspaceId: string, confirmation: string): Promise<void> {
    await request(`/api/workspaces/${encodeURIComponent(workspaceId)}/delete`, { method: 'POST', body: JSON.stringify({ confirmation }) });
  },
  async createWorkspaceInvite(workspaceId: string, email: string, role: 'editor' | 'viewer'): Promise<CloudWorkspaceInvite> {
    const result = await request<{ invite: CloudWorkspaceInvite }>(`/api/workspaces/${encodeURIComponent(workspaceId)}/invites`, {
      method: 'POST',
      body: JSON.stringify({ email, role }),
    });
    return result.invite;
  },
  async acceptWorkspaceInvite(token: string): Promise<CloudWorkspace | undefined> {
    const result = await request<{ workspace?: CloudWorkspace }>('/api/workspaces/accept-invite', { method: 'POST', body: JSON.stringify({ token }) });
    return result.workspace;
  },
  async removeWorkspaceMember(workspaceId: string, userId: string): Promise<void> {
    await request(`/api/workspaces/${encodeURIComponent(workspaceId)}/members/${encodeURIComponent(userId)}`, { method: 'DELETE' });
  },
  async billingStatus(): Promise<CloudBillingStatus> {
    const result = await request<{ billing: CloudBillingStatus }>('/api/billing/status');
    return result.billing;
  },
  async createBillingCheckout(): Promise<string> {
    const result = await request<{ url: string }>('/api/billing/checkout', { method: 'POST', body: JSON.stringify({ plan: 'pro' }) });
    return result.url;
  },
  async createBillingPortal(): Promise<string> {
    const result = await request<{ url: string }>('/api/billing/portal', { method: 'POST', body: JSON.stringify({}) });
    return result.url;
  },
  async listShares(id: string): Promise<CloudShare[]> {
    const result = await request<{ shares: CloudShare[] }>(`/api/designs/${encodeURIComponent(id)}/shares`);
    return result.shares;
  },
  async createShare(id: string, role: CloudShareRole): Promise<CloudShare> {
    const result = await request<{ share: CloudShare }>(`/api/designs/${encodeURIComponent(id)}/shares`, { method: 'POST', body: JSON.stringify({ role }) });
    return result.share;
  },
  async revokeShare(id: string, token: string): Promise<void> {
    await request(`/api/designs/${encodeURIComponent(id)}/shares/${encodeURIComponent(token)}`, { method: 'DELETE' });
  },
  async loadShared(token: string): Promise<SharedDesignPayload> {
    return request<SharedDesignPayload>(`/api/shared/${encodeURIComponent(token)}`);
  },
  async saveSharedDocument(token: string, document: DesignDocument, baseRevision: number): Promise<{ serverRevision: number; updatedAt: string }> {
    return request<{ serverRevision: number; updatedAt: string }>(`/api/shared/${encodeURIComponent(token)}/document`, {
      method: 'POST',
      body: JSON.stringify({ document, baseRevision }),
    });
  },
  async addSharedComment(token: string, input: { body: string; pageId?: string; elementId?: string; authorName?: string; clientId?: string }): Promise<CloudComment> {
    const result = await request<{ comment: CloudComment }>(`/api/shared/${encodeURIComponent(token)}/comments`, {
      method: 'POST',
      body: JSON.stringify(input),
    });
    return result.comment;
  },
  async resolveSharedComment(token: string, commentId: string, resolved: boolean): Promise<void> {
    await request(`/api/shared/${encodeURIComponent(token)}/comments/${encodeURIComponent(commentId)}/resolve`, {
      method: 'POST',
      body: JSON.stringify({ resolved }),
    });
  },
  async heartbeatSharedPresence(token: string, input: { clientId: string; name?: string; pageId?: string }): Promise<CloudPresence[]> {
    const result = await request<{ presence: CloudPresence[] }>(`/api/shared/${encodeURIComponent(token)}/presence`, {
      method: 'POST',
      body: JSON.stringify(input),
    });
    return result.presence;
  },
};
