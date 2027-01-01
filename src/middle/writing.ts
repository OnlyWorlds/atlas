/**
 * Writing room — single-pane editor surface.
 *
 * Sidebar takeover: the writing tree moved to the sidebar (see
 * `src/sidebar/writing-sidebar.ts`). The middle pane is now a single-column
 * surface showing the selected narrative's element-detail with a contextual
 * "+ new child" toolbar above it. When no narrative is selected, the stories
 * there are stand there by name (`writing-stories.ts`), under them what was
 * told in an Event and not gone on from (`told-go-on.ts`), and a world's only
 * story opens by itself, in the address's place.
 *
 * Setup screen (when `isWritingInitialized` is false) still mounts here.
 *
 * The model: a Narrative belongs to the writing tree iff its supertype
 * matches one of l1-l4. Tier semantics + creation flow defined in
 * `writing-helpers.ts`. See DESIGN_WRITING.md.
 */

import { getState, patchSlice, subscribe } from '../core/state';
import { worldIsViewOnly } from '../core/view-only';
import { onHashChange, parseHash, navigateInPlace, writingHash, settingsHash, type Route } from '../core/router';
import { ToastManager } from '../ui/toast-manager';
import { WritingCreateModal } from '../ui/writing-create-modal';
import { getActiveStore } from '../core/active-store';
import { refreshElementsAfterWrite } from '../sync/sync-attach';
import { mountWritingSetup } from './writing-setup';
import { saveRegistry } from '../registry/registry';
import {
  getWritingLabels,
  isWritingInitialized,
  supertypeForTier,
  buildNarrativeIndex,
  nextOrder,
  pluralize,
  type NarrativeNode,
  type WritingLabels,
} from './writing-helpers';
import { openStoryToWrite } from './story-caret';
import { buildStoryList, storyRows, STORIES_SHOWN } from './writing-stories';
import { TOLD_SHOWN } from '../core/told';
import { buildToldList, toldRows } from './told-go-on';
import { isTourFlagActive } from '../tour/tour-flag';
import { afterPress, pressHeld } from '../ui/press';
import type { Element } from '../core/types';
import { escapeText } from '../core/dom-utils';
import { mountGuideRoomBar } from './guide-room-bar';
import { noteStrandOpened } from '../core/strand-lines';
import { appWords } from '../core/app-words';

// Re-export for backward compat with any callers still importing from writing.
export { getWritingLabels } from './writing-helpers';

/**
 * Type-only import of the workspace module so we can describe its shape at
 * the writing.ts boundary without bundling its contents. The runtime path
 * uses a dynamic `import()` to keep TipTap + ProseMirror out of the main
 * bundle until the user actually opens a writing room. See `loadWorkspace`.
 */
type WorkspaceModule = typeof import('./writing-workspace');

/**
 * Lazily-imported workspace module. Cached after first successful load so
 * subsequent narrative switches don't refetch the chunk.
 */
let workspaceModulePromise: Promise<WorkspaceModule> | null = null;
function loadWorkspace(): Promise<WorkspaceModule> {
  if (!workspaceModulePromise) {
    workspaceModulePromise = import('./writing-workspace');
  }
  return workspaceModulePromise;
}

export function mountWriting(target: HTMLElement, toasts: ToastManager): () => void {
  target.innerHTML = '';
  const container = document.createElement('div');
  container.className = 'atlas-writing-room-container';
  target.appendChild(container);
  // The guide's bar above every mode (#975): setup, the landing and the editor.
  const unmountGuideBar = mountGuideRoomBar(target, 'writing');

  let unmountInner: (() => void) | null = null;
  let lastMode: 'setup' | 'editor' | 'empty' | null = null;

  function render(): void {
    const active = getState().active;
    if (!active) {
      mountMode('empty');
      return;
    }
    const entry = getState().registry.worlds.find(w => w.id === active.worldId);
    const inited = isWritingInitialized(entry, getState().data.elements);
    mountMode(inited ? 'editor' : 'setup');
  }

  function mountMode(mode: 'setup' | 'editor' | 'empty'): void {
    if (mode === lastMode) return;
    unmountInner?.();
    unmountInner = null;
    container.innerHTML = '';
    lastMode = mode;
    if (mode === 'empty') {
      container.innerHTML = '<div class="atlas-pane-empty">No world open. Pick one from the sidebar.</div>';
      return;
    }
    if (mode === 'setup') {
      unmountInner = mountWritingSetup(container, toasts, () => {
        lastMode = null;
        render();
      });
      return;
    }
    unmountInner = mountEditor(container, toasts);
  }

  const unsub = subscribe(render);
  const unsubHash = onHashChange(() => {
    // Hash changes don't change mode; editor handles its own routing.
  });
  render();

  return () => {
    unsub();
    unsubHash();
    unmountInner?.();
    unmountGuideBar();
  };
}

async function createNarrativeAtRoot(
  tier: 'l1' | 'l4',
  name: string,
  worldId: string,
  toasts: ToastManager,
): Promise<Element | null> {
  const folder = getActiveStore();
  if (!folder) {
    toasts.error('No world open. Pick one from the sidebar.');
    return null;
  }
  const supertype = supertypeForTier(tier, worldId);
  const created = await folder.createElement('narrative', {
    name,
    supertype,
    // After the last one there is, as from the tree beside it.
    order: nextOrder(buildNarrativeIndex(getState().data.elements, worldId), null),
  } as Partial<Element>);
  // Its world left the screen meanwhile: the caller navigates only on a non-null result.
  if (!(await refreshElementsAfterWrite(folder))) {
    toasts.info(`Created ${name}`);
    return null;
  }
  return created;
}

/**
 * Mount the editor surface: contextual create toolbar + element-detail of
 * the active narrative. The writing tree itself lives in the sidebar.
 */
function mountEditor(container: HTMLElement, toasts: ToastManager): () => void {
  const root = document.createElement('div');
  root.className = 'atlas-writing-editor';
  container.appendChild(root);

  // Tier badge + child-create buttons now live in element-detail's own header
  // (the header unification). The writing editor is just the detail
  // slot — single column, no separate toolbar above.
  const detailSlot = document.createElement('div');
  detailSlot.className = 'atlas-writing-editor-detail-slot';
  root.appendChild(detailSlot);

  let unmountDetail: (() => void) | null = null;
  let mountedDetailForId: string | null = null;
  // Bumped on every mountEditor unmount. The async workspace-load .then()
  // captures the value at schedule time and bails if it differs at fire time
  // — prevents a stale async mount from landing into a detached DOM after
  // the user has navigated away from the writing room entirely.
  let mountGeneration = 0;

  // The address came to the room itself, and what stands there is not decided yet.
  let arrived = true;
  // The stories this room has seen, and whether one of them went: then nothing opens by itself.
  let seen: { worldId: string; ids: Set<string> } | null = null;
  let storyGone = false;
  // What the landing was drawn from: a state tick that changed none of it leaves the press, the focus and the scroll be.
  let landingKey: string | null = null;
  let allStories = false;
  let allTold = false;
  let closed = false;
  const afterwards = (): void => { if (!closed) render(); };

  function noteLost(worldId: string, now: ReadonlyMap<string, unknown>): void {
    if (getState().data.loading) return;
    if (seen?.worldId === worldId && [...seen.ids].some(id => !now.has(id))) storyGone = true;
    seen = { worldId, ids: new Set(now.keys()) };
  }

  /**
   * A world's only story opens by itself, asked once as the room is come to by its own address. Not where a story went
   * while the room was open (somebody has just said no to one), and never under the guided tour.
   */
  function opensByItself(route: Route, worldId: string, count: number): boolean {
    if (!arrived || getState().data.loading || route.worldId !== worldId || route.mode !== 'writing') return false;
    arrived = false;
    return !route.narrativeId && count === 1 && !storyGone && !isTourFlagActive();
  }

  function createButton(tier: 'l1' | 'l4', label: string, icon: string, look: string, worldId: string): HTMLButtonElement {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = look;
    btn.innerHTML = `<span class="material-symbols-outlined" aria-hidden="true">${icon}</span><span>New ${escapeText(label.toLowerCase())}</span>`;
    btn.addEventListener('click', () => {
      new WritingCreateModal({
        label,
        onCreate: async (name) => {
          const created = await createNarrativeAtRoot(tier, name, worldId, toasts);
          if (created) {
            openStoryToWrite(worldId, created.id);
            toasts.info(`${label} created`);
          }
        },
      }).open();
    });
    return btn;
  }

  /**
   * The room with nothing picked: the stories there are (`writing-stories.ts`), what was told and not gone on from, or
   * that alone (`told-go-on.ts`), and under them the buttons that make one more; with neither, those that make the first. Under the guided tour the old sentence stands, since its steps point at the tree beside it.
   */
  function drawLanding(worldId: string, labels: WritingLabels, roots: readonly NarrativeNode[], viewOnly: boolean): void {
    const touring = isTourFlagActive();
    const stories = touring ? null : storyRows(roots, worldId, allStories);
    const told = toldRows(worldId, allTold, () => render());
    const key = JSON.stringify([worldId, labels, viewOnly, roots.length, stories, told]);
    if (key === landingKey) return;
    if (landingKey !== null && pressHeld()) { afterPress(afterwards); return; }
    landingKey = key;
    const on = document.activeElement as HTMLElement | null;
    const held = on?.closest<HTMLElement>('[data-story-id]')?.dataset.storyId;
    const heldTold = on?.closest<HTMLElement>('[data-told]')?.dataset.told;
    const scrolled = detailSlot.querySelector('.atlas-writing-stories')?.scrollTop ?? 0;
    detailSlot.innerHTML = '';

    // Room landing header — same big-title treatment as every other room.
    // Only the no-selection state shows it; once a narrative is open the
    // compact entity band (its name) takes over, like every other room.
    const roomHeader = document.createElement('header');
    roomHeader.className = 'atlas-room-header';
    roomHeader.innerHTML = `
      <h1>Writing</h1>
      <p class="atlas-room-subtitle">${viewOnly ? "Read this world's stories." : "Write your world's stories."}</p>
    `;
    detailSlot.appendChild(roomHeader);
    const tiers = document.createElement('p');
    tiers.className = 'atlas-writing-landing-labels';
    tiers.innerHTML = `Labels: ${escapeText(labels.l1)} › ${escapeText(labels.l2)} › ${escapeText(labels.l3)}${viewOnly ? '' : ` · <a class="atlas-writing-landing-labels-edit" href="${escapeText(settingsHash(worldId, 'writing'))}">Edit</a>`}`;

    const createButtons = (first: string): HTMLButtonElement[] => [
      createButton('l1', labels.l1, 'add', first, worldId),
      createButton('l4', labels.l4, 'edit_note', 'atlas-btn-ghost', worldId),
    ];
    if (stories && (roots.length > 0 || told)) {
      const list = buildStoryList(worldId, stories, () => {
        allStories = true;
        render();
        detailSlot.querySelectorAll<HTMLElement>('[data-story-id]')[STORIES_SHOWN]?.focus({ preventScroll: true });
      });
      if (told) list.appendChild(buildToldList(worldId, told, () => {
        allTold = true;
        render();
        detailSlot.querySelectorAll<HTMLElement>('[data-told]')[TOLD_SHOWN]?.focus({ preventScroll: true });
      }));
      if (!viewOnly) {
        const acts = document.createElement('div');
        acts.className = 'atlas-writing-stories-acts';
        // The stories are what this page is for: making one more is as quiet as a draft.
        acts.append(...createButtons('atlas-btn-ghost'));
        list.appendChild(acts);
      }
      list.appendChild(tiers);
      detailSlot.appendChild(list);
      list.scrollTop = scrolled;
      if (held) [...list.querySelectorAll<HTMLElement>('[data-story-id]')].find(r => r.dataset.storyId === held)?.focus({ preventScroll: true });
      if (heldTold) [...list.querySelectorAll<HTMLElement>('[data-told]')].find(r => r.dataset.told === heldTold)?.focus({ preventScroll: true });
      return;
    }
    roomHeader.appendChild(tiers);

    const empty = document.createElement('div');
    empty.className = 'atlas-writing-editor-empty';
    if (roots.length > 0) {
      empty.innerHTML = `
        <p class="atlas-writing-editor-empty-headline">
          Pick a ${escapeText(labels.l1.toLowerCase())}, ${escapeText(labels.l2.toLowerCase())},
          ${escapeText(labels.l3.toLowerCase())}, or ${escapeText(labels.l4.toLowerCase())} from the sidebar to begin.
        </p>
      `;
    } else if (viewOnly) {
      empty.innerHTML = `
        <p class="atlas-writing-editor-empty-headline">No ${escapeText(pluralize(labels.l1.toLowerCase()))} in this world.</p>
      `;
    } else {
      empty.innerHTML = `
        <p class="atlas-writing-editor-empty-headline">No ${escapeText(pluralize(labels.l1.toLowerCase()))} yet.</p>
        <p class="atlas-writing-editor-empty-hint">Start writing by creating one.</p>
        <div class="atlas-writing-editor-empty-actions"></div>
      `;
      empty.querySelector('.atlas-writing-editor-empty-actions')!.append(...createButtons('atlas-btn-primary'));
    }
    detailSlot.appendChild(empty);
  }

  function render(): void {
    const active = getState().active;
    if (!active) {
      landingKey = null;
      detailSlot.innerHTML = '<div class="atlas-pane-empty">No world open. Pick one from the sidebar.</div>';
      return;
    }
    const labels = getWritingLabels(active.worldId);
    const elements = getState().data.elements;
    const idx = buildNarrativeIndex(elements, active.worldId);
    // A view-only world reads its stories: no create, no label edit (conv. 149).
    const viewOnly = worldIsViewOnly(active.worldId);
    const route = parseHash(window.location.hash);
    const activeId = route.narrativeId ?? null;
    const activeNode = activeId ? idx.byId.get(activeId) : null;

    noteLost(active.worldId, idx.byId);
    if (!activeNode) {
      unmountDetail?.();
      unmountDetail = null;
      mountedDetailForId = null;
      if (opensByItself(route, active.worldId, idx.byId.size)) {
        landingKey = null;
        detailSlot.innerHTML = '';
        navigateInPlace(writingHash(active.worldId, [...idx.byId.keys()][0]));
        return;
      }
      drawLanding(active.worldId, labels, idx.roots, viewOnly);
      return;
    }
    landingKey = null;
    storyGone = false;

    // NOTE (decoupling): we deliberately do NOT mirror the
    // active narrative into state.ui.selectedElementId. element-detail
    // derives its target element from URL segments when route.mode ===
    // 'writing', so the global selection persists across writing visits.
    // This way the room-nav chip continues to point at whatever the user
    // had selected before entering writing — switching to writing no longer
    // clobbers selection.
    const targetId = activeNode.el.id;
    // The strand's story opened here: its line above Home's box has done its work (1.122.0).
    noteStrandOpened(active.worldId, 'narrative', targetId);

    // Remember the selected narrative for this world so the writing icon in
    // the room nav can restore this view when the user returns from another
    // room. Persist in registry, but only when value actually changes (avoid
    // a save-on-every-render thrash).
    const entry = getState().registry.worlds.find(w => w.id === active.worldId);
    if (entry && entry.last_writing_narrative_id !== targetId) {
      const reg = getState().registry;
      const nextWorlds = reg.worlds.map(w =>
        w.id === active.worldId ? { ...w, last_writing_narrative_id: targetId } : w,
      );
      const nextReg = { ...reg, worlds: nextWorlds };
      saveRegistry(nextReg);
      // Defer the patchSlice — same reason as above (synchronous subscribe).
      queueMicrotask(() => patchSlice('registry', nextReg));
    }

    // --- Writing workspace (code-split) ---
    // v3.0 redesign: the workspace replaces the schema-driven
    // element-detail entirely for active narratives in writing mode
    // (convention #51).
    //
    // TipTap + ProseMirror are heavyweight (~140 KB gzipped) and
    // only matter when the writer actually opens a narrative. We dynamic-
    // import the workspace module the first time we need it; subsequent
    // narrative switches hit the cached promise. A loading placeholder
    // fills the slot synchronously so the user never sees a blank pane.
    if (mountedDetailForId !== targetId) {
      unmountDetail?.();
      detailSlot.innerHTML = '';
      const detailMount = document.createElement('div');
      detailMount.className = 'atlas-writing-editor-detail-mount';
      detailMount.innerHTML = '<div class="atlas-writing-workspace-loading">Loading editor…</div>';
      detailSlot.appendChild(detailMount);
      mountedDetailForId = targetId;
      const mountTargetId = targetId; // capture for race-guard
      const mountGen = mountGeneration; // capture generation
      void loadWorkspace().then((mod) => {
        // Race-guards: (a) user switched narratives during the chunk load,
        // (b) user navigated away from writing entirely (mountEditor's
        // cleanup ran and bumped mountGeneration). Either case → drop this
        // mount; the new target (if any) will trigger its own load.
        if (mountGen !== mountGeneration) return;
        if (mountedDetailForId !== mountTargetId) return;
        detailMount.innerHTML = '';
        unmountDetail = mod.mountWritingWorkspace(detailMount);
      }).catch((err) => {
        console.error('[writing] workspace chunk failed to load', err);
        if (mountGen === mountGeneration && mountedDetailForId === mountTargetId) {
          detailMount.innerHTML = import.meta.env.VITE_ATLAS_SHELL ? `<div class="atlas-pane-empty">${appWords('editor.loadFailed')}</div>` : '<div class="atlas-pane-empty">The editor could not load. Reload the page to try again.</div>';
        }
      });
    }
  }

  const unsubState = subscribe(render);
  // From a story of this world the room is come back to (Back, or the story was deleted), not come to: its list stands.
  let at = parseHash(window.location.hash);
  const unsubHash = onHashChange(() => {
    const was = at;
    at = parseHash(window.location.hash);
    arrived = !was.narrativeId || was.worldId !== at.worldId;
    render();
  });
  render();

  return () => {
    // Bump the mount generation FIRST so any in-flight async workspace load
    // bails its post-load mount step. unmountDetail handles the case where
    // the workspace already mounted.
    mountGeneration++;
    closed = true;
    mountedDetailForId = null;
    unsubState();
    unsubHash();
    unmountDetail?.();
    unmountDetail = null;
  };
}

