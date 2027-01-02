/**
 * An edit made while this device's clock is behind the server's must
 * still read as unsynced. Found live: keel answers about 1.5 s ahead of the
 * crew's laptop, and an image URL cleared a second after a push sorted below
 * its own baseline, read clean, and never reached keel.
 */
import { describe, it, expect } from 'vitest';
import { editStamp } from '../../src/store/sync-stamp';
import { MockFolderStore } from '../fixtures/mock-folder-store';
import { FsFolderStore } from '../../src/store/folder-store-fs';
import { memoryDirectory } from '../../src/store/memory-dir';

describe('editStamp', () => {
  it('now, when now is past the baseline or there is none', () => {
    expect(editStamp('2026-10-10T11:15:30.000Z', '2026-10-10T11:15:26.099544+00:00')).toBe('2026-10-10T11:15:30.000Z');
    expect(editStamp('2026-10-10T11:15:30.000Z', undefined)).toBe('2026-10-10T11:15:30.000Z');
  });
  it('past the edit before it, which a clock that stands still or went back would give again', () => {
    const t = '2026-10-10T11:15:30.000Z';
    expect(editStamp(t, undefined, t)).toBe('2026-10-10T11:15:30.001Z');
    expect(editStamp(t, '2026-10-10T11:15:26.099544+00:00', '2026-10-10T11:15:40.000Z')).toBe('2026-10-10T11:15:40.001Z');
    expect(editStamp(t, undefined, '2026-10-10T11:15:29.000Z')).toBe(t);
    expect(editStamp(t, undefined, 'once')).toBe(t);
    // One from far ahead, a wrong clock's or another program's, is not followed: an edit mends it.
    expect(editStamp(t, undefined, '2031-05-05T00:00:00.000Z')).toBe(t);
  });
  it('just past the baseline when this clock is behind it, in keel\'s own format', () => {
    const s = editStamp('2026-10-10T11:15:25.000Z', '2026-10-10T11:15:26.099544+00:00');
    expect(s).toBe('2026-10-10T11:15:26.100Z');
    expect(s > '2026-10-10T11:15:26.099544+00:00').toBe(true);
  });
});

// A clock 1.5 s behind the server: the push stamps the server's time, the
// next edit comes from this clock a second later.
const SERVER_STAMP = '2026-10-10T11:15:26.099544+00:00';
const BEHIND = () => '2026-10-10T11:15:25.600Z';

describe.each([
  ['the real store', async () => {
    const s = new FsFolderStore({ tabId: 't', disableHeartbeat: true, clock: BEHIND });
    await s.open(memoryDirectory());
    return s;
  }],
  ['the mock store', async () => { const s = new MockFolderStore(); s.setClock(BEHIND); return s; }],
])('%s', (_label, make) => {
  it('an edit after a sync, made by a clock behind the server, stays unsynced', async () => {
    const store = await make();
    const el = await store.createElement('location', { name: 'The Smithy', image_url: 'https://media.onlyworlds.com/u/w/x.png' });
    await store.stampServerUpdatedAt(el.id, 'location', SERVER_STAMP);
    expect(await store.listLocallyChangedSince(null)).toHaveLength(0);
    await store.updateElement(el.id, { image_url: null } as never);
    const dirty = await store.listLocallyChangedSince(null);
    expect(dirty.map(e => e.id)).toEqual([el.id]);
  });

  // Both are lifted just past the baseline by a clock that is behind: the push that took the first finds the second's stamp.
  it('two edits never carry one stamp, so the second is still to be sent when the first is answered', async () => {
    const store = await make();
    const el = await store.createElement('location', { name: 'The Smithy' });
    await store.stampServerUpdatedAt(el.id, 'location', SERVER_STAMP);
    await store.updateElement(el.id, { description: 'Cold.' } as never);
    const sent = (await store.getElement(el.id))!.local_updated_at;
    await store.updateElement(el.id, { description: 'Cold since the winter.' } as never);
    await store.stampServerUpdatedAt(el.id, 'location', '2026-10-10T11:15:27.000000+00:00', sent);
    expect((await store.listLocallyChangedSince(null)).map(e => e.id)).toEqual([el.id]);
  });

  // The other way round: this clock is ahead, so what was sent carries a later time than the answer to it.
  it('an edit that was sent reads clean once it is answered, though this clock runs ahead; one made meanwhile does not', async () => {
    const store = await make();
    const el = await store.createElement('location', { name: 'The Smithy' });
    const sent = (await store.getElement(el.id))!.local_updated_at;
    const ANSWER = '2026-10-10T11:05:00.000000+00:00';
    await store.stampServerUpdatedAt(el.id, 'location', ANSWER, sent);
    expect(await store.listLocallyChangedSince(null)).toHaveLength(0);
    await store.updateElement(el.id, { description: 'Cold since the winter.' } as never);
    expect((await store.listLocallyChangedSince(null)).map(e => e.id)).toEqual([el.id]);
    // Answered for another version than the one that stands here: that one is still to be sent.
    await store.stampServerUpdatedAt(el.id, 'location', ANSWER, '2026-10-10T11:00:00.000Z');
    expect((await store.listLocallyChangedSince(null)).map(e => e.id)).toEqual([el.id]);
  });
});
