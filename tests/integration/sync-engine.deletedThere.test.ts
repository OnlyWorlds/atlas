/**
 * Conv. 206: keel's 409 `id_deleted`. A contributor's folder can still hold an element the owner deleted. keel
 * takes a create under that id only from the owner, a co-builder or whoever deleted it, so the element stays here:
 * said as deleted, never with a new id offered, and not sent again until the file changes or a person asks.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { MockFolderStore } from '../fixtures/mock-folder-store';
import { FakeOwApiClient } from '../fixtures/fake-ow-client';
import { MonotonicClock } from '../fixtures/monotonic-clock';
import { SyncEngine } from '../../src/sync/sync-engine';
import { __resetFailureToasts, classifyFailure, describeFailures, failureToastOnce } from '../../src/sync/sync-failure-copy';
import { syncIssueLine } from '../../src/middle/settings-world';

let folder: MockFolderStore;
let client: FakeOwApiClient;
let engine: SyncEngine;

const GONE = '00000000-0000-4000-8000-0000000000d1';
const ADA = '00000000-0000-4000-8000-0000000000d2';
const DOCK = '00000000-0000-4000-8000-0000000000d3';

/** The ids each round put on the wire as creates, singly or in a batch. */
let sent: string[] = [];
const sentIn = async (run: () => Promise<unknown>): Promise<string[]> => { sent = []; await run(); return [...sent].sort(); };
const onServer = async (type: 'character' | 'location', id: string) => (await client.listElements(type)).find(e => e.id === id);

beforeEach(async () => {
  const clock = new MonotonicClock('2026-01-01T00:00:00.000Z');
  folder = new MockFolderStore();
  folder.setClock(clock.next);
  await folder.open(null);
  client = new FakeOwApiClient();
  client.setClock(clock.next);
  client.__enable_changes();
  client.deletedByOthers.add(GONE);
  client.keyRole = 'contributor'; // keel never refuses an owner or a co-builder
  __resetFailureToasts();
  const one = client.createElement.bind(client);
  client.createElement = (async (...a: Parameters<typeof one>) => { sent.push(String((a[1] as { id?: string }).id)); return one(...a); }) as typeof client.createElement;
  engine = new SyncEngine({ folder, client });
});

for (const bulk of [false, true]) {
  describe(bulk ? 'through /bulk' : 'one create at a time', () => {
    beforeEach(() => {
      if (!bulk) return;
      client.__enable_bulk(true);
      const many = client.bulkCreate!.bind(client);
      client.bulkCreate = (async (...a: Parameters<typeof many>) => { sent.push(...a[0].map(i => String(i.element.id))); return many(...a); }) as typeof client.bulkCreate;
    });

    it('is said as deleted, offers no new id, and is not sent again; the rest goes', async () => {
      await folder.createElement('character', { id: GONE, name: 'Wren' } as never);
      await folder.createElement('location', { id: DOCK, name: 'The dock' } as never);
      const r = await engine.syncNow();
      expect(await onServer('location', DOCK)).toBeDefined();
      expect(await onServer('character', GONE)).toBeUndefined();
      expect(r.failures.map(f => [f.element_id, f.code, classifyFailure(f)])).toEqual([[GONE, 'id_deleted', 'deleted_there']]);
      expect((await folder.readSyncState()).foreign?.ids ?? []).toEqual([]);
      expect((await folder.readSyncState()).server_deletes ?? []).toEqual([]);

      // The next rounds say it again and send nothing.
      for (let i = 0; i < 2; i++) {
        let again!: Awaited<ReturnType<SyncEngine['syncNow']>>;
        expect(await sentIn(async () => { again = await engine.syncNow(); })).toEqual([]);
        expect(again.failures.map(classifyFailure)).toEqual(['deleted_there']);
      }
    });

    it('a change to the file, or a person asking, sends it once more; put back, it lands', async () => {
      await folder.createElement('character', { id: GONE, name: 'Wren' } as never);
      await engine.syncNow();
      expect(await sentIn(() => engine.syncNow())).toEqual([]);

      await folder.updateElement(GONE, { description: 'A new line' } as never);
      expect(await sentIn(() => engine.syncNow())).toEqual([GONE]);
      expect(await sentIn(() => engine.syncNow())).toEqual([]);

      engine.askAgain();
      expect(await sentIn(() => engine.syncNow())).toEqual([GONE]);
      expect(await sentIn(() => engine.syncNow())).toEqual([]);

      client.deletedByOthers.delete(GONE); // made a co-builder since: no press needed
      client.keyRole = 'co_builder';
      expect((await engine.syncNow()).failures).toEqual([]);
      expect(await onServer('character', GONE)).toBeDefined();
    });

    it('a new element that links it waits and is not sent; without the link it goes', async () => {
      await folder.createElement('character', { id: GONE, name: 'Wren' } as never);
      await engine.syncNow();
      await folder.createElement('character', { id: ADA, name: 'Ada', friends: [GONE] } as never);
      let r!: Awaited<ReturnType<SyncEngine['syncNow']>>;
      expect(await sentIn(async () => { r = await engine.syncNow(); })).toEqual([]);
      const ada = r.failures.find(f => f.element_id === ADA)!;
      expect(syncIssueLine({ kind: classifyFailure(ada), type: 'character', failure: ada } as never)).toBe('It links to an element that was deleted from this world on OnlyWorlds. Remove that link to let it sync.');

      await folder.updateElement(ADA, { friends: [] } as never);
      expect(await sentIn(() => engine.syncNow())).toEqual([ADA]);
      expect(await onServer('character', ADA)).toBeDefined();
    });
  });
}

describe('around the hold', () => {
  it('a change to a synced element that links it waits with the same words, and goes once the link is out', async () => {
    await folder.createElement('character', { id: ADA, name: 'Ada' } as never);
    await engine.syncNow();
    await folder.createElement('character', { id: GONE, name: 'Wren' } as never);
    await folder.updateElement(ADA, { friends: [GONE], description: 'New' } as never);
    for (let i = 0; i < 2; i++) {
      const r = await engine.syncNow();
      expect(r.failures.find(f => f.element_id === ADA)).toMatchObject({ operation: 'update' });
      expect(r.failures.map(classifyFailure).sort()).toEqual(['deleted_there', 'links_deleted']);
    }
    await folder.updateElement(ADA, { friends: [] } as never);
    expect((await engine.syncNow()).failures.map(f => f.element_id)).toEqual([GONE]);
    expect((await onServer('character', ADA))?.description).toBe('New');
  });

  it('is said in one toast, not again each round, alone or beside what waits on it', async () => {
    await folder.createElement('character', { id: GONE, name: 'Wren' } as never);
    expect(failureToastOnce((await engine.syncNow()).failures)).toContain('was deleted from this world');
    expect(failureToastOnce((await engine.syncNow()).failures)).toBeNull();
    await folder.createElement('character', { id: ADA, name: 'Ada', friends: [GONE] } as never);
    const both = failureToastOnce((await engine.syncNow()).failures)!;
    expect(both).toContain('Remove that link to let it sync.');
    expect(both).not.toContain('with your next save');
    expect(failureToastOnce((await engine.syncNow()).failures)).toBeNull();
  });

  it('the progress of a round with one held still ends at its total', async () => {
    const seen: Array<[number, number]> = [];
    const e = new SyncEngine({ folder, client, onPushProgress: (done: number, total: number) => { seen.push([done, total]); } } as never);
    await folder.createElement('character', { id: GONE, name: 'Wren' } as never);
    await e.syncNow();
    seen.length = 0;
    await folder.createElement('location', { id: DOCK, name: 'The dock' } as never);
    await e.syncNow();
    expect(seen[seen.length - 1]).toEqual([2, 2]);
  });

  it('put back online by someone who may, it arrives by a pull and is held no more', async () => {
    await folder.createElement('character', { id: GONE, name: 'Wren' } as never);
    await folder.createElement('character', { id: ADA, name: 'Ada', friends: [GONE] } as never);
    await engine.syncNow();
    const asked = vi.spyOn(engine, 'requestPush').mockImplementation(() => undefined);
    await engine.pullNow();
    expect(asked).not.toHaveBeenCalled(); // the control: nothing came back
    client.deletedByOthers.delete(GONE);
    await client.createElement('character', { id: GONE, name: 'Wren', type: 'character' } as never);
    await engine.pullNow();
    expect((await folder.getElement(GONE))!.server_updated_at).toBeTruthy();
    expect(asked).toHaveBeenCalledTimes(1);
    expect((await engine.syncNow()).failures).toEqual([]);
    expect((await onServer('character', ADA))?.friends).toEqual([GONE]);
  });

  it('a Retry pressed while a round runs asks once more behind it', async () => {
    await folder.createElement('character', { id: GONE, name: 'Wren' } as never);
    await engine.syncNow();
    const asked = vi.spyOn(engine, 'requestPush').mockImplementation(() => undefined);
    const pull = engine.pullNow();
    engine.askAgain();
    expect(asked).not.toHaveBeenCalled();
    await pull;
    await new Promise(r => setTimeout(r, 0));
    expect(asked).toHaveBeenCalledTimes(1);
  });

  it('Keep in the review of deletes asks again', async () => {
    client.deletedByOthers.delete(GONE);
    await client.createElement('character', { id: GONE, name: 'Wren', type: 'character' } as never);
    await engine.pullNow();
    await client.deleteElement('character', GONE);
    await engine.pullNow();
    client.deletedByOthers.add(GONE);
    expect((await folder.readSyncState()).server_deletes?.map(d => d.id)).toEqual([GONE]);
    await engine.resolveServerDelete(GONE, 'keep');
    expect(await sentIn(() => engine.pushOnce())).toEqual([GONE]);
    expect((await folder.readSyncState()).server_deletes ?? []).toEqual([]);
    expect(await sentIn(() => engine.pushOnce())).toEqual([]);
  });
});

describe('its words', () => {
  const f = { element_id: GONE, type: 'character', operation: 'create', status: 409, code: 'id_deleted', message: 'x' } as never;
  it('name who can put it back, in the toast and the issues list, and never a new id', () => {
    expect(describeFailures([f], 'folder')).toBe("1 element could not go up because it was deleted from this world on OnlyWorlds. Only the world's owner, a co-builder or whoever deleted it can put it back. It stays on your disk.");
    expect(describeFailures([f, { ...(f as object), element_id: ADA } as never], 'browser')).toBe("2 elements could not go up because they were deleted from this world on OnlyWorlds. Only the world's owner, a co-builder or whoever deleted them can put them back. They stay in this browser.");
    const line = syncIssueLine({ kind: 'deleted_there', type: 'character', failure: f } as never, 'folder');
    expect(line).toBe("It was deleted from this world on OnlyWorlds. Only the world's owner, a co-builder or whoever deleted it can put it back: ask one of them, or delete it here too. It stays in the folder.");
  });
  it('are for that code on a create only', () => {
    for (const other of [{ code: 'idempotency_error' }, { status: 400 }, { operation: 'update' }]) expect(classifyFailure({ ...(f as object), ...other } as never)).toBe('other');
  });
});
