/**
 * Two wordings another page of OnlyWorlds quotes, letter for letter, to tell people what to press in
 * Atlas. Changing one here makes that page wrong: change both, or neither. `strand-three.spec.ts` reads the
 * same two in a browser, in the order a person meets them.
 *
 * As of 2026-12-30: onlyworlds.com's create page says "Then paste your first chapter as a story, or start with a
 * Character." docs.onlyworlds.com still quotes "Start with a story", which Atlas no longer says: its door is called
 * "A story, or something that happened", and the card behind it asks "What happened?" (1.169.0).
 */
import { describe, it, expect, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { patchSlice } from '../../src/core/state';
import { defaultRegistry, type WorldRegistryEntry } from '../../src/core/types';
import { buildStrandPanel, resetStrandTabForTests } from '../../src/middle/home-strand';
import { CreateWorldModal } from '../../src/ui/create-world-modal';
import { toastManager } from '../../src/ui/toast-manager';

afterEach(() => {
  resetStrandTabForTests();
  patchSlice('active', null);
  patchSlice('registry', defaultRegistry());
  document.body.innerHTML = '';
});

describe('the words another page quotes', () => {
  it('"Create a world": the first screen\'s button and the dialog it opens', () => {
    const landing = readFileSync(resolve(__dirname, '../../src/middle/welcome-panel.ts'), 'utf8');
    expect(landing).toContain("choice('start-world', 'atlas-btn-entry', 'Create a world',");
    new CreateWorldModal(toastManager).open();
    expect(document.querySelector('[data-modal="create-world"] .atlas-modal-title')!.textContent).toBe('Create a world');
  });

  it('"Character": the first door of a new world', () => {
    patchSlice('registry', { ...defaultRegistry(), worlds: [{ id: 'w', name: 'W', state: 'local-only' } as WorldRegistryEntry] });
    patchSlice('active', { worldId: 'w', meta: { id: 'w', name: 'W' } } as never);
    patchSlice('data', { elements: [], loading: false } as never);
    const panel = buildStrandPanel('w', { alone: true, heading: false, redraw: () => {} });
    expect(panel.querySelector('[data-role="strand-doors"] button .atlas-home-door-title')!.textContent).toBe('Character');
  });
});
