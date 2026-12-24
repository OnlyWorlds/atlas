/**
 * Deletes that waited in a copy that was brought back (`review_first_sync`: a folder picked again, a world file
 * restored). Its edits were reviewed on the first round and its deletes went out at once, over whatever the elements
 * had become on OnlyWorlds since. None made before the copy came back is sent now. On the real store; most cases
 * were found by an outside read of a first shape that weighed the two times against each other.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FakeDirHandle } from '../fixtures/fake-fs';
import { FakeOwApiClient } from '../fixtures/fake-ow-client';
import { FsFolderStore } from '../../src/store/folder-store-fs';
import { SyncEngine } from '../../src/sync/sync-engine';
import { OwV2ClientAdapter, OwV2Error } from '../../src/sync/ow-v2-client-adapter';
import { deletePutBackLine } from '../../src/sync/proposal-lines';
import { attachSyncEngine, detachSyncEngine, getCurrentSyncEngine } from '../../src/sync/sync-attach';
import { getState, patchSlice } from '../../src/core/state';
import { defaultRegistry } from '../../src/core/types';
import { setPin } from '../../src/registry/registry';

const refusal = (status: number, code: string) => new OwV2Error(status, { type: 't', code, message: 'x' } as never, '', null as never, { sentBody: false, hostBlocked: false, jsonBody: true } as never);
afterEach(() => { detachSyncEngine(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

/** A valley with three pins, one the mill's; Ellen lives at the mill. All of it is on the account. */
async function valley() {
  const root = new FakeDirHandle('w');
  root.put('world.json', JSON.stringify({ id: 'w1', name: 'W' }));
  let t = Date.parse('2026-01-01T00:00:00Z');
  const clock = () => new Date(t += 1000).toISOString();
  const folder = new FsFolderStore({ clock } as never);
  await folder.open(root as never);
  const client = new FakeOwApiClient();
  client.setClock(clock);
  const engine = (broughtBackAt: string | null) => new SyncEngine({ folder, client, policy: 'pause-and-review', broughtBackAt });
  const map = await folder.createElement('map', { name: 'The valley' });
  const mill = await folder.createElement('location', { name: 'The mill' });
  const ellen = await folder.createElement('character', { name: 'Ellen', location: mill.id } as never);
  for (let i = 0; i < 3; i++) await folder.createPin({ map_id: map.id, element_id: i ? (await folder.createElement('location', { name: `L${i}` })).id : mill.id, element_type: 'location', x: i, y: 2 });
  await engine(null).syncNow();
  const pinsThere = async () => (await client.listElements('pin')).length;
  const livesAt = async () => [(await folder.getElement(ellen.id) as unknown as { location?: string }).location, (await client.getElement('character', ellen.id))!.location];
  const waiting = async () => (await folder.listTombstonesSince(null)).length;
  return { folder, client, engine, clock, map, mill, ellen, pinsThere, livesAt, waiting };
}
/** The first `times` reads of one of these ids are answered with `err`. */
function failReads(client: FakeOwApiClient, ids: string[], err: unknown, times = 1) {
  const real = client.getElement.bind(client);
  let n = 0;
  return vi.spyOn(client, 'getElement').mockImplementation(async (type, id) => { if (ids.includes(id) && n++ < times) throw err; return real(type, id); });
}

describe('a delete that waited in a copy brought back', () => {
  it('is not sent: the element is back, whole, with its pins and the links to it', async () => {
    const w = await valley();
    await w.folder.deleteElement(w.mill.id);
    await w.client.updateElement('location', w.mill.id, { description: 'Written on the other machine.' });
    const r = await w.engine(w.clock()).syncNow();
    expect((await w.folder.getElement(w.mill.id))?.description).toBe('Written on the other machine.');
    expect((await w.client.getElement('location', w.mill.id))?.description).toBe('Written on the other machine.');
    expect(await w.livesAt()).toEqual([w.mill.id, w.mill.id]);
    expect([await w.pinsThere(), (await w.folder.listElements('pin')).length, await w.waiting()]).toEqual([3, 3, 0]);
    expect([r.pushed.deletes, r.conflicts.length, r.failures.length]).toEqual([0, 0, 0]);
    expect(deletePutBackLine(r.delete_put_back!)).toBe('The mill is back. It was deleted in this copy before you brought it back, and it still stands on OnlyWorlds. Delete it again if you mean it.');
  });

  it('nor when nobody has touched the element since; what was deleted with it comes too', async () => {
    const w = await valley();
    await w.folder.deleteElement(w.map.id);
    const r = await w.engine(w.clock()).syncNow();
    expect([await w.pinsThere(), (await w.folder.listElements('pin')).length, await w.waiting(), r.pushed.deletes]).toEqual([3, 3, 0, 0]);
  });

  it('one made since the copy came back is sent, and the old one beside it is not', async () => {
    const w = await valley();
    await w.folder.deleteElement(w.mill.id);
    const since = w.clock();
    await w.folder.deleteElement(w.ellen.id);
    const r = await w.engine(since).syncNow();
    expect(await w.client.getElement('character', w.ellen.id)).toBeNull();
    expect(await w.client.getElement('location', w.mill.id)).not.toBeNull();
    expect([r.pushed.deletes, r.delete_put_back!.some(b => b.id === w.mill.id), await w.waiting()]).toEqual([1, true, 0]);
  });

  it('is done with, when the element is gone there as well: deleted, never there, or under an id that is none', async () => {
    for (const err of [refusal(410, 'gone'), refusal(404, 'not_found'), refusal(422, 'invalid_id')]) {
      const w = await valley();
      await w.folder.deleteElement(w.mill.id);
      failReads(w.client, [w.mill.id], err, 99);
      const r = await w.engine(w.clock()).syncNow();
      expect([r.failures.length, await w.waiting(), await w.folder.getElement(w.mill.id)]).toEqual([0, 0, null]);
      vi.restoreAllMocks();
    }
  });

  it('one read that fails ends the round: nothing is sent, not the cut link either, and the next does it all', async () => {
    for (const who of ['mill', 'ellen'] as const) for (const err of [refusal(500, 'server_error'), refusal(429, 'rate_limited'), new TypeError('Failed to fetch')]) {
      const w = await valley();
      await w.folder.deleteElement(w.mill.id);
      failReads(w.client, [w[who].id], err);
      const e = w.engine(w.clock());
      const r = await e.pushOnce();
      expect([r.pushed.creates, r.pushed.updates, r.pushed.deletes, r.failures.length > 0, await w.waiting()], `${who} ${String(err)}`).toEqual([0, 0, 0, true, 2]);
      expect((await w.client.getElement('character', w.ellen.id))!.location).toBe(w.mill.id);
      e.stop();
      await w.engine(w.clock()).syncNow();
      expect([...(await w.livesAt()), await w.pinsThere(), await w.waiting()]).toEqual([w.mill.id, w.mill.id, 3, 0]);
      vi.restoreAllMocks();
    }
  }, 30_000);

  it('a round cut before the deletes are forgotten does it again, and an edit made meanwhile stays', async () => {
    const w = await valley();
    await w.folder.deleteElement(w.mill.id);
    const since = w.clock();
    const clear = w.folder.clearTombstone.bind(w.folder);
    let held = true;
    vi.spyOn(w.folder, 'clearTombstone').mockImplementation(async id => { if (id === w.mill.id && held) { held = false; throw new DOMException('held', 'NoModificationAllowedError'); } return clear(id); });
    const cut = await w.engine(since).pushOnce();
    expect([cut.pushed.updates, cut.failures.length, await w.waiting()]).toEqual([0, 1, 1]);
    await w.folder.updateElement(w.mill.id, { description: 'Mine, just now.' });
    await w.engine(since).syncNow();
    expect((await w.folder.getElement(w.mill.id))?.description).toBe('Mine, just now.');
    expect((await w.client.getElement('location', w.mill.id))?.description).toBe('Mine, just now.');
    expect([...(await w.livesAt()), await w.waiting()]).toEqual([w.mill.id, w.mill.id, 0]);
  });

  it('an element edited here and gone there does not hold the round', async () => {
    const w = await valley();
    const lamp = await w.folder.createElement('object', { name: 'Lamp' });
    await w.engine(null).syncNow();
    await w.folder.deleteElement(w.mill.id);
    await w.folder.updateElement(lamp.id, { description: 'Edited here.' });
    failReads(w.client, [lamp.id], refusal(410, 'gone'), 99);
    await w.engine(w.clock()).pushOnce();
    expect([...(await w.livesAt()), await w.waiting()]).toEqual([w.mill.id, w.mill.id, 0]);
  });

  it('three hundred of them are read by the list, never one request each', async () => {
    const w = await valley();
    for (let i = 0; i < 300; i++) await w.folder.createPin({ map_id: w.map.id, element_id: (await w.folder.createElement('object', { name: `o${i}` })).id, element_type: 'object', x: i, y: 5 });
    await w.engine(null).syncNow();
    await w.folder.deleteElement(w.map.id);
    const read = vi.spyOn(w.client, 'getElement');
    await w.engine(w.clock()).pushOnce();
    expect(read.mock.calls.length).toBeLessThan(5);
    expect([await w.pinsThere(), (await w.folder.listElements('pin')).length, await w.waiting()]).toEqual([303, 303, 0]);
  }, 30_000);

  it('stopped among the referrers, it forgets nothing: the next engine sends no cut link', async () => {
    const w = await valley();
    await w.folder.deleteElement(w.mill.id);
    const since = w.clock();
    const e = w.engine(since);
    const read = w.client.getElement.bind(w.client);
    const spy = vi.spyOn(w.client, 'getElement').mockImplementation(async (type, id) => { const r = await read(type, id); if (id === w.ellen.id) e.stop(); return r; });
    await e.pushOnce().catch(() => {});
    expect(await w.waiting()).toBeGreaterThan(0);
    spy.mockRestore();
    await w.engine(since).syncNow();
    expect([...(await w.livesAt()), await w.waiting()]).toEqual([w.mill.id, w.mill.id, 0]);
  });

  it('deleted again since the copy came back: that one goes', async () => {
    const w = await valley();
    await w.folder.deleteElement(w.mill.id);
    const since = w.clock();
    const clear = vi.spyOn(w.folder, 'clearTombstone').mockRejectedValue(new DOMException('held', 'NoModificationAllowedError'));
    await w.engine(since).pushOnce(); // the mill is back, its old delete not yet forgotten
    clear.mockRestore();
    await w.folder.deleteElement(w.mill.id);
    await w.engine(since).syncNow();
    expect([await w.client.getElement('location', w.mill.id), await w.folder.getElement(w.mill.id), await w.waiting()]).toEqual([null, null, 0]);
  });

  it('in an ordinary copy, and once the review is over, a delete goes as ever', async () => {
    const w = await valley();
    await w.folder.deleteElement(w.mill.id);
    const e = w.engine(w.clock());
    e.reviewDone();
    await e.syncNow();
    expect([await w.client.getElement('location', w.mill.id), await w.waiting()]).toEqual([null, 0]);
  });
});

it('a pull does not end the review while an old delete still waits', async () => {
  const w = await valley();
  await w.folder.deleteElement(w.mill.id);
  let dead = true;
  const read = w.client.getElement.bind(w.client);
  vi.spyOn(w.client, 'getElement').mockImplementation(async (type, id) => { if (dead && id === w.mill.id) throw refusal(500, 'server_error'); return read(type, id); });
  for (const k of ['getElement', 'pullChanges', 'getWorldMeta', 'patchWorldMeta', 'createElement', 'updateElement', 'deleteElement', 'bulkCreate', 'listElements'] as const) {
    if (typeof (w.client as never as Record<string, unknown>)[k] === 'function') vi.spyOn(OwV2ClientAdapter.prototype as unknown as Record<string, (...x: unknown[]) => unknown>, k).mockImplementation((...a) => (w.client as never as Record<string, (...x: unknown[]) => unknown>)[k](...a));
  }
  vi.stubGlobal('fetch', async () => { throw new TypeError('Failed to fetch'); });
  const entry = { id: 'w1', name: 'A', state: 'api-linked', api: { world_id: 'srv-w1', api_key: 'key-w1' }, folder: { handle_key: 'v', folder_name: 'A' }, created_at: '2026-01-01T00:00:00Z', review_first_sync: true, review_since: w.clock() } as never;
  patchSlice('registry', { ...setPin(defaultRegistry(), '1234'), worlds: [entry] } as never);
  attachSyncEngine(entry, w.folder);
  const reviewing = () => getState().registry.worlds[0].review_first_sync === true;
  await vi.waitFor(() => expect(getCurrentSyncEngine()).toBeTruthy());
  const e = getCurrentSyncEngine()!;
  // While that read is refused, no push gets past it; a pull compares cleanly.
  await e.pushOnce();
  await e.pullNow();
  await new Promise(r => setTimeout(r, 50)); // the end of a review is written behind the round
  expect([reviewing(), await w.waiting()]).toEqual([true, 2]);
  dead = false;
  await e.syncNow();
  await vi.waitFor(() => expect([reviewing(), getState().registry.worlds[0].review_since]).toEqual([false, undefined]), { timeout: 8000 });
  expect([await w.waiting(), (await w.client.getElement('location', w.mill.id)) !== null]).toEqual([0, true]);
}, 20_000);

it('the line names one, and counts the rest without the pins', () => {
  const pin = { type: 'pin', name: '' }, mill = { type: 'location', name: 'The mill' }, ellen = { type: 'character', name: '' };
  expect(deletePutBackLine([pin, mill, ellen] as never)).toBe('The mill and 1 more are back. They were deleted in this copy before you brought it back, and they still stand on OnlyWorlds. Delete them again if you mean it.');
});
