/**
 * The right pane's tab in front (DESIGN_MAPS §5). A map tab stays open when another world is opened, and waits for its
 * own world: in any other it is never the one in front, and it stands behind that world's own tabs. Asked at the
 * drawing, never written, so whoever goes back to its world having chosen nothing else finds it in front.
 */
import type { Element, RightTabRef } from '../../core/types';

interface Looked {
  active: { worldId: string } | null;
  data: { elements: readonly Element[] };
  ui: { rightTabs: readonly RightTabRef[]; rightActiveIndex: number };
}

/** A tab of a map of another world. One of this world whose map is gone is not: its tab says so itself. */
export function ofAnotherWorld(tab: RightTabRef | undefined, { active, data }: Pick<Looked, 'active' | 'data'>): boolean {
  return tab?.kind === 'map' && tab.worldId !== active?.worldId
    && !data.elements.some(e => e.type === 'map' && e.id === tab.mapId);
}

/** The place in the list of the tab in front: the chosen one, and the map list where that is another world's map. */
export function frontIndex(s: Looked): number {
  const { rightTabs, rightActiveIndex } = s.ui;
  return ofAnotherWorld(rightTabs[rightActiveIndex], s) ? rightTabs.findIndex(t => t.kind === 'map-index') : rightActiveIndex;
}

export const frontTab = (s: Looked): RightTabRef | undefined => s.ui.rightTabs[frontIndex(s)];
