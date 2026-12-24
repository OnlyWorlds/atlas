/**
 * The Data room with no world open (1.129.0): the review offers the worlds a person has beside a new one,
 * so part two of a story, pasted the next day, does not become a second world with everybody in it twice.
 * Pure: which worlds, and in which order. The press opens the world; nothing is imported by it.
 */

import type { WorldsRegistry, WorldRegistryEntry } from '../core/types';
import { mayChangeWorld } from '../core/may-change';
import { DEMO_WORLD_ID } from '../core/moppetopia';
import { findWorldByOwIdentity } from '../registry/registry';
import { escapeText } from '../core/dom-utils';

/** Worlds named before the rest are counted. */
export const WORLDS_NAMED = 3;

/**
 * The person's own worlds that take an import, the last opened first: never a world only viewed, one of
 * somebody else's, the tour's, Moppetopia, or one whose storage the browser cleared.
 */
export function worldsToAddTo(reg: WorldsRegistry): WorldRegistryEntry[] {
  const demo = findWorldByOwIdentity(reg, DEMO_WORLD_ID)?.id;
  return reg.worlds
    .filter(w => mayChangeWorld(w) && w.demo !== true && !w.cleared_at && w.id !== demo)
    .map((w, i) => ({ w, i, at: Date.parse(w.last_opened_at ?? '') || 0 }))
    .sort((a, b) => (b.at - a.at) || (a.i - b.i))
    .map(r => r.w);
}

/** The line and its presses, or nothing with no world to offer. `opening`: one of them is on its way. */
export function addToHtml(worlds: readonly WorldRegistryEntry[], opening: boolean): string {
  if (worlds.length === 0) return '';
  const more = worlds.length - WORLDS_NAMED;
  return `<div class="atlas-import-into" data-role="add-into" role="group" aria-labelledby="atlas-import-into-line">
      <span id="atlas-import-into-line">Or add it to a world you have</span>
      ${worlds.slice(0, WORLDS_NAMED).map(w => `<button type="button" class="atlas-btn-ghost" data-action="add-into" data-world="${escapeText(w.id)}" ${opening ? 'disabled' : ''}><bdi>${escapeText(w.name)}</bdi></button>`).join('')}
      ${more > 0 ? `<span class="atlas-import-into-more">and ${more} more in the sidebar</span>` : ''}
    </div>`;
}
