/**
 * One button above the list of worlds (1.189.0): "Add a world", which opens the chooser. In the tour the same
 * button opens the tour's own Create a world. A list of worlds stored while the icons could be hidden still
 * holds `worlds_add_icons`: it loads as before and the key is not read.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { patchSlice } from '../../src/core/state';
import { defaultRegistry } from '../../src/core/types';
import { loadRegistry, saveRegistry } from '../../src/registry/registry';
import { mountWelcomePanel } from '../../src/middle/welcome-panel';
import { renderGeneralTab } from '../../src/middle/settings-general';
import { mountWorldsBody } from '../../src/sidebar/worlds-sidebar';

const KEY = 'atlas_worlds_registry';
const world = { id: 'w-1', name: 'Hollow Reach', state: 'local-only', folder: { handle_key: 'world-w-1', folder_name: 'hollow-reach' } };
const toasts = { info: vi.fn(), error: vi.fn(), success: vi.fn(), show: vi.fn() } as never;

let host: HTMLElement;
let unmount: (() => void) | null = null;
const list = (): HTMLButtonElement[] => {
  unmount = mountWorldsBody({ content: host, toasts });
  return [...host.querySelectorAll<HTMLButtonElement>('.atlas-worlds-header button')];
};

beforeEach(() => {
  localStorage.clear();
  host = document.createElement('div');
  document.body.appendChild(host);
  patchSlice('active', null);
  patchSlice('registry', { ...defaultRegistry(), worlds: [world as never] });
  patchSlice('atlasRoot', { folderName: 'onlyworlds-atlas', pathHint: 'Docs/onlyworlds-atlas' });
});
afterEach(() => {
  unmount?.();
  unmount = null;
  document.body.innerHTML = '';
  patchSlice('atlasRoot', null);
  localStorage.clear();
});

describe('one button to add a world', () => {
  it('is the only button above the list, its glyph hidden from a screen reader, and opens the chooser', () => {
    const [button, ...rest] = list();
    expect(rest).toEqual([]);
    expect(button.querySelector('.material-symbols-outlined')!.getAttribute('aria-hidden')).toBe('true');
    expect(button.lastChild!.textContent!.trim()).toBe('Add a world');
    button.click();
    expect(document.querySelector('[data-modal="add-world"] [data-choice="create-local"]')).not.toBeNull();
  });

  it('with no world yet it carries the highlight, and "Start here" until it is hovered once', () => {
    patchSlice('registry', { ...defaultRegistry(), worlds: [] });
    const [button] = list();
    expect(button.classList.contains('atlas-tour-target')).toBe(true);
    expect(host.querySelector('.atlas-tour-tag')!.textContent).toBe('Start here');
    button.dispatchEvent(new MouseEvent('mouseenter'));
    expect(host.querySelector('.atlas-tour-tag')).toBeNull();
    expect(button.classList.contains('atlas-tour-target')).toBe(true);
  });

  it('in the tour it is live, pulses, and opens the locked Create a world, never the chooser', async () => {
    localStorage.setItem('atlas_tour_v1', JSON.stringify({ active: true, step: 1, worldId: '' }));
    const [button, ...rest] = list();
    expect(rest).toEqual([]);
    expect(button.classList.contains('atlas-create-pulse')).toBe(true);
    expect(button.getAttribute('aria-disabled')).toBeNull();
    button.click();
    await vi.waitFor(() => expect(document.querySelector('[data-modal="create-world"]')).not.toBeNull());
    expect(document.querySelector<HTMLInputElement>('[data-modal="create-world"] input[name="world-name"]')!.value).toBe('Hyperion');
    expect(document.querySelector('[data-modal="add-world"]')).toBeNull();
  });
});

describe('the page after the OnlyWorlds folder is set up', () => {
  it('names the button, and says what it does while it is hovered or has the focus', () => {
    patchSlice('registry', { ...defaultRegistry(), worlds: [] });
    const middle = document.createElement('div');
    document.body.appendChild(middle);
    mountWelcomePanel(middle);
    expect(middle.querySelector('.atlas-grounded-next')!.textContent)
      .toBe('Now make a world to put in it: Add a world, at the top of the Worlds list, shows every way to start one.');
    const detail = middle.querySelector('[data-role="path-detail"]')!;
    const [button] = list();
    for (const [on, off] of [['mouseenter', 'mouseleave'], ['focus', 'blur']]) {
      button.dispatchEvent(new Event(on));
      expect(detail.querySelector('h3')!.textContent).toBe('Add a world');
      button.dispatchEvent(new Event(off));
      expect(detail.textContent).toBe('');
    }
  });
});

describe('a list of worlds that still holds worlds_add_icons', () => {
  it.each([false, true])('loads and saves as before with %s, shows the one button, and Settings has no switch', (kept) => {
    localStorage.setItem(KEY, JSON.stringify({ ...defaultRegistry(), pin: '4242', worlds: [world], worlds_add_icons: kept }));
    const reg = loadRegistry();
    expect(reg.worlds.map(w => w.name)).toEqual(['Hollow Reach']);
    expect(reg.pin).toBe('4242');
    patchSlice('registry', reg);
    expect(saveRegistry(reg)).toBe(true);
    expect(loadRegistry().worlds.map(w => w.name)).toEqual(['Hollow Reach']);
    expect(list()).toHaveLength(1);
    expect(renderGeneralTab()).not.toMatch(/add-world|worlds-add-icons/);
  });
});
