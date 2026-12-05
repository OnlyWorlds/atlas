/**
 * The Sign in with OnlyWorlds button (contract R1, R2, R5): in Settings'
 * signed-out block and above the sign-in fields of Make online and New world
 * on OnlyWorlds. Offered only on the registered origin. A press saves what is
 * pending, parks the route, the open door and what waited for a sign-in, and
 * sends the tab to onlyworlds.com.
 */

import { canSignInWithOnlyWorlds, beginOnlyWorldsSignIn, type SignInDoor, type SignInResume } from '../sync/onlyworlds-sign-in';
import { flushBeforeUnloading } from '../core/reload-offer';
import { problemFor } from '../core/problems';
import type { ToastManager } from './toast-manager';
import { devV2Base } from '../sync/dev-api-base';
import { isTourFlagActive } from '../tour/tour-flag';
import { parkedLandingFor } from '../core/open-landing';

const LABEL = 'Sign in with OnlyWorlds';

/** Whether the round trip can come back here: the registered origin, no dev API override, no tour. */
export function onlyWorldsSignInOffered(): boolean {
  // The desktop app's test build talks to keel's test site through dev-api-base, and signs in there (round B, P12).
  if (import.meta.env.VITE_ATLAS_SHELL) return canSignInWithOnlyWorlds() && !isTourFlagActive();
  return canSignInWithOnlyWorlds() && !devV2Base() && !isTourFlagActive();
}

/**
 * The button and the line under it, or '' where the round trip cannot come
 * back here: off the registered origin, with the dev API override set (the
 * rest of Atlas would talk to another keel), and during the tour.
 */
export function onlyWorldsSignInButtonHtml(orLine: string): string {
  if (!onlyWorldsSignInOffered()) return '';
  return `
    <div class="atlas-signin-ow" data-role="sign-in-onlyworlds">
      <button type="button" class="atlas-btn-primary" data-action="sign-in-onlyworlds">${LABEL}</button>
      <p class="atlas-settings-hint atlas-signin-ow-or">${orLine}</p>
    </div>`;
}

/** Wire the button inside `root`, if it is there. */
export function wireOnlyWorldsSignIn(root: ParentNode, toasts: ToastManager, door?: SignInDoor): void {
  const btn = root.querySelector<HTMLButtonElement>('[data-action="sign-in-onlyworlds"]');
  if (!btn) return;
  btn.addEventListener('click', () => {
    if (btn.disabled) return;
    // A form signing in with the password, or making the world, holds its
    // inputs disabled: leaving the page then would cut it off.
    if (btn.closest('[data-role="sign-in-fields"]')?.querySelector('input:disabled')) return;
    void pressOnlyWorldsSignIn(toasts, { door, btn });
  });
}

/**
 * The press itself, for the shared button and for any other control that offers Sign in with OnlyWorlds
 * (the ended line's, a toast's Sign in, 2026-12-05). `btn`, when there is one, reads busy until the page leaves.
 * Resolves true when the tab is leaving for onlyworlds.com, false when the press ended here (a refusal to
 * begin, or the desktop app's sign-in over).
 */
export function pressOnlyWorldsSignIn(toasts: ToastManager, opts: { door?: SignInDoor; btn?: HTMLButtonElement } = {}): Promise<boolean> {
  const { door, btn } = opts;
  const label = btn?.textContent ?? LABEL;
  const busy = (on: boolean): void => {
    if (!btn) return;
    btn.disabled = on;
    btn.textContent = on ? 'Opening OnlyWorlds…' : label;
  };
  busy(true);
  return (async () => {
    try {
      const [{ openHeldForSignIn }, { joinHeldForSignIn }] = await Promise.all([
        import('../setup/open-door'), import('../setup/join-door'),
      ]);
      const resume: SignInResume = { hash: location.hash || '#/' };
      if (door) resume.door = door;
      const open = openHeldForSignIn();
      if (open) {
        resume.open = open;
        // Where that link lands goes with it (1.123): the page unload drops memory.
        const landing = parkedLandingFor(open);
        if (landing) resume.landing = landing;
      }
      const join = joinHeldForSignIn();
      if (join) resume.join = join;
      await flushBeforeUnloading();
      // Back from onlyworlds.com can bring this very page back from the
      // browser's cache: the button works again.
      window.addEventListener('pageshow', (e) => {
        if (!e.persisted) return;
        busy(false);
      }, { once: true });
      await beginOnlyWorldsSignIn(resume);
      // In the app the page never left: the sign-in is over, and the button is offered again.
      if (import.meta.env.VITE_ATLAS_SHELL) { busy(false); return false; }
      return true;
    } catch (err) {
      busy(false);
      toasts.error(problemFor(err, { inline: true, doing: 'signing in' }).sentence);
      return false;
    }
  })();
}
