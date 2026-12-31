/**
 * The open door in a window that can keep no world and has no folder picker
 * (conv. 188): one's own public world is read as anybody reads it, through the
 * keyless door; a world that is not public promises no open after a sign-in,
 * signed in or out, and its card hands the link over.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { http, HttpResponse } from 'msw';
import { mswServer } from '../setup';
import { getState, patchSlice } from '../../src/core/state';
import { setOpenLanding } from '../../src/core/open-landing';
import { publicAskLine, publicReadLine } from '../../src/setup/public-door';
import { openHeldForSignIn, openUnkeptWorld, runOpenLink, OPEN_NOT_HERE_FULL_LINE, OPEN_NOT_HERE_LINE } from '../../src/setup/open-door';

let status = 'refused';
let door = false;
let slow: Promise<void> | null = null;
vi.mock('../../src/core/capabilities', async orig => ({
  ...(await orig<typeof import('../../src/core/capabilities')>()),
  opfsStatus: async () => { await slow; return status; }, knownOpfsStatus: () => status, browserStorageDoorOpen: () => door, hasFolderMode: () => false,
}));
const W = '721d154b-43f3-4cc1-b7b4-7ea2b83c401e';
const E = '01a1b17c-0000-7000-8000-000000000001';
const rows = vi.fn();
vi.mock('../../src/sync/account-worlds', async orig => ({ ...(await orig<typeof import('../../src/sync/account-worlds')>()), accountWorldsWhenFetched: () => rows() }));

const before = getState().registry;
const toasts = { show: vi.fn(), info: vi.fn(), error: vi.fn(), success: vi.fn(), dismiss: vi.fn() };
const modal = (name: string) => document.querySelector<HTMLElement>(`[data-modal="${name}"]`);
const line = (name: string) => modal(name)?.querySelector('[data-role="line"]')?.textContent ?? null;
const keel = (isPublic: boolean) => mswServer.use(http.get('*/api/v2/world*', () => (isPublic
  ? HttpResponse.json({ id: W, name: 'Monte Cristo', updated_at: '2026-11-06T10:00:00Z', counts: { total: 0, types: {} } })
  : HttpResponse.json({ error: { type: 'not_found', code: 'not_found', message: 'World not found.' } }, { status: 404 }))));
const signedIn = () => patchSlice('registry', { ...before, account_token: 'ow_a_x', account_username: 'wren' });
const own = (public_read: boolean) => rows.mockResolvedValue([{ id: W, name: 'Monte Cristo', role: 'owner', public_read, keys: [] }]);

beforeEach(() => { status = 'refused'; door = false; slow = null; vi.clearAllMocks(); patchSlice('registry', { ...before, worlds: [], account_token: undefined }); });
afterEach(() => { document.querySelectorAll<HTMLButtonElement>('[data-action="not-now"]').forEach(b => b.click()); patchSlice('registry', before); });

describe('one\'s own world, signed in', () => {
  it('public: the ask to read, never "from your worlds", which could only be refused', async () => {
    signedIn(); own(true); keel(true);
    await runOpenLink(W, toasts as never);
    expect(modal('open-account')).toBeNull();
    expect(line('public-ask')).toBe(publicReadLine('Monte Cristo', false));
  });

  it('not public: a normal window, and the link to take there, its element too', async () => {
    signedIn(); own(false);
    const writeText = vi.fn(async (_t: string) => {});
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    setOpenLanding(W, [E]);
    await runOpenLink(W, toasts as never);
    expect(modal('open-account')).toBeNull();
    expect(line('open-not-here')).toBe(OPEN_NOT_HERE_LINE);
    modal('open-not-here')!.querySelector<HTMLButtonElement>('[data-action="open"]')!.click();
    expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/#/open/${W}/elements/${E}`);
  });
});

describe('storage that says no only after the ask', () => {
  it('its Sign in leads to the ask of such a window, never to "cannot open here"', async () => {
    status = 'ok'; door = true; keel(true);
    await runOpenLink(W, toasts as never);
    expect(line('public-ask')).toBe(publicAskLine('Monte Cristo'));
    status = 'refused'; door = false;
    modal('public-ask')!.querySelector<HTMLButtonElement>('[data-action="sign-in"]')!.click();
    await vi.waitFor(() => expect(line('public-ask')).toBe(publicReadLine('Monte Cristo', false)));
    expect(modal('public-ask')!.querySelector('[data-action="sign-in"]')).toBeNull();
    expect(modal('open-not-here')).toBeNull();
    expect(openHeldForSignIn()).toBeNull();
  });
});

describe('storage that says no while a card for a world that is not public is up', () => {
  const late = async (up: string) => {
    let answer = (): void => {};
    slow = new Promise<void>(r => { answer = r; });
    status = 'ok'; door = true;
    await runOpenLink(W, toasts as never);
    expect(modal(up)).not.toBeNull();
    status = 'refused'; door = false;
    answer();
    await vi.waitFor(() => expect(line('open-not-here')).toBe(OPEN_NOT_HERE_LINE));
    expect(modal(up)).toBeNull();
    expect(openHeldForSignIn()).toBeNull();
  };
  it('signed out: the sign-in card gives way', async () => { keel(false); await late('open-sign-in'); });
  it('signed in, one\'s own: the question gives way', async () => { signedIn(); own(false); await late('open-account'); });
});

describe('a world of the account pressed on the first screen', () => {
  const row = (public_read: boolean) => ({ id: W, name: 'Monte Cristo', role: 'owner', public_read, keys: [] }) as never;
  it('public: the ask to read; another: a normal window', async () => {
    signedIn(); keel(true);
    await openUnkeptWorld(row(true), toasts as never);
    expect(line('public-ask')).toBe(publicReadLine('Monte Cristo', false));
    await openUnkeptWorld(row(false), toasts as never);
    expect(toasts.info).toHaveBeenCalledWith('This window keeps nothing, so "Monte Cristo" cannot open here. Open Atlas in a normal window.', 12_000);
  });
});

describe('a world the public cannot read', () => {
  it.each([['refused', OPEN_NOT_HERE_LINE], ['full', OPEN_NOT_HERE_FULL_LINE]])('signed out, storage %s: no sign-in is offered and none is waited for', async (s, says) => {
    status = s; keel(false);
    await runOpenLink(W, toasts as never);
    expect(modal('open-sign-in')).toBeNull();
    expect(line('open-not-here')).toBe(says);
    expect(openHeldForSignIn()).toBeNull();
  });

  it('signed in with an account that has no part in it: the same card', async () => {
    signedIn(); rows.mockResolvedValue([]); keel(false);
    await runOpenLink(W, toasts as never);
    expect(line('open-not-here')).toBe(OPEN_NOT_HERE_LINE);
    expect(toasts.error).not.toHaveBeenCalled();
  });
});
