/** The press beside a picture nothing uses: nothing goes without a yes or for another world, and what was left is said. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MediaItem } from '../../src/core/types';
import type { MediaRemoval } from '../../src/store/folder-store';
import type { ToastManager } from '../../src/ui/toast-manager';

const h = vi.hoisted(() => ({ store: null as unknown }));
vi.mock('../../src/core/active-store', () => ({ getActiveStore: () => h.store }));
const { unusedRow, unusedHead, unusedEntry } = await import('../../src/middle/unused-pictures');

const item = { id: 'm', element_id: 'e', folder: 'base-image', filename: 'harbour.png' } as MediaItem;
const said: string[] = [];
const toasts = { success: (t: string) => said.push(t), info: (t: string) => said.push(t), error: (t: string) => said.push(t) } as unknown as ToastManager;
const remove = vi.fn(async (): Promise<MediaRemoval> => ({ deleted: true })), gone = vi.fn(), ask = vi.fn(() => true);
const press = async () => {
  const row = unusedRow(item, 'harbour.png is no longer used.', toasts, gone);
  const btn = row.querySelector('button')!;
  return { btn, go: async () => { btn.click(); for (let i = 0; i < 10; i++) await Promise.resolve(); } };
};

beforeEach(() => {
  said.length = 0;
  remove.mockReset().mockResolvedValue({ deleted: true }); gone.mockReset(); ask.mockReset().mockReturnValue(true);
  h.store = { removeUnusedMedia: remove };
  vi.stubGlobal('confirm', ask); window.confirm = ask;
});
afterEach(() => vi.unstubAllGlobals());

describe('the press beside a picture nothing uses', () => {
  it('asks, deletes, and says so', async () => {
    await (await press()).go();
    expect(ask).toHaveBeenCalledOnce();
    expect([remove.mock.calls, gone.mock.calls.length, said]).toEqual([[['e', 'm']], 1, ['Deleted harbour.png']]);
  });
  it('a no deletes nothing', async () => {
    ask.mockReturnValue(false);
    await (await press()).go();
    expect([remove.mock.calls.length, said.length]).toEqual([0, 0]);
  });
  it('another world is open by now: nothing is asked or deleted', async () => {
    const p = await press();
    h.store = { removeUnusedMedia: remove };
    await p.go();
    expect([ask.mock.calls.length, remove.mock.calls.length]).toEqual([0, 0]);
  });
  it('a file names it still, or cannot be read: said with the file, and the press stands again', async () => {
    for (const [r, words] of [[{ namedIn: 'elements/map/M2.JSON' }, "elements/map/M2.JSON in this world's files still names it"], [{ unread: 'elements/map/m2.json' }, "can't read elements/map/m2.json just now"]] as const) {
      said.length = 0;
      remove.mockResolvedValue({ deleted: false, ...r });
      const p = await press();
      await p.go();
      expect([said.length, said[0].includes(words), p.btn.disabled, gone.mock.calls.length]).toEqual([1, true, false, 0]);
    }
  });
  it('says that it is at it, and a line about the same picture on a page drawn meanwhile goes too', async () => {
    let done: (r: MediaRemoval) => void = () => {};
    remove.mockReturnValue(new Promise(r => { done = r; }));
    const p = await press();
    await p.go();
    expect([p.btn.textContent, p.btn.disabled]).toEqual(['Deleting…', true]);
    const newer = vi.fn(), other = vi.fn();
    document.body.append(unusedRow(item, 'x', toasts, newer), unusedRow({ ...item, id: 'n' }, 'y', toasts, other));
    done({ deleted: true });
    for (let i = 0; i < 10; i++) await Promise.resolve();
    expect([newer.mock.calls.length, other.mock.calls.length, gone.mock.calls.length]).toEqual([1, 0, 1]);
    document.body.replaceChildren();
  });
  it('no longer there: said, and the list is drawn again', async () => {
    remove.mockResolvedValue({ deleted: false });
    await (await press()).go();
    expect(said[0]).toContain('was no longer there');
    expect(gone).toHaveBeenCalledOnce();
  });
  it('one and several, with the Map it was for', () => {
    expect([unusedHead(1), unusedHead(3)]).toEqual(['One picture is no longer used, but it is still kept with this world:', '3 pictures are no longer used, but they are still kept with this world:']);
    expect(unusedEntry(item, new Map([['e', { id: 'e', type: 'map', name: 'Saltmere' } as never]]))).toBe('harbour.png, for Saltmere');
    expect(unusedEntry(item, new Map())).toBe('harbour.png');
  });
});
