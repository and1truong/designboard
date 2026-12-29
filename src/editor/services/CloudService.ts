import type { DesignDocument } from '../models/document';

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
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(path, {
    credentials: 'same-origin',
    headers: init.body ? { 'content-type': 'application/json', ...init.headers } : init.headers,
    ...init,
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || payload.ok === false) {
    throw new Error(String(payload.error ?? `Cloud request failed (${response.status})`));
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
  async me(): Promise<CloudUser> {
    const result = await request<{ user: CloudUser }>('/api/auth/me');
    return result.user;
  },
  async listDesigns(): Promise<CloudDesignSummary[]> {
    const result = await request<{ designs: CloudDesignSummary[] }>('/api/designs');
    return result.designs;
  },
  async saveDesign(document: DesignDocument): Promise<CloudDesignSummary> {
    const result = await request<{ design: CloudDesignSummary }>('/api/designs', { method: 'POST', body: JSON.stringify({ document }) });
    return result.design;
  },
  async loadDesign(id: string): Promise<DesignDocument> {
    const result = await request<{ document: DesignDocument }>(`/api/designs/${encodeURIComponent(id)}`);
    return result.document;
  },
  async deleteDesign(id: string): Promise<void> {
    await request(`/api/designs/${encodeURIComponent(id)}`, { method: 'DELETE' });
  },
};
