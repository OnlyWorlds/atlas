/**
 * The write of the line that asks what a Character wants (`core/want-line.ts`, Atlas 1.171.0): one field, compared
 * with what the folder holds inside the element's own lock, where it is asked again whether this person may change
 * them. A text that came there meanwhile is handed back to be shown, never written over.
 *
 *   What is one's own is known by comparing, by world and Character, for as long as Atlas is open: the text that landed
 *   last, and those since of which it isn't known what came. A page left and opened again over a slow folder, or a write
 *   that reached the file and was called failed, would else show somebody their own words as another's. An older text of
 *   theirs that stands there again was put back by somebody.
 */
import type { Element } from '../core/types';
import { getState } from '../core/state';
import { mayChange } from '../core/may-change';
import { nameIn } from '../core/strand-ties';
import { WANT_FIELD, wantOf, wantTakes } from '../core/want-line';
import { showProblem } from './problem-fixes';
import { refreshSaid, storeFor } from './strand-write';
import { toastManager } from './toast-manager';
// view-only-ok: the write starts at strand-write.ts's storeFor, which asks worldIsViewOnly.

export type WantOutcome =
  | { result: 'wrote' }
  /** Somebody wrote there meanwhile: what stands there now. */
  | { result: 'theirs'; theirs: unknown }
  /** Nothing written; `words` says why as a sentence, null when it was said as a problem. */
  | { result: 'not'; words: string | null };

/** What was sent and may stand there, by world and Character, each text with its turn. */
const sent = new Map<string, Map<unknown, number>>();

/** For tests: nothing was sent. */
export function forgetSentForTests(): void { sent.clear(); }

/** `text` as what `id` wants. `turn`: when it was asked for, the same again where a text is tried once more. */
export async function writeWant(worldId: string, id: string, text: string, turn: number): Promise<WantOutcome> {
  const key = `${worldId}|${id}`;
  const mine = sent.get(key) ?? new Map<unknown, number>();
  sent.set(key, mine);
  const store = storeFor(worldId);
  if (!store) return { result: 'not', words: 'nothing can be changed in this world now.' };
  // Until the lock is held: an element that is gone is never asked about.
  let out = { result: 'not', words: 'this Character is not in this world any more.' } as WantOutcome;
  try {
    await store.updateElementWith(id, now => {
      if (!mayChange(getState().registry.worlds.find(w => w.id === worldId), now)) {
        out = { result: 'not', words: `you may not change ${nameIn(now)} any more.` };
        return null;
      }
      const held = wantOf(now);
      const takes = wantTakes(held, text, mine, turn);
      out = takes === 'theirs' ? { result: 'theirs', theirs: held }
        : takes === 'newer' ? { result: 'not', words: 'a newer text of yours stands there.' } : { result: 'wrote' };
      // Before the file is written: a write can reach it and still be called failed.
      if (out.result === 'wrote') mine.set(text, turn);
      if (out.result === 'theirs') mine.clear();
      return takes === 'write' ? ({ [WANT_FIELD]: text } as Partial<Element>) : null;
    });
    if (out.result === 'wrote') for (const [older, at] of mine) if (at < turn) mine.delete(older);
  } catch (err) {
    showProblem(err, { doing: 'saving what they want', worldId, toasts: toastManager });
    return { result: 'not', words: null };
  }
  // Standing there already it may be this line's own, from a write whose answer was lost: that one is still to be sent.
  await refreshSaid(store, worldId, out.result === 'wrote');
  return out;
}
