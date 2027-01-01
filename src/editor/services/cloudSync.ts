import type { CloudDesignSummary } from './CloudService';


export class CloudAutosaveQueue {
  private readonly chains = new Map<string, Promise<void>>();

  enqueue(key: string, task: () => Promise<void>, onError: (error: unknown) => void): Promise<void> {
    const previous = this.chains.get(key) ?? Promise.resolve();
    const next = previous.then(async () => {
      try {
        await task();
      } catch (error) {
        onError(error);
      }
    });
    this.chains.set(key, next);
    void next.finally(() => {
      if (this.chains.get(key) === next) this.chains.delete(key);
    });
    return next;
  }
}

export interface CloudSaveMergeResult {
  designs: CloudDesignSummary[];
  accepted: boolean;
}

export function mergeCloudDesignSummary(designs: CloudDesignSummary[], summary: CloudDesignSummary): CloudSaveMergeResult {
  const index = designs.findIndex((design) => design.id === summary.id);
  const existing = index >= 0 ? designs[index] : undefined;
  if (existing && summary.revision < existing.revision) return { designs, accepted: false };
  const merged = existing ? { ...existing, ...summary } : summary;
  if (!existing) return { designs: [merged, ...designs], accepted: true };
  const next = [...designs];
  next[index] = merged;
  return { designs: next, accepted: true };
}

export function formatCloudSyncError(error: unknown, operation = 'Cloud sync'): string {
  const status = typeof error === 'object' && error && 'status' in error ? Number((error as { status?: unknown }).status) : undefined;
  const message = error instanceof Error ? error.message : String(error);
  if (status === 409) return `${operation} conflict: ${message}`;
  return `${operation} failed: ${message}`;
}
