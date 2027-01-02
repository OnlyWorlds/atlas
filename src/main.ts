/**
 * Atlas — folder-first OnlyWorlds world browser and editor.
 *
 * Boot order: the registry's landed copy goes back when it is newer than
 * localStorage (registry/registry-copy.ts) → app shell mounts → registry
 * hydrates from localStorage → router resolves the current hash → middle
 * panel renders for the active mode.
 */

// Self-host the Material Symbols icon font (vs Google Fonts CDN) so the app
// works offline. The CSS rule references the woff2 shipped by the package;
// Vite copies it into the bundle and the @font-face URL resolves locally.
import 'material-symbols/outlined.css';
// The OnlyWorlds mark and its fan-out (the SDK's Waymark): its one stylesheet, no style attributes.
import '@onlyworlds/sdk/waymark.css';

import { FsFolderStore, ELockHeld } from './store/folder-store-fs';
import { startApp } from './app';
import { getState as _getState, patchSlice as _patchSlice } from './core/state';
import { getActiveStore as _getActiveStore } from './core/active-store';
import { registerServiceWorker } from './core/offline';
import { installStaleCodeRecovery } from './core/reload-offer';
import { hasFolderMode, hasOpfsMode } from './core/capabilities';
import { installPlacementHintWatcher } from './tabs/right/map-placement-hint';
import { installIconA11y } from './ui/icon-a11y';
import { watchFailedLandings } from './setup/landing-failed';
import { watchPresses } from './ui/press';
import { watchInputKind } from './ui/input-kind';
import { installDocumentTitle } from './ui/document-title';
import { installTruncationTitles } from './ui/truncation-title';
import { applyTheme } from './core/theme';
import { installUnexpectedErrorReporter } from './ui/unexpected-errors';
import { captureJoinCode } from './core/join-capture';
import { captureOpenWorld, captureSitePress } from './core/open-capture';
import { captureTake } from './core/take-capture';
import { flushBeforeLeavingWorld } from './core/leave-flush';
import { isSignInCallback, startSignInCallback, type SignInOutcome } from './sync/onlyworlds-sign-in';
import {
  deleteRegistryCopy, restoreRegistryAtBoot, resumeRegistryCopyWrites, stopRegistryCopyWrites,
} from './registry/registry-copy';

// Sign in with OnlyWorlds' return (contract R3): the code is traded before any
// other request Atlas makes, and the address becomes `/` plus the route the
// person pressed from before the router reads it.
const signInReturn: Promise<SignInOutcome> | null = isSignInCallback() ? startSignInCallback() : null;

function renderUnsupportedPage(root: HTMLElement): void {
  root.innerHTML = '';
  const wrap = document.createElement('div');
  wrap.className = 'atlas-unsupported';
  wrap.innerHTML = `
    <div class="atlas-unsupported-panel">
      <div class="atlas-unsupported-icon">
        <span class="material-symbols-outlined">public</span>
      </div>
      <h1>Atlas needs a newer browser</h1>
      <p>
        Atlas keeps your worlds as files: in a folder on your drive in
        <b>Chrome</b>, <b>Edge</b> or <b>Brave</b>, or in the browser's own
        storage in a recent <b>Firefox</b> or <b>Safari</b>. This browser can
        do neither.
      </p>
      <p>
        On an iPhone or iPad every browser runs on Safari's engine, so another
        browser will not help there: update to <b>iOS 26</b> (on an iPad, iPadOS 26) or later.
      </p>
      <div class="atlas-unsupported-actions">
        <a href="https://www.google.com/chrome/" target="_blank" rel="noopener">Download Chrome →</a>
        <a href="https://brave.com/" target="_blank" rel="noopener">Download Brave →</a>
      </div>
    </div>
  `;
  root.appendChild(wrap);
}

/** The boot's restore of the registry's copy; the test harness waits on it before a reset. */
let registryRestored: Promise<unknown> = Promise.resolve();

function boot(): void {
  // A `#/join/` link's code leaves the address bar before anything else runs
  // (#104, contract R2); the app's render runs the door with it.
  captureJoinCode();
  // A `#/open/<world id>` link (#104) leaves the address bar the same way.
  const link = /^#\/?open\//.test(window.location.hash);
  // Whether the world's owner pressed it on onlyworlds.com is read here alone: no later link in this tab can count.
  captureSitePress(captureOpenWorld() && link);
  // A `#/take/<world file>` link (a world handed over by the page that made
  // it) leaves the address bar the same way, its payload held in memory only.
  captureTake();
  // Re-assert the theme (index.html's pre-paint script stamped it; this keeps
  // the meta theme-color in sync and covers any embed that skipped the inline
  // script).
  applyTheme();
  const root = document.getElementById('app');
  if (!root) {
    console.error('[atlas] #app element missing');
    return;
  }
  // Folder-mode browsers (Chromium) get the full app. OPFS-only browsers
  // (Safari 26+, Firefox 111+) get it with every world in browser storage
  // (1.17, conv. 129): the folder-only doors are hidden there.
  if (!hasFolderMode() && !hasOpfsMode()) {
    renderUnsupportedPage(root);
    return;
  }
  // A kill seconds after a save can lose the list of worlds from
  // localStorage while its landed copy survives: the copy goes back first,
  // when it is newer (registry/registry-copy.ts). Nothing before startApp
  // reads the registry. The restore never rejects.
  registryRestored = restoreRegistryAtBoot();
  void registryRestored.then(() => startAfterRestore(root));
}

function startAfterRestore(root: HTMLElement): void {
  // Back from a sign-in the address is the one it was started at, a bare one included: no last world over it.
  startApp(root, { comingBack: signInReturn === null });
  // Back from Sign in with OnlyWorlds: the token is kept once the registry has loaded (contract R4).
  if (signInReturn) {
    void Promise.all([signInReturn, import('./setup/sign-in-return'), import('./ui/toast-manager')])
      .then(([outcome, m, t]) => m.applySignInOutcome(outcome, t.toastManager));
  }
  // A failure nothing caught says so once, with details.
  installUnexpectedErrorReporter();
  // Pin-placement feedback (crosshair + map banner + Esc). State-driven, one
  // subscriber; safe to install once here after the app mounts.
  installPlacementHintWatcher();
  // Material Symbols render their NAME as text, so assistive tech announced
  // "add cloud_upload" and "wall_art pages" for our controls. 253 render sites,
  // no shared icon helper to fix at — so the boundary is one observer. See
  // ui/icon-a11y.ts for the demolition plan.
  installIconA11y();
  watchFailedLandings();
  // A redraw driven by data waits for a press in flight (ui/press.ts): seen from the first press.
  watchPresses();
  // Focus moves after a redraw for a key press only (ui/input-kind.ts): seen from the first press.
  watchInputKind();
  // The tab title follows the route; clipped names show whole on hover.
  installDocumentTitle();
  installTruncationTitles();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', boot);
} else {
  boot();
}

// Register the PWA service worker (production builds only — vite-plugin-pwa
// emits a no-op SW in dev unless explicitly enabled). The SW precaches the
// app shell so atlas works offline after first load.
registerServiceWorker();
// The desktop shell's build hands the leave flush to the shell: a close waits
// for it, and closes only when it says every flush wrote. And the door by which a
// battle's record comes from Tangle's tab into the open folder.
if (import.meta.env.VITE_ATLAS_SHELL) {
  const shell = (window as unknown as { __owShell?: { setLeaveFlush(fn: () => Promise<unknown>): void; setRecord(fn: (world: string, record: string) => Promise<string>): void } }).__owShell;
  shell?.setLeaveFlush(flushBeforeLeavingWorld);
  shell?.setRecord((world, record) => import('./core/record-door').then(m => m.recordIntoFolder(world, record)));
}
// A tab from before a deploy asks for code files the deploy replaced.
installStaleCodeRecovery();

// ---- Dev-only test harness ----
//
// Playwright spec drives FsFolderStore against an OPFS-backed directory handle.
// `import.meta.env.DEV` is true under `npm run dev` (vite dev server) and false
// in production builds, so this code is tree-shaken out of `dist/`.
//
// `OPFS` (origin-private filesystem) uses the SAME FileSystemDirectoryHandle
// interface as the user-chosen folder, so the test exercises the real impl
// end-to-end — only the handle source differs.
// The desktop shell's test build (VITE_ATLAS_TEST_DOOR) carries the door too.
if (import.meta.env.DEV || import.meta.env.VITE_ATLAS_TEST_DOOR) {
  // Stash on window without polluting the type system in production.
  (window as unknown as Record<string, unknown>).__atlasTestApi = {
    FsFolderStore,
    ELockHeld,
    /** Get a fresh OPFS root, optionally cleared first. */
    async opfsRoot(opts: { clear?: boolean } = {}): Promise<FileSystemDirectoryHandle> {
      const root = await navigator.storage.getDirectory();
      if (opts.clear) {
        // @ts-expect-error values() is FS Access API, not in lib.dom yet
        for await (const entry of root.values()) {
          await root.removeEntry(entry.name, { recursive: true }).catch(() => {});
        }
      }
      return root;
    },
    /**
     * Set the next directory `pickDirectory()` will return. Tests inject an
     * OPFS-backed subdirectory so the create-world flow can run without a
     * user-gesture file picker.
     */
    setNextDirectory(handle: FileSystemDirectoryHandle | null): void {
      const api = (window as unknown as { __atlasTestApi: Record<string, unknown> }).__atlasTestApi;
      api.pickDirectory = async () => handle;
    },
    /**
     * Wait until any in-flight guided-tour step has finished revealing,
     * healing and routing. The `data-tour-step` attribute flips before that
     * work runs, so it is not a valid sync point for anything that inspects
     * the world after a step change.
     */
    /** Wait until every browser world landing in this tab has its files in browser storage (#865): a spec that reloads after an open awaits this. */
    async landed(): Promise<void> {
      const { allLandings } = await import('./store/land-behind');
      await Promise.all(allLandings().map(l => l.landed.catch(() => {})));
    },
    async awaitTourSettled(): Promise<void> {
      const { awaitTourSettled } = await import('./tour/tour-engine');
      await awaitTourSettled();
    },
    /**
     * The active world's meta as it sits ON DISK, for tests that assert the
     * in-memory `state.active.meta` mirror has not drifted from it. The tour
     * scaffold used to hand-build that mirror from a subset of the fields it
     * had just written, so `time_current` was missing for a whole run.
     */
    async worldMetaOnDisk(): Promise<unknown> {
      const { getActiveStore } = await import('./core/active-store');
      const store = getActiveStore();
      return store ? await store.readWorldMeta() : null;
    },
    /**
     * Reset everything Atlas owns: localStorage (registry, ui prefs), IDB
     * (handle-vault), OPFS. Lets each Playwright test start clean.
     */
    async resetAll(): Promise<void> {
      // The boot's restore first: a reset made while it still reads the
      // copy would be blocked by its open, and it would then restore the
      // previous test's list.
      await registryRestored;
      // Parked stores hold handles into the OPFS being wiped — drop them
      // first (their heartbeats are already stopped by park()).
      const { clearParkedStores } = await import('./core/active-store');
      clearParkedStores();
      // The registry's copy goes as Forget this browser takes it: writes
      // stopped (a string waiting from a save before the reset would
      // otherwise recreate it), the one in flight waited out, the copy
      // deleted, writes resumed.
      await stopRegistryCopyWrites();
      localStorage.clear();
      await deleteRegistryCopy(undefined, { pastBlocked: true });
      resumeRegistryCopyWrites();
      // wipe IDB databases atlas knows about
      const dbs = ['atlas-handles'];
      for (const name of dbs) {
        await new Promise<void>((res) => {
          const req = indexedDB.deleteDatabase(name);
          req.onsuccess = () => res();
          req.onerror = () => res();
          req.onblocked = () => res();
        });
      }
      // wipe OPFS
      const root = await navigator.storage.getDirectory();
      // @ts-expect-error values() is FS Access API
      for await (const entry of root.values()) {
        await root.removeEntry(entry.name, { recursive: true }).catch(() => {});
      }
    },
    /**
     * Set up a home folder from the next picked directory, through the same
     * door code the landing's old "set up a folder" button ran (1.17 removed
     * that button: the home folder is asked for at a world's first make). For
     * specs whose setup needs a home folder and is not about the landing.
     */
    async setupHomeFolder(): Promise<void> {
      const { setupAtlasRoot } = await import('./setup/atlas-root-flow');
      const { finishSetupDoor } = await import('./setup/world-doors');
      const { toastManager } = await import('./ui/toast-manager');
      await finishSetupDoor(await setupAtlasRoot(), toastManager);
    },
    /** Tests use these to read state and refresh the elements cache after direct store edits. */
    getState: () => _getState(),
    getActiveStore: () => _getActiveStore(),
    patchData: (elements: unknown[]) => _patchSlice('data', { elements: elements as never }),
    /** Generic slice patch — tests that write world meta directly to the store
     *  mirror it here (the room reads the slice, not the disk). */
    patchSlice: (slice: string, value: unknown) => _patchSlice(slice as never, value as never),
    /** The live folder: one pass now, no throttle; resolves with the changes it applied. */
    async rescanNow(): Promise<unknown> {
      const { rescanNow } = await import('./core/live-folder');
      return rescanNow({ force: true });
    },
  };
}
