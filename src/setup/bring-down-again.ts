/**
 * Bring it down again (1.17, conv. 129; contract §3.3;
 * 2026-10-04): a LINKED world the browser cleared comes back from
 * onlyworlds.com under its own row.
 *
 * A named restore, not the link flow: the link would refuse (the cleared row
 * is the same world), make a second entry, and write the SERVER's id into
 * world.json, while a world made here and taken online keeps its own. So:
 * a fresh nonced directory through the make protocol (never the old name),
 * world.json with the entry's OWN world id and the `api` block this
 * browser holds for that exact world, the whole download (a full origin is
 * fatal), then the SAME entry updated: its new directory, `cleared_at` gone,
 * and `review_first_sync`, so its first sync reviews before it writes. Any
 * failure removes the directory and leaves the row as it was.
 *
 * One restore per row across tabs (a Web Lock, the stored registry
 * re-read before the commit); the whole run on the activation chain;
 * and the world that was open stays open until the restored entry's save has
 * landed, so a refusal or a lost save never strands it without a store.
 */

import { getState, patchSlice } from '../core/state';
import { diskApiBlock, isSeatWorld, SEAT_SECRET_MISSING_LINE, worldPin } from '../core/seat';
import { setActiveStore, evictParkedStore, awaitEviction, patchElementsFrom } from '../core/active-store';
import { enqueueActivationTask } from '../core/activation-chain';
import { withWorldLock } from '../core/browser-home';
import { PlainError } from '../core/plain-error';
import { isBrowserWorld, removeBrowserWorldDir } from '../core/browser-worlds';
import { saveRegistry, setActiveWorld, storedRegistry, updateWorldEntry } from '../registry/registry';
import type { InitialDownloadProgress } from '../sync/initial-download';
import { abandonLanding, downloadIntoMemory, landAndOpen } from './browser-first-download';
import type { Landing } from '../store/land-behind';
import { settleIfLandingFailed } from './landing-failed';
import { openAgainAfterFailedRead } from './read-back';
import { buildV2Adapter } from '../sync/make-online';
import { attachSyncEngine, diagnoseSyncUnavailable } from '../sync/sync-attach';
import { abandonBrowserMake, releasePriorWorld, scaffoldBrowserWorld } from './atlas-root-flow';
import type { WorldRegistryEntry, WorldsRegistry } from '../core/types';
import { atlasProducer } from '../core/provenance';
import { readsWithoutPin } from '../core/key-scope';
import { clearedKeyRefusalLine } from '../sync/world-key-lines';
import { appWords } from '../core/app-words';

/**
 * The world.json id this entry was made with. Every `handle_key` is
 * `world-<world.json id>`, read whole; the one exception is the link flows'
 * `-N` suffix on a second link of the same world, where the id is the
 * server's (never strip a suffix by its shape, since an id may
 * itself end in `-7`).
 */
export function ownWorldIdOf(entry: Pick<WorldRegistryEntry, 'folder' | 'api'>): string {
  const key = entry.folder.handle_key;
  const server = entry.api?.world_id;
  if (server && key.startsWith(`world-${server}-`) && /^\d+$/.test(key.slice(`world-${server}-`.length))) return server;
  return key.replace(/^world-/, '');
}

const REGISTRY_NOT_SAVED =
  import.meta.env.VITE_ATLAS_SHELL ? appWords('back.listNotSaved') : 'Atlas could not save its list of worlds in this browser, so the world was not brought back. Free some space in this browser, then try again.';
const CHANGED_ELSEWHERE =
  import.meta.env.VITE_ATLAS_SHELL ? appWords('back.changedMeanwhile') : 'This world changed in another tab while it was downloading. Look at its row, then try again.';

// Moved to `core/key-scope.ts` (1.125.0), where the owner's open reads it too.
export { readsWithoutPin } from '../core/key-scope';

const NOT_CLEARED_NOW = import.meta.env.VITE_ATLAS_SHELL ? appWords('back.notClearedNow') : 'This world is no longer cleared: another tab may have brought it back. Look at its row.';

export interface BringDownAgainOpts {
  onProgress?: (p: InitialDownloadProgress) => void;
}

export interface BringDownAgainResult {
  entry: WorldRegistryEntry;
  downloaded: number;
  failures: number;
  /** Back, but not syncing until this browser has the PIN or the seat secret. */
  syncWaits: 'pin' | 'seat' | null;
}

/** The row as storage holds it now (another tab's save lands there first), else as this tab holds it. */
function entryNow(worldId: string): WorldRegistryEntry | undefined {
  let stored: WorldsRegistry | null = null;
  try { stored = storedRegistry(); } catch { stored = null; }
  return stored?.worlds.find(w => w.id === worldId) ?? getState().registry.worlds.find(w => w.id === worldId);
}

export function bringDownAgain(
  worldId: string,
  opts: BringDownAgainOpts = {},
): Promise<BringDownAgainResult> {
  return withWorldLock(`bring-${worldId}`, () => enqueueActivationTask(() => run(worldId, opts)));
}

async function run(worldId: string, opts: BringDownAgainOpts): Promise<BringDownAgainResult> {
  const entry = entryNow(worldId);
  if (!entry || !isBrowserWorld(entry) || entry.demo === true) {
    throw new PlainError(import.meta.env.VITE_ATLAS_SHELL ? appWords('back.onlyCleared') : 'Only a world this browser cleared can be downloaded again.');
  }
  if (!entry.cleared_at) throw new PlainError(NOT_CLEARED_NOW);
  if (!entry.api?.api_key || !entry.api.world_id) {
    throw new PlainError('This world was never online, so there is no copy to download. Open a world file of it instead.');
  }
  const readOnly = !!entry.api.read_only;
  const pin = readOnly ? '' : (worldPin(entry, getState().registry) ?? '');
  // The download only reads, and keel reads a prefixed key without its PIN
  // (keel core/auth.py rulings 1 and 2, 2026-10-11): the world
  // comes back and its sync waits on the PIN. A legacy ten-digit key on a
  // private world still needs it to read.
  if (!readOnly && !pin && !readsWithoutPin(entry.api.api_key)) {
    if (isSeatWorld(entry)) throw new PlainError(SEAT_SECRET_MISSING_LINE);
    throw new PlainError('Atlas needs your account PIN to download this world. Enter it in Settings, under OnlyWorlds, then try again.');
  }
  const ownId = ownWorldIdOf(entry);
  const oldDir = entry.folder.folder_name;
  // No parked store may hold a handle into this world any more.
  evictParkedStore(entry.id);
  await awaitEviction(entry.id);

  const { store, subName, make } = await scaffoldBrowserWorld(entry.name, ownId, { open: false });
  let downloaded;
  let landing: Landing | null = null;
  try {
    // Into memory, then opened there while its files land behind (`browser-first-download.ts`).
    const adapter = buildV2Adapter(entry.api.api_key, pin);
    const down = await downloadIntoMemory({ id: ownId, name: entry.name, api: diskApiBlock(entry.api), producer: atlasProducer('server') }, adapter, { onProgress: opts.onProgress });
    downloaded = down.result;
    landing = await landAndOpen(make, down.dir, store);
  } catch (err) {
    await abandonLanding(landing);
    // A refused key is refused again on every retry: its line says so, and the ways back.
    // A read key Atlas minted from the account (a guest's, a member's with no PIN) came from onlyworlds.com, not a link.
    const kind = isSeatWorld(entry) ? 'seat' : readOnly && !entry.api.key_mint ? 'read' : 'account';
    const keyLine = clearedKeyRefusalLine(err, kind);
    return abandonBrowserMake(store, make, keyLine ? new PlainError(keyLine) : err, 'downloading the world');
  }

  // The commit: the restored entry, saved strictly, while the world that was
  // open is still open. Against the row as it is NOW: nothing
  // commits over another tab's answer.
  try {
    await make.finish(() => {
      const now = entryNow(worldId);
      if (!now || !now.cleared_at || now.folder.folder_name !== oldDir) throw new PlainError(CHANGED_ELSEWHERE);
      const next = updateWorldEntry(getState().registry, worldId, {
        cleared_at: undefined,
        review_first_sync: true,
        review_since: new Date().toISOString(),
        folder: { ...now.folder, folder_name: subName, last_path_hint: `browser storage/${subName}` },
      });
      if (!saveRegistry(next)) throw new PlainError(REGISTRY_NOT_SAVED);
      patchSlice('registry', next);
    });
  } catch (err) {
    await abandonLanding(landing); // no write of it may run under the removal (gate G6)
    await store.close().catch(() => {});
    await removeBrowserWorldDir({ where: 'browser', folder: { handle_key: '', folder_name: subName } }).catch(() => {});
    throw err;
  }

  if (import.meta.env.VITE_ATLAS_SHELL) {
    // The app (P13): staged on its way to the home folder; put back cleared by the next start unless it gets there.
    try {
      const k = 'atlas_shell_staged_v1';
      const l = JSON.parse(localStorage.getItem(k) ?? '[]') as Array<{ id: string }>;
      localStorage.setItem(k, JSON.stringify([...(Array.isArray(l) ? l : []).filter(x => x.id !== worldId), { id: worldId, dir: subName, kind: 'restore' }]));
    } catch { /* a full localStorage: the row stays as it is */ }
  }
  // Committed: only now leave the world that was open (conv. 98), then open this one.
  await releasePriorWorld();
  const activated = setActiveWorld(getState().registry, worldId);
  saveRegistry(activated);
  patchSlice('registry', activated);
  const restored = activated.worlds.find(w => w.id === worldId)!;
  if (readOnly) store.setViewOnly(true);
  const meta = await store.readWorldMeta().catch(() => ({ id: ownId, name: entry.name }));
  // Emptied while no store is the active one: never the last world's list under this one's name, and nothing
  // patched between the store and `active`, which world-prefs.ts pairs.
  patchSlice('data', { elements: [], loading: true, loadingProgress: null });
  setActiveStore(store);
  patchSlice('active', { worldId, meta, opened: true });
  let here: boolean;
  try {
    // A cold read of what landed: counted, since in Firefox it takes seconds for a big world.
    const onProgress = (done: number, total: number) => opts.onProgress?.({ done, total, phase: 'open' });
    here = patchElementsFrom(store, await store.listElements(undefined, { onProgress }));
  } catch (err) {
    console.warn('[bring-down-again] could not prime the elements:', err);
    await openAgainAfterFailedRead(worldId, store);
    here = false;
  }
  // A newer open took the screen meanwhile: it owns the selection and the engine now.
  if (here) {
    patchSlice('ui', { ...getState().ui, selectedElementId: null });
    attachSyncEngine(restored, store);
  }
  // Why sync did not start, asked of the pill's own diagnosis: a world back
  // without its PIN (or seat secret) waits on it. (The diagnosis reads the world on screen.)
  const why = here ? diagnoseSyncUnavailable()?.kind : undefined;
  const syncWaits = why === 'pin-missing' ? 'pin' : why === 'seat-secret-missing' ? 'seat' : null;
  // Failed between its open and the commit (contract G6): settled once the door has opened it, never under it.
  if (landing) void settleIfLandingFailed(landing);
  return { entry: restored, downloaded: downloaded.totalDownloaded, failures: downloaded.failures.length, syncWaits };
}
