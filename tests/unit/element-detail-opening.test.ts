/**
 * An element's address opened cold: while the world's files are read the pane says it is opening, never that the
 * element is missing; once read, the element is drawn, or said to be missing when it is.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { patchSlice } from '../../src/core/state';
import { defaultRegistry, type Element } from '../../src/core/types';
import { mountElementDetail } from '../../src/middle/element-detail';

const W = 'w-opening';
const E = '0192a000-0000-7000-8000-000000000a01';
let host: HTMLElement;
let unmount: () => void = () => {};

function at(data: Record<string, unknown>): void {
  patchSlice('registry', { ...defaultRegistry(), worlds: [{ id: W, name: 'W', state: 'local-only' } as never] });
  patchSlice('active', { worldId: W, meta: { id: W, name: 'W' } } as never);
  patchSlice('data', { elements: [], ...data } as never);
}

afterEach(() => {
  unmount();
  document.body.innerHTML = '';
  window.location.hash = '';
  patchSlice('active', null);
  patchSlice('registry', defaultRegistry());
  patchSlice('data', { elements: [], loading: false, loadingProgress: null } as never);
});

const frame = () => new Promise(r => setTimeout(r, 30));

describe('an element address while its world opens', () => {
  for (const hash of [`#/w/${W}/element/${E}`, `#/w/${W}/map/0192a000-0000-7000-8000-000000000e01/element/${E}`]) {
    it(`says it is opening, then draws the element: ${hash.includes('/map/') ? 'a map address' : 'its page'}`, async () => {
      window.location.hash = hash;
      at({ loading: true, loadingProgress: { done: 340, total: 1500 } });
      host = document.createElement('div');
      document.body.appendChild(host);
      unmount = mountElementDetail(host);
      expect(host.textContent).toContain(`Opening world… 340 / ${(1500).toLocaleString()}`);
      expect(host.textContent).not.toContain('not in this world');
      at({ loading: false, elements: [{ id: E, type: 'location', name: 'Gela' } as unknown as Element] });
      await frame();
      expect(host.textContent).toContain('Gela');
    });
  }

  it('once read, an element that is not there is said to be missing, with the way back', async () => {
    window.location.hash = `#/w/${W}/element/${E}`;
    at({ loading: true });
    host = document.createElement('div');
    document.body.appendChild(host);
    unmount = mountElementDetail(host);
    expect(host.textContent).toBe('Opening world…');
    at({ loading: false, elements: [{ id: 'other', type: 'location', name: 'Akragas' } as unknown as Element] });
    await frame();
    expect(host.textContent).toContain('This element is not in this world.');
    expect(host.querySelector('a')?.textContent).toBe('Back to W');
  });
});
