/**
 * Right pane driver — tab bar + active tab body.
 *
 * Reads `state.ui.rightTabs` (always starts with implicit `map-index`).
 * Clicking a tab → patches `rightActiveIndex`. Clicking the × on a map tab
 * removes that tab and shifts the active index.
 *
 * Body dispatch:
 *   - `context` → mountContextTab (the Web)
 *   - `family` → mountFamilyTab, only while a Character's page is open; on any
 *     other page an active family tab gives way to the Web (`shownIndex`)
 *   - `map-index` → mountMapIndexTab
 *   - `map` → mountMapTab(mapId)
 *
 * The map-tab cache keeps state across mode switches; only world-switch
 * tears them all down.
 */

import { getState, patchSlice, subscribe, type RightTabRef } from '../../core/state';
import type { WorldMap } from '../../core/types';
import { ToastManager } from '../../ui/toast-manager';
import { mountMapIndexTab } from './map-index-tab';
import { mountMapTab, disposeMapTab, disposeAllMapTabs } from './map-tab';
import { mountContextTab } from './context-tab';
import { familySubject, mountFamilyTab, noteFamilySubject } from './family-tab';
import { mapTabCache } from './map-tab-cache';
import { retargetVisualSettingsPopover, closeVisualSettingsPopover } from './map-visual-settings-popover';
import { navigate, onHashChange, parseHash, worldHash, elementHash, settingsHash } from '../../core/router';
import { getCurrentSyncEngine, pullNowAndRefresh, diagnoseSyncUnavailable, pausedPressLine, sayRateWait } from '../../sync/sync-attach';
import { ADD_PIN_TITLE, surfaceSyncUnavailable, upToDate } from '../../ui/sync-toasts';
import { issuesFor } from '../../sync/sync-issues';
import { showProblem } from '../../ui/problem-fixes';
import { openConflictReview } from '../../ui/conflict-review-modal';
import { savePersistedRightTabs } from './right-tabs-persistence';
import { frontIndex, frontTab, ofAnotherWorld } from './front-tab';
import { clearCameraState } from '../../core/map-camera-persist';
import { escapeText } from '../../core/dom-utils';
import { filesWhereOf } from '../../core/browser-worlds';
import { isSeatWorld, pinWhoOf, SEAT_SECRET_MISSING_LINE } from '../../core/seat';
import { rateWaitLine } from '../../sync/rate-wait';
import { renderGate } from '../../ui/render-gate';
import { copyLine, worldIsCopiedBy } from '../../core/world-copy';
import { MEMORY_WORLD_LINE, isMemoryWorld } from '../../core/memory-world';
import { drawnFrame } from './map-frame';
import { missingLabel, nameOrUnnamed } from '../../core/type-words';
import { backFromRightPane } from '../../layout/narrow-layout';
import { shownBeneath } from '../../middle/room-nav';
import { appWords } from '../../core/app-words';
import { KEY_SIGN_IN_ENDED_PILL, signInEndedMark } from '../../sync/sign-in-ended';

/** The pill's title over an idle engine no round has answered yet (2026-12-05, R5). */
export const NO_ROUND_YET_TITLE = 'OnlyWorlds has not answered yet in this window';

export interface RightPaneMount {
  tabBar: HTMLElement;
  pane: HTMLElement;
  toasts: ToastManager;
}

export function mountRightPane(mount: RightPaneMount): () => void {
  const { tabBar, pane, toasts } = mount;
  tabBar.innerHTML = '';
  pane.innerHTML = '';

  let lastTabKey: string | null = null;
  let lastWorldId: string | null = null;
  let lastActiveStale: 'here' | 'coming' | 'gone' | null = null;
  let lastActiveMapDimsKey: string | null = null;
  let lastPersistedTabsRef: unknown = null;
  let lastPersistedActiveIndex = -1;
  let unmountActive: (() => void) | null = null;

  /** The tab on screen: the one in front (`front-tab.ts`), but the Web for a family tab with no Character's page open. */
  function shownIndex(family: boolean): number {
    const state = getState();
    const { rightTabs } = state.ui;
    const front = frontIndex(state);
    if (family || rightTabs[front]?.kind !== 'family') return front;
    return rightTabs.findIndex(t => t.kind === 'context');
  }

  function tabKeyOf(t: RightTabRef | undefined): string {
    if (!t) return 'map-index';
    return t.kind === 'map' ? `map:${t.mapId}` : t.kind;
  }

  /** The map in front: in the world, not read yet, or gone from it. */
  function frontMapIs(state: ReturnType<typeof getState>): 'here' | 'coming' | 'gone' {
    const t = frontTab(state);
    if (!t || t.kind !== 'map' || state.data.elements.some(e => e.type === 'map' && e.id === t.mapId)) return 'here';
    return state.data.loading ? 'coming' : 'gone';
  }

  function render(): void {
    const state = getState();
    const ui = state.ui;
    const worldId = state.active?.worldId ?? null;

    // World switched? dispose all map caches AND invalidate lastTabKey so the
    // body actually remounts even when both worlds happen to have the same
    // active tab kind (e.g. both default to map-index, or both restored to
    // `map:X` — without the reset, the body stayed wedged showing the prior
    // world's pane, which is the bug behind DESIGN_MAPS.md §5 (Issue C).
    if (lastWorldId !== worldId) {
      disposeAllMapTabs();
      lastWorldId = worldId;
      lastTabKey = null;
    }

    // No active world → no tab chrome at all (G4/T-G10). Showing Context|Maps
    // tabs (and whichever one happened to be "active" from persisted state)
    // is noise on an empty app, and it previously surfaced an inconsistency
    // (Maps rendered active while Context sat at index 0). One quiet
    // placeholder replaces both.
    if (!state.active) {
      tabBar.innerHTML = '';
      if (lastTabKey !== 'no-world') {
        unmountActive?.();
        unmountActive = null;
        closeVisualSettingsPopover();
        // Silent when no world is open — narration here competed with the
        // welcome/landing panel, the screen's one voice.
        pane.innerHTML = '';
        lastTabKey = 'no-world';
      }
      renderSyncIndicator(state, toasts);
      return;
    }

    const subject = familySubject();
    noteFamilySubject(subject?.id ?? null);
    const family = subject !== null;
    const shown = shownIndex(family);
    renderTabBar(ui.rightTabs, shown, family);
    renderSyncIndicator(state, toasts);

    // Persist tab snapshot to localStorage when either the array reference
    // or the active index changes. Survives page reloads (DESIGN_MAPS.md §5).
    if (ui.rightTabs !== lastPersistedTabsRef || ui.rightActiveIndex !== lastPersistedActiveIndex) {
      savePersistedRightTabs(ui.rightTabs, ui.rightActiveIndex);
      lastPersistedTabsRef = ui.rightTabs;
      lastPersistedActiveIndex = ui.rightActiveIndex;
    }

    // Staleness flip → force a body remount. Without this, when the user
    // switches back to the world that owns a stale map tab, the tab kind +
    // mapId don't change but the underlying data did (map is now in
    // elements). tabKey-based short-circuit would skip the remount and the
    // stale pane would persist forever. See DESIGN_MAPS.md §5.
    const where = frontMapIs(state);
    if (lastActiveStale !== null && lastActiveStale !== where) {
      lastTabKey = null;
    }
    lastActiveStale = where;

    // Active map's canvas DIMS flip → dispose + remount with fresh manager.
    // The Leaflet2DManager freezes canvasWidth/canvasHeight at construction;
    // when an image URL is added to a no-image map (or replaced with one of
    // different dims), the underlying map.width/height auto-update via
    // applyMapBackground's decode-and-store path. The manager's internal
    // canvasHeight stays stale → leafletToStorage uses the wrong Y-flip →
    // pins stored at click-time have coords valid for the OLD canvas but
    // misplace on reload when the manager is built with the NEW dims.
    // Dispose+remount aligns the manager's canvas with current map dims.
    const activeTab = ui.rightTabs[ui.rightActiveIndex];
    if (activeTab?.kind === 'map' && where === 'here') {
      const m = state.data.elements.find((e): e is WorldMap => e.type === 'map' && e.id === activeTab.mapId);
      const frame = m ? drawnFrame(m) : null;
      const newDimsKey = frame ? `${frame.w}x${frame.h}` : null;
      if (lastActiveMapDimsKey !== null && newDimsKey !== null && lastActiveMapDimsKey !== newDimsKey) {
        // The saved camera targets the OLD coordinate space — restoring it
        // after the remount teleports the view somewhere meaningless on the
        // new canvas. Clear it so the remount lands fit-to-image.
        clearCameraState(activeTab.mapId);
        disposeMapTab(activeTab.mapId);
        lastTabKey = null;
      }
      lastActiveMapDimsKey = newDimsKey;
    } else {
      lastActiveMapDimsKey = null;
    }

    const t = ui.rightTabs[shown];
    const tabKey = tabKeyOf(t);
    if (tabKey === lastTabKey) return;
    lastTabKey = tabKey;

    unmountActive?.();
    unmountActive = null;

    if (!t || t.kind === 'map-index') {
      // Leaving any map context — close the visual-settings popover since
      // it represents a specific map's prefs and has nothing to target.
      closeVisualSettingsPopover();
      unmountActive = mountMapIndexTab(pane, toasts);
    } else if (t.kind === 'context') {
      closeVisualSettingsPopover();
      unmountActive = mountContextTab({ pane, toasts });
    } else if (t.kind === 'family') {
      closeVisualSettingsPopover();
      unmountActive = mountFamilyTab({ pane, toasts });
    } else {
      // mountMapTab is non-returning (manages its own lifecycle via cache).
      mountMapTab(pane, t.mapId, toasts);
      // If the visual settings popover is open, re-target it at the newly-
      // active map so the user sees the new map's prefs without having to
      // close + reopen. Deferred to a microtask so the new map-tab's mount
      // (which creates the cache entry asynchronously via `entry.ready`)
      // has a chance to register before we read mapTabCache.
      queueMicrotask(() => {
        const newEntry = mapTabCache.get(t.mapId);
        if (newEntry) retargetVisualSettingsPopover(newEntry);
      });
    }
  }

  // Rebuilt only when it would come out different (conv. 146): a
  // rebuild between a press and its release loses the click. The handlers
  // capture each tab and its index, which the key holds; the rest they read
  // at the click.
  const tabBarGate = renderGate();

  function renderTabBar(tabs: RightTabRef[], activeIndex: number, family: boolean): void {
    const { data: { elements, loading }, active, registry } = getState();
    const drawn = tabs.map((t) => {
      if (t.kind !== 'map') return [t.kind];
      const m = elements.find(e => e.type === 'map' && e.id === t.mapId);
      return [t.kind, t.mapId, t.label ?? null, !!m, m?.name ?? null, t.worldId === active?.worldId || (registry.worlds.find(w => w.id === t.worldId)?.name ?? null)];
    });
    const beneath = shownBeneath();
    if (!tabBarGate.changed([JSON.stringify([activeIndex, family, drawn, beneath, loading])])) return;
    // Drawn anew under the focus, the same press has it again.
    const focused = tabBar.contains(document.activeElement) ? document.activeElement as HTMLElement : null;
    const again = focused?.classList.contains('atlas-tab-back') ? '.atlas-tab-back'
      : focused?.dataset.tabMapId ? `[data-tab-map-id="${CSS.escape(focused.dataset.tabMapId)}"]`
      : focused?.dataset.tabKind ? `[data-tab-kind="${focused.dataset.tabKind}"]` : null;
    drawTabs(tabs, activeIndex, family, beneath);
    if (again) tabBar.querySelector<HTMLElement>(again)?.focus({ preventScroll: true });
  }

  function drawTabs(tabs: RightTabRef[], activeIndex: number, family: boolean, beneath: ReturnType<typeof shownBeneath>): void {
    tabBar.innerHTML = '';
    // The way back where the drawer covers all of it (a phone; shown by CSS, as the strip's own toggles are).
    const back = document.createElement('button');
    back.type = 'button';
    back.className = 'atlas-tab-back';
    back.title = `Back to ${beneath.name}`;
    back.setAttribute('aria-label', back.title);
    back.innerHTML = `<span class="material-symbols-outlined" aria-hidden="true">${beneath.icon}</span>`;
    back.addEventListener('click', backFromRightPane);
    tabBar.appendChild(back);
    // This world's own first: on a phone the tabs of other worlds' maps pushed its map out of sight.
    const state = getState();
    const listed = tabs.map((tab, idx) => ({ tab, idx, other: ofAnotherWorld(tab, state) }));
    [...listed.filter(t => !t.other), ...listed.filter(t => t.other)].forEach(({ tab, idx, other }) => {
      if (tab.kind === 'family' && !family) return;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'atlas-tab' + (idx === activeIndex ? ' active' : '');
      btn.setAttribute('data-tab-index', String(idx));
      if (tab.kind === 'map-index') {
        btn.setAttribute('data-tab-kind', 'map-index');
        btn.innerHTML = `<span class="material-symbols-outlined">view_list</span><span>Maps</span>`;
        btn.addEventListener('click', () => {
          patchSlice('ui', { ...getState().ui, rightActiveIndex: idx });
        });
        tabBar.appendChild(btn);
        return;
      }
      if (tab.kind === 'context') {
        btn.setAttribute('data-tab-kind', 'context');
        btn.innerHTML = `<span class="material-symbols-outlined">hub</span><span>Web</span>`;
        btn.title = 'Web · graph + details for the active element or narrative';
        btn.addEventListener('click', () => {
          patchSlice('ui', { ...getState().ui, rightActiveIndex: idx });
        });
        tabBar.appendChild(btn);
        return;
      }
      if (tab.kind === 'family') {
        btn.setAttribute('data-tab-kind', 'family');
        btn.innerHTML = `<span class="material-symbols-outlined">family_history</span><span>Family</span>`;
        btn.title = 'Family · parents, marriages and children of this character';
        btn.addEventListener('click', () => {
          patchSlice('ui', { ...getState().ui, rightActiveIndex: idx });
        });
        tabBar.appendChild(btn);
        return;
      }
      btn.setAttribute('data-tab-kind', 'map');
      btn.setAttribute('data-tab-map-id', tab.mapId);
      const m = getState().data.elements.find((e): e is WorldMap => e.type === 'map' && e.id === tab.mapId);
      // STALE = the world's elements no longer contain this map id (deleted
      // elsewhere, never restored after a stale-tab persist, or a sync swap
      // that didn't migrate). Visual: darkened tab with click-to-close
      // affordance per DESIGN_MAPS.md §10b MR.
      // Not read yet is not gone: while the world loads, only another world's tab is known to be none of its own.
      const isStale = !m && (other || !state.data.loading);
      if (isStale) btn.classList.add('atlas-tab-stale');
      // A tab's name alone: the map's own name or its unnamed form; a map not in the world keeps the
      // label it was opened with, or says it is missing.
      const label = m ? nameOrUnnamed(m, { start: true }) : (tab.label || missingLabel('map'));
      // The × answers a mouse; the keyboard's close is Delete on the focused tab.
      btn.innerHTML = `<span class="material-symbols-outlined">${isStale ? 'cloud_off' : 'map'}</span><span>${escapeText(label)}</span><span class="atlas-tab-close" data-role="close" aria-hidden="true">×</span>`;
      btn.setAttribute('aria-keyshortcuts', 'Delete');
      btn.addEventListener('keydown', (e) => {
        if (e.key !== 'Delete' || e.repeat || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
        e.preventDefault();
        if (tab.kind !== 'map') return;
        closeMapTab(idx, tab.mapId);
        // The bar redrew in the patch: focus goes to the tab now active, never the page.
        tabBar.querySelector<HTMLElement>('.atlas-tab.active')?.focus({ preventScroll: true });
      });
      if (isStale) {
        const owner = other && tab.worldId ? state.registry.worlds.find(w => w.id === tab.worldId)?.name : undefined;
        btn.title = owner ? `A map of ${owner}. Click to close its tab`
          : other ? 'A map of another world. Click to close its tab'
          : 'This map is no longer in this world. Click to close its tab';
      }
      const closeEl = btn.querySelector<HTMLElement>('[data-role="close"]');
      closeEl?.addEventListener('click', (e) => {
        e.stopPropagation();
        e.preventDefault();
        if (tab.kind === 'map') closeMapTab(idx, tab.mapId);
      });
      // Stale tabs: ANY click on the tab body (not the lock — there's none —
      // and not the explicit close ×) closes the tab. Active-on-click would
      // just show the same "missing map" pane, which is dead-end UX.
      if (isStale) {
        btn.addEventListener('click', () => {
          if (tab.kind === 'map') closeMapTab(idx, tab.mapId);
        });
      } else {
        btn.addEventListener('click', () => {
          patchSlice('ui', { ...getState().ui, rightActiveIndex: idx });
        });
      }
      // Middle-click (auxiliary button, e.button === 1) on a non-pinned map
      // tab closes it. Standard browser-tab QOL. Use `mousedown` so we don't
      // require the user to also release inside the button — same behavior
      // every browser tab strip has. preventDefault stops the OS-level
      // middle-click autoscroll cursor from popping in.
      if (tab.kind === 'map') {
        btn.addEventListener('mousedown', (e) => {
          if (e.button !== 1) return;
          e.preventDefault();
          closeMapTab(idx, tab.mapId);
        });
        // Also block the auxclick that Chrome fires on middle-mouse so it
        // doesn't bubble to anything default (paste-on-middle in some
        // contexts).
        btn.addEventListener('auxclick', (e) => {
          if (e.button === 1) e.preventDefault();
        });
        // Right-click → select this map ELEMENT (navigate to element-detail).
        // Symmetric with the map-index tree row's right-click. Left-click
        // activates the tab; right-click is the "edit this map's fields"
        // gesture. Skip for stale tabs (no element to select).
        if (!isStale) {
          btn.addEventListener('contextmenu', (e) => {
            e.preventDefault();
            const worldId = getState().active?.worldId;
            if (!worldId || tab.kind !== 'map') return;
            patchSlice('ui', { ...getState().ui, selectedElementId: tab.mapId, sidebarMode: 'elements' });
            navigate(elementHash(worldId, tab.mapId));
          });
        }
      }
      tabBar.appendChild(btn);
    });
    // The bar scrolls: the tab just opened is brought whole into it (the third tab on a phone began at its edge).
    const active = tabBar.querySelector<HTMLElement>('.atlas-tab.active');
    if (!active) return;
    const bar = tabBar.getBoundingClientRect();
    const tab = active.getBoundingClientRect();
    // The way back stands over the row's beginning, however far it is scrolled.
    const left = bar.left + back.getBoundingClientRect().width;
    if (tab.right > bar.right) tabBar.scrollLeft += tab.right - bar.right;
    else if (tab.left < left) tabBar.scrollLeft -= left - tab.left;
  }

  const unsubState = subscribe(render);
  // The family tab stands on a Character's page alone, and the page is the address.
  const unsubHash = onHashChange(render);
  render();
  return () => {
    unsubState();
    unsubHash();
    unmountActive?.();
  };
}

function closeMapTab(idx: number, mapId: string): void {
  // If the URL still names this map, leave the map route first so the
  // app-shell doesn't immediately re-open the tab via ensureMapTabOpen.
  const route = parseHash(window.location.hash);
  if (route.mode === 'map' && route.mapId === mapId && route.worldId) {
    navigate(worldHash(route.worldId));
  }
  const ui = getState().ui;
  // The chosen tab goes on being chosen, seen or not. Where it is the one that closes, what is on screen stays: the map
  // list, if it was another world's.
  const shown = ui.rightActiveIndex === idx ? frontIndex(getState()) : ui.rightActiveIndex;
  const next = [...ui.rightTabs];
  next.splice(idx, 1);
  const active = shown >= idx ? Math.max(0, shown - 1) : shown;
  patchSlice('ui', { ...getState().ui, rightTabs: next, rightActiveIndex: active });
  disposeMapTab(mapId);
}

/**
 * Sync pill — fixed-positioned (bottom-right) via legacy `.atlas-sync-pill`
 * CSS. Mounts once to document.body and updates in place.
 *
 * State derivation:
 * - No active world → hidden (`data-state="none"`)
 * - Active world is local-only → `data-state="local"`, label "local"
 * - Active world is api-linked → label + state derived from `state.sync.activeSync`
 *   (SyncEngineState.kind): idle→synced, syncing→saving, paused→offline, error→error.
 *   Falls back to `linked` if no engine state has reported yet.
 */
/**
 * The pill's inside is rewritten only when it would come out different (conv.
 * 146): a badge rebuilt between a press and its release handed the click
 * to the pill, which refreshed instead of opening the review. The pill itself
 * persists; the world is a part because the badges' listeners capture it.
 * Returns whether it wrote.
 */
const pillGate = renderGate();
function writePill(pill: HTMLElement, html: string, worldId: string | null): boolean {
  if (!pillGate.changed([html, worldId])) return false;
  // The pill's actions are buttons a keyboard reaches; a rewrite (the ticker's
  // "1m ago") puts focus back on the same one, never on the page.
  const focused = pill.contains(document.activeElement)
    ? (document.activeElement as HTMLElement).closest<HTMLElement>('[data-role]')?.dataset.role
    : undefined;
  pill.innerHTML = html;
  // A badge whose count fell to 0 is gone: focus goes to the pill's other
  // door, the refresh button, rather than falling to the page.
  if (focused) (pill.querySelector<HTMLElement>(`[data-role="${focused}"]`) ?? pill.querySelector<HTMLElement>('[data-role="refresh"]'))?.focus({ preventScroll: true });
  return true;
}

function renderSyncIndicator(state: ReturnType<typeof getState>, toasts: ToastManager): void {
  let pill = document.querySelector<HTMLElement>('[data-role="sync-pill"]');
  if (!pill) {
    pill = document.createElement('div');
    pill.setAttribute('data-role', 'sync-pill');
    pill.className = 'atlas-sync-pill';
    // The pill lives in the sidebar footer alongside the gear and the
    // reset-layout button (anchored right via margin-left:auto in CSS). Falls
    // back to document.body only if the shell hasn't mounted yet (test envs
    // that bypass the shell, etc.).
    const target = document.querySelector('.atlas-sidebar-footer') ?? document.body;
    target.appendChild(pill);
    pillGate.reset();
  }
  // Schedule a periodic tick so "synced 3m ago" ages naturally. State doesn't
  // re-render on its own; we just re-run this function from a 30s interval.
  // Idempotent — only one timer at a time.
  ensureSyncPillTicker(toasts);
  ensurePendingPushListener(toasts);
  const active = state.active;
  if (!active) {
    pill.dataset.state = 'none';
    writePill(pill, '', null);
    pill.removeAttribute('data-clickable');
    return;
  }
  const entry = state.registry.worlds.find(w => w.id === active.worldId);
  const linked = entry?.state === 'api-linked';
  // A view-only copy (conv. 177): it says what it is, and has nothing to refresh from.
  if (entry?.copy_of) {
    pill.dataset.state = 'view';
    const worldHere = state.registry.worlds.some(w => w.id !== entry.id && !w.copy_of && worldIsCopiedBy(w, entry.copy_of!));
    const fromMemory = isMemoryWorld(entry);
    pill.title = fromMemory ? MEMORY_WORLD_LINE : copyLine(entry.name, entry.copy_of, worldHere);
    writePill(pill, `
      <span class="atlas-sync-pill-dot"></span>
      <span class="material-symbols-outlined atlas-sync-pill-eye" aria-hidden="true">visibility</span>
      <span>${fromMemory ? 'View only' : 'Copy, view only'}</span>
    `, active.worldId);
    pill.removeAttribute('data-clickable');
    return;
  }
  if (!linked) {
    pill.dataset.state = 'local';
    pill.title = filesWhereOf(entry) === 'browser'
      ? (import.meta.env.VITE_ATLAS_SHELL ? appWords('pill.localInside') : 'Local world: kept in this browser')
      : 'Local world: the folder is the source of truth';
    writePill(pill, `
      <span class="atlas-sync-pill-dot"></span>
      <span>Local</span>
    `, active.worldId);
    pill.removeAttribute('data-clickable');
    return;
  }

  // View-only world: the pill says what this world IS — read-only —
  // rather than mapping the engine's save states (nothing ever saves up).
  // Click still refreshes (pull-only).
  if (entry?.api?.read_only) {
    pill.dataset.state = 'view';
    pill.dataset.clickable = 'true';
    pill.title = "View-only world: you can read everything, edit nothing · click to refresh";
    writePill(pill, `
      <span class="atlas-sync-pill-dot"></span>
      <span class="material-symbols-outlined atlas-sync-pill-eye">visibility</span>
      <span>View only</span>
      <button type="button" class="atlas-sync-pill-refresh" data-role="refresh" aria-label="Refresh from OnlyWorlds"><span class="material-symbols-outlined">refresh</span></button>
    `, active.worldId);
    const refreshView = async (): Promise<void> => {
      try {
        const result = await pullNowAndRefresh();
        if (!result) { surfaceSyncUnavailable(toasts); return; }
        if (upToDate(result)) toasts.info('Already up to date');
      } catch (err) {
        console.warn('[right-pane] view-only refresh failed:', err);
        showProblem(err, { doing: 'refreshing from OnlyWorlds', worldId: active.worldId, retry: refreshView, toasts });
      }
    };
    pill.onclick = refreshView;
    return;
  }

  // api-linked: surface engine state if available.
  const engine = state.sync.activeSync;
  const conflictCount = state.sync.activeConflictsCount;
  // Inside a 429's wait an idle engine is waiting, never "Synced just now": the pill says the wait.
  const wait = engine?.kind === 'idle' ? getCurrentSyncEngine()?.rateWaitNow() : null;
  const mapped = wait
    ? { dataState: 'pending', label: 'Waiting', title: rateWaitLine(wait.pin, wait.leftMs, filesWhereOf(entry) === 'browser' ? (import.meta.env.VITE_ATLAS_SHELL ? appWords('pill.savedInside.frag') : 'in this browser') : 'in the folder', pinWhoOf(entry)) }
    : mapEngineStateToPill(engine);
  // A key refused as revoked while a sign-in that ended stands (2026-12-05, R4): the title says so, as the toast
  // does. Read at each draw: R1 may let the token go after the round's refusal.
  const endedKey = engine?.kind === 'error' && engine.auth_reason === 'key_revoked' && !isSeatWorld(entry) && signInEndedMark(state.registry);
  const base = endedKey ? { ...mapped, title: KEY_SIGN_IN_ENDED_PILL } : mapped;
  // An idle engine with nothing answered yet reads Linked (R5), and conflicts kept from before still lead.
  const idleQuiet = base.dataState === 'synced' || (engine?.kind === 'idle' && !wait && base.dataState === 'api');
  // Pending conflicts override "synced" — sync is technically idle but the
  // user has unresolved divergence. Show warm "review N" label instead of
  // misleading green-synced.
  const { dataState, label, title } = conflictCount > 0 && idleQuiet
    ? {
        dataState: 'pending',
        label: `Review ${conflictCount}`,
        title: `${conflictCount} unresolved conflict${conflictCount === 1 ? '' : 's'} · click ⚠ to resolve`,
      }
    : base;
  pill.dataset.state = dataState;
  pill.dataset.clickable = 'true';
  // The click's own test: an errored engine opens Settings (no engine says why in a toast).
  const errored = engine?.kind === 'error';
  // The account PIN refused (never a seat's secret): the fix is putting it in again, on the OnlyWorlds tab.
  const pinRefused = engine?.kind === 'error' && engine.auth_reason === 'pin' && !isSeatWorld(entry);
  // A press while a round runs does nothing (the round is already asking), so
  // neither the title nor the button offers one then.
  const busyRound = engine?.kind === 'syncing';
  // Add PIN's title already says what its press does (it asks for the PIN here, 1.125.0).
  pill.title = title + (conflictCount > 0 || busyRound || wait || dataState === 'add-pin' ? '' : errored ?(pinRefused ? ' · click to put in the account PIN again in Settings, OnlyWorlds' : ' · click to see why in Settings') : ' · click to refresh from OnlyWorlds');
  // Each badge's title is its name, so a screen reader says it once.
  const conflictName = `Review ${conflictCount} conflict${conflictCount === 1 ? '' : 's'}`;
  const conflictBadge = conflictCount > 0
    ? `<button type="button" class="atlas-sync-pill-conflict" data-role="review-conflicts" title="${conflictName}" aria-label="${conflictName}">⚠ ${conflictCount}</button>`
    : '';
  // Elements still not syncing: the place to come back to after a
  // failure toast. A first busy-file failure is left out: it usually clears
  // by itself in the next round, which is why its toast stays quiet too.
  const issueCount = issuesFor(active.worldId).filter(i => i.kind !== 'file_busy' || i.rounds > 1).length;
  const issueName = `${issueCount} change${issueCount === 1 ? '' : 's'} not syncing: see why`;
  const issueBadge = issueCount > 0
    ? `<button type="button" class="atlas-sync-pill-conflict atlas-sync-pill-issues" data-role="sync-issues" title="${issueName}" aria-label="${issueName}">⚠ ${issueCount}</button>`
    : '';
  // The refresh button is the keyboard's way to the pill's click, so its name
  // says what that click does now: push a waiting save, open Settings on an
  // error, or refresh (a paused engine says why nothing came). While a round
  // runs it presses nothing: it says so and is marked disabled, keeping its
  // place for the keyboard.
  const roundOnly = busyRound && !currentPendingPush;
  // The Add PIN pill's button asks for the PIN (1.125.0): its name says so, never a refresh.
  const refreshName = dataState === 'add-pin' ? 'Add your account PIN'
    : currentPendingPush ? 'Save to OnlyWorlds now'
    : errored ? (pinRefused ? 'Put in the account PIN again in Settings, OnlyWorlds' : 'See why in Settings')
    : roundOnly ? `${syncPhaseWords(engine?.kind === 'syncing' ? engine.phase : undefined)} now`
    : 'Refresh from OnlyWorlds';
  // "Review N" is the badge's name too: the label is not said twice.
  const labelHidden = conflictCount > 0 && idleQuiet ? ' aria-hidden="true"' : '';
  // The badges' listeners go on with the markup that made them; a skipped
  // write keeps both (conv. 146).
  const wrote = writePill(pill, `
    <span class="atlas-sync-pill-dot"></span>
    <span${labelHidden}>${label}</span>
    ${conflictBadge}
    ${issueBadge}
    <button type="button" class="atlas-sync-pill-refresh" data-role="refresh" aria-label="${refreshName}"${roundOnly ? ' aria-disabled="true"' : ''}><span class="material-symbols-outlined">refresh</span></button>
  `, active.worldId);
  if (wrote) pill.querySelector<HTMLElement>('[data-role="sync-issues"]')?.addEventListener('click', (e) => {
    e.stopPropagation();
    navigate(settingsHash(active.worldId, 'world'));
  });

  // Pending-push decay ring: if the engine has a debounced push scheduled,
  // surface it via a `data-pending="true"` attribute + `--decay-fraction` CSS
  // var. The conic-gradient ring around the dot fills as time elapses; the
  // rAF tick (ensurePendingPushListener) keeps the var updated smoothly.
  if (currentPendingPush) {
    pill.dataset.pending = 'true';
    const remaining = currentPendingPush.scheduledAt - Date.now();
    const debounceMs = Math.max(1, currentPendingPush.debounceMs);
    const elapsed = Math.max(0, Math.min(debounceMs, debounceMs - remaining));
    pill.style.setProperty('--decay-fraction', String(elapsed / debounceMs));
    pill.title = `Saving to OnlyWorlds in ${Math.max(0, Math.ceil(remaining / 1000))}s · click to save now`;
  } else {
    pill.dataset.pending = 'false';
    pill.style.removeProperty('--decay-fraction');
  }

  // Conflict badge click — open the review modal. Caller stops propagation
  // so the pill's parent click handler doesn't fire a refresh.
  if (wrote) pill.querySelector<HTMLElement>('[data-role="review-conflicts"]')?.addEventListener('click', (e) => {
    e.stopPropagation();
    void openConflictReview(toasts);
  });

  // Click anywhere on the pill triggers a manual pull (when not already syncing).
  // Special case: during a pending push, click flushes the debounce instead —
  // the user is saying "push now, don't wait" rather than "fetch from server."
  pill.onclick = async () => {
    const eng = getCurrentSyncEngine();
    if (!eng) {
      surfaceSyncUnavailable(toasts);
      return;
    }
    // Inside a 429's wait a press sends nothing and says the wait (an errored pill still opens Settings).
    if (state.sync.activeSync?.kind !== 'error' && sayRateWait()) return;
    if (currentPendingPush) {
      const pushNow = async (): Promise<void> => {
        try {
          await eng.flushPendingPush();
        } catch (err) {
          console.warn('[right-pane] push now failed:', err);
          showProblem(err, { doing: 'saving to OnlyWorlds', worldId: active.worldId, savedLocally: true, retry: pushNow, toasts });
        }
      };
      await pushNow();
      return;
    }
    const cur = state.sync.activeSync;
    // An errored pill says why in Settings → World, with the fix:
    // a pull cannot help a dead key or a damaged file. A refused PIN sends
    // nothing either: its press opens the OnlyWorlds tab, where the PIN goes in again.
    if (cur?.kind === 'error') {
      navigate(settingsHash(active.worldId, pinRefused ? 'onlyworlds' : 'world'));
      return;
    }
    if (cur?.kind === 'syncing') {
      // Already in flight; the engine will dedupe but no need to fire again.
      return;
    }
    if (cur?.kind === 'paused') {
      toasts.info(pausedPressLine(cur));
      return;
    }
    try {
      const result = await pullNowAndRefresh();
      if (!result) {
        surfaceSyncUnavailable(toasts);
        return;
      }
      // pullNowAndRefresh fires the "pulled N" toast itself (so cadence /
      // pull-on-activate / catch-up pulls also surface). Pill-click adds ONLY
      // the "already up to date" affordance — it's a manual-only signal that
      // would spam if it fired on every cadence tick.
      //
      // `upToDate` counts pushes too: the engine's inFlight dedup means a
      // pillClick that fires during a debounced push round returns the push's
      // shared promise (push-shaped result, pulled.* all zero). (SYNC_NOTES M2.)
      if (upToDate(result)) {
        toasts.info('Already up to date');
      }
    } catch (err) {
      console.warn('[right-pane] refresh failed:', err);
      showProblem(err, { doing: 'refreshing from OnlyWorlds', worldId: active.worldId, savedLocally: true, retry: () => { void pullNowAndRefresh().catch(e => showProblem(e, { doing: 'refreshing from OnlyWorlds', worldId: active.worldId, savedLocally: true, toasts })); }, toasts });
    }
  };
}

/** A running round's verb, as the pill's label reads it ("Saving…" for a push, else "Fetching…"). */
function syncPhaseWords(phase: string | undefined): string {
  return phase === 'push' ? 'Saving to OnlyWorlds' : 'Fetching from OnlyWorlds';
}

/** The pill's words for an engine state. Exported for tests. */
export function mapEngineStateToPill(
  engine: ReturnType<typeof getState>['sync']['activeSync']
): { dataState: string; label: string; title: string } {
  if (!engine) {
    // No engine state — distinguish "still spinning up" from "can never
    // spin up" (Titus's find, 2026-07-19: a linked world with no PIN
    // said 'engine starting up' forever). diagnoseSyncUnavailable knows.
    const reason = diagnoseSyncUnavailable();
    if (reason?.kind === 'pin-missing') {
      // A state a person can choose (an owner's open from onlyworlds.com asks no PIN, 1.125.0): plain,
      // never an error, and its press asks for the PIN here (`surfaceSyncUnavailable`).
      return { dataState: 'add-pin', label: 'Add PIN', title: ADD_PIN_TITLE };
    }
    if (reason?.kind === 'seat-secret-missing') {
      return { dataState: 'error', label: 'Not syncing', title: SEAT_SECRET_MISSING_LINE };
    }
    return {
      dataState: 'api',
      label: 'Linked',
      title: 'Linked to OnlyWorlds · sync is starting',
    };
  }
  switch (engine.kind) {
    case 'idle': {
      // Synced only after a round answered (2026-12-05, R5): a new engine starts idle, and with pull-on-open
      // and the cadence off by default no round runs at open, so "Synced" once stood over nothing but
      // refusals. Until one answers, the no-engine words.
      if (!engine.last_sync_at) return { dataState: 'api', label: 'Linked', title: NO_ROUND_YET_TITLE };
      // Surface "synced 3m ago" inline on the pill — the timestamp used to
      // live only in the tooltip, hiding the most useful signal (is sync
      // recent?) behind a hover. Relative-time helper falls back to a
      // wall-clock label once entries age past the hour.
      return {
        dataState: 'synced',
        label: `Synced ${formatRelative(engine.last_sync_at)}`,
        title: `Last synced ${formatTime(engine.last_sync_at)}`,
      };
    }
    case 'syncing':
      return {
        dataState: 'saving',
        label: engine.phase === 'push' ? 'Saving…' : 'Fetching…',
        // The label, the title and the refresh button's name say the same verb (Saving or Fetching).
        title: `${syncPhaseWords(engine.phase)}${engine.progress ? `, ${engine.progress.done} of ${engine.progress.total}` : ''}`,
      };
    case 'paused':
      if (engine.reason === 'held' && engine.held_for === 'disk') {
        return { dataState: 'pending', label: 'Waiting', title: 'Many files changed on disk. Upload them or pause sync, from the element list.' };
      }
      if (engine.reason === 'held' && engine.held_for === 'move') {
        return { dataState: 'saving', label: 'Moving', title: 'Moving this world to a folder. Sync resumes when it finishes.' };
      }
      if (engine.reason === 'held' && engine.held_for === 'download') {
        return { dataState: 'saving', label: 'Saving a copy', title: 'Saving this world as one file. Sync resumes when it finishes.' };
      }
      if (engine.reason === 'held') {
        return { dataState: 'saving', label: 'Updating ids', title: 'Giving elements new ids. Sync resumes when it finishes. If it does not, Settings can finish it.' };
      }
      return {
        dataState: 'pending',
        label: engine.reason === 'network' ? 'Offline' : 'Paused',
        title: engine.pending_changes
          ? `${engine.reason === 'network' ? 'Offline' : 'Paused'} · ${engine.pending_changes} pending`
          : engine.reason === 'network'
            ? 'Offline'
            : 'Paused · local edits queued',
      };
    case 'error':
      return {
        dataState: 'error',
        label: 'Sync stopped',
        title: engine.message,
      };
  }
}

/**
 * Single-shared interval to age the pill's "synced X ago" label without
 * needing the state to mutate. Kept module-scoped so re-mounts (world switch,
 * shell reset) don't multiply timers. Tick every 30s — fine resolution for
 * minute-level ages; cheap enough that the wall-clock interval doesn't
 * contend with anything.
 */
let syncPillTickerHandle: ReturnType<typeof setInterval> | null = null;
function ensureSyncPillTicker(toasts: ToastManager): void {
  if (syncPillTickerHandle !== null) return;
  syncPillTickerHandle = setInterval(() => {
    // Only re-render when there is a pill mounted; otherwise the tick is a
    // no-op (cheap).
    if (!document.querySelector('[data-role="sync-pill"]')) return;
    try { renderSyncIndicator(getState(), toasts); } catch { /* defensive */ }
  }, 30_000);
}

/**
 * Pending-push state mirrored from `atlas:pending-push` CustomEvent. Pill
 * renders a decay ring around its dot while this is non-null; ring fill is
 * driven by `--decay-fraction` updated each animation frame.
 */
let currentPendingPush: { scheduledAt: number; debounceMs: number } | null = null;
let pendingPushRafHandle: number | null = null;
let pendingPushListenerInstalled = false;

function ensurePendingPushListener(toasts: ToastManager): void {
  if (pendingPushListenerInstalled) return;
  pendingPushListenerInstalled = true;
  document.addEventListener('atlas:pending-push', ((e: CustomEvent) => {
    const detail = e.detail as { scheduledAt: number | null; debounceMs: number };
    currentPendingPush = detail.scheduledAt === null
      ? null
      : { scheduledAt: detail.scheduledAt, debounceMs: detail.debounceMs };
    try { renderSyncIndicator(getState(), toasts); } catch { /* defensive */ }
    if (currentPendingPush) startDecayTick(toasts);
    else stopDecayTick();
  }) as EventListener);
}

function startDecayTick(toasts: ToastManager): void {
  if (pendingPushRafHandle !== null) return;
  const tick = (): void => {
    if (!currentPendingPush) {
      pendingPushRafHandle = null;
      return;
    }
    const pill = document.querySelector<HTMLElement>('[data-role="sync-pill"]');
    if (pill) {
      const remaining = currentPendingPush.scheduledAt - Date.now();
      const debounceMs = Math.max(1, currentPendingPush.debounceMs);
      const elapsed = Math.max(0, Math.min(debounceMs, debounceMs - remaining));
      pill.style.setProperty('--decay-fraction', String(elapsed / debounceMs));
      // Update the time-left tooltip — rounded to nearest second so it
      // doesn't flicker every frame.
      pill.title = `Saving to OnlyWorlds in ${Math.max(0, Math.ceil(remaining / 1000))}s · click to save now`;
    }
    pendingPushRafHandle = requestAnimationFrame(tick);
  };
  pendingPushRafHandle = requestAnimationFrame(tick);
}

function stopDecayTick(): void {
  if (pendingPushRafHandle !== null) {
    cancelAnimationFrame(pendingPushRafHandle);
    pendingPushRafHandle = null;
  }
}

function formatTime(iso: string): string {
  try {
    const d = new Date(iso);
    return d.toLocaleTimeString();
  } catch {
    return iso;
  }
}

/**
 * Human-readable "X seconds/minutes/hours ago" for the sync pill label.
 * Returns `null` if the timestamp is unparseable or in the future (don't
 * surface confusing negative ages — fall back to the static label).
 *
 * Buckets: <10s → "just now", <60s → "Ns ago", <60m → "Nm ago",
 * <24h → "Nh ago", otherwise local date.
 */
function formatRelative(iso: string): string | null {
  try {
    const then = new Date(iso).getTime();
    if (!Number.isFinite(then)) return null;
    const deltaMs = Date.now() - then;
    if (deltaMs < 0) return null;
    if (deltaMs < 10_000) return 'just now';
    if (deltaMs < 60_000) return `${Math.floor(deltaMs / 1000)}s ago`;
    if (deltaMs < 3_600_000) return `${Math.floor(deltaMs / 60_000)}m ago`;
    if (deltaMs < 86_400_000) return `${Math.floor(deltaMs / 3_600_000)}h ago`;
    return new Date(then).toLocaleDateString();
  } catch {
    return null;
  }
}


