/**
 * The bar after something came onto a map: what is there now, and what may come next (DESIGN_MAPS.md §3.9). It stands
 * where the drawing strip stood, one at a time with it and with a placement's line, and it goes with the next thing
 * done on the map, or when the map is left. Moving and zooming the map is looking at it, not doing.
 *
 * Where the world's strand holds a Location that is on no map yet, the bar begins with it: **Put The inn on it** arms
 * the placement every Pin has (`ui.pinPlacement`), **It is The inn** gives the Location the area just drawn as its
 * Zone. Neither is done by itself.
 */
import { getState, patchSlice, subscribe } from '../../core/state';
import { getActiveStore } from '../../core/active-store';
import { inText } from '../../core/bidi';
import { markEscapeOwned } from '../../core/escape-mark';
import { linkIdOf } from '../../core/guide';
import { mayChange } from '../../core/may-change';
import { isOnSomeMap } from '../../core/on-map';
import { strandView } from '../../core/strand';
import { nameOrUnnamed } from '../../core/type-words';
import type { Element } from '../../core/types';
import { worldIsViewOnly } from '../../core/view-only';
import { isKeptHere, refreshElementsAfterWrite } from '../../sync/sync-attach';
import { showProblem } from '../../ui/problem-fixes';
import { sayQuietly } from '../../ui/say-quietly';
import type { ToastManager } from '../../ui/toast-manager';
import { barSlotOf } from './map-bar-slot';
import { mapShows, whenMapLeft } from './map-left';
import { openOnMap } from './map-open';
import { mapTabCache, type MapTabCacheEntry } from './map-tab-cache';
import { getActiveDraft, startDrawing } from './zone-drawing';
import type { DrawMode } from './zone-stroke';

/** What the bar stands for. */
export interface BarFacts {
  says: string;
  /** The element behind "Open its page". */
  page: string;
  /** The area just drawn, for "It is …", under the name it was kept with. */
  area: { id: string; name: string } | null;
  /** How Draw more begins: as the last one was drawn. */
  draw: { mode: DrawMode; trace: boolean };
}

export type BarAct = 'put' | 'is' | 'draw' | 'page';

/** As the search of what to put on a map compares them (`element-picker-modal.ts`). */
const sameName = (a: string, b: string): boolean => a.trim() !== '' && a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * The bar's acts in their order, and which of them a narrow one keeps in sight: the first and Draw more, the rest
 * behind ⋯. Two acts are no list, so both stand. An area kept under the Location's own name is that Location: "It is"
 * comes first then, and to put it on itself is the odd one.
 */
export function barActs(f: Pick<BarFacts, 'area'>, location: { zoneless: boolean; name: string } | null, narrow: boolean): { shown: BarAct[]; behind: BarAct[] } {
  const onto: BarAct[] = !location ? [] : !f.area || !location.zoneless ? ['put'] : sameName(f.area.name, location.name) ? ['is', 'put'] : ['put', 'is'];
  const all: BarAct[] = [...onto, 'draw', 'page'];
  if (!narrow || all.length <= 2) return { shown: all, behind: [] };
  const shown = all.filter((a, i) => i === 0 || a === 'draw');
  return { shown, behind: all.filter(a => !shown.includes(a)) };
}

/** The strand's Location, where it is on no map and this person may change it. */
export function locationToPut(worldId: string): { el: Element; name: string; zoneless: boolean } | null {
  const s = getState();
  const entry = s.registry.worlds.find(w => w.id === worldId);
  if (s.active?.worldId !== worldId || worldIsViewOnly() || entry?.demo === true) return null;
  const id = strandView(s.active.meta, s.data.elements, e => isKeptHere(worldId, e)).location?.id;
  const el = id ? s.data.elements.find(e => e.id === id) : undefined;
  if (!el || !mayChange(entry, el) || isOnSomeMap(el.id, s.data.elements)) return null;
  return { el, name: el.name ?? '', zoneless: linkIdOf((el as unknown as Record<string, unknown>).zone) === null };
}

export const onTheMap = (name: string): string => `${inText(name)} is on the map.`;

/** Under this width the bar has two rows. */
const NARROW_PX = 520;

let bar: { entry: MapTabCacheEntry; root: HTMLElement; offs: Array<() => void> } | null = null;

export function closeMapBar(): void {
  const b = bar;
  bar = null;
  b?.offs.forEach(off => off());
  b?.root.remove();
}

/** The bar for a shape just kept. `shore`: it was asked for as one ("Draw its map"). */
export function showKeptBar(entry: MapTabCacheEntry, toasts: ToastManager, k: { zoneId: string; name: string; mode: DrawMode; trace: boolean; shore: boolean; focus: boolean }): void {
  showMapBar(entry, toasts, {
    says: k.shore ? 'The shore is on the map.' : onTheMap(k.name),
    page: k.zoneId, area: k.mode === 'polygon' ? { id: k.zoneId, name: k.name } : null, draw: { mode: k.mode, trace: k.trace },
  }, k.focus);
}

/** `focus`: the press that brought it held the focus, so the bar takes it on. */
export function showMapBar(entry: MapTabCacheEntry, toasts: ToastManager, f: BarFacts, focus = false): void {
  closeMapBar();
  // Its tab closed meanwhile, somebody draws there again, or a placement has the one line there is room for.
  if (mapTabCache.get(entry.mapId) !== entry || getActiveDraft()?.mapId === entry.mapId || getState().ui.pinPlacement) return;
  const slot = barSlotOf(entry);
  const root = document.createElement('div');
  root.className = 'atlas-map-bar';
  root.setAttribute('data-role', 'map-bar');
  const says = document.createElement('p');
  says.className = 'atlas-map-bar-says';
  says.textContent = f.says;
  const acts = document.createElement('div');
  acts.className = 'atlas-map-bar-acts';
  const x = button('', 'close', closeMapBar);
  x.classList.add('atlas-map-bar-x');
  x.setAttribute('aria-label', 'Close');
  x.innerHTML = '<span class="material-symbols-outlined" aria-hidden="true">close</span>';
  root.append(says, acts, x);

  let narrow: boolean | null = null;
  const draw = (): void => {
    const now = slot.clientWidth > 0 && slot.clientWidth < NARROW_PX;
    if (now === narrow) return;
    narrow = now;
    root.classList.toggle('is-narrow', now);
    fillActs(acts, entry, toasts, f, now);
  };
  draw();
  slot.appendChild(root);
  // Heard from the page's own polite region: one that comes in with its words already in it is read by nobody.
  sayQuietly(f.says);

  let downAt: { x: number; y: number } | null = null;
  const down = (e: PointerEvent): void => { downAt = { x: e.clientX, y: e.clientY }; };
  const click = (e: MouseEvent): void => {
    if ((e.target as HTMLElement | null)?.closest('.leaflet-control')) return;
    if (downAt && Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y) > 8) return; // the map was moved
    closeMapBar();
  };
  entry.container.addEventListener('pointerdown', down, true);
  entry.container.addEventListener('click', click, true);
  window.addEventListener('resize', draw);
  bar = {
    entry, root, offs: [
      () => entry.container.removeEventListener('pointerdown', down, true),
      () => entry.container.removeEventListener('click', click, true),
      () => window.removeEventListener('resize', draw),
      whenMapLeft(entry.mapId, entry.worldId, closeMapBar),
      // A placement armed elsewhere has a line of its own, and there is never a second.
      subscribe(() => { if (getState().ui.pinPlacement) closeMapBar(); }),
    ],
  };
  if (focus) acts.querySelector('button')?.focus({ preventScroll: true });
}

function button(label: string, act: string, run: () => void): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'atlas-map-bar-btn';
  b.setAttribute('data-act', act);
  b.textContent = label;
  b.addEventListener('click', run);
  return b;
}

function fillActs(into: HTMLElement, entry: MapTabCacheEntry, toasts: ToastManager, f: BarFacts, narrow: boolean): void {
  const loc = locationToPut(entry.worldId);
  const name = loc ? inText(nameOrUnnamed(loc.el)) : '';
  const { shown, behind } = barActs(f, loc, narrow);
  const make: Record<BarAct, () => HTMLButtonElement> = {
    put: () => button(`Put ${name} on it`, 'put', () => { if (loc) putOnMap(entry, toasts, f, loc.el.id); }),
    is: () => button(`It is ${name}`, 'is', () => { if (loc && f.area) void giveZone(entry, toasts, f, loc.el.id, f.area.id); }),
    draw: () => button('Draw more', 'draw', () => { closeMapBar(); startDrawing(entry, f.draw.mode, toasts, { trace: f.draw.trace }); }),
    page: () => button('Open its page', 'page', () => { closeMapBar(); openOnMap(f.page); }),
  };
  into.replaceChildren(...shown.map(a => make[a]()));
  into.firstElementChild?.classList.add('is-first');
  if (behind.length === 0) return;
  const list = document.createElement('div');
  list.className = 'atlas-map-bar-rest';
  list.id = 'atlas-map-bar-rest';
  list.hidden = true;
  list.append(...behind.map(a => make[a]()));
  const more = button('', 'rest', () => open(list.hidden));
  more.classList.add('atlas-map-bar-more');
  more.innerHTML = '<span class="material-symbols-outlined" aria-hidden="true">more_horiz</span>';
  more.setAttribute('aria-label', 'More');
  more.setAttribute('aria-controls', list.id);
  const open = (yes: boolean): void => { list.hidden = !yes; more.setAttribute('aria-expanded', String(yes)); };
  open(false);
  list.addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    markEscapeOwned(e);
    open(false);
    more.focus({ preventScroll: true });
  });
  into.append(more, list);
}

// ---- Put The inn on it ----

/** The placement this bar armed, and the bar to come back to where it is let go. */
let waiting: { placement: { elementId: string }; entry: MapTabCacheEntry; toasts: ToastManager; back: BarFacts; offs: Array<() => void> } | null = null;

function stopWaiting(): typeof waiting {
  const w = waiting;
  waiting = null;
  w?.offs.forEach(off => off());
  return w;
}

function putOnMap(entry: MapTabCacheEntry, toasts: ToastManager, back: BarFacts, id: string): void {
  closeMapBar();
  stopWaiting();
  const placement = { elementId: id };
  patchSlice('ui', { ...getState().ui, pinPlacement: placement });
  const letGo = (): void => { if (getState().ui.pinPlacement === placement) patchSlice('ui', { ...getState().ui, pinPlacement: null }); };
  // Armed, a folder world notices no edit from outside, so it is let go with the map and with the window (as "Pin it
  // on a map" is). Let go without a press on the map, the bar that offered it stands again.
  const over = subscribe(() => {
    if (getState().ui.pinPlacement === placement) return;
    over();
    setTimeout(() => {
      if (waiting?.placement !== placement) return;
      const w = stopWaiting()!;
      if (!getState().ui.pinPlacement && mapShows(entry.mapId, entry.worldId)) showMapBar(w.entry, w.toasts, w.back);
    }, 0);
  });
  window.addEventListener('blur', letGo);
  waiting = { placement, entry, toasts, back, offs: [over, whenMapLeft(entry.mapId, entry.worldId, letGo), () => window.removeEventListener('blur', letGo)] };
}

/** A Pin was put down for `placement`. True: this bar asked for it and says so itself, so no toast does. */
export function placedFromBar(placement: { elementId: string }): boolean {
  if (waiting?.placement !== placement) return false;
  const w = stopWaiting()!;
  showPlaced(w.entry, w.toasts, w.back, placement.elementId);
  return true;
}

function showPlaced(entry: MapTabCacheEntry, toasts: ToastManager, back: BarFacts, id: string): void {
  const el = getState().data.elements.find(e => e.id === id);
  showMapBar(entry, toasts, { says: onTheMap(el ? nameOrUnnamed(el, { start: true }) : 'It'), page: id, area: null, draw: back.draw });
}

// ---- It is The inn ----

async function giveZone(entry: MapTabCacheEntry, toasts: ToastManager, back: BarFacts, id: string, zoneId: string): Promise<void> {
  const root = bar?.root;
  const store = getActiveStore();
  if (!store || !root || root.getAttribute('aria-busy') === 'true') return;
  root.setAttribute('aria-busy', 'true');
  for (const b of root.querySelectorAll('button')) b.disabled = true;
  try {
    // Read again inside the write: a Zone it was given meanwhile, by another program or a sync, stays its Zone.
    const now = await store.updateElementWith(id, el =>
      (linkIdOf((el as unknown as Record<string, unknown>).zone) === null ? { zone: zoneId } as Partial<Element> : null));
    if (!(await refreshElementsAfterWrite(store)) || bar?.root !== root) return;
    if (linkIdOf((now as unknown as Record<string, unknown> | null)?.zone) === zoneId) showPlaced(entry, toasts, back, id);
    else showMapBar(entry, toasts, back);
  } catch (err) {
    showProblem(err, { doing: 'giving the Location its Zone', toasts });
    if (bar?.root === root) showMapBar(entry, toasts, back);
  }
}
