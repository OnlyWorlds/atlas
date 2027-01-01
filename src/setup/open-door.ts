/**
 * The `#/open/<world id>` door: "Open in Atlas" on a
 * world's page on onlyworlds.com opens that world here.
 *
 * It rides the account sign-in, never a code or a key in the URL: a world
 * already here opens; signed in, the account's row for that id opens through
 * the same `openAccountWorld` as a click in the Worlds list (#199), after one
 * question that names it (1.125.0, 2026-11-22, R2): with a world open, the corner
 * toast's Open; with none, the where-question itself, or without a folder
 * picker a card whose Open is the click the browser-storage request needs.
 * Signed out, or signed in with no row for that id, the public path runs
 * (1.123, `setup/public-door.ts`): a world anyone may read opens as a
 * view-only copy after an ask, and a world the public cannot read gets this
 * door's own words (signed out, a card that holds the sign-in, the id waiting
 * in memory, as a person's invitation does: R1). Only ever a download:
 * nothing here uploads into the world the link names (contract R7).
 *
 * `pressed` (1.172.0): the owner pressed Open in Atlas on their world's page on onlyworlds.com (`captureSitePress`). They
 * have said so there, and this page was loaded for it, so their own world opens with no second question. Every other
 * link keeps it, since opening makes a key on the account. A world shared with them, and a browser where that question
 * does something else too (`whereUnasked`), ask as before.
 */

import { getState } from '../core/state';
import { homeHash, navigate, parseHash, settingsHash } from '../core/router';
import { isMemoryWorld } from '../core/memory-world';
import { opensSettled } from '../core/activation-chain';
import { findLinkedWorld, findWorldByServerId } from '../registry/registry';
import { accountWorldsWhenFetched, openAccountWorld } from '../sync/account-worlds';
import { activateWorld } from '../sidebar/worlds-sidebar';
import { isTourFlagActive } from '../tour/tour-flag';
import { isBrowserWorld } from '../core/browser-worlds';
import { whereUnasked } from '../ui/where-choice';
import type { WorldWhere } from './world-parent';
import { clearOpenLanding, parkedLandingFor, touchOpenLanding } from '../core/open-landing';
import { WAITS_FOR_SIGN_IN, type ToastManager } from '../ui/toast-manager';
import type { AccountWorldRow, WorldRegistryEntry } from '../core/types';
import { runPublicDoor, storageAnswer, type PublicDoorCtx } from './public-door';
import { BROWSER_STORAGE_FULL_LINE, browserStorageDoorOpen, hasFolderMode, knownOpfsStatus, opfsStatus } from '../core/capabilities';
import { PublicAskModal } from '../ui/public-ask-modal';
import { OpenSignInCard, openSignInCardShown } from '../ui/open-sign-in-card';
import { onlyWorldsSignInOffered } from '../ui/onlyworlds-sign-in-button';
import { beginOnlyWorldsSignIn, type SignInResume } from '../sync/onlyworlds-sign-in';
import { flushBeforeUnloading } from '../core/reload-offer';
import { problemFor } from '../core/problems';
import { joinHeldForSignIn } from './join-door';
import { SIGN_IN_ENDED_LINE, signInEndedNow } from '../sync/sign-in-ended';

export const OPEN_MALFORMED_LINE = 'This link to open a world is not complete. Open the world again from onlyworlds.com.';
/** The card's line when the world's name is not known (a private world, read keyless). */
export const OPEN_SIGN_IN_CARD_LINE = 'This link opens a world on onlyworlds.com. Sign in to Atlas with your OnlyWorlds account and it opens here.';
/** The card's line from the public ask's Sign in, where the name is known. */
export function openSignInNamedLine(name: string): string {
  return `Sign in to Atlas with your OnlyWorlds account to open "${name}" here.`;
}
/** Said in Settings after the card's Email and password, until the sign-in takes it down. */
export const OPEN_SIGN_IN_LINE = 'Sign in here with your OnlyWorlds account. The world you opened from onlyworlds.com opens after that.';
const SIGNED_IN_ANOTHER_LINE = 'Atlas is signed in with another account now. Open the world again from onlyworlds.com.';
export const OPEN_UNREAD_LINE = 'Atlas could not read your worlds on OnlyWorlds just now. Open the world again from onlyworlds.com in a moment.';
const OPEN_TOUR_LINE = 'Finish the tour first, then open the world again from onlyworlds.com.';

/** An id waiting for the sign-in (memory only, as the captured id is). */
let heldForSignIn: string | null = null;

/** Run the door for an id `open-capture` took ('' when malformed), once. */
export async function runOpenLink(id: string, toasts: ToastManager, pressed = false): Promise<void> {
  if (id === '') { toasts.error(OPEN_MALFORMED_LINE); return; }
  await openWorldById(id, toasts, pressed);
}

/**
 * The sign-in in Settings succeeded: an id that waited for it runs the door
 * again. True when one was waiting (the door then speaks).
 */
export async function resumeOpenAfterSignIn(toasts: ToastManager): Promise<boolean> {
  const id = heldForSignIn;
  heldForSignIn = null;
  if (!id) return false;
  await openWorldById(id, toasts);
  return true;
}

/** The id waiting for the sign-in, and its return after Sign in with OnlyWorlds's round trip unloaded the page. */
export function openHeldForSignIn(): string | null { return heldForSignIn; }
export function holdOpenForSignIn(id: string): void { heldForSignIn = id; }

/** A waiting id is dropped: another door took the sign-in, or the token was forgotten. */
export function dropHeldOpen(): void {
  heldForSignIn = null;
}

async function openWorldById(id: string, toasts: ToastManager, pressed = false): Promise<void> {
  if (isTourFlagActive()) {
    toasts.info(OPEN_TOUR_LINE);
    return;
  }
  // The boot reconciliation runs first on the chain and can bring a lost
  // copy back into the registry: look for one after it. A world whose drive
  // does not answer (the app) is waited for two seconds, never for good.
  await opensSettled(2_000);
  if (await openHere(id, toasts, pressed)) return;
  const token = getState().registry.account_token;
  if (!token) {
    // Signed out: a world anyone may read takes the public path (1.123). A sign-in that ended takes it
    // too (2026-12-05, R3): a world the public cannot read gets the card, which then says the sign-in
    // ended, and the id waits.
    await runPublicDoor(id, toasts, publicCtx(id, null, toasts));
    return;
  }
  // A fresh read: a world made or shared since this tab last asked is on it,
  // and an old failure is not repeated from the slice.
  const rows = await accountWorldsWhenFetched(token, undefined, { fresh: true });
  if (getState().registry.account_token !== token) {
    // The list met a sign-in that ended (R1 let the token go): the signed-out path, as above (R3). A
    // sign-in or a Forget elsewhere meanwhile: nothing.
    if (signInEndedNow()) await runPublicDoor(id, toasts, publicCtx(id, null, toasts));
    return;
  }
  if (rows === null) {
    toasts.error(getState().accountWorlds.error ?? OPEN_UNREAD_LINE, 12_000);
    return;
  }
  const row = rows.find(r => r.id === id);
  if (!row) {
    // No row for it on this account: a world anyone may read takes the public path (1.123).
    await runPublicDoor(id, toasts, publicCtx(id, token, toasts));
    return;
  }
  // Nothing can be kept here, one's own world neither: a public one is read as anybody reads it.
  const unkept = async (): Promise<void> => {
    if (row.public_read) await runPublicDoor(id, toasts, publicCtx(id, token, toasts));
    else sayNotHere(id, toasts);
  };
  if (!hasFolderMode() && await storageAnswer('ok') !== 'ok') { await unkept(); return; }
  askToOpen(row, token, toasts, pressed && row.role === 'owner' ? await whereUnasked() : null);
  ifStorageSaysNo(() => !!document.querySelector('[data-modal="open-account"]'), () => { void unkept(); });
}

/** A world that would have to be kept, in a window that can keep none: no sign-in helps here, so none is offered. */
export const OPEN_NOT_HERE_LINE = 'This window keeps nothing, so this world cannot open here. Open the link in a normal window to sign in and open it.';
export const OPEN_NOT_HERE_FULL_LINE = "This browser's storage for Atlas is full, so this world cannot open here. Free some space, then open the link again.";

function sayNotHere(id: string, toasts: ToastManager): void {
  dropHeldOpen();
  // The address no longer holds the link, so the card hands it over.
  const landing = parkedLandingFor(id);
  const place = landing?.kind === 'writing' ? `/writing${landing.narrativeId ? `/${landing.narrativeId}` : ''}`
    : landing ? `/elements/${landing.ids.join(',')}` : '';
  const copy = (): void => {
    navigator.clipboard.writeText(`${window.location.origin}/#/open/${id}${place}`)
      .then(() => toasts.success('Copied the link.'), () => toasts.error('Atlas could not copy the link. Copy it from where you found it.'));
  };
  new PublicAskModal({
    line: knownOpfsStatus() === 'full' ? OPEN_NOT_HERE_FULL_LINE : OPEN_NOT_HERE_LINE,
    dataModal: 'open-not-here', openWord: 'Copy the link', onOpen: copy,
  }).open();
}

/** A world of the account pressed on the first screen of a window that can keep none: a public one opens to read, as its link does. */
export async function openUnkeptWorld(row: AccountWorldRow, toasts: ToastManager): Promise<void> {
  clearOpenLanding();
  if (row.public_read) await runPublicDoor(row.id, toasts, publicCtx(row.id, getState().registry.account_token ?? null, toasts));
  else toasts.info(knownOpfsStatus() === 'full' ? BROWSER_STORAGE_FULL_LINE : `This window keeps nothing, so "${row.name}" cannot open here. Open Atlas in a normal window.`, 12_000);
}

/** Signed out, a world the door cannot open: the id waits for the sign-in, and the card holds it (R1). */
function saySignIn(id: string, toasts: ToastManager, name?: string): void {
  if (!hasFolderMode() && !browserStorageDoorOpen()) {
    // Storage said no only after the ask, which named a world anybody may read: asked again, as this window can open it.
    if (name) void runPublicDoor(id, toasts, publicCtx(id, null, toasts)); else sayNotHere(id, toasts);
    return;
  }
  heldForSignIn = id;
  showSignInCard(toasts, name);
  ifStorageSaysNo(openSignInCardShown, () => { OpenSignInCard.putDown(); saySignIn(id, toasts, name); });
}

/** Storage that says no only while a card that counts on it is up: the card gives way to what such a window says. */
function ifStorageSaysNo(isUp: () => boolean, then: () => void): void {
  if (import.meta.env.VITE_ATLAS_SHELL || hasFolderMode() || !browserStorageDoorOpen()) return;
  void opfsStatus().then(() => { if (isUp() && !browserStorageDoorOpen()) then(); });
}

/** An open from a link whose token a sign-in that ended let go (2026-12-05, R3): the id waits, the card says so. */
export function holdOpenAfterSignInEnded(id: string, toasts: ToastManager): void {
  saySignIn(id, toasts);
}

/**
 * A sign-in that came back cancelled or failed with an id held (`sign-in-return.ts`): the card again,
 * the id still held, in place of the return's Open Settings. Its Not now drops the id.
 */
export function askSignInAgain(toasts: ToastManager): void {
  if (heldForSignIn) showSignInCard(toasts);
}

/** The card (`ui/open-sign-in-card.ts`), over the page as it is: it does not navigate. */
function showSignInCard(toasts: ToastManager, name?: string): void {
  new OpenSignInCard({
    // While a sign-in that ended stands, the card says that (2026-12-05, R3).
    line: signInEndedNow() ? SIGN_IN_ENDED_LINE : name ? openSignInNamedLine(name) : OPEN_SIGN_IN_CARD_LINE,
    focusNotNow: !!getState().active?.worldId,
    ...(onlyWorldsSignInOffered() ? { onOnlyWorlds: () => signInWithOnlyWorldsFromCard(toasts, name) } : {}),
    onPassword: () => {
      navigate(settingsHash(getState().active?.worldId ?? null, 'onlyworlds'));
      // Taken down by the sign-in itself (settings-account), never left up
      // through the Open question it leads to (a walk, 2026-10-16).
      toasts.show(OPEN_SIGN_IN_LINE, 'info', 20_000, { dedupeKey: WAITS_FOR_SIGN_IN });
    },
    onDrop: dropHeldOpen,
  }).open();
}

/**
 * The card's Sign in with OnlyWorlds, inside its click: the held id and its landing go into the resume
 * before any await (the page unload drops memory), with the page behind the card as its route, as the
 * shared button does (`onlyworlds-sign-in-button.ts`); then the rooms are saved, then the tab leaves.
 * A Back that brings the page out of the browser's cache drops the parked resume and shows the card
 * again, the id still held; a begin that fails shows it again too.
 */
function signInWithOnlyWorldsFromCard(toasts: ToastManager, name?: string): void {
  const resume: SignInResume = { hash: location.hash || '#/' };
  const open = heldForSignIn;
  if (open) {
    resume.open = open;
    const landing = parkedLandingFor(open);
    if (landing) resume.landing = landing;
  }
  const join = joinHeldForSignIn();
  if (join) resume.join = join;
  void (async () => {
    try {
      await flushBeforeUnloading();
      window.addEventListener('pageshow', (e) => {
        if (!e.persisted) return;
        if (heldForSignIn) showSignInCard(toasts, name);
      }, { once: true });
      await beginOnlyWorldsSignIn(resume);
    } catch (err) {
      toasts.error(problemFor(err, { inline: true, doing: 'signing in' }).sentence);
      if (heldForSignIn) showSignInCard(toasts, name);
    }
  })();
}

function sayNotAmong(toasts: ToastManager): void {
  const who = getState().registry.account_username;
  toasts.error(`This world is not among the worlds of ${who ? who : 'the account Atlas is signed in with'} on OnlyWorlds. Sign in to Atlas with the account that owns it or was invited into it.`, 15_000);
}

/** The public path's hooks into this door: its words for a world it cannot see, and its open of a world already here. */
function publicCtx(id: string, token: string | null, toasts: ToastManager): PublicDoorCtx {
  return {
    token,
    saySignIn: (name) => saySignIn(id, toasts, name),
    sayNotAmong: () => (!hasFolderMode() && !browserStorageDoorOpen() ? sayNotHere(id, toasts) : sayNotAmong(toasts)),
    openHere: (entry, said) => openEntryHere(entry, toasts, said),
    openOwn: () => openHere(id, toasts),
  };
}

/** The one question, named: `Open "<name>"[, shared with you], from your worlds on OnlyWorlds?`. */
export function openAccountLine(row: AccountWorldRow): string {
  return `Open "${row.name}"${row.role === 'owner' ? '' : ', shared with you'}, from your worlds on OnlyWorlds?`;
}

/**
 * The confirm: nothing is made before the person's Open (P1). With a world open in the tab, the corner toast
 * (it takes no focus). With none (1.125.0, 2026-11-22, R2): with the folder picker, the open runs at once and its
 * where-question is the confirm, named; without one (Firefox), a card whose Open is the click the storage
 * request needs. A Cancel or a Not now is the person's no: nothing offers it again, and the row stays under
 * "Your worlds on OnlyWorlds" on the first screen.
 */
function askToOpen(row: AccountWorldRow, token: string, toasts: ToastManager, unasked: WorldWhere | null = null): void {
  // The tour may have started, or the sign-in moved, while the list was read: checked before any question.
  if (isTourFlagActive()) { toasts.info(OPEN_TOUR_LINE); return; }
  // A token gone since the list: a sign-in that ended says so and the id waits (2026-12-05, R3); else another account.
  const tokenMoved = (): void => {
    if (signInEndedNow()) saySignIn(row.id, toasts);
    else toasts.info(SIGNED_IN_ANOTHER_LINE);
  };
  if (getState().registry.account_token !== token) { tokenMoved(); return; }
  const stillAsked = (): boolean => {
    // The toast and the card stay until pressed: the row is this token's, and the tour may have started since.
    if (isTourFlagActive()) { toasts.info(OPEN_TOUR_LINE); return false; }
    if (getState().registry.account_token !== token) { tokenMoved(); return false; }
    return true;
  };
  if (unasked) {
    touchOpenLanding(row.id);
    void openAccountWorld(row, toasts, { fromLink: true, where: unasked });
    return;
  }
  if (getState().active?.worldId) {
    toasts.show(openAccountLine(row), 'info', 0, {
      actions: [{
        label: 'Open',
        run: () => {
          if (!stillAsked()) return;
          touchOpenLanding(row.id);
          void openAccountWorld(row, toasts);
        },
      }],
    });
    return;
  }
  if (hasFolderMode()) {
    touchOpenLanding(row.id);
    void openAccountWorld(row, toasts, { fromLink: true });
    return;
  }
  new PublicAskModal({
    line: openAccountLine(row),
    dataModal: 'open-account',
    // Synchronous inside the click: `openAccountWorld` asks the browser to keep worlds before its first await.
    onOpen: () => {
      if (!stillAsked()) return;
      touchOpenLanding(row.id);
      void openAccountWorld(row, toasts, { fromLink: true });
    },
  }).open();
}

/**
 * A copy already here opens as it is. True when there was one. A route alone
 * never activates a world mid-session, so this activates it. Silently only
 * when no world is open: a link from anyone never moves a person out of the
 * world they are in without their click (2026-10-16), and a folder's
 * permission query runs after the open world is cleared, so a refused one
 * would leave that world empty. Any open that did not happen
 * asks for a click too.
 */
async function openHere(id: string, toasts: ToastManager, pressed = false): Promise<boolean> {
  const reg = getState().registry;
  const linked = findLinkedWorld(reg, id);
  const here = linked ?? findWorldByServerId(reg, id);
  if (!here) return false;
  // A world unlinked here stays as it is: the link names it, never relinks it.
  const said = () => {
    if (!linked) toasts.info(`${here.name} is already here, no longer linked to OnlyWorlds, so Atlas opened it as it is.`, 10_000);
  };
  return openEntryHere(here, toasts, said, pressed);
}

/**
 * Open a world already here as the door does (a world it names, or the
 * public path's copy): `said` once it opened. False when the registry forgot
 * it (its folder gone), so the caller may find another way.
 */
async function openEntryHere(here: WorldRegistryEntry, toasts: ToastManager, said: () => void = () => {}, pressed = false): Promise<boolean> {
  const active = getState().active?.worldId ?? null;
  if (active === here.id) {
    // One read from memory keeps its address under a link, so the link may have landed on its element already.
    if (!isMemoryWorld(here) || parseHash(window.location.hash).mode === 'home') navigate(homeHash(here.id));
    said();
    return true;
  }
  if (active === null) {
    let passed = false;
    if (await activateWorld(here.id, toasts, { silent: true, permissionMode: 'query', onPassed: () => { passed = true; } })) {
      said();
      return true;
    }
    if (passed) return true; // another world was picked while this one's drive was waited for: that is the answer
    // Taken off the list meanwhile: the account's copy is the way back. A folder that cannot be found keeps its row.
    if (!getState().registry.worlds.some(w => w.id === here.id)) return false;
  }
  // The owner's press on the site loaded this page: the world that opened with it was nobody's choice just now. One
  // kept in this browser needs no permission, so the open one is never left for a world that then doesn't open.
  if (pressed && active !== null && isBrowserWorld(here) && !here.cleared_at) {
    if (await activateWorld(here.id, toasts)) said();
    return true;
  }
  // The click opens it, or says in its own words why it cannot (a cleared
  // copy, a lost folder).
  toasts.show(`Open "${here.name}" here?`, 'info', 0, {
    actions: [{ label: 'Open it', run: () => { void activateWorld(here.id, toasts).then(ok => { if (ok) said(); }); } }],
  });
  return true;
}
