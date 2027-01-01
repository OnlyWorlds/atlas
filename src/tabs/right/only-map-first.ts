/**
 * A world with a single Map shows it (Atlas 1.172.0). The right pane began on the map list, and where there is one
 * Map that list is one line, in the place of the very thing somebody drew or came to see.
 *
 *   Once for each world in this browser, as its elements are first read, and only where nothing of anybody's choosing
 *   stands there: the map list, or a map of another world. The Web, the family tree and a map of this world stay. What
 *   is chosen after that stays too, the list as well.
 *   A world that began empty is somebody's own to fill: its first Map opens as it is made, and is not asked here.
 *   On a narrow window the pane stays shut, as before.
 */
import { ONLY_MAP_SHOWN_STORAGE_KEY } from '../../core/constants';
import { prefStore } from '../../core/memory-world';
import { getState, subscribe } from '../../core/state';
import type { Element, RightTabRef, WorldMap } from '../../core/types';
import { isTourFlagActive } from '../../tour/tour-flag';
import { openMapTab } from './map-index-tab';

/** The worlds asked already, the newest last; the oldest go past this many. */
const KEPT = 200;

function asked(): string[] {
  try {
    const list = JSON.parse(prefStore().getItem(ONLY_MAP_SHOWN_STORAGE_KEY) ?? '[]') as unknown;
    return Array.isArray(list) ? list.filter((x): x is string => typeof x === 'string') : [];
  } catch { return []; }
}

/** The Map to show in place of what stands there, or null. */
export function onlyMapToShow(elements: readonly Element[], tab: RightTabRef | undefined): WorldMap | null {
  const maps = elements.filter((e): e is WorldMap => e.type === 'map');
  if (maps.length !== 1) return null;
  if (tab && tab.kind !== 'map-index' && !(tab.kind === 'map' && tab.mapId !== maps[0].id)) return null;
  return maps[0];
}

export function installOnlyMapFirst(): () => void {
  /** The world looked at last: each opening asks once, and a store patch costs one comparison. */
  let looked: string | null = null;
  let waits = false;
  /** What stood there as the world was named: another tab since is a press of somebody's. */
  let began: { worldId: string; tab: RightTabRef | undefined } | null = null;
  const look = (): void => {
    waits = false;
    const { active, data, ui } = getState();
    const worldId = active?.worldId ?? null;
    if (worldId === looked) return;
    if (worldId === null) { looked = began = null; return; }
    const tab = ui.rightTabs[ui.rightActiveIndex];
    if (began?.worldId !== worldId) began = { worldId, tab };
    if (data.loading) return;
    looked = worldId;
    const list = asked();
    if (list.includes(worldId)) return;
    try { prefStore().setItem(ONLY_MAP_SHOWN_STORAGE_KEY, JSON.stringify([...list, worldId].slice(-KEPT))); } catch { return; /* asked at every opening else */ }
    // The tour's own world has had its map shown by the tour, and one pressed meanwhile is somebody's choice.
    if (isTourFlagActive() || began.tab !== tab) return;
    const map = onlyMapToShow(data.elements, tab);
    if (map) openMapTab(map);
  };
  // After the patches that open a world have all landed: one may name the new world over the old one's elements.
  const soon = (): void => {
    if ((getState().active?.worldId ?? null) === looked) { began = null; return; }
    if (!waits) { waits = true; queueMicrotask(look); }
  };
  soon();
  return subscribe(soon);
}
