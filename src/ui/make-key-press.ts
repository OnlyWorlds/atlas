/**
 * Make a new key, pressed (#198): Settings, This world's button and the line
 * after a sign-in returns to a world still paused for its key (2026-12-05, R4)
 * run this one function, with its guard and its words.
 */

import { getState, patchSlice } from '../core/state';
import { keyRefusalFor, makeNewWorldKey, newKeyCures } from '../sync/world-key';
import { keyRefusalHere } from '../sync/world-key-lines';
import { KEY_SIGN_IN_ENDED_LINE } from '../sync/sign-in-ended';
import { showProblem } from './problem-fixes';
import type { ToastManager } from './toast-manager';

/** A press in flight: Settings' panel rebuilds on every state change, so its button reads this. */
let makingKey = false;

export function isMakingKey(): boolean {
  return makingKey;
}

/** Make the world a new key from the account, and say what came of it. */
export async function pressMakeNewKey(worldId: string, toasts: ToastManager): Promise<void> {
  if (makingKey) return;
  const refusal = keyRefusalFor(worldId);
  // A refused PIN is not the key's: a new key would meet the same answer.
  if (refusal === 'pin') { toasts.error(keyRefusalHere('pin')); return; }
  const entry = getState().registry.worlds.find(w => w.id === worldId);
  if (!entry) return;
  makingKey = true;
  patchSlice('registry', { ...getState().registry }); // repaint the button as busy
  try {
    const outcome = await makeNewWorldKey(entry, { keyDead: newKeyCures(refusal), cause: refusal });
    if (outcome.kind === 'swapped') toasts.success(outcome.line);
    else if (outcome.kind === 'gone' || outcome.kind === 'not-on-account') toasts.error(outcome.line);
    else if (outcome.kind === 'kept') toasts.info(outcome.line, 12_000);
    else if (outcome.kind === 'sign-in-ended') {
      const { signInAgainAction } = await import('./sign-in-ended-ways');
      toasts.show(KEY_SIGN_IN_ENDED_LINE, 'error', 0, { actions: [signInAgainAction(toasts)] });
    } else if (outcome.kind === 'failed') {
      if (outcome.error) showProblem(outcome.error, { doing: 'making a new key', worldId, toasts });
      else toasts.error('Atlas could not reach your OnlyWorlds account to make a key. Try again, or put in a key from the world\'s page on onlyworlds.com.');
    }
  } finally {
    makingKey = false;
    patchSlice('registry', { ...getState().registry });
  }
}
