/**
 * A delete that waits in a copy older than the account (`review_first_sync`: a folder brought back, a world file
 * restored). Its edits were reviewed on the first round and its deletes went out at once, over whatever the element
 * had become on OnlyWorlds since.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MockFolderStore } from '../fixtures/mock-folder-store';
import { FakeOwApiClient } from '../fixtures/fake-ow-client';
import { MonotonicClock } from '../fixtures/monotonic-clock';
import { SyncEngine } from '../../src/sync/sync-engine';
import { deletePutBackLine } from '../../src/sync/proposal-lines';

let folder: MockFolderStore;
let client: FakeOwApiClient;
beforeEach(async () => {
  const clock = new MonotonicClock('2026-01-01T00:00:00.000Z');
  folder = new MockFolderStore();
  folder.setClock(clock.next);
  await folder.open(null);
  client = new FakeOwApiClient();
  client.setClock(clock.next);
});
const engine = (olderCopy: boolean) => new SyncEngine({ folder, client, policy: 'pause-and-review', olderCopy });

/** A Location with a pin on a map and a Character who lives there, all on the account; then the Location is deleted here. */
async function deletedHere() {
  const mill = await folder.createElement('location', { name: 'The mill' });
  const map = await folder.createElement('map', { name: 'The valley' });
  const ellen = await folder.createElement('character', { name: 'Ellen', location: mill.id });
  const pin = await folder.createPin({ map_id: map.id, element_id: mill.id, element_type: 'location', x: 1, y: 2 });
  await engine(false).syncNow();
  await folder.deleteElement(mill.id);
  expect(folder.__debug_tombstoneCount()).toBe(2);
  return { mill, map, ellen, pin };
}

describe('a delete that waits in an older copy', () => {
  it('goes, when nothing changed there since: it is the person\'s own choice', async () => {
    const { mill, pin } = await deletedHere();
    const r = await engine(true).syncNow();
    expect(await client.getElement('location', mill.id)).toBeNull();
    expect(await client.getElement('pin', pin.id)).toBeNull();
    expect(folder.__debug_tombstoneCount()).toBe(0);
    expect(r.delete_put_back).toBeUndefined();
  });

  it('is dropped, when the element was changed there since: it is back, with its pin and the links to it', async () => {
    const { mill, ellen, pin } = await deletedHere();
    await client.updateElement('location', mill.id, { description: 'Written on the other machine.' });
    const r = await engine(true).syncNow();
    expect((await client.getElement('location', mill.id))?.description).toBe('Written on the other machine.');
    expect(await client.getElement('pin', pin.id)).not.toBeNull();
    expect((await client.getElement('character', ellen.id))?.location).toBe(mill.id);
    expect((await folder.getElement(mill.id))?.description).toBe('Written on the other machine.');
    expect(await folder.getElement(pin.id)).not.toBeNull();
    expect((await folder.getElement(ellen.id) as unknown as { location?: string })?.location).toBe(mill.id);
    expect(folder.__debug_tombstoneCount()).toBe(0);
    expect(r.pushed.deletes).toBe(0);
    expect(r.conflicts).toEqual([]);
    expect(deletePutBackLine(r.delete_put_back!)).toBe('The mill is back: it was changed on OnlyWorlds after it was deleted here.');
  });

  it('waits, when nobody could look at it: nothing is sent, and the round says so', async () => {
    const { mill } = await deletedHere();
    const get = vi.spyOn(client, 'getElement').mockRejectedValue(new Error('no answer'));
    const e = engine(true);
    const r = await e.syncNow();
    expect(r.failures.map(f => f.element_id)).toContain(mill.id);
    expect(folder.__debug_tombstoneCount()).toBe(2);
    get.mockRestore();
    await e.syncNow();
    expect(await client.getElement('location', mill.id)).toBeNull();
    expect(folder.__debug_tombstoneCount()).toBe(0);
  });

  it('an ordinary copy, and one whose review is over, asks nothing first', async () => {
    const { mill } = await deletedHere();
    await client.updateElement('location', mill.id, { description: 'Later.' });
    const e = engine(true);
    e.reviewDone();
    const get = vi.spyOn(client, 'getElement');
    await e.syncNow();
    expect(get.mock.calls.filter(c => c[1] === mill.id)).toEqual([]);
    get.mockRestore();
    expect(await client.getElement('location', mill.id)).toBeNull();
  });
});

it('the line names one, and counts the rest without the pins', () => {
  const pin = { type: 'pin', name: '' }, mill = { type: 'location', name: 'The mill' }, ellen = { type: 'character', name: '' };
  expect(deletePutBackLine([pin, mill, ellen] as never)).toBe('The mill and 1 more are back: they were changed on OnlyWorlds after they were deleted here.');
  expect(deletePutBackLine([ellen] as never)).toMatch(/^An? unnamed character is back|^The unnamed character is back/);
});
