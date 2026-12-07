/**
 * 2026-12-05, R2: while the mark of a sign-in that ended stands, the account's
 * places say so with the way back: the landing's block (Sign in with
 * OnlyWorlds where offered, else Open Settings, OnlyWorlds; a quiet Not now),
 * and Settings, OnlyWorlds above its signed-out block. Without the mark,
 * nothing changes. R6: a refusal toast's button opens the place its line names.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';

const offered = vi.hoisted(() => ({ ow: false, pressed: 0, end: (_leaving: boolean) => {}, fail: (_err: unknown) => {} }));
vi.mock('../../src/ui/onlyworlds-sign-in-button', async (orig) => ({
  ...(await orig<typeof import('../../src/ui/onlyworlds-sign-in-button')>()),
  onlyWorldsSignInOffered: () => offered.ow,
  onlyWorldsSignInButtonHtml: () => '',
  pressOnlyWorldsSignIn: () => { offered.pressed++; return new Promise<boolean>((r, j) => { offered.end = r; offered.fail = j; }); },
}));

import { getState, patchSlice } from '../../src/core/state';
import { defaultRegistry } from '../../src/core/types';
import { landingAccountWorldsHtml } from '../../src/middle/landing-account-worlds';
import { renderAccountTab } from '../../src/middle/settings-account';
import { handleSignInEndedClick, sayKeySignInEnded, signInAgainAction, __resetEndedPressForTests } from '../../src/ui/sign-in-ended-ways';
import { ToastManager } from '../../src/ui/toast-manager';
import { keepSignIn } from '../../src/sync/after-sign-in';
import { refusalPlaceAction } from '../../src/sync/sync-attach';
import { saveRegistry, __setRegistryTabBaseForTests } from '../../src/registry/registry';

const ENDED = 'Your sign-in ended on OnlyWorlds. Sign in again to see your worlds there.';

function mark(): void {
  localStorage.clear();
  __setRegistryTabBaseForTests(null);
  const reg = { ...defaultRegistry(), account_username: 'wren' };
  saveRegistry(reg);
  patchSlice('registry', reg);
}

function dom(html: string): HTMLElement {
  const div = document.createElement('div');
  div.innerHTML = html;
  document.body.replaceChildren(div);
  return div;
}

beforeEach(() => {
  offered.ow = false;
  offered.pressed = 0;
  __resetEndedPressForTests();
  window.location.hash = '#/';
});

describe('the landing\'s block', () => {
  it('says the sign-in ended, with Open Settings, OnlyWorlds where the sign-in is not offered, and Not now', () => {
    mark();
    const el = dom(landingAccountWorldsHtml(getState()));
    expect(el.textContent).toContain(ENDED);
    expect([...el.querySelectorAll('button')].map(b => b.textContent?.trim())).toEqual(['Open Settings, OnlyWorlds', 'Not now']);
    handleSignInEndedClick(el.querySelector<HTMLElement>('[data-role="ended-settings"]')!, {} as never);
    expect(window.location.hash).toBe('#/settings/onlyworlds');
  });

  it('offers Sign in with OnlyWorlds where it is offered', () => {
    mark();
    offered.ow = true;
    const el = dom(landingAccountWorldsHtml(getState()));
    expect([...el.querySelectorAll('button')].map(b => b.textContent?.trim())).toEqual(['Sign in with OnlyWorlds', 'Not now']);
    handleSignInEndedClick(el.querySelector<HTMLElement>('[data-role="ended-sign-in"]')!, {} as never);
    expect(offered.pressed).toBe(1);
  });

  it('a press in flight survives a redraw: the redrawn button reads busy and starts no second sign-in', async () => {
    mark();
    offered.ow = true;
    let el = dom(landingAccountWorldsHtml(getState()));
    handleSignInEndedClick(el.querySelector<HTMLElement>('[data-role="ended-sign-in"]')!, {} as never);
    expect(offered.pressed).toBe(1);
    // The landing redraws (any state change): the new button is busy, and a click on it does nothing.
    el = dom(landingAccountWorldsHtml(getState()));
    const again = el.querySelector<HTMLButtonElement>('[data-role="ended-sign-in"]')!;
    expect(again.disabled).toBe(true);
    expect(again.textContent).toBe('Opening OnlyWorlds…');
    handleSignInEndedClick(again, {} as never);
    again.disabled = false;
    handleSignInEndedClick(again, {} as never);
    expect(offered.pressed).toBe(1);
    // The press ended here (a refusal to begin): offered again.
    offered.end(false);
    await Promise.resolve(); await Promise.resolve();
    el = dom(landingAccountWorldsHtml(getState()));
    expect(el.querySelector<HTMLButtonElement>('[data-role="ended-sign-in"]')!.disabled).toBe(false);
  });

  /** A press, then a redraw mid-press (the sidebar redraws on every state change): the live button is the redrawn one. */
  function pressThenRedraw(): HTMLButtonElement {
    mark();
    offered.ow = true;
    const el = dom(landingAccountWorldsHtml(getState()));
    handleSignInEndedClick(el.querySelector<HTMLElement>('[data-role="ended-sign-in"]')!, {} as never);
    const redrawn = dom(landingAccountWorldsHtml(getState())).querySelector<HTMLButtonElement>('[data-role="ended-sign-in"]')!;
    expect(redrawn.disabled).toBe(true);
    return redrawn;
  }
  const settle = async (): Promise<void> => { for (let i = 0; i < 4; i++) await Promise.resolve(); };
  const live = (): HTMLButtonElement => document.querySelector<HTMLButtonElement>('[data-role="ended-sign-in"]')!;
  const givenBack = (): void => {
    expect(live().disabled).toBe(false);
    expect(live().textContent).toBe('Sign in with OnlyWorlds');
  };

  it('the press ends here (end false) after a redraw: the button on screen is given back, with no further redraw', async () => {
    pressThenRedraw();
    offered.end(false);
    await settle();
    givenBack();
  });

  it('Back from onlyworlds.com out of the cache: the button on screen is given back', async () => {
    pressThenRedraw();
    offered.end(true);
    await settle();
    expect(live().disabled).toBe(true);
    const back = new Event('pageshow') as Event & { persisted: boolean };
    Object.defineProperty(back, 'persisted', { value: true });
    window.dispatchEvent(back);
    givenBack();
  });

  it('a page that stayed (a leave prompt answered Stay) gives the button back a few seconds later; a page that left does not', async () => {
    vi.useFakeTimers();
    try {
      pressThenRedraw();
      offered.end(true);
      await settle();
      expect(live().disabled).toBe(true);
      vi.advanceTimersByTime(10_000);
      givenBack();
      // Pressed again, and this time the page goes (pagehide): the timer is cancelled.
      __resetEndedPressForTests();
      pressThenRedraw();
      offered.end(true);
      await settle();
      window.dispatchEvent(new Event('pagehide'));
      vi.advanceTimersByTime(10_000);
      expect(live().disabled).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('a press that rejects still gives the button back', async () => {
    pressThenRedraw();
    offered.fail(new Error('thrown inside the press'));
    await settle();
    givenBack();
  });

  it('Not now takes the mark away, and the block with it', () => {
    mark();
    const el = dom(landingAccountWorldsHtml(getState()));
    handleSignInEndedClick(el.querySelector<HTMLElement>('[data-role="ended-not-now"]')!, {} as never);
    expect(getState().registry.account_username).toBeUndefined();
    expect(landingAccountWorldsHtml(getState())).toBe('');
  });

  it('signed out with no mark: nothing, as before', () => {
    patchSlice('registry', defaultRegistry());
    expect(landingAccountWorldsHtml(getState())).toBe('');
  });
});

describe('Settings, OnlyWorlds', () => {
  it('shows the line above its signed-out block while the mark stands', () => {
    mark();
    const el = dom(renderAccountTab(getState().registry));
    const line = el.querySelector('[data-role="sign-in-ended"]');
    expect(line?.textContent).toBe(ENDED);
    // Above the way back: the first thing in the block.
    expect(el.querySelector('[data-role="account-token-block"]')!.firstElementChild).toBe(line);
  });

  it('no line without the mark', () => {
    patchSlice('registry', defaultRegistry());
    expect(dom(renderAccountTab(getState().registry)).querySelector('[data-role="sign-in-ended"]')).toBeNull();
  });
});

describe('the words of a world\'s key that ended with the sign-in', () => {
  it('promise no key made by itself: the toast and the pill title', async () => {
    const { KEY_SIGN_IN_ENDED_LINE, KEY_SIGN_IN_ENDED_PILL } = await import('../../src/sync/sign-in-ended');
    expect(KEY_SIGN_IN_ENDED_LINE).toBe('Sync paused: your sign-in ended on OnlyWorlds, and this world\'s key with it. Sign in again to make a new key for it. Everything here stays as it is.');
    expect(KEY_SIGN_IN_ENDED_PILL).toBe('Your sign-in ended on OnlyWorlds, and this world\'s key with it. Sign in again to make a new key for it.');
  });
});

describe('the sign-in takes the ended toast down (gate finding 2)', () => {
  it('a world\'s key toast for a sign-in that ended goes when the sign-in lands, wherever it was done', async () => {
    document.body.innerHTML = '<div id="toast-container"></div>';
    const tm = new ToastManager();
    tm.init();
    sayKeySignInEnded(tm);
    const live = () => document.querySelector('#toast-container')!.textContent ?? '';
    expect(live()).toContain('Sync paused: your sign-in ended on OnlyWorlds');
    patchSlice('active', null as never);
    await keepSignIn('ow_a_' + 'N'.repeat(40), 'wren', tm, null);
    // A dismissed toast fades for 300 ms before it leaves the page: wait for it, never for keepSignIn's own length.
    await vi.waitFor(() => expect(live()).not.toContain('Sync paused: your sign-in ended on OnlyWorlds'), { timeout: 2000 });
    expect(live()).toContain('Signed in as wren');
  });
});

describe('a toast\'s ways', () => {
  it('Sign in where offered, else Open Settings, OnlyWorlds', () => {
    offered.ow = true;
    expect(signInAgainAction({} as never).label).toBe('Sign in');
    offered.ow = false;
    const a = signInAgainAction({} as never);
    expect(a.label).toBe('Open Settings, OnlyWorlds');
  });

  it('R6: a refusal\'s button opens the place its line names', () => {
    const key = refusalPlaceAction('key_revoked', 'local-1');
    expect(key.label).toBe('Open Settings, This world');
    key.run();
    expect(window.location.hash).toBe('#/w/local-1/settings/world');
    expect(refusalPlaceAction('key_unknown', 'local-1').label).toBe('Open Settings, This world');
    const pin = refusalPlaceAction('pin', 'local-1');
    expect(pin.label).toBe('Open Settings, OnlyWorlds');
    pin.run();
    expect(window.location.hash).toBe('#/w/local-1/settings/onlyworlds');
  });
});
