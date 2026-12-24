/**
 * THE LIVE FOLDER: keep Atlas open while another tool writes the
 * world folder (an AI agent, a text editor, a git checkout) and see what it
 * wrote when you come back to the window.
 *
 * The store half is `FolderStore.rescanDisk()` (a stat pass against the
 * stamps Atlas recorded, each candidate confirmed in its id's write chain).
 * This module is the app half: WHEN to scan (window focus, the tab becoming
 * visible, switching back to a parked world, "Reload from disk"), what to do
 * first (flush the rooms' pending saves, so Atlas's own text is on disk before
 * anything is compared), and what to tell whom (the element list's "changed
 * on disk" pill and row marks, the rooms' reload hooks via
 * `atlas:disk-changes`, the sync engine on linked worlds).
 *
 * What it never does: write a file, invent a sync stamp, or send a server
 * DELETE for a file removed outside Atlas. On a linked world, an outside
 * edit that follows the toolkit's rule (a fresh `local_updated_at`) uploads
 * like any edit; one that does not is shown, marked "not synced", and left
 * for the manifest design to decide (Titus's ruling).
 */

import { isAtlasOnlyStorage } from './browser-worlds';
import { getState, patchSlice, subscribe } from './state';
import { getActiveStore } from './active-store';
import { isZoneGestureActive } from './zone-gesture';
import { flushBeforeLeavingWorld } from './leave-flush';
import { onHashChange, parseHash } from './router';
import { FolderAwayError, type DiskChange, type FolderStore } from '../store/folder-store';
import { editedSinceBaseline } from '../store/sync-stamp';
import type { Element } from './types';
import { nameOrUnnamed } from './type-words';

/** A focus storm (alt-tab, devtools) runs one pass, not five. */
const FOCUS_THROTTLE_MS = 5_000;
/** Above this many outside edits that would upload, on a linked world, sync waits for the user (Titus). */
export const BIG_BATCH = 50;
/** worldId -> count of a held batch, so the question survives leaving the world and a reload. */
const HELD_KEY = 'atlas_disk_held';

export interface DiskNotice {
  worldId: string;
  /** Elements changed or created on disk, marked until opened or dismissed. */
  marked: Set<string>;
  /** Linked worlds: marked elements that changed without a new edit time (see `notSyncedNow`). */
  notSynced: Set<string>;
  /** Files that would not parse (half-written, conflict markers): still served from before. */
  unreadable: string[];
  /**
   * Elements read and shown whose id cannot name a file (folder spec §3.2, conv. 201):
   * each kept in the file it came in, `file` as `<type>/<file name>`. Not counted in
   * `unreadable`: these are read.
   */
  pinned: Array<{ file: string; id: string }>;
  /**
   * Names of elements whose files were removed outside Atlas (Titus:
   * say so). Dropped from view only: never deleted on the account. A linked
   * world's pull brings one back only when the change feed names it past the
   * cursor (an edit there, or Atlas's own push not yet walked past).
   */
  removed: string[];
  /** Linked world, big batch: sync is held until the user answers. */
  held: { count: number; release: () => void } | null;
  /** The element list shows only the marked elements. */
  showOnly: boolean;
}

/** Why a pass did not look. */
export type RescanSkip = 'no-world' | 'throttled' | 'busy' | 'rekey' | 'closed';
export interface RescanOutcome {
  changes: DiskChange[];
  skipped?: RescanSkip;
}

/** One notice per world: leaving a world keeps its marks and its held question (B3). */
const notices = new Map<string, DiskNotice>();
const listeners = new Set<() => void>();
let lastRunAt = 0;
/** A focus inside the throttle arms ONE trailing pass for when the window
 *  reopens, so an agent's edit made seconds after the last pass still shows
 *  without another alt-tab. */
let trailing: ReturnType<typeof setTimeout> | null = null;
/** The pass in flight, and the store it is for (B5: a pass for another world never answers for this one). */
let running: { store: FolderStore; full: boolean; promise: Promise<RescanOutcome> } | null = null;
/** Changes a pass found for a store whose world was left mid-pass: carried to that store's next pass (B5). */
const abandoned = new WeakMap<FolderStore, DiskChange[]>();

function emit(): void {
  for (const fn of listeners) fn();
}

function heldMap(): Record<string, number> {
  try {
    const raw = JSON.parse(localStorage.getItem(HELD_KEY) ?? '{}') as unknown;
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as Record<string, number> : {};
  } catch { return {}; }
}
function persistHeld(worldId: string, count: number | null): void {
  try {
    const m = heldMap();
    if (count === null) delete m[worldId]; else m[worldId] = count;
    localStorage.setItem(HELD_KEY, JSON.stringify(m));
  } catch { /* blocked storage: the hold lasts this page session only */ }
}

function emptyNotice(worldId: string): DiskNotice {
  return { worldId, marked: new Set(), notSynced: new Set(), unreadable: [], pinned: [], removed: [], held: null, showOnly: false };
}
function isEmpty(n: DiskNotice): boolean {
  return n.marked.size === 0 && n.unreadable.length === 0 && n.pinned.length === 0 && n.removed.length === 0 && !n.held;
}

/** The notice's part for pinned elements (conv. 201): its words. */
export function keptInOwnFileLabel(count: number): string {
  return `${count} kept in their own file`;
}

/** The part's tooltip: each pinned element by its file and its id (the id as JSON text, as the folder writer names one). */
export function keptInOwnFileTip(pinned: ReadonlyArray<{ file: string; id: string }>): string {
  return pinned
    .map(p => `${p.file} holds the id ${JSON.stringify(p.id)}, which cannot name a new file: Atlas saves it in this file and keeps that name.`)
    .join(' ');
}

/** Merge pinned entries by id: a later file for one id replaces the earlier. */
function mergePinned(prev: ReadonlyArray<{ file: string; id: string }>, next: ReadonlyArray<{ file: string; id: string }>): Array<{ file: string; id: string }> {
  const byId = new Map(prev.map(p => [p.id, p]));
  for (const p of next) byId.set(p.id, p);
  return [...byId.values()];
}

/**
 * The elements a world's open read whose id cannot name a file (conv. 201), from the
 * store's `pinnedFiles()`: said in the live folder's line beside "cannot be read".
 * Each open REPLACES the part (an open that pins nothing clears it): it says what this
 * open found, never what an earlier one did.
 */
export function noticePinnedAtOpen(worldId: string, files: ReadonlyArray<{ type: string; filename: string; id: string }>): void {
  const prev = notices.get(worldId);
  if (!prev && files.length === 0) return;
  setNotice({ ...(prev ?? emptyNotice(worldId)), pinned: files.map(f => ({ file: `${f.type}/${f.filename}`, id: f.id })) });
}

/**
 * The pinned entries still true for the list on screen: an element Atlas deleted (or that left
 * the world any other way) is no longer kept anywhere, so its entry is not said (conv. 201).
 */
export function pinnedShown(n: DiskNotice, elements: ReadonlyArray<{ id: string }>): Array<{ file: string; id: string }> {
  if (n.pinned.length === 0) return [];
  const here = new Set(elements.map(e => e.id));
  return n.pinned.filter(p => here.has(p.id));
}
function setNotice(n: DiskNotice): void {
  if (isEmpty(n)) notices.delete(n.worldId); else notices.set(n.worldId, n);
  emit();
}

/** The live folder's notice for the ACTIVE world, or null. */
export function getDiskNotice(): DiskNotice | null {
  const worldId = getState().active?.worldId ?? null;
  return worldId ? notices.get(worldId) ?? null : null;
}

export function onDiskNotice(fn: () => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

/**
 * The "not synced" ids that are still true: an Atlas write since (a user
 * edit, the scene's relation fix-up) stamps the element, and then it uploads
 * after all.
 */
export function notSyncedNow(n: DiskNotice, elements: readonly Element[]): number {
  if (n.notSynced.size === 0) return 0;
  const byId = new Map(elements.map(e => [e.id, e]));
  let count = 0;
  for (const id of n.notSynced) {
    const el = byId.get(id);
    if (el && el.server_updated_at && !editedSinceBaseline(el)) count++;
  }
  return count;
}

/**
 * The files a world's open left out as unreadable (conv. 176, 2026-10-24): said in the
 * same line as those a rescan finds, once per open, since before 1.89.0 a folder with a damaged
 * file opened one element short and said nothing. `files` is the store's `unreadableFiles()`.
 */
export function noticeUnreadableAtOpen(worldId: string, files: readonly string[]): void {
  if (files.length === 0) return;
  const prev = notices.get(worldId) ?? emptyNotice(worldId);
  setNotice({ ...prev, unreadable: [...new Set([...prev.unreadable, ...files])] });
}

/** "Mark all seen": clear the marks and the unreadable line. A held batch keeps waiting for its answer. */
export function dismissDiskNotice(): void {
  const n = getDiskNotice();
  if (!n) return;
  setNotice({ ...n, marked: new Set(), notSynced: new Set(), unreadable: [], pinned: [], removed: [], showOnly: false });
}

export function setDiskShowOnly(on: boolean): void {
  const n = getDiskNotice();
  if (!n) return;
  setNotice({ ...n, showOnly: on });
}

/**
 * Ids moved (the re-key, Route 2): the marks follow them, or a notice would
 * count an element that is gone and miss its successor.
 */
export function remapDiskNoticeIds(worldId: string, map: ReadonlyMap<string, string>): void {
  const n = notices.get(worldId);
  if (!n) return;
  const re = (s: Set<string>): Set<string> =>
    [...s].some(id => map.has(id)) ? new Set([...s].map(id => map.get(id) ?? id)) : s;
  const marked = re(n.marked);
  const notSynced = re(n.notSynced);
  // A re-keyed element has a safe id now: its file is named from the new one, so it is not kept (conv. 201).
  const pinned = n.pinned.some(p => map.has(p.id)) ? n.pinned.filter(p => !map.has(p.id)) : n.pinned;
  if (marked === n.marked && notSynced === n.notSynced && pinned === n.pinned) return;
  setNotice({ ...n, marked, notSynced, pinned });
}

/** Opening an element (in any room) clears its mark. */
function markSeen(id: string): void {
  const n = getDiskNotice();
  if (!n || !n.marked.has(id)) return;
  const marked = new Set(n.marked);
  marked.delete(id);
  const notSynced = new Set(n.notSynced);
  notSynced.delete(id);
  setNotice({ ...n, marked, notSynced, showOnly: n.showOnly && marked.size > 0 });
}

/**
 * Answer a held batch: upload the changes, or keep this world offline (the
 * same switch as "Stay offline" in the worlds list).
 */
export async function answerHeldBatch(upload: boolean): Promise<void> {
  const n = getDiskNotice();
  const held = n?.held;
  if (!n || !held) return;
  const worldId = n.worldId;
  if (upload) {
    // A refused key or PIN uploads nothing: the question stays, asked again once a new one is in, and the
    // press says what stops sync.
    const { getCurrentSyncWorldId, refusedEngineLine } = await import('../sync/sync-attach');
    const refused = getCurrentSyncWorldId() === worldId ? refusedEngineLine() : null;
    if (refused) {
      const { toastManager } = await import('../ui/toast-manager');
      toastManager.error(refused);
      return;
    }
  }
  persistHeld(worldId, null);
  setNotice({ ...n, held: null });
  if (!upload) {
    const { setWorldPaused, saveRegistry } = await import('../registry/registry');
    const { getCurrentSyncEngine, getCurrentSyncWorldId } = await import('../sync/sync-attach');
    const next = setWorldPaused(getState().registry, worldId, true);
    saveRegistry(next);
    patchSlice('registry', next);
    if (getCurrentSyncWorldId() === worldId) getCurrentSyncEngine()?.pause('manual');
  }
  held.release(); // pushes on release unless the world is now paused
}

/**
 * Drop a waiting big-batch question for this world without answering it.
 * Taking a world online IS the answer: the link just tried to
 * upload every element, so a question saved before it (a world held, then
 * unlinked, then linked again) must not come back with its old count.
 */
export function forgetPersistedDiskHold(worldId: string): void {
  if (!heldMap()[worldId]) return;
  persistHeld(worldId, null);
  const prev = notices.get(worldId);
  if (prev?.held) setNotice({ ...prev, held: null });
}

/** True when a big-batch question is waiting for this world (persisted across reloads). */
export function isDiskHoldPersisted(worldId: string): boolean {
  return !!heldMap()[worldId];
}

/**
 * THE SAME QUESTION AT OPEN (Titus's yes): more than
 * `BIG_BATCH` elements waiting to upload when a linked world opens (an agent
 * re-parsed the folder overnight, a branch switch while Atlas was closed)
 * wait for Upload them / Stay offline, exactly as the batch seen with the
 * window open does. Persisted, so a reload asks again.
 */
export function holdBigBatchAtOpen(worldId: string, count: number, engine: { hold(reason: 'disk'): Promise<() => void> }): void {
  persistHeld(worldId, count);
  adoptPersistedDiskHold(worldId, engine);
}

/**
 * A batch that was waiting for its answer when the world was left or the page
 * reloaded keeps waiting (B3). Called by `attachSyncEngine` BEFORE the
 * flush-on-attach, which would otherwise push it: `hold()` counts itself in
 * synchronously, so the flush's round refuses.
 */
export function adoptPersistedDiskHold(worldId: string, engine: { hold(reason: 'disk'): Promise<() => void> }): void {
  const count = heldMap()[worldId];
  if (!count) return;
  const releasing = engine.hold('disk');
  const release = (): void => { void releasing.then(r => r()); };
  const prev = notices.get(worldId) ?? emptyNotice(worldId);
  setNotice({ ...prev, held: { count, release } });
}

/**
 * Wait out a pass already in flight. An id move takes the
 * re-key single-flight first, which stops every NEW pass; one that started
 * before could still land its element list over the move's. Never throws.
 */
export async function settleLivePass(): Promise<void> {
  const r = running;
  if (r) await r.promise.catch(() => undefined);
}

/**
 * One pass for the active world. `force` skips the focus throttle (revive,
 * the command, tests); `full` confirms every file by content. Never runs while
 * a world is loading, while touring (the tour world is Atlas's own scaffold),
 * during a zone drag or pin placement, or during a re-key; says why it did not.
 */
export function rescanNow(opts: { force?: boolean; full?: boolean } = {}): Promise<RescanOutcome> {
  const store = getActiveStore();
  const worldId = getState().active?.worldId ?? null;
  if (!store || !worldId) return Promise.resolve({ changes: [], skipped: 'no-world' });
  if (running) {
    // The pass in flight answers for its own store only, and a "Reload from
    // disk" is never satisfied by a quick pass: chain one more after it.
    if (running.store === store && (running.full || !opts.full)) return running.promise;
    return running.promise.catch(() => undefined).then(() => rescanNow({ ...opts, force: true }));
  }
  const now = Date.now();
  if (!opts.force && now - lastRunAt < FOCUS_THROTTLE_MS) {
    if (!trailing) {
      trailing = setTimeout(() => {
        trailing = null;
        if (document.visibilityState !== 'hidden') void lookAtFolder({ force: true });
      }, FOCUS_THROTTLE_MS - (now - lastRunAt));
    }
    return Promise.resolve({ changes: [], skipped: 'throttled' });
  }
  const ui = getState().ui;
  // A zone drag or a pin placement holds positions the store has not seen
  // yet; the next focus after it finishes runs the pass. (Laying out Locations, a placement with no element,
  // can last an evening and holds nothing between two presses: it does not wait for that.) A world in browser
  // storage (and the tour's sandbox) can only be written by Atlas tabs, under
  // the lock, so there is nothing outside to notice (conv. 129); asked of the
  // ACTIVE world, not the tour flag, which is shared by every tab.
  const touring = isAtlasOnlyStorage(getState().registry.worlds.find(w => w.id === worldId));
  if (getState().data.loading || touring || isZoneGestureActive() || ui.pinPlacement?.elementId) {
    return Promise.resolve({ changes: [], skipped: 'busy' });
  }
  // Claimed SYNCHRONOUSLY (B9): a focus and a visibilitychange in one tick
  // run one pass, not two.
  lastRunAt = now;
  if (trailing) { clearTimeout(trailing); trailing = null; }
  const full = !!opts.full;
  const promise = (async (): Promise<RescanOutcome> => {
    try {
      const { isRekeyRunning } = await import('../sync/rekey-run');
      if (isRekeyRunning()) return { changes: [], skipped: 'rekey' };
      return await runPass(store, worldId, full);
    } finally {
      running = null;
    }
  })();
  running = { store, full, promise };
  return promise;
}

/** The world whose folder was said to be away, while that line stands. */
let away: { worldId: string; dismiss(): void; unwatch(): void } | null = null;

function untellAway(): void {
  away?.unwatch();
  away?.dismiss();
  away = null;
}

/**
 * A pass nobody asked for by name (the window's focus, a world switched back to). A folder that is away is
 * said once, whatever number of times the person comes back, and the line goes with the next pass that reads it,
 * or with the world.
 */
export async function lookAtFolder(opts: { force?: boolean } = {}): Promise<void> {
  const world = getState().active;
  try {
    await rescanNow(opts);
  } catch (err) {
    if (!(err instanceof FolderAwayError)) throw err;
    if (!world || away || getState().active?.worldId !== world.worldId) return;
    const { worldId } = world;
    const dedupeKey = `open-folder-away:${worldId}`;
    const { toastManager } = await import('../ui/toast-manager');
    if (away) return;
    away = {
      worldId,
      dismiss: () => toastManager.dismiss(dedupeKey),
      unwatch: subscribe(() => { if (getState().active?.worldId !== worldId) untellAway(); }),
    };
    toastManager.show(
      `Atlas cannot find the folder of "${world.meta.name}" just now. It may be on a drive that is not connected, or have been moved. The world stays here as Atlas last read it, but nothing can be saved until the folder is back.`,
      'error', 0, { dedupeKey, actions: [{ label: 'Look again', run: () => void lookAgain() }] },
    );
  }
}

/** Asked for by name while the folder is away: looked at anew, and said anew also to somebody who closed the line. */
export async function lookAgain(): Promise<void> {
  untellAway();
  await lookAtFolder({ force: true });
}

async function runPass(store: FolderStore, worldId: string, full: boolean): Promise<RescanOutcome> {
  // Atlas's own pending text reaches disk first: then every difference the
  // pass finds is someone else's, and a room typing into an element the
  // other tool also changed has its words on disk before the comparison.
  // (The rooms write only what really changed since they loaded or saved.)
  await flushBeforeLeavingWorld();
  const stillHere = () => getActiveStore() === store && getState().active?.worldId === worldId;
  if (!stillHere()) return { changes: [], skipped: 'closed' };
  const result = await store.rescanDisk({ full });
  const carried = abandoned.get(store) ?? [];
  abandoned.delete(store);
  const changes = mergeChanges(carried, result.changes);
  if (!stillHere()) {
    // The world was left mid-pass: the store has absorbed these, and no later
    // stat will show them again, so they wait for this store's next pass (B5).
    if (changes.length > 0) abandoned.set(store, changes);
    return { changes: [], skipped: 'closed' };
  }
  if (result.skipped) return { changes: [], skipped: result.skipped };
  untellAway();

  // world.json is never cached (it syncs from disk already); only the header
  // and the charts' now-line hold a copy.
  const { refreshMetaCacheNow } = await import('../sync/sync-attach');
  await refreshMetaCacheNow().catch(() => {});

  const applied = changes.filter(c => c.kind !== 'unreadable');
  const unreadable = changes.filter(c => c.kind === 'unreadable').map(c => (c.filename ? `${c.type}/${c.filename}` : c.id));
  // Elements whose id cannot name a file, kept in the file they came in (conv. 201): the change carries the reason.
  const pinnedNow = applied.filter(c => c.pinned && c.filename && c.kind !== 'deleted').map(c => ({ file: `${c.type}/${c.filename}`, id: c.id }));
  const pinnedGone = new Set(applied.filter(c => c.kind === 'deleted').map(c => c.id));
  if (changes.length === 0) return { changes: [] };

  let elements: Element[] = getState().data.elements;
  if (applied.length > 0) {
    elements = await store.listElements();
    if (!stillHere()) { abandoned.set(store, changes); return { changes: [], skipped: 'closed' }; }
    patchSlice('data', { ...getState().data, elements });
  }

  // Marks: changed + created join; deleted ones leave.
  const prev = notices.get(worldId) ?? emptyNotice(worldId);
  const marked = new Set(prev.marked);
  const notSynced = new Set(prev.notSynced);
  for (const c of applied) {
    if (c.kind === 'deleted') { marked.delete(c.id); notSynced.delete(c.id); }
    else marked.add(c.id);
  }

  // Linked worlds (Titus's rulings): an edit carrying a fresh
  // `local_updated_at` uploads like any edit; one without is marked "not
  // synced"; more than BIG_BATCH edits that WOULD upload hold sync until the
  // user answers (B11: unstamped ones upload nothing, so they never count).
  // A view-only world never uploads, so it never asks.
  const { getCurrentSyncEngine, getCurrentSyncWorldId, requestPushIfLinked } = await import('../sync/sync-attach');
  const entry = getState().registry.worlds.find(w => w.id === worldId);
  const engine = getCurrentSyncWorldId() === worldId && !entry?.api?.read_only ? getCurrentSyncEngine() : null;
  let held = prev.held;
  if (engine) {
    const byId = new Map(elements.map(e => [e.id, e]));
    let pending = 0;
    for (const c of applied) {
      if (c.kind === 'deleted') continue;
      const el = byId.get(c.id);
      if (!el) continue;
      // By instant (an outside tool's offset), an unreadable stamp as an edit (conv. 190, R3); a copy with
      // no record of what OnlyWorlds held as changed (conv. 192).
      const willUpload = !el.server_updated_at || editedSinceBaseline(el);
      if (willUpload) { pending++; notSynced.delete(c.id); }
      else notSynced.add(c.id);
    }
    // A hold may have been taken since `prev` was read (the one at open).
    held = notices.get(worldId)?.held ?? held;
    // The question's count is what is WAITING, recounted, never a running
    // sum: the hold at open and the revive pass after it see the same edits
    // (it once asked about 102 changes when there were 51).
    const waiting = async (): Promise<number> => (await store.listLocallyChangedSince(null)).length;
    if (held) {
      held = { ...held, count: await waiting() };
      persistHeld(worldId, held.count);
    } else if (pending > BIG_BATCH) {
      const release = await engine.hold('disk');
      if (!stillHere()) { release(); abandoned.set(store, changes); return { changes: [], skipped: 'closed' }; } // B4
      const standing = notices.get(worldId)?.held;
      if (standing) {
        // Another path held while this one awaited: one question, one hold.
        release();
        held = { ...standing, count: await waiting() };
      } else {
        held = { count: await waiting(), release };
      }
      persistHeld(worldId, held.count);
    } else if (pending > 0) {
      requestPushIfLinked();
    }
  }
  if (!stillHere()) { abandoned.set(store, changes); return { changes: [], skipped: 'closed' }; }

  setNotice({
    worldId,
    marked,
    notSynced,
    unreadable: [...new Set([...prev.unreadable, ...unreadable])],
    pinned: mergePinned(prev.pinned.filter(p => !pinnedGone.has(p.id)), pinnedNow),
    removed: [...prev.removed, ...applied.filter(c => c.kind === 'deleted').map(c => nameOrUnnamed(c.before ?? { type: c.type }))],
    held,
    showOnly: prev.showOnly,
  });

  // The arrival flash on the rows, and each room's reload hook.
  const arrived = applied.filter(c => c.kind !== 'deleted').map(c => c.id);
  if (arrived.length > 0) document.dispatchEvent(new CustomEvent('atlas:pulled-ids', { detail: { ids: arrived } }));
  document.dispatchEvent(new CustomEvent('atlas:disk-changes', { detail: { changes } }));
  return { changes };
}

/** Carried changes first; a later report for the same id and kind wins its `before` from the earlier one. */
function mergeChanges(first: DiskChange[], then: DiskChange[]): DiskChange[] {
  if (first.length === 0) return then;
  const out = [...first];
  for (const c of then) {
    if (c.id && out.some(o => o.id === c.id && o.kind === c.kind)) continue;
    out.push(c);
  }
  return out;
}

/**
 * Triggers: the window regaining focus and the tab becoming visible. The
 * revive trigger is called by `activateWorld` (a parked world's caches are
 * trusted on switch-back, so edits made meanwhile show only after a pass).
 * Opening an element, scene, knowledge entry or page clears its mark (B8).
 * Notices are per world: leaving a world keeps them for the return.
 */
export function installLiveFolder(): () => void {
  const onFocus = () => { void lookAtFolder(); };
  const onVisible = () => { if (document.visibilityState === 'visible') void lookAtFolder(); };
  window.addEventListener('focus', onFocus);
  document.addEventListener('visibilitychange', onVisible);
  const unsubHash = onHashChange(() => {
    const route = parseHash(window.location.hash);
    const opened = route.elementId ?? route.narrativeId ?? route.knowledgeId ?? route.pageId;
    if (opened) markSeen(opened);
  });
  return () => {
    if (trailing) { clearTimeout(trailing); trailing = null; }
    window.removeEventListener('focus', onFocus);
    document.removeEventListener('visibilitychange', onVisible);
    unsubHash();
  };
}

/**
 * THE SIDECAR RULE for a reload: an outside tool edits `story` (the
 * schema's field) and never the atlas-only rich-text copy, and the editors
 * prefer the copy whenever it is non-empty. So when `story` changed on disk
 * and the copy did not, the copy is stale and the story is the text to load;
 * the next save writes a fresh copy from it.
 */
export function storyChangedAlone(before: Element | undefined, after: Element, sidecarField: string): boolean {
  if (!before) return false;
  const rec = (e: Element) => e as Record<string, unknown>;
  if ((rec(before).story ?? '') === (rec(after).story ?? '')) return false;
  return JSON.stringify(rec(before)[sidecarField] ?? null) === JSON.stringify(rec(after)[sidecarField] ?? null);
}

/** The change `atlas:disk-changes` reports for this element, when its body changed. */
export function diskChangeFor(ev: Event, id: string | null): DiskChange | undefined {
  if (!id) return undefined;
  const changes = (ev as CustomEvent<{ changes?: DiskChange[] }>).detail?.changes ?? [];
  return changes.find(c => c.id === id && c.kind === 'changed');
}

/** Tests: forget throttle, notices and the persisted hold between cases. */
export function __resetLiveFolderForTests(): void {
  notices.clear();
  lastRunAt = 0;
  running = null;
  if (trailing) { clearTimeout(trailing); trailing = null; }
  try { localStorage.removeItem(HELD_KEY); } catch { /* none */ }
  emit();
}
