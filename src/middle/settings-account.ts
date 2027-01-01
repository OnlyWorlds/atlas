/**
 * Settings → Account tab (extracted from settings-panel). Global
 * PIN + email, used when creating or linking online worlds. A PIN saved is
 * asked about first, then the open linked world attaches on it whatever keel
 * answered (a refusal starts the engine stopped); a PIN removed detaches it.
 *
 * Account-mode: the OnlyWorlds account token block. Paste an
 * `ow_a_` token (minted at onlyworlds.com → Settings → Account tokens) →
 * validated via GET /account → stored in the registry. Signed in, atlas can
 * list your worlds in the sidebar and mint per-world keys. Forget drops the
 * token; worlds already opened keep their own keys and keep syncing.
 */

import { getState, patchSlice, subscribe } from '../core/state';
import { saveRegistry, setPin, setEmail, setAccountToken, mintedTokenId } from '../registry/registry';
import { attachOnPinAnswer, detachOnPinRemoved, pinProvedByPress } from '../sync/sync-attach';
import { ToastManager, WAITS_FOR_SIGN_IN } from '../ui/toast-manager';
import type { WorldsRegistry } from '../core/types';
import { escapeAttr, escapeText } from '../core/dom-utils';
import { AccountClient, accountErrorMessage } from '../sync/account-client';
import { OwV2Error } from '../sync/ow-v2-client-adapter';
import { classifyError, problemFor } from '../core/problems';
import { CANNOT_REACH_LINE } from '../setup/key-check-errors';
import { OW_ACCOUNT_TOKENS_URL, OW_SETTINGS_URL, noAccountYetHtml } from '../core/ow-site';
import { signInWithPassword, passwordSignInLine } from '../sync/password-sign-in';
import { keepSignIn } from '../sync/after-sign-in';
import { revokeAtlasToken } from '../sync/token-revoke';
import { SIGN_IN_ENDED_LINE, signInEndedMark } from '../sync/sign-in-ended';
import { onlyWorldsSignInButtonHtml, wireOnlyWorldsSignIn } from '../ui/onlyworlds-sign-in-button';
import { isSeatWorld } from '../core/seat';
import { pinCheckWaitLine, rateWaitOf } from '../sync/rate-wait';
import { askAboutPin, __resetPinAskInFlightForTests } from '../sync/pin-ask';
import { windowKeepsNothing } from '../core/capabilities';
import { appWords } from '../core/app-words';

// The question itself lives in `sync/pin-ask.ts` (1.125.0), shared with the World PIN dialog.
export { askAboutPin, __setPinAskTimeoutForTests, type PinAnswer } from '../sync/pin-ask';

/**
 * The sign-in error line (B6). `accountErrorMessage`'s code branches
 * (revoked, not recognised, rate limited) are written copy and stay; its
 * fallback read out the server's or the browser's raw text, so every other
 * error is worded here.
 */
export function signInErrorLine(err: unknown): string {
  if (err instanceof OwV2Error) {
    // The token refused is the one being checked, never the kept one (2026-12-05).
    if (err.code === 'key_revoked' || err.status === 401 || err.code === 'rate_limited') return accountErrorMessage(err, { notKept: true });
    if (err.status === 429) return 'Too many attempts. Wait a moment and try again.';
    if (err.status >= 400 && err.status < 500) {
      return 'OnlyWorlds did not accept that account token. Check it on onlyworlds.com, in Account settings under Account tokens.';
    }
  }
  if (classifyError(err) === 'offline') return CANNOT_REACH_LINE;
  return problemFor(err, { inline: true, doing: 'signing in' }).sentence;
}

/**
 * #282 (journey scout gap 3): the tab read as two sign-ins side by side. The
 * account token is the one sign-in, so it comes first; the PIN (and, signed
 * out, the email) below it are what Atlas keeps for writing, each saying what it is for and
 * where it comes from (keel: one PIN per account, set on Account settings).
 */
export function renderAccountTab(reg: WorldsRegistry): string {
  return `
    <section class="atlas-settings-section">
      <h3>Account</h3>
      <p class="atlas-settings-hint" data-role="account-lead">Sign in to see your onlyworlds.com worlds here. Your World PIN lets Atlas save changes to your online worlds.</p>
      ${renderAccountTokenBlock(reg)}
      <label class="atlas-settings-field">
        <span>World PIN</span>
        <div class="atlas-settings-pin-row">
          <input class="atlas-input" type="password" name="pin"
                 value="${escapeAttr(reg.pin ?? '')}"
                 placeholder="4 digits"
                 inputmode="numeric"
                 maxlength="4" />
          <button type="button" class="atlas-btn-ghost atlas-settings-pin-toggle" data-shown="false">Show</button>
        </div>
      </label>
      <p class="atlas-settings-hint" data-role="pin-hint">One World PIN for all your worlds. It belongs to your onlyworlds.com account: chosen with your first world there, and changed in <a class="atlas-settings-link atlas-link-inline" data-link="account-settings" href="${OW_SETTINGS_URL}" target="_blank" rel="noopener">Account settings</a> under World PIN. Typing it here does not change it there.</p>
      <p class="atlas-settings-hint" data-role="pin-state" role="status"${reg.pin ? '' : ' hidden'}>${escapeText(pinStateLine(reg))}</p>
      ${reg.account_token ? '' : renderEmailField(reg)}
    </section>
  `;
}

/**
 * The email only fills the sign-in fields of Make online and a new online
 * world, which ask for it only while signed out; signed in, nothing reads it.
 */
function renderEmailField(reg: WorldsRegistry): string {
  return `
      <label class="atlas-settings-field">
        <span>Email</span>
        <input class="atlas-input" type="email" name="email"
               value="${escapeAttr(reg.email ?? '')}"
               placeholder="you@example.com"
               autocomplete="email" />
      </label>
      <p class="atlas-settings-hint" data-role="email-hint">Your onlyworlds.com email. Where Atlas asks you to sign in, such as Make online, it fills it in from here.</p>
  `;
}

/** What Forget says: a token Atlas made is revoked on onlyworlds.com; a pasted one is only forgotten here. */
export const FORGET_REVOKED_LINE = "Signed out. Atlas's token is revoked on OnlyWorlds. Opened worlds keep their own keys.";
export const FORGET_KEPT_LINE = "Signed out here. Atlas could not confirm that OnlyWorlds revoked its token: check onlyworlds.com, in Account settings under Account tokens.";
export const FORGET_PASTED_LINE = 'Account token forgotten. Opened worlds keep their own keys.';

function renderAccountTokenBlock(reg: WorldsRegistry): string {
  if (reg.account_token) {
    const last4 = reg.account_token.slice(-4);
    return `
      <div class="atlas-settings-field atlas-account-token-block" data-role="account-token-block">
        <span>Account token</span>
        <div class="atlas-account-signed-in">
          <span class="material-symbols-outlined atlas-account-check">check_circle</span>
          <span class="atlas-account-status">Signed in${reg.account_username ? ` as ${escapeText(reg.account_username)}` : ''} <span class="atlas-account-last4">· token …${escapeText(last4)}</span></span>
          <button type="button" class="atlas-btn-ghost" data-action="account-forget">Forget</button>
        </div>
        <p class="atlas-settings-hint">Atlas lists your OnlyWorlds worlds in the sidebar and makes its own key when you open one. Forgetting the token keeps every opened world working.</p>
      </div>
    `;
  }
  // #387: email and password first, as Lantern signs in; the token paste
  // stays for whoever already made one, behind its own line. Where the
  // Sign in with OnlyWorlds button stands, the lead paragraph introduces it and
  // a label saying the same above it goes (2026-10-24).
  const owButton = onlyWorldsSignInButtonHtml('Or with your email or username and password:');
  // A sign-in that ended (2026-12-05, R2): said above the way back, while its mark stands.
  const ended = signInEndedMark(reg)
    ? `<p class="atlas-settings-hint" data-role="sign-in-ended" role="status">${escapeText(SIGN_IN_ENDED_LINE)}</p>`
    : '';
  return `
    <div class="atlas-settings-field atlas-account-token-block" data-role="account-token-block">
      ${ended}
      ${owButton ? '' : '<span>Sign in to OnlyWorlds</span>'}
      ${owButton}
      <form class="atlas-account-password" data-role="account-password-form" novalidate>
        <input class="atlas-input" type="text" name="account-login" data-draft placeholder="Email or username"
               autocomplete="username" autocapitalize="off" spellcheck="false" aria-label="Email or username" />
        <div class="atlas-settings-pin-row">
          <input class="atlas-input" type="password" name="account-password" data-draft placeholder="Password"
                 autocomplete="current-password" aria-label="Password" />
          <button type="submit" class="atlas-btn-primary" data-action="account-sign-in-password"${signingIn === 'password' ? ' disabled' : ''}>${signingIn === 'password' ? 'Signing in…' : 'Sign in'}</button>
        </div>
      </form>
      <div class="atlas-modal-error" data-role="account-token-error"${signInError ? '' : ' hidden'}>${escapeText(signInError)}</div>
      <p class="atlas-settings-hint">${windowKeepsNothing() ? 'This window keeps nothing, so your worlds open in a normal one.' : 'Your worlds appear in the sidebar, and each opens without a key to copy.'} Atlas keeps a token of its own ${windowKeepsNothing() ? 'while this window is open' : import.meta.env.VITE_ATLAS_SHELL ? appWords('account.tokenFor.frag') : 'for this browser'}, never your password. ${noAccountYetHtml()}</p>
      <details class="atlas-account-token-alt" data-role="account-token-alt">
        <summary>I have an account token</summary>
        <div class="atlas-settings-pin-row">
          <input class="atlas-input" type="password" name="account-token" data-draft
                 placeholder="ow_a_..."
                 autocomplete="off" spellcheck="false" aria-label="Account token" />
          <button type="button" class="atlas-btn-primary" data-action="account-sign-in"${signingIn === 'token' ? ' disabled' : ''}>${signingIn === 'token' ? 'Checking…' : 'Sign in'}</button>
        </div>
        <p class="atlas-settings-hint">Made on onlyworlds.com, in <a class="atlas-settings-link atlas-link-inline" data-link="account-tokens" href="${OW_ACCOUNT_TOKENS_URL}" target="_blank" rel="noopener">Account settings</a> under Account tokens.</p>
      </details>
    </div>
  `;
}

/**
 * What the PIN field says of the PIN it keeps: saved only once OnlyWorlds took it beside a key that writes
 * (`registry/pin-proof.ts`), refused when OnlyWorlds said so, and otherwise kept here, not checked yet.
 */
export function pinStateLine(reg: WorldsRegistry): string {
  if (!reg.pin) return '';
  if (reg.pin_state === 'proved') return 'World PIN saved';
  if (reg.pin_state === 'refused') return PIN_REFUSED_LINE;
  return PIN_UNCHECKED_LINE;
}

/** What the field says of a PIN OnlyWorlds refused, and of one not checked yet. */
export const PIN_REFUSED_LINE = 'OnlyWorlds did not accept this World PIN. Check it and save it again.';
export const PIN_UNCHECKED_LINE = 'Not checked by OnlyWorlds yet';

/**
 * The PINs asked about in this opening of Settings: one question per PIN per opening (its redraws ask
 * nothing more). A question that got an answer leaves a state, so it is never asked again; one that got
 * none (offline, a busy server) is asked again at the next opening. A question still out is never sent
 * again, whatever opens or saves meanwhile: `askAboutPin` hands back the one in flight.
 */
const askedOnOpen = new Set<string>();

/** Settings opens: a new opening, nothing asked in it yet. */
export function beginSettingsOpening(): void {
  askedOnOpen.clear();
}

/** Tests: a fresh opening, nothing asked yet and nothing out. */
export function __resetPinAskedForTests(): void {
  beginSettingsOpening();
  __resetPinAskInFlightForTests();
}

/** The wait on the open world's key in Settings' words (the PIN kept, not checked); the plain line when it ended meanwhile. */
function waitLineFor(reg: WorldsRegistry): string {
  const active = getState().active;
  const key = active ? reg.worlds.find((w) => w.id === active.worldId)?.api?.api_key : undefined;
  const wait = rateWaitOf(key);
  return wait ? pinCheckWaitLine(wait.pin, wait.until - Date.now()) : PIN_UNCHECKED_LINE;
}

export function wireAccountTab(toasts: ToastManager): void {
  const emailInput = document.querySelector<HTMLInputElement>('.atlas-settings input[name="email"]');
  const pinInput = document.querySelector<HTMLInputElement>('.atlas-settings input[name="pin"]');
  const pinToggle = document.querySelector<HTMLButtonElement>('.atlas-settings-pin-toggle');
  pinToggle?.addEventListener('click', () => {
    const shown = pinToggle.dataset.shown === 'true';
    if (pinInput) pinInput.type = shown ? 'password' : 'text';
    pinToggle.dataset.shown = String(!shown);
    pinToggle.textContent = shown ? 'Show' : 'Hide';
  });
  emailInput?.addEventListener('change', () => {
    const next = setEmail(getState().registry, emailInput.value);
    saveRegistry(next);
    patchSlice('registry', next);
    toasts.info('Email saved');
  });
  // The line under the field follows the PIN's state, whoever proves it (a write that lands, a door).
  const stateLine = document.querySelector<HTMLElement>('.atlas-settings [data-role="pin-state"]');
  if (stateLine) {
    const off = subscribe(() => {
      if (!stateLine.isConnected) { off(); return; }
      const line = pinStateLine(getState().registry);
      if (stateLine.textContent !== line) stateLine.textContent = line;
      stateLine.hidden = !line;
    });
  }
  // Opening Settings asks once about a PIN kept but not checked yet (an older Atlas kept it, or no world
  // was open when it was typed): one question per PIN in a session.
  const kept = getState().registry;
  if (kept.pin && !kept.pin_state && !askedOnOpen.has(kept.pin)) {
    const asking = kept.pin;
    askedOnOpen.add(asking);
    // Nothing to ask with (no world open that writes): the question is not spent.
    void askAboutPin(asking).then((said) => { if (said === 'unasked' || said === 'waiting') askedOnOpen.delete(asking); });
  }
  pinInput?.addEventListener('change', async () => {
    const prevPin = getState().registry.pin;
    // Spent before the save lands: the panel redraws on the save (a click away leaves nothing focused) and
    // its opening path must not ask too. The save's own question below is the one; 'unasked' gives it back.
    const typed = pinInput.value.trim();
    if (typed) askedOnOpen.add(typed);
    const next = setPin(getState().registry, pinInput.value);
    saveRegistry(next);
    patchSlice('registry', next);
    const newPin = next.pin;
    // A PIN removed: the open world's engine on it goes too, so nothing calls the world online that no
    // longer saves there (gate 4 S3).
    if (!newPin) { detachOnPinRemoved(); toasts.info('World PIN removed'); return; }
    // Saved here at once; "PIN saved" only once OnlyWorlds took it. One question per save.
    if (newPin === prevPin && next.pin_state) {
      if (next.pin_state === 'refused') toasts.error(pinStateLine(next)); else toasts.info(pinStateLine(next));
      return;
    }
    // Asked first, then attached on every answer (1.125.0): a refusal is recorded before the attach, so the
    // engine starts stopped and the wrong PIN reached keel once; no answer or a wait attaches, and the engine
    // shares the key's wait. The world asked about is the one open now.
    const askedFor = getState().active?.worldId ?? null;
    askedOnOpen.add(newPin);
    const said = await askAboutPin(newPin);
    if (said === 'unasked' || said === 'waiting') askedOnOpen.delete(newPin);
    // The field moved on while the question was out: say what is kept now, never this save's answer.
    const now = getState().registry;
    if (now.pin !== newPin) { toasts.info(pinStateLine(now) || 'World PIN removed'); return; }
    // Read again after the await: a world switched meanwhile is never attached to another's store (gate 4 S2).
    attachOnPinAnswer(askedFor, newPin);
    if (said === 'proved') pinProvedByPress(newPin);
    if (said === 'refused') toasts.error(PIN_REFUSED_LINE);
    else if (said === 'waiting') toasts.info(waitLineFor(now));
    else toasts.info(said === 'proved' ? 'World PIN saved' : PIN_UNCHECKED_LINE);
  });
  wireAccountTokenBlock(toasts);
}

/** A sign-in in flight, by its door: the tab's redraw draws its button busy until it ends. */
let signingIn: 'password' | 'token' | null = null;
/** What the sign-in last said went wrong, drawn with the tab, so a redraw keeps it until the next try. */
let signInError = '';

function wireAccountTokenBlock(toasts: ToastManager): void {
  const block = document.querySelector<HTMLElement>('.atlas-settings [data-role="account-token-block"]');
  if (!block) return;

  wireOnlyWorldsSignIn(block, toasts);
  const signInBtn = block.querySelector<HTMLButtonElement>('[data-action="account-sign-in"]');
  const tokenInput = block.querySelector<HTMLInputElement>('input[name="account-token"]');
  // Found at the moment it is used: a redraw of the tab replaces the line wired here (the 1.125.21 gate's S2).
  const errorLine = (): HTMLElement | null => document.querySelector<HTMLElement>('.atlas-settings [data-role="account-token-error"]');

  const showError = (msg: string): void => {
    signInError = msg;
    const errorEl = errorLine();
    if (!errorEl) return;
    errorEl.textContent = msg;
    errorEl.hidden = false;
  };

  const passwordForm = block.querySelector<HTMLFormElement>('[data-role="account-password-form"]');
  const loginInput = passwordForm?.querySelector<HTMLInputElement>('input[name="account-login"]');
  const passwordInput = passwordForm?.querySelector<HTMLInputElement>('input[name="account-password"]');
  const passwordBtn = passwordForm?.querySelector<HTMLButtonElement>('[data-action="account-sign-in-password"]');

  passwordForm?.addEventListener('submit', (e) => {
    e.preventDefault();
    if (!loginInput || !passwordInput || !passwordBtn) return;
    if (!loginInput.value.trim() || !passwordInput.value) {
      showError('Enter your email or username and your password.');
      return;
    }
    signInError = '';
    const errorEl = errorLine();
    if (errorEl) errorEl.hidden = true;
    signingIn = 'password';
    passwordBtn.disabled = true;
    passwordBtn.textContent = 'Signing in…';
    void (async () => {
      let minted: { token: string; tokenId: string };
      try {
        minted = await signInWithPassword(loginInput.value, passwordInput.value);
      } catch (err) {
        console.warn('[settings] password sign-in refused');
        signingIn = null;
        showError(passwordSignInLine(err));
        passwordBtn.disabled = false;
        passwordBtn.textContent = 'Sign in';
        return;
      }
      passwordInput.value = '';
      await completeSignIn(minted.token, () => {
        passwordBtn.disabled = false;
        passwordBtn.textContent = 'Sign in';
      }, minted.tokenId);
    })();
  });

  const signIn = async (): Promise<void> => {
    if (!tokenInput || !signInBtn) return;
    const token = tokenInput.value.trim();
    if (!token) return;
    if (!token.startsWith('ow_a_')) {
      showError('Account tokens start with ow_a_: this looks like a different kind of key.');
      return;
    }
    signInError = '';
    const errorEl = errorLine();
    if (errorEl) errorEl.hidden = true;
    signingIn = 'token';
    signInBtn.disabled = true;
    signInBtn.textContent = 'Checking…';
    await completeSignIn(token, () => {
      signInBtn.disabled = false;
      signInBtn.textContent = 'Sign in';
    });
  };

  /**
   * A token in hand, pasted or just minted: check it, keep it, and open what
   * waited for it. A minted one (with its id) that is not kept is revoked at
   * once, never left live with no one holding it.
   */
  const completeSignIn = async (token: string, onRefused: () => void, tokenId?: string): Promise<void> => {
    let username: string;
    try {
      username = (await new AccountClient(token).getProfile()).username;
    } catch (err) {
      console.warn('[settings] sign-in failed:', err);
      if (tokenId) void revokeAtlasToken(token, tokenId);
      signingIn = null;
      showError(signInErrorLine(err));
      onRefused();
      return;
    }
    // The settings panel re-renders from the registry patch; the block flips
    // to the signed-in state on that pass.
    signingIn = null;
    void keepSignIn(token, username, toasts, tokenId);
  };

  signInBtn?.addEventListener('click', () => void signIn());
  tokenInput?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') void signIn();
  });

  block.querySelector<HTMLButtonElement>('[data-action="account-forget"]')?.addEventListener('click', () => {
    // Signed out here first, offline too; the revoke runs on the copy in hand (R3).
    const token = getState().registry.account_token;
    const tokenId = mintedTokenId(getState().registry);
    const next = setAccountToken(getState().registry, undefined);
    saveRegistry(next);
    patchSlice('registry', next);
    // A link that waited for a sign-in waited for this account's: it goes too.
    void import('../setup/open-door').then(m => m.dropHeldOpen());
    void import('../setup/join-door').then(m => { m.takeJoinHeldForSignIn(); });
    toasts.dismiss(WAITS_FOR_SIGN_IN);
    if (!token || !tokenId) {
      // A pasted token: made somewhere else, maybe used there too, so never revoked.
      toasts.info(FORGET_PASTED_LINE);
      return;
    }
    void revokeAtlasToken(token, tokenId).then(outcome => {
      // Signed in again while keel answered: a line about the old token would read as about the new one.
      if (getState().registry.account_token) return;
      if (outcome === 'revoked') toasts.info(FORGET_REVOKED_LINE);
      else toasts.show(FORGET_KEPT_LINE, 'error', 15_000);
    });
  });
}
