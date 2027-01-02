/**
 * Minimal observable state store.
 *
 * Reads via `getState()`, writes via `patchSlice(key, partial)`. Every
 * subscriber fires on every patch (there are no selectors; an earlier line
 * here described a `select()` that never existed, since corrected). A
 * subscriber that must not repaint on unrelated patches memoises its own
 * inputs (DESIGN_LAWS conv. 103).
 *
 * Force-rerender pattern (documented in DESIGN convention #2): to nudge a
 * subscriber that depends on a stable object, patch with a fresh reference
 * for the value they're watching. For elements specifically: replace
 * `data.elements` with a new array reference after every mutation.
 */

import { DEFAULT_MUTED_TYPES } from './type-mutes';
import type { MadeBy } from './made-by';
import { WORLD_STYLES_VERSION, type WorldStyles } from './world-styles';
import type { WorldsRegistry, WorldMeta, Element, ElementType, SyncEngineState, RightTabRef, AccountWorldRow } from './types';
import { defaultRegistry } from './types';

// Re-export so existing imports (`import { RightTabRef } from '../core/state'`)
// continue to work after the type moved to types.ts to avoid a registry
// dependency cycle.
export type { RightTabRef };

/**
 * Middle pane mode = "room". See DESIGN.md "Rooms" section.
 * - welcome: pre-world first-launch CTA
 * - home: world home base (default for active worlds)
 * - element: schema-driven element detail
 * - writing: book/chapter/scene authorship (see DESIGN_WRITING.md)
 * - timeline: full timeline view
 * - knowledge: who-knows-what room (see DESIGN_KNOWLEDGE.md)
 * - search: cross-world search
 * - share: sharing pages — list + builder (see DESIGN_SHARING.md)
 * - import: data import (stub — mechanics in base-tool)
 * - templates: element creation templates (atlas-local)
 * - settings: settings room
 */
export type MiddleMode =
  | 'welcome'
  | 'home'
  | 'settings'
  | 'element'
  | 'timeline'
  | 'writing'
  | 'knowledge'
  | 'share'
  | 'import';
export type SidebarMode = 'worlds' | 'elements';

export interface ActiveWorldRef {
  /** Registry entry id (NOT the OW api world id). */
  worldId: string;
  /** Snapshot of `world.json`. Refreshed on edits. */
  meta: WorldMeta;
  /** True if the folder is open read/write. False = registry-known but not yet granted. */
  opened: boolean;
}

/**
 * Runtime info about the configured atlas root.
 * Presence implies a usable root has been picked AND its handle is in the vault.
 * The handle itself lives in the vault; we don't keep it in state to avoid
 * stale references after permission revocation.
 */
export interface AtlasRootRef {
  folderName: string;
  pathHint?: string;
}

/**
 * Orphan-handle signal: the vault has an atlas-root handle but localStorage
 * doesn't (e.g. user cleared site data but the folder + IDB survived). UI
 * surfaces a one-click "recover" CTA that re-grants permission and restores
 * the registry from on-disk world.json files.
 */
export interface AtlasRootRecoverableRef {
  folderName: string;
}

/**
 * In-memory cache of the active world's elements. Refreshed from the
 * FolderStore on world activation and after every mutation. Always patched
 * with a new array reference so subscribers re-fire.
 */
export interface DataState {
  elements: Element[];
  /**
   * True while a world activation is priming the cache from disk. Views with
   * an empty state MUST branch on this: "empty" and "still loading" are
   * different truths (the misleading empty-home flash, 2026-07-10).
   */
  loading?: boolean;
  /**
   * Live count while a COLD open walks the disk ("Opening world… 340 / 1,500").
   * Null/absent when idle or when the open is warm/fast. Total is a ceiling
   * (raw file count), not a promise of the final element count.
   */
  loadingProgress?: { done: number; total: number } | null;
}

/** The line every pane says while a world's files are read: the count once there is one. */
export function openingLine(progress: { done: number; total: number } | null | undefined): string {
  return progress
    ? `Opening world… ${progress.done.toLocaleString()} / ${progress.total.toLocaleString()}`
    : 'Opening world…';
}

/**
 * SyncEngine state surfaced to the UI. One entry per api-linked world that has
 * been activated this session. `activeSync` is a convenience pointer to the
 * currently-active world's engine state.
 *
 * Updates flow: SyncEngine.onStateChange → `attachSyncEngine` → patchSlice('sync', ...).
 */
export interface SyncSummaryState {
  byWorld: Record<string, SyncEngineState>;
  activeSync: SyncEngineState | null;
  /** Pending conflicts count for the active world, surfaced as a badge. */
  activeConflictsCount: number;
}

export interface UiState {
  sidebarMode: SidebarMode;
  selectedElementId: string | null;
  /** Filter chips: empty = no filter (show all), populated = restrict to these. */
  elementFilters: Set<ElementType>;
  /**
   * Muted types (core/type-mutes.ts): hidden when showing all, shown
   * when filtered to explicitly. Per world; pins + markers by default.
   */
  mutedTypes: Set<ElementType>;
  /** The list's "Made by" filter (#350, core/made-by.ts): null shows everyone. Per world. */
  madeBy: MadeBy | null;
  /** The whole views hide the parlor's room (core/parlor-room.ts `loreElements`): on by default (1.76), back on at a world switch. */
  hideRoom: boolean;
  /**
   * The list shows only proposed elements (core/review-mark.ts, conv. 168): the id of the world it
   * was asked in, so it applies only there and no way of opening another world can strand it.
   */
  proposedOnly: string | null;
  /**
   * The reading aids (the charter profile: a world's marked Charter, Guide and Domains) shown in the
   * whole views: the id of the world it was asked in, as `proposedOnly`, so they are hidden by default
   * and in every other world whatever opened it (core/parlor-room.ts `loreElements`; the 1.101 gate's G10).
   */
  showAids: string | null;
  search: string;
  /** Right-pane tabs (always begins with implicit map-index; additional are maps). */
  rightTabs: RightTabRef[];
  rightActiveIndex: number;
  /**
   * When set, the next click on the active map drops a pin for this element. With no element, each click on the
   * map `mapId` asks which Location stands there, one after another (map-put-location.ts); where one alone is left it
   * is that one (map-left-to-put.ts), unless `another` was asked for.
   */
  pinPlacement: { elementId: string } | { elementId: null; mapId: string; worldId: string; another?: true } | null;
  /**
   * When set, a zone is in edit mode on this map. Vertex dots become
   * draggable handles; segment hover overlays accept clicks for inserting
   * markers. ESC restores the snapshot taken on entry; Enter/Done commits
   * (no-op since autosave). See zone-edit-mode.ts.
   */
  zoneEditing: { zoneId: string; mapId: string } | null;
  /**
   * Transient flag: when in the writing room, the sidebar defaults to the
   * writing tree body instead of worlds/elements. Clicking Worlds or the
   * world-name toggle while in writing flips this to true so the sidebar
   * honors the explicit choice until the user leaves and re-enters writing
   * (which resets it). Never persisted — purely in-session.
   */
  sidebarWritingOverride: boolean;
  /**
   * Knowledge lens (DESIGN_KNOWLEDGE.md "Known-view lens"): when set, the
   * elements sidebar dims every element OUTSIDE this knower's knowledge —
   * the world goes dark down to what they know. Toggled from the known-view;
   * persists across rooms (exploring the dimmed world is the point); cleared
   * by the sidebar banner ×, the known-view toggle, or world switch. Never
   * persisted — purely in-session.
   */
  knowledgeLens: { knowerId: string } | null;
}

/**
 * Account-mode world list (GET /account/worlds). Offline-first law: this
 * slice only ever ADDS a section to the worlds sidebar — local rendering
 * never waits on it and an error here never blocks local work.
 */
export interface AccountWorldsState {
  status: 'idle' | 'loading' | 'ready' | 'error';
  rows: AccountWorldRow[];
  /**
   * The token the current fetch/rows belong to (R6): render triggers a fetch
   * when the registry token differs — covers both Worlds-mode mount AND
   * signing in from Settings while the sidebar is already mounted.
   */
  fetchedWithToken?: string;
  error?: string;
  /** What the error was: a token keel refused ('auth') needs Settings, not a retry. */
  errorKind?: 'auth' | 'other';
  /** Server world id of an open-flow currently in flight (row spinner + guard). */
  opening: string | null;
}

export interface AppState {
  registry: WorldsRegistry;
  /**
   * The active world's style rules (`.atlas/styles.json`, core/world-styles).
   * Its own slice, not part of `data`: every elements refresh replaces the
   * data slice whole, and the rules must outlive that.
   */
  styles: WorldStyles;
  atlasRoot: AtlasRootRef | null;
  atlasRootRecoverable: AtlasRootRecoverableRef | null;
  active: ActiveWorldRef | null;
  middleMode: MiddleMode;
  data: DataState;
  ui: UiState;
  sync: SyncSummaryState;
  accountWorlds: AccountWorldsState;
  /** The desktop app: the world pressed (or restored at the start) whose drive has not answered yet (core/drive-first.ts). */
  waitingDrive: string | null;
  /** The world the start is opening by itself: the one an address names, or the last one (core/last-place.ts). */
  returning: string | null;
  /** Toast surface state — currently unused; reserved for next bouts. */
  busy: boolean;
}

const listeners = new Set<() => void>();
let state: AppState = {
  registry: defaultRegistry(),
  styles: { version: WORLD_STYLES_VERSION, rules: [] },
  atlasRoot: null,
  atlasRootRecoverable: null,
  active: null,
  middleMode: 'welcome',
  data: { elements: [] },
  ui: {
    sidebarMode: 'worlds',
    selectedElementId: null,
    elementFilters: new Set(),
    mutedTypes: new Set(DEFAULT_MUTED_TYPES),
    madeBy: null,
    hideRoom: true,
    proposedOnly: null,
    showAids: null,
    search: '',
    rightTabs: [{ kind: 'map-index' }],
    rightActiveIndex: 0,
    pinPlacement: null,
    zoneEditing: null,
    sidebarWritingOverride: false,
    knowledgeLens: null,
  },
  sync: {
    byWorld: {},
    activeSync: null,
    activeConflictsCount: 0,
  },
  accountWorlds: { status: 'idle', rows: [], opening: null },
  waitingDrive: null,
  returning: null,
  busy: false,
};

export function getState(): AppState {
  return state;
}

export function setState(next: AppState): void {
  state = next;
  notify();
}

/**
 * Patch one top-level slice. Always allocates a new top-level state object,
 * so a subscriber that memoises its inputs by reference sees the change.
 */
export function patchSlice<K extends keyof AppState>(key: K, value: AppState[K]): void {
  state = { ...state, [key]: value };
  notify();
}

/**
 * Mirror a world.json write into the active world's meta, read as it stands
 * when the write lands, never from a snapshot taken before the await: two saves
 * in quick succession (one unit field, then the next on blur) each patched
 * their own stale copy, and the later one dropped the earlier's value from the
 * mirror while the disk held both (the units field read empty on CI).
 * A world opened meanwhile is left alone.
 */
export function patchActiveMeta(worldId: string, patch: Partial<WorldMeta>): void {
  const now = state.active;
  if (now?.worldId === worldId) patchSlice('active', { ...now, meta: { ...now.meta, ...patch } });
}

export function subscribe(fn: () => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

function notify(): void {
  for (const fn of listeners) {
    try { fn(); } catch (err) { console.error('[state] listener error:', err); }
  }
}
