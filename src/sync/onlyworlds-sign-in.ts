/**
 * Sign in with OnlyWorlds (keel's sign-in handoff, §4 of its handoff
 * sheet).
 * The SDK's two calls (4.46.0): `signInWithOnlyWorlds` sends the tab to
 * onlyworlds.com with a PKCE challenge, `completeSignIn` trades the code on
 * `/signin/callback`. The token is kept as every sign-in keeps it
 * (`after-sign-in.ts`).
 *
 * Where the person was rides in the SDK's own record as its `resume`: read
 * at once on the callback page (`pendingSignInResume`, 4.215.0) so the router
 * starts on that route, then handed back by `completeSignIn` on every answer,
 * keel's Cancel and every refusal included (4.214.0), so a person who cancels
 * still lands where they were (contract R5, R7).
 */

import { OwV2Client, OwSignInError, pendingSignInResume } from '@onlyworlds/sdk';
import { ATLAS_CLIENT_NAME, DEFAULT_V2_BASE } from './ow-v2-client-adapter';
import { appWords } from '../core/app-words';
import { CANNOT_REACH_LINE } from '../setup/key-check-errors';
import { JOIN_CODE_RE } from '../core/join-capture';
import { OPEN_PACKET_MAX, UUID_RE } from '../core/open-capture';
import type { ParkedLanding } from '../core/open-landing';

/** keel's registry: `GET /api/v2/auth/clients` lists `atlas` with exactly this address (production only). */
export const SIGN_IN_CLIENT_ID = 'atlas';
export const SIGN_IN_REDIRECT_URI = 'https://atlas.onlyworlds.com/signin/callback';
export const SIGN_IN_CALLBACK_PATH = '/signin/callback';
const SIGN_IN_ORIGIN = new URL(SIGN_IN_REDIRECT_URI).origin;

/** The doors that come back open after the round trip. */
export type SignInDoor = 'make-online' | 'new-api';

export interface SignInResume {
  /** The route at the press: `#/...`. */
  hash: string;
  door?: SignInDoor;
  /** A world id an Open in Atlas link held for the sign-in (open-door). */
  open?: string;
  /** A person's invitation code held for the sign-in (join-door). */
  join?: string;
  /** Where the held Open link lands once its world opens (core/open-landing), beside `open`. */
  landing?: ResumeLanding;
}

/** An Open link's landing as the resume carries it (`core/open-landing`'s parked shape). */
export type ResumeLanding = ParkedLanding;

function readLanding(v: unknown): ResumeLanding | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  if (typeof o.at !== 'number' || !Number.isFinite(o.at) || o.at <= 0) return null;
  if (o.kind === 'writing') {
    if (o.narrativeId === null) return { kind: 'writing', narrativeId: null, at: o.at };
    return typeof o.narrativeId === 'string' && UUID_RE.test(o.narrativeId) ? { kind: 'writing', narrativeId: o.narrativeId, at: o.at } : null;
  }
  if (o.kind === 'elements' && Array.isArray(o.ids) && o.ids.length > 0 && o.ids.length <= OPEN_PACKET_MAX
    && o.ids.every(id => typeof id === 'string' && UUID_RE.test(id))) {
    return { kind: 'elements', ids: o.ids as string[], at: o.at };
  }
  return null;
}

/**
 * Offered only on the registered origin (R1): from a preview deployment or a
 * dev server the round trip would come back to production Atlas, another
 * origin with other storage.
 */
export function canSignInWithOnlyWorlds(origin: string = globalThis.location?.origin ?? ''): boolean {
  // The desktop app signs in through its own loopback return (round B, P12).
  if (import.meta.env.VITE_ATLAS_SHELL) return true;
  return origin === SIGN_IN_ORIGIN;
}

export function isSignInCallback(pathname: string = globalThis.location?.pathname ?? ''): boolean {
  return pathname.replace(/\/$/, '') === SIGN_IN_CALLBACK_PATH;
}

const HASH_MAX = 2048;

/** A resume read back, each part checked by shape; a part that fails is dropped, never guessed (R5). */
export function readResume(raw: string | null | undefined): SignInResume {
  let v: unknown = null;
  try { v = raw ? JSON.parse(raw) : null; } catch { v = null; }
  return resumeFrom(v);
}

/** The same check on a resume the SDK hands back already parsed. */
export function resumeFrom(v: unknown): SignInResume {
  const o =(v && typeof v === 'object' && !Array.isArray(v)) ? v as Record<string, unknown> : {};
  const hash = typeof o.hash === 'string' && o.hash.startsWith('#/') && o.hash.length <= HASH_MAX
    && !/[\s<>"]/.test(o.hash) ? o.hash : '#/';
  const out: SignInResume = { hash };
  if (o.door === 'make-online' || o.door === 'new-api') out.door = o.door;
  if (typeof o.open === 'string' && UUID_RE.test(o.open)) {
    out.open = o.open;
    // A landing rides only beside the open id it belongs to.
    const landing = readLanding(o.landing);
    if (landing) out.landing = landing;
  }
  if (typeof o.join === 'string' && JOIN_CODE_RE.test(o.join)) out.join = o.join;
  return out;
}

function sessionStore(): Storage | null {
  try { return globalThis.sessionStorage ?? null; } catch { return null; }
}

/** How long the exchange may take before the person is told: the SDK reads an abort as offline. */
export const SIGN_IN_EXCHANGE_LIMIT_MS = 20_000;

function fetchWithin(limitMs: number): typeof fetch {
  return (input, init) => {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), limitMs);
    return fetch(input, { ...init, signal: ctl.signal }).finally(() => clearTimeout(timer));
  };
}

/**
 * Send the tab to onlyworlds.com. The caller has already saved what was
 * pending (R2). Throws when the browser keeps no session storage, since the
 * round trip could not finish here.
 */
export async function beginOnlyWorldsSignIn(resume: SignInResume, navigate?: (url: string) => void): Promise<void> {
  const s = sessionStore();
  if (!s) throw new OwSignInError('failed', 'no session storage');
  // The desktop app (round B, P12): keel's client `onlyworlds-desktop`, a loopback return on a port
  // the shell picks at this press, the person's own browser for the sign-in page, and the answer
  // checked here as the web's callback page checks it (the SDK's state check). The page never leaves.
  if (import.meta.env.VITE_ATLAS_SHELL) {
    type Next = { kind: 'answer'; url: string } | { kind: 'waiting' | 'timeout' | 'closed' };
    const shell = (window as unknown as { __owShell?: { signIn?: {
      listen(): Promise<{ session: string; redirectUri: string }>;
      open(session: string, url: string): Promise<void>;
      next(session: string): Promise<Next>;
      reply(session: string, accepted: boolean): Promise<void>;
      cancel(session: string): Promise<void>;
    } } }).__owShell?.signIn;
    if (!shell) throw new OwSignInError('failed', 'the app cannot sign in here');
    const clientId = 'onlyworlds-desktop';
    // dev-api-base's switch (keel's test site in the test build), by a dynamic import: a static one moves the web build's bundle
    const base = (await import('./dev-api-base')).devV2Base() ?? DEFAULT_V2_BASE;
    const storage = recordStorage(s);
    const client = new OwV2Client({ baseUrl: base, client: ATLAS_CLIENT_NAME, fetch: fetchWithin(SIGN_IN_EXCHANGE_LIMIT_MS) });
    const { session, redirectUri } = await shell.listen();
    let outcome: SignInOutcome | 'timeout' | 'closed';
    // a reload or a navigation away mid sign-in closes the port at once (the gate's NOTE-A)
    const onLeave = (): void => { void shell.cancel(session).catch(() => {}); };
    window.addEventListener('pagehide', onLeave, { once: true });
    // a reply the shell refused: this request was already answered (another press, the five minutes, the
    // shell's own wait for this page's word). The loop goes on and the shell's next says what is left: the
    // five minutes say so, a sign-in no longer listening ends quietly, and while it still listens a browser's
    // retry is checked (gate 3's SHOULD-6 and SHOULD-7, gate 4's NOTE-AC, gate 5's NOTE-AG)
    const replied = (accepted: boolean): Promise<boolean> => shell.reply(session, accepted).then(() => true, () => false);
    let mine: string | null = null; // this sign-in's state, the key to its pending record
    try {
      const { url } = await client.signInWithOnlyWorlds({ clientId, redirectUri, resume, storage, navigate: false });
      mine = new URL(url).searchParams.get('state');
      await shell.open(session, url);
      for (;;) {
        // a second press elsewhere ends this sign-in: its session is gone, and this loop ends quietly (NOTE-A)
        const n = await shell.next(session).catch((): Next => ({ kind: 'closed' }));
        if (n.kind === 'waiting') continue;
        if (n.kind === 'timeout') { outcome = 'timeout'; break; }
        if (n.kind !== 'answer') { outcome = 'closed'; break; }
        try {
          // the trade bounded (120 s), under the shell's wait for this page's word (150 s): the gate's MUST-1
          const trade = client.completeSignIn({ clientId, url: n.url, storage });
          let bound: ReturnType<typeof setTimeout> | undefined;
          const r = await Promise.race([
            trade.finally(() => clearTimeout(bound)),
            new Promise<never>((_, reject) => {
              bound = setTimeout(() => {
                // the race is lost, the trade goes on: a token it brings after this is revoked by its id, never left live (gate 2's NOTE-P)
                void trade.then(late => {
                  if (late.tokenId) void import('./token-revoke').then(m => m.revokeAtlasToken(late.token, late.tokenId!)).catch(() => {});
                }, () => {});
                reject(new OwSignInError('offline', 'the sign-in took too long to finish'));
              }, 120_000);
            }),
          ]);
          if (!(await replied(true))) {
            // refused: the token is revoked by its id, never applied or left live (gate 3's SHOULD-6, SHOULD-7)
            if (r.tokenId) void import('./token-revoke').then(m => m.revokeAtlasToken(r.token, r.tokenId!)).catch(() => {});
            continue;
          }
          outcome = { ok: true, token: r.token, tokenId: r.tokenId ?? null, username: r.account.username, resume: resumeFrom(r.resume) };
          break;
        } catch (error) {
          // another state: the sign-in stays pending (the SDK keeps its record), the port keeps listening
          if (error instanceof OwSignInError && error.reason === 'state_mismatch' && pendingSignInResume({ clientId, storage }) !== null) {
            await replied(false);
            continue;
          }
          if (!(await replied(true))) continue;
          const back = error instanceof OwSignInError ? error.resume : undefined;
          outcome = { ok: false, cancelled: error instanceof OwSignInError && error.reason === 'cancelled', error, resume: back ? resumeFrom(back) : resume, started: true };
          break;
        }
      }
    } finally {
      window.removeEventListener('pagehide', onLeave);
      await shell.cancel(session).catch(() => {});
    }
    // ended by another press or the shell, not by an answer or the five minutes: nothing to say
    if (outcome === 'closed') return;
    const [{ applySignInOutcome }, { toastManager }, { appWords }] = await Promise.all([
      import('../setup/sign-in-return'), import('../ui/toast-manager'), import('../core/app-words'),
    ]);
    if (outcome === 'timeout') {
      // the pending record is removed only when it is this sign-in's: a press that came after holds its own (gate 4's NOTE-AD)
      const key = `ow_signin:${clientId}`;
      let held: unknown;
      try { held = (JSON.parse(storage.get(key) ?? 'null') as { state?: unknown } | null)?.state; } catch { held = undefined; }
      if (mine !== null && held === mine) storage.remove(key);
      toastManager.show(appWords('signin.tooLong'), 'error', 15_000);
      return;
    }
    // the door the press came from is still open in the app: it closes, and comes back signed in
    if (outcome.resume.door) document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await applySignInOutcome(outcome, toastManager);
    return;
  }
  const client = new OwV2Client({ baseUrl: DEFAULT_V2_BASE, client: ATLAS_CLIENT_NAME });
  await client.signInWithOnlyWorlds({
    clientId: SIGN_IN_CLIENT_ID,
    redirectUri: SIGN_IN_REDIRECT_URI,
    resume,
    storage: recordStorage(s),
    ...(navigate ? { navigate } : {}),
  });
}

function recordStorage(s: Storage): { get(k: string): string | null; set(k: string, v: string): void; remove(k: string): void } {
  return { get: k => s.getItem(k), set: (k, v) => s.setItem(k, v), remove: k => s.removeItem(k) };
}

export type SignInOutcome =
  | { ok: true; token: string; tokenId: string | null; username: string; resume: SignInResume }
  | { ok: false; cancelled: boolean; error: unknown; resume: SignInResume; started: boolean };

/**
 * On `/signin/callback`: trade the code, then set the address to `/` and the
 * resumed route. Called at module load, before any other request Atlas makes
 * (R3): the SDK takes `code` and `state` out of the address bar before its
 * first await, and this function swaps the path before returning, so the
 * router reads the resumed route. The route is read from the pending record
 * before `completeSignIn` is called, since its first, synchronous part
 * clears a matching record.
 */
export function startSignInCallback(href: string = location.href, base: string = DEFAULT_V2_BASE): Promise<SignInOutcome> {
  const s = sessionStore();
  const storage = s ? recordStorage(s) : null;
  const routed = resumeFrom(storage ? pendingSignInResume({ clientId: SIGN_IN_CLIENT_ID, storage }) : null);
  const client = new OwV2Client({ baseUrl: base, client: ATLAS_CLIENT_NAME, fetch: fetchWithin(SIGN_IN_EXCHANGE_LIMIT_MS) });
  const pending = storage
    ? client.completeSignIn({ clientId: SIGN_IN_CLIENT_ID, url: href, storage })
    : Promise.reject(new OwSignInError('state_mismatch', 'no session storage'));
  try { history.replaceState(null, '', `/${routed.hash}`); } catch { /* the address stays; the router still runs */ }
  return pending.then(
    (r): SignInOutcome => ({ ok: true, token: r.token, tokenId: r.tokenId ?? null, username: r.account.username, resume: resumeFrom(r.resume) }),
    (error: unknown): SignInOutcome => {
      // Every refusal carries the pending record's resume, null when this tab started none (4.214.0).
      const back = error instanceof OwSignInError ? error.resume : undefined;
      const started = back !== undefined && back !== null;
      const cancelled = error instanceof OwSignInError && error.reason === 'cancelled';
      return { ok: false, cancelled, error, resume: started ? resumeFrom(back) : routed, started };
    },
  );
}

/** What to tell the person when the round trip did not sign them in. Never keel's text (conv. 125). */
export function signInCallbackLine(outcome: { cancelled: boolean; error: unknown }): string {
  if (outcome.cancelled) return 'Sign in with OnlyWorlds was cancelled. Nothing changed.';
  const err = outcome.error;
  if (err instanceof OwSignInError) {
    switch (err.reason) {
      case 'state_mismatch': return import.meta.env.VITE_ATLAS_SHELL ? appWords('signin.notStarted') : 'That sign-in was not started in this tab, so Atlas did not finish it. Press Sign in with OnlyWorlds again.';
      case 'invalid_grant': return 'OnlyWorlds did not take that sign-in: it may have waited too long. Press Sign in with OnlyWorlds again.';
      case 'rate_limited': return 'Too many sign-ins in a short time. Wait a moment and try again.';
      case 'offline': return CANNOT_REACH_LINE;
      default: break;
    }
  }
  return 'Signing in with OnlyWorlds did not work. Try again in a moment.';
}
