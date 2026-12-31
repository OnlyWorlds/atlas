/**
 * "Where is it all?": what a world with its first three is asked next (DESIGN_HOME.md). The whole rule, pure.
 *
 * A Map with nothing on it is no answer: whoever left before drawing is asked again, and the doors then go to that
 * same Map. So nothing has to be remembered about it, and no Map is ever taken back.
 */
import type { Element, WorldMap } from './types';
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
  if (!f.whole || !f.mayAct || !f.wasRead || f.later) return null;
  const maps = f.elements.filter((e): e is WorldMap => e.type === 'map');
  if (maps.length === 0) return { map: null };
  const [map] = maps;
  if (maps.length > 1 || map.image_url || map.image_media_id) return null;
  return f.elements.some(e => (e.type === 'marker' || e.type === 'pin') && spatialMapOf(e) === map.id) ? null : { map };
}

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
