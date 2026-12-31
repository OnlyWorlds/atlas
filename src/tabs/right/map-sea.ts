/**
 * The sea round what is drawn on a map with no picture (DESIGN_MAPS.md §3.11): a Map that wears it has exactly this
 * water as its Background colour, and nothing else is written. Here stand the rules: which Map may be offered it, which
 * wears it, which of its areas is a plain one, and how that one is drawn.
 *
 * Pure: no DOM, no Leaflet, no state. The press is `map-after-bar.ts`, the drawing `ZoneOverlay` by `map-tab-zones.ts`.
 */
import { mapStyleOf, zoneKindOf, type InkTreatment } from '../../core/map-ink';
import type { Element, WorldMap } from '../../core/types';
import { layoutUnderlayFor } from './layout-underlay';
import { pickMapImageSource } from './map-image-source';

/** The water a press writes, and open water where it is drawn. */
export const SEA_COLOUR = '#0c2531';

type SeaFields = Parameters<typeof pickMapImageSource>[0] & { background_color?: unknown; atlas_map_style?: unknown };

/** Something stands in the field, text or not: somebody chose it. */
export const isChosen = (v: unknown): boolean => v !== undefined && v !== null && !(typeof v === 'string' && v.trim() === '');

/** The Map's own colour is this water, whoever wrote it and in whatever letters. */
export function isSeaColour(colour: unknown): boolean {
  return typeof colour === 'string' && colour.trim().toLowerCase() === SEA_COLOUR;
}

/** The sea may be put on it: no picture, no style, no colour of its own. */
export function mayTakeSea(map: SeaFields): boolean {
  return pickMapImageSource(map).kind === 'flat' && !isChosen(map.background_color) && !isChosen(map.atlas_map_style);
}

/** Its canvas is water to the pane's edge. Not where it is laid out over another Map's ground: that is what one sees on it. */
export function wearsSea(map: SeaFields, elements: readonly Element[]): boolean {
  return isSeaColour(map.background_color) && pickMapImageSource(map).kind === 'flat' && !layoutUnderlayFor(map as WorldMap, elements);
}

/** Its plain areas are islands too: a style draws its zones itself. */
export function hasIslands(map: SeaFields, elements: readonly Element[]): boolean {
  return wearsSea(map, elements) && !mapStyleOf(map);
}

/** An area whose kind is water, a lake or a sea: no land, but it lies among the land by its size. */
export function isWaterArea(shape: 'polygon' | 'line', subtype: unknown): boolean {
  const kind = shape === 'polygon' ? zoneKindOf(subtype) : undefined;
  return kind === 'lake' || kind === 'sea';
}

/** Land: an area nobody gave a colour, neither by itself (`own`) nor by its kind (`byRule`), and no water. */
export function isPlainArea(shape: 'polygon' | 'line', own: unknown, byRule: unknown, subtype: unknown): boolean {
  return shape === 'polygon' && !isChosen(own) && !isChosen(byRule) && !isWaterArea(shape, subtype);
}

/** Each line round the shore: how far out in px, its colour, and the water between it and the shore. */
const LINES: ReadonlyArray<readonly [out: number, line: string, water: string]> = [
  [34, '#143643', SEA_COLOUR],
  [21, '#1b4655', '#0e2a37'],
  [11, '#25596a', '#11313f'],
];
const LINE_PX = 1.4;

/** An island: sand with a shore, three lines round it. */
export const ISLAND: InkTreatment = {
  kind: 'landmass', stroke: '#d8cda6', weight: 2, strokeOpacity: 1, fill: '#6f6a50', rough: 0, layer: 2, island: true,
  // A band is a stroke along the shore, so it reaches half its width out; the water over it leaves its rim.
  shore: LINES.flatMap(([out, line, water]) => [{ color: line, width: 2 * out + LINE_PX }, { color: water, width: 2 * out - LINE_PX }]),
};
