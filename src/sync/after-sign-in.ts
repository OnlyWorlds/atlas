/**
 * What every sign-in does once it holds a token and its account's name: a
 * pasted token, the email and password in Settings, or Sign in with
 * OnlyWorlds (contract R4). The token is kept, the ask to sign in is
 * answered, and what waited for it runs: a person's invitation (#294) or a
 * world page's Open in Atlas (#104), one of them, else
 * the account's worlds are offered on the first screen.
 */

import { getState, patchSlice } from '../core/state';
import { effectiveSyncPaused, saveRegistry, setAccountToken } from '../registry/registry';
import { isSeatWorld } from '../core/seat';
import { revokeReplacedToken } from './token-revoke';
import { ACCOUNT_WORLDS_LISTED, WAITS_FOR_SIGN_IN, type ToastManager } from '../ui/toast-manager';
import { landingWorldsListShown } from '../middle/landing-account-worlds';
import { isAtlasGrounded } from '../core/grounded';
import { isTourFlagActive } from '../tour/tour-flag';
import { accountWorldsWhenFetched } from './account-worlds';
import { navigate } from '../core/router';

/** The line after a sign-in when the open world is still paused for its revoked key (2026-12-05, R4). */
export function keyStillPausedLine(worldName: string): string {
  return `${worldName}'s sync is still paused: make a new key for it.`;
}

/**
 * A sign-in that came back to a page whose open world sync stopped on a revoked key (the desktop app keeps
 * its page; the web's is fresh, its engine has met no refusal, and it mends on its next refused round):
 * nothing is mended by itself, the line offers Make a new key, the same press as Settings, This world.
 * Not for a world paused by the person, a seat world, or a world not on OnlyWorlds.
 */
async function sayKeyStillPaused(toasts: ToastManager): Promise<void> {
  const { getCurrentSyncEngine, getCurrentSyncWorldId } = await import('./sync-attach');
  const worldId = getCurrentSyncWorldId();
  if (!worldId || worldId !== getState().active?.worldId) return;
  if (getCurrentSyncEngine()?.authRefusal() !== 'key_revoked') return;
  const reg = getState().registry;
  const entry = reg.worlds.find(w => w.id === worldId);
  if (!entry || entry.state !== 'api-linked' || !entry.api || isSeatWorld(entry) || effectiveSyncPaused(entry, reg)) return;
  const { pressMakeNewKey } = await import('../ui/make-key-press');
  toasts.show(keyStillPausedLine(entry.name), 'info', 0, {
    actions: [{ label: 'Make a new key', run: () => pressMakeNewKey(entry.id, toasts) }],
  });
}

/**
 * Keep the token, say so, and run what waited for it. Resolves once the
 * waiting door has run. `tokenId` comes with a token Atlas minted, so
 * Forget can revoke it; a pasted token has none.
 */
export async function keepSignIn(token: string, username: string, toasts: ToastManager, tokenId?: string | null): Promise<void> {
  const before = getState().registry;
  const next = setAccountToken(before, token, username, tokenId);
  const saved = saveRegistry(next);
  patchSlice('registry', next);
  // Only once the new token reached storage: a lost save keeps the old one there, and it must
  // still work.
  if (saved) revokeReplacedToken(before, next);
  // The ask to sign in is answered: it goes before the door's next question (2026-10-16).
  toasts.dismiss(WAITS_FOR_SIGN_IN);
  toasts.success(username ? `Signed in as ${username}` : 'Signed in');
  await sayKeyStillPaused(toasts);
  const m = await import('../ui/person-join-modal');
  const door = await import('../setup/open-door');
  if (await m.resumeJoinAfterSignIn(toasts)) { door.dropHeldOpen(); return; }
  if (await door.resumeOpenAfterSignIn(toasts) || isAtlasGrounded() || isTourFlagActive()) return;
  // Said only once the list has come with worlds in it, and never under the tour.
  const rows = await accountWorldsWhenFetched(token);
  if (!rows?.length || isAtlasGrounded() || isTourFlagActive()) return;
  // Not said beside the list it points at: on the first screen the list is already there, and the list
  // takes the line down when the person comes to it (`welcome-panel.ts`).
  if (landingWorldsListShown()) return;
  toasts.show(`Your worlds on OnlyWorlds (${rows.length}) are listed on the first screen.`, 'info', 0, {
    actions: [{ label: 'Show them', run: () => navigate('#/') }],
    dedupeKey: ACCOUNT_WORLDS_LISTED,
  });
}
