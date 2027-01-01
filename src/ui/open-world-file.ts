/**
 * The "Open a world file" door (1.17, contract §5.2): pick a world
 * file (the standard's `.owworld`, or the `.zip` Atlas saves: folder spec 4.7
 * OW-1, the same file), open it as a world in this browser, then open the world. Every
 * browser has it (a file input, no folder picker). The work, refusals and
 * restore rules are `setup/world-file-open.ts`.
 */
import type { ToastManager } from './toast-manager';
import { getState, patchSlice } from '../core/state';
import { setSidebarModePref } from '../core/ui-prefs';
import { hasFolderMode, opfsStatus, NO_BROWSER_STORAGE_LINE } from '../core/capabilities';
import { askWhereWithHome } from './where-choice';
import { browserStorageFullSentence } from '../core/problems';
import { showProblem } from './problem-fixes';
import { WORLD_FILE_MAX_BYTES } from '../store/world-tree';
import { worldAlreadyHere } from '../core/browser-home';
import { buildDemoWorldFile, DEMO_WORLD_ID, DEMO_WORLD_NAME } from '../setup/demo-copy';
import type { WorldRegistryEntry } from '../core/types';
import { isCodeLoadError } from '../core/reload-offer';
import { showLoadingOverlay, type LoadingOverlayHandle } from './loading-overlay';
import { progressLine } from './download-progress';
import { appWords } from '../core/app-words';
import { takeName, TAKE_TITLE } from '../core/take-capture';

/**
 * The file picker, opened SYNCHRONOUSLY inside the caller's click (a file
 * input needs the gesture). Resolves the picked file, or null when the user
 * closed it.
 */
export function pickWorldFile(): Promise<File | null> {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = WORLD_FILE_ACCEPT;
  return new Promise(resolve => {
    input.addEventListener('change', () => resolve(input.files?.[0] ?? null), { once: true });
    input.addEventListener('cancel', () => resolve(null), { once: true });
    input.click();
  });
}

/** What a file input offers for a world file: the standard's `.owworld` and the `.zip` Atlas saves (OW-1: the same file). */
export const WORLD_FILE_ACCEPT = '.owworld,.zip,application/zip';

/** A file whose name or type says world file (`.owworld`, `.zip`): it opens as its own world, never as JSON. */
export function isWorldFile(file: Pick<File, 'name' | 'type'>): boolean {
  return /\.(owworld|zip)$/i.test(file.name) || file.type === 'application/zip' || file.type === 'application/x-zip-compressed';
}

/**
 * The content decides, never the name (folder spec 4.7 OW-1): a file whose
 * first bytes are a zip's (a local file header, or an empty archive's end
 * record) is a world file whatever it is called, so a renamed one opens as a
 * world rather than failing as JSON. A read that fails says no.
 */
export async function startsLikeWorldFile(file: Pick<Blob, 'slice'>): Promise<boolean> {
  try {
    const head = new Uint8Array(await file.slice(0, 4).arrayBuffer());
    return head.length === 4 && head[0] === 0x50 && head[1] === 0x4b
      && ((head[2] === 0x03 && head[3] === 0x04) || (head[2] === 0x05 && head[3] === 0x06));
  } catch {
    return false;
  }
}

/** What a door that opens world-file bytes says (the file door; the demo world, #113; a take link). */
export interface OpenWords {
  /** For `showProblem` and the storage line: "opening the world file". */
  doing: string;
  /** The where-question's title. */
  title: string;
  /** Said while the bytes are made and opened; the demo shows its own progress instead. */
  opening?: string;
  cancelled: string;
  already: string;
  opened: (name: string) => string;
  restored: (name: string, linked: boolean) => string;
  /** A world already here can open beside itself as a view-only copy (conv. 177): the file door's, never the demo's. */
  offerCopy?: boolean;
  /** The world's name as this door shows it in every line and the move's dialog (display only); as it is when absent. */
  shown?: (name: string) => string;
}

const FILE_WORDS: OpenWords = {
  doing: 'opening the world file',
  title: 'Open a world file',
  opening: 'Opening the world file…',
  cancelled: 'The world file was not opened.',
  already: 'This world is already in Atlas.',
  opened: name => import.meta.env.VITE_ATLAS_SHELL ? appWords('file.opened', { name }) : `Opened "${name}". It lives in this browser.`,
  restored: (name, linked) => `Restored "${name}" from the file.${linked ? ' Changes that conflict with OnlyWorlds wait for you.' : ''}`,
  offerCopy: true,
};

/**
 * A take link's words (a world handed over in Atlas's own link). The world is
 * always new (`fresh`), so `already` and `restored` are never said and no copy
 * is offered beside it. The name is the take's shown name (`takeName`): cut,
 * its quote marks made plain, bidi-isolated. The desktop app says its folder.
 */
/** The opening line's key: taken down when the open it speaks of ends. */
const OPENING_KEY = 'world-open-opening';

export const TAKE_WORDS: OpenWords = {
  doing: 'opening the world from the link',
  title: TAKE_TITLE,
  opening: 'Opening the world from the link…',
  cancelled: 'The world from the link was not opened.',
  already: 'This world is already in Atlas.',
  opened: name => import.meta.env.VITE_ATLAS_SHELL ? appWords('take.opened', { name }) : `Opened "${name}" from the link. It lives in this browser, as a new world of your own.`,
  restored: name => `Opened "${name}" from the link.`,
  offerCopy: false,
  shown: takeName,
};

/** What the bytes door does beyond its words (a take link's open). */
export interface OpenBytesOpts {
  /** The reader's limits on every read in the door, the copy beside included; the SDK's when absent. */
  readLimits?: { maxBytes?: number; maxEntries?: number };
  /** Always a new world under a fresh id, matched to nothing here (`openWorldFile`'s `fresh`). */
  fresh?: boolean;
  /**
   * Where the world goes, already answered by the caller: the door asks nothing. A folder answer
   * opens it in this browser, then moves it there (the home folder already writable from that answer's click).
   */
  where?: 'browser' | { home: FileSystemDirectoryHandle; hint: string };
}

/** Open a picked world file: a new world in this browser, a cleared one restored, or the one already here offered. */
export async function openWorldFileFrom(file: File, toasts: ToastManager): Promise<void> {
  // Another app's export, or somebody's notes, picked as a world: said for what it is, before the reader misses a world.json, and
  // whether this browser keeps anything or not.
  if (!import.meta.env.VITE_ATLAS_SHELL && !/\.owworld$/i.test(file.name) && file.size <= WORLD_FILE_MAX_BYTES) {
    const { bringUrl, exportLine, foreignFile, NOTES_LINE } = await import('../import/foreign');
    const other = await foreignFile(file);
    if (other?.kind === 'notes') { toasts.info(NOTES_LINE, 15_000); return; }
    if (other) {
      const run = (): void => { window.open(bringUrl(other.app), '_blank', 'noopener'); };
      toasts.show(exportLine(other.app).replace(/; here's.*$/, '.'), 'info', 20_000, { actions: [{ label: 'How it becomes a world', run }] });
      return;
    }
  }
  if (!(await storageReady(toasts, FILE_WORDS))) return;
  // Past the budget, refused before the file is read into memory.
  if (file.size > WORLD_FILE_MAX_BYTES) {
    toasts.error(import.meta.env.VITE_ATLAS_SHELL ? appWords('file.tooBig') : 'That file is too big to open in this browser.');
    return;
  }
  await openWorldBytes(async () => new Uint8Array(await file.arrayBuffer()), toasts, FILE_WORDS);
}

/**
 * Try the demo world (#113): Moppetopia brought down by its demo key, then
 * opened as a world file of the user's own (`setup/demo-copy.ts`).
 */
export async function openDemoWorld(toasts: ToastManager): Promise<void> {
  // One at a time in this tab: a second click while it comes down is the same ask.
  if (demoRunning) {
    toasts.info(`${DEMO_WORLD_NAME} is still downloading.`);
    return;
  }
  demoRunning = true;
  try {
    await openDemoWorldOnce(toasts);
    // Moppetopia opens onto its elements, not the worlds list (Titus,
    // 2026-10-09): the world is the thing to look at, as after start a world.
    if (getState().active?.meta.id === DEMO_WORLD_ID) {
      patchSlice('ui', { ...getState().ui, sidebarMode: 'elements' });
      setSidebarModePref('elements');
    }
  } catch (err) {
    // The door's callers do not catch (the #/try-demo link fires it and
    // forgets), and opening a copy already here runs outside the download's
    // own catch: a failure there became "a problem it did not expect while
    // working in the background" (2026-10-14). Said here, as what it is.
    console.warn('[open-world-file] demo failed:', err);
    if (!isCodeLoadError(err)) showProblem(err, { doing: DEMO_WORDS.doing, where: 'browser', toasts, noPin: true });
  } finally {
    demoRunning = false;
  }
}

let demoRunning = false;

const DEMO_WORDS: OpenWords = {
  doing: `downloading ${DEMO_WORLD_NAME}`,
  title: `Try ${DEMO_WORLD_NAME}`,
  cancelled: `${DEMO_WORLD_NAME} was not opened.`,
  already: `${DEMO_WORLD_NAME} is already in Atlas.`,
  opened: name => import.meta.env.VITE_ATLAS_SHELL ? appWords('demo.opened', { name }) : `Opened "${name}": your own copy, in this browser. Nothing you change goes back to OnlyWorlds.`,
  restored: name => import.meta.env.VITE_ATLAS_SHELL ? appWords('demo.restored', { name }) : `Brought back a fresh copy of "${name}" in this browser.`,
};

/**
 * The demo world already here, as the user would mean it: their copy, or a
 * link to the live world (view-only, or one the browser cleared). A copy the
 * browser cleared is not "here": the world-file door restores it.
 */
function demoHere(worldId: string): WorldRegistryEntry | null {
  const e = worldAlreadyHere(getState().registry, worldId);
  if (!e) return null;
  return e.api || e.state === 'api-linked' || !e.cleared_at ? e : null;
}

/** Answer a demo world already here; false when there is none. */
async function answerDemoHere(worldId: string, toasts: ToastManager): Promise<boolean> {
  const e = demoHere(worldId);
  if (!e) return false;
  const { activateWorld } = await import('../sidebar/worlds-sidebar');
  if (e.api || e.state === 'api-linked') {
    // A copy cannot sit beside a link to the same world (one identity, one row).
    toasts.show(`${DEMO_WORLD_NAME} is already in Atlas, linked to OnlyWorlds. To try your own copy, remove that one first: Settings, This world.`, 'info', 12_000,
      e.cleared_at ? undefined : { actions: [{ label: 'Open it', run: () => { void activateWorld(e.id, toasts); } }] });
    return true;
  }
  if (await activateWorld(e.id, toasts)) toasts.success(`Opened your copy of ${DEMO_WORLD_NAME}.`);
  return true;
}

async function openDemoWorldOnce(toasts: ToastManager): Promise<void> {
  if (!(await storageReady(toasts, DEMO_WORDS))) return;
  // The copy's id is the live world's, known ahead: a copy already here opens
  // with no download and no connection.
  if (await answerDemoHere(DEMO_WORLD_ID, toasts)) return;
  // The download takes seconds on a good line and longer on a weak one: a
  // toast that left after four of them said nothing for the rest (2026-10-14). The overlay stays until the world is open (2026-10-14: closed
  // at the download's end, the unpacking after it was two quiet seconds), and
  // gives way to the where-question when there is one.
  const overlay = showLoadingOverlay(`Downloading ${DEMO_WORLD_NAME}`);
  overlay.update('Asking OnlyWorlds for it…');
  try {
    await openWorldBytes(async () => {
      const built = await buildDemoWorldFile({
        isHere: id => demoHere(id) !== null,
        onProgress: p => { if (p.phase === 'write') overlay.update(progressLine(p)); },
      });
      if (built.kind === 'file') {
        overlay.update(`Opening ${built.name}…`);
        return built.bytes;
      }
      overlay.close();
      await answerDemoHere(built.worldId, toasts);
      return null;
    }, toasts, DEMO_WORDS, overlay);
  } finally {
    overlay.close();
  }
}

async function storageReady(toasts: ToastManager, words: OpenWords): Promise<boolean> {
  const status = await opfsStatus();
  if (status === 'ok') return true;
  toasts.error(status === 'full' ? browserStorageFullSentence(words.doing) : NO_BROWSER_STORAGE_LINE);
  return false;
}

/**
 * `getBytes` resolving null means it answered the user itself: nothing to open.
 * `overlay` (the demo's) is closed before anything else is said or asked, and
 * once the world is open (it opens at once; its files land behind it, #865).
 */
/**
 * The file's world, already here, opened beside itself as a view-only copy
 * (conv. 177): always in this browser, never a restore, the world it copies
 * untouched. The same copy already here is opened instead.
 */
async function openCopyBeside(bytes: Uint8Array, toasts: ToastManager, readLimits?: OpenBytesOpts['readLimits']): Promise<void> {
  try {
    const { openWorldFile } = await import('../setup/world-file-open');
    const { activateWorld } = await import('../sidebar/worlds-sidebar');
    const { openedCopyLine } = await import('../core/world-copy');
    const out = await openWorldFile(bytes, { asCopy: true, readLimits });
    if (out.kind === 'already') {
      toasts.show('This copy is already in Atlas.', 'info', 8000, {
        actions: [{ label: 'Open it', run: () => { void activateWorld(out.worldId, toasts); } }],
      });
      return;
    }
    if (out.kind !== 'copied') return;
    const entry = getState().registry.worlds.find(w => w.id === out.worldId);
    if (await activateWorld(out.worldId, toasts) && entry?.copy_of) {
      toasts.success(openedCopyLine(entry.name, entry.copy_of));
    }
  } catch (err) {
    console.warn('[open-world-file] copy failed:', err);
    if (isCodeLoadError(err)) return;
    showProblem(err, { doing: 'opening a copy of the world file', where: 'browser', toasts });
  }
}

/**
 * The bytes door: every door that opens world-file bytes runs through it (the
 * file door, the demo world, a take link with `opts`).
 */
export async function openWorldBytes(getBytes: () => Promise<Uint8Array | null>, toasts: ToastManager, words: OpenWords, overlay?: LoadingOverlayHandle, opts: OpenBytesOpts = {}): Promise<void> {
  // On Chromium with a home folder set, a NEW world asks where (contract §5.2,
  // §1.4, invariant 12): a folder answer opens it in this browser, then moves
  // it there with the home folder made writable inside the answer's click.
  // Without a home folder it lands in this browser, and Move to a folder is
  // one click away; a restore always lands where the world was.
  let moveTo: { home: FileSystemDirectoryHandle; hint: string } | null = null;
  if (import.meta.env.VITE_ATLAS_SHELL) {
    // The app (P13): a new world goes into the home folder, asked for first
    // when none is set; the question below then has its one answer, not shown.
    if (!getState().atlasRoot) {
      overlay?.hide();
      const { ensureAtlasRoot } = await import('../setup/world-doors');
      const ok = await ensureAtlasRoot(toasts, 'Opening a world file puts it in a new folder.');
      overlay?.show();
      if (!ok) {
        overlay?.close();
        toasts.info(words.cancelled);
        return;
      }
    }
  }
  // An answer the caller already has replaces the question: nothing more is asked.
  if (opts.where && opts.where !== 'browser') moveTo = opts.where;
  const chooseWhere = !opts.where && hasFolderMode() && getState().atlasRoot
    ? async (): Promise<'browser' | 'folder' | null> => {
        overlay?.close();
        const answer = await askWhereWithHome({ title: words.title, action: 'Open it', purpose: 'Opening a world file puts it in a new folder.', toasts });
        if (answer?.where === 'folder') moveTo = { home: answer.home, hint: answer.hint };
        return answer?.where ?? null;
      }
    : undefined;
  // The opening line goes once the open has its outcome: left to its own time,
  // it stood under "Opened …" saying the open was still under way.
  if (words.opening) toasts.show(words.opening, 'info', 4000, { dedupeKey: OPENING_KEY });
  try {
    const bytes = await getBytes();
    if (!bytes) return;
    const { openWorldFile } = await import('../setup/world-file-open');
    const { activateWorld } = await import('../sidebar/worlds-sidebar');
    const out = await openWorldFile(bytes, { chooseWhere, readLimits: opts.readLimits, fresh: opts.fresh });
    if (out.kind !== 'opened' && out.kind !== 'restored') overlay?.close();
    if (out.kind === 'cancelled') {
      toasts.info(words.cancelled);
      return;
    }
    if (out.kind === 'already') {
      const openIt = { label: 'Open it', run: () => { void activateWorld(out.worldId, toasts); } };
      toasts.show(words.already, 'info', words.offerCopy ? 12_000 : 8000, {
        actions: words.offerCopy
          ? [openIt, { label: 'Open a copy beside it', run: () => { void openCopyBeside(bytes, toasts, opts.readLimits); } }]
          : [openIt],
      });
      return;
    }
    const entry = getState().registry.worlds.find(w => w.id === out.worldId);
    const opened = await activateWorld(out.worldId, toasts);
    overlay?.close();
    const name = (words.shown ?? (n => n))(entry?.name ?? 'The world');
    // (TypeScript cannot see the closure's assignment, hence the cast.)
    const home = moveTo as { home: FileSystemDirectoryHandle; hint: string } | null;
    if (home && entry) {
      if (import.meta.env.VITE_ATLAS_SHELL) {
        // The app's staged worlds (P13): `atlas_shell_staged_v1`, [{ id, dir, kind }], written where a world lands on its way to a folder.
        const stagedKey = 'atlas_shell_staged_v1';
        const stagedList = (): Array<{ id: string; dir: string; kind: string }> => {
          try { const l = JSON.parse(localStorage.getItem(stagedKey) ?? '[]') as unknown; return Array.isArray(l) ? l : []; } catch { return []; }
        };
        const unstage = (id: string): void => {
          try { localStorage.setItem(stagedKey, JSON.stringify(stagedList().filter(x => x.id !== id))); } catch { /* the next start finds it */ }
        };
        // Drop a staged world now, closed as a delete closes it (`browser-world-delete.ts`): its
        // directory removed, its row gone (a new world) or cleared again (a restore). Left for the next start when it cannot go.
        const dropStaged = async (id: string): Promise<void> => {
          const s = stagedList().find(x => x.id === id);
          if (!s) return;
          const [{ enqueueActivationTask }, act, { flushBeforeLeavingWorld }, land, sync, { isBrowserWorld, markWorldCleared, removeBrowserWorldDir }, reg] = await Promise.all([
            import('../core/activation-chain'), import('../core/active-store'), import('../core/leave-flush'),
            import('../store/land-behind'), import('../sync/sync-attach'), Promise.resolve((globalThis as unknown as { __owBrowserWorlds: Pick<typeof import('../core/browser-worlds'), 'isBrowserWorld' | 'markWorldCleared' | 'removeBrowserWorldDir'> }).__owBrowserWorlds), import('../registry/registry'),
          ]);
          await enqueueActivationTask(async () => {
            const e = getState().registry.worlds.find(w => w.id === id);
            if (!e || !isBrowserWorld(e) || e.folder.folder_name !== s.dir || e.cleared_at) { unstage(id); return; }
            const wasActive = getState().active?.worldId === id;
            const landing = land.liveLanding(s.dir);
            if (landing) { landing.stop(); await landing.landed.catch(() => {}); }
            if (wasActive) await flushBeforeLeavingWorld().catch(() => {});
            if (sync.getCurrentSyncWorldId() === id) sync.detachSyncEngine();
            if (wasActive) {
              const store = act.getActiveStore();
              if (store) await store.close().catch(() => {});
              act.setActiveStore(null);
            }
            act.evictParkedStore(id);
            await act.awaitEviction(id);
            try {
              await removeBrowserWorldDir(e);
            } catch (err) {
              land.forgetLanding(s.dir);
              console.warn('[staged] the staged copy stays until the next start', err); // raw-error-ok: a console record
              return;
            }
            land.forgetLanding(s.dir);
            const next = s.kind === 'restore' ? markWorldCleared(getState().registry, id) : reg.deleteWorldEntry(getState().registry, id);
            reg.saveRegistry(next);
            patchSlice('registry', next);
            unstage(id);
            if (wasActive) {
              patchSlice('active', null);
              patchSlice('data', { elements: [] });
              patchSlice('ui', { ...getState().ui, selectedElementId: null });
            }
          });
        };
        // The app (P13): moved into the home folder by Atlas's own move; a world
        // that did not open, or a move that did not finish, is not kept inside the app.
        if (opened) {
          const { MoveBrowserWorldModal } = await import('./move-browser-world-modal');
          const now = getState().registry.worlds.find(w => w.id === out.worldId) ?? entry;
          const { liveLanding } = await import('../store/land-behind');
          await liveLanding(now?.folder.folder_name ?? '')?.landed.catch(() => {});
          const moved = await new MoveBrowserWorldModal(now, toasts).start(home, { shownName: name, failed: appWords('stage.moveFailed', { name }), cancelled: appWords('stage.moveCancelled', { name }),
            // A new world's row goes with the drop, so nothing finishes its folder; a restore's cleared row keeps the journal, and recovery does.
            left: out.kind === 'opened' ? folder => appWords('stage.partLeft', { folder }) : undefined });
          if (moved) unstage(out.worldId);
          else await dropStaged(out.worldId);
        } else {
          await dropStaged(out.worldId);
          toasts.error(appWords('stage.notOpened', { name }));
        }
        return;
      }
      if (opened) {
        // The move's own dialog says how it went, either way.
        const { MoveBrowserWorldModal } = await import('./move-browser-world-modal');
        const now = getState().registry.worlds.find(w => w.id === out.worldId) ?? entry;
        // Moved once it has landed in this browser; its home says so meanwhile (#865, gate G7).
        const { liveLanding } = await import('../store/land-behind');
        await liveLanding(now?.folder.folder_name ?? '')?.landed.catch(() => {});
        await new MoveBrowserWorldModal(now, toasts).start(home, { shownName: name });
      } else {
        // The world is whole in this browser; the move is one click away (§7.5's wording).
        toasts.info(import.meta.env.VITE_ATLAS_SHELL ? appWords('file.notMoved', { name }) : `"${name}" is in Atlas and lives in this browser; it did not open, so it was not moved to your folder. Settings, This world, can move it.`);
      }
      return;
    }
    toasts.success(out.kind === 'restored'
      ? words.restored(name, entry?.state === 'api-linked')
      : words.opened(name));
  } catch (err) {
    overlay?.close();
    console.warn('[open-world-file] failed:', err);
    // A code file this tab could not load already has its reload banner
    // (conv. 121); as a problem it read "OnlyWorlds could not be reached".
    if (isCodeLoadError(err)) return;
    // A world file makes no request, and the demo comes down by its read key, with no PIN, into memory.
    showProblem(err, { doing: words.doing, where: 'browser', toasts, noPin: true });
  } finally {
    toasts.dismiss(OPENING_KEY);
  }
}
