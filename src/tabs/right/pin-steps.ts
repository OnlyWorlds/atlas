/**
 * Somebody beside a house is seen beside it, not under its castle (DESIGN_MAPS.md §3.16). With the whole map on a small
 * screen "right beside" comes to fewer pixels than a sign is wide, and where somebody stands is the one thing the person
 * said themselves: so the Pin stays where it is, and its sign is drawn a small step to the side it stands on. On the
 * screen alone; nothing of it is written, and zoomed in there is none.
 */
import { getEffectiveMapPrefs } from '../../core/map-view-prefs';
import { getState } from '../../core/state';
import type { Element, Pin } from '../../core/types';
import type { MapTabCacheEntry } from './map-tab-cache';

/** A sign on the map, in pixels: `size` across, its middle at `x`, `y`; `box`: a name that stands for its Pin. */
export interface Sign { id: string; x: number; y: number; size: number; person: boolean; box?: { w: number; h: number } }
type At = { x: number; y: number };

/** More of a sign than this under another, and one of the two is not seen. */
const COVERED = 0.25;
/** Between two signs, once one has stepped aside. */
const AIR_PX = 2;
const DIAGONAL = Math.SQRT1_2;
const EIGHT: readonly At[] = [
  { x: DIAGONAL, y: DIAGONAL }, { x: 1, y: 0 }, { x: 0, y: 1 }, { x: -DIAGONAL, y: DIAGONAL },
  { x: DIAGONAL, y: -DIAGONAL }, { x: -1, y: 0 }, { x: 0, y: -1 }, { x: -DIAGONAL, y: -DIAGONAL },
];

const wide = (s: Sign): number => s.box?.w ?? s.size;
const high = (s: Sign): number => s.box?.h ?? s.size;

/** How much of the smaller of the two the other one covers, as a share of it. */
export function coveredShare(a: Sign, at: At, b: Sign, bt: At): number {
  const w = (wide(a) + wide(b)) / 2 - Math.abs(at.x - bt.x), h = (high(a) + high(b)) / 2 - Math.abs(at.y - bt.y);
  return w <= 0 || h <= 0 ? 0 : Math.min(w, wide(a), wide(b)) * Math.min(h, high(a), high(b)) / Math.min(wide(a) * high(a), wide(b) * high(b));
}

/** The air between a sign, which is round, and another, or a name's box. */
function between(a: Sign, at: At, b: Sign, bt: At): number {
  const dx = Math.abs(at.x - bt.x), dy = Math.abs(at.y - bt.y);
  if (!b.box) return Math.hypot(dx, dy) - (a.size + b.size) / 2;
  return Math.hypot(Math.max(0, dx - b.box.w / 2), Math.max(0, dy - b.box.h / 2)) - a.size / 2;
}

/**
 * Who stands a step aside, and how far. A person's sign that lies on another's goes away from it, along the line from
 * that spot to their own, until the two stand apart and never further than it is wide; from the very same spot down and to
 * the right. Where somebody stands there already, the nearest of the eight directions that is free; with none free it
 * stays, on top. Of two people the one pinned later steps: ids are given in order, so a view is always drawn the same.
 */
export function stepsAside(signs: readonly Sign[]): Map<string, At> {
  const steps = new Map<string, At>();
  const at = new Map<string, At>(signs.map(s => [s.id, s]));
  const settled = new Set(signs.filter(s => !s.person).map(s => s.id));
  for (const p of signs.filter(s => s.person).sort((a, b) => (a.id < b.id ? -1 : 1))) {
    settled.add(p.id);
    // Nobody further off than this can be met, whoever steps.
    const near = signs.filter(o => o.id !== p.id && Math.abs(o.x - p.x) < p.size * 2 + wide(o) * 2 && Math.abs(o.y - p.y) < p.size * 2 + high(o) * 2);
    let under: Sign | undefined, most = COVERED;
    for (const o of near) {
      const share = settled.has(o.id) ? coveredShare(p, p, o, at.get(o.id)!) : 0;
      if (share > most || (under && share === most && o.id < under.id)) { most = share; under = o; }
    }
    if (!under) continue;
    const from = at.get(under.id)!;
    const far = Math.hypot(p.x - from.x, p.y - from.y);
    const own = far > 0 ? { x: (p.x - from.x) / far, y: (p.y - from.y) / far } : EIGHT[0];
    const turned = [...EIGHT].sort((a, b) => (b.x * own.x + b.y * own.y) - (a.x * own.x + a.y * own.y));
    for (const way of [own, ...turned]) {
      const by = stepAlong(p, way, under, from);
      const to = { x: p.x + by.x, y: p.y + by.y };
      if (near.some(o => coveredShare(p, to, o, at.get(o.id)!) > COVERED)) continue;
      steps.set(p.id, by);
      at.set(p.id, to);
      break;
    }
  }
  return steps;
}

/** As far that way as it takes, in whole pixels, and never further than the sign is wide. */
function stepAlong(p: Sign, way: At, from: Sign, its: At): At {
  let t = 1;
  const by = (): At => ({ x: Math.round(way.x * t), y: Math.round(way.y * t) });
  while (t < p.size && between(p, { x: p.x + by().x, y: p.y + by().y }, from, its) < AIR_PX) t++;
  t = Math.min(t, p.size);
  return by();
}

/** Whoever can walk away from a house. */
const walks = (el: Element | undefined): boolean => el?.type === 'character' || el?.type === 'creature';

/**
 * Brings every sign of this map to where it is drawn: before the names find their room, since they stand round the signs.
 * A Pin in somebody's hand is left to the hand. `names`: where the name stands that is all there is of its Pin.
 */
export function placeSigns(entry: MapTabCacheEntry, names: ReadonlyMap<string, { dx: number; dy: number; w: number; h: number }>): void {
  const { manager } = entry;
  const zoom = manager.getMap()?.getZoom();
  if (zoom === undefined) return;
  const byId = new Map(getState().data.elements.map(e => [e.id, e] as const));
  const scale = Math.pow(2, zoom);
  const size = manager.getDefaultIconSize() * (entry.pinScale ?? 1);
  const people = new Set<string>();
  const signs: Sign[] = manager.getVisiblePins().map(p => {
    const person = walks(byId.get((byId.get(p.id) as Pin | undefined)?.element_id ?? ''));
    if (person) people.add(p.id);
    // Off the spot itself and not off the picture: a Pin's place on the screen is rounded, and would turn with every drag.
    // Where its sign was just put down, which the list says only once that is written.
    const spot = p.marker.getLatLng();
    const name = names.get(p.id);
    return { id: p.id, x: spot.lng * scale + (name?.dx ?? 0), y: -spot.lat * scale + (name?.dy ?? 0), size, person, ...(name ? { box: name } : {}) };
  });
  // The teardrop's tip is on the spot, and stays there.
  const steps = getEffectiveMapPrefs(entry.mapId).pin_style === 'pin-shape' ? new Map<string, At>() : stepsAside(signs);
  for (const { id } of signs) {
    manager.setPinOnTop(id, people.has(id));
    manager.setPinStep(id, steps.get(id) ?? null);
  }
}
