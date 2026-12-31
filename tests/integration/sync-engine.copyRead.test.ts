/**
 * Every update says which copy it read: `If-Match` with the counter of the element as the push read it, so
 * a change somebody else makes between that read and the PATCH is never written over unseen. A 412 is
 * "both changed", and the conflict policy decides as if the read had found it.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { MockFolderStore } from '../fixtures/mock-folder-store';
import { FakeOwApiClient } from '../fixtures/fake-ow-client';
import { MonotonicClock } from '../fixtures/monotonic-clock';
import { CHANGED_MEANWHILE, SyncEngine } from '../../src/sync/sync-engine';
import type { Conflict } from '../../src/core/types';
import { mergeLocalIntoApi } from '../../src/sync/make-online';
import { freshServer, open, pathOf, putEl, srv, world } from './route2-gate/harness';

const ID = '00000000-0000-4000-8000-0000000000e1';
type Policy = 'local-wins' | 'pause-and-review';

let folder: MockFolderStore;
let client: FakeOwApiClient;
let engine: SyncEngine;
let told: Conflict[];

const start = (policy: Policy): SyncEngine => (engine = new SyncEngine({ folder, client, policy, onConflict: c => told.push(c) }));
const online = () => client.__server_get('character', ID) as Record<string, unknown>;
const here = async () => (await folder.getElement(ID)) as unknown as Record<string, unknown>;
const dirty = async () => (await folder.listLocallyChangedSince(null)).map(e => e.id);
const did = () => client.calls.filter(c => c.method !== 'list').map(c => c.method);

/** Somebody else saves the element right before each of the next `times` updates reaches OnlyWorlds. */
function savedBetween(times: number, act: (n: number) => void = n => client.__server_mutate('character', ID, { description: `theirs ${n}` })): void {
  const real = client.updateElement.bind(client);
  let n = 0;
  client.updateElement = async (...args) => { if (n < times) act(++n); return real(...args); };
}

/** The element on both sides, then an edit here. */
async function editedHere(policy: Policy): Promise<SyncEngine> {
  await client.createElement('character', { id: ID, name: 'Wren', description: 'a sailor' });
  start(policy);
  await engine.syncNow();
  await folder.updateElement(ID, { description: 'mine' });
  client.calls.length = 0;
  client.ifMatchSent = [];
  return engine;
}

beforeEach(async () => {
  const clock = new MonotonicClock('2026-01-01T00:00:00.000Z');
  folder = new MockFolderStore();
  folder.setClock(clock.next);
  await folder.open(null);
  client = new FakeOwApiClient();
  client.setClock(clock.next);
  client.__enable_changes();
  told = [];
});
afterEach(() => { engine?.stop(); vi.useRealTimers(); });

describe('a push that meets nothing', () => {
  it('names the copy it read, and asks no more than before', async () => {
    await editedHere('local-wins');
    const r = await engine.pushOnce();
    expect(r).toMatchObject({ pushed: { updates: 1 }, conflicts: [], failures: [] });
    expect(did()).toEqual(['get', 'update']);
    expect(client.ifMatchSent).toHaveLength(1);
  });

  it('a copy served without a counter goes without one, as before', async () => {
    await editedHere('local-wins');
    const read = client.getElement.bind(client);
    client.getElement = async (type, id) => { const r = await read(type, id); return r && { ...r }; };
    expect((await engine.pushOnce()).pushed.updates).toBe(1);
    expect(client.ifMatchSent).toEqual([]);
    expect(online().description).toBe('mine');
  });
});

describe('somebody else saves it between the read and the send', () => {
  it('under review nothing is written over: both stay, and one row asks', async () => {
    await editedHere('pause-and-review');
    savedBetween(1);
    const r = await engine.pushOnce();
    expect(online().description).toBe('theirs 1');
    expect((await here()).description).toBe('mine');
    expect(r).toMatchObject({ pushed: { updates: 0 }, failures: [] });
    expect(r.conflicts).toHaveLength(1);
    expect(r.conflicts[0]).toMatchObject({ element_id: ID, fields: ['description'], server_updated_at: online().updated_at });
    expect((await folder.readSyncState()).conflicts.map(c => c.element_id)).toEqual([ID]);
    expect(await dirty()).toEqual([ID]);
    // The refusal brought their copy: nothing was read again.
    expect(did()).toEqual(['get', 'update']);
  });

  it('under local wins it goes again over the copy the refusal brought, told once as a conflict', async () => {
    await editedHere('local-wins');
    savedBetween(1);
    const r = await engine.pushOnce();
    expect(online().description).toBe('mine');
    expect(r).toMatchObject({ pushed: { updates: 1 }, failures: [] });
    expect(r.conflicts).toHaveLength(1);
    expect(told).toHaveLength(1);
    expect(did()).toEqual(['get', 'update', 'update']);
    const [first, second] = client.ifMatchSent.map(m => m.ifMatch);
    expect(second).toBeGreaterThan(first);
    expect(await dirty()).toEqual([]);
    expect((await folder.readSyncState()).conflicts).toEqual([]);
  });

  it('a conflict the read had found already stays one, with the copy as it is now', async () => {
    await editedHere('local-wins');
    client.__server_mutate('character', ID, { name: 'Wren the elder' });
    savedBetween(1);
    const r = await engine.pushOnce();
    expect(r.conflicts).toHaveLength(1);
    expect(told).toHaveLength(1);
    expect(r.pushed.updates).toBe(1);
  });

  it('a refusal that brings no copy is read again', async () => {
    await editedHere('pause-and-review');
    savedBetween(1);
    const send = client.updateElement.bind(client);
    client.updateElement = async (...args) => send(...args).catch(err => { delete (err as { current?: unknown }).current; throw err; });
    const r = await engine.pushOnce();
    expect(r.conflicts).toHaveLength(1);
    expect(r.failures).toEqual([]);
    expect(did()).toEqual(['get', 'update', 'get']);
  });

  it('an edit typed here meanwhile stays unsent and goes next', async () => {
    await editedHere('local-wins');
    const real = client.updateElement.bind(client);
    let n = 0;
    client.updateElement = async (...args) => {
      if (n++ === 0) { client.__server_mutate('character', ID, { description: 'theirs' }); await folder.updateElement(ID, { description: 'mine, longer' }); }
      return real(...args);
    };
    await engine.pushOnce();
    expect((await here()).description).toBe('mine, longer');
    expect(await dirty()).toEqual([ID]);
    await engine.pushOnce();
    expect(online().description).toBe('mine, longer');
  });
});

describe('it changes before every send', () => {
  for (const full of [false, true]) {
    it(`three sends in ${full ? 'a full round' : 'a push'}, then it waits: no failure, no conflict said, and a round of its own sends it`, async () => {
      await editedHere('local-wins');
      vi.useFakeTimers();
      savedBetween(3);
      const r = await (full ? engine.syncNow() : engine.pushOnce());
      expect(client.ifMatchSent).toHaveLength(3);
      expect(online().description).toBe('theirs 3');
      expect((await here()).description).toBe('mine');
      expect(r).toMatchObject({ pushed: { updates: 0 }, conflicts: [], failures: [] });
      expect(await dirty()).toEqual([ID]);
      await vi.advanceTimersByTimeAsync(31_000);
      expect(online().description).toBe('mine');
      expect(await dirty()).toEqual([]);
    });
  }
});

describe('the other answers go their own way', () => {
  it('a proposal is kept as one', async () => {
    await editedHere('pause-and-review');
    client.__propose_writes(true);
    const r = await engine.pushOnce();
    expect(client.ifMatchSent).toHaveLength(1);
    expect(client.__proposals()).toHaveLength(1);
    expect((await folder.readSyncState()).proposed?.map(p => p.element_id)).toEqual([ID]);
    expect(r).toMatchObject({ conflicts: [], failures: [] });
  });

  it('a change made before the proposal is asked about, and nothing is proposed over it', async () => {
    await editedHere('pause-and-review');
    client.__propose_writes(true);
    savedBetween(1);
    const r = await engine.pushOnce();
    expect(client.__proposals()).toEqual([]);
    expect(r.conflicts).toHaveLength(1);
    expect(r.failures).toEqual([]);
  });

  it('an element deleted there before the send goes to the delete review', async () => {
    await editedHere('local-wins');
    savedBetween(1, () => client.__server_evict('character', ID));
    const r = await engine.pushOnce();
    expect(r.failures).toEqual([]);
    expect((await folder.readSyncState()).server_deletes?.map(d => d.id)).toEqual([ID]);
  });

  it('a hide sent before the edit moves no counter: one send', async () => {
    await editedHere('local-wins');
    await folder.updateElement(ID, { hidden: true } as never);
    const r = await engine.pushOnce();
    expect(did()).toEqual(['get', 'hide', 'update']);
    expect(client.ifMatchSent).toHaveLength(1);
    expect(r).toMatchObject({ pushed: { updates: 1 }, conflicts: [], failures: [] });
  });
});

describe('Keep this copy on an ordinary row', () => {
  it('names the copy it read; one that moved as it was sent is asked again, with nothing written over', async () => {
    await editedHere('pause-and-review');
    client.__server_mutate('character', ID, { description: 'theirs' });
    await engine.pushOnce();
    savedBetween(1, () => client.__server_mutate('character', ID, { name: 'Wren the elder' }));
    await expect(engine.resolveConflict(ID, 'overwrite-mine')).rejects.toThrow(CHANGED_MEANWHILE);
    expect(online()).toMatchObject({ name: 'Wren the elder', description: 'theirs' });
    const rows = await engine.listConflicts();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ server_updated_at: online().updated_at });
    expect([...rows[0].fields].sort()).toEqual(['description', 'name']);
    await engine.resolveConflict(ID, 'overwrite-mine');
    expect(online()).toMatchObject({ name: 'Wren', description: 'mine' });
    expect(await engine.listConflicts()).toEqual([]);
  });
});

describe('Make online, this copy going up over a matching element', () => {
  async function run(times: number) {
    const { server, adapter } = freshServer();
    await adapter.createElement('character', { id: ID, name: 'Wren', description: 'server' });
    const root = world();
    putEl(root, { id: ID, type: 'character', name: 'Wren', description: 'mine' });
    const store = await open(root);
    const sent: unknown[] = [];
    const real = adapter.updateElement.bind(adapter);
    (adapter as { updateElement: typeof adapter.updateElement }).updateElement = async (type, id, body, opts) => {
      if (sent.length < times) await real(type, id, { description: `theirs ${sent.length + 1}` });
      sent.push(opts?.ifMatch);
      return real(type, id, body, opts);
    };
    const m = await mergeLocalIntoApi(store, adapter, 'b', { worldId: 'w1' });
    return { m, sent, online: srv(server, 'character').get(ID), disk: JSON.parse(root.get(pathOf(root, ID)!)!) };
  }

  it('goes again over the copy a refusal brings', async () => {
    const { m, sent, online: there } = await run(1);
    expect(m.failures).toEqual([]);
    expect(sent).toHaveLength(2);
    expect(sent.every(s => typeof s === 'number')).toBe(true);
    expect(there?.description).toBe('mine');
  });

  it('changed before every send, it stays here unsent, for the first round to find', async () => {
    const { m, sent, online: there, disk } = await run(3);
    expect(m.failures).toEqual([]);
    expect(sent).toHaveLength(3);
    expect(there?.description).toBe('theirs 3');
    expect(disk.description).toBe('mine');
    expect(disk.server_updated_at < there!.updated_at!).toBe(true);
    expect(disk.local_updated_at > disk.server_updated_at).toBe(true);
  });
});
