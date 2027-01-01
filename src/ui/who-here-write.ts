/**
 * What "Who is here?" on a Location's page writes (Atlas 1.170.0): a new Character with that name and that
 * `location`, in one create, or the `location` of somebody the world has already. Each reads the folder at its turn,
 * not the page. They go one at a time, in the order they were asked for, so two names typed quickly are two people
 * and the same name typed twice is one. A world is left only once they are through.
 *
 *   A create that fails can have written its file all the same: a folder kept by a sync service or read by a virus
 *   scanner refuses the look that follows the write. So the folder is asked once more before anybody is called not
 *   saved, and a name tried again brings the id it was tried with, which is the same file and never a second person.
 */
import type { Element } from '../core/types';
import { getState } from '../core/state';
import { onLeaveWorld } from '../core/leave-flush';
import { mayAdd, mayChange } from '../core/may-change';
import { belongView } from '../core/short-page';
import { singleStillDrawn } from '../core/strand';
import { nameIn } from '../core/strand-ties';
import { putByHand } from '../core/standing';
import { sameNameHere } from '../core/who-here';
import { noteHand } from './guide-note';
import { showProblem } from './problem-fixes';
import { pressTie } from './strand-three-write';
import { refreshSaid, stillHere, storeFor, type Store } from './strand-write';
import { toastManager } from './toast-manager';
// view-only-ok: both start at strand-write.ts's storeFor, which asks worldIsViewOnly.

export type WhoOutcome =
  /** Here now, by the Character's id. */
  | { result: 'wrote'; id: string }
  /** Somebody of that name is here already: nothing made. */
  | { result: 'there'; words: string }
  /** Nothing written; `words` says why as a sentence, null when it was said as a problem. */
  | { result: 'not'; words: string | null };

let last: Promise<unknown> = Promise.resolve();
function inTurn(write: () => Promise<WhoOutcome>): Promise<WhoOutcome> {
  const mine = last.then(write);
  last = mine.catch(() => undefined);
  return mine;
}
onLeaveWorld(async () => { await last; });

const entryNow = (worldId: string) => getState().registry.worlds.find(w => w.id === worldId);
const LOCATION_GONE = 'this Location is not in this world any more.';

/** The words when somebody of that name is here. */
export const thereWords = (el: Element): string => `${nameIn(el, true)} is here already.`;

/** Is somebody of this id in the folder now, whatever the create said? */
async function foundAfterAll(store: Store, id: string): Promise<Element | null> {
  try {
    await store.rescanDisk();
    return await store.getElement(id);
  } catch { return null; } // the folder can't be read: what the create said stands
}

/** A new Character here. `name` is tidied; `id` is the same for every try at it. */
export const makeHere = (worldId: string, locationId: string, name: string, id: string): Promise<WhoOutcome> => inTurn(async () => {
  const store = storeFor(worldId);
  if (!store || !mayAdd(entryNow(worldId))) return { result: 'not', words: 'nothing can be added to this world now.' };
  let made: Element;
  let asked = false;
  try {
    const all = await store.listElements();
    const gone = !all.some(e => e.id === locationId);
    const same = sameNameHere(all, locationId, name);
    if (gone || same) {
      await refreshSaid(store, worldId, false);
      return same && !gone ? { result: 'there', words: thereWords(same) } : { result: 'not', words: LOCATION_GONE };
    }
    asked = true;
    made = await store.createElement('character', { id, name, location: locationId } as Partial<Element>);
  } catch (err) {
    const found = asked ? await foundAfterAll(store, id) : null;
    if (found) { made = found; console.warn('[who-here] made, though the folder answered with a failure:', err); }
    else {
      showProblem(err, { doing: 'making the Character', worldId, toasts: toastManager });
      return { result: 'not', words: null };
    }
  }
  putByHand(worldId, made.id, locationId);
  await refreshSaid(store, worldId);
  if (stillHere(store, worldId)) {
    noteHand({ kind: 'created', id: made.id });
    noteHand({ kind: 'location-set', character: made.id });
  }
  return { result: 'wrote', id: made.id };
});

/** Somebody of this world here, from where the press said they were (`raw`, as stored): moved meanwhile, nothing is written. */
export const moveHere = (worldId: string, locationId: string, id: string, raw: unknown): Promise<WhoOutcome> => inTurn(async () => {
  const byId = (): Map<string, Element> => new Map((getState().active?.worldId === worldId ? getState().data.elements : []).map(e => [e.id, e] as const));
  const before = byId();
  const el = before.get(id);
  const view = belongView({ page: 'location', holds: 'character', tie: 'here', otherId: id }, locationId, before);
  if (!el || !view) return { result: 'not', words: before.has(locationId) ? 'that Character is not in this world any more.' : LOCATION_GONE };
  // Asked again here: a role can change while the page stands open.
  if (!mayChange(entryNow(worldId), el)) return { result: 'not', words: `you may not change ${nameIn(el)} any more.` };
  const out = await pressTie(worldId, { view: { ...view, raw }, set: true });
  if (out === 'wrote') { putByHand(worldId, id, locationId); return { result: 'wrote', id }; }
  if (out === 'nothing') return { result: 'not', words: 'nothing can be changed in this world now.' };
  const after = byId();
  const now = after.get(id);
  if (!after.has(locationId)) return { result: 'not', words: LOCATION_GONE };
  if (!now) return { result: 'not', words: `${nameIn(el)} is not in this world any more.` };
  // Where they stood as drawn, the write itself failed, and that was said.
  return { result: 'not', words: singleStillDrawn((now as { location?: unknown }).location, raw) ? null : `${nameIn(now)} was moved meanwhile.` };
});
