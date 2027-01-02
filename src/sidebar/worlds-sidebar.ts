/**
 * Worlds-mode sidebar body.
 *
 * Lists the registry. Clicking a world activates it (re-grants FS permission,
 * opens the FolderStore). "+ Create Local" launches the create-world modal.
 *
 * Body-only — the parent sidebar driver owns the mode toggle (in shell.sidebarToggle)
 * and the footer gear (in shell.sidebarFooter).
 */

import { hasFolderMode } from '../core/capabilities';
import { isAtlasGrounded } from '../core/grounded';
import { addWorldLabel, newWorldGlyph, openAddWorldChooser, runAddWorldAction, type AddWorldAction } from '../setup/world-doors';
import { currentActivationGen, enqueueActivation, pickPending } from '../core/activation-chain';
import { waitForDrive, type DriveWait } from '../core/drive-first';
import { awaitEviction, evictParkedStore, getActiveStore, parkStore, patchElementsFrom, setActiveStore, takeParkedStore } from '../core/active-store';
import { escapeAttr, escapeText, installRowKeydownActivation } from '../core/dom-utils';
import { holdRows } from '../ui/held-rows';
import {
  importHash,
  knowledgeHash,
  navigate,
  onHashChange, parseHash,
  settingsHash,
  shareHash,
  timelineHash,
  worldHash,
  writingHash,
} from '../core/router';
import { getState, patchSlice, subscribe } from '../core/state';
import { deleteWorldEntry, effectiveSyncPaused, saveRegistry, setActiveWorld, setFavorite, setWorldPaused, storedRegistry, updateWorldEntry } from '../registry/registry';
import { ELockHeld, FsFolderStore } from '../store/folder-store-fs';
import { isUnreachableError } from '../store/fs-utils';
import { isFolderMissing, sayFolderAway, untellFolder, whereFolderIs } from '../setup/folder-away';
import { isPlainError } from '../core/plain-error';
import { deleteHandle, ensureWritable, queryWritable } from '../store/handle-vault';
import { copyChip, copyLine, copyNamesShared } from '../core/world-copy';
import { dropHeldSeat, heldSeat, heldSeatBusy, heldSeats, type HeldSeat } from '../core/held-seats';
import { SEAT_REMOVE_WHERE, SEAT_SECRET_MISSING_LINE } from '../core/seat';
import { resumeWaitLine, waitsOnPin } from '../core/saves-online';
import { LANDING_FAILED_HERE, LANDING_IN_ANOTHER_TAB, MOVING_IN_ANOTHER_TAB, deriveBrowserWorldHandle, filesWhereOf, isBrowserWorld, isGoneError, markWorldCleared, unmarkWorldCleared, worldHandleFor } from '../core/browser-worlds';
import { CreateWorldModal } from '../ui/create-world-modal';
import { appWords } from '../core/app-words';
// setupAtlasRoot/recoverAtlasRoot are wired in the welcome panel only (W2).
import type { WorldRegistryEntry, WorldsRegistry } from '../core/types';
import { noteOpened } from '../core/last-place';
import { resetElementDetailScrollMemory } from '../middle/element-detail';
import { pressWhereKept, whereKeptHtml, whereKeptNow } from '../middle/where-kept-line';
import { openAccountWorld, refreshAccountWorlds, remoteAccountWorlds } from '../sync/account-worlds';
import { signInEndedMark } from '../sync/sign-in-ended';
import { handleSignInEndedClick, signInEndedHtml } from '../ui/sign-in-ended-ways';
import { takeBackMintedKey } from '../sync/key-takeback';
import { attachSyncEngine, detachSyncEngine, getCurrentSyncEngine, getCurrentSyncWorldId, pullNowAndRefresh, refusedEngineLine } from '../sync/sync-attach';
import { surfaceSyncUnavailable, upToDate } from '../ui/sync-toasts';
import { showProblem } from '../ui/problem-fixes';
import { ToastManager } from '../ui/toast-manager';
import { rightTabHashFor } from './sidebar';

/** One-time "start here" tour tag on +folder — dismissed forever on first hover. */
const TOUR_CREATE_SEEN_KEY = 'atlas_tour_create_seen';

import { isTourFlagActive } from '../tour/tour-flag';
import { loadWorldStyles, resetWorldStyles } from '../core/world-styles-state';
import { loadMutedTypes } from '../core/type-mutes';
import { flushBeforeLeavingWorld } from '../core/leave-flush';
import { MEMORY_WORLD_LINE, isMemoryWorld } from '../core/memory-world';
import { BROWSER_WILL_ASK } from '../ui/directory-picker';

/**
 * Guided tour running. The tour OWNS the sidebar while it runs, whether or
 * not the user has an atlas root.
 *
 * This used to be `isTouringNoRoot` (`!atlasRoot && isTourFlagActive()`) and
 * was tested BELOW the `if (root)` branch, which made it dead for anyone
 * replaying the tour after finishing it — finishing is precisely what sets a
 * root. Those users took the root branch, whose create button opens a PLAIN
 * modal with no `overrideCreate`, while `tour-bar` gates the create-world
 * step on `tourWorldExists()` and renders no forward control until it passes.
 * No Next, no scripted create: hard stuck at step 1. Worse, pressing the live
 * +folder built a REAL world in their own root and left them stuck anyway.
 */
function isTouring(): boolean {
  return isTourFlagActive();
}

export interface WorldsBodyMount {
  content: HTMLElement;
  toasts: ToastManager;
}

export function mountWorldsBody(mount: WorldsBodyMount): () => void {
  const { content, toasts } = mount;
  content.innerHTML = '';

  // Header — switches between "set up atlas" and "create local" depending on root state.
  const header = document.createElement('div');
  header.className = 'atlas-section atlas-worlds-header';
  content.appendChild(header);

  // The header is rebuilt only when it would come out different. It
  // used to be rebuilt on every state change and hashchange, and a press on
  // the old button with a release on its fresh twin sends the click to their
  // common ancestor: the click was lost, most often right after a route to
  // `#/`, which sets off a burst of renders (the race front-door.spec caught).
  // The list and On OnlyWorlds below hold the same rule; their listeners are
  // delegated, so an identical rebuild is skipped outright. The comparison is
  // with the string last written, never `innerHTML` (the parser rewrites it).
  const lastHtml = new WeakMap<HTMLElement, string>();
  const setHtml = (el: HTMLElement, html: string): void => {
    if (lastHtml.get(el) === html) return;
    lastHtml.set(el, html);
    el.innerHTML = html;
  };
  let headerKey: string | null = null;
  const headerUnchanged = (key: string): boolean => {
    if (key === headerKey) return true;
    headerKey = key;
    return false;
  };

  function renderHeader(): void {
    const state = getState();
    const root = isAtlasGrounded(state);
    const recoverable = state.atlasRootRecoverable;
    // ORDER IS LOAD-BEARING: the tour branch is tested FIRST. A replayer has a
    // root (finishing the tour is what sets one), and the root branch's create
    // button carries no tour override — see `isTouring`.
    if (root && !isTouring()) {
      // Uniform compound-icon-button row. Each button
      // reads "+target" via a small `add` glyph + a target glyph, with the
      // full action surfaced in the tooltip. Matches the [+map] / [+pin]
      // pattern in element-detail headers for visual coherence.
      // The icon row is Titus's and stays the default; the labelled
      // "add a world" button under it opens the same five as plain rows, and
      // Settings → General can hide the icons.
      // Each icon names its action twice: `title` for the pointer,
      // `aria-label` (the chooser's own row title) for a screen reader, which
      // would otherwise read the glyphs' ligature text ("add folder_open").
      const icons = state.registry.worlds_add_icons === false ? '' : `<div class="atlas-worlds-add-icons">
        ${addIconButton('create-local', newWorldGlyph(), hasFolderMode() ? (import.meta.env.VITE_ATLAS_SHELL ? appWords('add.createFolder') : 'Create a world: in a folder on your drive or in this browser') : (import.meta.env.VITE_ATLAS_SHELL ? appWords('add.createInside') : 'Create a world: kept in this browser'))}
        ${hasFolderMode() ? addIconButton('open-folder', 'folder_open', `Open a world folder you already have. It opens where it is; nothing is copied.${BROWSER_WILL_ASK && ` ${BROWSER_WILL_ASK}`}`) : ''}
        ${addIconButton('new-api', 'cloud_upload', hasFolderMode() ? (import.meta.env.VITE_ATLAS_SHELL ? appWords('add.onlineFolder') : 'New world on OnlyWorlds: made on onlyworlds.com and on your drive or in this browser') : (import.meta.env.VITE_ATLAS_SHELL ? appWords('add.onlineInside') : 'New world on OnlyWorlds: made on onlyworlds.com and in this browser'))}
        ${addIconButton('link-api', 'link', 'Download a world from OnlyWorlds with its API key')}
        ${addIconButton('view-api', 'visibility', 'View a shared world with a read key, view only')}
        </div>`;
      const html = `${icons}
        <button type="button" class="atlas-worlds-add-btn" data-action="add-world">
          <span class="material-symbols-outlined" aria-hidden="true">add</span>Add a world
        </button>
      `;
      // The zero-worlds highlight below is part of what the header shows.
      if (headerUnchanged(`root|${nothingYet(state.registry)}|${html}`)) return;
      header.innerHTML = html;
    } else if (isTouring()) {
      // Guided tour, stage 1: the sidebar shows its TRUE
      // final structure — all five action icons in their real places — with
      // only create-world live and the rest greyed (Titus's call: the
      // landscape appears once, in its exact geometry; nothing jumps into
      // existence later).
      // Same geometry as the real header: the icon wrapper and the labelled
      // button, locked, so nothing appears after the tour.
      const html = `
        <div class="atlas-worlds-add-icons">
        ${addIconButton('create-local', newWorldGlyph(), 'Create a world. This one is the tour’s: Hyperion.', { pulse: true })}
        ${hasFolderMode() ? addIconButton('open-folder', 'folder_open', 'Open a world folder already on your drive. Yours to use after the tour.', { locked: true }) : ''}
        ${addIconButton('new-api', 'cloud_upload', hasFolderMode() ? (import.meta.env.VITE_ATLAS_SHELL ? appWords('add.tourOnlineFolder') : 'Create a world that lives on onlyworlds.com as well as on your drive or in this browser. Yours to use after the tour.') : (import.meta.env.VITE_ATLAS_SHELL ? appWords('add.tourOnlineInside') : 'Create a world that lives on onlyworlds.com as well as in this browser. Yours to use after the tour.'), { locked: true })}
        ${addIconButton('link-api', 'link', 'Bring in a world you already keep on onlyworlds.com. Yours to use after the tour.', { locked: true })}
        ${addIconButton('view-api', 'visibility', 'Open someone else\'s world with a read key, look but do not touch. Yours to use after the tour.', { locked: true })}
        </div>
        <button type="button" class="atlas-worlds-add-btn atlas-tour-locked" aria-disabled="true" title="Every way to add a world. Yours to use after the tour.">
          <span class="material-symbols-outlined" aria-hidden="true">add</span>Add a world
        </button>
      `;
      if (headerUnchanged(`tour|${html}`)) return;
      header.innerHTML = html;
      header.querySelector<HTMLButtonElement>('[data-action="create-local"]')
        ?.addEventListener('click', () => {
          void import('../tour/tour-engine').then(async (engine) => {
            new CreateWorldModal(toasts, undefined, {
              lockedName: 'Hyperion',
              hint: '',
              overrideCreate: async () => { await engine.createWorldFromTour(); },
            }).open();
          });
        });
      return;
    } else {
      // No atlas root (recoverable or first-launch): the sidebar header has
      // no actions. The welcome panel in the middle pane is the single CTA
      // for both "+ Set up atlas folder" and "↻ Recover atlas folder."
      // Titus's read: the sidebar's lone single-glyph button felt
      // orphaned against the column of compound-icon create buttons that
      // appear when a root IS set. Dropping it removes the visual mismatch
      // and consolidates the first-launch path to one place.
      if (headerUnchanged('empty')) return;
      header.innerHTML = '';
    }
    const createBtn = header.querySelector<HTMLButtonElement>('[data-action="create-local"]');
    const newApiBtn = header.querySelector<HTMLButtonElement>('[data-action="new-api"]');
    const linkBtn = header.querySelector<HTMLButtonElement>('[data-action="link-api"]');
    const viewBtn = header.querySelector<HTMLButtonElement>('[data-action="view-api"]');
    const openFolderBtn = header.querySelector<HTMLButtonElement>('[data-action="open-folder"]');
    // One runner for the icon row, the chooser and Ctrl+K (in
    // setup/world-doors.ts): the four that make a world folder ask for the
    // home folder first when there is none; open-folder opens a world in
    // place, or recognises a folder that keeps worlds.
    for (const btn of [createBtn, newApiBtn, linkBtn, viewBtn, openFolderBtn]) {
      const action = btn?.getAttribute('data-action') as AddWorldAction | null;
      if (btn && action) btn.addEventListener('click', () => { void runAddWorldAction(action, toasts); });
    }
    header.querySelector<HTMLButtonElement>('[data-action="add-world"]')
      ?.addEventListener('click', () => openAddWorldChooser(toasts));

    // Hover trail: hovering a create button paints its explanation
    // into the grounded welcome's detail zone. The welcome panel listens for
    // this event; when it isn't mounted the dispatch is a no-op.
    const dispatchHover = (path: string | null): void => {
      window.dispatchEvent(new CustomEvent('atlas:worlds-path-hover', { detail: { path } }));
    };
    // Focus teaches too: a keyboard user tabbing the row gets the same
    // trail — and open-folder joins the loop, which had NO teaching on any
    // input path (its DETAILS entry lives with the welcome panel's map).
    const addWorldBtn = header.querySelector<HTMLButtonElement>('[data-action="add-world"]');
    for (const btn of [createBtn, newApiBtn, linkBtn, viewBtn, openFolderBtn, addWorldBtn]) {
      if (!btn) continue;
      const path = btn.getAttribute('data-action');
      btn.addEventListener('mouseenter', () => dispatchHover(path));
      btn.addEventListener('mouseleave', () => dispatchHover(null));
      btn.addEventListener('focus', () => dispatchHover(path));
      btn.addEventListener('blur', () => dispatchHover(null));
    }

    // ZERO WORLDS: the create action is highlighted for as long as the state
    // lasts (Titus). This used to be a one-time tag dismissed FOREVER
    // on first hover — so a user who set up a folder, brushed the button with
    // the cursor and came back the next day found an unexplained row of five
    // icons and the largest pane on screen saying only "your folder is ready".
    // The state it teaches ("you have nowhere to put anything yet") does not
    // expire on hover, so neither should the signal.
    //
    // The floating "start here" tag KEEPS its one-time behaviour — a label that
    // reappears every session reads as nagging. The persistent half is the
    // quiet highlight on the button; the loud half still fires once.
    // With the icon row hidden in Settings, the signal goes on "add a world".
    const startBtn = createBtn ?? addWorldBtn;
    if (root && nothingYet(getState().registry) && startBtn) {
      startBtn.classList.add('atlas-tour-target');
      if (!localStorage.getItem(TOUR_CREATE_SEEN_KEY)) {
        const tag = document.createElement('span');
        tag.className = 'atlas-tour-tag';
        tag.textContent = 'Start here';
        header.appendChild(tag);
        startBtn.addEventListener('mouseenter', () => {
          localStorage.setItem(TOUR_CREATE_SEEN_KEY, '1');
          tag.remove();
        }, { once: true });
      }
    }
    // Setup/recover-atlas buttons moved exclusively to the welcome panel.
    // The sidebar no longer renders them; their handlers
    // were dropped along with the markup.
  }

  // List body
  const listEl = document.createElement('div');
  listEl.className = 'atlas-list';
  content.appendChild(listEl);

  // "On OnlyWorlds" — account worlds not yet on disk (account mode).
  // Renders only when signed in; local rows above never wait on it.
  const remoteEl = document.createElement('div');
  remoteEl.className = 'atlas-remote-worlds';
  content.appendChild(remoteEl);

  remoteEl.addEventListener('click', async (e) => {
    const target = e.target as HTMLElement;
    if (handleSignInEndedClick(target, toasts)) return;
    const refreshBtn = target.closest<HTMLElement>('[data-role="remote-refresh"]');
    if (refreshBtn) {
      refreshAccountWorlds(true);
      return;
    }
    const row = target.closest<HTMLElement>('[data-remote-world-id]');
    if (!row) return;
    const worldId = row.getAttribute('data-remote-world-id')!;
    const remote = remoteAccountWorlds().find(r => r.id === worldId);
    if (!remote) return;
    // A shared world opens like an owned one, on a key made for this member (#199).
    await openAccountWorld(remote, toasts);
  });

  // Click delegation — separate the favorite-toggle from the row click.
  installRowKeydownActivation(listEl);
  listEl.addEventListener('click', async (e) => {
    const target = e.target as HTMLElement;
    const heldDownload = target.closest<HTMLElement>('[data-role="held-download"]');
    if (heldDownload) {
      e.stopPropagation();
      const id = heldDownload.getAttribute('data-held-seat-id')!;
      void import('../ui/join-world-modal').then(({ openHeldSeat }) => openHeldSeat(toasts, id));
      return;
    }
    const heldRemove = target.closest<HTMLElement>('[data-role="held-remove"]');
    if (heldRemove) {
      e.stopPropagation();
      void removeHeld(heldRemove.getAttribute('data-held-seat-id')!, toasts);
      return;
    }
    if (target.closest('[data-role="open-file-cleared"]')) {
      // The world's own download restores it under this row (contract §5.2).
      e.stopPropagation();
      void runAddWorldAction('open-file', toasts);
      return;
    }
    const bringDownBtn = target.closest<HTMLElement>('[data-role="bring-down-cleared"]');
    if (bringDownBtn) {
      e.stopPropagation();
      const entry = getState().registry.worlds.find(w => w.id === bringDownBtn.getAttribute('data-world-id'));
      if (!entry?.cleared_at) return;
      void import('../ui/bring-down-again-modal').then(({ BringDownAgainModal }) => new BringDownAgainModal(entry, toasts).open());
      return;
    }
    const removeBtn = target.closest<HTMLElement>('[data-role="remove-cleared"]');
    if (removeBtn) {
      // A world the browser cleared leaves the list only on the user's word
      // (conv. 129); its storage is already gone, so nothing else is removed.
      e.stopPropagation();
      const worldId = removeBtn.getAttribute('data-world-id')!;
      const entry = getState().registry.worlds.find(w => w.id === worldId);
      if (!entry?.cleared_at) return;
      if (import.meta.env.VITE_ATLAS_SHELL) { if (!window.confirm(appWords('rows.removeCleared', { name: entry.name }))) return; } else
      if (!window.confirm(`Remove "${entry.name}" from your list? The browser has already cleared its storage.`)) return;
      // Re-read from storage after the blocking confirm: another tab's
      // Download again could have restored this row with a live key meanwhile
      // (#814 gate G1/G7). getState() is this tab's in-memory copy, stale until
      // the queued storage event is adopted; storedRegistry() reads localStorage
      // fresh. Act only if it is still the cleared row, same key and same folder.
      let stored: ReturnType<typeof storedRegistry> | null = null;
      try { stored = storedRegistry(); } catch { stored = null; }
      const now = (stored ?? getState().registry).worlds.find(w => w.id === worldId);
      if (!now?.cleared_at || now.api?.api_key !== entry.api?.api_key || now.folder?.folder_name !== entry.folder?.folder_name) { renderAll(); return; }
      // Remove the row first (its storage is already gone), then take the key
      // back only if that save landed (T3).
      const next = deleteWorldEntry(stored ?? getState().registry, worldId);
      if (!saveRegistry(next)) { renderAll(); return; }
      patchSlice('registry', next);
      await takeBackMintedKey(now);
      return;
    }
    const favBtn = target.closest<HTMLElement>('[data-role="fav-toggle"]');
    if (favBtn) {
      e.stopPropagation();
      const worldId = favBtn.getAttribute('data-world-id')!;
      const reg = getState().registry;
      const entry = reg.worlds.find(w => w.id === worldId);
      if (!entry) return;
      const next = setFavorite(reg, worldId, !entry.favorite);
      saveRegistry(next);
      patchSlice('registry', next);
      return;
    }
    const pauseBtn = target.closest<HTMLElement>('[data-role="toggle-paused"]');
    if (pauseBtn) {
      e.stopPropagation();
      const worldId = pauseBtn.getAttribute('data-world-id')!;
      const reg = getState().registry;
      const entry = reg.worlds.find(w => w.id === worldId);
      if (!entry) return;
      const next = setWorldPaused(reg, worldId, !entry.sync_paused);
      saveRegistry(next);
      patchSlice('registry', next);
      // Active world's engine follows the EFFECTIVE pause, so resuming here
      // does not override Pause all.
      const stillPaused = effectiveSyncPaused(next.worlds.find(w => w.id === worldId), next);
      if (worldId === getCurrentSyncWorldId()) {
        const engine = getCurrentSyncEngine();
        if (engine) {
          if (stillPaused) engine.pause('manual');
          // A refused key or PIN stays refused: nothing is sent, and the toggle says what stops sync.
          else if (engine.resume() === false) { toasts.error(refusedEngineLine() ?? 'Sync stays stopped.'); return; }
        }
      }
      toasts.info(!entry.sync_paused
        ? 'Sync paused for this world'
        : stillPaused ? 'This world can sync again, but Pause all sync is still on'
        : resumeWaitLine(getState().registry.worlds.find(w => w.id === entry.id), getState().registry) ?? 'Sync resumed');
      return;
    }
    const refreshBtn = target.closest<HTMLElement>('[data-role="refresh-world"]');
    if (refreshBtn) {
      e.stopPropagation();
      const worldId = refreshBtn.getAttribute('data-world-id')!;
      // If the world isn't active yet, activate it first; refresh fires after.
      if (worldId !== getCurrentSyncWorldId()) {
        const ok = await activateWorld(worldId, toasts);
        if (!ok) return;
      }
      try {
        const result = await pullNowAndRefresh();
        if (!result) { surfaceSyncUnavailable(toasts); return; }
        // pullNowAndRefresh says what came down (the counts, or the conflicts'
        // own toasts): only the nothing-came case is said here.
        if (upToDate(result)) toasts.success('Already up to date');
      } catch (err) {
        console.warn('[worlds-sidebar] refresh failed:', err);
        showProblem(err, {
          doing: 'refreshing from OnlyWorlds', savedLocally: true, worldId, toasts,
          retry: () => {
            if (worldId !== getCurrentSyncWorldId()) return;
            void pullNowAndRefresh().catch(e2 => showProblem(e2, { doing: 'refreshing from OnlyWorlds', savedLocally: true, worldId, toasts }));
          },
        });
      }
      return;
    }
    if (pressWhereKept(target, toasts)) return;
    const row = target.closest<HTMLElement>('[data-world-id]');
    if (!row) return;
    const worldId = row.getAttribute('data-world-id')!;
    await activateWorld(worldId, toasts);
  });

  function render(): void {
    renderHeader();
    const state = getState();
    const route = parseHash(window.location.hash);
    const activeId = state.active?.worldId;
    // During the tour the list shows the TOUR's world and nothing else. On a
    // first launch this was free (the registry was empty), which is why the
    // filter never existed; on a replay the user's real worlds are sitting
    // there, and the tour would narrate "your world" over a list of them.
    const worlds = isTouring()
      ? state.registry.worlds.filter(w => w.demo === true)
      : state.registry.worlds;
    // Held seats draw in every branch, the empty one too.
    const held = isTouring() ? '' : heldSeats(state.registry).map(renderHeldRow).join('');

    if (worlds.length === 0) {
      // Silent in both pre-root and zero-worlds states: pre-root the
      // landing is the one voice; with a root, the tour tag + hover details
      // teach — a narration line under them was redundant.
      setHtml(listEl, held);
      return;
    }

    // Favorites first, then alphabetical.
    const sorted = [...worlds].sort((a, b) => {
      const fa = a.favorite ? 1 : 0;
      const fb = b.favorite ? 1 : 0;
      if (fa !== fb) return fb - fa;
      return (a.name ?? '').localeCompare(b.name ?? '');
    });
    const globalPaused = !!state.registry.sync_pause_all;
    const sharedCopyNames = copyNamesShared(sorted);
    setHtml(listEl, sorted
      .map(w => renderRow(w, w.id === activeId, route.mode === 'settings' && w.id === activeId, globalPaused,
        !!w.copy_of && sharedCopyNames.has((w.name ?? '').trim().toLowerCase()), w.id === state.waitingDrive))
      .join('') + held);
  }

  function renderRemote(): void {
    const state = getState();
    const token = state.registry.account_token;
    if (!token && isAtlasGrounded(state) && signInEndedMark(state.registry)) {
      // A sign-in that ended (2026-12-05, R2): its mark says so here, with the way back.
      setHtml(remoteEl, `
        <div class="atlas-remote-head"><span>On OnlyWorlds</span></div>
        ${signInEndedHtml('atlas-remote-error')}
      `);
      return;
    }
    if (!token || !isAtlasGrounded(state)) {
      setHtml(remoteEl, '');
      return;
    }
    // R6: render-path fetch trigger — token-identity-guarded no-op when the
    // current token's list is already fetched or in flight. Covers mount AND
    // the sign-in-from-Settings transition without a remount.
    refreshAccountWorlds();
    const aw = state.accountWorlds;
    const rows = remoteAccountWorlds();
    if (aw.status === 'error' && rows.length === 0) {
      setHtml(remoteEl, `
        <div class="atlas-remote-head">
          <span>On OnlyWorlds</span>
          <button type="button" class="atlas-icon-btn-sm" data-role="remote-refresh" title="Retry">
            <span class="material-symbols-outlined">refresh</span>
          </button>
        </div>
        <div class="atlas-remote-error">${escapeText(aw.error ?? 'Could not reach OnlyWorlds')}</div>
      `);
      return;
    }
    if (rows.length === 0) {
      // Nothing remote-only (or still loading a first fetch) — stay quiet.
      setHtml(remoteEl, aw.status === 'loading'
        ? '<div class="atlas-remote-head"><span>On OnlyWorlds</span><span class="atlas-remote-loading">…</span></div>'
        : '');
      return;
    }
    const items = rows.map(r => {
      const opening = aw.opening === r.id;
      const roleChip = r.role === 'collaborator'
        ? '<span class="atlas-world-state-chip">shared</span>'
        : '';
      return `
        <div class="atlas-row atlas-remote-row ${opening ? 'is-opening' : ''}" data-remote-world-id="${escapeAttr(r.id)}" role="button" tabindex="0"
             title="${r.role === 'collaborator' ? 'Shared with you. ' : ''}${(hasFolderMode() && getState().atlasRoot) ? 'Open: download this world into your OnlyWorlds folder' : (import.meta.env.VITE_ATLAS_SHELL ? appWords('rows.downloadInside') : 'Open: download this world into this browser')}">
          <span class="material-symbols-outlined">${opening ? 'downloading' : 'cloud'}</span>
          <span class="atlas-row-main">${escapeText(r.name)}</span>
          ${roleChip}
          ${opening ? '<span class="atlas-remote-loading">opening…</span>' : ''}
        </div>
      `;
    }).join('');
    setHtml(remoteEl, `
      <div class="atlas-remote-head">
        <span>On OnlyWorlds</span>
        <button type="button" class="atlas-icon-btn-sm" data-role="remote-refresh" title="Refresh list">
          <span class="material-symbols-outlined">refresh</span>
        </button>
      </div>
      ${items}
    `);
  }

  // Its rows read the world list as a press lands, so none is rebuilt under one (conv. 146).
  const rows = holdRows(content, renderAll);
  function renderAll(): void {
    if (rows.held()) return;
    render();
    renderRemote();
  }

  const unsubState = subscribe(renderAll);
  const unsubHash = onHashChange(renderAll);
  renderAll();
  return () => { unsubState(); unsubHash(); rows.stop(); };
}

/**
 * One "+target" icon button of the add-a-world row. `title` explains it on
 * hover; `aria-label` names it in the chooser's words; the two glyphs are
 * hidden from assistive tech. A tour-locked button carries no `data-action`
 * (nothing may wire it while the tour runs).
 */
function addIconButton(
  action: AddWorldAction,
  glyph: string,
  title: string,
  opts: { locked?: boolean; pulse?: boolean } = {},
): string {
  const cls = ['atlas-create-icon-btn', 'atlas-header-add-glyph', opts.pulse ? 'atlas-create-pulse' : '', opts.locked ? 'atlas-tour-locked' : '']
    .filter(Boolean).join(' ');
  const wiring = opts.locked ? 'aria-disabled="true"' : `data-action="${action}"`;
  return `<button type="button" class="${cls}" ${wiring} title="${escapeAttr(title)}" aria-label="${escapeAttr(addWorldLabel(action))}">
          <span class="material-symbols-outlined atlas-add-glyph-plus" aria-hidden="true">add</span>
          <span class="material-symbols-outlined atlas-add-glyph-main" aria-hidden="true">${glyph}</span>
        </button>`;
}

/** The chip's words for a linked world waiting on the account PIN (1.125.0). */
export const PIN_WAITS_CHIP_TITLE = 'Does not save to OnlyWorlds yet. Add your account PIN to save it there.';

/** One world's row (exported for the not-online readers' unit, 1.125.0). */
export function renderRow(world: WorldRegistryEntry, active: boolean, _settingsActive: boolean, globalPaused: boolean, copyWithDay = false, opening = false): string {
  // `cloud_off` (strike-through cloud) when this world is paused — either by
  // its own toggle or by the global "pause all sync" master switch. Local-only
  // worlds always render `folder` regardless of pause state (no sync to pause).
  const isPaused = world.state === 'api-linked' && (!!world.sync_paused || globalPaused);
  // View-only worlds (read-key link): the EYE is the identity — the row
  // says at a glance this world is someone else's, read-not-write.
  const viewOnly = world.state === 'api-linked' && !!world.api?.read_only;
  // A world in this browser's storage carries its own glyph (conv. 129);
  // one the browser cleared says so in the row, never "folder".
  const inBrowser = isBrowserWorld(world);
  const cleared = inBrowser && !!world.cleared_at && world.demo !== true;
  // A view-only copy (conv. 177): the eye, and a chip, so two rows of one name say which is the world
  // and which the copy; the chip says its day only where two copies share a name (`copyNamesShared`).
  const copy = world.copy_of;
  // Linked, and waiting on the account PIN (1.125.0): nothing saves to OnlyWorlds yet, so the row shows where
  // its changes are kept and a chip that says so; its sync controls stay (they are keyed to the link).
  const pinWaits = waitsOnPin(world, getState().registry);
  // A seat that lost its secret waits on that secret, never the account PIN: a seat's words, no Add PIN.
  const seatWaits = pinWaits && !!world.api?.seat;
  const waitsTitle = seatWaits ? SEAT_SECRET_MISSING_LINE : PIN_WAITS_CHIP_TITLE;
  const stateIcon = cleared ? 'browser_not_supported'
    : viewOnly || copy ? 'visibility'
    : world.state === 'api-linked' && !pinWaits
      ? (isPaused ? 'cloud_off' : 'cloud')
      : inBrowser ? 'web' : 'folder';
  const stateChip = cleared
    ? (import.meta.env.VITE_ATLAS_SHELL ? `<span class="atlas-world-state-chip cleared" title="${appWords('rows.clearedChip')}">cleared</span>` : '<span class="atlas-world-state-chip cleared" title="Cleared by this browser">cleared</span>')
    : isMemoryWorld(world)
    ? `<span class="atlas-world-state-chip view-only" title="${escapeAttr(MEMORY_WORLD_LINE)}">view</span>`
    : copy
    ? `<span class="atlas-world-state-chip view-only" title="${escapeAttr(copyLine(world.name, copy, false))}">${escapeText(copyChip(copy, copyWithDay))}</span>`
    : viewOnly
    ? '<span class="atlas-world-state-chip view-only">view</span>'
    : pinWaits
    ? `<span class="atlas-world-state-chip pin-waits" title="${escapeAttr(waitsTitle)}">${seatWaits ? 'not syncing' : 'no PIN'}</span>`
    : world.state === 'api-linked'
      ? '<span class="atlas-world-state-chip api-linked">online</span>'
      : '';
  const favIcon = world.favorite ? 'star' : 'star_border';
  const favCls = world.favorite ? 'is-fav' : '';
  const cls = ['atlas-row', active ? 'selected' : ''].filter(Boolean).join(' ');
  // Hover-reveal sync controls only for api-linked worlds. The dedicated
  // refresh button is gone: the CLOUD state icon is the refresh action now
  // (Titus, 2026-07-10) — one icon fewer, same reach.
  // A cleared row has nothing to sync: no pause, no refresh.
  const syncActions = world.state === 'api-linked' && !cleared
    ? `
        <button type="button" class="atlas-icon-btn-sm sync-action-btn ${world.sync_paused ? 'is-paused' : ''}" data-role="toggle-paused" data-world-id="${escapeAttr(world.id)}" title="${world.sync_paused ? 'Resume sync' : 'Pause sync (this world)'}">
          <span class="material-symbols-outlined">${world.sync_paused ? 'play_arrow' : 'pause'}</span>
        </button>`
    : '';
  const pathHint = cleared
    ? (import.meta.env.VITE_ATLAS_SHELL ? appWords('rows.clearedHint') : 'Cleared by this browser: its storage for this world is gone.')
    : inBrowser ? (import.meta.env.VITE_ATLAS_SHELL ? appWords('rows.keptInside') : 'Stored in this browser') : world.folder?.last_path_hint ?? '';
  // A linked world comes back from onlyworlds.com under this row (contract §3.3).
  const bringDown = cleared && world.api?.api_key
    ? `<button type="button" class="atlas-icon-btn-sm" data-role="bring-down-cleared" data-world-id="${escapeAttr(world.id)}" title="Download it again from onlyworlds.com" aria-label="Download it again">
          <span class="material-symbols-outlined" aria-hidden="true">cloud_download</span>
        </button>`
    : '';
  const removeCleared = cleared
    ? `${bringDown}<button type="button" class="atlas-icon-btn-sm" data-role="open-file-cleared" title="Open a world file: a download of this world brings it back" aria-label="Open a world file">
          <span class="material-symbols-outlined" aria-hidden="true">file_open</span>
        </button>
        <button type="button" class="atlas-icon-btn-sm" data-role="remove-cleared" data-world-id="${escapeAttr(world.id)}" title="Remove from the list" aria-label="Remove from the list">
          <span class="material-symbols-outlined" aria-hidden="true">close</span>
        </button>`
    : '';
  const stateIconHtml = world.state === 'api-linked' && !cleared
    ? `<button type="button" class="atlas-world-cloud-btn" data-role="refresh-world" data-world-id="${escapeAttr(world.id)}" title="${pinWaits ? escapeAttr(waitsTitle) : 'Refresh from OnlyWorlds'}">
        <span class="material-symbols-outlined">${stateIcon}</span>
      </button>`
    : `<span class="material-symbols-outlined"${pathHint ? ` title="${escapeAttr(pathHint)}"` : ''}>${stateIcon}</span>`;
  // Not while it is being opened: its drive may be asking for leave.
  const where = opening ? null : whereKeptNow(world);
  return `
    <div class="${cls}" data-world-id="${escapeAttr(world.id)}"${pathHint ? ` title="${escapeAttr(pathHint)}"` : ''}>
      ${stateIconHtml}
      <span class="atlas-world-row-text">
        <button type="button" class="atlas-row-main atlas-world-row-open" data-role="open-world"${active ? ' aria-current="true"' : ''}>${escapeText(world.name)}</button>
        ${where ? `<span class="atlas-where">${whereKeptHtml(where, world.id)}</span>` : ''}
      </span>
      ${opening ? '<span class="atlas-remote-loading">opening…</span>' : ''}${stateChip}
      <span class="atlas-inline-actions">${syncActions}${removeCleared}
        ${isMemoryWorld(world) ? '' : `<button type="button" class="atlas-icon-btn-sm fav-btn ${favCls}" data-role="fav-toggle" data-world-id="${escapeAttr(world.id)}" title="${world.favorite ? 'Unfavorite' : 'Favorite'}">
          <span class="material-symbols-outlined">${favIcon}</span>
        </button>`}
      </span>
    </div>
  `;
}

/**
 * No world and no held seat: only then does the start-here signal show. A
 * held seat is a world waiting to come down, and the tag sat over its row
 * (1.91.0's live walk).
 */
function nothingYet(reg: WorldsRegistry): boolean {
  return reg.worlds.length === 0 && heldSeats(reg).length === 0;
}

/**
 * Remove a held seat on the person's word (rule 3): never while a download of
 * it runs in any tab. The seat stays on onlyworlds.com.
 */
async function removeHeld(worldId: string, toasts: ToastManager): Promise<void> {
  const h = heldSeat(worldId);
  if (!h) return;
  const name = h.world_name || 'Untitled world';
  if (await heldSeatBusy(worldId)) {
    toasts.info(`${name} is downloading now. Remove it after the download ends, or cancel the download first.`);
    return;
  }
  if (!window.confirm(`Remove "${name}" from your list? It was never downloaded.`)) return;
  // Asked again: a download may have started while the question waited.
  if (await heldSeatBusy(worldId)) {
    toasts.info(`${name} is downloading now. Remove it after the download ends, or cancel the download first.`);
    return;
  }
  dropHeldSeat(worldId);
  toasts.info(h.kind === 'player'
    ? `${name} is removed from your list. The seat its link made is unused: the world's owner can remove it on onlyworlds.com, under Members.`
    : `${name} is removed from your list. The seat its link made is unused: remove it on onlyworlds.com, ${SEAT_REMOVE_WHERE}.`, 12_000);
}

/**
 * A seat a link left held: its own row kind, below the
 * worlds. Not a world: no activation, no settings, no counts, and no
 * `data-world-id` anywhere in it, so the list's open
 * handler never reads it as a world. The name downloads; the cross removes.
 */
function renderHeldRow(h: HeldSeat): string {
  const name = h.world_name || 'Untitled world';
  const said = h.kind === 'player' && h.character?.name
    ? `Not downloaded yet, as ${h.character.name}. Download it when you want it.`
    : 'Not downloaded yet. Download it when you want it.';
  return `
    <div class="atlas-row atlas-held-row" data-held-seat="${escapeAttr(h.world_id)}" title="${escapeAttr(said)}">
      <span class="material-symbols-outlined" aria-hidden="true">cloud_download</span>
      <span class="atlas-held-text">
        <button type="button" class="atlas-row-main atlas-world-row-open" data-role="held-download" data-held-seat-id="${escapeAttr(h.world_id)}" aria-label="${escapeAttr(`Download ${name}. ${said}`)}">${escapeText(name)}</button>
        <span class="atlas-held-said" aria-hidden="true">Not downloaded yet</span>
      </span>
      <span class="atlas-inline-actions">
        <button type="button" class="atlas-icon-btn-sm" data-role="held-remove" data-held-seat-id="${escapeAttr(h.world_id)}" title="Remove from the list" aria-label="Remove ${escapeAttr(name)} from the list">
          <span class="material-symbols-outlined" aria-hidden="true">close</span>
        </button>
      </span>
    </div>
  `;
}

export interface ActivateWorldOpts {
  /** No toasts on failure paths. Useful for silent boot-time auto-activation. */
  silent?: boolean;
  /**
   * No "Finished giving N elements new ids" when the open finishes a re-key:
   * the caller says its own outcome (the tour keep's K0: one "yours now", no
   * id jargon, contract §7.3).
   */
  quietRekey?: boolean;
  /** Keep `selectedElementId` as-is (so a URL like /element/<eid> survives activation). Default false. */
  preserveSelection?: boolean;
  /**
   * `request` (default) calls `requestPermission` — needs a user gesture, throws/returns false otherwise.
   * `query` calls `queryPermission` only — silent, used at boot when no gesture is available.
   */
  permissionMode?: 'request' | 'query';
  /**
   * With `silent`: a world held by a live Atlas page is still said, with no
   * take-over offered, and so is a folder that cannot be reached (the open
   * from the address at startup, which would otherwise leave "No world open."
   * with no word).
   */
  sayLockHeld?: boolean;
  /** Called when the world's folder could not be reached or its files not listed, so it was closed again: it may open on the next try. */
  onUnread?: () => void;
  /** Called when the open gave way before it began (another world was picked, or opened, meanwhile, or its drive answered late and it is offered): nothing is wrong with this one. */
  onPassed?: () => void;
}

/** A read the browser broke off is a failure here, never the person's own cancel, which is said to no one. */
function readProblem(err: unknown): unknown {
  return (err as { name?: unknown } | null)?.name === 'AbortError' ? new DOMException('the read was broken off', 'InvalidStateError') : err;
}

/** Said at startup when the world's own make-and-move lock is busy: another page has it, or moves it, and a move cannot be taken over. */
export function stayedClosedWhileBusy(name: string): string {
  return import.meta.env.VITE_ATLAS_SHELL ? appWords('lock.busyInside', { name }) : `"${name}" stayed closed here. Another Atlas tab may still have it open, or be moving it. Open it again here once that tab is done.`;
}

/** Said while the open asks whether another tab still holds the world, once that ask has lasted a second. */
export function checkingOtherTabLine(name: string): string {
  return import.meta.env.VITE_ATLAS_SHELL ? appWords('lock.checking', { name }) : `Checking whether another tab has "${name}" open…`;
}
/** How long the ask runs unsaid: a quick answer (most opens) shows nothing. */
export const CHECKING_OTHER_TAB_AFTER_MS = 1_000;
let checkingSeq = 0;

/**
 * The checking line of one open: `start` (the store's first ask) arms it, it shows after
 * CHECKING_OTHER_TAB_AFTER_MS, and `end` (the open settled, either way) takes it down. Sticky: a
 * toast with no actions is otherwise timed, and a duration of 0 took it down within a moment. Each
 * open has its own key, so one open's end never takes down another open's line.
 */
function checkingOtherTab(name: string, toasts: ToastManager): { start: () => void; end: () => void } {
  const key = `checking-other-tab:${++checkingSeq}`;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let shown = false;
  return {
    start: () => {
      if (timer || shown) return;
      timer = setTimeout(() => {
        timer = null;
        shown = true;
        toasts.show(checkingOtherTabLine(name), 'info', 0, { dedupeKey: key, sticky: true });
      }, CHECKING_OTHER_TAB_AFTER_MS);
    },
    end: () => {
      if (timer) clearTimeout(timer);
      timer = null;
      if (shown) toasts.dismiss(key);
      shown = false;
    },
  };
}

/**
 * Said when a held world stays closed: true for a live second page, a page
 * in another browser or on another computer sharing the folder, and a page
 * the browser still keeps after it was left.
 */
export function stayedClosedHere(name: string): string {
  return import.meta.env.VITE_ATLAS_SHELL ? appWords('lock.stayedClosed', { name }) : `"${name}" stayed closed here. Another Atlas tab may still have it open. Close that tab and open the world again here, or open it again and choose to take it over.`;
}

// A name is said in quotes; a world with none is said plainly, never a phrase in quotes as if it were its name.
// The list's entry is read as stored, so a name that is no text counts as none.
const worldYouWereOn = (name: string | undefined): string => (typeof name === 'string' && name.trim() ? `"${name}"` : 'The world you were on');
/** Said when that world could not be taken back though nobody else is known to have it. */
const closedHere = (name: string | undefined): string => `${worldYouWereOn(name)} was closed here. Open it again to go on.`;
/** Said when another tab took the world this tab was on while a different world failed to open here. */
export function openElsewhereNow(name: string | undefined): string {
  const world = worldYouWereOn(name);
  return import.meta.env.VITE_ATLAS_SHELL ? appWords('lock.closedHere', { world }) : `${world} was closed here: another Atlas tab may have it open now. Open it again to take it back.`;
}

/**
 * Activate (or re-activate) a world by id: recall its FS handle from the vault,
 * re-grant write permission, open the FolderStore, push state. Also primes the
 * `data.elements` cache from the newly-opened folder.
 *
 * Returns true on success. Returns false silently if the silent/query path
 * couldn't acquire permission — caller decides what to surface.
 *
 * Navigation behavior on success:
 * - If the current URL already names this world (e.g. user reloaded into a deep
 *   `/element/<eid>` URL), the URL is preserved and a hashchange is fired so
 *   subscribers re-resolve.
 * - Otherwise, navigates to `elementsHash(worldId)` for legacy parity (clicking
 *   a world drops the user into elements mode, not the welcome panel).
 */
// Concurrent activations interleave on the SHARED active store: the second
// call's `prior.close()` closes the first call's just-opened store mid-flight,
// its `listElements` throws "FsFolderStore not open", and the catch primes
// `elements: []` — the "world opens empty sometimes" race (boot-path
// activation overlapping an early sidebar click, or a double-click). All
// activations serialize through this chain; a queued request that has been
// superseded by a newer click is skipped instead of run.
// Serialization moved to core/activation-chain.ts (2026-07-13):
// ONE chain now covers activations AND link/download flows, so a mid-flight
// initial download can't be closed by a world click racing beside it.

/** What an open leaves for its caller's catch: the way back to the prior world, and a store it opened. */
interface OpenExits {
  giveBack?: () => Promise<void>;
  opened?: FsFolderStore;
}

/** A press on a line about a world that did not open. Its address still named (the start's), the element or room in it opens too. */
function openAgain(worldId: string, toasts: ToastManager): void {
  const preserveSelection = getState().active === null && parseHash(window.location.hash).worldId === worldId;
  void activateWorld(worldId, toasts, { preserveSelection });
}

export async function activateWorld(
  worldId: string,
  toasts: ToastManager,
  opts: ActivateWorldOpts = {}
): Promise<boolean> {
  // Read as the open is asked for, before it waits its turn on the chain (the
  // boot's open waits for the reconciliation): where the boot's open started.
  const startHash = window.location.hash;
  if (!opts.silent) untellFolder(worldId); // pressed again: what was said of its folder is asked anew
  // The app asks a folder's drive first, before the open takes its turn: one that never answers then keeps no
  // other world shut, and the world somebody is in stays as it is (core/drive-first.ts).
  let drive: DriveWait | undefined;
  // The world somebody is in is asked too while another one opens: it is being left.
  const asked = import.meta.env.VITE_ATLAS_SHELL && (getState().active?.worldId !== worldId || pickPending())
    ? getState().registry.worlds.find(w => w.id === worldId && !isBrowserWorld(w)) : undefined;
  const first = asked && ((): Promise<boolean> => {
    drive = waitForDrive(asked, toasts, () => openAgain(worldId, toasts), (err, late) => {
      console.warn('[atlas] the pressed world gave no answer:', err); // raw-error-ok: a console record
      opts.onUnread?.();
      // A line has said that the drive is waited for, so its end is said too, in a silent open as well.
      if (opts.silent && !opts.sayLockHeld && !late) return;
      if (isUnreachableError(err)) sayFolderAway(asked, 'unreachable', toasts, () => openAgain(worldId, toasts));
      else showProblem(err, { doing: 'opening this world', worldId, toasts, alwaysRetry: true, retry: () => openAgain(worldId, toasts) });
    });
    return drive.ready.then(as => { if (as === 'passed') opts.onPassed?.(); return as === 'go'; });
  });
  return enqueueActivation(async (gen) => {
    const wanted = drive?.begin() ?? true;
    if (gen !== currentActivationGen() || !wanted) { opts.onPassed?.(); return false; } // superseded while queued
    // Watchdog: an activation that WEDGES (observed 2026-07-10 on OPFS after
    // rapid reloads — a first listElements that never resolves, suspected
    // stale OPFS write-lock held by the bfcached previous document) would
    // otherwise show "Opening world…" forever with no explanation. Honest
    // guidance beats silence; the hang itself is banked for forensics.
    const watchdog = setTimeout(() => {
      if (getState().data.loading) {
        toasts.info(import.meta.env.VITE_ATLAS_SHELL ? appWords('open.slow') : 'This world is taking unusually long to open. A reload usually clears it.');
      }
    }, 15_000);
    // The open's own way back to the prior world, set once it has begun to leave it (1.125.9).
    const exits: OpenExits = {};
    try {
      const open = await doActivateWorld(worldId, toasts, opts, gen, startHash, exits);
      if (open) noteOpened(worldId, getState().data.elements);
      return open;
    } catch (err) {
      // Whatever escaped, the prior world is given back as a failed pick gives it (a no-op once the new
      // world's store is the active one).
      if (exits.opened && exits.opened !== getActiveStore()) await exits.opened.close().catch(() => {});
      await exits.giveBack?.().catch(() => {});
      // An open never rejects (conv. 142): a toast's Open it, a
      // retry and a row click fire this and forget it, so whatever escapes the
      // open's own catches is said here, as what it was doing, never as
      // background work. Silent opens (boot's auto-activate) only log.
      console.warn('[atlas] opening a world failed:', err);
      if (!opts.silent) showProblem(err, { doing: 'opening this world', worldId, toasts, retry: () => { void activateWorld(worldId, toasts); } });
      return false;
    } finally {
      clearTimeout(watchdog);
      // Whatever path activation took (success primes, failures return
      // early), the loading flag must not outlive the attempt — a stuck
      // flag would show "Opening world…" forever.
      const d = getState().data;
      if (d.loading) patchSlice('data', { ...d, loading: false });
    }
  }, first);
}

async function doActivateWorld(
  worldId: string,
  toasts: ToastManager,
  opts: ActivateWorldOpts,
  gen: number,
  startHash: string,
  exits: OpenExits = {},
): Promise<boolean> {
  const { silent = false, quietRekey = false, preserveSelection = false, permissionMode = 'request' } = opts;
  const state = getState();
  let entry = state.registry.worlds.find(w => w.id === worldId);
  if (!entry) {
    // A stale link or a world removed in another tab (C2: the id and
    // the word "registry" were the whole message).
    if (!silent) toasts.error(hasFolderMode()
      ? 'That world is no longer in your list. If its folder is still on your drive, use Open a world folder to bring it back.'
      : 'That world is no longer in your list.');
    return false;
  }
  // Already active? Click should still "open" — switch to the right-tab view
  // if we're not already on a meaningful one. Without this, clicking the
  // already-active world from worlds-mode (default landing) appeared to do
  // nothing — Titus flagged this as a regression.
  if (state.active?.worldId === worldId) {
    const route = parseHash(window.location.hash);
    const onRightTab =
      route.mode === 'elements' ||
      route.mode === 'element' ||
      route.mode === 'map' ||
      route.mode === 'timeline';
    if (!onRightTab) {
      // Worlds-mode landing or Settings → switch to the right tab (selected
      // element if any, else elements list).
      navigate(rightTabHashFor(state.active));
    } else {
      // Already on a right-tab route — re-fire hashchange so subscribers can
      // refresh against the (re-clicked) world.
      navigate(window.location.hash);
    }
    return true;
  }

  // INSTANT-FEEL navigation (normal click path only).
  //
  // The slow part of world activation is the FS work below (handle resolve,
  // permission re-grant, store.open, listElements). Pre-fix, navigation
  // happened AFTER all that — the user clicked, the UI froze ~500ms, then
  // suddenly switched. Move the cheap stuff up: clear stale cache + flip the
  // URL synchronously, so the sidebar toggle re-renders against the new
  // world's URL in the same frame as the click. The elements list mounts
  // empty until FS reads complete; the user sees the switch happen
  // immediately and the loading delay bleeds into a brief empty state rather
  // than into a frozen UI.
  //
  // The toggle reads world name from registry+URL (not state.active), so the
  // right-tab label flips correctly before state.active fills in.
  //
  // preserveSelection=true (boot path with a deep URL) skips this: the URL
  // already names the world, we don't want to wipe selection that the URL is
  // about to re-establish.
  // Save what the open rooms still hold for the world being left BEFORE the
  // element cache is emptied below (once, a room whose element vanished
  // dropped its debounced prose). A no-op when nothing is pending.
  if (!preserveSelection) await flushBeforeLeavingWorld();
  const priorHash = window.location.hash;
  // A failed pick gives the world the person was on back as it was (1.125.9). The switch below empties its
  // list and selection at once, so every exit that leaves this world unopened runs this: the prior world
  // read again from its own store (a store parked for the switch taken back first), its selection and
  // lenses as they were, then its address.
  const priorWorldId = getState().active?.worldId ?? null;
  const { selectedElementId, knowledgeLens, mutedTypes, madeBy, hideRoom, proposedOnly } = getState().ui;
  const priorUi = { selectedElementId, knowledgeLens, mutedTypes, madeBy, hideRoom, proposedOnly };
  const priorStore = getActiveStore();
  let priorActive = getState().active;
  // The prior world cannot be given back: it is closed here, its sync detached and its address left. The
  // screen first and the close last, so a world made meanwhile (those doors are off the chain) keeps it.
  const leavePrior = async (): Promise<void> => {
    if (priorWorldId !== null && getCurrentSyncWorldId() === priorWorldId) detachSyncEngine();
    const held = getActiveStore();
    if (held === null || held === priorStore) {
      setActiveStore(null);
      patchSlice('active', null);
      patchSlice('ui', { ...getState().ui, selectedElementId: null });
      if (window.location.hash !== '#/') navigate('#/');
    }
    await priorStore?.close().catch(() => {});
  };
  const goingBackFailed = (err: unknown): void => {
    showProblem(readProblem(err), { doing: 'going back to the world you were in', worldId: priorWorldId!, toasts, alwaysRetry: true, retry: () => { void activateWorld(priorWorldId!, toasts); } });
  };
  // `unread`: the picked world's files could not be read once its store had taken the place, so there is
  // something to give back on the startup path too.
  const giveBack = async (unread = false): Promise<void> => {
    // Only while nothing has taken the prior world's place: its store (or none) still the active one. Once
    // the picked world's store is, a throw after it leaves the person in the picked world, address and all.
    if ((preserveSelection && !unread) || getActiveStore() !== priorStore) return;
    if (priorWorldId && priorWorldId !== worldId && getState().active?.worldId === priorWorldId && priorStore) {
      const parked = takeParkedStore(priorWorldId);
      let lost: { err?: unknown } | null = null;
      if (parked && parked !== priorStore) parkStore(priorWorldId, parked);
      // Its lock taken meanwhile, most likely by another tab (a parked lock is takeable at once), or not to be
      // read (`failed`): it is closed here, its sync detached and its address left, so no
      // edit made here reaches the other tab's files (close removes only a lock that is its own); a click on
      // it opens it the ordinary way, take-over question and all.
      else if (parked && !(await priorStore.unpark(err => { lost = { err }; }))) {
        const newer = getActiveStore() !== priorStore;
        await leavePrior();
        if (newer) return;
        // Its own drive or folder failed, or its lock is gone: said as that, never as another tab that has it.
        const why = lost as { err?: unknown } | null;
        if (why?.err) { goingBackFailed(why.err); return; }
        const name = getState().registry.worlds.find(w => w.id === priorWorldId)?.name;
        toasts.show(why ? closedHere(name) : openElsewhereNow(name), 'info', 8000);
        return;
      }
      patchSlice('ui', { ...getState().ui, ...priorUi });
      try {
        // Not patched: a world made meanwhile took the screen, its address with it.
        if (!patchElementsFrom(priorStore, await priorStore.listElements())) return;
        await loadWorldStyles(priorStore);
      } catch (err) {
        // Never left open on an empty list, which every room reads as a world that holds nothing.
        console.warn('[worlds-sidebar] the prior world could not be read again', err); // raw-error-ok: a console record
        const newer = getActiveStore() !== priorStore;
        await leavePrior();
        if (newer) return;
        goingBackFailed(err);
        return;
      }
    }
    if (window.location.hash !== priorHash) navigate(priorHash);
  };
  exits.giveBack = giveBack;
  // Tabs are GLOBAL across world switches by design (DESIGN_MAPS.md §5).
  // Tabs whose mapId isn't in the active world's elements get
  // the stale visual treatment (darkened, click-to-close) in right-pane.ts.
  if (!preserveSelection) {
    // loading:true — the cache is about to be primed async; empty ≠ loading
    // (the misleading empty-home flash, 2026-07-10).
    patchSlice('data', { elements: [], loading: true, loadingProgress: null });
    resetWorldStyles();
    // knowledgeLens cleared too — it references the OLD world.
    // Muted types are per world.
    patchSlice('ui', { ...getState().ui, selectedElementId: null, knowledgeLens: null, mutedTypes: loadMutedTypes(worldId), madeBy: null, hideRoom: true, proposedOnly: null });
    const currentRoute = parseHash(window.location.hash);
    if (currentRoute.worldId !== worldId) {
      // Room-stable world switch (Titus: "less jumpy"): world-agnostic
      // room KINDS follow to the new world at their landing level; specific
      // entity ids (narrative/entry/page/focus) are world-bound and drop.
      // Element + map routes fall to home. Settings keeps its tab — the
      // original 2026-07-10 precedent this generalizes.
      switch (currentRoute.mode) {
        case 'settings':
          navigate(settingsHash(worldId, currentRoute.settingsTab));
          break;
        case 'writing':
          navigate(writingHash(worldId));
          break;
        case 'knowledge':
          navigate(knowledgeHash(worldId));
          break;
        case 'timeline':
          navigate(timelineHash(worldId));
          break;
        case 'share':
          navigate(shareHash(worldId));
          break;
        case 'import':
          navigate(importHash(worldId));
          break;
        default:
          // element / map / home / anything world-bound → home. (Activation
          // goes home, not /elements; sidebar mode is independent UI
          // state, activation doesn't force a flip.)
          navigate(worldHash(worldId));
      }
    }
  } else {
    patchSlice('data', { ...getState().data, loading: true, loadingProgress: null });
  }

  // The world's directory: derived for a browser world (conv. 129), from the
  // vault for a folder world. A browser world whose directory the browser no
  // longer holds keeps its row (and its link) as "Cleared by this browser";
  // the tour's sandbox is torn down instead, and the tour rebuilds it.
  // A move to a folder a crash interrupted finishes first (contract §4.3):
  // before its commit the browser copy is the world; after it, the stale
  // browser copy goes. A no-op when nothing is pending or it must wait.
  if (entry.move || entry.moved_from) {
    const { recoverBrowserMove } = await import('../setup/browser-world-move');
    await recoverBrowserMove(worldId).catch(err => console.warn('[worlds-sidebar] move recovery waits', err)); // raw-error-ok: a console record
    // The registry may have moved on under it (recovery, or another tab's commit).
    entry = getState().registry.worlds.find(w => w.id === worldId) ?? entry;
  }
  // A world being moved (or made) in any tab holds its Web Lock: opening it
  // now would edit a copy about to be removed (a duplicated
  // tab shares this tab's id, so the lock file alone cannot tell).
  if (isBrowserWorld(entry)) {
    const { ifWorldLockFree } = await import('../core/browser-home');
    const free = await ifWorldLockFree(entry.folder.folder_name, async () => true);
    if (!free.ran) {
      if (!silent) toasts.info(MOVING_IN_ANOTHER_TAB);
      // The open from the address at startup is never left with no word: a
      // page that moves it, makes it, or checks it this moment has it. No
      // take-over is offered: a move cannot be taken over.
      else if (opts.sayLockHeld) toasts.show(stayedClosedWhileBusy(entry.name), 'info', 8000);
      await giveBack();
      return false;
    }
  }
  let resolved: Awaited<ReturnType<typeof worldHandleFor>>;
  try {
    resolved = await worldHandleFor(entry);
  } catch (err) {
    console.warn('[worlds-sidebar] could not reach the world', err);
    if (!silent) showProblem(err, { doing: 'opening this world', worldId, toasts, retry: () => { void activateWorld(worldId, toasts); } });
    await giveBack();
    return false;
  }
  if (resolved.kind === 'gone') {
    settleGoneBrowserWorld(entry, silent, toasts);
    await giveBack();
    return false;
  }
  if (resolved.kind === 'landing' || resolved.kind === 'failed') {
    // Another tab still lands it, or this tab's landing failed and its cleanup runs (#865).
    if (!silent) toasts.info(resolved.kind === 'landing' ? LANDING_IN_ANOTHER_TAB('Open') : LANDING_FAILED_HERE);
    await giveBack();
    return false;
  }
  if (isBrowserWorld(entry) && entry.cleared_at) {
    // Its directory is back (a restore that finished, or a mark made in error).
    const back = unmarkWorldCleared(getState().registry, worldId);
    saveRegistry(back);
    patchSlice('registry', back);
  }
  const handle = resolved.kind === 'ok' ? resolved.handle : null;
  if (!handle) {
    // NEVER advise deletion here. The files are intact on disk — only the
    // browser's handle to them is gone (cleared storage, another profile, a
    // moved folder). "Delete + recreate to recover" (the old wording)
    // pointed at the one action that actually loses the world, while the real
    // one-click fix is the [+folder_open] button in this very header.
    // The toast carries that fix itself: picking the folder again
    // restores this entry's handle (`openWorldFolder` re-stores a missing one).
    if (!silent) {
      toasts.show(
        `Atlas lost access to the folder of "${entry.name}". Your files are safe. Open the folder and pick it again to reconnect${BROWSER_WILL_ASK ? ', and choose Allow when your browser asks' : ''}.`,
        'error', 8000,
        // The fix is a folder pick, which only a folder-mode browser has.
        hasFolderMode() ? { actions: [{ label: 'Open the folder', run: () => runAddWorldAction('open-folder', toasts) }] } : undefined,
      );
    }
    await giveBack();
    return false;
  }
  // Browser storage needs no permission; only a folder on the drive asks.
  const granted = isBrowserWorld(entry)
    ? true
    : permissionMode === 'query'
      ? await queryWritable(handle)
      : await ensureWritable(handle, silent ? undefined : 'world');
  if (!granted) {
    // Worded as a disk-permission problem, whose fix is Allow access:
    // it asks for this world's folder inside the click, then opens it again.
    if (!silent) {
      showProblem(new DOMException('Folder permission was not granted', 'NotAllowedError'), {
        doing: 'opening this world', worldId, toasts,
        retry: () => { void activateWorld(worldId, toasts); },
      });
    }
    await giveBack();
    return false;
  }

  // PARK the prior store instead of closing it (2026-07-19):
  // heartbeat stops, caches + lock stay — switching back revives it without
  // re-walking the folder. Falls back to close when we can't name it.
  const prior = getActiveStore();
  if (prior) {
    const priorWorldId = getState().active?.worldId ?? null;
    if (priorWorldId && priorWorldId !== worldId) parkStore(priorWorldId, prior);
    else await prior.close().catch(() => {});
  }
  // World switch: drop scroll memory so stale element ids from the previous
  // world don't survive into this one.
  resetElementDetailScrollMemory();

  // Revive a parked store when its lock is still ours; a missing/foreign
  // lock means another tab held the world — close and re-open cold.
  let store: FsFolderStore;
  let revived = false;
  // While the claim asks whether another tab holds the world (one ask of up to 2 s, another only when the
  // lock file names a new holder meanwhile), a line says so.
  const checking = checkingOtherTab(entry.name, toasts);
  const parked = takeParkedStore(worldId);
  if (parked) {
    if (await parked.unpark()) {
      store = parked;
      revived = true;
    } else {
      await parked.close().catch(() => {});
      store = new FsFolderStore({ onOtherTabCheck: checking.start, onDisk: filesWhereOf(entry) === 'folder' });
    }
  } else {
    store = new FsFolderStore({ onOtherTabCheck: checking.start, onDisk: filesWhereOf(entry) === 'folder' });
  }
  try {
    if (!revived) {
      // A just-evicted parked store's async close may still be deleting the
      // lock file — opening before it finishes would race our fresh claim.
      await awaitEviction(worldId);
      try {
        await store.open(handle);
      } finally {
        checking.end();
      }
    }
  } catch (err) {
    // A browser world removed between the derive and the open: re-derive.
    // Gone = cleared (the row stays); anything else is a problem. This catch
    // never deletes a browser world's entry.
    if (isBrowserWorld(entry) && isFolderMissing(err)) {
      evictParkedStore(worldId);
      let gone = false;
      try { await deriveBrowserWorldHandle(entry); } catch (e) { gone = isGoneError(e); }
      if (gone) {
        settleGoneBrowserWorld(entry, silent, toasts);
      } else if (!silent) {
        showProblem(err, { doing: 'opening this world', worldId, toasts, retry: () => { void activateWorld(worldId, toasts); } });
      }
      await giveBack();
      return false;
    }
    if (isUnreachableError(err) || isFolderMissing(err)) {
      // The error can come from any one of the ~30 directory calls inside store.open(): the folder itself is
      // asked. Away or not found, the world stays on the list with its folder and its key, silent open or not
      // (setup/folder-away.ts); only the person takes it off.
      const is = isUnreachableError(err) ? 'unreachable' : await whereFolderIs(handle);
      if (is === 'missing' || is === 'unreachable') {
        console.warn(`[worlds-sidebar] the world's folder is ${is}`, err); // raw-error-ok: a console record
        evictParkedStore(worldId);
        opts.onUnread?.(); // Try again needs the row
        if (!silent || opts.sayLockHeld) sayFolderAway(entry, is, toasts, () => openAgain(worldId, toasts));
        await giveBack();
        return false;
      }
      // The folder is there; something inside the open failed. Keep the entry
      // and the handle, and say what we actually know.
      console.error('[worlds-sidebar] open failed but the root directory exists', err);
      evictParkedStore(worldId);
      if (!silent) {
        toasts.error(import.meta.env.VITE_ATLAS_SHELL ? appWords(filesWhereOf(entry) === 'browser' ? 'open.failedInside' : 'open.failedFolder', { name: entry.name }) : `Could not open ${entry.name}. ${filesWhereOf(entry) === 'browser' ? 'Its storage' : 'The folder'} is still there, so nothing was removed. Try again, and check that no other Atlas tab has it open.`);
      }
      await giveBack();
      return false;
    }
    // Another tab is moving this world to a folder: never offered for
    // take-over (1.17, contract §4.4), only said.
    if (err instanceof ELockHeld && err.moving) {
      if (!silent) toasts.info(MOVING_IN_ANOTHER_TAB);
      await giveBack();
      return false;
    }
    // Another tab holds a live folder lock. Dead-ending here left the user
    // stranded (Titus, 2026-07-10) — offer an explicit, consented takeover.
    // Never prompt on the silent boot path.
    if (err instanceof ELockHeld && !silent) {
      // The claim waited for the other page's Web Lock (conv. 13): a click
      // made meanwhile is the person's word now, and no confirm asks about a
      // world they have left. The address goes back first, so the newer
      // activation reads the true prior address (and restores it if it fails).
      if (gen !== currentActivationGen()) {
        await giveBack();
        return false;
      }
      const hb = Date.parse(err.lock.last_heartbeat);
      const ageS = Number.isFinite(hb) ? Math.max(0, Math.round((Date.now() - hb) / 1000)) : null;
      const take = window.confirm(import.meta.env.VITE_ATLAS_SHELL ? appWords(filesWhereOf(entry) === 'browser' ? 'lock.takeOverInside' : 'lock.takeOver', { name: entry.name, age: ageS != null ? appWords('lock.age.frag', { secs: ageS }) : '' }) :
        `"${entry.name}" appears to be open in another Atlas tab` +
        (ageS != null ? ` (last active ${ageS}s ago)` : '') +
        `.\n\nClose the other tab, or take over here. Taking over while the other tab is still in use can lose changes.\n\nTake over?`
      );
      if (!take) {
        toasts.show(stayedClosedHere(entry.name), 'info', 8000, { dedupeKey: `stayed-closed:${entry.id}` });
        await giveBack();
        return false;
      }
      store = new FsFolderStore({ forceTakeLock: true, onDisk: filesWhereOf(entry) === 'folder' });
      try {
        await store.open(handle);
      } catch (err2) {
        console.warn('[worlds-sidebar] open after take-over failed:', err2);
        showProblem(err2, { doing: 'opening this world', worldId, toasts, retry: () => { void activateWorld(worldId, toasts); } });
        await giveBack();
        return false;
      }
    } else {
      console.warn('[worlds-sidebar] open failed:', err);
      if (!silent) showProblem(err, { doing: 'opening this world', worldId, toasts, retry: () => { void activateWorld(worldId, toasts); } });
      // The world named by the address at startup, held by a live page: said, never asked.
      else if (err instanceof ELockHeld && opts.sayLockHeld) toasts.show(stayedClosedHere(entry.name), 'info', 8000, { dedupeKey: `stayed-closed:${entry.id}` });
      // A plain sentence ("Atlas could not open this world just now. Try again in a moment.") says itself, with its retry.
      else if (isPlainError(err) && opts.sayLockHeld) showProblem(err, { doing: 'opening this world', worldId, toasts, retry: () => { void activateWorld(worldId, toasts); } });
      await giveBack();
      return false;
    }
  }
  // Open and holding the world's lock, not yet the active store: a throw from here closes it (activateWorld).
  exits.opened = store;
  const meta = await store.readWorldMeta();
  // A view-only copy (conv. 177) is what its world.json says, whoever wrote
  // it: the registry's mirror follows the file before anything reads it, and
  // an empty or missing world.json leaves the mirror as it is (#959).
  {
    const { copyMarkOnOpen } = await import('../core/world-copy');
    const copy = copyMarkOnOpen(meta as unknown as Record<string, unknown>, entry.copy_of);
    if (JSON.stringify(copy ?? null) !== JSON.stringify(entry.copy_of ?? null)) {
      const next = updateWorldEntry(getState().registry, worldId, { copy_of: copy ?? undefined });
      if (saveRegistry(next)) patchSlice('registry', next);
      entry = next.worlds.find(w => w.id === worldId) ?? entry;
    }
  }
  // View-only worlds: arm the store guard before the UI can reach it.
  store.setViewOnly(entry.copy_of ? 'copy' : !!entry.api?.read_only);
  // The world's notes, cast, calendar lens and writing labels, from its
  // folder. BEFORE re-key recovery: recovery remaps the registry's
  // cast ids, and the prefs sync then writes the remapped ids back out.
  {
    const { loadWorldPrefs } = await import('../core/world-prefs');
    await loadWorldPrefs(store, worldId);
  }
  // An id update that did not finish (a crash, a closed tab) completes HERE,
  // on both the open and the revive path, before anything reads the world:
  // otherwise the list would show old and
  // new elements as twins. Until it completes the sync engine refuses every
  // round (the journal gate), so a failure here costs sync, never data.
  if (await store.hasRekeyJournal().catch(() => false)) {
    try {
      const { recoverRekey } = await import('../store/rekey');
      const { rekeyPersistedState, isRekeyRunning, diskStrand } = await import('../sync/rekey-run');
      const { STRAND_KEY } = await import('../core/strand-mark');
      const { rekeyRouteHash } = await import('../sync/rekey-route');
      // A run still going (the user navigated back to this world under its
      // modal) owns the folder; a second writer beside it is the one thing
      // the journal cannot survive.
      const done = isRekeyRunning() ? null : await recoverRekey(store, { rekeyPersistedState });
      if (done) {
        // The live folder's marks follow too (rekeyLiveUi does
        // it for live runs, but this path never reaches rekeyLiveUi).
        const { remapDiskNoticeIds } = await import('../core/live-folder');
        remapDiskNoticeIds(worldId, done.map);
        // And the strand mark the recovery moved: `meta` was read before it.
        const strand = done.map.size > 0 ? await diskStrand(store) : null;
        if (strand) (meta as unknown as Record<string, unknown>)[STRAND_KEY] = strand.value;
        const next = rekeyRouteHash(window.location.hash, worldId, done.map);
        // At boot this counts as a move (the end of the open compares the address
        // with the one it started from), so a deep link to a re-keyed element gets no
        // second hashchange at the end: this replace fires its own, and the rooms
        // read the opened world from state.
        if (next) window.location.replace(next);
        // A finished Route 2 journal speaks even on the silent boot path: the
        // link itself is still not done, and nothing else would say so (a
        // reload mid-link reopens the world silently).
        if (((!silent && !quietRekey) || done.origin === 'merge') && done.map.size > 0) {
          toasts.info(done.origin === 'merge'
            ? `Finished matching ${done.map.size} ${done.map.size === 1 ? 'element' : 'elements'} to OnlyWorlds. Linking did not finish: run Make online again with the same key.`
            : `Finished giving ${done.map.size} ${done.map.size === 1 ? 'element a new id' : 'elements new ids'}.`);
        }
        // Files that would not open keep old ids; Settings offers "Update
        // links" once they are repaired.
        if (done.unrewritten.length > 0) {
          const n = done.unrewritten.length;
          toasts.error(`${n === 1 ? '1 element' : `${n} elements`} could not be updated because ${n === 1 ? 'its file' : 'their files'} would not open. Fix ${n === 1 ? 'it' : 'them'}, then use Update links in Settings.`, 10_000);
        }
      }
    } catch (err) {
      console.warn('[worlds-sidebar] re-key recovery failed:', err);
      const { rekeyJournalOrigin } = await import('../store/rekey');
      toasts.error((await rekeyJournalOrigin(store)) === 'merge'
        ? `Linking ${entry.name} to OnlyWorlds did not finish. Settings, under This world, can finish or undo it; then run Make online again with the same key.`
        : `An id update in ${entry.name} could not finish, so it is not syncing. Settings, under This world, can finish or undo it.`);
    }
  }
  priorActive = getState().active; // as it stands now, with what was saved to it since the pick
  setActiveStore(store);
  exits.opened = undefined;

  // `active` beside the store, before any other patch: a subscriber pairs the two, and a note of the prior
  // world changed while this one opened would otherwise be saved into this one's folder (world-prefs.ts).
  patchSlice('active', { worldId, meta, opened: true });
  untellFolder(worldId);
  const nextRegistry = setActiveWorld(getState().registry, worldId);
  if (!isMemoryWorld(entry)) saveRegistry(nextRegistry);
  patchSlice('registry', nextRegistry);

  // Prime the elements cache for this world. Cold opens report progress —
  // throttled: every patchSlice re-renders subscribers, so per-file patches
  // on a 1500-element walk would burn the win they're reporting on.
  // SUPERSEDE GUARD (2026-07-19): if the user activates
  // another world mid-walk, this store is closed and replaced — but the
  // body-cache hit path can still resolve with THIS world's elements (it no
  // longer touches root, so it can't throw the way the disk path did).
  // Without the guard the slower world's resolve stomps the new world's
  // state. Every patch below is gated on this store still being active.
  const stillActive = () => getActiveStore() === store;
  try {
    const elements = await store.listElements(undefined, {
      onProgress: (done, total) => {
        if (total < 100 || !stillActive()) return; // fast opens never flash a counter
        // Count-based throttle (not time): parallel FS reads resolve in
        // bursts, so time windows can swallow the whole spread. Every 100
        // files = ≤ ~15 renders on the biggest worlds, evenly spaced by work.
        if (done % 100 !== 0 && done !== total && done !== 0) return;
        patchSlice('data', { ...getState().data, loadingProgress: { done, total } });
      },
    });
    if (stillActive()) patchSlice('data', { elements, loading: false, loadingProgress: null });
    // Files the index left out as unreadable are said in the live folder's line (conv. 176).
    const unreadable = store.unreadableFiles();
    if (unreadable.length > 0 && stillActive()) {
      void import('../core/live-folder').then(m => { if (stillActive()) m.noticeUnreadableAtOpen(worldId, unreadable); });
    }
    // Elements kept in their own file, since their id cannot name one (conv. 201).
    // Replaced at every open, an empty answer included, so an entry a fix by hand made false goes.
    const pinned = store.pinnedFiles();
    if (stillActive()) {
      void import('../core/live-folder').then(m => { if (stillActive()) m.noticePinnedAtOpen(worldId, pinned); });
    }
    // The world's style rules ride in after the elements (the map reads both).
    await loadWorldStyles(store);
  } catch (err) {
    console.warn('[worlds-sidebar] failed to prime elements:', err);
    // Once, after what the rooms hold for it is saved; a newer open that took the screen meanwhile keeps it.
    if (stillActive()) await flushBeforeLeavingWorld().catch(() => {});
    if (stillActive()) {
      // A world whose files could not be listed is not open (conv. 205): left open it stands empty, and every
      // room says it holds nothing. The prior world is given back as any failed pick gives it, and the person
      // told, at startup too.
      // Only the very world `priorStore` is, and only while it is on the list: one made while this opened has a
      // store of its own.
      const back = priorStore && priorActive?.worldId === priorWorldId
        && getState().registry.worlds.some(w => w.id === priorWorldId) ? priorActive : null;
      // The store and `active` in one breath: a subscriber that pairs the two (the world's notes, saved by
      // world-prefs.ts) must never see one world's id beside the other's folder.
      setActiveStore(back ? priorStore : null);
      patchSlice('active', back);
      const listed = { ...getState().registry, active_world_id: back?.worldId };
      saveRegistry(listed);
      patchSlice('registry', listed);
      // Still loading while the prior world is read back: its empty list is not yet a world that holds nothing.
      patchSlice('data', { elements: [], loading: back !== null, loadingProgress: null });
      await store.close().catch(() => {});
      // At startup with nothing open before, the address stays: a retry lands where the person was going.
      if (back || (!preserveSelection && !priorStore)) await giveBack(true);
      else if (priorStore) {
        if (priorWorldId !== null) takeParkedStore(priorWorldId); // closed just below, with its sync
        await leavePrior();
      }
      opts.onUnread?.();
      if (!silent || opts.sayLockHeld) showProblem(readProblem(err), { doing: 'opening this world', worldId, toasts, alwaysRetry: true, retry: () => { void activateWorld(worldId, toasts); } });
      return false;
    }
  }
  if (!stillActive()) return true; // superseded — the newer activation owns state now
  // Orphan-snapshot recovery (found in Titus's smoke test): if the user
  // refreshed the page mid-zone-edit, the in-flight snapshot persisted to
  // localStorage. Replay revert via 3-way diff before sync engine attaches
  // so the autosave that fires on the diff doesn't fight with a fresh pull.
  try {
    const { recoverFromOrphanSnapshot } = await import('../tabs/right/zone-edit-mode');
    const recovered = await recoverFromOrphanSnapshot(worldId, toasts);
    if (recovered) {
      // Re-prime elements after an ACTUAL revert so UI reflects the rollback
      // (cheap now — the body cache absorbed the revert writes).
      const fresh = await store.listElements();
      patchElementsFrom(store, fresh);
    }
  } catch (err) {
    console.warn('[worlds-sidebar] orphan-snapshot recovery failed:', err);
  }
  if (!stillActive()) return true; // superseded during the recovery: the newer activation owns the sync engine
  // No tab hydration — tabs are global across world switches (see comment
  // earlier in this function).

  // Attach SyncEngine if this world is api-linked. Auto-detaches the previous
  // world's engine. For local-only worlds this is a no-op (returns null).
  attachSyncEngine(entry, store);

  // A revived store trusted its caches: anything another tool wrote while the
  // world sat parked shows after one pass (the live folder). Background:
  // never blocks the switch-back.
  if (revived) void import('../core/live-folder').then(m => m.lookAtFolder({ force: true }));

  const here = parseHash(window.location.hash);
  const movedWithin = window.location.hash !== startHash
    && ((here.worldId === null && here.mode !== 'welcome') || here.worldId === worldId);
  if (preserveSelection && movedWithin) {
    // The person's own place stands; the re-resolve the landing fires still
    // runs, on their address, with no navigation (a narrow window's drawer,
    // opened while no world was open, closes on it).
    navigate(window.location.hash);
  } else if (preserveSelection) {
    // Boot path: URL was already correct (deep route, possibly with /element/<id>).
    // Fire hashchange so route-aware subscribers re-resolve against the now-
    // populated state. Non-boot already navigated synchronously above.
    // Not when the person moved meanwhile to a place that stands with this world
    // (1.125.8): one that names no world (Settings pressed in the first moments
    // gave way to the world's Home), or a room of it. The welcome page's address
    // and one that names another world would open something else on a reload, so
    // they land on this world's Home.
    navigateAfterActivate(worldId);
  }
  return true;
}

/**
 * Honor the existing deep URL if it already names this world; otherwise land
 * on elements mode (legacy click→elements behavior).
 */
function navigateAfterActivate(worldId: string): void {
  const route = parseHash(window.location.hash);
  if (route.worldId === worldId) {
    // URL is already on this world (possibly deep route) — re-fire hashchange.
    navigate(window.location.hash);
  } else {
    // Navigate to home, not /elements. Sidebar mode is now
    // independent state — activation doesn't dictate sidebar mode.
    navigate(worldHash(worldId));
  }
}

/**
 * A browser world whose directory is gone (conv. 129). A world of the user's
 * own keeps its row, marked "Cleared by this browser", with its link intact,
 * until the user removes it. The tour's sandbox is removed as before and the
 * tour rebuilds it when it resumes.
 */
function settleGoneBrowserWorld(entry: WorldRegistryEntry, silent: boolean, toasts: ToastManager): void {
  evictParkedStore(entry.id);
  if (entry.demo === true) {
    void deleteHandle(entry.folder.handle_key).catch(() => {});
    const cleaned = deleteWorldEntry(getState().registry, entry.id);
    saveRegistry(cleaned);
    patchSlice('registry', cleaned);
    return;
  }
  if (!entry.cleared_at) {
    const marked = markWorldCleared(getState().registry, entry.id);
    saveRegistry(marked);
    patchSlice('registry', marked);
  }
  // The row is still there, with the ways back on it.
  if (!silent) {
    toasts.info(clearedWorldLine(entry));
  }
}

/** What became of a world the browser cleared, and the way back to it. */
export function clearedWorldLine(entry: Pick<WorldRegistryEntry, 'name' | 'api'>): string {
  if (import.meta.env.VITE_ATLAS_SHELL) return appWords(entry.api?.api_key ? 'rows.clearedOnline' : 'rows.clearedFile', { name: entry.name });
  return entry.api?.api_key
    ? `"${entry.name}" was cleared by this browser. Its row can bring it back from onlyworlds.com or from a world file.`
    : `"${entry.name}" was cleared by this browser. Its row can bring it back from a world file.`;
}
