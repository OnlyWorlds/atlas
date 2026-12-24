/**
 * "Add to what's there" written and synced: an element something came in for is an edit like one made
 * by hand (its edit time moves, the next sync sends it, once); one nothing came in for is not touched,
 * and nothing of it goes up.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { MockFolderStore } from '../fixtures/mock-folder-store';
import { FakeOwApiClient } from '../fixtures/fake-ow-client';
import { MonotonicClock } from '../fixtures/monotonic-clock';
import { SyncEngine } from '../../src/sync/sync-engine';
import { applyImportPlan } from '../../src/import/apply-import-plan';
import { importIntoActiveWorld } from '../../src/setup/atlas-root-flow';
import { setActiveStore } from '../../src/core/active-store';
import { getState, patchSlice } from '../../src/core/state';
import { parsePayload } from '../../src/import/parse';
import { reconcile } from '../../src/import/reconcile';

const BATCH = { Character: [
  { name: 'Anselm Rook', motivations: 'Wants the mill back.', friends: ['Cass Hale'] },
  { name: 'Bette Lund' },
  { name: 'Cass Hale', friends: ['Bette Lund'] },
] };

let folder: MockFolderStore;
let clock: MonotonicClock;

beforeEach(async () => {
  clock = new MonotonicClock('2026-01-01T00:00:00.000Z');
  folder = new MockFolderStore();
  folder.setClock(clock.next);
  await folder.open(null);
});

async function firstBatch() {
  const bette = await folder.createElement('character', { name: 'Bette Lund' });
  const anselm = await folder.createElement('character', { name: 'Anselm Rook', background: 'Miller at Oste.', friends: [bette.id] });
  return { anselm, bette };
}
const secondBatch = async () => reconcile(parsePayload(BATCH), await folder.listElements(), { onConflict: 'add' });

describe('an add, written', () => {
  it('fills and joins the one element, and leaves the other as it was, edit time and all', async () => {
    const { anselm, bette } = await firstBatch();
    const betteBefore = structuredClone(await folder.getElement(bette.id));
    const applied = await applyImportPlan(folder, await secondBatch());
    expect(applied).toMatchObject({ created: 1, added: 1, updated: 0, failures: [] });

    const cass = (await folder.listElements()).find(e => e.name === 'Cass Hale')!;
    const after = (await folder.getElement(anselm.id))!;
    expect(after).toMatchObject({ background: 'Miller at Oste.', motivations: 'Wants the mill back.', friends: [bette.id, cass.id] });
    expect(after.local_updated_at! > anselm.local_updated_at!).toBe(true);
    expect(await folder.getElement(bette.id)).toEqual(betteBefore);
  });

  it('what was written since the review stays too', async () => {
    const { anselm, bette } = await firstBatch();
    const plan = await secondBatch();
    const third = await folder.createElement('character', { name: 'Dirk' });
    await folder.updateElement(anselm.id, { motivations: 'Typed meanwhile.', friends: [bette.id, third.id] });
    await applyImportPlan(folder, plan);
    const after = (await folder.getElement(anselm.id))!;
    expect(after.motivations).toBe('Typed meanwhile.');
    expect((after.friends as string[]).slice(0, 2)).toEqual([bette.id, third.id]);
    expect(after.friends).toHaveLength(3);
  });

  it('an element that came to hold it all since the review is not written', async () => {
    const { anselm } = await firstBatch();
    const plan = reconcile(parsePayload({ Character: [{ name: 'Anselm Rook', motivations: 'x' }] }), await folder.listElements(), { onConflict: 'add' });
    const typed = await folder.updateElement(anselm.id, { motivations: 'x' });
    expect(await applyImportPlan(folder, plan)).toMatchObject({ added: 0, failures: [] });
    expect((await folder.getElement(anselm.id))!.local_updated_at).toBe(typed.local_updated_at);
  });

  it('the result counts what the write did: an edit since the review stays, and is named', async () => {
    const { anselm } = await firstBatch();
    const plan = reconcile(parsePayload({ Character: [
      { name: 'Anselm Rook', motivations: 'x' }, { name: 'Anselm Rook', background: 'Baker.' }, { name: 'Anselm Rook', reputation: 'y' }, { name: 'Bette Lund', motivations: 'z' },
    ] }), await folder.listElements(), { onConflict: 'add' });
    expect(plan.report).toMatchObject({ added: 2, unchanged: 0, left: [{ field: 'background' }] });
    await folder.updateElement(anselm.id, { motivations: 'Typed meanwhile.' });
    const bette = (await folder.listElements()).find(e => e.name === 'Bette Lund')!;
    await folder.updateElement(bette.id, { motivations: 'z' });
    const applied = await applyImportPlan(folder, plan);
    expect(applied).toMatchObject({ created: 0, added: 1, unchanged: 1, skipped: 0 });
    expect(applied.left.map(l => [l.name, l.field])).toEqual([['Anselm Rook', 'motivations'], ['Anselm Rook', 'background']]);
  });

  it('a link to a new element that could not be saved is not written into one who is there', async () => {
    const { anselm, bette } = await firstBatch();
    const create = folder.createElement.bind(folder);
    folder.createElement = (async (type: never, data: { name?: string }) => {
      if (data.name === 'Cass Hale') throw new Error('refused');
      return create(type, data as never);
    }) as never;
    for (const onConflict of ['add', 'overwrite'] as const) {
      const paste = { Character: [{ name: 'Anselm Rook', motivations: 'x', friends: ['Cass Hale'] }, { name: 'Cass Hale' }, { name: 'Bette Lund', friends: ['Cass Hale', 'Anselm Rook'] }] };
      const applied = await applyImportPlan(folder, reconcile(parsePayload(paste), await folder.listElements(), { onConflict }));
      expect(applied.failures).toHaveLength(1);
      expect(applied.unlinked).toBe(2);
      expect(await folder.getElement(anselm.id)).toMatchObject({ motivations: 'x', friends: [bette.id] });
      expect(await folder.getElement(bette.id)).toMatchObject({ friends: [anselm.id] });
    }
  });

  it('a new element whose id turned out to be on disk is added to, never written over', async () => {
    const id = '068e5012-d77c-799d-8000-95548fbae78d';
    const plan = reconcile(parsePayload({ Character: [{ id, name: 'Anselm Rook', background: 'Baker.', motivations: 'x' }] }), [], { onConflict: 'add' });
    await folder.createElement('character', { id, name: 'Anselm Rook', background: 'Miller.' });
    expect(await applyImportPlan(folder, plan)).toMatchObject({ created: 0, added: 1 });
    expect(await folder.getElement(id)).toMatchObject({ background: 'Miller.', motivations: 'x' });
  });
});

describe('an add, synced', () => {
  it('the element added to goes up once, as an edit does; the one left alone does not', async () => {
    const client = new FakeOwApiClient();
    client.setClock(clock.next);
    const engine = new SyncEngine({ folder, client });
    const { anselm, bette } = await firstBatch();
    await engine.syncNow();
    client.calls.length = 0;

    await applyImportPlan(folder, await secondBatch());
    const result = await engine.syncNow();
    expect(result.pushed.updates).toBe(1);
    const updates = client.calls.filter(c => c.method === 'update') as Array<{ id: string }>;
    expect(updates.map(c => c.id)).toEqual([anselm.id]);
    expect(client.__server_get('character', anselm.id)).toMatchObject({ motivations: 'Wants the mill back.' });
    expect((client.__server_get('character', anselm.id)!.friends as string[])[0]).toBe(bette.id);

    client.calls.length = 0;
    // The same batch once more brings nothing: no write, so nothing goes up.
    expect(await applyImportPlan(folder, await secondBatch())).toMatchObject({ created: 0, added: 0 });
    await engine.syncNow();
    expect(client.calls.filter(c => c.method === 'update')).toEqual([]);
  });
});

describe('a paste with a link by id to nothing', () => {
  it('goes up all the same, and so does the next edit by hand: the server refuses a link to nothing', async () => {
    const client = new FakeOwApiClient();
    client.setClock(clock.next);
    client.strictUpdateLinks = true;
    const engine = new SyncEngine({ folder, client });
    const { anselm, bette } = await firstBatch();
    await engine.syncNow();
    const nowhere = '11111111-1111-4111-8111-111111111111';
    const plan = reconcile(parsePayload({ Character: [{ name: 'Anselm Rook', motivations: 'x', friends: [nowhere], birthplace: nowhere }] }), await folder.listElements(), { onConflict: 'add' });
    await applyImportPlan(folder, plan);
    await engine.syncNow();
    expect(client.__server_get('character', anselm.id)).toMatchObject({ motivations: 'x', friends: [bette.id] });
    await folder.updateElement(anselm.id, { reputation: 'typed by hand later' });
    await engine.syncNow();
    expect(client.__server_get('character', anselm.id)).toMatchObject({ reputation: 'typed by hand later' });
  });
});

describe("an add into the open world: the world's own block", () => {
  async function open(meta: Record<string, unknown>) {
    await folder.writeWorldMeta({ id: 'w', name: 'Oste', ...meta });
    setActiveStore(folder as never);
    patchSlice('active', { worldId: 'w', meta: await folder.readWorldMeta(), opened: true } as never);
  }
  const payload = () => parsePayload({ World: { name: 'Second', description: 'A mill town.' }, Character: [{ name: 'Cass Hale' }] });
  const planFor = async (onConflict: 'add' | 'skip' | 'overwrite') =>
    reconcile(payload(), await folder.listElements(), { onConflict, existingWorld: getState().active!.meta ?? undefined });

  it('an empty description is filled, on disk and on screen; the name stays', async () => {
    await open({});
    await importIntoActiveWorld(await planFor('add'));
    expect(await folder.readWorldMeta()).toMatchObject({ name: 'Oste', description: 'A mill town.' });
    expect(getState().active!.meta).toMatchObject({ name: 'Oste', description: 'A mill town.' });
  });

  it('what was written since the review stays, and the result says so', async () => {
    await open({});
    const plan = await planFor('add');
    await folder.writeWorldMeta({ id: 'w', name: 'Oste', description: 'Typed meanwhile.' });
    const applied = await importIntoActiveWorld(plan);
    expect(await folder.readWorldMeta()).toMatchObject({ description: 'Typed meanwhile.' });
    expect(applied.worldFilled).toEqual([]);
    expect(applied.left).toMatchObject([{ type: 'world', field: 'description' }]);
  });

  it('a calendar the review left as yours stays out, whatever else of the block comes in', async () => {
    await open({});
    await folder.createElement('character', { name: 'Anselm Rook', birth_date: 312 });
    const plan = reconcile(parsePayload({ World: { description: 'A mill town.', time_basic_unit: 'Day' }, Character: [{ name: 'Cass Hale' }] }), await folder.listElements(), { onConflict: 'add', existingWorld: getState().active!.meta ?? undefined });
    expect(plan.report).toMatchObject({ worldFilled: ['description'], left: [{ type: 'world', field: 'calendar' }] });
    const applied = await importIntoActiveWorld(plan);
    expect(applied).toMatchObject({ worldFilled: ['description'], left: [{ type: 'world', field: 'calendar', why: 'dates' }] });
    expect((await folder.readWorldMeta())!.time_basic_unit).toBeUndefined();
  });

  it('a calendar is not brought in under a date that was written since the review', async () => {
    await open({});
    const plan = reconcile(parsePayload({ World: { time_basic_unit: 'Day', length_unit: 'm' }, Character: [{ name: 'Cass Hale' }] }), [], { onConflict: 'add', existingWorld: getState().active!.meta ?? undefined });
    expect(plan.report.worldFilled).toEqual(['length_unit', 'calendar']);
    await folder.createElement('character', { name: 'Anselm Rook', birth_date: 312 });
    const applied = await importIntoActiveWorld(plan);
    expect((await folder.readWorldMeta())!.time_basic_unit).toBeUndefined();
    expect(applied.worldFilled).toEqual(['length_unit']);
    expect(applied.left).toMatchObject([{ type: 'world', field: 'calendar', why: 'dates' }]);
  });

  it('Keep mine and Overwrite leave the block as it is, its name too', async () => {
    for (const choice of ['skip', 'overwrite'] as const) {
      await open({ description: 'Mine.' });
      await importIntoActiveWorld(await planFor(choice));
      expect(await folder.readWorldMeta()).toMatchObject({ name: 'Oste', description: 'Mine.' });
    }
  });
});
