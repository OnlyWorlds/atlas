/**
 * A sign-in that ended on OnlyWorlds (2026-12-05, R1 and the mark's life): a minted
 * token refused `key_revoked` is let go, its username kept as the mark; a
 * pasted token, `invalid_credentials`, a PIN refusal and a token storage has
 * already replaced are left as they are.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { OwApiError } from '@onlyworlds/sdk';
import {
  saveRegistry, loadRegistry, setAccountToken, adoptStoredRegistry, __setRegistryTabBaseForTests,
} from '../../src/registry/registry';
import { REGISTRY_STORAGE_KEY } from '../../src/core/constants';
import { defaultRegistry, type WorldsRegistry } from '../../src/core/types';
import { getState, patchSlice } from '../../src/core/state';
import { OwV2Error } from '../../src/sync/ow-v2-client-adapter';
import {
  noteAccountRefusal, dismissSignInEnded, signInEndedMark, SIGN_IN_ENDED_LINE,
} from '../../src/sync/sign-in-ended';
import { accountErrorMessage } from '../../src/sync/account-client';
import { http, HttpResponse } from 'msw';
import { mswServer } from '../setup';
import { createApiWorld } from '../../src/sync/make-online';
import { makeInvite } from '../../src/sync/invite-link';
import { refreshAccountWorlds } from '../../src/sync/account-worlds';

const TOKEN = 'ow_a_' + 'T'.repeat(40);
const OTHER = 'ow_a_' + 'N'.repeat(40);
const ID = '5a4b3c2d-1e0f-4a9b-8c7d-6e5f4a3b2c1d';

const revoked = (param: string | null = null): OwV2Error => new OwV2Error(401, { code: 'key_revoked', message: 'revoked', param }, '');
const invalid = (): OwV2Error => new OwV2Error(401, { code: 'invalid_credentials', message: 'no', param: null }, '');
const stored = (): WorldsRegistry => JSON.parse(localStorage.getItem(REGISTRY_STORAGE_KEY)!) as WorldsRegistry;

/** This tab signed in with `token` (minted when `id`), saved and in memory. */
function signedIn(token = TOKEN, id: string | null = ID, username = 'wren'): WorldsRegistry {
  const reg = setAccountToken(defaultRegistry(), token, username, id);
  saveRegistry(reg);
  patchSlice('registry', loadRegistry());
  return reg;
}

/** Another tab's save: storage moves, this tab's memory and base stay. */
function otherTabSaves(next: WorldsRegistry): void {
  const base = JSON.parse(localStorage.getItem(REGISTRY_STORAGE_KEY)!) as WorldsRegistry;
  const mine = getState().registry;
  __setRegistryTabBaseForTests(base);
  saveRegistry(next);
  __setRegistryTabBaseForTests(mine);
}

beforeEach(() => {
  localStorage.clear();
  __setRegistryTabBaseForTests(null);
  patchSlice('registry', defaultRegistry());
});

describe('R1: who is let go', () => {
  it('a minted token refused key_revoked: the token, its id and tail go, the username stays', () => {
    signedIn();
    expect(noteAccountRefusal(revoked(), TOKEN)).toBe('ended');
    for (const reg of [getState().registry, stored()]) {
      expect(reg.account_token).toBeUndefined();
      expect(reg.account_token_id).toBeUndefined();
      expect(reg.account_token_id_tail).toBeUndefined();
      expect(reg.account_username).toBe('wren');
      expect(signInEndedMark(reg)).toBe(true);
    }
  });

  it('the SDK\'s OwApiError reads the same (Make online, the invite)', () => {
    signedIn();
    const err = new OwApiError(401, 'key_revoked', 'revoked', null, null, 'authentication_error', null);
    expect(noteAccountRefusal(err, TOKEN)).toBe('ended');
    expect(getState().registry.account_token).toBeUndefined();
  });

  it('a PIN\'s refusal is never the token\'s', () => {
    signedIn();
    expect(noteAccountRefusal(revoked('pin'), TOKEN)).toBe('none');
    expect(noteAccountRefusal(revoked('API-Pin'), TOKEN)).toBe('none');
    expect(stored().account_token).toBe(TOKEN);
  });

  it('a pasted token keeps today\'s behaviour: kept, nothing marked', () => {
    signedIn(TOKEN, null);
    expect(noteAccountRefusal(revoked(), TOKEN)).toBe('none');
    expect(getState().registry.account_token).toBe(TOKEN);
    expect(stored().account_token).toBe(TOKEN);
  });

  it('invalid_credentials on a minted token: nothing cleared', () => {
    signedIn();
    expect(noteAccountRefusal(invalid(), TOKEN)).toBe('none');
    expect(stored().account_token).toBe(TOKEN);
    expect(stored().account_token_id).toBe(ID);
  });

  it('a token not yet kept, refused, never touches the kept one', () => {
    signedIn();
    expect(noteAccountRefusal(revoked(), OTHER)).toBe('moved');
    expect(stored().account_token).toBe(TOKEN);
    expect(getState().registry.account_token).toBe(TOKEN);
  });

  it('a token storage has already replaced (another tab signed in again): taken in, nothing said', () => {
    signedIn();
    otherTabSaves(setAccountToken(stored(), OTHER, 'wren', ID.replace('5a4b', '6b5c')));
    expect(noteAccountRefusal(revoked(), TOKEN)).toBe('moved');
    expect(stored().account_token).toBe(OTHER);
    expect(getState().registry.account_token).toBe(OTHER);
  });

  it('another tab forgot the token meanwhile: taken in, nothing said', () => {
    signedIn();
    otherTabSaves(setAccountToken(stored(), undefined));
    expect(noteAccountRefusal(revoked(), TOKEN)).toBe('moved');
    expect(getState().registry.account_token).toBeUndefined();
    expect(getState().registry.account_username).toBeUndefined();
  });

  it('another tab ran R1 first: storage holds the mark, and the step says the ended line', () => {
    signedIn();
    const { account_token: _t, account_token_id: _i, account_token_id_tail: _tail, ...marked } = stored();
    otherTabSaves(marked as WorldsRegistry);
    expect(noteAccountRefusal(revoked(), TOKEN)).toBe('ended');
    expect(signInEndedMark(getState().registry)).toBe(true);
  });
});

describe('R1 and a token storage never had (a lost save)', () => {
  it('answers none, so the step says its own words; the list ends in an error, never a hang', async () => {
    // A sign-in whose save failed: the token lives in memory alone, the tab's base from before it.
    __setRegistryTabBaseForTests(defaultRegistry());
    patchSlice('registry', setAccountToken(defaultRegistry(), TOKEN, 'wren', ID));
    expect(noteAccountRefusal(revoked(), TOKEN)).toBe('none');
    expect(getState().registry.account_token).toBe(TOKEN);
    mswServer.use(http.get('*/account/worlds', () => HttpResponse.json({ error: { type: 'authentication_error', code: 'key_revoked', message: 'revoked', param: null } }, { status: 401 })));
    patchSlice('accountWorlds', { ...getState().accountWorlds, status: 'idle', rows: [], fetchedWithToken: undefined });
    refreshAccountWorlds(true);
    await vi.waitFor(() => expect(getState().accountWorlds.status).toBe('error'));
    expect(getState().accountWorlds.errorKind).toBe('auth');
    expect(getState().accountWorlds.error).toBeTruthy();
  });
});

describe('the mark\'s life', () => {
  it('survives another tab\'s unrelated save (the account group travels whole)', () => {
    const start = signedIn();
    const tabB = structuredClone(stored());
    noteAccountRefusal(revoked(), TOKEN);
    // Tab B, still holding the old view, saves something else.
    __setRegistryTabBaseForTests(tabB);
    saveRegistry({ ...tabB, email: 'w@example.com' });
    expect(stored().account_token).toBeUndefined();
    expect(stored().account_username).toBe('wren');
    expect(stored().email).toBe('w@example.com');
    void start;
  });

  it('reaches a second tab whole by its storage event', () => {
    signedIn();
    const tabB = structuredClone(getState().registry);
    noteAccountRefusal(revoked(), TOKEN);
    __setRegistryTabBaseForTests(tabB);
    const merged = adoptStoredRegistry(tabB)!;
    expect(merged.account_token).toBeUndefined();
    expect(signInEndedMark(merged)).toBe(true);
  });

  it('survives a reload', () => {
    signedIn();
    noteAccountRefusal(revoked(), TOKEN);
    expect(signInEndedMark(loadRegistry())).toBe(true);
  });

  it('a sign-in clears it, replacing the username or clearing it when it brings none', () => {
    signedIn();
    noteAccountRefusal(revoked(), TOKEN);
    const marked = getState().registry;
    expect(setAccountToken(marked, OTHER, 'rook', null).account_username).toBe('rook');
    const nameless = setAccountToken(marked, OTHER, '', null);
    expect(nameless.account_username).toBeUndefined();
    expect(signInEndedMark(nameless)).toBe(false);
  });

  it('Forget clears it with the username', () => {
    signedIn();
    noteAccountRefusal(revoked(), TOKEN);
    const forgot = setAccountToken(getState().registry, undefined);
    expect(forgot.account_username).toBeUndefined();
    expect(signInEndedMark(forgot)).toBe(false);
  });

  it('Not now clears the username alone, while the mark still stands in storage', () => {
    signedIn();
    noteAccountRefusal(revoked(), TOKEN);
    dismissSignInEnded();
    expect(stored().account_username).toBeUndefined();
    expect(signInEndedMark(getState().registry)).toBe(false);
  });

  it('Not now after another tab signed in again: takes that in and touches nothing', () => {
    signedIn();
    noteAccountRefusal(revoked(), TOKEN);
    otherTabSaves(setAccountToken(stored(), OTHER, 'wren', null));
    dismissSignInEnded();
    expect(stored().account_token).toBe(OTHER);
    expect(stored().account_username).toBe('wren');
    expect(getState().registry.account_token).toBe(OTHER);
  });
});

describe('R1 through the account calls that throw (Make online, the invite)', () => {
  const revokedAnswer = () => HttpResponse.json({ error: { type: 'authentication_error', code: 'key_revoked', message: 'revoked', param: null } }, { status: 401 });

  it('Make online with a minted token refused: the token goes, the dialog says the sign-in ended', async () => {
    signedIn();
    mswServer.use(http.post('*/account/worlds', revokedAnswer));
    await expect(createApiWorld({ name: 'Kessel', pin: '4242' })).rejects.toThrow(SIGN_IN_ENDED_LINE);
    expect(stored().account_token).toBeUndefined();
    expect(stored().account_username).toBe('wren');
  });

  it('Make online with a pasted token refused: today\'s words, the token kept', async () => {
    signedIn(TOKEN, null);
    mswServer.use(http.post('*/account/worlds', revokedAnswer));
    await expect(createApiWorld({ name: 'Kessel', pin: '4242' })).rejects.toThrow('This account token was revoked. Create a new one on onlyworlds.com.');
    expect(stored().account_token).toBe(TOKEN);
  });

  it('an invite with a minted token refused: the token goes, the line says the sign-in ended', async () => {
    signedIn();
    mswServer.use(http.post('*', revokedAnswer));
    await expect(makeInvite(TOKEN, 'srv-1', 'contributor', '')).rejects.toThrow(SIGN_IN_ENDED_LINE);
    expect(stored().account_token).toBeUndefined();
  });
});

describe('R2: the words of a revoked token', () => {
  it('say the sign-in ended while the mark stands, or for a minted token', () => {
    signedIn();
    expect(accountErrorMessage(revoked())).toBe(SIGN_IN_ENDED_LINE);
    noteAccountRefusal(revoked(), TOKEN);
    expect(accountErrorMessage(revoked())).toBe(SIGN_IN_ENDED_LINE);
  });

  it('keep today\'s words for a pasted token, and after Not now', () => {
    signedIn(TOKEN, null);
    expect(accountErrorMessage(revoked())).toBe('This account token was revoked. Create a new one on onlyworlds.com.');
    localStorage.clear();
    __setRegistryTabBaseForTests(null);
    signedIn();
    noteAccountRefusal(revoked(), TOKEN);
    dismissSignInEnded();
    expect(accountErrorMessage(revoked())).toBe('This account token was revoked. Create a new one on onlyworlds.com.');
  });

  it('a token not yet kept is said in today\'s words, mark or not', () => {
    signedIn();
    noteAccountRefusal(revoked(), TOKEN);
    expect(accountErrorMessage(revoked(), { notKept: true })).toBe('This account token was revoked. Create a new one on onlyworlds.com.');
  });
});
