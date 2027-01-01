/**
 * Who was in it over a random walk (1.155.0), from fixed seeds: ticks, lines written, picks and Cancel, redraws, another world,
 * while a colleague writes, somebody is deleted, the world grows past twelve and the strand's Character changes. At
 * each press: everybody somebody ticked who is still there is in it, nobody is who was neither ticked nor there, and
 * nobody is gone who was not taken out. And the story made holds what was written, whatever happened on the way, Escape too.
 */
import { afterEach, beforeEach, expect, it } from 'vitest';
import { patchSlice } from '../../src/core/state';
import { setActiveStore } from '../../src/core/active-store';
import { linkIdsOf } from '../../src/core/link-ids';
import { defaultRegistry, type Element, type WorldMeta, type WorldRegistryEntry } from '../../src/core/types';
import { buildStrandPanel, resetStrandTabForTests, settleStrandFocus } from '../../src/middle/home-strand';
import { MockFolderStore } from '../fixtures/mock-folder-store';

const [W, W2] = ['w-walk', 'w-walk-other'];
const id = (kind: string, n: number) => `0192a000-0000-7000-8000-0000000${kind}${String(n).padStart(4, '0')}`;
const P = (n: number) => id('d', n);
const S = id('a', 1);
let store: MockFolderStore;
let host: HTMLElement;

const put = (type: string, eid: string, name: string, x: object = {}) => store.createElementVerbatim(type as never, { id: eid, type, name, ...x } as unknown as Element);
const refresh = async (w = W): Promise<void> => {
  patchSlice('active', { worldId: w, meta: await store.readWorldMeta() } as never);
  patchSlice('data', { elements: await store.listElements(), loading: false } as never);
};
const draw = (): void => { host.innerHTML = ''; host.appendChild(buildStrandPanel(W, { alone: false, redraw: draw })); settleStrandFocus(host, null); };
const settle = async (): Promise<void> => { for (let i = 0; i < 12; i++) await new Promise(r => setTimeout(r, 0)); };
const q = <T extends HTMLElement = HTMLElement>(s: string): T | null => host.querySelector<T>(s);
const strand = (character: string) => store.writeWorldMeta({ x_strand: { character, location: null } } as unknown as Partial<WorldMeta>);
const body = async (eid: string) => (await store.getElement(eid)) as unknown as Record<string, unknown> | null;

function up(): void {
  store = new MockFolderStore();
  let minute = 0;
  store.setClock(() => new Date(Date.UTC(2026, 11, 30, 10, minute++)).toISOString());
  setActiveStore(store as never);
  host = document.createElement('div');
  document.body.appendChild(host);
  patchSlice('registry', { ...defaultRegistry(), worlds: [W, W2].map(w => ({ id: w, name: w, state: 'local-only' }) as WorldRegistryEntry) });
}
async function down(): Promise<void> {
  await settle();
  resetStrandTabForTests();
  setActiveStore(null);
  document.body.innerHTML = '';
  sessionStorage.clear();
  patchSlice('active', null);
  patchSlice('registry', defaultRegistry());
  patchSlice('data', { elements: [] } as never);
}
beforeEach(up);
afterEach(down);

/** More of them for a longer look: WALK_SEEDS=400. */
const SEEDS = Number(process.env.WALK_SEEDS) || 36;

/** The same numbers for the same seed, everywhere. */
const rng = (seed: number) => (): number => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

/** What somebody means, by the Character: how the row or the line stood, and what they left it at. The same again is nothing meant. */
type Meant = Map<string, { was: boolean; on: boolean; line?: string }>;

it('nobody ticked is missing, nobody is in it unasked, and nobody is lost', async () => {
  const bad = new Map<string, string>();
  const seen = { made: 0, used: 0, large: 0, moved: 0, told: 0 };
  for (let seed = 1; seed <= SEEDS; seed++) {
    await down();
    up();
    const r = rng(seed);
    const n = (k: number): number => Math.floor(r() * k);
    const log: string[] = [];
    const wrong = (what: string): void => { if (!bad.has(what)) bad.set(what, `seed ${seed}: ${log.join(' | ')}`); };
    const count = 3 + n(6);
    for (let i = 0; i < count; i++) await put('character', P(i), `P${i}`);
    const some = () => Array.from({ length: count }, (_, i) => P(i)).filter(() => r() < 0.4);
    await put('narrative', S, 'Scene', { characters: some(), ...(r() < 0.3 ? { narrator: P(n(count)) } : {}), ...(r() < 0.4 ? { protagonist: P(n(count)) } : {}) });
    let me = P(0);
    await strand(me);
    const again = async (): Promise<void> => { await refresh(); draw(); };
    await again();
    let made: Meant = new Map();
    let used: Meant = new Map();
    let grown = false;
    let told = '';
    const picked = (): boolean => !!q('[data-role="strand-picked"]');
    const side = (): Meant => (picked() ? used : made);
    for (let step = 0; step < 24; step++) {
      const op = n(14);
      if (op <= 3) {
        const rows = [...host.querySelectorAll<HTMLInputElement>('[data-who]')];
        if (rows.length === 0) continue;
        const row = rows[n(rows.length)];
        const who = row.getAttribute('data-who')!;
        const [shown, before] = [row.checked, side().get(who)];
        row.click();
        side().set(who, before && !before.line && before.on !== before.was ? { was: before.was, on: !shown } : { was: shown, on: !shown });
        log.push(`${shown ? 'untick' : 'tick'} ${who.slice(-1)}`);
      } else if (op === 4) {
        const line = q<HTMLInputElement>('[data-tie="part"], [data-tie="involved"]');
        if (!line) continue;
        const shown = line.checked;
        line.click();
        side().set(me, { was: shown, on: !shown, line: 'part' });
        log.push(`${shown ? 'untick' : 'tick'} own ${me.slice(-1)}`);
      } else if (op === 5) { await again(); log.push('redraw'); }
      else if (op === 6 && !picked()) {
        const text = q<HTMLTextAreaElement>('[data-field="text"]')!;
        if (text.value !== told) wrong('a line lost');
        text.value = told += `Line ${step}.\n`;
        text.dispatchEvent(new Event('input', { bubbles: true }));
        if (r() < 0.5) text.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
        log.push('write');
      }
      else if (op === 7) {
        if (picked()) { q('[data-strand-key="card:opener:unpick"]')!.click(); log.push('cancel'); }
        else if (q('[data-role="strand-have"] button')) { q('[data-role="strand-have"] button')!.click(); used = new Map(); log.push('pick'); }
      } else if (op === 8) {
        const now = await body(S);
        const who = P(n(count));
        const list = linkIdsOf(now!.characters);
        await store.updateElement(S, { characters: list.includes(who) ? list.filter(x => x !== who) : [...list, who] } as Partial<Element>);
        log.push(`colleague ${list.includes(who) ? '-' : '+'}${who.slice(-1)}`);
        if (r() < 0.6) await again();
      } else if (op === 9 && r() < 0.3) {
        const who = P(1 + n(count - 1));
        if (who !== me && await body(who)) { await store.deleteElement(who); log.push(`delete ${who.slice(-1)}`); if (r() < 0.5) await again(); }
      } else if (op === 10 && r() < 0.5) { await refresh(W2); await again(); log.push('world'); }
      else if (op === 11 && !grown) { for (let i = 0; i < 12; i++) await put('object', id('e', i), `T${i}`); grown = true; await again(); log.push('grown'); }
      else if (op === 12) {
        const next = P(n(count));
        if (next !== me && await body(next)) { me = next; seen.moved++; await strand(me); await again(); log.push(`strand ${me.slice(-1)}`); }
      } else if (op === 13 && r() < 0.6) {
        await again();
        const using = picked();
        const meant = side();
        const was = using ? (await body(S))! : null;
        if (!using) { const f = q<HTMLInputElement>('[data-field="name"]')!; f.value = 'New'; f.dispatchEvent(new Event('input', { bubbles: true })); }
        q<HTMLFormElement>('[data-role="strand-card"]')!.requestSubmit();
        q('[data-strand-key="opener:confirm"]')?.click();
        await settle();
        log.push(using ? 'use' : 'create');
        const all = (await store.listElements()) as unknown as Array<Record<string, unknown>>;
        const now = using ? all.find(e => e.id === S) : all.find(e => e.name === 'New');
        if (!now) { wrong('nothing written'); break; }
        seen[using ? 'used' : 'made']++;
        if (grown) seen.large++;
        if (!using && (now.story ?? '') !== told) wrong('another story than was written');
        if (!using && told) seen.told++;
        const here = new Set(all.map(e => e.id));
        const list = linkIdsOf(now.characters);
        const inIt = new Set([...list, ...linkIdsOf(now.protagonist), ...linkIdsOf(now.narrator)]);
        const before = new Set(was ? [...linkIdsOf(was.characters), ...linkIdsOf(was.protagonist), ...linkIdsOf(was.narrator)] : []);
        const means = (who: string): boolean | null => { const m = meant.get(who); return m && m.on !== m.was ? m.on : null; };
        for (const who of meant.keys()) if (here.has(who)) {
          if (means(who) === true && !inIt.has(who)) wrong(`${log[log.length - 1]}: ticked and missing`);
          if (means(who) === false && who !== me && list.includes(who)) wrong(`${log[log.length - 1]}: taken out and still in it`);
        }
        for (const who of inIt) if (who !== me && !before.has(who) && means(who) !== true) wrong(`${log[log.length - 1]}: in it unasked`);
        for (const who of before) if (who !== me && here.has(who) && !inIt.has(who) && means(who) !== false) wrong(`${log[log.length - 1]}: lost`);
        if (new Set(list).size !== list.length) wrong('twice');
        const box = q('[data-role="strand-box-who"]')?.textContent ?? '';
        for (const who of meant.keys()) if (means(who) === true && who !== me && here.has(who) && !box.includes(`P${Number(who.slice(-4))}`) && !box.includes('more')) wrong('the box leaves out somebody ticked');
        break;
      }
    }
  }
  expect([...bad].map(([what, how]) => `${what} (${how})`)).toEqual([]);
  expect(Math.min(...Object.values(seen))).toBeGreaterThan(1);
}, 60_000 + SEEDS * 1_000);
