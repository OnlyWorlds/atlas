/**
 * A story being written on Home, over a random walk from fixed seeds (1.169.0): every press the panel has, lines written
 * and emptied, reloads, submits, and a colleague who gives the strand another story, a story of five, or nothing. After
 * every step what was written is in its field, or the panel says that it waits and one press has it back; and nothing
 * says so of a text that was created or emptied.
 */
import { afterEach, expect, it } from 'vitest';
import { patchSlice } from '../../src/core/state';
import { setActiveStore } from '../../src/core/active-store';
import { defaultRegistry, type Element, type WorldMeta, type WorldRegistryEntry } from '../../src/core/types';
import { buildStrandPanel, resetStrandTabForTests, settleStrandFocus, strandContext } from '../../src/middle/home-strand';
import { flying } from '../../src/middle/home-strand-model';
import { MockFolderStore } from '../fixtures/mock-folder-store';

const W = 'w-story-walk';
const id = (n: number) => `0192a000-0000-7000-8000-00000000f${String(n).padStart(3, '0')}`;
const [S, E, C, L] = [1, 2, 3, 4].map(id);
/** More of them for a longer look: WALK_SEEDS=300. */
const SEEDS = Number(process.env.WALK_SEEDS) || 40;

let store: MockFolderStore;
let host: HTMLElement;
const put = (type: string, eid: string, x: object) => store.createElementVerbatim(type as never, { id: eid, type, ...x } as unknown as Element);
const refresh = async (): Promise<void> => {
  patchSlice('active', { worldId: W, meta: await store.readWorldMeta() } as never);
  patchSlice('data', { elements: await store.listElements(), loading: false } as never);
};
const draw = (): void => { host.innerHTML = ''; host.appendChild(buildStrandPanel(W, { alone: false, redraw: draw })); settleStrandFocus(host, null); };
const settle = async (): Promise<void> => { do await new Promise(r => setTimeout(r, 0)); while (flying(W)); };
const q = <T extends HTMLElement = HTMLElement>(s: string): T | null => host.querySelector<T>(s);
const field = () => q<HTMLTextAreaElement>('[data-card-slot="opener"] [data-field="text"]');
const waits = () => q('[data-role="strand-story-waits"]');

afterEach(async () => {
  await settle();
  // A press that opened a map waits for it while its address stands, 40 ms a turn: the window would be gone before it looks.
  window.location.hash = '';
  await new Promise(r => setTimeout(r, 60));
  resetStrandTabForTests();
  setActiveStore(null);
  document.body.innerHTML = '';
  sessionStorage.clear();
  patchSlice('active', null);
  patchSlice('registry', defaultRegistry());
  patchSlice('data', { elements: [] } as never);
});

const MARKS = [
  undefined, { character: C, location: null }, { character: null, location: L }, { narrative: S, character: null, location: null },
  { event: E, character: C, location: L }, { narrative: S, event: E, location: L },
];
/** Presses that lead out of the panel. */
const AWAY = /:open$|^line:|^whole|^start:else$|:room$|:page$/;

it('written, it is in its field or one press away, whatever anybody does', async () => {
  const seen = { field: 0, waits: 0, made: 0, five: 0, back: 0 };
  for (let seed = 1; seed <= SEEDS; seed++) {
    let at = seed * 7919;
    const r = (): number => { at = (Math.imul(at, 1664525) + 1013904223) >>> 0; return (at >>> 8) / 16777216; };
    const n = (k: number): number => Math.floor(r() * k);
    resetStrandTabForTests();
    sessionStorage.clear();
    document.body.innerHTML = '';
    host = document.body.appendChild(document.createElement('div'));
    store = new MockFolderStore();
    setActiveStore(store as never);
    patchSlice('registry', { ...defaultRegistry(), worlds: [{ id: W, name: 'W', state: 'local-only' } as WorldRegistryEntry] });
    await put('narrative', S, { name: 'Theirs', events: [E], protagonist: C });
    await put('event', E, { name: 'The Founding', locations: [L] });
    await put('character', C, { name: 'Mara' });
    await put('location', L, { name: 'Quay' });
    await refresh();
    draw();
    let told = '';
    const log: string[] = [];
    for (let step = 0; step < 26; step++) {
      const op = n(12);
      if (op <= 3) {
        const all = [...host.querySelectorAll<HTMLButtonElement>('button[data-strand-key]:not([disabled])')].filter(b => !AWAY.test(b.getAttribute('data-strand-key')!));
        const b = all[n(all.length)];
        if (!b) continue;
        log.push(b.getAttribute('data-strand-key')!);
        b.click();
      } else if (op <= 6) {
        const f = field();
        if (!f || f.readOnly) { q<HTMLButtonElement>('[data-strand-key="start:opener"]')?.click(); log.push('door'); }
        else {
          told = r() < 0.15 ? '' : `Line ${seed} ${step}`;
          f.value = told;
          f.dispatchEvent(new Event('input', { bubbles: true }));
          log.push(told ? 'write' : 'empty');
        }
      } else if (op <= 8) {
        await store.writeWorldMeta({ x_strand: MARKS[n(MARKS.length)] } as unknown as Partial<WorldMeta>);
        if (r() < 0.7) { await refresh(); draw(); }
        log.push('colleague');
      } else if (op <= 10) {
        window.dispatchEvent(new Event('pagehide'));
        resetStrandTabForTests();
        await refresh();
        draw();
        log.push('reload');
      } else {
        const cards = [...host.querySelectorAll<HTMLFormElement>('[data-role="strand-card"][data-mode="make"]')];
        if (cards.length === 0) continue;
        cards[n(cards.length)].requestSubmit();
        log.push('submit');
      }
      await settle();
      const where = `seed ${seed}: ${log.join(' | ')}`;
      if (told && ((await store.listElements()) as unknown as Array<Record<string, unknown>>).some(e => e.story === told)) { told = ''; seen.made++; }
      if (strandContext(W)!.form === 'five') seen.five++;
      if (!told || field()) {
        expect(waits(), where).toBeNull();
        if (told) { expect(field()!.value, where).toBe(told); seen.field++; }
        continue;
      }
      expect(waits(), where).not.toBeNull();
      seen.waits++;
      if (r() < 0.3) {
        q<HTMLButtonElement>('[data-strand-key="story:go-on"]')!.click();
        log.push('go on');
        expect(field()?.value, where).toBe(told);
        seen.back++;
      }
    }
  }
  expect(Math.min(...Object.values(seen)), JSON.stringify(seen)).toBeGreaterThan(5);
}, 60_000 + SEEDS * 1_000);
