/**
 * Laying Locations out on a map by hand: what ends it, what it must not hold up, and that a name already in
 * the world is never made a second time by Enter. Found by an outside read.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import L from 'leaflet';
import { getState, patchSlice } from '../../src/core/state';
import { defaultRegistry } from '../../src/core/types';
import { setActiveStore } from '../../src/core/active-store';
import { installPlacementHintWatcher } from '../../src/tabs/right/map-placement-hint';
import { putLocationAt, togglePutting } from '../../src/tabs/right/map-put-location';
import { buildCanvasToolbar } from '../../src/tabs/right/map-tab-toolbar';
import { noteLayer, setLayerHidden, layerHidden } from '../../src/tabs/right/map-layer-switches';
import { startDrawing, cancelDrawing } from '../../src/tabs/right/zone-drawing';
import { mapTabCache } from '../../src/tabs/right/map-tab-cache';
import { pickElement } from '../../src/ui/element-picker-modal';
import { rescanNow } from '../../src/core/live-folder';
import { notePress, resetLastPointerForTests } from '../../src/core/last-pointer';

const A = 'w-a', B = 'w-b', M = '00000000-0000-4000-8000-0000000000a1';
const el = (n: number, type: string, x: Record<string, unknown> = {}) => ({ id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`, type, name: `${type}${n}`, ...x });
function world(id: string, elements: unknown[], ro = false) {
  patchSlice('registry', { ...defaultRegistry(), worlds: [A, B].map(w => ({ id: w, name: w, state: 'local-only', ...(ro ? { copy_of: 'x' } : {}) })) } as never);
  patchSlice('active', { worldId: id, meta: { id, name: id } } as never);
  patchSlice('data', { ...getState().data, loading: false, elements } as never);
}
const tabs = () => patchSlice('ui', { ...getState().ui, rightTabs: [{ kind: 'context' }, { kind: 'family' }, { kind: 'map', mapId: M, label: 'm', worldId: A }], rightActiveIndex: 2 } as never);
const toasts = { success: vi.fn(), info: vi.fn(), error: vi.fn() } as never;
const wait = (ms = 30) => new Promise(r => setTimeout(r, ms));
const type = (t: string) => { const s = document.querySelector<HTMLInputElement>('[data-role="picker-search"]')!; s.value = t; s.dispatchEvent(new Event('input', { bubbles: true })); return s; };
const enter = (s: HTMLElement, x: KeyboardEventInit = {}) => s.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, ...x }));
beforeAll(() => { installPlacementHintWatcher(); });
afterEach(() => { cancelDrawing(); mapTabCache.clear(); document.body.innerHTML = ''; setActiveStore(null); patchSlice('ui', { ...getState().ui, pinPlacement: null }); });

describe('armed', () => {
  it('another world ends it', () => {
    world(A, [el(1, 'location'), { id: M, type: 'map', name: 'm' }]); tabs(); togglePutting(M);
    expect(getState().ui.pinPlacement).not.toBeNull();
    patchSlice('data', { ...getState().data, elements: [] }); world(B, [el(2, 'location')]);
    expect(getState().ui.pinPlacement).toBeNull();
  });
  it('so does a copy of the world, which holds the same map', () => {
    const rows = [el(1, 'location'), { id: M, type: 'map', name: 'm' }];
    world(A, rows); tabs(); togglePutting(M); world(B, rows);
    expect(getState().ui.pinPlacement).toBeNull();
  });
  it('a view-only turn ends it, or the tab after it', () => {
    world(A, [{ id: M, type: 'map', name: 'm' }]); tabs(); togglePutting(M);
    world(A, [{ id: M, type: 'map', name: 'm' }], true);
    patchSlice('ui', { ...getState().ui, rightActiveIndex: 0 });
    expect(getState().ui.pinPlacement).toBeNull();
  });
  it('a map built anew while a named element waits for its press has the line again', () => {
    const rows = [el(1, 'location', { name: 'Skerrow' }), { id: M, type: 'map', name: 'm' }];
    world(A, rows); tabs();
    const canvas = () => { document.querySelector('.atlas-map-canvas-container')?.remove(); const c = document.createElement('div'); c.className = 'atlas-map-canvas-container'; document.body.append(c); };
    const line = () => document.querySelector('.atlas-map-placement-hint-text')?.textContent ?? null;
    canvas();
    patchSlice('ui', { ...getState().ui, pinPlacement: { elementId: el(1, 'x').id, worldId: A } } as never);
    expect(line()).toContain('Skerrow');
    canvas();
    expect(line()).toBeNull();
    patchSlice('data', { ...getState().data, elements: [...rows] } as never);
    expect(line()).toContain('Skerrow');
  });
  it('ended while its map is kept off the page: the line is gone from that map when it comes back', () => {
    world(A, [el(1, 'location'), { id: M, type: 'map', name: 'm' }]); tabs();
    const map = document.createElement('div'); map.className = 'atlas-map-canvas-container'; document.body.append(map);
    togglePutting(M);
    expect(map.querySelector('.atlas-map-placement-hint')).not.toBeNull();
    map.remove(); // another tab shows; the map is kept, off the page
    patchSlice('ui', { ...getState().ui, rightActiveIndex: 0 });
    expect(getState().ui.pinPlacement).toBeNull();
    document.body.append(map);
    expect(map.querySelector('.atlas-map-placement-hint')).toBeNull();
  });
  it('the folder is looked at while the map waits', async () => {
    world(A, [{ id: M, type: 'map', name: 'm' }]); tabs();
    const rescanDisk = vi.fn(async () => ({ changes: [] }));
    setActiveStore({ rescanDisk, listElements: async () => [], readWorldMeta: async () => ({}) } as never);
    togglePutting(M);
    const r = await rescanNow({ force: true });
    expect(r.skipped).toBeUndefined();
  });
});

function fakeStore(rows: any[]) {
  let n = 900;
  return { createElement: vi.fn(async (t: string, d: any) => { const e = { ...el(n++, t), ...d }; rows.push(e); return e; }), createPin: vi.fn(async (d: any) => { const e = { ...el(n++, 'pin'), ...d }; rows.push(e); return e; }), listElements: vi.fn(async () => [...rows]) };
}
describe('the question', () => {
  it('the name of one that is on the map already makes no second Location', async () => {
    const rows: any[] = [{ id: M, type: 'map', name: 'm' }, el(1, 'location', { name: 'Skerrow' }), el(2, 'location', { name: 'Keld' }), el(3, 'pin', { map_id: M, element_id: el(1, 'x').id, x: 1, y: 1 })];
    world(A, [...rows]); tabs(); const s = fakeStore(rows); setActiveStore(s as never);
    const entry = { mapId: M, worldId: A } as never;
    const p = putLocationAt(entry, { x: 5, y: 5 }, { width: 10, height: 10 }, toasts);
    await wait(); enter(type('Skerrow')); await Promise.race([p, wait(200)]);
    expect(rows.filter(r => r.type === 'location').map(r => r.name)).toEqual(['Skerrow', 'Keld']);
    expect(document.querySelector('.atlas-picker-empty')!.textContent).toBe('"Skerrow" is on this map already.');
    enter(type('Beck Side'), { isComposing: true }); await wait(); // a word still being composed
    expect(rows).toHaveLength(4);
    enter(type('Beck Side')); await p;
    expect(rows.slice(4).map(r => [r.type, r.name ?? r.element_id])).toEqual([['location', 'Beck Side'], ['pin', 'pin901']]);
    expect(rows[5].element_id).toBe(rows[4].id);
  });
  it('a finger is told with the first one how its Pin is moved, a mouse never; the rest are only heard', async () => {
    const said = vi.fn(), t = { ...(toasts as object), success: said } as never;
    const put = async (name: string) => { const p = putLocationAt({ mapId: M, worldId: A } as never, { x: 5, y: 5 }, { width: 10, height: 10 }, t); await wait(); enter(type(name)); await p; };
    for (const coarse of [true, false]) {
      vi.stubGlobal('matchMedia', () => ({ matches: coarse }));
      const rows: any[] = [{ id: M, type: 'map', name: 'm' }, el(1, 'location', { name: 'Skerrow' }), el(2, 'location', { name: 'Keld' })];
      world(A, [...rows]); tabs(); setActiveStore(fakeStore(rows) as never);
      togglePutting(M); await put('Beck Side'); await put('Keld Head'); togglePutting(M);
      togglePutting(M); await put('Mossdale'); togglePutting(M);
    }
    vi.unstubAllGlobals();
    const how = (name: string) => [`${name} is on the map. To move its Pin, hold it until a ring shows.`, 8_000];
    expect(said.mock.calls).toEqual([how('Beck Side'), how('Mossdale')]);
  });
  it('Enter on a part of a name that stands says what to press, once, till the next letter', async () => {
    const rows: any[] = [{ id: M, type: 'map', name: 'm' }, el(1, 'location', { name: 'Skerrow churchyard' })];
    world(A, [...rows]); tabs(); const s = fakeStore(rows); setActiveStore(s as never);
    void putLocationAt({ mapId: M, worldId: A } as never, { x: 5, y: 5 }, { width: 10, height: 10 }, toasts);
    await wait();
    const lines = () => [...document.querySelectorAll('.atlas-picker-empty')].map(e => e.textContent);
    enter(type('Skerrow church')); enter(type('Skerrow church')); enter(document.querySelector<HTMLElement>('[data-role="picker-search"]')!);
    expect(lines()).toEqual(['Press the one you mean, or New Location.']);
    expect(document.querySelectorAll('.atlas-picker-row')).toHaveLength(1);
    expect(s.createElement).not.toHaveBeenCalled();
    type('Skerrow churc');
    expect(lines()).toEqual([]);
    void pickElement({ title: 't' }); await wait();
    const search = [...document.querySelectorAll<HTMLInputElement>('[data-role="picker-search"]')].pop()!;
    search.value = 'yard'; search.dispatchEvent(new Event('input', { bubbles: true })); enter(search);
    expect(lines()).toEqual(['Press the one you mean.']); // a search that makes nothing names no such press
  });
  it('one left out is said also while others hold the name typed', async () => {
    const rows: any[] = [{ id: M, type: 'map', name: 'm' }, el(1, 'location', { name: 'Skerrow' }), el(2, 'location', { name: 'Skerrow mill' }), el(3, 'pin', { map_id: M, element_id: el(1, 'x').id, x: 1, y: 1 })];
    world(A, [...rows]); tabs(); setActiveStore(fakeStore(rows) as never);
    void putLocationAt({ mapId: M, worldId: A } as never, { x: 5, y: 5 }, { width: 10, height: 10 }, toasts);
    await wait(); enter(type('Skerrow'));
    expect(document.querySelector('.atlas-picker-list')!.textContent).toContain('"Skerrow" is on this map already.');
    expect([document.querySelectorAll('.atlas-picker-row').length, rows.length]).toEqual([1, 4]);
  });
  it('a map, or the Location picked, deleted by another program meanwhile takes no pin', async () => {
    for (const gone of ['map', 'location']) {
      const rows: any[] = [{ id: M, type: 'map', name: 'm' }, el(1, 'location', { name: 'Keld' })];
      world(A, [...rows]); tabs(); setActiveStore(fakeStore(rows) as never);
      const p = putLocationAt({ mapId: M, worldId: A } as never, { x: 5, y: 5 }, { width: 10, height: 10 }, toasts);
      await wait(); const s = type('Keld');
      rows.splice(rows.findIndex(r => r.type === gone), 1); patchSlice('data', { ...getState().data, elements: [...rows] } as never);
      enter(s); await p;
      expect([gone, rows.length]).toEqual([gone, 1]);
    }
    expect((toasts as any).info).toHaveBeenCalledTimes(2);
  });
  it('whole name past the 200 drawn', async () => {
    world(A, [...Array.from({ length: 250 }, (_, i) => el(i + 10, 'location', { name: `Inn ${i} of Keld` })), el(1, 'location', { name: 'Keld' })]);
    let got: any = 'open'; void pickElement({ restrictToType: 'location' }).then(e => { got = e?.name ?? null; });
    await wait(); enter(type('keld')); await wait();
    expect(got).toBe('Keld');
  });
});

describe('one Location left', () => {
  const MAP = { id: M, type: 'map', name: 'm' };
  const BELL = el(1, 'location', { name: 'The Drowned Bell' }), KELD = el(2, 'location', { name: 'Keld' });
  const pinOf = (n: number, of: { id: string }) => el(n, 'pin', { map_id: M, element_id: of.id, x: 1, y: 1 });
  const TODAY = ['Click where a Location stands', 'Done'], BELLS = ['Click where The Drowned Bell stands', 'Another one', 'Done'];
  const line = (): (string | null)[] | null => {
    const hint = document.querySelector('.atlas-map-placement-hint');
    return hint && [hint.querySelector('.atlas-map-placement-hint-text')!.textContent, ...[...hint.querySelectorAll('button:not([hidden])')].map(b => b.textContent)];
  };
  const press = () => putLocationAt({ mapId: M, worldId: A } as never, { x: 5, y: 5 }, { width: 10, height: 10 }, toasts);
  const asking = () => document.querySelector('[data-role="picker-search"]') !== null;
  const anotherOne = () => document.querySelector<HTMLButtonElement>('[data-action="another-one"]')!;
  /** The rows as the store and the page hold them; `now` changes the page's alone, as a read of the folder does. */
  const arm = (rows: any[]) => {
    const canvas = document.createElement('div'); canvas.className = 'atlas-map-canvas-container'; document.body.append(canvas);
    notePress('mouse');
    world(A, [...rows]); tabs(); const s = fakeStore(rows); setActiveStore(s as never); togglePutting(M);
    return s;
  };
  const now = (elements: unknown[]) => patchSlice('data', { ...getState().data, elements } as never);
  const pins = (s: ReturnType<typeof fakeStore>) => s.createPin.mock.calls.map(c => c[0].element_id);
  afterEach(() => resetLastPointerForTests());

  it('the line names it, and a press puts it there without a question; with that the laying out is over', async () => {
    const s = arm([MAP, BELL, KELD, pinOf(3, KELD)]);
    expect(line()).toEqual(BELLS);
    // A second press while the first is written is none.
    await Promise.all([press(), press()]);
    expect([pins(s), asking()]).toEqual([[BELL.id], false]);
    expect([line(), getState().ui.pinPlacement]).toEqual([null, null]);
  });
  it('the second press of a quick two finds the map still waiting, and does nothing', async () => {
    const s = arm([MAP, BELL]);
    const first = press();
    await vi.waitFor(() => expect(pins(s)).toHaveLength(1));
    await wait(100); // the Pin is written, and the world read again
    expect(getState().ui.pinPlacement).not.toBeNull();
    await press();
    expect([pins(s).length, asking()]).toEqual([1, false]);
    await first;
    expect(getState().ui.pinPlacement).toBeNull();
  });
  it('Another one, pressed while the last one is being put down, keeps the map waiting', async () => {
    arm([MAP, BELL]);
    const first = press();
    anotherOne().click();
    await first;
    expect(line()).toEqual(TODAY);
  });
  it('a finger taps where it stands', () => {
    arm([MAP, BELL]); togglePutting(M); notePress('touch'); togglePutting(M);
    expect(line()![0]).toBe('Tap where The Drowned Bell stands');
  });
  it('Another one: the line is the plain one again, and the press asks; armed anew, it is named again', async () => {
    const s = arm([MAP, BELL]);
    anotherOne().focus(); anotherOne().click();
    expect(line()).toEqual(TODAY);
    expect(document.activeElement!.textContent).toBe('Done');
    const p = press(); await wait();
    expect([asking(), pins(s)]).toEqual([true, []]);
    enter(type('Beck Side')); await p;
    expect(pins(s)).toHaveLength(1);
    expect(line()).toEqual(TODAY); // still for another one
    togglePutting(M); togglePutting(M);
    expect(line()).toEqual(BELLS);
  });
  it('none, or two and more: nothing is named, and the press asks', async () => {
    for (const rows of [[MAP], [MAP, BELL, pinOf(3, BELL)], [MAP, BELL, KELD]]) {
      document.body.innerHTML = ''; patchSlice('ui', { ...getState().ui, pinPlacement: null });
      const s = arm(rows);
      expect(line()).toEqual(TODAY);
      void press();
      await vi.waitFor(() => expect(document.querySelector('[data-modal]')).not.toBeNull());
      expect(pins(s)).toEqual([]);
    }
  });
  it('one whose own area is drawn on this map stands there already: it is neither named nor offered, and its name makes no second', async () => {
    const SHORE = el(20, 'zone'), HILL = el(21, 'location', { name: 'The mill hill', zone: SHORE.id });
    const mark = (n: number, map: string) => el(n, 'marker', { zone: SHORE.id, map_id: map, x: n, y: 1 });
    const s = arm([MAP, HILL, SHORE, mark(22, M), mark(23, M), mark(24, M)]);
    expect(line()).toEqual(TODAY);
    const p = press(); await wait();
    expect(document.querySelector('.atlas-picker-empty')!.textContent).toBe('Every Location is on this map already. Type a new name.');
    enter(type('The mill hill')); await wait();
    expect(pins(s)).toEqual([]);
    const typed = type('The bakery');
    expect(document.querySelector('.atlas-picker-empty')!.textContent).toBe('“The bakery” is a new name here. Press New Location to use it.');
    enter(typed); await p;
    expect(pins(s)).toHaveLength(1);
    // Drawn on another map it is still to be put on this one; and with two left the drawn one isn't among them.
    now([MAP, HILL, SHORE, mark(22, 'elsewhere')]); togglePutting(M); togglePutting(M);
    expect(line()![0]).toBe('Click where The mill hill stands');
    now([MAP, HILL, SHORE, mark(22, M), BELL]);
    expect(line()).toEqual(BELLS);
    // An area two of them have is no one's own.
    now([MAP, HILL, SHORE, mark(22, M), { ...KELD, zone: SHORE.id }, pinOf(3, KELD)]);
    expect(line()![0]).toBe('Click where The mill hill stands');
  });
  it('the line follows the world while the map waits, and keeps the focus on its press: a second one comes, it goes, the named one is renamed, put or deleted', () => {
    arm([MAP, BELL]);
    const done = [...document.querySelectorAll('button')].pop()!; done.focus();
    now([MAP, BELL, KELD]); expect(line()).toEqual(TODAY);
    now([MAP, KELD]); expect(line()).toEqual(['Click where Keld stands', 'Another one', 'Done']);
    now([MAP, { ...KELD, name: 'Keld Head' }]); expect(line()![0]).toBe('Click where Keld Head stands');
    expect(document.activeElement).toBe(done);
    now([MAP, KELD, pinOf(3, KELD)]); expect(line()).toEqual(TODAY);
    now([MAP]); expect(line()).toEqual(TODAY);
    // A Pin of it on another map leaves it to put on this one.
    now([MAP, KELD, { ...pinOf(3, KELD), map_id: 'elsewhere' }]); expect(line()).toEqual(['Click where Keld stands', 'Another one', 'Done']);
  });
  it('the press reads afresh: what came since the line was drawn decides, whatever the line had time to say', async () => {
    const s = arm([MAP, BELL]);
    expect(line()).toEqual(BELLS);
    getState().data.elements.push(KELD as never); // nobody was told
    expect(line()).toEqual(BELLS);
    void press(); await wait();
    expect([asking(), pins(s)]).toEqual([true, []]);
  });
  it('while the line says that the map ends here, a change of the world leaves the press that makes it larger its words', () => {
    arm([MAP, BELL]);
    const done = document.querySelector('.atlas-map-placement-hint-cancel')!;
    const grow = document.createElement('button'); grow.className = 'atlas-map-placement-hint-cancel'; grow.textContent = 'Make it taller';
    document.querySelector('.atlas-map-placement-hint-text')!.after(grow);
    now([MAP, BELL, KELD]);
    expect([grow.textContent, done.textContent]).toEqual(['Make it taller', 'Done']);
  });
  it('a name with markup in it is only a name', () => {
    arm([MAP, el(1, 'location', { name: '<b>Bell</b>' })]);
    expect([line()![0], document.querySelector('.atlas-map-placement-hint b')]).toEqual(['Click where <b>Bell</b> stands', null]);
  });
});

describe('the eyes', () => {
  function map() {
    const div = document.createElement('div'); document.body.append(div);
    const lMap = L.map(div, { crs: L.CRS.Simple }).setView([0, 0], 0);
    const pins = vi.fn(), zones = vi.fn(); const wrapper = document.createElement('div'); document.body.append(wrapper);
    const refs = buildCanvasToolbar(); wrapper.append(refs.root);
    const entry = { mapId: M, worldId: A, wrapper, toolbar: refs.root, container: div, manager: { getMap: () => lMap, setPinsLayerVisible: pins, getConfig: () => ({ canvasHeight: 100 }) }, zoneOverlay: { setLayerVisible: zones } } as any;
    mapTabCache.set(M, entry); return { entry, pins, zones, refs };
  }
  it('hidden, then a zone is drawn and dropped: Show them still shows them', () => {
    world(A, [{ id: M, type: 'map', name: 'm' }]); const m = map();
    noteLayer(m.entry, 'pins', 2); setLayerHidden(m.entry, 'pins', true);
    startDrawing(m.entry, 'polygon', toasts); cancelDrawing();
    expect(m.entry.container.querySelector('.atlas-map-hidden-line')).not.toBeNull();
    const state = [layerHidden(m.entry, 'pins')];
    m.entry.container.querySelector('[data-action="show-hidden"]').click();
    expect([state, m.pins.mock.lastCall, m.entry.container.querySelector('.atlas-map-hidden-line')]).toEqual([[true], [true], null]);
  });
  it('a zone drawn while the map waits ends the waiting', () => {
    world(A, [{ id: M, type: 'map', name: 'm' }]); tabs(); const m = map(); togglePutting(M);
    startDrawing(m.entry, 'polygon', toasts);
    expect([getState().ui.pinPlacement, m.refs.putLocationBtn.getAttribute('aria-pressed'), m.refs.putLocationBtn.classList.contains('is-active')]).toEqual([null, 'false', false]);
  });
});
