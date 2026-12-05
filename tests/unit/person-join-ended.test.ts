/**
 * The join dialog under a sign-in that ended (2026-12-05, R3): it says the
 * sign-in ended, and still that the invitation waits until the sign-in.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { patchSlice } from '../../src/core/state';
import { defaultRegistry } from '../../src/core/types';
import { PersonJoinModal } from '../../src/ui/person-join-modal';

const preview = {
  reader: 'person' as const, world: { name: 'Kessel', description: '' }, invitedBy: null, ownerCharacter: null,
  role: 'contributor', withCharacter: false, expiresAt: '2030-01-01T00:00:00Z',
};
const accountLine = () => document.querySelector<HTMLElement>('[data-modal="person-join"] [data-role="account"]')?.textContent;

afterEach(() => { document.querySelectorAll('.atlas-modal-overlay').forEach(n => n.remove()); });

describe('the join dialog and a sign-in that ended', () => {
  it('says the sign-in ended, then that the invitation waits', () => {
    patchSlice('registry', { ...defaultRegistry(), account_username: 'wren' });
    new PersonJoinModal({} as never, 'ow_j_abcdefghijklmnop0465', preview as never).open();
    expect(accountLine()).toBe('Your sign-in ended on OnlyWorlds. Sign in again to see your worlds there. The invitation waits until you do.');
  });

  it('signed out with no mark: the sentence as before', () => {
    patchSlice('registry', defaultRegistry());
    new PersonJoinModal({} as never, 'ow_j_abcdefghijklmnop0465', preview as never).open();
    expect(accountLine()).toBe('This invitation is for a person: you join with your own OnlyWorlds account. Sign in to Atlas with your OnlyWorlds account first; the invitation waits until you do.');
  });
});
