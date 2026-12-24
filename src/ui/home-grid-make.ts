/**
 * The + square's make (the home that grows): a name typed in place, Enter
 * keeps it. The same write the create dialog makes (the store's create, the
 * list refreshed, a push asked for a synced world) and the same gesture
 * reported to the guide. The square stays on Home; the first page's one name
 * (`middle/home-one-person.ts`) opens the page of what it made.
 */

import type { Element, ElementType } from '../core/types';
import { getState, patchSlice } from '../core/state';
import { getActiveStore } from '../core/active-store';
import { requestPushIfLinked } from '../sync/sync-attach';
import { TEMPORAL_TYPE_FIELDS } from '../visualization/timeline/temporal-fields';
import { reportGesture } from './guide-note';
import { worldIsViewOnly } from '../core/view-only';
import { elementHash, navigate } from '../core/router';
import { elementPageHeading, focusArrival } from './focus-arrival';

export interface Made { id: string; type: ElementType }

/**
 * Make an element of `type` named `name`; an Event takes `year` in its start field when given. Null when no
 * world is open. `open`: its page opens, before the guide hears of it, so a note lands where the person is.
 */
export async function makeFromSquare(type: ElementType, name: string, year?: number | null, opts: { open?: boolean } = {}): Promise<Made | null> {
  const store = getActiveStore();
  const worldId = getState().active?.worldId;
  // A view-only world draws no + square; this is the write's own refusal too.
  if (!store || !worldId || worldIsViewOnly()) return null;
  const start = TEMPORAL_TYPE_FIELDS[type]?.start;
  const dated = start && typeof year === 'number' && Number.isFinite(year) ? { [start]: year } : {};
  const el = await store.createElement(type, { ...dated, name } as Partial<Element>);
  // A world switched while the make ran: the old world's list never patches the new one's state.
  const here = (): boolean => getState().active?.worldId === worldId && getActiveStore() === store;
  if (!here()) return null;
  const elements = await store.listElements();
  if (!here()) return null;
  patchSlice('data', { elements });
  requestPushIfLinked();
  if (opts.open) {
    patchSlice('ui', { ...getState().ui, selectedElementId: el.id });
    navigate(elementHash(worldId, el.id));
    focusArrival(elementPageHeading(el.id));
  }
  reportGesture({ kind: 'created', id: el.id });
  return { id: el.id, type };
}
