/**
 * The bar after something came onto a map: what is there now, and what may come next (DESIGN_MAPS.md §3.9). It stands
 * where the drawing strip stood, one at a time with it and with a placement's line, and it goes with the next thing
 * done on the map, or when the map is left. Moving and zooming the map is looking at it, not doing.
 *
 * Where the world's strand holds a Location that is on no map yet, the bar begins with it: **Put The inn on it** arms
 * the placement every Pin has (`ui.pinPlacement`), **It is The inn** gives the Location the area just drawn as its
 * Zone. Neither is done by itself.
 *
 * Where its words end with an area, on a Map with no picture, style or colour, it offers the **sea** round it (§3.11).
 *
 * Where a Location's Pin lies inside an area, the bar asks one thing more, once for that area: "What is The island?"
 * (§3.10). Its two answers stand alone until one is pressed, or the bar goes; then the bar's own acts are back.
 */
import { getState, patchSlice, subscribe } from '../../core/state';
import { getActiveStore, patchElementsFrom } from '../../core/active-store';
import { sameName } from '../../core/area-question';
import { inText } from '../../core/bidi';
import { markEscapeOwned } from '../../core/escape-mark';
import { linkIdOf } from '../../core/guide';
import { mayChange } from '../../core/may-change';
import { isOnSomeMap } from '../../core/on-map';
import { strandView } from '../../core/strand';
import { nameOrUnnamed } from '../../core/type-words';
import type { Element, WorldMap } from '../../core/types';
import { worldIsViewOnly } from '../../core/view-only';
import { isKeptHere, refreshElementsAfterWrite } from '../../sync/sync-attach';
import { isTourFlagActive } from '../../tour/tour-flag';
import { afterPress } from '../../ui/press';
import { showProblem } from '../../ui/problem-fixes';
import { sayQuietly } from '../../ui/say-quietly';
import type { ToastManager } from '../../ui/toast-manager';
import { askedOn, holdArea, makeSomewhere, onlyAnArea, type AreaAsked } from './map-area-question';
import { barSlotOf } from './map-bar-slot';
import { layoutUnderlayFor } from './layout-underlay';
import { mapShows, whenMapLeft } from './map-left';
import { openOnMap } from './map-open';
import { isSeaColour, mayTakeSea, SEA_COLOUR } from './map-sea';
import { mapTabCache, type MapTabCacheEntry } from './map-tab-cache';
import { getActiveDraft, isGivenZoneName, startDrawing } from './zone-drawing';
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
  /** What is asked of an area with a Location in it, in the place of the acts. */
  asks?: AreaAsked | null;
  /** The words end with an area, so the sea is offered round it; `made`: by a press in this bar, which may take it back. */
  sea?: { made: boolean };
}

export type BarAct = 'put' | 'is' | 'draw' | 'sea' | 'page';

/**
 * The bar's acts in their order, and which of them a narrow one keeps in sight: the first, the sea and Draw more, the
 * rest behind ⋯. Two acts are no list, so both stand. An area kept under the Location's own name is that Location:
 * "It is" comes first then, and to put it on itself is the odd one.
 */
export function barActs(f: Pick<BarFacts, 'area'>, location: { zoneless: boolean; name: string } | null, narrow: boolean, sea = false): { shown: BarAct[]; behind: BarAct[] } {
  const onto: BarAct[] = !location ? [] : !f.area || !location.zoneless ? ['put'] : sameName(f.area.name, location.name) ? ['is', 'put'] : ['put', 'is'];
  const water: BarAct[] = sea ? ['sea'] : [];
  const all: BarAct[] = onto.length ? [...onto, ...water, 'draw', 'page'] : ['draw', ...water, 'page'];
  if (!narrow || all.length <= 2) return { shown: all, behind: [] };
  const shown = all.filter((a, i) => i === 0 || a === 'draw' || a === 'sea');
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

/** Under this width the bar has two rows, or three (`fitFirst`); the sea takes some more. */
const NARROW_PX = 520;
const SEA_PX = 100;

let bar: { entry: MapTabCacheEntry; root: HTMLElement; offs: Array<() => void> } | null = null;

export function closeMapBar(): void {
  const b = bar;
  bar = null;
  b?.offs.forEach(off => off());
  b?.root.remove();
}

/** The bar for a shape just kept, by the name it was given: what somebody drew from "Draw its map" may be a forest. */
export function showKeptBar(entry: MapTabCacheEntry, toasts: ToastManager, k: { zoneId: string; name: string; mode: DrawMode; trace: boolean; focus: boolean }): void {
  // Kept under the name of the strand's Location, which is on no map: "It is The inn" stands first, whoever else is in it.
  const put = locationToPut(entry.worldId);
  const asks = put?.zoneless && sameName(put.name, k.name) ? null : askedOn(entry, { area: k.zoneId });
  showMapBar(entry, toasts, {
    says: onTheMap(k.name),
    page: k.zoneId, area: k.mode === 'polygon' ? { id: k.zoneId, name: k.name } : null, draw: { mode: k.mode, trace: k.trace }, asks,
    ...(k.mode === 'polygon' ? { sea: { made: false } } : {}),
  }, k.focus);
}

/** `focus`: the press that brought it held the focus, so the bar takes it on. `said`: its words were heard already. */
export function showMapBar(entry: MapTabCacheEntry, toasts: ToastManager, f: BarFacts, focus = false, said = false): void {
  closeMapBar();
  // Its tab closed meanwhile, somebody draws there again, or a placement has the one line there is room for.
  if (mapTabCache.get(entry.mapId) !== entry || getActiveDraft()?.mapId === entry.mapId || getState().ui.pinPlacement) return;
  const slot = barSlotOf(entry);
  const root = document.createElement('div');
  root.className = 'atlas-map-bar';
  root.setAttribute('data-role', 'map-bar');
  const says = document.createElement('p');
  says.className = 'atlas-map-bar-says';
  let heard = f.says;
  const fact = document.createElement('span');
  fact.textContent = f.says;
  says.append(fact);
  if (f.asks && !f.asks.rest) {
    const { name } = f.asks.zone;
    const asks = document.createElement('strong');
    // Kept without a name, it is called what nobody typed.
    const whole = isGivenZoneName(name) ? 'What is this area?' : `What is ${inText(name)}?`;
    asks.textContent = isGivenZoneName(name) ? whole : `What is ${inText(cutName(name))}?`;
    // Drawn cut, it is said whole, as a word on Home's grid is.
    if (asks.textContent !== whole) { asks.title = whole; asks.setAttribute('role', 'img'); asks.setAttribute('aria-label', whole); }
    says.append(' ', asks);
    heard = `${f.says} ${whole}`;
  }
  root.classList.toggle('is-asking', !!f.asks);
  const acts = document.createElement('div');
  acts.className = 'atlas-map-bar-acts';
  const x = button('', 'close', closeMapBar);
  x.classList.add('atlas-map-bar-x');
  x.setAttribute('aria-label', 'Close');
  x.innerHTML = '<span class="material-symbols-outlined" aria-hidden="true">close</span>';
  root.append(says, acts, x);

  let narrow: boolean | null = null;
  let water: SeaAct | null = null;
  const draw = (): void => {
    const sea = seaAct(entry, f);
    const now = slot.clientWidth > 0 && slot.clientWidth < NARROW_PX + (sea ? SEA_PX : 0);
    if (now === narrow && water && sea) {
      // The same button turns, so it keeps the focus.
      if (sea !== water) acts.querySelector('[data-act="sea"]')!.textContent = SEA_WORDS[sea];
    } else if (now !== narrow || sea !== water) {
      const had = acts.contains(document.activeElement);
      root.classList.toggle('is-narrow', now);
      fillActs(acts, entry, toasts, f, now, sea);
      if (had) acts.querySelector('button')?.focus({ preventScroll: true });
    }
    narrow = now;
    water = sea;
    fitFirst(acts, now);
  };
  slot.appendChild(root);
  draw();
  // Heard from the page's own polite region: one that comes in with its words already in it is read by nobody.
  if (!said) sayQuietly(heard);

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
      // What the sea's press says is read from the Map, whoever changed it.
      ...(f.sea && !f.asks ? [subscribe(() => { if (seaAct(entry, f) !== water) afterPress(() => { if (bar?.root === root) draw(); }); })] : []),
    ],
  };
  if (focus) acts.querySelector('button')?.focus({ preventScroll: true });
}

/**
 * The first act says a whole name. On a narrow bar, where it does not fit whole beside the others, it has a row of its
 * own above them; cut even there, or on a wide bar, the whole of it is its title. Read again at every resize.
 */
function fitFirst(acts: HTMLElement, narrow: boolean): void {
  acts.classList.remove('has-long');
  const first = acts.querySelector<HTMLElement>(':scope > .is-first');
  if (!first) return;
  const width = (): number => first.getBoundingClientRect().width;
  first.style.flex = '0 0 auto';
  const whole = width();
  first.style.flex = '';
  const isCut = (): boolean => width() < whole - 0.1;
  if (narrow && isCut()) acts.classList.add('has-long');
  if (isCut()) first.title = first.textContent ?? ''; else first.removeAttribute('title');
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

function fillActs(into: HTMLElement, entry: MapTabCacheEntry, toasts: ToastManager, f: BarFacts, narrow: boolean, sea: SeaAct | null): void {
  if (f.asks) { into.replaceChildren(...answers(entry, toasts, f, f.asks)); return; }
  const loc = locationToPut(entry.worldId);
  const name = loc ? inText(nameOrUnnamed(loc.el)) : '';
  const { shown, behind } = barActs(f, loc, narrow, sea !== null);
  const make: Record<BarAct, () => HTMLButtonElement> = {
    put: () => button(`Put ${name} on it`, 'put', () => { if (loc) putOnMap(entry, toasts, f, loc.el.id); }),
    is: () => button(`It is ${name}`, 'is', () => { if (loc && f.area) void giveZone(entry, toasts, f, loc.el.id, f.area.id); }),
    draw: () => button('Draw more', 'draw', () => { closeMapBar(); startDrawing(entry, f.draw.mode, toasts, { trace: f.draw.trace }); }),
    sea: () => button(sea ? SEA_WORDS[sea] : '', 'sea', () => { void turnSea(entry, toasts, f); }),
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

// ---- Sea round it ----

type SeaAct = 'on' | 'off';
const SEA_WORDS: Record<SeaAct, string> = { on: 'Sea round it', off: 'No sea' };

/** What a press on the sea does to the Map as it is now; null where it is not offered. */
function seaAct(entry: MapTabCacheEntry, f: BarFacts): SeaAct | null {
  const s = getState();
  if (!f.sea || f.asks || s.active?.worldId !== entry.worldId || worldIsViewOnly() || isTourFlagActive()) return null;
  const world = s.registry.worlds.find(w => w.id === entry.worldId);
  const map = s.data.elements.find((e): e is WorldMap => e.type === 'map' && e.id === entry.mapId);
  if (!map || world?.demo === true || !mayChange(world, map)) return null;
  if (f.sea.made && isSeaColour(map.background_color)) return 'off';
  // A map laid out over another one shows that one's ground: there is a picture on it, though not its own.
  return mayTakeSea(map) && !layoutUnderlayFor(map, s.data.elements) ? 'on' : null;
}

/** The Maps a press is being written for: a second one meanwhile is the same press. */
const turning = new Set<string>();

/** The Map's Background colour and nothing else. The bar stays, and reads from the Map what came of it. */
async function turnSea(entry: MapTabCacheEntry, toasts: ToastManager, f: BarFacts): Promise<void> {
  const store = getActiveStore();
  const act = seaAct(entry, f);
  const key = `${entry.worldId} ${entry.mapId}`;
  if (!store || !act || !f.sea || turning.has(key)) return;
  turning.add(key);
  const sea = f.sea;
  let now: Element | null = null;
  try {
    // Compared inside the write: a colour, a picture or a style it was given meanwhile stays, and only this water goes.
    now = await store.updateElementWith(entry.mapId, el => {
      const map = el as WorldMap;
      if (act === 'off') return isSeaColour(map.background_color) ? { background_color: null } as unknown as Partial<Element> : null;
      if (!mayTakeSea(map)) return null;
      sea.made = true;
      return { background_color: SEA_COLOUR } as Partial<Element>;
    });
  } catch (err) {
    showProblem(err, { doing: act === 'on' ? 'putting the sea on the map' : 'taking the sea off the map', toasts });
  }
  try {
    await refreshElementsAfterWrite(store);
  } catch (err) {
    showProblem(err, { doing: 'reading the world again', toasts });
    // What was written stands, and the map and the press show it.
    const it = now;
    if (it) patchElementsFrom(store, getState().data.elements.map(e => (e.id === it.id ? it : e)));
  } finally {
    turning.delete(key);
  }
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

function showPlaced(entry: MapTabCacheEntry, toasts: ToastManager, back: BarFacts, id: string, sea?: BarFacts['sea']): void {
  const el = getState().data.elements.find(e => e.id === id);
  showMapBar(entry, toasts, { says: onTheMap(el ? nameOrUnnamed(el, { start: true }) : 'It'), page: id, area: null, draw: back.draw, asks: askedOn(entry, { location: id }), sea });
}

/** A Pin put down from anywhere else, which a toast says. True: it lies in an area to be asked about, so the bar says it. */
export function askAfterPin(entry: MapTabCacheEntry, toasts: ToastManager, id: string): boolean {
  if (!askedOn(entry, { location: id })) return false;
  showPlaced(entry, toasts, { says: '', page: id, area: null, draw: { mode: 'polygon', trace: true } }, id);
  return bar?.entry === entry;
}

// ---- What is The island? ----

/** Longer than this a name is cut in the question and its answer, so that what follows it always stands. */
const NAME_MOST = 32;
function cutName(name: string): string {
  const letters = [...name];
  return letters.length > NAME_MOST ? `${letters.slice(0, NAME_MOST - 1).join('').trimEnd()}…` : name;
}

function answers(entry: MapTabCacheEntry, toasts: ToastManager, f: BarFacts, q: AreaAsked): HTMLButtonElement[] {
  const answer = (label: string, act: string, run: () => void): HTMLButtonElement => {
    const b = button('', act, run);
    const words = document.createElement('span');
    words.textContent = label;
    b.append(words);
    return b;
  };
  const label = (name: string): string => `Somewhere one can go. ${inText(name)} is in it`;
  const shown = label(cutName(q.location.name));
  // Its last two words stay on one line: "it" alone on the second read as if something were missing.
  const somewhere = answer(shown.replace(/ it$/, '\u00a0it'), 'somewhere', () => { void beSomewhere(entry, toasts, f, q); });
  if (shown !== label(q.location.name)) { somewhere.title = label(q.location.name); somewhere.setAttribute('aria-label', somewhere.title); }
  if (q.rest) return [somewhere];
  return [somewhere, answer('Only an area on the map', 'only-area', () => {
    const had = bar?.root.contains(document.activeElement) ?? false;
    onlyAnArea(entry.worldId, q.zone.id);
    showMapBar(entry, toasts, { ...f, asks: null }, had, true);
  })];
}

async function beSomewhere(entry: MapTabCacheEntry, toasts: ToastManager, f: BarFacts, q: AreaAsked): Promise<void> {
  const root = bar?.root;
  const store = getState().active?.worldId === entry.worldId ? getActiveStore() : null;
  if (!store || !root || root.getAttribute('aria-busy') === 'true') return;
  // Held until the list is read again: before that the map would still ask.
  const done = holdArea(entry.worldId, q.zone.id);
  if (!done) return;
  const had = root.contains(document.activeElement);
  root.setAttribute('aria-busy', 'true');
  for (const b of root.querySelectorAll('button')) b.disabled = true;
  const { island, inIt, err } = await makeSomewhere(store, entry, q);
  if (err) showProblem(err, { doing: island ? 'putting the one Location in the other' : 'making the area a Location', toasts });
  let here = true;
  try {
    here = (await refreshElementsAfterWrite(store)) !== null;
  } catch (e) {
    // What was written stands, and the bar says it.
    showProblem(e, { doing: 'reading the world again', toasts });
  } finally {
    done();
  }
  if (!here || bar?.root !== root) return;
  if (!island) { if (err) showMapBar(entry, toasts, f, had, true); else closeMapBar(); return; }
  const it = nameOrUnnamed(island, { start: true });
  const is = `${inText(it)} is a Location`;
  showMapBar(entry, toasts, {
    says: inIt ? `${inText(q.location.name)} is in ${inText(nameOrUnnamed(island))} now. ${is}.` : err ? `${is} now. ${inText(q.location.name)} is not in it yet.` : `${is}.`,
    page: island.id, area: null, draw: f.draw, asks: err ? { ...q, rest: island.id } : null, sea: { made: false },
  }, had);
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
    if (linkIdOf((now as unknown as Record<string, unknown> | null)?.zone) === zoneId) showPlaced(entry, toasts, back, id, { made: false });
    else showMapBar(entry, toasts, back);
  } catch (err) {
    showProblem(err, { doing: 'giving the Location its Zone', toasts });
    if (bar?.root === root) showMapBar(entry, toasts, back);
  }
}
