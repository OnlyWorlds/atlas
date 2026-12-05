/**
 * The ways back from a sign-in that ended on OnlyWorlds (2026-12-05, R2 and R4):
 * Sign in with OnlyWorlds where it is offered (the registered origin or the
 * desktop app; never under the dev API override or the tour), else Open
 * Settings, OnlyWorlds, where the password fields are. The mark itself is
 * `sync/sign-in-ended.ts`.
 */

import { getState } from '../core/state';
import { escapeText } from '../core/dom-utils';
import { navigate, settingsHash } from '../core/router';
import { onlyWorldsSignInOffered, pressOnlyWorldsSignIn } from './onlyworlds-sign-in-button';
import { dismissSignInEnded, KEY_SIGN_IN_ENDED_LINE, SIGN_IN_ENDED_LINE } from '../sync/sign-in-ended';
import { WAITS_FOR_SIGN_IN, type ToastAction, type ToastManager } from './toast-manager';

const OPEN_SETTINGS_LABEL = 'Open Settings, OnlyWorlds';

function openAccountSettings(): void {
  navigate(settingsHash(getState().active?.worldId ?? null, 'onlyworlds'));
}

/** A toast's way back: `label` (Sign in) where the sign-in is offered, else Open Settings, OnlyWorlds. */
export function signInAgainAction(toasts: ToastManager, label = 'Sign in'): ToastAction {
  if (onlyWorldsSignInOffered()) return { label, run: () => pressOnlyWorldsSignIn(toasts) };
  return { label: OPEN_SETTINGS_LABEL, run: openAccountSettings };
}

/**
 * A world's key refused while a sign-in that ended stands (R4): the line with the sign-in, sticky, keyed
 * as asking for the sign-in, so the sign-in takes it down wherever it is done (`keepSignIn`).
 */
export function sayKeySignInEnded(toasts: ToastManager): void {
  toasts.show(KEY_SIGN_IN_ENDED_LINE, 'error', 0, { actions: [signInAgainAction(toasts)], dedupeKey: WAITS_FOR_SIGN_IN });
}

/**
 * The ended line with its ways, for the landing's block and the sidebar's On OnlyWorlds: the sign-in
 * (or Settings), and a quiet Not now. Clicks are delegated (`handleSignInEndedClick`): both places
 * redraw their markup on every state change.
 */
export function signInEndedHtml(lineClass: string): string {
  const way = onlyWorldsSignInOffered()
    ? '<button type="button" class="atlas-btn-primary" data-role="ended-sign-in">Sign in with OnlyWorlds</button>'
    : `<button type="button" class="atlas-btn-link" role="link" data-role="ended-settings">${OPEN_SETTINGS_LABEL}</button>`;
  return `
    <div class="atlas-sign-in-ended" data-role="sign-in-ended">
      <p class="${lineClass}">${escapeText(SIGN_IN_ENDED_LINE)}</p>
      <div class="atlas-sign-in-ended-actions">
        ${way}
        <button type="button" class="atlas-btn-link" data-role="ended-not-now">Not now</button>
      </div>
    </div>`;
}

/** A click inside the ended block: true when it was one of its buttons. */
export function handleSignInEndedClick(target: HTMLElement, toasts: ToastManager): boolean {
  const signIn = target.closest<HTMLButtonElement>('[data-role="ended-sign-in"]');
  if (signIn) {
    if (!signIn.disabled) pressOnlyWorldsSignIn(toasts, { btn: signIn });
    return true;
  }
  if (target.closest('[data-role="ended-settings"]')) { openAccountSettings(); return true; }
  if (target.closest('[data-role="ended-not-now"]')) { dismissSignInEnded(); return true; }
  return false;
}
