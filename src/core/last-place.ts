/**
 * Coming back (Atlas 1.182.0, DESIGN_SHELL "Coming back"): the bare address opens the world somebody was in last, where
 * they left off: the page they had open, or Home if it was Home. A list asks a question the person has answered
 * already, so it stands only where there is nothing to go on with.
 *
 *   `noteLastPlace` keeps the address, in this browser only, at every change of it while a world is open. Settings and
 *   the Data room are no place somebody was in the middle of, so what was there before them stays.
 *   `placeToReturnTo` is the whole rule, pure. A question left for next time stands on Home, so Home comes first then.
 *   `returnToLastPlace` puts that address in the place of the bare one before anything reads it; the boot's ordinary
 *   open of the world an address names does the rest (`app.ts`). Every link outranks it.
 */
import { findOutOf } from './find-out';
import { hasPendingJoin } from './join-capture';
import { hasPendingOpen } from './open-capture';
import { hasPendingTake } from './take-capture';
import { mayAdd } from './may-change';
import { isMemoryWorld } from './memory-world';
import {
  elementHash, homeHash, knowledgeHash, knowledgeKnowerHash, mapHash, navigateInPlace, parseHash, shareHash, timelineHash, writingHash, type Route,
} from './router';
import type { Element, WorldRegistryEntry, WorldsRegistry } from './types';
import { storedWorldEntry } from '../registry/registry';
import { isTourFlagActive } from '../tour/tour-flag';

const LAST_PLACE_KEY = 'atlas_last_place_v1';

export interface LastPlace { worldId: string; hash: string }

/** Is this the address of Atlas and nothing more? */
export const isBareAddress = (hash: string): boolean => /^#?\/?$/.test(hash);

/** The address to come back to from this one, in the open world; null where it is no place to come back to. */
export function placeOf(route: Route, worldId: string): string | null {
  if (route.worldId !== null && route.worldId !== worldId) return null; // the next world's address, before it is open
  switch (route.mode) {
    case 'settings': case 'import': return null;
    case 'element': return route.elementId ? elementHash(worldId, route.elementId) : homeHash(worldId);
    case 'map': return route.mapId ? mapHash(worldId, route.mapId, route.elementId) : homeHash(worldId);
    case 'timeline': return timelineHash(worldId, route.elementId);
    case 'writing': return writingHash(worldId, route.narrativeId);
    case 'knowledge':
      if (route.knowerId) return knowledgeKnowerHash(worldId, route.knowerId);
      return knowledgeHash(worldId, route.knowledgeId === 'new' ? undefined : route.knowledgeId);
    case 'share': return shareHash(worldId, route.pageId);
    default: return homeHash(worldId);
  }
}

/** What this tab wrote last, so a redraw writes nothing. */
let noted: string | null = null;

/** Keep where somebody is. Nothing for the tour's world or one read from memory, which are gone when they come back. */
export function noteLastPlace(entry: WorldRegistryEntry | undefined, hash: string = window.location.hash): void {
  if (!entry || entry.demo === true || isMemoryWorld(entry) || isTourFlagActive()) return;
  // Forgotten here or in another tab, its room may still stand for a moment: nothing of it is written back.
  if (!storedWorldEntry(entry.id)) return;
  const place = placeOf(parseHash(hash), entry.id);
  // Settings of a world just opened: that world, from its Home.
  const kept = place ?? (lastPlace()?.worldId === entry.id ? null : homeHash(entry.id));
  if (kept === null || kept === noted) return;
  try {
    localStorage.setItem(LAST_PLACE_KEY, JSON.stringify({ worldId: entry.id, hash: kept } satisfies LastPlace));
    noted = kept;
  } catch { /* a full or refused storage: the registry's own last world is left, from its Home */ }
}

/** As kept; anything that is not an address into the world it names reads as none. */
export function lastPlace(): LastPlace | null {
  try {
    const r = JSON.parse(localStorage.getItem(LAST_PLACE_KEY) ?? 'null') as Partial<LastPlace> | null;
    if (!r || typeof r.worldId !== 'string' || typeof r.hash !== 'string') return null;
    return parseHash(r.hash).worldId === r.worldId ? { worldId: r.worldId, hash: r.hash } : null;
  } catch {
    return null;
  }
}

/** The world somebody was in last, as the list has it: what the last place names, else the one the list calls open. */
export function lastWorld(reg: WorldsRegistry, last: LastPlace | null): WorldRegistryEntry | undefined {
  const may = (id: string | undefined): WorldRegistryEntry | undefined => reg.worlds.find(w => w.id === id && w.demo !== true && !isMemoryWorld(w));
  return may(last?.worldId) ?? may(reg.active_world_id);
}

/** Where the bare address leads; null for the list. */
export function placeToReturnTo(reg: WorldsRegistry, last: LastPlace | null): string | null {
  const entry = lastWorld(reg, last);
  if (!entry || entry.cleared_at) return null;
  if (last?.worldId !== entry.id || (findOutOf(entry) && mayAdd(entry))) return homeHash(entry.id);
  return last.hash;
}

/** The world this start came back to by itself, until it is open: nobody asked for its page by name. */
let cameBackTo: string | null = null;

/** At the start, before anything reads the address. The world it now names, or null where the address stays as it is. */
export function returnToLastPlace(reg: WorldsRegistry): string | null {
  cameBackTo = null;
  if (!isBareAddress(window.location.hash) || isTourFlagActive() || hasPendingJoin() || hasPendingOpen() || hasPendingTake()) return null;
  const place = placeToReturnTo(reg, lastPlace());
  if (place === null) return null;
  history.replaceState(history.state, '', place);
  return cameBackTo = parseHash(place).worldId;
}

/**
 * A world is open, by the start, the press on the first screen or its row in the list. The mark of an open that never
 * ended goes. Was it the one come back to, a page that is gone since gives way to Home; an address somebody asked for
 * keeps saying that what it names is not here.
 */
export function noteOpened(worldId: string, elements: readonly Pick<Element, 'id'>[]): void {
  if (neverEnded(worldId)) unmark();
  const back = cameBackTo === worldId;
  cameBackTo = null;
  if (!back) return;
  const now = parseHash(window.location.hash);
  if (now.worldId === worldId && placeIsGone(now, elements)) navigateInPlace(homeHash(worldId));
}

const OPENING_KEY = 'atlas_start_opening_v1';
/** An open that ends before this is no reason to stop the next one: the tab was closed, or went on to another page. */
const OPENING_SHORT_MS = 10_000;
const unmark = (): void => { try { localStorage.removeItem(OPENING_KEY); } catch { /* none was written */ } };

/**
 * The start opens a world by itself: a mark stands while it does, and is taken off by what this answers. Left standing
 * (the open never ended, or took the tab with it), the next start does not try again by itself (`neverEnded`): the bare
 * address would otherwise open nothing but that, for ever.
 */
export function markOpening(worldId: string): () => void {
  const since = Date.now();
  const off = (): void => {
    window.removeEventListener('pagehide', left);
    unmark();
  };
  const left = (): void => { if (Date.now() - since < OPENING_SHORT_MS) off(); };
  try { localStorage.setItem(OPENING_KEY, worldId); } catch { /* the open goes on unmarked */ }
  window.addEventListener('pagehide', left);
  return off;
}

/** The last start's own open of this world never ended, and it has not been opened since. */
export function neverEnded(worldId: string): boolean {
  try { return localStorage.getItem(OPENING_KEY) === worldId; } catch { return false; }
}

/** The tab is left: where it is counts as the last place, though another tab has moved since. */
export function noteAgain(entry: WorldRegistryEntry | undefined): void {
  noted = null;
  noteLastPlace(entry);
}

/** Does the address name something the world no longer holds (deleted in another tab, or by somebody else)? */
export function placeIsGone(route: Route, elements: readonly Pick<Element, 'id'>[]): boolean {
  const named = [route.elementId, route.mapId, route.narrativeId, route.knowledgeId, route.knowerId, route.pageId];
  return named.some(id => id !== undefined && !elements.some(e => e.id === id));
}

/** Test seam: another tab, or the page opened anew. */
export function resetLastPlaceForTests(): void { noted = null; cameBackTo = null; }
