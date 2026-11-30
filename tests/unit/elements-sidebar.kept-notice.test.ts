/**
 * The live folder's "kept in their own file" part as the element list draws it (conv. 201):
 * it names only elements still in the world's list, so an element Atlas deleted is no
 * longer said (`pinnedShown`, never the notice's raw `pinned`).
 */
import { describe, it, expect } from 'vitest';
import { mountElementsBody } from '../../src/sidebar/elements-sidebar';
import { noticePinnedAtOpen, dismissDiskNotice } from '../../src/core/live-folder';
import { patchSlice, getState } from '../../src/core/state';
import type { ToastManager } from '../../src/ui/toast-manager';
import type { Element } from '../../src/core/types';

const WORLD_ID = '0192b000-0000-7000-8000-000000000203';

describe('the element list\'s notice', () => {
  it('says "1 kept in their own file" while the element is listed, and nothing once it is gone', () => {
    patchSlice('active', { ...(getState().active ?? {}), worldId: WORLD_ID } as never);
    dismissDiskNotice();
    const bob = { id: '../x', type: 'character', name: 'Bob', local_updated_at: '2026-11-30T18:00:00Z' } as Element;
    patchSlice('data', { ...getState().data, elements: [bob] });
    noticePinnedAtOpen(WORLD_ID, [{ type: 'character', filename: 'x.json', id: '../x' }]);
    const content = document.createElement('div');
    document.body.appendChild(content);
    const unmount = mountElementsBody({ content, toasts: {} as ToastManager });
    const bar = () => content.querySelector('.atlas-disk-notice') as HTMLElement;
    expect(bar().textContent).toContain('1 kept in their own file');
    expect(bar().innerHTML).toContain('holds the id &quot;../x&quot;');
    patchSlice('data', { ...getState().data, elements: [] });
    expect(bar().textContent).not.toContain('kept in their own file');
    expect(bar().getAttribute('data-active')).toBe('false');
    unmount();
    content.remove();
  });
});
