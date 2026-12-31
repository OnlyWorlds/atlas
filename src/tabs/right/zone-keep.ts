/**
 * Keeping a drawn shape: one Zone and a Marker for each of its points, or none of them. Every id is chosen before its
 * write, so a Keep that fails part of the way takes back exactly what it wrote and nothing else; an id it could not
 * take back is handed to the next try, which begins with it. No half a Zone stays, and a second try makes no twin.
 */
import type { FolderStore } from '../../store/folder-store';
import { newElementId } from '../../store/folder-store';
import type { Zone } from '../../core/types';
import type { Point } from '../../visualization/leaflet-2d/ZoneGeometry';
import { supertypeForNewZone } from '../../core/zone-shape-word';
import type { DrawMode } from './zone-stroke';
// view-only-ok: only a drawing keeps a shape, and none begins on a view-only world (zone-drawing.ts, conv. 149).

export interface ShapeToKeep {
  mapId: string;
  mode: DrawMode;
  points: readonly Point[];
  name: string;
  supertype?: string;
  subtype?: string;
  /** Its own colour, where its name gives it one (`map-track.ts`). */
  color?: string;
}

export type KeepResult =
  | { ok: true; zone: Zone }
  /** `gone`: its Map is not in the world any more. `left`: ids of this Keep still to be taken back. */
  | { ok: false; gone: boolean; err: unknown; left: string[] };

type KeepStore = Pick<FolderStore, 'getElement' | 'createZone' | 'createMarker' | 'deleteElement'>;

/** Takes back what a Keep wrote, the last first; the ids that would not go. */
export async function takeBack(store: Pick<KeepStore, 'deleteElement'>, ids: readonly string[]): Promise<string[]> {
  const left: string[] = [];
  for (const id of [...ids].reverse()) {
    try { await store.deleteElement(id, { cascade: false }); } catch { left.unshift(id); }
  }
  return left;
}

export async function keepShape(store: KeepStore, s: ShapeToKeep, before: readonly string[] = []): Promise<KeepResult> {
  const still = await takeBack(store, before);
  if (still.length > 0) return { ok: false, gone: false, err: new Error('what an earlier try wrote could not be taken back'), left: still };
  const written: string[] = [];
  const hasMap = async (): Promise<boolean> => (await store.getElement(s.mapId)) !== null;
  try {
    if (!(await hasMap())) return { ok: false, gone: true, err: null, left: [] };
    // The standard's shape says polygon or line for every reader; `atlas_shape` says it for an Atlas before 1.75, and
    // an empty supertype takes the shape's word for readers that know neither.
    const zoneId = newElementId();
    written.push(zoneId);
    const zone = await store.createZone({
      id: zoneId,
      name: s.name,
      supertype: supertypeForNewZone(s.supertype, s.mode),
      subtype: s.subtype,
      shape: s.mode,
      atlas_shape: s.mode,
      ...(s.color ? { atlas_color: s.color } : {}),
    } as Partial<Zone>);
    for (const [order, p] of s.points.entries()) {
      const id = newElementId();
      written.push(id);
      await store.createMarker({ id, name: '', map_id: s.mapId, zone_id: zoneId, x: p.x, y: p.y, order });
    }
    // Sixty files take a while: the Map may have been deleted under them.
    if (!(await hasMap())) return { ok: false, gone: true, err: null, left: await takeBack(store, written) };
    return { ok: true, zone };
  } catch (err) {
    return { ok: false, gone: false, err, left: await takeBack(store, written) };
  }
}
