/**
 * A track and a road on a map with no picture (DESIGN_MAPS.md §3.14): a line that wears one has exactly this sand as its
 * own colour and one of four words in its name. The sand is written once, as the line is kept; how it is drawn is read
 * from the two and written nowhere.
 *
 * Pure: no DOM, no Leaflet, no state. The write is `zone-keep.ts`, asked for by `zone-drawing.ts`; the drawing
 * `ZoneOverlay` by `map-tab-zones.ts`.
 */
import type { InkTreatment } from '../../core/map-ink';
import type { ResolvedStyle } from '../../core/world-styles';
import { isChosen } from './map-sea';
import { holdsWord, isColour } from './map-wood';

/** The sand a kept track is written with, the colour of an island's shore (`ISLAND`). */
export const TRACK_COLOUR = '#d8cda6';
/** The dark a line of sand lies on, to be told from a wood and from an island's own sand. */
const BED_COLOUR = '#1b1a14';

const ROAD_WORDS = new Set(['road']);
const TRACK_WORDS = new Set(['track', 'path', 'way', 'road']);

/** Dashes on a narrow bed. */
export const TRACK: InkTreatment = {
  kind: 'road', stroke: TRACK_COLOUR, weight: 2.1, strokeOpacity: 1, dash: '6 6.5', rough: 0, layer: 5,
  bed: { color: BED_COLOUR, opacity: 0.42, width: 4.6 },
};
/** Whole, and wider. */
export const ROAD: InkTreatment = {
  kind: 'road', stroke: TRACK_COLOUR, weight: 3.2, strokeOpacity: 1, rough: 0, layer: 5,
  bed: { color: BED_COLOUR, opacity: 0.55, width: 6.4 },
};

/** The name holds a track's word as a word of its own: "The old road", not "Broadway" or "Pathfinder". */
export const namesTrack = (name: unknown): boolean => holdsWord(name, TRACK_WORDS);

/** A world style rule says how such a line is drawn, its colour, its width or its stroke: that wins whole. */
export const isRuled = ({ color, weight, dash }: ResolvedStyle): boolean => [color, weight, dash].some(isChosen);

/** How a line of this colour and name is drawn on a Map that draws them (`drawsWoods`): a name with both words is a road's. */
export function trackLook(shape: 'polygon' | 'line', own: unknown, name: unknown, byRule: ResolvedStyle): InkTreatment | undefined {
  if (shape !== 'line' || !isColour(own, TRACK_COLOUR) || !namesTrack(name) || isRuled(byRule)) return undefined;
  return holdsWord(name, ROAD_WORDS) ? ROAD : TRACK;
}
