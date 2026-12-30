/**
 * What the card for another Character writes (Atlas 1.151.0): the Character, then the Relation that says who they are
 * to one who is here already, by the line's own writer (`ui/tie-write.ts`). The strand's mark is neither read nor
 * written.
 *
 *   The folder is read at the press: a word that can't be said, or one of somebody who is gone, is refused before
 *   anything is made. A Character made whose word did not land is handed back (`half`), and a press with it as
 *   `made` tries the word alone, so there is never a second one of the same.
 *   A world is left only once these are through.
 */
import type { Element } from '../core/types';
import { getState } from '../core/state';
import { onLeaveWorld } from '../core/leave-flush';
import { mayAdd } from '../core/may-change';
import { createFields } from '../core/strand-journey';
import { tieBarOfNew } from '../core/tie-line';
import { noteHand } from './guide-note';
import { showProblem } from './problem-fixes';
import { refreshSaid, stillHere, storeFor } from './strand-write';
import { writeTie } from './tie-write';
import { toastManager } from './toast-manager';
// view-only-ok: it starts at strand-write.ts's storeFor, which asks worldIsViewOnly.

export interface SecondPress {
  worldId: string;
  name: string;
  text: string;
  /** Who they are to whom, tidied; an empty word writes no Relation. */
  other: string;
  word: string;
  /** Made by an earlier press whose word did not land: the word alone is tried. */
  made?: string;
}

export type SecondOutcome =
  /** All of it, by the Character's id. */
  | { result: 'wrote'; id: string }
  /** The Character stands and the word doesn't; `words` says why as a sentence, null when it was said as a problem. */
  | { result: 'half'; id: string; words: string | null }
  /** The one made earlier is gone from the folder: nothing written. */
  | { result: 'gone' }
  /** Nothing made. */
  | { result: 'not'; words: string | null };

const writes = new Set<Promise<unknown>>();
onLeaveWorld(async () => { while (writes.size > 0) await Promise.allSettled([...writes]); });

export function makeSecond(p: SecondPress): Promise<SecondOutcome> {
  const run = write(p).finally(() => { writes.delete(run); });
  writes.add(run);
  return run;
}

async function write(p: SecondPress): Promise<SecondOutcome> {
  const { worldId, other, word } = p;
  const store = storeFor(worldId);
  if (!store || !mayAdd(getState().registry.worlds.find(w => w.id === worldId))) {
    const words = 'nothing can be added to this world now.';
    return p.made ? { result: 'half', id: p.made, words } : { result: 'not', words };
  }
  let made: Element | null = null;
  try {
    const all = await store.listElements();
    if (p.made) {
      if (!all.some(e => e.id === p.made)) { await refreshSaid(store, worldId, false); return { result: 'gone' }; }
    } else {
      const whose = all.find(e => e.id === other);
      const bar = word === '' ? null : whose ? tieBarOfNew(all, p.name, whose, word) : 'the other Character is not in this world any more.';
      if (bar) { await refreshSaid(store, worldId, false); return { result: 'not', words: bar }; }
      made = await store.createElement('character', createFields('character', { name: p.name, text: p.text, when: '' }) as Partial<Element>);
    }
  } catch (err) {
    showProblem(err, { doing: p.made ? 'saving who they are to each other' : 'making the Character', worldId, toasts: toastManager });
    return p.made ? { result: 'half', id: p.made, words: null } : { result: 'not', words: null };
  }
  const id = made?.id ?? p.made!;
  if (made) await refreshSaid(store, worldId);
  const tie = word === '' ? null : await writeTie(worldId, id, other, word).catch((err): { result: 'not'; words: null } => {
    console.error('[home] a word between two failed:', err);
    return { result: 'not', words: null };
  });
  if (made && stillHere(store, worldId)) noteHand({ kind: 'created', id });
  return tie?.result === 'not' ? { result: 'half', id, words: tie.words } : { result: 'wrote', id };
}
