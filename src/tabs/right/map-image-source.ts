/**
 * Image source selection for map rendering.
 *
 * Pure helper extracted from map-tab so the precedence rule is
 * unit-testable without a Leaflet DOM mount.
 *
 * Rule (DESIGN_MAPS.md §4): image_url is canonical and wins. image_media_id
 * is the atlas-local fallback used only when no URL is set.
 *
 *   1. image_url an address                  → { kind: 'url', url }
 *      (a path of the world's folder, `core/own-picture.ts`, is none: the Map
 *      goes on to its own file, which can still be put online)
 *   2. image_media_id present                → { kind: 'local', mediaId }
 *   3. neither                               → { kind: 'flat' } (the sized
 *      flat canvas — imageless maps are first-class)
 */

import type { WorldMap } from '../../core/types';
import { pictureAddress } from '../../core/own-picture';

export type MapImageSource =
  | { kind: 'url'; url: string }
  | { kind: 'local'; mediaId: string }
  | { kind: 'flat' };

export function pickMapImageSource(map: Pick<WorldMap, 'image_url' | 'image_media_id'>): MapImageSource {
  const url = pictureAddress(map.image_url);
  if (url) return { kind: 'url', url };
  if (map.image_media_id) return { kind: 'local', mediaId: map.image_media_id };
  return { kind: 'flat' };
}
