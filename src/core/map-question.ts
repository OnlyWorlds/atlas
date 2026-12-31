/**
 * "Where is it all?": what a world with its first three is asked next (DESIGN_HOME.md). The whole rule, pure.
 *
 * A Map with nothing on it is no answer: whoever left before drawing is asked again, and the doors then go to that
 * same Map. So nothing has to be remembered about it, and no Map is ever taken back.
 */
import { SERVER_AUTHOR_FIELDS, SERVER_DERIVED_FIELDS, SERVER_STAMP_FIELDS } from './constants';
import { linkIdOf } from './guide';
import { isProposed } from './review-mark';
import type { Element, WorldMap, WorldRegistryEntry } from './types';
import { spatialMapOf } from './world-links';

export interface MapQuestionFacts {
  /** The strand holds all it asks for. */
  whole: boolean;
  /** This person may add here (`gridActsIn`: never in the demo, the tour's world or a view-only one). */
  mayAct: boolean;
  /** Everything a linked world holds has been read in this window (`worldWasRead`): a Map may still be on its way. */
  wasRead: boolean;
  /** "Later" was pressed for this world in this browser. */
  later: boolean;
  /** All of this copy, whatever its status: a proposed or hidden Map is a Map. */
  elements: readonly Element[];
}

/** `map`: the one empty Map to go on with, or null for none yet. Null altogether: nothing is asked. */
export function mapQuestion(f: MapQuestionFacts): { map: WorldMap | null } | null {
  return f.whole && f.mayAct && f.wasRead && !f.later ? firstMapStill(f.elements) : null;
}

/** No Map here holds anything: `map` is the one empty one, or null for none at all. Null altogether: some Map does, or there are several. */
export function firstMapStill(elements: readonly Element[]): { map: WorldMap | null } | null {
  const maps = elements.filter((e): e is WorldMap => e.type === 'map');
  if (maps.length === 0) return { map: null };
  const [map] = maps;
  if (maps.length > 1 || map.image_url || map.image_media_id) return null;
  return isOnMap(map.id, elements) ? null : { map };
}

/**
 * May somebody begin the world's first map (the line over the Location's box, and both doors)? Where no Map holds
 * anything, and where the only ones are proposals nobody took yet, which are no Map to put a Location on.
 */
export const mayBeginMap = (elements: readonly Element[]): { map: WorldMap | null } | null =>
  firstMapStill(elements) ?? (elements.every(e => e.type !== 'map' || isProposed(e)) ? { map: null } : null);

const isOnMap = (mapId: string, elements: readonly Element[]): boolean =>
  elements.some(e => (e.type === 'marker' || e.type === 'pin') && spatialMapOf(e) === mapId);

/** What every Map has of itself, or a server says about one: no word of anybody's about this one. */
const OF_ITSELF = new Set<string>(['id', 'type', 'name', 'width', 'height', 'local_updated_at', 'server_updated_at',
  ...SERVER_STAMP_FIELDS, ...SERVER_AUTHOR_FIELDS, ...SERVER_DERIVED_FIELDS]);

const filled = (v: unknown): boolean =>
  !(v === undefined || v === null || v === '' || v === 0 || v === false || (typeof v === 'object' && Object.keys(v as object).length === 0));

/**
 * May a door take this Map for the world's first one? Only a bare one, which nobody meant for something else: no field
 * filled beside its name and size (a picture, a description, a Map above it, a mark), and made by this person where
 * the file says by whom. Asked of the body as it is inside the write too.
 */
export function isBareMap(map: Element, entry: WorldRegistryEntry | undefined): boolean {
  const body = map as unknown as Record<string, unknown>;
  if (Object.entries(body).some(([k, v]) => !OF_ITSELF.has(k) && filled(v))) return false;
  const by = body.created_by;
  if (by === undefined || by === '') return true; // made here, and not read back yet
  const role = entry?.api?.member_role ?? entry?.api?.seat?.role ?? 'owner';
  return by === null ? role === 'owner' : typeof by === 'string' && by === entry?.api?.membership;
}

/** The same with what is around it: nothing on it, and no Map under it. */
export const isBareAmong = (map: Element, elements: readonly Element[], entry: WorldRegistryEntry | undefined): boolean =>
  isBareMap(map, entry) && !isOnMap(map.id, elements)
  && !elements.some(e => e.type === 'map' && linkIdOf((e as unknown as Record<string, unknown>).parent_map) === map.id);

/** The Map's shorter side, as every Map with no picture has it. */
const SHORT = 2000;
const LONG = 4000;

/** A Map in the proportions of the pane it opens in, so a whole phone's screen is map; a pane nobody can measure gets the square. */
export function mapSizeFor(pane: { width: number; height: number }): { width: number; height: number } {
  const { width: w, height: h } = pane;
  if (!(w > 0 && h > 0)) return { width: SHORT, height: SHORT };
  const long = Math.min(LONG, Math.round((SHORT * Math.max(w, h)) / Math.min(w, h)));
  return w < h ? { width: SHORT, height: long } : { width: long, height: SHORT };
}
