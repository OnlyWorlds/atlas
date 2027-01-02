/**
 * App orchestration — mounts the shell, sidebar driver, middle pane (room nav
 * strip + active room), and right pane. Routes between rooms via the URL hash.
 *
 * Room model (DESIGN.md "Rooms"): the middle pane is a flex column with a
 * persistent room nav strip on top (when a world is active) and the active
 * room's content below. Rooms: welcome, home (default for active worlds),
 * element, writing, knowledge, timeline, share, import, settings.
 * (search + templates rooms removed; legacy URLs land on home.)
 */

import { mountAppShell, AppShell } from './layout/app-shell';
import { installNarrowLayout } from './layout/narrow-layout';
import { mountSidebar } from './sidebar/sidebar';
import { mountWelcomePanel } from './middle/welcome-panel';
import { mountSettingsPanel } from './middle/settings-panel';
import { mountElementDetail } from './middle/element-detail';
import { mountTimeline } from './middle/timeline';
import { mountWorldHome } from './middle/world-home';
import { mountWriting } from './middle/writing';
import { mountKnowledgeRoom } from './middle/knowledge-room';
import { mountShareRoom } from './middle/share-room';
import { mountImportRoom } from './middle/import-room';
import { mountRoomNav } from './middle/room-nav';
import { noteRoomVisit } from './core/guide-path';
import { noteStrandOpened } from './core/strand-lines';
import { mountRightPane } from './tabs/right/right-pane';
import { installContextTabLifecycle } from './tabs/right/context-tab-lifecycle';
import { installOnlyMapFirst } from './tabs/right/only-map-first';
import { openMapTab } from './tabs/right/map-index-tab';
import { loadPersistedRightTabs } from './tabs/right/right-tabs-persistence';
import { toastManager, ToastManager } from './ui/toast-manager';
import { sayWhenBrowserAsks } from './ui/browser-asks';
import { loadRegistry, adoptStoredRegistry, saveRegistry } from './registry/registry';
import { enqueueActivationTask } from './core/activation-chain';
import { installBackClosesModal } from './ui/modal-base';
import { homeIfPageGone, markOpening, neverEnded, noteAgain, noteLastPlace, returnToLastPlace } from './core/last-place';
import { hasOpfsMode, STORAGE_ANSWER_WAIT_MS } from './core/capabilities';
import { opfsRoot } from './core/browser-worlds';
import { beginBootReconciliation, reconcileAtBoot } from './core/browser-home';
import { REGISTRY_STORAGE_KEY } from './core/constants';
import { patchSlice, getState, subscribe, type MiddleMode } from './core/state';
import { loadUiPrefs } from './core/ui-prefs';
import { onHashChange, parseHash, navigate, navigateInPlace, homeHash, elementHash, importHash, writingHash, BRING_IN_HASH } from './core/router';
import { isTourFlagActive } from './tour/tour-flag';
import { markBringInAsWorld } from './core/bring-in-intent';
import { hydrateAtlasRoot } from './setup/atlas-root-flow';
import { activateWorld } from './sidebar/worlds-sidebar';
import { initAutoPullScheduler } from './sync/auto-pull-scheduler';
import { installHotkeys, setHotkeyCallbacks } from './core/hotkeys';
import { openCreateDoor } from './ui/create-element-door';
import type { WorldMap } from './core/types';
import { installLiveFolder } from './core/live-folder';
import { installWorldPrefsSync } from './core/world-prefs';
import { captureJoinCode, hasPendingJoin } from './core/join-capture';
import { captureOpenWorld, takePendingOpen, takePendingOpenElements, takePendingOpenType, takePendingOpenWriting, takeSitePress } from './core/open-capture';
import { captureTake, takePendingTake } from './core/take-capture';
import { openHashOfAddress, pasteIsForAField } from './core/open-address';
import { LANDING_MISSING_ONE_LINE, clearOpenLanding, hintOpenLandingType, landingStep, peekOpenLanding, setOpenLanding } from './core/open-landing';
import { writingLandingFor, writingOutsideLine } from './middle/writing-helpers';
import { openPacketBar } from './ui/open-packet-bar';
import { openSearch } from './ui/open-search';
import { installForgetPresence } from './setup/forget-browser';
import { dropHeldSeat, heldSeatsChanged, isHeldSeatStorageKey, settleHeldSeats, spareHeldLine } from './core/held-seats';
import { getActiveStore } from './core/active-store';
import { diskApiBlock } from './core/seat';
import { attachSyncEngine } from './sync/sync-attach';
import { leaveMemoryWorld, watchMemoryWorlds } from './core/memory-world';

export interface AppHandle {
  shell: AppShell;
  toasts: ToastManager;
  destroy(): void;
}

export function startApp(container: HTMLElement, opts: { comingBack?: boolean } = {}): AppHandle {
  // Hydrate registry from localStorage into observable state.
  patchSlice('registry', loadRegistry());
  // Another tab saved the registry: take its changes in, keep ours.
  // Without this a tab's memory went stale and its next
  // save of the same world put the old copy back.
  window.addEventListener('storage', (e) => {
    // Another tab held or dropped a seat.
    if (isHeldSeatStorageKey(e.key)) heldSeatsChanged();
    if (e.key !== REGISTRY_STORAGE_KEY) return;
    const merged = adoptStoredRegistry(getState().registry);
    if (merged) patchSlice('registry', merged);
  });
  // A page the browser brings back from its cache (Back, past a Sign in with
  // OnlyWorlds that finished in this tab) missed the storage events of its
  // absence: the same merge.
  window.addEventListener('pageshow', (e) => {
    if (!e.persisted) return;
    const merged = adoptStoredRegistry(getState().registry);
    if (merged) patchSlice('registry', merged);
  });
  // A pasted OnlyWorlds address outside a text field opens by the #/open door
  // (core/open-address.ts); a paste into a field stays the field's.
  document.addEventListener('paste', (e) => {
    if (pasteIsForAField(e.target)) return;
    const link = openHashOfAddress(e.clipboardData?.getData('text/plain') ?? '');
    if (!link) return;
    e.preventDefault();
    void import('./ui/command-palette').then(m => m.openPastedLink(link));
  });
  // Hydrate UI prefs (sidebar mode is state-driven —
  // decoupled from URL routing; persists across reloads as a user preference).
  const prefs = loadUiPrefs();
  patchSlice('ui', { ...getState().ui, sidebarMode: prefs.sidebarMode });
  // Restore right-pane tabs from localStorage so map tabs survive a page
  // reload. Stale tabs from worlds not currently active will surface as
  // darkened-and-click-to-close per the §5 design (their mapId isn't in
  // current data.elements until the world is activated).
  const persistedTabs = loadPersistedRightTabs();
  if (persistedTabs) {
    patchSlice('ui', {
      ...getState().ui,
      rightTabs: persistedTabs.tabs,
      rightActiveIndex: persistedTabs.activeIndex,
    });
  }
  // Resolve atlas root reference (runtime info only; handle stays in vault).
  const rootHydrated = hydrateAtlasRoot();

  // The browser home's reconciliation (1.17, conv. 129): FIRST in the
  // activation chain, so no activation, resume or make in this tab runs
  // before it. It re-adopts browser worlds the registry lost, removes crashed
  // makes, marks worlds the browser cleared, and deletes nothing else.
  // Every make in this tab waits for it (`openBrowserMake`), the ones off the
  // activation chain too.
  const settleReconciled = beginBootReconciliation();
  const reconcile = async (): Promise<void> => {
    try {
      await rootHydrated.catch(() => {});
      if (!hasOpfsMode()) return;
      if (import.meta.env.VITE_ATLAS_SHELL) {
        // The app (P13): a world staged on its way to a folder, or a copy held in memory, is gone by this start.
        // The staged list (`atlas_shell_staged_v1`) is written where a world lands on its way to a folder
        // (`world-file-open.ts`, `bring-down-again.ts`) and forgotten when it gets there. A move a
        // crash interrupted is undone first by Atlas's own recovery, so its folder goes too.
        const sweep = async (): Promise<void> => {
          const key = 'atlas_shell_staged_v1';
          let list: Array<{ id: string; dir: string; kind: string }> = [];
          try { const l = JSON.parse(localStorage.getItem(key) ?? '[]') as unknown; list = Array.isArray(l) ? l : []; } catch { list = []; }
          if (!list.length) return;
          const [bw, reg] = await Promise.all([Promise.resolve((globalThis as unknown as { __owBrowserWorlds: Pick<typeof import('./core/browser-worlds'), 'isBrowserWorld' | 'markWorldCleared' | 'removeBrowserWorldDir'> }).__owBrowserWorlds), import('./registry/registry')]);
          const apply = (next: ReturnType<typeof getState>['registry']): void => { reg.saveRegistry(next); patchSlice('registry', next); };
          const left: typeof list = [];
          for (const s of list) {
            let entry = getState().registry.worlds.find(w => w.id === s.id);
            if (s.kind === 'memory') {
              if (entry && bw.isBrowserWorld(entry) && entry.folder.folder_name === s.dir) apply(reg.deleteWorldEntry(getState().registry, s.id));
              continue;
            }
            if (entry?.move && bw.isBrowserWorld(entry)) {
              const { recoverBrowserMove } = await import('./setup/browser-world-move');
              await recoverBrowserMove(s.id).catch(() => 'waiting' as const);
              entry = getState().registry.worlds.find(w => w.id === s.id);
            }
            if (!entry || !bw.isBrowserWorld(entry) || entry.folder.folder_name !== s.dir || entry.cleared_at) {
              // Moved (the folder's now), cleared, or never committed: a directory nothing names goes, so it is not adopted.
              const named = getState().registry.worlds.some(w => (bw.isBrowserWorld(w) && w.folder.folder_name === s.dir) || w.moved_from === s.dir);
              if (!named) await bw.removeBrowserWorldDir({ where: 'browser', folder: { handle_key: '', folder_name: s.dir } }).catch(() => {});
              continue;
            }
            if (entry.move) { left.push(s); continue; } // its folder could not be checked yet: the next start
            try {
              await bw.removeBrowserWorldDir(entry);
            } catch (err) {
              console.warn('[staged] could not remove a staged copy at start', err); // raw-error-ok: a console record
              left.push(s);
              continue;
            }
            apply(s.kind === 'restore' ? bw.markWorldCleared(getState().registry, s.id) : reg.deleteWorldEntry(getState().registry, s.id));
          }
          try {
            if (left.length) localStorage.setItem(key, JSON.stringify(left)); else localStorage.removeItem(key);
          } catch { /* tried again next start */ }
        };
        await sweep().catch(err => console.warn('[staged] sweep skipped', err)); // raw-error-ok: a console record
      }
      const out = await reconcileAtBoot();
      if (out.adopted.length || out.removed.length || out.cleared.length || out.stale.length) {
        console.info('[browser-home] reconciled', { adopted: out.adopted, removed: out.removed, cleared: out.cleared.length, stale: out.stale });
      }
    } catch (err) {
      console.warn('[browser-home] reconciliation skipped', err); // raw-error-ok: a console record, never shown
    } finally {
      settleReconciled();
    }
    // A move to a folder that a crash interrupted (contract §4.3): finished
    // here when it can be without a gesture, else when the world opens or
    // the next Move click.
    const moves = getState().registry.worlds.filter(w => w.move || w.moved_from);
    if (moves.length > 0) {
      const { recoverBrowserMove } = await import('./setup/browser-world-move');
      for (const w of moves) {
        await recoverBrowserMove(w.id).catch(err => console.warn('[browser-home] move recovery waits', err)); // raw-error-ok: a console record
      }
    }
  };
  // Storage that gives no answer holds no world up: the pass gives its place on the chain away, and takes a new one once storage answers.
  void enqueueActivationTask(async () => {
    const root = import.meta.env.VITE_ATLAS_SHELL || !hasOpfsMode() ? Promise.resolve() : opfsRoot().then(() => {}, () => {});
    const answered = await Promise.race([root.then(() => true), new Promise<boolean>(r => { setTimeout(() => r(false), STORAGE_ANSWER_WAIT_MS); })]);
    if (answered) await reconcile(); else void root.then(() => enqueueActivationTask(reconcile));
  });

  // Mount toast surface (uses #toast-container element from index.html)
  toastManager.init();
  sayWhenBrowserAsks(toastManager);
  const toasts = toastManager;

  // A held seat goes when a world of its id lands here, by any
  // door: one settle on every registry change, so no door is missed,
  // and a seat world that lost its secret takes the record's.
  let settledFor: unknown = null;
  const settleHeld = (): void => {
    const reg = getState().registry;
    if (reg === settledFor) return;
    settledFor = reg;
    const { next, handedOver, spare } = settleHeldSeats(reg);
    // A record handed over goes only once the registry holding its secret is saved.
    if (next && saveRegistry(next)) {
      settledFor = next;
      for (const entry of handedOver) dropHeldSeat(entry.api!.world_id);
      patchSlice('registry', next);
      for (const entry of handedOver) {
        if (getState().active?.worldId !== entry.id) continue;
        const store = getActiveStore();
        if (!store || !entry.api) continue;
        void store.writeWorldMeta({ api: diskApiBlock(entry.api) })
          .catch(err => console.warn('[held-seats] could not note the key in world.json:', err)); // raw-error-ok: a console record
        attachSyncEngine(entry, store);
      }
    }
    for (const h of spare) toasts.info(spareHeldLine(h), 12_000);
  };
  subscribe(settleHeld);
  settleHeld();

  // Wire periodic auto-pull (Phase 3.5+). Reads settings from registry;
  // reconciles every state tick. No-op when cadence is off (default).
  initAutoPullScheduler();

  // Boot-time auto-activation: if the URL names a world and FS permission was
  // already granted in a previous session (queryPermission returns 'granted'
  // without a gesture), silently re-open the world so a reload preserves state.
  // If permission isn't auto-granted, do nothing — sidebar click is the
  // explicit re-grant path (it has a user gesture).
  // The bare address leads where somebody left off (core/last-place.ts), so it is changed before this reads it.
  const back = opts.comingBack === false ? null : returnToLastPlace(getState().registry);
  void tryAutoActivateFromUrl(toasts, back !== null);

  // Mount shell.
  const shell = mountAppShell(container);

  // Narrow-window layer: stamps the breakpoint classes that turn the
  // side panes into drawers below 1100 / 820px. Must run before the first
  // paint of the nav so its drawer toggles read the right state.
  installNarrowLayout();

  // Guided tour (2026-07-19): lazy — the chunk loads only when a persisted
  // tour is active. ensureTourBar mounts/unmounts on tour-state changes; the
  // resume path reactivates the tour's demo world after a reload.
  try {
    if (localStorage.getItem('atlas_tour_v1')) {
      void import('./tour/tour-engine').then(async (engine) => {
        if (!engine.isTourActive()) return;
        await engine.resumeTour();
        const { ensureTourBar } = await import('./tour/tour-bar');
        ensureTourBar(document.body);
      });
    }
  } catch { /* private mode */ }

  // Sidebar driver (owns mode toggle + body + footer gear).
  const unsubSidebar = mountSidebar({
    toggle: shell.sidebarToggle,
    content: shell.sidebarContent,
    footer: shell.sidebarFooter,
    toasts,
    onResetLayout: () => shell.resetRatios(),
  });

  // Room nav strip mounts to its dedicated middle-top region. Stays installed
  // for the life of the app — it manages its own visibility based on state.
  const unsubRoomNav = mountRoomNav({ target: shell.middleRoomNav });

  // Right pane (tab bar + active tab body).
  const unsubRight = mountRightPane({
    tabBar: shell.rightTabBar,
    pane: shell.rightPane,
    toasts,
  });

  // Context tab lifecycle — ensures exactly one permanent context tab at
  // index 0 of the right pane. No auto-open; route-driven content.
  const unsubContextTab = installContextTabLifecycle();
  // A world with a single Map begins on it, not on a list of one.
  const unsubOnlyMap = installOnlyMapFirst();

  // The live folder: what another tool wrote shows when you come back.
  const uninstallLiveFolder = installLiveFolder();
  // The world's notes, cast, calendar lens and writing labels travel in its folder.
  const uninstallWorldPrefs = installWorldPrefsSync();
  // Fully forget (#140): this tab answers another tab's roll call, and
  // reloads when another tab has forgotten, so its memory never writes the
  // list of worlds back.
  const uninstallForgetPresence = installForgetPresence();

  // Middle pane — routed by hash mode + active world.
  let unmountMiddle: (() => void) | null = null;
  let currentMode: MiddleMode | null = null;
  let mountedWorldId: string | null = null;
  let demoWasMounted = false;

  // An open link's landing (#487): once the world it names is open and loaded,
  // move to its element (or the packet's first), once.
  function applyOpenLanding(): void {
    const s = getState();
    const l = peekOpenLanding();
    const entry = s.active ? s.registry.worlds.find(w => w.id === s.active!.worldId) : undefined;
    // Every path of the door ends at the world's Home: land after that, never before it.
    const route = parseHash(window.location.hash);
    if (!s.active || route.mode !== 'home' || route.worldId !== s.active.worldId) return;
    const step = landingStep(l, s.active, entry, s.data.loading === true, s.data.elements);
    if (step.kind === 'wait') return;
    clearOpenLanding();
    if (step.kind === 'expired') return;
    if (step.kind === 'writing') {
      // A writing link (1.123): its narrative in the tree, the part it sits under, or the room's start.
      const place = writingLandingFor(s.data.elements, step.narrativeId, step.localWorldId);
      navigate(writingHash(step.localWorldId, place.narrativeId ?? undefined));
      if (place.line === 'outside') toasts.info(writingOutsideLine(place.name, place.under), 10_000);
      else if (place.line === 'missing') toasts.info(LANDING_MISSING_ONE_LINE, 10_000);
      return;
    }
    if (step.found.length === 0) {
      toasts.info(step.missing === 1
        ? LANDING_MISSING_ONE_LINE
        : 'The elements this link names are not in this world, or not in your view of it.', 10_000);
      return;
    }
    if (step.found.length === 1) {
      navigate(elementHash(step.localWorldId, step.found[0]));
      if (step.missing > 0) toasts.info(`${step.missing} of the elements this link names ${step.missing === 1 ? 'is' : 'are'} not in this world.`, 10_000);
      return;
    }
    openPacketBar(step.localWorldId, step.found, step.missing);
  }

  // An address that names a map opens its tab once: when it is gone to (again too), or as soon as the map is
  // read. Opened at every state tick, it took each press on another tab straight back.
  let mapOwed = true;
  function renderMiddle(): void {
    // #/try-demo (1.18.1): the home page's link into the demo world. It runs
    // the same door as the landing's button, once: the hash goes first, so a
    // reload, Back or the next state tick never asks again. The door itself
    // waits for the boot reconciliation and finds a copy already here.
    if (parseHash(window.location.hash).mode === 'try-demo') {
      history.replaceState(history.state, '', '#/');
      void import('./setup/world-doors').then(m => m.runAddWorldAction('try-demo', toasts));
    }
    // #/start (#127): the Start page's answer, the same way: the hash goes
    // first, then the start-a-world dialog opens once. (#/bring-in: below.)
    // #/join/<code> (#104): a world opened from onlyworlds.com. main.ts took a
    // code present at boot; one opened into this running tab is taken here,
    // the hash first (R2), then the door runs once.
    captureJoinCode();
    if (hasPendingJoin()) {
      void import('./ui/join-world-modal').then(m => m.runPendingJoin(toasts));
    }
    // #/open/<world id> (#104): a world page's Open in Atlas, the same way.
    // The id is taken before the chunk loads, so a chunk that fails to load
    // (a tab older than a deploy) is not asked for again on every render.
    captureOpenWorld();
    const openId = takePendingOpen();
    if (openId !== null) {
      // Taken with the link: a press that is not this link's is gone with it.
      const pressed = takeSitePress(openId);
      // Where the link lands (#487): a new link replaces any landing still waiting.
      const landOn = takePendingOpenElements();
      const writingOn = takePendingOpenWriting();
      const landType = takePendingOpenType();
      if (openId) setOpenLanding(openId, writingOn ? { kind: 'writing', narrativeId: writingOn.narrativeId } : landOn); else clearOpenLanding();
      hintOpenLandingType(landType);
      void import('./setup/open-door').then(m => m.runOpenLink(openId, toasts, pressed)).then(() => applyOpenLanding());
    }
    applyOpenLanding();
    // #/take/<world file>: a world handed over in the link itself, the same way:
    // the payload leaves the address first, then the door runs once with it.
    captureTake();
    const take = takePendingTake();
    if (take) void import('./setup/take-door').then(m => m.runTake(take, toasts));
    const linkMode = parseHash(window.location.hash).mode;
    if (linkMode === 'start') {
      history.replaceState(history.state, '', '#/');
      void import('./setup/world-doors').then(m => m.startWorldFromLink('home', toasts));
    }
    // #/bring-in (#856): the Data room, with nothing made until Import; the
    // tour holds the world list while it runs, so it is refused then.
    const bringIn = linkMode === 'bring-in' || (linkMode === 'import' && parseHash(window.location.hash).worldId === null);
    if (bringIn && isTourFlagActive()) {
      history.replaceState(history.state, '', '#/');
      toasts.info('That is yours to use after the tour.');
    } else if (linkMode === 'bring-in') {
      history.replaceState(history.state, '', BRING_IN_HASH);
    }
    const route = parseHash(window.location.hash);
    const active = getState().active;
    // With a world open, the world-less Data room is that world's (it offers a new world or a merge).
    if (active && route.mode === 'import' && route.worldId === null) {
      markBringInAsWorld();
      history.replaceState(history.state, '', importHash(active.worldId));
    }

    // The demo is a full-viewport overlay above the shell — the middle pane
    // behind it stays on whatever the no-demo route resolves to. The chunk
    // only ever loads once the user visits #/demo (demoWasMounted guard).
    if (route.mode === 'demo') {
      demoWasMounted = true;
      void import('./demo/demo-view').then(m => m.mountDemo());
    } else if (demoWasMounted) {
      demoWasMounted = false;
      void import('./demo/demo-view').then(m => m.unmountDemo());
    }

    // Resolve the room (middleMode) from the route + active state.
    let nextMode: MiddleMode;
    if (!active) {
      // No active world → welcome (root), settings (no-world settings), or the
      // world-less Data room (#856). Only its own route: a closed world's
      // #/w/<id>/import (a folder world on reload) never offers a duplicate, and
      // an activation started from the room keeps it mounted until it lands.
      // (only while that open is in flight: a failed one leaves the closed world's address to the welcome)
      const worldless = route.mode === 'import'
        && (route.worldId === null || (currentMode === 'import' && mountedWorldId === null && getState().data.loading === true));
      nextMode = route.mode === 'settings' ? 'settings' : worldless ? 'import' : 'welcome';
    } else {
      switch (route.mode) {
        case 'settings':
          nextMode = 'settings';
          break;
        case 'element':
          nextMode = 'element';
          break;
        case 'timeline':
          nextMode = 'timeline';
          break;
        case 'writing':
          nextMode = 'writing';
          break;
        case 'knowledge':
          nextMode = 'knowledge';
          break;
        case 'share':
          nextMode = 'share';
          break;
        case 'import':
          nextMode = 'import';
          break;
        case 'map':
          if (route.mapId && mapOwed && canOpenMapTab(route.mapId)) {
            mapOwed = false; // before the opening below, which draws again
            ensureMapTabOpen(route.mapId);
          }
          // Map composes with the room — element selection wins over home if
          // present in the URL (matches the right-pane map convention).
          nextMode = route.elementId ? 'element' : 'home';
          break;
        case 'elements':
        case 'welcome':
        case 'home':
        default:
          // Bare /w/<id>, /w/<id>/elements, or any unrecognised route with an
          // active world → home (the world's identity room).
          nextMode = 'home';
          break;
      }
    }

    // Room nav strip visibility: shown when a world is active (the real nav),
    // AND during onboarding when no world exists (labeled PREVIEW mode —
    // S255v2: the future nav doubles as the landing's "what's inside" line;
    // labels collapse away when the first world activates). Hidden only for
    // the legacy active-world welcome branch.
    const navActive = active == null || nextMode !== 'welcome';
    shell.middleRoomNav.setAttribute('data-active', navActive ? 'true' : 'false');

    // A room instance belongs to ONE world. The room-stable world switch
    // keeps the room KIND, but rooms read world files once at mount
    // (charts.json, pages) and write whole lists back, so an instance carried
    // across a switch wrote world A's charts over world B's. Remount on
    // a world change too; activateWorld flushes pending saves before it gets
    // here (flushBeforeLeavingWorld).
    const nextWorldId = active?.worldId ?? null;
    if (nextMode !== currentMode || nextWorldId !== mountedWorldId) {
      unmountMiddle?.();
      currentMode = nextMode;
      mountedWorldId = nextWorldId;
      unmountMiddle = mountRoom(nextMode, shell.middleContent, toasts);
      patchSliceIfChanged('middleMode', nextMode);
      // The guide's path counts a room seen here, its one mount (#964's G10), for the world the route names (the gate's C4).
      noteRoomVisit(nextMode, route.worldId === nextWorldId ? nextWorldId : null);
    }

    // Mid-session activation is intentionally NOT automatic — without a fresh
    // user gesture, requestPermission would fail and we'd downgrade the URL to
    // a confusing "welcome" view. Sidebar click is the explicit permission
    // path. Boot-time silent activation is handled by `tryAutoActivateFromUrl`.

    // An element's page opened on the strand's main character: its line above Home's box has done its work (1.122.0).
    if (nextMode === 'element' && route.elementId && nextWorldId && route.worldId === nextWorldId) noteStrandOpened(nextWorldId, 'character', route.elementId);

    // Where somebody is, for when they come back by the bare address.
    if (active) noteLastPlace(getState().registry.worlds.find(w => w.id === active.worldId));

    // If the route names an element id, mirror it in selection.
    if (route.elementId && getState().ui.selectedElementId !== route.elementId) {
      patchSlice('ui', { ...getState().ui, selectedElementId: route.elementId });
    }
  }

  const unwatchMemoryWorlds = watchMemoryWorlds();
  const unsubHash = onHashChange(() => {
    // Read before the render below, which takes a link out of the address and may leave it bare.
    if (/^#?\/?$/.test(window.location.hash)) void leaveMemoryWorld();
    mapOwed = true;
    renderMiddle();
  });
  const unsubState = subscribe(() => {
    // Re-resolve route on every state tick — the active middle component handles
    // its own re-render via its own subscription, but mode transitions need this.
    renderMiddle();
  });
  renderMiddle();

  // Global hotkeys. Callbacks bind the dispatcher to app behavior (creating
  // an element, opening the palette) without coupling hotkeys.ts to UI modules.
  setHotkeyCallbacks({
    getActiveWorldId: () => getState().active?.worldId ?? null,
    openCreateElement: () => {
      const active = getState().active;
      if (!active) return;
      // Through the shared door: this hotkey used to open a free-form
      // create modal beside the tour's scripted one.
      openCreateDoor(toasts);
    },
    openCommandPalette: () => {
      const active = getState().active;
      if (!active) return;
      openSearch();
    },
    hasSelectedElement: () => Boolean(getState().ui.selectedElementId),
    deselectToHome: () => {
      const active = getState().active;
      if (!active) return;
      // Nav home, then clear the selection: DESIGN convention #32. In this
      // order, because every state tick mirrors a route's element into the
      // selection, so a clear made while the route still names the element
      // came straight back (#175).
      navigate(homeHash(active.worldId));
      patchSlice('ui', { ...getState().ui, selectedElementId: null });
    },
    openNotes: () => {
      const active = getState().active;
      if (!active) return;
      void import('./ui/notes-overlay').then(m => m.openNotesOverlay());
    },
  });
  const uninstallHotkeys = installHotkeys();
  const uninstallBack = installBackClosesModal(say => toasts.info(say));
  const leaving = (): void => {
    const at = getState().active;
    if (document.hidden && at) noteAgain(getState().registry.worlds.find(w => w.id === at.worldId));
  };
  document.addEventListener('visibilitychange', leaving);

  return {
    shell,
    toasts,
    destroy() {
      unsubSidebar();
      unsubRoomNav();
      unsubRight();
      unsubContextTab();
      unsubOnlyMap();
      uninstallLiveFolder();
      uninstallWorldPrefs();
      uninstallForgetPresence();
      unsubHash();
      unwatchMemoryWorlds();
      unsubState();
      unmountMiddle?.();
      uninstallHotkeys();
      uninstallBack();
      document.removeEventListener('visibilitychange', leaving);
    },
  };
}

/**
 * Mount the active room's component into the given target. Returns a teardown
 * function the caller invokes on next room switch.
 */
function mountRoom(mode: MiddleMode, target: HTMLElement, toasts: ToastManager): () => void {
  switch (mode) {
    case 'welcome':
      return mountWelcomePanel(target);
    case 'home':
      return mountWorldHome(target, toasts);
    case 'element':
      return mountElementDetail(target);
    case 'writing':
      return mountWriting(target, toasts);
    case 'timeline':
      return mountTimeline(target, toasts);
    case 'knowledge':
      return mountKnowledgeRoom(target, toasts);
    case 'share':
      return mountShareRoom(target, toasts);
    case 'import':
      return mountImportRoom(target, toasts);
    case 'settings':
      return mountSettingsPanel({ target, toasts });
  }
}

/** The map stands in a tab already, or is among the elements read so far. */
function canOpenMapTab(mapId: string): boolean {
  const { ui, data } = getState();
  return ui.rightTabs.some(t => t.kind === 'map' && t.mapId === mapId) || data.elements.some(e => e.type === 'map' && e.id === mapId);
}

function ensureMapTabOpen(mapId: string): void {
  const ui = getState().ui;
  const existsIndex = ui.rightTabs.findIndex(t => t.kind === 'map' && t.mapId === mapId);
  if (existsIndex >= 0) {
    // Activate a background tab — a /map/<id> route that lands on an open but
    // inactive tab should surface it. Guarded: only patch when the
    // index actually changes, since this runs inside the render pass and an
    // unconditional patch would re-enter renderMiddle forever.
    if (ui.rightActiveIndex !== existsIndex) {
      patchSlice('ui', { ...ui, rightActiveIndex: existsIndex });
    }
    return;
  }
  const m = getState().data.elements.find((e): e is WorldMap => e.type === 'map' && e.id === mapId);
  if (!m) return;
  // Imageless maps open normally (flat canvas); openMapTab no
  // longer diverts, so the old render-pass recursion guard is unnecessary.
  openMapTab(m);
}

function patchSliceIfChanged<K extends keyof ReturnType<typeof getState>>(
  key: K,
  value: ReturnType<typeof getState>[K]
): void {
  if (getState()[key] === value) return;
  patchSlice(key, value);
}

/**
 * On app boot, attempt to re-activate the world named in the URL without
 * prompting for permission. This uses `queryPermission` (no gesture needed):
 * if Chrome already considers permission granted from a recent session, we
 * activate silently and the URL's deep route (element selection, open map tab)
 * is restored via the normal render path. If permission isn't pre-granted, we
 * do nothing — the user clicks the world in the sidebar to re-grant.
 */
async function tryAutoActivateFromUrl(toasts: ToastManager, comingBack: boolean): Promise<void> {
  const route = parseHash(window.location.hash);
  if (!route.worldId) return;
  const entry = getState().registry.worlds.find(w => w.id === route.worldId);
  if (!entry) return;
  // The last start never got to the end of this one: the first screen offers it, and the list is free.
  if (comingBack && neverEnded(entry.id)) return;
  patchSlice('returning', entry.id);
  const ended = comingBack ? markOpening(entry.id) : () => {};
  try {
    const open = await activateWorld(route.worldId, toasts, {
      silent: true,
      preserveSelection: true,
      permissionMode: 'query',
      sayLockHeld: true,
    });
    if (open) homeIfPageGone(entry.id, getState().data.elements);
    // A world the browser has cleared since gives way to the list, which says so.
    else if (comingBack && parseHash(window.location.hash).worldId === entry.id && getState().registry.worlds.find(w => w.id === entry.id)?.cleared_at) navigateInPlace('#/');
  } catch (err) {
    // Errors here would be surprising — log and move on. The user can always
    // click the world card to retry with a gesture.
    console.warn('[boot] silent auto-activate failed:', err);
  } finally {
    ended();
    patchSlice('returning', null);
  }
}
