/**
 * The two writes of the line that says who a Character is to another (`core/tie-line.ts`, Atlas 1.150.0): the
 * one Relation a word becomes, and that Relation taken away again. Both read the folder at the press, not the
 * page: whether this person may write here, whether both people are still there, whether the world says it
 * already, and whether the Relation is still as the line wrote it.
 */
import type { Element } from '../core/types';
import { getState } from '../core/state';
import { mayAdd, mayChange } from '../core/may-change';
import { nameIn } from '../core/strand-ties';
import { stillAsWritten, tieBar, tieRelation } from '../core/tie-line';
import { incomingOf } from '../core/world-links';
import { showProblem } from './problem-fixes';
import { refreshSaid, storeFor } from './strand-write';
import { toastManager } from './toast-manager';
// view-only-ok: both start at strand-write.ts's storeFor, which asks worldIsViewOnly.

export type TieOutcome =
  /** Written, as the folder keeps it. */
  | { result: 'wrote'; made: Element }
  /** The world says it already: nothing written, and nothing left to say. */
  | { result: 'there'; words: string }
  /** Nothing written; `words` says why as a sentence, null when it was said as a problem. */
  | { result: 'not'; words: string | null };

const entryNow = (worldId: string) => getState().registry.worlds.find(w => w.id === worldId);

export async function writeTie(worldId: string, meId: string, otherId: string, word: string): Promise<TieOutcome> {
  const store = storeFor(worldId);
  if (!store || !mayAdd(entryNow(worldId))) return { result: 'not', words: 'nothing can be added to this world now.' };
  let made: Element;
  try {
    const all = await store.listElements();
    const me = all.find(e => e.id === meId);
    const other = all.find(e => e.id === otherId);
    if (!me || !other) {
      await refreshSaid(store, worldId, false);
      return { result: 'not', words: `${me ? 'the other Character' : 'this Character'} is not in this world any more.` };
    }
    const bar = tieBar(all, me, other, word);
    if (bar) {
      await refreshSaid(store, worldId, false);
      return { result: bar.there ? 'there' : 'not', words: bar.words };
    }
    made = await store.createElement('relation', tieRelation(me, other, word));
  } catch (err) {
    showProblem(err, { doing: 'saving who they are to each other', worldId, toasts: toastManager });
    return { result: 'not', words: null };
  }
  await refreshSaid(store, worldId);
  return { result: 'wrote', made };
}

export type TakeOutcome = 'gone' | 'failed' | { kept: string };

/** The Relation `made` away again, only while it is as it was written and nothing links to it; else `kept` says why not. */
export async function takeTieAway(worldId: string, made: Element): Promise<TakeOutcome> {
  const store = storeFor(worldId);
  if (!store) return { kept: 'nothing can be taken away from this world now.' };
  try {
    const all = await store.listElements();
    const now = all.find(e => e.id === made.id);
    if (now) {
      if (!mayChange(entryNow(worldId), now)) return { kept: 'you may not change it any more.' };
      if (!stillAsWritten(made, now)) return { kept: `more was written on ${nameIn(now)} since.` };
      if ((incomingOf(all).get(made.id)?.size ?? 0) > 0) return { kept: `something links to ${nameIn(now)} now.` };
      await store.deleteElement(made.id);
    }
  } catch (err) {
    showProblem(err, { doing: 'taking this away', worldId, toasts: toastManager });
    return 'failed';
  }
  await refreshSaid(store, worldId);
  return 'gone';
}
