/**
 * A wood on a map with no picture (DESIGN_MAPS.md §3.12): an area that wears it has exactly this green as its own
 * colour, and nothing else is written. Here stand the rules: which area is offered the green and which the sea, which
 * wears it, and how that one is drawn.
 *
 * Pure: no DOM, no Leaflet, no state. The press is `map-after-bar.ts`, what lies over what `zone-woods.ts`, the drawing
 * `ZoneOverlay` by `map-tab-zones.ts`.
 */
import { mapStyleOf, type InkTreatment } from '../../core/map-ink';
import type { Element, WorldMap } from '../../core/types';
import { layoutUnderlayFor } from './layout-underlay';
import { pickMapImageSource } from './map-image-source';
import { isChosen, isWaterArea } from './map-sea';

/** The green a press writes, and the ground of a wood where it is drawn. */
export const WOOD_COLOUR = '#3b5740';

const WOOD_WORDS = new Set(['wood', 'woods', 'forest', 'forests', 'grove', 'groves', 'trees', 'jungle', 'jungles', 'copse', 'copses']);

/** The name holds one of these (in small letters) as a word of its own, in any case. */
export const holdsWord = (name: unknown, words: ReadonlySet<string>): boolean =>
  typeof name === 'string' && name.normalize('NFC').toLowerCase().split(/[^\p{L}\p{M}\p{N}]+/u).some(w => words.has(w));

/** The name is a wood's: "The old wood", not "Elwood" or "Hollywood". */
export const namesWood = (name: unknown): boolean => holdsWord(name, WOOD_WORDS);

/** A colour out of a file is this one (in small letters), whoever wrote it and in whatever letters. */
export const isColour = (colour: unknown, hex: string): boolean => typeof colour === 'string' && colour.trim().toLowerCase() === hex;

/** The area's own colour is this green. */
export const isWoodColour = (colour: unknown): boolean => isColour(colour, WOOD_COLOUR);

/** What the bar offers for an area, by its name: the green or the sea. A lake called Forest Lake is water. */
export const groundOffered = (name: unknown, subtype: unknown): 'green' | 'sea' =>
  (namesWood(name) && !isWaterArea('polygon', subtype) ? 'green' : 'sea');

type MapFields = Parameters<typeof pickMapImageSource>[0] & { atlas_map_style?: unknown };

/** Something is painted under what is drawn: the Map's own picture, or the one of the Map it is laid out over. */
export function hasPicture(map: MapFields, elements: readonly Element[]): boolean {
  return pickMapImageSource(map).kind !== 'flat' || Boolean(layoutUnderlayFor(map as WorldMap, elements)?.source);
}

/** The green may be offered on it, and a track's sand be written (`map-track.ts`): no picture and no style, one of a later Atlas included. */
export const mayHoldWoods = (map: MapFields, elements: readonly Element[]): boolean =>
  !isChosen(map.atlas_map_style) && !hasPicture(map, elements);

/** An area of this green is drawn as a wood on it, a line of sand as a track. Under a picture it is a plain green area; a style draws its zones itself. */
export const drawsWoods = (map: MapFields, elements: readonly Element[]): boolean =>
  !mapStyleOf(map) && !hasPicture(map, elements);

export const isWood = (shape: 'polygon' | 'line', own: unknown): boolean => shape === 'polygon' && isWoodColour(own);

/** Nobody gave it a colour, neither its own nor its kind's by a world style rule. */
export const isUncoloured = (own: unknown, byRule: unknown): boolean => !isChosen(own) && !isChosen(byRule);

/** The green may be put on it: an area with no colour. */
export const mayTakeGreen = (shape: 'polygon' | 'line', own: unknown, byRule: unknown): boolean =>
  shape === 'polygon' && isUncoloured(own, byRule);

/** A wood: its ground with a few crowns on it, and a hem of small crowns, a row of round dots along the outline. */
export const WOOD: InkTreatment = {
  kind: 'forest', stroke: '#8fb088', weight: 0, strokeOpacity: 1, pattern: 'crowns', rough: 0, layer: 4,
  wood: {
    // One in the open, and one step darker the wood that lies in a wood, however deep.
    steps: [
      { ground: WOOD_COLOUR, hem: '#8fb088', crown: '#54755a' },
      { ground: '#294130', hem: '#6f9670', crown: '#3f5f48' },
    ],
    // The light dots, and the ground's on them: what is left of the light ones is the crowns' upper line.
    apart: 9, dot: 12.6, inner: 9.8,
  },
};
