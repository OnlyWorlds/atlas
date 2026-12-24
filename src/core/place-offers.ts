/**
 * Placing people, one at a time (1.129.0): what this browser remembers of a world's offers. What
 * is offered from it is the guide's (`locationToOffer`, `characterToOffer` in `core/guide.ts`). One
 * localStorage key of its own, per world, so a write never redraws a room (a registry write redraws
 * Home, and takes the focus the make just gave).
 *
 * Written from gestures and presses only, read fresh every time (another tab may have written).
 */

import type { Element } from './types';
import type { PlaceMemory } from './guide';
import { getState } from './state';
import { storedRegistry } from '../registry/registry';

const KEY = 'atlas_place_offers_v1';
/** Ids kept per list and world: past any evening's work, never without a bound. */
const KEEP = 200;

type Store = Record<string, PlaceMemory>;

/** What a refused write held (storage full, or none at all): the offers' × and stop still hold for this page's life. */
let unsaved: Store | null = null;

function readAll(): Store {
  if (unsaved) return unsaved;
  try {
    const p = JSON.parse(localStorage.getItem(KEY) ?? '{}') as unknown;
    return p && typeof p === 'object' && !Array.isArray(p) ? p as Store : {};
  } catch {
    return {};
  }
}

const idsOf = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);

export function placeMemory(worldId: string): PlaceMemory {
  const m = readAll()[worldId];
  if (!m || typeof m !== 'object') return {};
  return {
    ...(typeof m.last === 'string' ? { last: m.last } : {}),
    hand: idsOf(m.hand),
    skipped: idsOf(m.skipped),
    offered: m.offered === true,
    off: m.off === true,
  };
}

function write(worldId: string, change: (m: PlaceMemory) => PlaceMemory): void {
  const all = readAll();
  const next: Store = {};
  // Worlds this browser no longer lists are let go: the open tab's list and the stored one both count.
  const known = new Set([...getState().registry.worlds, ...storedRegistry().worlds].map(w => w.id));
  for (const [id, m] of Object.entries(all)) if (known.has(id)) next[id] = m;
  next[worldId] = change(placeMemory(worldId));
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
    unsaved = null;
  } catch {
    unsaved = next;
  }
}

const added = (list: string[] | undefined, id: string): string[] => [...(list ?? []).filter(x => x !== id), id].slice(-KEEP);

/** An element made by hand, whatever door made it: a Location is the next offer, a Character may be placed. */
export function rememberMade(worldId: string, el: Pick<Element, 'id' | 'type'>): void {
  if (el.type === 'location') write(worldId, m => ({ ...m, last: el.id }));
  else if (el.type === 'character') write(worldId, m => ({ ...m, hand: added(m.hand, el.id) }));
}

/** A Location given to somebody by hand. */
export function rememberGiven(worldId: string, location: string): void {
  if (placeMemory(worldId).last !== location) write(worldId, m => ({ ...m, last: location }));
}

/** A placing taken back: the Location last used is the one from before it, unless another came since. */
export function forgetGiven(worldId: string, location: string, before: string | undefined): void {
  if (placeMemory(worldId).last === location) write(worldId, m => ({ ...m, last: before }));
}

/** The × on the line: this one person stays without a Location, and nothing more. */
export function leaveWithout(worldId: string, character: string): void {
  write(worldId, m => ({ ...m, skipped: added(m.skipped, character) }));
}

export function rememberOffered(worldId: string): void {
  if (!placeMemory(worldId).offered) write(worldId, m => ({ ...m, offered: true }));
}

export function setPlaceOffersOff(worldId: string, off: boolean): void {
  write(worldId, m => ({ ...m, off }));
}

/** Element ids moved (a re-key): the memory follows. */
export function rekeyPlaceMemory(worldId: string, map: ReadonlyMap<string, string>): void {
  if (!readAll()[worldId]) return;
  const move = (id: string): string => map.get(id) ?? id;
  write(worldId, m => ({
    ...m,
    ...(m.last ? { last: move(m.last) } : {}),
    hand: (m.hand ?? []).map(move),
    skipped: (m.skipped ?? []).map(move),
  }));
}
