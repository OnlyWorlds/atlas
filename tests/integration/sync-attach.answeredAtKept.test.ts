/**
 * 2026-12-05, R5 (gate finding 3): "OnlyWorlds has not answered yet in this window"
 * must stay true. Every attach builds a new engine (a world switch, the swap
 * after Make a new key, a PIN re-attach), so the last answered round's time
 * for each world in this window is kept beside the engines and seeded into
 * the next one: a round that answered is never forgotten by a re-attach.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { attachSyncEngine, detachSyncEngine, getCurrentSyncEngine, __resetAnsweredAtForTests } from '../../src/sync/sync-attach';
import { getState, patchSlice } from '../../src/core/state';
import { defaultRegistry, type WorldRegistryEntry } from '../../src/core/types';
import { setPin } from '../../src/registry/registry';
import { MockFolderStore } from '../fixtures/mock-folder-store';
import { mapEngineStateToPill } from '../../src/tabs/right/right-pane';

const AT = '2026-12-05T06:00:00.000Z';

function entry(id: string, server: string): WorldRegistryEntry {
  return {
    id, name: id, state: 'api-linked',
    api: { world_id: server, api_key: `key-${id}` },
    folder: { handle_key: `vault-${id}`, folder_name: id },
    created_at: '2026-01-01T00:00:00Z',
  };
}

async function attach(e: WorldRegistryEntry): Promise<void> {
  const folder = new MockFolderStore();
  await folder.open(null);
  attachSyncEngine(e, folder);
}

/** A round answered on the attached engine (its idle with a time, as a push or pull settles). */
function roundAnswered(at: string): void {
  (getCurrentSyncEngine() as unknown as { settleIdle(at: string): void }).settleIdle(at);
}

beforeEach(() => {
  detachSyncEngine();
  __resetAnsweredAtForTests();
  patchSlice('registry', setPin(defaultRegistry(), '1234'));
});
afterEach(() => detachSyncEngine());

describe('the last answered time outlives the engine', () => {
  it('a re-attach of the same world (a PIN saved, a key swapped) keeps it', async () => {
    const w1 = entry('w1', 'srv-1');
    await attach(w1);
    expect(getCurrentSyncEngine()!.getState()).toEqual({ kind: 'idle', last_sync_at: null });
    roundAnswered(AT);
    await attach(w1);
    expect(getCurrentSyncEngine()!.getState()).toEqual({ kind: 'idle', last_sync_at: AT });
    expect(getState().sync.activeSync).toEqual({ kind: 'idle', last_sync_at: AT });
  });

  it('answered, then refused (key_revoked), B and back to A: the pill reads Linked, never Synced over a dead key', async () => {
    const a = entry('wa', 'srv-a');
    const b = entry('wb', 'srv-b');
    await attach(a);
    roundAnswered(AT);
    const refusing = getCurrentSyncEngine() as unknown as { lastAuthReason: string | null; setAuthError(): void };
    refusing.lastAuthReason = 'key_revoked';
    refusing.setAuthError();
    expect(getState().sync.activeSync).toMatchObject({ kind: 'error', auth_reason: 'key_revoked' });
    await attach(b);
    await attach(a);
    const s = getCurrentSyncEngine()!.getState();
    expect(s).toEqual({ kind: 'idle', last_sync_at: null });
    expect(mapEngineStateToPill(s).label).toBe('Linked');
  });

  it('keyed by the online world too: a new key for the same world keeps the time, a relink to another drops it', async () => {
    await attach(entry('wa', 'srv-a'));
    roundAnswered(AT);
    // Make a new key: the same entry, the same online world, another key.
    await attach({ ...entry('wa', 'srv-a'), api: { world_id: 'srv-a', api_key: 'key-new' } });
    expect(getCurrentSyncEngine()!.getState()).toEqual({ kind: 'idle', last_sync_at: AT });
    // The same entry linked to another online world: nothing answered for that one.
    await attach({ ...entry('wa', 'srv-a'), api: { world_id: 'srv-other', api_key: 'key-other' } });
    expect(getCurrentSyncEngine()!.getState()).toEqual({ kind: 'idle', last_sync_at: null });
  });

  it('A to B to A: A keeps its time, B starts with none', async () => {
    const a = entry('wa', 'srv-a');
    const b = entry('wb', 'srv-b');
    await attach(a);
    roundAnswered(AT);
    await attach(b);
    expect(getCurrentSyncEngine()!.getState()).toEqual({ kind: 'idle', last_sync_at: null });
    await attach(a);
    expect(getCurrentSyncEngine()!.getState()).toEqual({ kind: 'idle', last_sync_at: AT });
  });
});
