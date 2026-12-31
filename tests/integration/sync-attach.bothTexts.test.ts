/** A page two people changed in one paragraph, laid together by a sync: said once, with the way to the page. */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { ToastOptions } from '../../src/ui/toast-manager';
import { __test_emitConflictToasts, bothTextsLine, UNANSWERED_LINE } from '../../src/sync/sync-attach';
import { toastManager } from '../../src/ui/toast-manager';
import { getState, patchSlice } from '../../src/core/state';
import type { Element, SyncResult } from '../../src/core/types';

const none = { creates: 0, updates: 0, deletes: 0 };
const result = (ids: string[]): SyncResult => ({ pushed: none, pulled: none, conflicts: [], failures: [], both_texts_ids: ids });
const from = { worldId: 'w1', current: true, policy: 'pause-and-review' as const };
let said: Array<{ line: string; opts: ToastOptions }>;

beforeEach(() => {
  said = [];
  vi.spyOn(toastManager, 'show').mockImplementation(((line: string, _t: unknown, _ms: unknown, opts: ToastOptions) => { said.push({ line, opts }); }) as never);
  vi.spyOn(toastManager, 'info').mockImplementation(((line: string) => { said.push({ line, opts: {} }); }) as never);
  patchSlice('active', { ...(getState().active ?? {}), worldId: 'w1' } as never);
  patchSlice('data', { ...getState().data, elements: [{ id: 'p1', type: 'narrative', subtype: 'page', name: 'The inn' }, { id: 'p2', type: 'narrative', subtype: 'page', name: '' }] as unknown as Element[] });
  window.location.hash = '#/';
});
afterEach(() => { vi.restoreAllMocks(); patchSlice('active', null as never); });

describe('both texts are on the page', () => {
  it('names the page, and its press opens it', async () => {
    __test_emitConflictToasts('push', result(['p1']), from);
    expect(said.map(s => s.line)).toEqual(['The inn was changed somewhere else too. Both texts are on the page.']);
    await said[0].opts.actions![0].run();
    expect(window.location.hash).toContain('p1');
  });
  it('a page with no name, a name that reads right to left, and several pages', () => {
    __test_emitConflictToasts('pull', result(['p2']), from);
    __test_emitConflictToasts('sync', result(['p1', 'p2']), from);
    expect(said.map(s => s.line)).toEqual(['The unnamed page was changed somewhere else too. Both texts are on the page.', '2 pages were changed somewhere else too. Both texts are on each of them.']);
    expect(bothTextsLine('\u05e4\u05d5\u05e0\u05d3\u05e7')).toContain('\u2068');
  });
  it('on the page itself there is nothing to press', async () => {
    __test_emitConflictToasts('push', result(['p1']), from);
    await said[0].opts.actions![0].run();
    __test_emitConflictToasts('push', result(['p1']), from);
    expect(said[1].opts.actions).toEqual([]);
  });
  it('a page held for a push with no answer is said to wait, never to have replaced the one online', () => {
    const row = { element_id: 'p1', type: 'narrative' as const, detected_at: 't', local_updated_at: 'l', server_updated_at: 's', fields: ['story'], sent_unanswered: true as const };
    __test_emitConflictToasts('push', { ...result([]), both_texts_ids: undefined, conflicts: [row] }, { ...from, policy: 'local-wins' });
    expect(said.map(s => s.line)).toEqual([UNANSWERED_LINE]);
    expect(said[0].opts.actions).toHaveLength(1);
  });
  it('its press in another world opens nothing, and a world left behind says nothing', async () => {
    __test_emitConflictToasts('push', result(['p1']), { ...from, current: false });
    expect(said).toEqual([]);
    __test_emitConflictToasts('push', result(['p1']), from);
    patchSlice('active', { ...getState().active, worldId: 'w2' } as never);
    await said[0].opts.actions![0].run();
    expect(window.location.hash).toBe('#/');
  });
});
