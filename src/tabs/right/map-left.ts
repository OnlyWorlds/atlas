/** Whether a map is what the person looks at, and a word when they leave it: another tab, another world, its drawer shut. */
import { getState, subscribe } from '../../core/state';
import { isDrawerOpen, isNarrow, onNarrowChange } from '../../layout/narrow-layout';

export function mapShows(mapId: string, worldId: string): boolean {
  const s = getState();
  const tab = s.ui.rightTabs[s.ui.rightActiveIndex];
  return s.active?.worldId === worldId && tab?.kind === 'map' && tab.mapId === mapId && (!isNarrow() || isDrawerOpen('right'));
}

/**
 * Calls `left` each time the map goes out of sight. Looked at a moment after the change, not in it: a press that opens
 * a map changes the address, which shuts the drawer and opens it again.
 */
export function whenMapLeft(mapId: string, worldId: string, left: () => void): () => void {
  let was = mapShows(mapId, worldId);
  let timer: ReturnType<typeof setTimeout> | null = null;
  const look = (): void => {
    timer = null;
    const now = mapShows(mapId, worldId);
    const gone = was && !now;
    was = now;
    if (gone) left();
  };
  const soon = (): void => { timer ??= setTimeout(look, 0); };
  const offs = [subscribe(soon), onNarrowChange(soon)];
  return () => {
    if (timer !== null) clearTimeout(timer);
    for (const off of offs) off();
  };
}
