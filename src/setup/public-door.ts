/**
 * The open door's public path (1.123): `#/open/<world id>` for a world anyone
 * may read, opened by a visitor whom the account path cannot serve (signed
 * out, or signed in with no row for that id). Called by `setup/open-door.ts`
 * only after a world already here and the account's rows both said no.
 *
 *   1  A view-only copy of that world already here (any copy, by the world
 *      alone: `copy_of.world_id`, whatever its time) opens as it is, after
 *      one keyless `GET /world`: a 404 there adds one line that the world is
 *      no longer public; nothing else is read.
 *   2  Otherwise (or when that copy's folder is gone) the same one read
 *      decides. 200: the ask. 404, or 401 with keel's public reader switched
 *      off: the open door's own words for a world it cannot see. Anything
 *      else: one line, nothing made, nothing held.
 *   3  The ask's Open checks again (the tour, the sign-in it was asked
 *      under, a copy made meanwhile), then builds under a Web Lock per world
 *      across tabs, looking for a copy once more inside it: the whole world
 *      through the keyless reader, paced on keel's 429, whole by keel's own
 *      counts, as a world file's files in memory (`buildWorldFiles`),
 *      opened as a view-only copy beside nothing
 *      (`openWorldFiles(files, { asCopy: true })`, conv. 177): a fresh world
 *      id, `snapshot_of`, `writable: false`, never online.
 *
 *      Where the browser keeps nothing (a private window, a full storage) the
 *      ask says so and Open reads the world from memory, with nothing written
 *      (`openCopyInMemory`, `core/memory-world.ts`).
 *
 * Nothing is written before Open, and nothing goes up, ever
 * (`sync/public-reader.ts`).
 */
import { getState, patchSlice } from '../core/state';
import { PlainError } from '../core/plain-error';
import { isTourFlagActive } from '../tour/tour-flag';
import { peekOpenLanding, touchOpenLanding } from '../core/open-landing';
import type { Element, ElementType, WorldRegistryEntry, WorldsRegistry } from '../core/types';
import type { ToastManager } from '../ui/toast-manager';
import { PublicWaitsSpent, PublicWorldReader, isPublicClosed, isPublicNotFound, type PublicReaderOpts, type PublicWorld } from '../sync/public-reader';
import { adoptStoredRegistry } from '../registry/registry';
import { buildWorldFiles, notWholeLine } from './demo-copy';
import { requestPersistOnFirstBrowserWorld } from './world-parent';
import { copyDay, openedCopyLine } from '../core/world-copy';
import { isBrowserWorld } from '../core/browser-worlds';
import { PublicAskModal } from '../ui/public-ask-modal';
import { appWords } from '../core/app-words';
import { hasFolderMode, NO_BROWSER_STORAGE_LINE, opfsStatus, storageWaitLeft, STORAGE_OPEN_WAIT_MS, type OpfsStatus } from '../core/capabilities';
import { letMemoryWorldGo } from '../core/memory-world';
import type { OpenWorldFileOutcome } from './world-file-open';

export const PUBLIC_UNREAD_LINE = 'Atlas could not reach OnlyWorlds just now. Try the link again in a moment.';
export const PUBLIC_SIGN_IN_CHANGED_LINE = 'You signed in or out while Atlas was opening this world. Open the link again.';
const OPEN_TOUR_LINE = 'Finish the tour first, then open the world again from onlyworlds.com.';

/** The ask, signed out: the copy, or a sign-in for a person whose world it is. */
export function publicAskLine(name: string): string {
  return import.meta.env.VITE_ATLAS_SHELL ? appWords('public.ask', { name }) : `Open a view-only copy of "${name}" in this browser? If it is your world, sign in instead to open it as your own.`;
}

/** The ask, signed in with an account that has no row for the world. */
export function publicAskSignedInLine(name: string, who: string | null | undefined): string {
  return who
    ? import.meta.env.VITE_ATLAS_SHELL ? appWords('public.askSignedIn', { name, who }) : `"${name}" is not one of your worlds (you are signed in as ${who}). Open a view-only copy in this browser?`
    : import.meta.env.VITE_ATLAS_SHELL ? appWords('public.askOther', { name }) : `"${name}" is not one of the worlds of the account Atlas is signed in with. Open a view-only copy in this browser?`;
}

/** The ask where the browser keeps nothing (`core/memory-world.ts`), signed in or out. */
export function publicReadLine(name: string, full: boolean): string {
  return `Open "${name}" to read? ${full ? "This browser's storage for Atlas is full, so nothing is kept and it" : 'This window keeps nothing, so it'} is gone when you close the tab.`;
}

/** The ask was for a copy here, and this browser could not keep one after all. */
export function publicNotKeptLine(name: string): string {
  return `Atlas could not keep "${name}" in this browser, so it is open to read. Nothing is kept, and it is gone when you close the tab.`;
}

/** Storage's answer, or `silent` where none comes within `ms`: the ask asks as in an ordinary window, Open counts it as a no. */
export function storageAnswer(silent: 'ok' | 'refused', ms = storageWaitLeft()): Promise<OpfsStatus> {
  // The app keeps its copies in memory on its own.
  if (import.meta.env.VITE_ATLAS_SHELL) return Promise.resolve('ok');
  const answer = opfsStatus();
  return Promise.race([answer, new Promise<OpfsStatus>(r => { setTimeout(() => r(silent), ms); })]);
}

/** Said on the progress line while keel's 429 is waited out. */
export function publicWaitLine(seconds: number): string {
  return `OnlyWorlds asked Atlas to wait ${seconds} ${seconds === 1 ? 'second' : 'seconds'}.`;
}

/** The fourth 429 in one open. */
export function publicSpentLine(name: string): string {
  return `"${name}" did not download completely, so Atlas did not open it. Try again in a minute.`;
}

/** A copy here of a world that is no longer public. */
export function publicGoneLine(name: string, at: string | undefined): string {
  const day = copyDay(at);
  return `"${name}" is no longer public on OnlyWorlds. This copy is as it was ${day ? `on ${day}` : 'when it was taken'}.`;
}

/** The public slice's mark (folder spec §4.2): the public rung, no role, no Character. */
export const PUBLIC_EXPORTED_AS = { kind: 'public', role: null, character: null } as const;

/** The newest view-only copy of this world here, by the world alone (any time, any door that made it); null when none. */
export function findPublicCopy(reg: WorldsRegistry, serverWorldId: string): WorldRegistryEntry | null {
  const time = (w: WorldRegistryEntry) => { const t = Date.parse(w.copy_of?.at ?? ''); return Number.isFinite(t) ? t : -Infinity; };
  const copies = reg.worlds.filter(w => !w.cleared_at && w.copy_of?.world_id === serverWorldId);
  copies.sort((a, b) => time(b) - time(a));
  return copies[0] ?? null;
}

export interface PublicDoorCtx {
  /** The account token the door ran under; null signed out. */
  token: string | null;
  /**
   * Signed out: the open door's sign-in card, the id held (1.125.0). `name` from the ask's Sign in, where the
   * public read named the world; absent for a world the public cannot read.
   */
  saySignIn: (name?: string) => void;
  /** Signed in, a world the public cannot read: the open door's not-among words. */
  sayNotAmong: () => void;
  /**
   * Open a world already here as the open door does (silently with no world
   * open, else its click). False when it could not: the registry forgot it
   * (its folder gone), so the door goes on to the ask.
   */
  openHere: (entry: WorldRegistryEntry, said?: () => void) => Promise<boolean>;
  /** Open the world itself, when it is here (linked, or once linked), as the door does first of all. False when it is not. */
  openOwn?: () => Promise<boolean>;
  /** Test seam: the reader's options (fetch, sleep, base). */
  readerOpts?: PublicReaderOpts;
}

/** The one element the waiting link names in this world, with its type where the link gives it; null for a packet of several, a writing link or a link to the world alone. */
function earlyElement(serverWorldId: string): { id: string; type?: ElementType } | null {
  const l = peekOpenLanding();
  return l && l.serverWorldId === serverWorldId && !l.writing && l.elementIds.length === 1 ? { id: l.elementIds[0], type: l.elementType } : null;
}

/** The named element's own read, begun at the ask; null when it was not answered. */
type EarlyRead = Promise<{ id: string } | null>;

/** Ids being built in this tab: a second Open while one runs does nothing. */
const building = new Set<string>();

type Locks = { request<T>(name: string, cb: () => Promise<T>): Promise<T> };

function withPublicLock<T>(id: string, fn: () => Promise<T>): Promise<T> {
  const locks = typeof navigator !== 'undefined' ? (navigator as { locks?: Locks }).locks : undefined;
  return locks ? locks.request(`atlas-public-copy-${id}`, fn) : fn();
}

/** The public path, once the account path said no. Never rejects. */
export async function runPublicDoor(id: string, toasts: ToastManager, ctx: PublicDoorCtx): Promise<void> {
  // Where the page was when the door ran: the ask is for this place only.
  const where = window.location.hash;
  const found = findPublicCopy(getState().registry, id);
  // One request, never paced: a 429 here is "anything else".
  // the desktop app's test build reads keel's test site through dev-api-base's switch (round B, P12)
  const reader = new PublicWorldReader(id, import.meta.env.VITE_ATLAS_SHELL ? { baseUrl: (await import('../sync/dev-api-base')).devV2Base() ?? undefined, ...ctx.readerOpts, maxWaits: 0 } : { ...ctx.readerOpts, maxWaits: 0 });
  // Asked beside the read, so the ask says at once what Open does in this window.
  const storage = storageAnswer('ok');
  let world: PublicWorld | null = null;
  let failure: unknown = null;
  try {
    world = await reader.readWorld();
  } catch (err) {
    failure = err;
  }
  if (found) {
    // Not public any more (404): the copy opens with a line. The reader
    // switched off (401) or anything else: the copy opens as it is, no line.
    const gone = isPublicNotFound(failure);
    if (failure && !gone) console.warn('[public-door] the world was not read; the copy opens as it is', failure);
    if (await ctx.openHere(found, gone ? () => toasts.info(publicGoneLine(found.name, found.copy_of?.at), 12_000) : undefined)) return;
    // Its folder was gone and the registry forgot it: the door goes on, on the same read.
  }
  const kept = await storage;
  if (!world) {
    // The public cannot read it: not public (404), or keel's reader switched off (401).
    if (isPublicClosed(failure)) {
      if (ctx.token) ctx.sayNotAmong(); else ctx.saySignIn();
      return;
    }
    console.warn('[public-door] the world was not read:', failure);
    toasts.error(PUBLIC_UNREAD_LINE, 12_000);
    return;
  }
  // The link names one element and what it is: read by itself while the person reads the ask, so it is in
  // hand at Open. Asked beside the lists it waited behind them. A read only, and a refused one costs nothing.
  if (!askInPlace(where)) return;
  const named = earlyElement(id);
  const ahead = named?.type ? reader.getElement(named.type, named.id).catch(() => null) : undefined;
  askForCopy(id, world.meta.name?.trim() || 'this world', toasts, ctx, where, kept, ahead);
}

/**
 * The ask, a card in the middle of the page (1.123.1): nothing is made before
 * its Open, and its click is the gesture the storage request needs. Not now,
 * Escape or an outside click leaves nothing made and nothing held. A modal
 * blocks the page, so it never asks out of place: not when the tour started
 * or the page moved on while the world was read (a Back press, another
 * world), and the card itself goes down on the next move or the tour's
 * start, as Not now does.
 */
const askInPlace = (where: string): boolean => !isTourFlagActive() && window.location.hash === where;

function askForCopy(id: string, name: string, toasts: ToastManager, ctx: PublicDoorCtx, where: string, kept: OpfsStatus, ahead?: EarlyRead): void {
  const toRead = kept !== 'ok';
  const line = toRead ? publicReadLine(name, kept === 'full') : ctx.token
    ? publicAskSignedInLine(name, getState().registry.account_username)
    : publicAskLine(name);
  new PublicAskModal({
    line,
    onOpen: () => { void openPublicCopy(id, name, toasts, ctx, ahead, toRead); },
    // A sign-in leads to the world as one's own, which has to be kept: only a folder is left for that here.
    ...(ctx.token || (toRead && !hasFolderMode()) ? {} : { onSignIn: () => ctx.saySignIn(name) }),
  }).open();
}

/** The ask's Open; `toRead` when the ask said that nothing is kept. Never rejects. */
export async function openPublicCopy(id: string, name: string, toasts: ToastManager, ctx: PublicDoorCtx, ahead?: EarlyRead, toRead = false): Promise<void> {
  // The card stays until answered: the tour may have started, the sign-in moved.
  if (isTourFlagActive()) { toasts.info(OPEN_TOUR_LINE); return; }
  if ((getState().registry.account_token ?? null) !== ctx.token) { toasts.info(PUBLIC_SIGN_IN_CHANGED_LINE); return; }
  if (building.has(id)) return;
  touchOpenLanding(id);
  // The copy lands in this browser: ask it to keep worlds inside the click, before the first await.
  if (!toRead) requestPersistOnFirstBrowserWorld(line => toasts.info(line, 10_000));
  building.add(id);
  try {
    const build = (): Promise<void> => buildAndOpen(id, name, toasts, ctx, ahead, toRead);
    await (toRead ? build() : withPublicLock(id, build));
  } catch (err) {
    console.warn('[public-door] the copy failed:', err);
    await sayFailure(err, name, toasts, ctx);
  } finally {
    building.delete(id);
  }
}

async function buildAndOpen(id: string, name: string, toasts: ToastManager, ctx: PublicDoorCtx, ahead?: EarlyRead, toRead = false): Promise<void> {
  const until = Date.now() + STORAGE_OPEN_WAIT_MS;
  // The world, or a copy made meanwhile (this tab or another), opens instead: one build per
  // world. Read from storage, not only this tab's memory: another tab's save
  // can land before its storage event reaches this one.
  const openedHere = async (): Promise<boolean> => {
    const stored = adoptStoredRegistry(getState().registry);
    if (stored) patchSlice('registry', stored);
    if (await ctx.openOwn?.()) return true;
    const here = findPublicCopy(getState().registry, id);
    return !!here && await ctx.openHere(here);
  };
  if (await openedHere()) return;
  if (import.meta.env.VITE_ATLAS_SHELL) {
    const status = await opfsStatus();
    if (status !== 'ok') {
      const { browserStorageFullSentence } = await import('../core/problems');
      toasts.error(status === 'full' ? browserStorageFullSentence('opening a copy of this world') : NO_BROWSER_STORAGE_LINE);
      return;
    }
  }
  const { showLoadingOverlay } = await import('../ui/loading-overlay');
  const { progressLine } = await import('../ui/download-progress');
  const overlay = showLoadingOverlay(`Downloading ${name}`);
  let line = 'Asking OnlyWorlds for it…';
  overlay.update(line);
  // What comes down is counted page by page, and the one element the link names is shown as its page lands.
  let world: PublicWorld | null = null;
  let got = 0;
  let early = earlyElement(id);
  let shown: string | null = null;
  const showEarly = async (records: ReadonlyArray<{ id: string }>): Promise<void> => {
    const el = early === null ? undefined : records.find(r => r.id === early!.id);
    if (!el) return;
    early = null;
    // The rest of the open never hangs on it: a card whose code does not load, or that cannot be drawn, is left out.
    try {
      const { earlyElementCard } = await import('../ui/early-element');
      overlay.showBelow(earlyElementCard(el as unknown as Element, name, world?.meta ?? null));
      shown = el.id;
    } catch (err) {
      console.warn('[public-door] the element the link names was not shown early:', err);
    }
  };
  const onRecords = (records: ReadonlyArray<{ id: string } & Record<string, unknown>>): void => {
    got += records.length;
    const total = world?.counts?.total ?? 0;
    if (total > 0) line = progressLine({ phase: 'list', done: Math.min(got, total), total });
    // Lists already on their way land during a pause: the line goes on saying why nothing new is asked.
    if (!waiting) overlay.update(line);
    void showEarly(records);
  };
  let waiting = false;
  const onWait = (s: number): void => { waiting = true; overlay.update(publicWaitLine(s)); };
  const onResume = (): void => { waiting = false; overlay.update(line); };
  try {
    const reader = import.meta.env.VITE_ATLAS_SHELL ? new PublicWorldReader(id, {
      // the desktop app's test build reads keel's test site through dev-api-base's switch (round B, P12)
      baseUrl: (await import('../sync/dev-api-base')).devV2Base() ?? undefined,
      ...ctx.readerOpts,
      onRecords, onWait, onResume,
    }) : new PublicWorldReader(id, {
      ...ctx.readerOpts,
      onRecords, onWait, onResume,
    });
    const built = await buildWorldFiles({
      worldId: id,
      client: reader,
      fallbackName: name,
      read: async () => {
        world = await reader.readWorld();
        // Read ahead, the named element shows now; else as its own list lands.
        void ahead?.then(el => { if (el) void showEarly([el]); });
        return world;
      },
      exportedAs: { ...PUBLIC_EXPORTED_AS },
      requireCounts: true,
      // All of it is down: writing it into memory is the open's first step.
      onProgress: p => { if (p.phase === 'write' && p.done === 1) overlay.update(`Opening ${name}…`); },
    });
    if (built.kind !== 'files') return;
    const door = await import('./world-file-open');
    const { activateWorld } = await import('../sidebar/worlds-sidebar');
    // What the ask said holds. Storage that says no since, or fails under the write (it filled up), is no reason
    // to refuse a world that is whole in memory: it opens to read, and that is said.
    const left = (): number => Math.max(0, until - Date.now());
    const keeps = !toRead && await storageAnswer('refused', left()) === 'ok';
    // The boot's look at storage may bring the world back only now: asked again once it is through.
    const { bootReconciled } = await import('../core/browser-home');
    await (keeps ? bootReconciled() : Promise.race([bootReconciled(), new Promise<void>(r => { setTimeout(r, left()); })]));
    if (await openedHere()) return;
    let out: OpenWorldFileOutcome | null = null;
    if (keeps) {
      try {
        out = await door.openWorldFiles(built.world, { asCopy: true });
      } catch (err) {
        const { isCodeLoadError } = await import('../core/reload-offer');
        if (import.meta.env.VITE_ATLAS_SHELL || isCodeLoadError(err)) throw err;
        console.warn('[public-door] this browser did not keep the copy; it opens to read:', err); // raw-error-ok: a console record
      }
    }
    if (!out) {
      const readId = await door.openCopyInMemory(built.world);
      const open = await activateWorld(readId, toasts);
      if (!open) { letMemoryWorldGo(readId); return; }
      if (!toRead) toasts.info(publicNotKeptLine(name), 12_000);
      if (shown) (await import('../ui/early-element').catch(() => null))?.handOnFromEarlyElement(shown);
      return;
    }
    if (out.kind !== 'copied' && out.kind !== 'already') return;
    const entry = getState().registry.worlds.find(w => w.id === out.worldId);
    // A copy moved to a folder since: its drive may keep the open waiting, and the page stays free meanwhile.
    if (import.meta.env.VITE_ATLAS_SHELL && entry && !isBrowserWorld(entry)) overlay.close();
    const opened = await activateWorld(out.worldId, toasts);
    if (opened && shown) (await import('../ui/early-element').catch(() => null))?.handOnFromEarlyElement(shown);
    if (opened && out.kind === 'copied' && entry?.copy_of) {
      toasts.success(openedCopyLine(entry.name, entry.copy_of));
    }
  } finally {
    overlay.close();
  }
}

async function sayFailure(err: unknown, name: string, toasts: ToastManager, ctx: PublicDoorCtx): Promise<void> {
  const { isCodeLoadError } = await import('../core/reload-offer');
  if (isCodeLoadError(err)) return; // its reload banner already says it (conv. 121)
  if (err instanceof PublicWaitsSpent) { toasts.error(publicSpentLine(name), 15_000); return; }
  // Turned private, or the reader switched off, between the ask and the build: the door's own words for a world it cannot see.
  if (isPublicClosed(err)) { if (ctx.token) ctx.sayNotAmong(); else ctx.saySignIn(); return; }
  if (err instanceof PlainError || (err as { name?: unknown } | null)?.name === 'QuotaExceededError') {
    const { showProblem } = await import('../ui/problem-fixes');
    showProblem(err, { doing: 'opening a copy of this world', where: 'browser', toasts });
    return;
  }
  // A failed read, a page that would not walk, a server error: not whole, so nothing opened.
  toasts.error(notWholeLine(name), 12_000);
}
