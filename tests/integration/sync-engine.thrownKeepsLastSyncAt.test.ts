/**
 * 2026-12-05, R5: the pill says Synced only after a round answered. A thrown round
 * answered nothing, so it keeps the last answered round's time (it used to
 * reset it to null, and a world that had synced read as one that never had).
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { MockFolderStore } from '../fixtures/mock-folder-store';
import { FakeOwApiClient } from '../fixtures/fake-ow-client';
import { MonotonicClock } from '../fixtures/monotonic-clock';
import { SyncEngine } from '../../src/sync/sync-engine';
import type { SyncEngineState } from '../../src/core/types';

let folder: MockFolderStore;
let client: FakeOwApiClient;

afterEach(() => { vi.useRealTimers(); });

beforeEach(async () => {
  vi.useFakeTimers();
  const clock = new MonotonicClock('2026-01-01T00:00:00.000Z');
  folder = new MockFolderStore();
  folder.setClock(clock.next);
  await folder.open(null);
  client = new FakeOwApiClient();
  client.setClock(clock.next);
});

describe('a thrown round keeps the last answered time', () => {
  it('a new engine starts with none; a pull that throws after a push keeps the push\'s', async () => {
    const states: SyncEngineState[] = [];
    const engine = new SyncEngine({ folder, client, onStateChange: (s) => states.push({ ...s }) });
    engine.setDebounceMs(100);
    expect(engine.getState()).toEqual({ kind: 'idle', last_sync_at: null });
    await folder.createElement('character', { name: 'Alice' });
    await engine.pushOnce();
    const answered = engine.getState();
    expect(answered.kind).toBe('idle');
    const at = answered.kind === 'idle' ? answered.last_sync_at : null;
    expect(at).not.toBeNull();
    // The round's first disk touch now throws: the round settles as thrown.
    let threw = false;
    folder.hasRekeyJournal = async () => { threw = true; throw new TypeError('the disk broke'); };
    await engine.pullNow().catch(() => undefined);
    expect(threw).toBe(true);
    const after = engine.getState();
    expect(after).toEqual({ kind: 'idle', last_sync_at: at });
  });
});
