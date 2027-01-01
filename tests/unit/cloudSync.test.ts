import { describe, expect, it } from 'vitest';
import { CloudAutosaveQueue, formatCloudSyncError, mergeCloudDesignSummary } from '../../src/editor/services/cloudSync';
import type { CloudDesignSummary } from '../../src/editor/services/CloudService';

function summary(revision: number, updatedAt = `2027-01-01T00:00:0${revision}.000Z`): CloudDesignSummary {
  return {
    id: 'design_1',
    name: 'Design',
    width: 1080,
    height: 1080,
    revision,
    updatedAt,
  };
}

describe('cloud sync summary merging', () => {
  it('stores every successful manual/autosave server revision so the next save uses the latest base', () => {
    const first = mergeCloudDesignSummary([], summary(7));
    expect(first.accepted).toBe(true);
    expect(first.designs[0].revision).toBe(7);

    const second = mergeCloudDesignSummary(first.designs, summary(8));
    const third = mergeCloudDesignSummary(second.designs, summary(9));
    expect(third.designs[0].revision).toBe(9);
  });

  it('does not let an older in-flight response overwrite a newer known revision', () => {
    const newerFirst = mergeCloudDesignSummary([summary(4)], summary(6));
    const olderSecond = mergeCloudDesignSummary(newerFirst.designs, summary(5));
    expect(olderSecond.accepted).toBe(false);
    expect(olderSecond.designs[0].revision).toBe(6);

    const olderFirst = mergeCloudDesignSummary([summary(4)], summary(5));
    const newerSecond = mergeCloudDesignSummary(olderFirst.designs, summary(6));
    expect(newerSecond.accepted).toBe(true);
    expect(newerSecond.designs[0].revision).toBe(6);
  });

  it('preserves workspace/list metadata when merging a save response', () => {
    const existing = { ...summary(3), workspaceId: 'workspace_1', workspaceName: 'Team', workspaceRole: 'editor' as const, ownerId: 'user_1' };
    const merged = mergeCloudDesignSummary([existing], { ...summary(4), workspaceId: 'workspace_1' });
    expect(merged.designs[0]).toMatchObject({ revision: 4, workspaceName: 'Team', workspaceRole: 'editor', ownerId: 'user_1' });
  });
});


describe('cloud autosave queue', () => {
  it('serializes concurrent autosaves and continues after failures', async () => {
    const queue = new CloudAutosaveQueue();
    const events: string[] = [];
    const errors: string[] = [];
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((resolve) => { releaseFirst = resolve; });

    const first = queue.enqueue('design_1', async () => {
      events.push('first:start');
      await firstGate;
      events.push('first:end');
    }, (error) => errors.push(String(error)));
    const second = queue.enqueue('design_1', async () => {
      events.push('second:start');
      throw new Error('offline');
    }, (error) => errors.push(error instanceof Error ? error.message : String(error)));
    const third = queue.enqueue('design_1', async () => {
      events.push('third:start');
    }, (error) => errors.push(String(error)));

    await Promise.resolve();
    expect(events).toEqual(['first:start']);
    releaseFirst();
    await Promise.all([first, second, third]);
    expect(events).toEqual(['first:start', 'first:end', 'second:start', 'third:start']);
    expect(errors).toEqual(['offline']);
  });
});

describe('cloud sync errors', () => {
  it('makes conflicts, server failures, and offline failures visible with operation context', () => {
    const conflict = Object.assign(new Error('Cloud document changed on server'), { status: 409 });
    expect(formatCloudSyncError(conflict, 'Cloud auto-sync')).toBe('Cloud auto-sync conflict: Cloud document changed on server');
    expect(formatCloudSyncError(Object.assign(new Error('Cloud request failed (500)'), { status: 500 }), 'Cloud auto-sync')).toBe('Cloud auto-sync failed: Cloud request failed (500)');
    expect(formatCloudSyncError(new TypeError('fetch failed'), 'Cloud auto-sync')).toBe('Cloud auto-sync failed: fetch failed');
  });
});
