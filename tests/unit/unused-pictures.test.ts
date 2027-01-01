/** The press beside a picture nothing uses: nothing goes without a yes, for another world, or before the folder was looked at. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MediaItem } from '../../src/core/types';
import type { ToastManager } from '../../src/ui/toast-manager';

const h = vi.hoisted(() => ({ store: null as unknown, skipped: undefined as string | undefined, looked: 0, where: 'folder' }));
vi.mock('../../src/core/active-store', () => ({ getActiveStore: () => h.store }));
vi.mock('../../src/core/live-folder', () => ({ rescanNow: async () => { h.looked++; return { changes: [], skipped: h.skipped }; } }));
vi.mock('../../src/core/browser-worlds', () => ({ isAtlasOnlyStorage: () => h.where === 'browser' }));
const { unusedRow, unusedHead, unusedEntry } = await import('../../src/middle/unused-pictures');

const item = { id: 'm', element_id: 'e', folder: 'base-image', filename: 'harbour.png' } as MediaItem;
const said: string[] = [];
const toasts = { success: (t: string) => said.push(t), info: (t: string) => said.push(t), error: (t: string) => said.push(t) } as unknown as ToastManager;
const remove = vi.fn(async () => true), gone = vi.fn(), ask = vi.fn(() => true);
const press = async () => {
  const row = unusedRow(item, 'harbour.png is no longer used.', toasts, gone);
  const btn = row.querySelector('button')!;
  return { btn, go: async () => { btn.click(); for (let i = 0; i < 10; i++) await Promise.resolve(); } };
};

beforeEach(() => {
  said.length = 0; h.looked = 0; h.skipped = undefined; h.where = 'folder';
  remove.mockReset().mockResolvedValue(true); gone.mockReset(); ask.mockReset().mockReturnValue(true);
  h.store = { removeUnusedMedia: remove };
  vi.stubGlobal('confirm', ask); window.confirm = ask;
});
afterEach(() => vi.unstubAllGlobals());

describe('the press beside a picture nothing uses', () => {
  it('asks, looks at the folder, deletes, and says so', async () => {
    await (await press()).go();
    expect(ask).toHaveBeenCalledOnce();
    expect([h.looked, remove.mock.calls, gone.mock.calls.length, said]).toEqual([1, [['e', 'm']], 1, ['Deleted harbour.png']]);
  });
  it('a no deletes nothing', async () => {
    ask.mockReturnValue(false);
    await (await press()).go();
    expect([h.looked, remove.mock.calls.length, said.length]).toEqual([0, 0, 0]);
  });
  it('another world is open by now: nothing is asked or deleted', async () => {
    const p = await press();
    h.store = { removeUnusedMedia: remove };
    await p.go();
    expect([ask.mock.calls.length, remove.mock.calls.length]).toEqual([0, 0]);
  });
  it('where the folder cannot be looked at, nothing is deleted and the press stands again', async () => {
    h.skipped = 'busy';
    const p = await press();
    await p.go();
    expect([remove.mock.calls.length, p.btn.disabled, gone.mock.calls.length]).toEqual([0, false, 0]);
    expect(said[0]).toContain('was not deleted');
  });
  it("the browser's own storage is written by Atlas alone, and is not looked at again", async () => {
    h.where = 'browser'; h.skipped = 'busy';
    await (await press()).go();
    expect([h.looked, remove.mock.calls.length]).toEqual([0, 1]);
  });
  it('in use by now: said, and the list is drawn again', async () => {
    remove.mockResolvedValue(false);
    await (await press()).go();
    expect(said[0]).toContain('It is in use again');
    expect(gone).toHaveBeenCalledOnce();
  });
  it('one and several, with the Map it was for', () => {
    expect([unusedHead(1), unusedHead(3)]).toEqual(['One picture is no longer used, but it is still kept with this world:', '3 pictures are no longer used, but they are still kept with this world:']);
    expect(unusedEntry(item, new Map([['e', { id: 'e', type: 'map', name: 'Saltmere' } as never]]))).toBe('harbour.png, for Saltmere');
    expect(unusedEntry(item, new Map())).toBe('harbour.png');
  });
});
