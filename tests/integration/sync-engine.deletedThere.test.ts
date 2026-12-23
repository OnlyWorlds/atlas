/**
 * Conv. 206: keel's 409 `id_deleted`. A contributor's folder can still hold an element the owner deleted. keel
 * takes a create under that id only from the owner, a co-builder or whoever deleted it, so the element stays here:
 * said as deleted, never with a new id offered, and not sent again until the file changes or a person asks.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { MockFolderStore } from '../fixtures/mock-folder-store';
import { FakeOwApiClient } from '../fixtures/fake-ow-client';
import { MonotonicClock } from '../fixtures/monotonic-clock';
import { SyncEngine } from '../../src/sync/sync-engine';
import { classifyFailure, describeFailures } from '../../src/sync/sync-failure-copy';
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

      client.deletedByOthers.delete(GONE); // made a co-builder since
      engine.askAgain();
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
      expect(syncIssueLine({ kind: classifyFailure(ada), type: 'character', failure: ada } as never)).toBe('It links to an element OnlyWorlds refused, so it waits for that one.');

      await folder.updateElement(ADA, { friends: [] } as never);
      expect(await sentIn(() => engine.syncNow())).toEqual([ADA]);
      expect(await onServer('character', ADA)).toBeDefined();
    });
  });
}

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
