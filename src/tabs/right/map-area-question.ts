/**
 * "What is The island?" asked and answered in the bar over the map (DESIGN_MAPS.md §3.10). The rule is
 * `core/area-question.ts`; the bar is `map-after-bar.ts`; here stand what it asks about and what its first answer
 * writes: a Location for the area, then the Location's own link up to it. Nothing is written without that press.
 */
import { areaQuestion, locationOfZone, mayHold, namesake, type CameOntoMap } from '../../core/area-question';
import { isFilled, linkIdOf } from '../../core/guide';
import { mayAdd, mayChange } from '../../core/may-change';
import { getState } from '../../core/state';
import { strandView } from '../../core/strand';
import { linesOf, noteStrandLine } from '../../core/strand-lines';
import { nameOrUnnamed } from '../../core/type-words';
import type { Element } from '../../core/types';
import { worldIsViewOnly } from '../../core/view-only';
import type { FolderStore } from '../../store/folder-store';
import { isKeptHere } from '../../sync/sync-attach';
import { isTourFlagActive } from '../../tour/tour-flag';
import type { MapTabCacheEntry } from './map-tab-cache';

export interface AreaAsked {
  zone: { id: string; name: string };
  /** The Location that lies in it; its name as a sentence begins with it. */
  location: { id: string; name: string };
  /** The area is a Location by now and only the link up is missing: the first answer alone stands. */
  rest?: true;
}

/** "Only an area", in this browser's record beside the strand's lines, so it follows a re-key and never leaves here. */
const settledKey = (zoneId: string): string => `area:${zoneId}`;
const entryOf = (worldId: string) => getState().registry.worlds.find(w => w.id === worldId);

/** What the bar asks after something came onto this map, or null. */
export function askedOn(entry: MapTabCacheEntry, came: CameOntoMap): AreaAsked | null {
  const s = getState();
  const world = entryOf(entry.worldId);
  if (s.active?.worldId !== entry.worldId || worldIsViewOnly() || world?.demo === true || isTourFlagActive() || !mayAdd(world)) return null;
  const settled = new Set(linesOf(world).hidden);
  const q = areaQuestion(came, s.data.elements, {
    mapId: entry.mapId,
    settled: id => settled.has(settledKey(id)),
    may: el => mayChange(world, el),
    seen: id => entry.zoneOverlay?.isZoneVisible(id) ?? true,
    first: strandView(s.active.meta, s.data.elements, e => isKeptHere(entry.worldId, e)).location?.id ?? null,
  });
  return q && { zone: { id: q.zone.id, name: nameOrUnnamed(q.zone) }, location: { id: q.location.id, name: nameOrUnnamed(q.location, { start: true }) } };
}

export const onlyAnArea = (worldId: string, zoneId: string): void => noteStrandLine(worldId, 'hidden', settledKey(zoneId));

/** What came of the first answer. No `island`: nothing was written. `err`: the write after what stands failed. */
export interface AreaAnswered { island: Element | null; inIt: boolean; err?: unknown }

const link = (el: Element | null | undefined, field: 'zone' | 'parent_location'): unknown => (el as unknown as Record<string, unknown> | null | undefined)?.[field];

/**
 * Somewhere one can go: the area's Location, then the link up to it, each compared inside its own write. The folder is
 * read first, so a second press, whatever the first one left, finds the Location the area has and makes no other.
 */
export async function makeSomewhere(store: Pick<FolderStore, 'listElements' | 'createElement' | 'updateElementWith'>, worldId: string, q: AreaAsked): Promise<AreaAnswered> {
  let island: Element | null = null;
  try {
    const all = await store.listElements();
    const zone = all.find(e => e.id === q.zone.id && e.type === 'zone');
    if (!zone || !all.some(e => e.id === q.location.id)) return { island: null, inIt: false };
    island = locationOfZone(zone.id, all) ?? null;
    const twin = island ? null : namesake(zone, q.location.id, all, el => mayChange(entryOf(worldId), el));
    if (twin) {
      const now = await store.updateElementWith(twin.id, el => (isFilled(link(el, 'zone')) ? null : { zone: zone.id } as Partial<Element>));
      if (linkIdOf(link(now, 'zone')) === zone.id) island = now;
    }
    island ??= await store.createElement('location', { name: zone.name, zone: zone.id } as Partial<Element>);
    // One that got the area meanwhile may lie in this Location itself: then neither is put in the other.
    if (!mayHold(island.id, q.location.id, all)) return { island, inIt: false };
    const up = island.id;
    const now = await store.updateElementWith(q.location.id, el => (isFilled(link(el, 'parent_location')) ? null : { parent_location: up } as Partial<Element>));
    return { island, inIt: linkIdOf(link(now, 'parent_location')) === up };
  } catch (err) {
    return { island, inIt: false, err };
  }
}
