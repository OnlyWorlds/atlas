/**
 * The write of the line that asks what a Character wants (`core/want-line.ts`, Atlas 1.171.0): one field, compared
 * with what the folder holds inside the element's own lock, where it is asked again whether this person may change
 * them. A text that came there meanwhile is handed back to be shown, never written over.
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

/** `text` as what `id` wants; `base`: what the line wrote there itself before, null for nothing. */
export async function writeWant(worldId: string, id: string, text: string, base: string | null): Promise<WantOutcome> {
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
      const takes = wantTakes(held, base, text);
      out = takes === 'theirs' ? { result: 'theirs', theirs: held } : { result: 'wrote' };
      return takes === 'write' ? ({ [WANT_FIELD]: text } as Partial<Element>) : null;
    });
  } catch (err) {
    showProblem(err, { doing: 'saving what they want', worldId, toasts: toastManager });
    return { result: 'not', words: null };
  }
  // Standing there already it may be this line's own, from a write whose answer was lost: that one is still to be sent.
  await refreshSaid(store, worldId, out.result === 'wrote');
  return out;
}
