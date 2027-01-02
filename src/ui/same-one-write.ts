/**
 * The write of a yes to "Is “the West Light” the one you already have?" (`core/same-one.ts`, Atlas 1.185.0), and its
 * Undo: one text, inside the element's own lock, and only while the folder holds the text that was asked about.
 */
import { linkedSameOne, type SameOne } from '../core/same-one';
import { getState } from '../core/state';
import { mayChange } from '../core/may-change';
import type { Element } from '../core/types';
import { showProblem } from './problem-fixes';
import { refreshSaid, storeFor } from './strand-write';
import { toastManager } from './toast-manager';
// view-only-ok: both start at strand-write.ts's storeFor, which asks worldIsViewOnly.

/** 'moved': the text, or the one it names, is another by now, and nothing was written. 'not': said as a problem. */
export type SameOneOutcome = { result: 'wrote'; text: string } | { result: 'moved' } | { result: 'not' };

/** `from` to `to` in this element's text. */
async function change(worldId: string, id: string, from: string, to: string, needs: string | null): Promise<SameOneOutcome> {
  const store = storeFor(worldId);
  if (!store) return { result: 'moved' };
  let wrote = false;
  try {
    if (needs !== null && !(await store.getElement(needs))) { await refreshSaid(store, worldId, false); return { result: 'moved' }; }
    await store.updateElementWith(id, now => {
      if (now.description !== from || !mayChange(getState().registry.worlds.find(w => w.id === worldId), now)) return null;
      wrote = true;
      return { description: to } as Partial<Element>;
    });
  } catch (err) {
    showProblem(err, { doing: needs === null ? 'taking the tie back' : 'tying the two together', worldId, toasts: toastManager });
    return { result: 'not' };
  }
  await refreshSaid(store, worldId, wrote);
  return wrote ? { result: 'wrote', text: to } : { result: 'moved' };
}

export async function tieSameOne(worldId: string, q: SameOne, type: string): Promise<SameOneOutcome> {
  const to = linkedSameOne(q, type);
  return to === null ? { result: 'moved' } : change(worldId, q.id, q.text, to, q.other);
}

/** The text as it was, where nobody has written in it since. */
export const untieSameOne = (worldId: string, q: SameOne, text: string): Promise<SameOneOutcome> => change(worldId, q.id, text, q.text, null);
