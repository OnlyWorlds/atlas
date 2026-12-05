/**
 * A sign-in that ended on OnlyWorlds (Sign out everywhere, or a token revoked
 * on onlyworlds.com): keel answers a token Atlas minted with 401 `key_revoked`.
 *
 * The rule: when an account call made with the kept token is refused so, and
 * Atlas minted that token (Sign in with OnlyWorlds, or the email and
 * password), the token, its id and its tail go and the username stays. That
 * pair, a username and no token, is the mark that the sign-in ended: only
 * `noteAccountRefusal` makes it, it travels whole in the registry's account
 * group (a second tab gets it), and it survives a reload and the web
 * sign-in's return. A sign-in clears it by setting a token (and replacing or
 * clearing the username); Forget clears it with the username; the ended
 * line's Not now (`dismissSignInEnded`) clears the username alone.
 *
 * A pasted token keeps today's words and is kept (its owner made it), and so
 * does `invalid_credentials`. A refusal of a token not yet kept (a sign-in's
 * own profile read) never comes here.
 */

import { OwApiError } from '@onlyworlds/sdk';
import { getState, patchSlice } from '../core/state';
import { adoptStoredRegistry, mintedTokenId, saveRegistry, storedRegistry } from '../registry/registry';
import type { WorldsRegistry } from '../core/types';
import { OwV2Error } from './ow-v2-client-adapter';

/** What the account's places and a step say while the mark stands. */
export const SIGN_IN_ENDED_LINE = 'Your sign-in ended on OnlyWorlds. Sign in again to see your worlds there.';

/** A refused world key while the mark stands: the toast's line. */
export const KEY_SIGN_IN_ENDED_LINE = 'Sync paused: your sign-in ended on OnlyWorlds, and this world\'s key with it. Sign in again and Atlas makes it a new key. Everything here stays as it is.';

/** The pill's title for the same, short, as `keyRefusalPill` is (no closing stop). */
export const KEY_SIGN_IN_ENDED_PILL = 'Your sign-in ended on OnlyWorlds, and this world\'s key with it. Sign in again and Atlas makes it a new key';

/** The mark: a username kept with no token. Only `noteAccountRefusal` makes that pair. */
export function signInEndedMark(reg: Pick<WorldsRegistry, 'account_token' | 'account_username'>): boolean {
  return !reg.account_token && !!reg.account_username;
}

/** True for keel's 401 `key_revoked` on an account call (Atlas's own client or the SDK's), never a PIN's refusal. */
export function isRevokedTokenRefusal(err: unknown): boolean {
  if (!(err instanceof OwV2Error || err instanceof OwApiError)) return false;
  if (err.status !== 401 || err.code !== 'key_revoked') return false;
  return !(typeof err.param === 'string' && /^(api-)?pin$/i.test(err.param));
}

/**
 * What `noteAccountRefusal` found:
 * - 'ended': the sign-in ended (this call cleared the token, or another tab
 *   already did and storage holds the mark): the step says the ended line;
 * - 'moved': storage holds a new token or none at all (a sign-in or a Forget
 *   elsewhere): taken in, and the step says nothing of the refusal;
 * - 'none': not this rule's case (another refusal, a pasted token, no token):
 *   today's words.
 */
export type AccountRefusal = 'ended' | 'moved' | 'none';

/** The registry with the account group gone, the username kept or not. */
function withoutToken(reg: WorldsRegistry, username: string | undefined): WorldsRegistry {
  const { account_token: _t, account_token_id: _i, account_token_id_tail: _tail, account_username: _u, ...rest } = reg;
  return username ? { ...rest, account_username: username } : rest;
}

/**
 * Every account call's failure goes through here, with the token the call was
 * made with. Compared when the answer arrives, against the token read again
 * from storage (another tab may have moved on): the read and the save run
 * with no await between them.
 */
export function noteAccountRefusal(err: unknown, token: string | null | undefined): AccountRefusal {
  if (!token || !isRevokedTokenRefusal(err)) return 'none';
  let stored: WorldsRegistry;
  try { stored = storedRegistry(); } catch { return 'none'; }
  if (stored.account_token === token) {
    // A pasted token keeps today's words and stays (its owner made it).
    if (!mintedTokenId(stored)) return 'none';
    const reg = getState().registry;
    const next = withoutToken(reg, stored.account_username ?? reg.account_username);
    saveRegistry(next);
    patchSlice('registry', next);
    // A dead token's rows are no one's.
    patchSlice('accountWorlds', { ...getState().accountWorlds, status: 'idle', rows: [], fetchedWithToken: undefined, error: undefined, errorKind: undefined });
    return 'ended';
  }
  // Storage moved on: take it in (its storage event may not have reached this tab yet).
  const merged = adoptStoredRegistry(getState().registry);
  if (merged) patchSlice('registry', merged);
  // This tab still holds the refused token after taking storage in: storage never had it (a save
  // that failed at the sign-in). Not another tab's move: the step says its own words.
  if (getState().registry.account_token === token) return 'none';
  return signInEndedMark(stored) ? 'ended' : 'moved';
}

/** True while the mark stands in this tab. */
export function signInEndedNow(): boolean {
  return signInEndedMark(getState().registry);
}

/**
 * The ended line's Not now: the username goes, only while the mark still
 * stands in storage (another tab may have signed in again meanwhile, and its
 * token is never touched). After it, a later refusal says today's words.
 */
export function dismissSignInEnded(): void {
  let stored: WorldsRegistry;
  try { stored = storedRegistry(); } catch { return; }
  if (!signInEndedMark(stored)) {
    const merged = adoptStoredRegistry(getState().registry);
    if (merged) patchSlice('registry', merged);
    return;
  }
  const next = withoutToken(getState().registry, undefined);
  saveRegistry(next);
  patchSlice('registry', next);
}
