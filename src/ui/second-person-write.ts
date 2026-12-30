/**
 * What the card for another Character writes (Atlas 1.151.0): the Character, then the Relation that says who they are
 * to one who is here already, by the line's own writer (`ui/tie-write.ts`). The strand's mark is neither read nor
 * written.
 *
 *   Ticked as in the strand's story or Event too (1.155.0), they are joined to its `characters` right after they are
 *   made, in its lock, to the list as the file has it then.
 *   The folder is read at the press: a word that can't be said, or one of somebody who is gone, is refused before
 *   anything is made. A Character made whose word did not land is handed back (`half`), as is one
 *   the story did not take, and a press with it as `made` tries what is left alone, so there is never a second one of the same.
 *   A world is left only once these are through.
 */
import type { Element } from '../core/types';
import { getState } from '../core/state';
import { onLeaveWorld } from '../core/leave-flush';
import { mayAdd, mayChange } from '../core/may-change';
import { createFields } from '../core/strand-journey';
import { tieBarOfNew } from '../core/tie-line';
import { noteHand } from './guide-note';
import { showProblem } from './problem-fixes';
import { listChanged } from './strand-three-write';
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
  /** The story or Event they were in too, by its id. */
  story?: string;
  /** Made by an earlier press of which not all landed: the rest alone is tried. */
  made?: string;
}

/** What a press could not save of somebody who is made. */
export interface SecondLeft { word: boolean; story: boolean }

export type SecondOutcome =
  /** All of it, by the Character's id. */
  | { result: 'wrote'; id: string }
  /** The Character stands and not all of the rest: `left` is what. `words` says why as a sentence, null when it was said as a problem. */
  | { result: 'half'; id: string; words: string | null; left: SecondLeft }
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

const STORY_GONE = 'what they were in is not in this world any more, or is not yours to change.';

/** Into the story's list as the file has it. Null: they are in it; else why not. */
async function join(worldId: string, story: string, id: string): Promise<{ words: string | null } | null> {
  const store = storeFor(worldId);
  if (!store) return { words: STORY_GONE };
  let there = false;
  try {
    await store.updateElementWith(story, ex => {
      there = true;
      const next = listChanged((ex as unknown as Record<string, unknown>).characters, id, true);
      return next ? ({ characters: next } as Partial<Element>) : null;
    });
  } catch (err) {
    showProblem(err, { doing: 'saving who was in it', worldId, toasts: toastManager });
    return { words: null };
  }
  return there ? null : { words: STORY_GONE };
}

async function write(p: SecondPress): Promise<SecondOutcome> {
  const { worldId, other, word, story } = p;
  const store = storeFor(worldId);
  const entry = getState().registry.worlds.find(w => w.id === worldId);
  const left: SecondLeft = { word: word !== '', story: story !== undefined };
  if (!store || !mayAdd(entry)) {
    const words = 'nothing can be added to this world now.';
    return p.made ? { result: 'half', id: p.made, words, left } : { result: 'not', words };
  }
  let made: Element | null = null;
  try {
    const all = await store.listElements();
    if (p.made) {
      if (!all.some(e => e.id === p.made)) { await refreshSaid(store, worldId, false); return { result: 'gone' }; }
    } else {
      const whose = all.find(e => e.id === other);
      const into = all.find(e => e.id === story);
      const bar = (word === '' ? null : whose ? tieBarOfNew(all, p.name, whose, word) : 'the other Character is not in this world any more.')
        ?? (story === undefined || (into && mayChange(entry, into)) ? null : STORY_GONE);
      if (bar) { await refreshSaid(store, worldId, false); return { result: 'not', words: bar }; }
      made = await store.createElement('character', createFields('character', { name: p.name, text: p.text, when: '' }) as Partial<Element>);
    }
  } catch (err) {
    showProblem(err, { doing: p.made ? 'saving who they are to each other' : 'making the Character', worldId, toasts: toastManager });
    return p.made ? { result: 'half', id: p.made, words: null, left } : { result: 'not', words: null };
  }
  const id = made?.id ?? p.made!;
  const out = story === undefined ? null : await join(worldId, story, id);
  if (made || (story !== undefined && !out)) await refreshSaid(store, worldId);
  const tie = word === '' ? null : await writeTie(worldId, id, other, word).catch((err): { result: 'not'; words: null } => {
    console.error('[home] a word between two failed:', err);
    return { result: 'not', words: null };
  });
  if (made && stillHere(store, worldId)) noteHand({ kind: 'created', id });
  const wordLeft = tie?.result === 'not';
  if (!wordLeft && !out) return { result: 'wrote', id };
  const words = [out?.words, tie?.result === 'not' ? tie.words : null].filter(Boolean).join(' ') || null;
  return { result: 'half', id, words, left: { word: wordLeft, story: !!out } };
}
