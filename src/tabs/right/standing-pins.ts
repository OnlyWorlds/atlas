/**
 * Whoever is in Gela stands in Gela (DESIGN_MAPS.md §3.8a, Atlas 1.156.0): beside a Location's Pin on an open
 * map, who is there, unasked. The rule is `core/standing.ts`; this file draws it and finds it its room.
 *
 *   A Location with no Pin here whose Zone is drawn here (1.157.0) has its people in the middle of that Zone, and
 *   they come and go with it.
 *
 *   Not a Pin and not a ghost: a small icon and a name, a button each, in a pane of their own under every Pin and
 *   its name, so neither is ever covered nor loses a press. A drag that begins on one moves the map. Nothing is
 *   written and nothing is kept: what stands is worked out from the world at every sync of the Pins.
 *
 *   Their room is found after the names have theirs (`map-label-density.ts`, `entry.afterLabels`): the first of
 *   a fixed list of places by the Pin that covers no Pin and no name, by fewer of them where all have none; and of
 *   the free ones the first that lies on no drawn line, where there is one (1.188.0).
 *
 *   A right-click on the Pin still shows everybody, once each: who stands on the map stays, and all the others come
 *   as ghosts on the free side of the Pin. "+3" is the same press, and says shown only while all three are.
 *
 *   Somebody proposed, whom no keeper has accepted, stands only where a hand here put them, and with the word.
 */
import L from 'leaflet';
import type { Element, Pin, Zone } from '../../core/types';
import { ELEMENT_ICONS } from '../../core/constants';
import { getEffectiveMapPrefs } from '../../core/map-view-prefs';
import { handPut, isSmallWorld, MOST_STANDING, newlyPut, placesOf, standsAt, whoStands } from '../../core/standing';
import { proposedMarkOf, proposedTitle, proposedWord } from '../../core/review-mark';
import { zoneOf } from '../../core/on-map';
import { getState } from '../../core/state';
import { inText } from '../../core/bidi';
import { nameOrUnnamed } from '../../core/type-words';
import { elementSpan, isDatedSpan } from '../../core/zone-dates';
import { isZoneGestureActive } from '../../core/zone-gesture';
import { isKeptHere, keptSetOf } from '../../sync/sync-attach';
import { toastManager } from '../../ui/toast-manager';
import { storageToLeaflet } from '../../visualization/leaflet-2d/CoordinateUtils';
import { poleOfInaccessibility } from '../../visualization/leaflet-2d/ZoneGeometry';
import { lineMidAnchor } from '../../visualization/leaflet-2d/ZoneOverlay';
import { clearGhostsAt, dropGhostsOf, dropStaleGhosts, ghostsShowAll, hasActiveGhostsFor, onGhostsChanged, toggleGhostsAtSourcePin } from './ghost-pins';
import { mapZoneDate, revealOnMap, standsAtDate, updateDateBar } from './map-date-bar';
import { LABEL_CULLED_CLASS, runsThrough, scheduleLabelDensity, type Box } from './map-label-density';
import { openOnMap } from './map-open';
import { mapTabCache, type MapTabCacheEntry } from './map-tab-cache';
import { pinVisualFor } from './pin-visuals';
import { getZoneShape, markersForZoneOnMap, partitionZonesAndMarkers } from './zone-derived';

const PANE = 'atlasStandingPane';

// ---- Who was put somewhere while a map stood open ----

/** By map, for the session: who came to which Location while it stood open. */
const putOn = new Map<string, Map<string, string>>();
let lastLook: { worldId: string; places: Map<string, string | null> } | null = null;

function put(mapId: string, id: string, at: string): void {
  let on = putOn.get(mapId);
  if (!on) { on = new Map(); putOn.set(mapId, on); }
  on.set(id, at);
}

/** As a map opens, and at every change of the elements: who came to a Location since the last look. */
export function watchWhoIsPut(): void {
  const s = getState();
  const worldId = s.active?.worldId;
  if (!worldId || s.data.loading || mapTabCache.size === 0) { lastLook = null; return; }
  if (lastLook?.worldId === worldId) {
    const came = newlyPut(lastLook.places, s.data.elements);
    // Pins read the same set: somebody with a Pin of their own on a map doesn't stand there, and a Pin its date hides stays hidden.
    const pinned = came.length === 0 ? null : new Set(s.data.elements.flatMap(e => (e.type === 'pin' ? [`${(e as Pin).map_id} ${(e as Pin).element_id}`] : [])));
    for (const [id, at] of came) {
      for (const entry of mapTabCache.values()) {
        if (entry.worldId !== worldId) continue;
        put(entry.mapId, id, at);
        if (!pinned!.has(`${entry.mapId} ${id}`)) revealOnMap(entry.mapId, id); // whatever date the map shows: they were just put there
      }
    }
  }
  lastLook = { worldId, places: placesOf(s.data.elements) };
}

/** `isSmallWorld`, read once for a list of elements: a selection redraws the map too. */
let smallSeen: { elements: readonly Element[]; kept: unknown; small: boolean } | null = null;
function smallNow(worldId: string, elements: readonly Element[]): boolean {
  const kept = keptSetOf(worldId);
  if (smallSeen?.elements !== elements || smallSeen.kept !== kept) smallSeen = { elements, kept, small: isSmallWorld(elements, id => isKeptHere(worldId, id)) };
  return smallSeen.small;
}

// ---- Drawing ----

interface Group {
  spot: Spot;
  marker: L.Marker;
  box: HTMLElement;
  /** In the order they stand in, a button each. */
  rows: Map<string, HTMLButtonElement>;
  more: HTMLButtonElement;
  /** How many stand with a name now; the others are the count. */
  shown: number;
  /** They stand under the Pin or beside it, not over it. */
  under: boolean;
}
const drawnOn = new WeakMap<MapTabCacheEntry, Map<string, Group>>();

/** Where some stand: a Location's Pin, or the middle of its Zone where it has no Pin on this map (`zone`). */
interface Spot { id: string; element_id: string; x: number; y: number; zone?: string }

/** The Zones in whose middle one of `people` stands, asked only of the Locations somebody is at. */
function spotsByZone(mapId: string, pins: readonly Pin[], people: readonly Element[], elements: readonly Element[], byId: ReadonlyMap<string, Element>): Spot[] {
  const pinned = new Set(pins.filter(p => Number.isFinite(p.x) && Number.isFinite(p.y)).map(p => p.element_id));
  const at = new Set(people.map(standsAt).filter((id): id is string => id !== null && !pinned.has(id)));
  const zones = new Map([...at].flatMap(id => { const z = zoneOf(byId.get(id), byId); return z ? [[id, z] as const] : []; }));
  if (zones.size === 0) return [];
  const { markers } = partitionZonesAndMarkers(elements as Element[]);
  return [...zones].flatMap(([element_id, zone]) => {
    const points = markersForZoneOnMap(zone, mapId, markers).filter(m => Number.isFinite(m.x) && Number.isFinite(m.y));
    if (points.length === 0) return [];
    // Inside it whatever its outline: a bay or a crescent has its middle in the sea.
    const p = points.length > 2 && getZoneShape(byId.get(zone) as Zone) === 'polygon' ? poleOfInaccessibility(points) : lineMidAnchor(points);
    return [{ id: `zone:${zone}:${element_id}`, element_id, x: p.x, y: p.y, zone }];
  });
}

/** Bring who stands on this map up to date with the world: beside every sync of its Pins. */
export function refreshStanding(entry: MapTabCacheEntry): void {
  const s = getState();
  const lMap = entry.manager.getMap();
  if (!lMap || s.active?.worldId !== entry.worldId || s.data.loading) return;
  const elements = s.data.elements;
  dropStaleGhosts(entry.mapId, elements, id => { const spot = drawnOn.get(entry)?.get(id)?.spot; return spot?.zone ? spot : undefined; });
  const small = smallNow(entry.worldId, elements);
  // Put where they are now, while this map was open or by a name typed on the Location's page.
  const watched = putOn.get(entry.mapId), typed = handPut(entry.worldId);
  const wasPut = (el: Element): boolean => { const at = standsAt(el); return at !== null && (watched?.get(el.id) === at || typed?.get(el.id) === at); };
  const opening = !drawnOn.has(entry);
  const groups = drawnOn.get(entry) ?? new Map<string, Group>();
  drawnOn.set(entry, groups);
  entry.afterLabels = () => placeStanding(entry);
  // A full map where nobody was put anywhere costs nothing more.
  if (!small && !watched?.size && !typed?.size && groups.size === 0) { setStanding(entry, []); return; }

  const byId = new Map(elements.map(e => [e.id, e] as const));
  const pins = elements.filter((e): e is Pin => e.type === 'pin' && (e as Pin).map_id === entry.mapId);
  const people = small ? elements.filter(el => !proposedMarkOf(el) || wasPut(el)) : [...new Set([...(watched?.keys() ?? []), ...(typed?.keys() ?? [])])].flatMap(id => { const el = byId.get(id); return el && wasPut(el) ? [el] : []; });
  const spots: Spot[] = [...pins, ...spotsByZone(entry.mapId, pins, people, elements, byId)];
  const all = whoStands(spots, people, byId);
  // A world that grows past small while its map is open takes nobody away who stood there.
  if (small) for (const who of all.values()) for (const el of who) put(entry.mapId, el.id, standsAt(el)!);

  setStanding(entry, [...all.values()].flat());

  const date = mapZoneDate(entry);
  const prefs = getEffectiveMapPrefs(entry.mapId);
  const spotById = new Map(spots.map(p => [p.id, p] as const));
  const stand = new Map<string, Element[]>();
  for (const [pinId, who] of all) {
    const zone = spotById.get(pinId)!.zone;
    if (!(zone ? entry.zoneOverlay?.isZoneVisible(zone) : entry.manager.getPin(pinId)?.visible)) continue;
    const seen = who.filter(el => !entry.hiddenPinTypes.has(el.type) && standsAtDate(entry, el, date));
    if (seen.length > 0) stand.set(pinId, seen);
  }
  for (const [pinId, g] of groups) if (!stand.has(pinId)) { g.marker.remove(); groups.delete(pinId); if (g.spot.zone) clearGhostsAt(entry.mapId, pinId); }
  if (stand.size === 0) return;
  if (!lMap.getPane(PANE)) lMap.createPane(PANE).style.zIndex = '590'; // Pins and their names are at 600

  for (const [pinId, who] of stand) {
    const pin = spotById.get(pinId)!;
    const at = storageToLeaflet({ x: pin.x, y: pin.y }, entry.manager.getConfig().canvasHeight);
    let g = groups.get(pinId);
    if (g) {
      g.marker.setLatLng(at);
      if (pin.zone && (g.spot.x !== pin.x || g.spot.y !== pin.y)) clearGhostsAt(entry.mapId, pinId);
      g.spot = pin;
    } else { g = buildGroup(entry, pin, at); g.marker.addTo(lMap); groups.set(pinId, g); }
    g.box.classList.toggle('is-nameless', prefs.pin_labels === 'never' || prefs.pin_labels === 'hover');
    const where = nameOrUnnamed(byId.get(pin.element_id)!);
    const ids = new Set(who.map(el => el.id));
    for (const [id, row] of g.rows) if (!ids.has(id)) { row.remove(); g.rows.delete(id); }
    const rows = new Map<string, HTMLButtonElement>();
    for (const el of who) {
      const row = g.rows.get(el.id) ?? buildRow(entry, pinId, el.id, !opening);
      const name = nameOrUnnamed(el, { start: true });
      const words = row.querySelector<HTMLElement>('.atlas-standing-name')!;
      if (words.textContent !== name) words.textContent = name;
      const icon = row.querySelector<HTMLElement>('.atlas-standing-icon')!;
      icon.textContent = ELEMENT_ICONS[el.type] ?? 'place';
      icon.style.color = pinVisualFor(el.type, false, prefs.pin_tint).color; // the palette's own, never the world's
      const mark = proposedMarkOf(el);
      const word = row.querySelector<HTMLElement>('.atlas-standing-word')!;
      word.textContent = mark ? proposedWord(mark) : '';
      word.hidden = !mark;
      row.title = `${inText(name)} is in ${inText(where)}${mark ? `. ${proposedTitle(mark)}` : ''}`;
      rows.set(el.id, row);
    }
    g.rows = rows;
    // Moved only where the order changed, so a row somebody holds or has the focus of stays where it is.
    [...rows.values()].forEach((row, i) => { if (g.box.children[i] !== row) g.box.insertBefore(row, g.box.children[i] ?? null); });
    g.more.dataset.where = where;
  }
  scheduleLabelDensity(entry);
}

/** Who stands here whatever the date. The zones, and the date bar with them, are drawn before the Pins as a map opens. */
function setStanding(entry: MapTabCacheEntry, who: readonly Element[]): void {
  const spans = (of: readonly Element[]): string => JSON.stringify(of.map(elementSpan).filter(isDatedSpan));
  const before = spans(entry.standing ?? []);
  entry.standing = who;
  if (spans(who) !== before) updateDateBar(entry);
}

/** The Zones were shown, hidden or drawn: whoever stands in one goes with it. Only on a map whose Pins have been drawn. */
export function standWithZones(entry: MapTabCacheEntry): void {
  if (drawnOn.has(entry)) refreshStanding(entry);
}

function buildGroup(entry: MapTabCacheEntry, spot: Spot, at: L.LatLng): Group {
  const pinId = spot.id;
  const box = document.createElement('div');
  box.className = 'atlas-standing-box';
  if (spot.zone) box.dataset.by = 'zone';
  const more = document.createElement('button');
  more.type = 'button';
  more.className = 'atlas-standing atlas-standing-more';
  more.setAttribute('data-role', 'standing-more');
  box.append(more);
  wirePress(entry, pinId, more, () => showWhoIsThere(entry, pinId));
  const marker = L.marker(at, {
    icon: L.divIcon({ className: 'atlas-standing-at', html: box, iconSize: [0, 0], iconAnchor: [0, 0] }),
    interactive: false, keyboard: false, pane: PANE,
  });
  return { spot, marker, box, rows: new Map(), more, shown: 0, under: true };
}

function buildRow(entry: MapTabCacheEntry, pinId: string, id: string, arrives: boolean): HTMLButtonElement {
  const row = document.createElement('button');
  row.type = 'button';
  row.className = 'atlas-standing';
  row.setAttribute('data-standing', id);
  const chip = document.createElement('span');
  chip.className = 'atlas-standing-chip';
  const icon = document.createElement('span');
  icon.className = 'material-symbols-outlined atlas-standing-icon';
  icon.setAttribute('aria-hidden', 'true');
  const name = document.createElement('span');
  name.className = 'atlas-standing-name';
  const word = document.createElement('span');
  word.className = 'atlas-standing-word';
  word.hidden = true;
  chip.append(icon, name, word);
  row.append(chip);
  if (arrives) {
    row.classList.add('is-new');
    row.addEventListener('animationend', () => row.classList.remove('is-new'), { once: true });
  }
  wirePress(entry, pinId, row, () => openOnMap(id));
  return row;
}

/** A press that is the map's own just now: something is being placed, drawn or shaped on it. */
const mapIsWaiting = (): boolean => !!getState().ui.pinPlacement || isZoneGestureActive() || document.body.classList.contains('atlas-tour-pinstep');

/** Did the press that just ended move the map? (Leaflet's own word, which its types leave out.) */
const justDragged = (entry: MapTabCacheEntry): boolean => (entry.manager.getMap()?.dragging as unknown as { moved?(): boolean } | undefined)?.moved?.() === true;

/** What a press does here, and which presses stay the map's: one that ends a drag of it, and one on a Pin's name over this. */
function wirePress(entry: MapTabCacheEntry, pinId: string, button: HTMLButtonElement, press: () => void): void {
  button.addEventListener('click', e => {
    if (mapIsWaiting()) return;
    // By the keyboard there is no point on the screen, and no drag before it.
    if (e.detail > 0 && (justDragged(entry) || entry.manager.pinNamedAt(e.clientX, e.clientY))) return;
    e.stopPropagation();
    press();
  });
  button.addEventListener('dblclick', e => { if (!mapIsWaiting()) e.stopPropagation(); });
  // A right-click beside the Pin is one on the Pin: everybody who is there, never a new Pin over them.
  button.addEventListener('contextmenu', e => {
    if (mapIsWaiting()) return;
    e.preventDefault();
    e.stopPropagation();
    showWhoIsThere(entry, pinId);
  });
}

/** Who stands on this map with a name now, at whatever Pin. */
const named = (entry: MapTabCacheEntry): Set<string> => new Set([...(drawnOn.get(entry)?.values() ?? [])].flatMap(g => [...g.rows.keys()].slice(0, g.shown)));
/** Whom the count at this Pin stands for. */
const counted = (g: Group | undefined): string[] => (g ? [...g.rows.keys()].slice(g.shown) : []);

/** A right-click on a Pin: whoever is there and does not stand on the map comes as a ghost; a second one takes them away. */
export function showWhoIsThere(entry: MapTabCacheEntry, pinId: string): void {
  const g = drawnOn.get(entry)?.get(pinId);
  const pin = g?.spot ?? getState().data.elements.find((e): e is Pin => e.type === 'pin' && e.id === pinId);
  const lMap = entry.manager.getMap();
  if (!pin || !lMap) return;
  // Shown for the few there was no room for then, and there are more now: the press brings them all.
  if (!ghostsShowAll(entry.mapId, pinId, counted(g))) clearGhostsAt(entry.mapId, pinId);
  toggleGhostsAtSourcePin({
    mapId: entry.mapId, sourcePinId: pin.id, sourcePinElementId: pin.element_id, sourcePinX: pin.x, sourcePinY: pin.y,
    canvasHeight: entry.manager.getConfig().canvasHeight, lMap,
    onToast: (msg, level) => { if (level === 'error') toastManager.error(msg); else toastManager.info(msg); },
    standing: named(entry),
    ...(g && g.shown > 0 ? { half: g.under ? 'over' : 'under' } : {}),
  });
}

/** The count says whether the ones it stands for are shown. */
const sayPressed = (entry: MapTabCacheEntry): void => drawnOn.get(entry)?.forEach((g, pinId) => g.more.setAttribute('aria-pressed', String(hasActiveGhostsFor(entry.mapId, pinId) && ghostsShowAll(entry.mapId, pinId, counted(g)))));
onGhostsChanged(mapId => { const entry = mapTabCache.get(mapId); if (entry) sayPressed(entry); });

// ---- Room for them ----

type Side = 'start' | 'center' | 'end';
/** Between a Pin or its name and who stands there, in pixels. */
const GAP = 3;

/**
 * The places a group of this size may take by a Pin, in the order they are tried: under its name, then beside it,
 * over it, and at its corners. `icon`: the Pin's own box; `base`: that box with its name; `row`: one row's height.
 */
export function standingPlaces(icon: Box, base: Box, size: { w: number; h: number }, row: number): Array<{ box: Box; side: Side }> {
  const { w, h } = size;
  const cx = (icon.x0 + icon.x1) / 2, cy = (icon.y0 + icon.y1) / 2;
  const at = (x: number, y: number, side: Side): { box: Box; side: Side } => ({ box: { x0: x, y0: y, x1: x + w, y1: y + h }, side });
  const right = base.x1 + GAP, left = base.x0 - GAP - w, under = base.y1 + GAP, over = base.y0 - GAP - h;
  return [
    at(cx - w / 2, under, 'center'),
    at(right, cy - row / 2, 'start'), at(left, cy - row / 2, 'end'),
    at(right, cy + row / 2 - h, 'start'), at(left, cy + row / 2 - h, 'end'),
    at(cx - w / 2, over, 'center'),
    at(cx, under, 'start'), at(cx - w, under, 'end'), at(cx, over, 'start'), at(cx - w, over, 'end'),
  ];
}

export interface Taken { box: Box; /** How bad it is to cover it. */ weight: number }

const covered = (a: Box, b: Box): number => Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0)) * Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0));

/**
 * How many of a group stand, and where: as many as there is a free place for, inside the map, else one of them
 * where the least is covered. `sizeOf(n)`: how large the group is with n names. `onALine`: whether something drawn
 * runs through a box. A shore costs nobody their name: it only decides between places that are free.
 */
export function chooseStanding(
  most: number, sizeOf: (n: number) => { w: number; h: number }, placesFor: (size: { w: number; h: number }) => Array<{ box: Box; side: Side }>,
  taken: readonly Taken[], screen: Box, onALine: (box: Box) => boolean = () => false,
): { shown: number; box: Box; side: Side } {
  let best: { shown: number; box: Box; side: Side } | null = null;
  let least = Infinity;
  for (let shown = most; shown >= 1; shown--) {
    const size = sizeOf(shown);
    let free: { box: Box; side: Side } | null = null;
    for (const place of placesFor(size)) {
      const outside = size.w * size.h - covered(place.box, screen);
      const cost = taken.reduce((sum, t) => sum + covered(place.box, t.box) * t.weight, outside * 2);
      if (cost < 0.5) {
        if (!onALine(place.box)) return { shown, ...place };
        free ??= place;
      }
      if (shown === 1 && cost < least) { least = cost; best = { shown, ...place }; }
    }
    if (free) return { shown, ...free };
  }
  return best!;
}

/** Everybody who stands on this map, put where there is room for them. Runs after the names have found theirs. */
function placeStanding(entry: MapTabCacheEntry): void {
  const groups = drawnOn.get(entry);
  const lMap = entry.manager.getMap();
  if (!groups?.size || !lMap) return;
  const origin = entry.container.getBoundingClientRect();
  if (!origin.width || !origin.height) return;
  const screen: Box = { x0: 0, y0: 0, x1: origin.width, y1: origin.height };
  const boxOf = (el: globalThis.Element | null | undefined): Box | null => {
    const r = el?.getBoundingClientRect();
    return r && r.width > 0 ? { x0: r.left - origin.left, y0: r.top - origin.top, x1: r.right - origin.left, y1: r.bottom - origin.top } : null;
  };

  // Every row and the count, to be measured.
  for (const g of groups.values()) {
    [...g.rows.values()].forEach((row, i) => { row.hidden = i >= MOST_STANDING; });
    g.more.textContent = `+${g.rows.size}`;
    g.more.hidden = false;
  }
  const taken: Taken[] = [];
  const own = new Map<string, { icon: Box; base: Box }>();
  for (const p of entry.manager.getVisiblePins()) {
    const icon = boxOf(p.marker.getElement());
    if (!icon) continue;
    taken.push({ box: icon, weight: 4 });
    const name = boxOf(p.label?.getElement()?.querySelector('.pin-label-text'));
    if (name) taken.push({ box: name, weight: 3 });
    if (groups.has(p.id)) own.set(p.id, { icon, base: name ? { x0: Math.min(icon.x0, name.x0), y0: Math.min(icon.y0, name.y0), x1: Math.max(icon.x1, name.x1), y1: Math.max(icon.y1, name.y1) } : icon });
  }
  // The middle of a Zone is a point: they stand about it, and it covers nothing.
  for (const [id, g] of groups) {
    if (!g.spot.zone) continue;
    const { x, y } = lMap.latLngToContainerPoint(g.marker.getLatLng());
    const icon = { x0: x - 1, y0: y - 1, x1: x + 1, y1: y + 1 };
    // On a styled map the Zone's own name is lettered there: they stand about the name.
    const label = entry.zoneOverlay?.getLabelElement(g.spot.zone);
    const name = label && !label.classList.contains(LABEL_CULLED_CLASS) ? boxOf(label.querySelector('span')) : null;
    own.set(id, { icon, base: name && covered(icon, name) > 0 ? name : icon });
  }
  for (const id of entry.zoneOverlay?.getZoneIds() ?? []) {
    const label = entry.zoneOverlay!.isZoneVisible(id) ? entry.zoneOverlay!.getLabelElement(id) : null;
    const name = label && !label.classList.contains(LABEL_CULLED_CLASS) ? boxOf(label.querySelector('span')) : null;
    if (name) taken.push({ box: name, weight: 1 });
  }
  // What floats over the map would hide them: the zoom, the date bar, the chips.
  for (const el of entry.container.querySelectorAll('.leaflet-control, .atlas-map-datebar, .atlas-pin-filter-strip, .atlas-map-hidden-line')) {
    const box = boxOf(el);
    if (box) taken.push({ box, weight: 4 });
  }
  const sizes = new Map([...groups].map(([id, g]) => [id, {
    rows: [...g.rows.values()].slice(0, MOST_STANDING).map(r => ({ w: r.offsetWidth, h: r.offsetHeight })), more: { w: g.more.offsetWidth, h: g.more.offsetHeight },
  }] as const));

  // What is drawn: an island's shore, its harbor, a path. Asked for once, and only where somebody stands.
  const view = { w: origin.width, h: origin.height };
  const overlay = entry.zoneOverlay;
  const lines = (overlay?.getZoneIds() ?? []).filter(id => overlay!.isZoneVisible(id) && overlay!.isOnScreen(id, view)).map(id => {
    const ring = overlay!.getOutline(id);
    return overlay!.getZoneMode(id) === 'polygon' && ring.length > 2 ? [...ring, ring[0]] : ring;
  });
  const onALine = (box: Box): boolean => lines.some(line => runsThrough(line, box));

  // Whoever stands alone has no fewer to be, so they choose first; else by the Pin's id: the same order each time.
  const order = [...groups].sort(([a, g], [b, h]) => Math.min(g.rows.size, MOST_STANDING) - Math.min(h.rows.size, MOST_STANDING) || (a < b ? -1 : 1));
  for (const [pinId, g] of order) {
    const at = own.get(pinId);
    const { rows, more } = sizes.get(pinId)!;
    if (!at || rows.length === 0) continue;
    const total = g.rows.size;
    const sizeOf = (n: number): { w: number; h: number } => {
      const parts = [...rows.slice(0, n), ...(total > n ? [more] : [])];
      return { w: Math.max(...parts.map(p => p.w)), h: parts.reduce((sum, p) => sum + p.h, 0) };
    };
    const places = (size: { w: number; h: number }): Array<{ box: Box; side: Side }> => standingPlaces(at.icon, at.base, size, rows[0].h);
    const away = covered(at.icon, screen) === 0;
    const to = away ? { shown: rows.length, ...places(sizeOf(rows.length))[0] } : chooseStanding(rows.length, sizeOf, places, taken, screen, onALine);
    if (!away) taken.push({ box: to.box, weight: 3 });
    const point = lMap.latLngToContainerPoint(g.marker.getLatLng());
    g.shown = to.shown;
    g.under = to.box.y1 > at.icon.y1;
    g.box.style.left = `${Math.round(to.box.x0 - point.x)}px`;
    g.box.style.top = `${Math.round(to.box.y0 - point.y)}px`;
    g.box.style.width = `${Math.ceil(to.box.x1 - to.box.x0)}px`;
    g.box.dataset.side = to.side;
    [...g.rows.values()].forEach((row, i) => { row.hidden = i >= to.shown; });
    const rest = counted(g);
    g.more.hidden = rest.length === 0;
    g.more.textContent = `+${rest.length}`;
    const words = `${rest.length} more ${rest.length === 1 ? 'is' : 'are'} in ${g.more.dataset.where ?? ''}`;
    g.more.title = words;
    g.more.setAttribute('aria-label', words);
    g.box.classList.add('is-placed');
  }
  dropGhostsOf(entry.mapId, named(entry));
  sayPressed(entry);
}
