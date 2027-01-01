/**
 * Writing workspace — dedicated prose-centric editor for the writing room.
 *
 * Replaces the schema-driven element-detail when route.mode === 'writing' AND
 * an active narrative is in the URL hierarchy (book/chapter/scene). The
 * narrative's `story` field renders as a TipTap richtext surface (with the
 * full JSON document mirrored to the atlas-local `atlas_richtext_json`
 * field — convention #47). All other narrative fields collapse into a
 * "Details" disclosure below the prose; the existing "References" panel
 * collapses into its own disclosure.
 *
 * Conventions: #46 (URL → active narrative, no selectedElementId mirror),
 * #47 (atlas_richtext_json storage), #48 (ow:// markdown link format),
 * #49 (atlas_aliases for linking), #50 (auto-derive relations on save),
 * #51 (workspace replaces element-detail in writing mode).
 *
 * See DESIGN_WRITING.md v3.0 for full design.
 */

import { getState, subscribe } from '../core/state';
import { strandMarkKey } from '../core/strand';
import { worldIsViewOnly } from '../core/view-only';
import { isKnownOf } from '../sync/known-of';
import { onHashChange, parseHash } from '../core/router';
import type { Element } from '../core/types';
import { getActiveStore, patchElementsFrom } from '../core/active-store';
import { refreshElementsAfterWrite, requestPushIfLinked } from '../sync/sync-attach';
import { toastManager } from '../ui/toast-manager';
import { showProblem } from '../ui/problem-fixes';
import { noteOpenedFromStory } from './story-notice';
import { renderHeader, isEditingIn } from './element-detail-header';
import { mountWorkspaceEditor, linkTermInEditor, linkSpansInEditor, type WorkspaceEditorHandle, type SearchController } from './writing-workspace-editor';
import { createFindBar, type FindBarHandle } from './writing-workspace-find-bar';
import { compiledIds, compiledWordCount, mountCompiledView, narrativeHasChildren } from './writing-compiled';
import { handleAddToCast, type AddToCastDetail } from './writing-workspace-add-to-cast';
import { computeRelationPatch, linkTargetsIn } from './writing-workspace-derive';
import { createChipPreview, type ChipPreviewController } from './writing-workspace-chip-preview';
import { pushRecent } from './writing-workspace-recents';
import { buildMentionItems } from './writing-workspace-mention-items';
import { createWordCount } from './writing-workspace-word-count';
import { createStickyBar } from './writing-workspace-sticky-bar';
import { createProseContextMenu } from './writing-workspace-context-menu';
import { convertAllAutolinks, unlinkAllChips } from './writing-workspace-autolink';
import { setLiveEditorOps } from './writing-live-editor-ops';
import { createLinkAllCorner } from './prose-linkall-corner';
import { createCompiledSearch } from './writing-compiled-search';
import { bulkLinkTerm, leftWords } from './writing-bulk-link';
import { recordAliasIfForeign } from './prose-link-existing';
import { pickElement } from '../ui/element-picker-modal';
import { WRITING_FOCUS_TOGGLE_EVENT } from '../core/hotkeys';
import type { JSONContent } from '@tiptap/core';
import { onLeaveWorld } from '../core/leave-flush';
import { currentLore } from '../core/parlor-room';
import { emptyBookLine } from './writing-helpers';
import { takeStoryCaret } from './story-caret';
import { caretAfterLastLetter } from './writing-caret-end';
import { mayChange } from '../core/may-change';
import { anyModalOpen } from '../ui/modal-base';
import { afterPress } from '../ui/press';
import { capitalise, nameOrUnnamed } from '../core/type-words';
import { savedWords } from '../core/saved-words';
import { isShown, sceneRecord } from '../core/scene-record';
import { createOpenText } from './open-text';
import { sayQuietly } from '../ui/say-quietly';

/**
 * Public reset (was used to clear per-narrative disclosure state). Disclosures
 * are gone now; this stays as a tiny no-op so existing call-sites don't need
 * to be hunted down. Drop entirely once we're certain there are no callers.
 */
export function resetWritingWorkspaceMemory(): void {
  viewModeByNarrative.clear();
  heldModes.clear();
}

/**
 * Writing view mode — selectable when a narrative has children.
 *   - this-level: edit the narrative's own `story` field (default for leaves)
 *   - compiled:   read-only assembly of self + all descendants (default for
 *                 parents — see DESIGN_WRITING.md compiled-view section)
 *
 * Module-level state — ephemeral, resets on world switch via
 * resetWritingWorkspaceMemory. Persisting to registry would couple the model
 * tighter than needed; the default (compiled when has children) already
 * matches the expected behavior for most users.
 */
export type WritingViewMode = 'this-level' | 'compiled';
const viewModeByNarrative = new Map<string, WritingViewMode>();

/**
 * What a scene's view was before a text of its record brought it into the editor: there it stays, whatever is pressed,
 * until it is left.
 */
const heldModes = new Map<string, WritingViewMode | undefined>();

function resolveViewMode(el: Element, allElements: readonly Element[]): WritingViewMode {
  const worldId = getState().active?.worldId ?? '';
  const stored = viewModeByNarrative.get(el.id);
  const rec = sceneRecord(worldId, el.id);
  if ((rec.mine || (rec.given.length > 0 && !stored)) && stored !== 'this-level') {
    heldModes.set(el.id, stored);
    viewModeByNarrative.set(el.id, 'this-level');
    return 'this-level';
  }
  if (stored) return stored;
  return narrativeHasChildren(el, allElements, worldId) ? 'compiled' : 'this-level';
}

/**
 * System-font stacks for the writing workspace. Sans is the default; the
 * others provide stylistic variety without webfont download. Slab gracefully
 * degrades to serif on systems without a true slab face installed.
 */
const PROSE_FONT_STACKS: Record<'sans' | 'serif' | 'slab' | 'mono', string> = {
  sans: `system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif`,
  serif: `Georgia, 'Iowan Old Style', 'Times New Roman', 'Source Serif Pro', serif`,
  slab: `'Rockwell', 'Roboto Slab', 'Slabo 27px', Georgia, serif`,
  mono: `ui-monospace, 'SF Mono', 'Cascadia Code', 'Roboto Mono', Consolas, 'Liberation Mono', monospace`,
};

/** The corner with the word count and the word that a text was saved, and a little over it: the line being written stays above. */
const CORNER_HEIGHT = 48;

const NOT_COMPILED_YET = 'This scene could not be saved just now, so it stays open here. Compiled opens once it is saved.';
export function mountWritingWorkspace(target: HTMLElement): () => void {
  target.innerHTML = '';
  const root = document.createElement('div');
  root.className = 'atlas-writing-workspace';
  target.appendChild(root);
  // A view-only world reads its prose and never writes it: the editor mounts
  // read-only and every save path below stands down (conv. 149). Rooms remount
  // on a world switch, so one read at mount holds.
  const viewOnly = worldIsViewOnly();
  // keel's stub of a narrative (conv. 155, I5) reads the same way: the
  // narrative mounted now is never written here, in any world.
  let stubMounted = false;
  const noWrite = (): boolean => viewOnly || stubMounted;

  // Apply per-world prose font size (registry pref → CSS var on root).
  applyProseFontSize(root);

  let editorHandle: WorkspaceEditorHandle | null = null;
  let mountedForId: string | null = null;
  // Track last-seen elements array reference so we only rebuild the autolink
  // index (and dispatch a tx) when state.data.elements actually swaps.
  let lastSeenElementsRef: Element[] | null = null;
  // Track inputs to refreshNonEditorSurfaces so UI-only state ticks (popover
  // open, sidebar toggle, hover, etc.) skip the whole 6-replacement cascade.
  // Set by mountForNarrative on first paint; updated after each refresh.
  let lastRefreshEl: Element | null = null;
  let lastRefreshElementsRef: Element[] | null = null;
  // The world's strand mark (S8, G4): a press, a pull or Clear the strand changes the bar's offer and
  // the frame without a keystroke, though no element moved.
  let lastRefreshMark: string | null | undefined;
  // Singleton chip preview controller for this workspace mount — hover +
  // sticky-on-click peek of linked elements (DESIGN_WRITING.md §Click + hover).
  const chipPreview: ChipPreviewController = createChipPreview(root);

  // Set by mountForNarrative to the mounted narrative when the COMPILED view
  // is showing, null in this-level mode. The compiled view has no editor, so
  // its count comes from the assembled tree instead of an editor handle.
  let compiledCountFor: Element | null = null;

  // Ambient word-count widget controller. The factory closes over root + a
  // count accessor, so the indicator tracks whichever prose surface is
  // mounted without owning the difference between them.

  /** "Saved" was said aloud in this opening; `owed`: a later one landed and was not, so it is said when the text is left. */
  let [heard, owed] = [false, false];
  const text = createOpenText({
    word: 'scene',
    root,
    body: () => root.querySelector<HTMLElement>('.atlas-writing-workspace-body'),
    editor: () => editorHandle,
    noWrite,
    draw: (now, preferStory) => mountForNarrative(now, { preferStory }),
    relationsOf: (el, markdown) => computeRelationPatch(el, markdown, linkTargetsIn(getState().data.elements)),
    savedChanged: (at) => {
      wordCount.updateSaved();
      if (!at.saved) return;
      // Aloud at the first of an opening and once the text is left, never at every pause.
      if (heard && text.inText()) owed = true; else sayAloud();
    },
    // The view is what it was before a text of the record brought the scene into the editor.
    left: (rec) => {
      if (!heldModes.has(rec.id)) return;
      const was = heldModes.get(rec.id);
      if (was) viewModeByNarrative.set(rec.id, was); else viewModeByNarrative.delete(rec.id);
      heldModes.delete(rec.id);
    },
  });
  const wordCount = createWordCount({
    root,
    getSaved: () => (text.opening?.saved ? savedWords(text.opening.rec.worldId) : ''),
    getCount: () => (compiledCountFor
      ? compiledWordCount(compiledCountFor, getState().data.elements, getState().active?.worldId ?? '')
      : editorHandle?.getWordCount() ?? 0),
    getMountedForId: () => mountedForId,
  });

  // Sticky bar (breadcrumb + date + action buttons + view-mode toggle).
  // View-mode switching defers back here because it owns the editor remount.
  const stickyBar = createStickyBar({
    root,
    getViewMode: (el) => resolveViewMode(el, getState().data.elements),
    onSwitchViewMode: (el, mode) => {
      // The choice is made where one's own text stands.
      const rec = text.opening?.rec;
      if (mode === 'compiled' && rec?.theirs) { toastManager.info('Choose between the two texts of this scene first.'); return; }
      if (mode === 'compiled' && rec?.given.length) { toastManager.info('A text of yours stands here to be copied. Compiled opens once you have left the scene.'); return; }
      viewModeByNarrative.set(el.id, mode);
      heldModes.delete(el.id);
      // Stayed for a text that could not be saved: said, whether it failed before the press or in it.
      void openScene(el.id).then(() => { if (mode === 'compiled' && mountedForId === el.id && text.opening?.rec.mine) toastManager.info(NOT_COMPILED_YET); });
    },
    onFind: () => openFind('find'),
  });

  // Prose right-click menu + inline-create / split / unlink-chip actions.
  // Attaches its own contextmenu + hotkey-event listeners; torn down in cleanup.
  const proseMenu = createProseContextMenu({
    root,
    getEditorHandle: () => editorHandle,
    getActiveNarrative,
    whyNotSplit,
  });

  // Find in the COMPILED view: a DOM-marking controller over the
  // read-only rendering, so Ctrl+F and "Link to element" work at chapter and
  // book level, not only in scenes.
  const compiledSearch = createCompiledSearch(
    () => root.querySelector<HTMLElement>('.atlas-writing-compiled'),
  );

  // Find-bar controller proxies onto whichever surface is mounted: the
  // CURRENT editor handle's search controller in this-level mode, the
  // compiled DOM controller in compiled mode. Handles get recreated on
  // narrative switch, so we can't keep a direct reference — the proxy stays
  // valid across switches.
  const activeSearch = (): SearchController | null =>
    editorHandle?.search ?? (compiledCountFor ? compiledSearch : null);
  const findBarSearchProxy: SearchController = {
    setQuery: (opts) => activeSearch()?.setQuery(opts),
    next: () => activeSearch()?.next(),
    prev: () => activeSearch()?.prev(),
    replaceCurrent: (text) => activeSearch()?.replaceCurrent(text) ?? false,
    replaceAll: (text) => activeSearch()?.replaceAll(text) ?? 0,
    linkAllMatches: (target) => activeSearch()?.linkAllMatches(target) ?? 0,
    clear: () => activeSearch()?.clear(),
    getInfo: () => activeSearch()?.getInfo() ?? {
      total: 0, currentIndex: 0, query: '', caseSensitive: false, wholeWord: false,
    },
  };

  /**
   * "Link to element…" from the find bar. One picker, then:
   *   - this-level: every match in the live doc becomes a chip in one
   *     undoable transaction;
   *   - compiled: every match across the narrative AND its descendants is
   *     linked on disk (both story and sidecar), the view re-renders, the
   *     highlight re-applies to whatever is left.
   * The matched word is recorded as an alias on the element when it is not
   * already its name or an alias, so first-mention autolink recognises it in
   * later scenes (same rule as linking a selection to an existing element).
   */
  async function linkFindMatchesToElement(): Promise<void> {
    if (noWrite()) return; // the bar shows no link button there (conv. 149)
    const info = findBarSearchProxy.getInfo();
    if (!info.query || info.total === 0) return;
    const picked = await pickElement({ title: `Link every "${info.query}" to which element?` });
    if (!picked) return;
    const target = { id: picked.id, type: picked.type };
    const opts = { caseSensitive: info.caseSensitive, wholeWord: info.wholeWord };
    const name = nameOrUnnamed(picked);

    // Alias FIRST, chips second: the chip-label sync runs on the next state
    // tick and rewrites any label that is not yet the name or an alias, so
    // recording after linking is a race the writer loses (Titus saw it).
    const term = info.query.trim();
    if (editorHandle) {
      await recordAliasIfForeign(picked, term);
      const n = editorHandle.search.linkAllMatches(target);
      if (n === 0) return;
      toastManager.info(`Linked ${n} mention${n === 1 ? '' : 's'} to ${name}`);
      return;
    }

    const rootEl = compiledCountFor;
    if (!rootEl) return;
    // What the compiled view prints, and nothing beside it: a narrative the tree leaves out is not shown, so not written.
    const ids = compiledIds(rootEl, getState().data.elements, getState().active?.worldId ?? '');
    await recordAliasIfForeign(picked, term);
    const { changed, count, left } = await bulkLinkTerm(ids, info.query, target, opts);
    if (count === 0) {
      toastManager.info(`Nothing to link${leftWords(left)}`);
      return;
    }
    remountCompiledView();
    toastManager.info(
      `Linked ${count} mention${count === 1 ? '' : 's'} to ${name} across `
      + `${changed} narrative${changed === 1 ? '' : 's'} (saved, no undo)`,
    );
  }

  /** Re-render the compiled view from fresh state and re-apply any search. */
  function remountCompiledView(): void {
    const rootEl = compiledCountFor;
    // mountCompiledView replaces the host's class with its own, so the prose
    // class is gone after the first mount; find the host by what it became.
    const host = root.querySelector<HTMLElement>('.atlas-writing-compiled');
    if (!rootEl || !host) return;
    const fresh = getState().data.elements.find(e => e.id === rootEl.id) ?? rootEl;
    compiledCountFor = fresh;
    mountCompiledView(host, fresh);
    host.tabIndex = -1;
    compiledSearch.reapply();
  }

  let findBar: FindBarHandle | null = null;
  function ensureFindBar(): FindBarHandle {
    // mountForNarrative wipes root.innerHTML, which detaches a bar built for
    // an earlier narrative; a detached bar opens invisibly. Rebuild it.
    if (findBar && !root.querySelector('.atlas-find-bar')) {
      findBar.destroy();
      findBar = null;
    }
    if (findBar) return findBar;
    findBar = createFindBar(root, {
      search: findBarSearchProxy,
      onClose: () => {
        // Editor regains focus so typing resumes immediately.
        editorHandle?.editor.commands.focus();
      },
      // Find only on a view-only world: no "Link to element" (conv. 149).
      onLinkMatches: noWrite() ? undefined : linkFindMatchesToElement,
    });
    return findBar;
  }

  /**
   * The selected text on whichever surface is mounted, for the find box.
   * The DOM selection is what the writer SEES and is read first: ProseMirror
   * syncs its own selection from the DOM on a later tick, so a shortcut
   * pressed right after a keyboard selection can find the editor state one
   * step behind (seen in two of three runs). The editor state is
   * the fallback, for a selection made programmatically.
   */
  function currentSelectionText(): string {
    const dom = window.getSelection()?.toString() ?? '';
    if (dom.trim()) return dom;
    if (editorHandle) {
      const { from, to } = editorHandle.editor.state.selection;
      return from === to ? '' : editorHandle.editor.state.doc.textBetween(from, to, ' ', ' ');
    }
    return '';
  }

  /**
   * Workspace-scoped find/replace hotkeys (Ctrl+F / Ctrl+H). Listened on the
   * root so they don't conflict with browser-level Ctrl+F outside the writing
   * room. Inline-create (Ctrl+Shift+E) flows through the central hotkey
   * dispatcher and arrives as a custom event — see onInlineCreateEvent below.
   */
  const onWorkspaceHotkey = (e: KeyboardEvent): void => {
    const isMeta = e.ctrlKey || e.metaKey;
    // Shift combos belong to the global dispatcher: Ctrl+Shift+F is focus
    // mode and used to open Find as well, pulling the caret out of the prose.
    // Same rule for H.
    if (!isMeta || e.shiftKey) return;
    if (e.key === 'f' || e.key === 'F') {
      e.preventDefault();
      openFind('find');
    } else if (e.key === 'h' || e.key === 'H') {
      e.preventDefault();
      openFind('replace');
    }
  };

  /** The find bar from a key or the touch screen's button (#301). */
  function openFind(mode: 'find' | 'replace'): void {
    // The compiled view is a rendering, not the source: find works, replace
    // is hidden (Ctrl+H opens find there), linking writes the subtree.
    // A view-only world finds and never replaces (conv. 149).
    const readOnly = noWrite() || (!editorHandle && compiledCountFor !== null);
    ensureFindBar().open(mode, { readOnly, prefill: currentSelectionText() });
  }
  root.addEventListener('keydown', onWorkspaceHotkey);

  // "Add to cast" event from the writing-context pane's element preview.
  // Implementation lives in writing-workspace-add-to-cast.ts; this listener
  // just forwards the detail + current editor instance.
  const onAddToCast = (e: Event): void => {
    void handleAddToCast(
      (e as CustomEvent).detail as AddToCastDetail,
      editorHandle?.editor ?? null,
    );
  };
  document.addEventListener('atlas:context-add-to-cast', onAddToCast);

  // Focus mode (Cmd+Shift+F via hotkeys.ts) — toggles a class on the workspace
  // root. Sibling chrome (sidebar, room-nav, sticky bar) hides via
  // `.atlas-shell:has(...)` selectors in atlas.css. Because the sticky bar's
  // focus button hides along with it, a small floating focus icon (top-right)
  // is shown while focus mode is on so it's dismissable by mouse, not just Esc.
  let focusExitBtn: HTMLButtonElement | null = null;
  function showFocusExit(): void {
    if (focusExitBtn) return;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'atlas-writing-focus-exit';
    btn.title = 'Exit focus mode (Esc)';
    btn.setAttribute('aria-label', 'Exit focus mode');
    btn.innerHTML = '<span class="material-symbols-outlined">center_focus_strong</span>';
    btn.addEventListener('click', () => exitFocusMode());
    document.body.appendChild(btn);
    focusExitBtn = btn;
  }
  function hideFocusExit(): void {
    if (!focusExitBtn) return;
    focusExitBtn.remove();
    focusExitBtn = null;
  }
  function exitFocusMode(): void {
    root.classList.remove('is-focus-mode');
    hideFocusExit();
    // Sync the (now-revealed) sticky-bar focus button's aria-pressed state.
    const focusBtn = root.querySelector<HTMLButtonElement>('.atlas-writing-workspace-action[data-action="focus"]');
    if (focusBtn) focusBtn.setAttribute('aria-pressed', 'false');
  }
  const onFocusToggle = (): void => {
    const nowOn = root.classList.toggle('is-focus-mode');
    if (nowOn) showFocusExit();
    else hideFocusExit();
  };
  const onFocusEsc = (e: KeyboardEvent): void => {
    if (e.key !== 'Escape') return;
    // Esc exits focus mode OR reading mode (whichever is active). Focus mode
    // takes priority — the user is more visually buried in it.
    if (root.classList.contains('is-focus-mode')) {
      e.preventDefault();
      e.stopPropagation();
      exitFocusMode();
      return;
    }
    if (root.classList.contains('is-reading-mode')) {
      e.preventDefault();
      e.stopPropagation();
      root.classList.remove('is-reading-mode');
      const readBtn = root.querySelector<HTMLButtonElement>('.atlas-writing-workspace-action[data-action="reading"]');
      if (readBtn) readBtn.setAttribute('aria-pressed', 'false');
    }
  };
  document.addEventListener(WRITING_FOCUS_TOGGLE_EVENT, onFocusToggle);
  // Capture phase so we beat the editor's own Esc handlers.
  document.addEventListener('keydown', onFocusEsc, true);

  function getActiveNarrative(): Element | null {
    const state = getState();
    const route = parseHash(window.location.hash);
    const id = route.narrativeId ?? null;
    if (!id) return null;
    return state.data.elements.find(e => e.id === id) ?? null;
  }

  function sayAloud(): void {
    [heard, owed] = [true, false];
    if (text.opening) sayQuietly(savedWords(text.opening.rec.worldId));
  }

  const onTextLeft = (): void => {
    if (text.opening?.saved && owed) sayAloud();
    // After the press that left it, which a line come in over the text would move from under the hand.
    const id = mountedForId;
    setTimeout(() => afterPress(() => {
      const body = root.querySelector<HTMLElement>('.atlas-writing-workspace-body');
      const now = getActiveNarrative();
      if (!closed && body && now && now.id === id && mountedForId === id) paintEmptyBook(body, now);
    }), 0);
  };

  /** Bring the chips' labels up to the elements' names: a write of Atlas's own, never somebody's text. */
  function relabelChips(handle: WorkspaceEditorHandle, lookup: Parameters<WorkspaceEditorHandle['syncChipLabels']>[0]): void {
    text.quietly(() => { handle.syncChipLabels(lookup); });
  }

  /**
   * Page-unload safety net. Browsers fire `pagehide` on tab close, navigation
   * away, and reload, including (unlike `unload`) the back/forward cache
   * lifecycle. If the browser gives the FS Access API enough time to flush,
   * the user's last keystroke lands.
   */
  const onPageHide = (): Promise<void> => text.flushAll();
  window.addEventListener('pagehide', onPageHide);
  // Same flush before a world switch empties the elements this save needs.
  const unLeaveWorld = onLeaveWorld(onPageHide);

  /** A split cuts the text that is shown: null where the folder holds that very text, else what a person reads. */
  async function whyNotSplit(): Promise<string | null> {
    const at = text.opening;
    if (!at) return null;
    await text.flush();
    await at.rec.settled;
    if (at.rec.mine && !at.rec.theirs) return 'This scene could not be saved just now, so nothing was split. Try again once it is saved.';
    const now = await text.readFile(at.rec);
    if (!now) return 'The file of this scene could not be read just now, so nothing was split. Try again in a moment.';
    return !at.rec.theirs && isShown(at.rec, now.story) ? null
      : 'This scene changed meanwhile, so nothing was split. Close this and look at the other text first.';
  }

  /**
   * Silent relation-only save. Used by the mount-time self-heal pass to bring
   * stale narrative.<relation> fields current with prose mentions, without
   * touching `story` or `atlas_richtext_json` (those are still the user's
   * canonical writing surface). No save-indicator flash; no toast on failure
   * beyond the console — self-heal is best-effort housekeeping, not a user op.
   */
  async function selfHealRelations(elementId: string): Promise<void> {
    const folder = getActiveStore();
    if (!folder) return;
    if (mountedForId !== elementId) return; // workspace tore down or switched
    try {
      // Joined to what the file holds, in its lock: the world's list may be older.
      let healed = false;
      await folder.updateElementWith(elementId, now => {
        const patch = computeRelationPatch(now, String(now.story ?? ''), linkTargetsIn(getState().data.elements));
        healed = Object.keys(patch).length > 0;
        return healed ? patch : null;
      });
      if (!healed) return;
      await refreshElementsAfterWrite(folder);
      requestPushIfLinked();
    } catch (err) {
      console.error('[writing-workspace] self-heal failed', err);
    }
  }

  // ============================================================================
  // Layout — header + breadcrumb + date + prose + collapsibles + footer
  // ============================================================================

  function render(): void {
    const state = getState();
    if (!state.active) {
      root.innerHTML = '<div class="atlas-pane-empty">No world open. Pick one from the sidebar.</div>';
      wanted = null;
      teardownEditor();
      return;
    }
    const el = getActiveNarrative();
    if (!el) {
      // Should not happen — writing.ts dispatches to empty state instead.
      root.innerHTML = '<div class="atlas-pane-empty">No narrative selected.</div>';
      wanted = null;
      teardownEditor();
      return;
    }

    if (mountedForId !== el.id || wanted) {
      if (wanted?.id !== el.id) void openScene(el.id);
      return;
    }
    // Only known of till now, and here whole: it can be written.
    if (stubMounted && !isKnownOf(el)) { mountForNarrative(el); return; }
    // Same narrative — refresh non-editor surfaces (header, breadcrumb,
    // disclosures) without remounting the editor (would clobber cursor).
    refreshNonEditorSurfaces(el);
    text.look();

    // Live-apply prose font size in case Settings → Writing changed it.
    applyProseFontSize(root);
    applySpellcheck();

    // The compiled view is a rendering of OTHER narratives too, so it goes
    // stale whenever the elements array swaps (a sync pull, a link from the
    // context pane, a scene edited elsewhere). Re-render it on that tick
    // (before this it only redrew on narrative switch).
    if (!editorHandle && compiledCountFor) {
      const elements = getState().data.elements;
      if (elements !== lastSeenElementsRef) {
        lastSeenElementsRef = elements;
        remountCompiledView();
      }
    }

    // Live chip label sync — propagate any element renames into the editor's
    // chip nodes. No-op when nothing changed; a single state-driven tick.
    if (editorHandle) {
      const elements = getState().data.elements;
      const byId = new Map<string, { name: string; aliases: string[] }>();
      for (const e of elements) {
        byId.set(e.id, {
          name: e.name || '',
          aliases: Array.isArray(e.atlas_aliases) ? e.atlas_aliases : [],
        });
      }
      relabelChips(editorHandle, (id) => byId.get(id) ?? null);
      // Refresh autolink index only when the elements array reference swaps —
      // skip the no-op tx on ticks where only e.g. UI state changed.
      // The autolink index reads the lore (conv. 161); its identity moves with the room's switch too.
      const lore = currentLore();
      if (lore !== lastSeenElementsRef) {
        editorHandle.refreshAutolink(lore);
        lastSeenElementsRef = lore;
      }
    }
  }

  /** The scene on its way into the room. */
  let wanted: { id: string } | null = null;
  let closed = false;

  /**
   * Bring a scene in: what is pending is saved first, and every save of the scene that is still under way, whichever
   * room began it, so it is drawn from what the folder holds then and never from what was read before.
   */
  async function openScene(id: string): Promise<void> {
    const mine = wanted = { id };
    const rec = sceneRecord(getState().active!.worldId, id);
    rec.open++;
    try {
      // Letters typed in the scene still on screen while its save runs are saved with it, before it goes.
      do {
        await text.flush();
        await rec.settled;
        if (closed || wanted !== mine) return;
      } while (text.pending);
      wanted = null;
      const el = getActiveNarrative();
      if (el?.id === rec.id) mountForNarrative(el); else render();
    } finally { rec.open--; }
  }

  function mountForNarrative(el: Element, opts: { preferStory?: boolean } = {}): void {
    teardownEditor();
    root.innerHTML = '';
    mountedForId = el.id;
    stubMounted = isKnownOf(el);

    // Self-heal pass: if this narrative's `story` markdown contains ow:// links
    // whose UUIDs aren't reflected in the multi-link relation fields yet
    // (convention #50), bring relations current with one quiet save. Covers
    // legacy markdown-only narratives loaded from another OW tool, and any
    // narrative whose relations drifted from the prose. No-op when relations
    // already match. Deferred to a microtask so the editor mounts first.
    // A view-only world is never healed: its store refuses the write (conv. 149).
    if (typeof el.story === 'string' && el.story.length > 0 && !worldIsViewOnly() && !isKnownOf(el)) {
      const initialPatch = computeRelationPatch(el, el.story, linkTargetsIn(getState().data.elements));
      if (Object.keys(initialPatch).length > 0) {
        queueMicrotask(() => {
          void selfHealRelations(el.id);
        });
      }
    }

    // 1. Header (reuse element-detail-header for visual + behavioral consistency).
    root.appendChild(renderHeader(el));

    // 2. Sticky bar — breadcrumb + date + action icons. Chrome-level sibling
    // of the scrollable body so it's always visible without needing
    // position:sticky on the body's first child.
    root.appendChild(stickyBar.render(el));

    // 3. Body wrapper — scrollable, with section spacing.
    const body = document.createElement('div');
    body.className = 'atlas-writing-workspace-body';
    body.dataset.elementId = el.id;
    root.appendChild(body);
    paintEmptyBook(body, el);

    // Cast strip / Details disclosure / References disclosure moved to the
    // right-pane writing-context tab. The writing room is now
    // prose-pure: sticky bar above, prose, ambient word count. Anything else
    // lives in the context pane (right) or element-detail (open-as-element).

    // 4. Prose surface — either TipTap editor (this-level mode) or compiled
    // view (parents in compiled mode). The compiled view is read-only and
    // assembles self + descendants in order.
    const proseHost = document.createElement('div');
    proseHost.className = 'atlas-writing-workspace-prose';
    body.appendChild(proseHost);

    const viewMode = resolveViewMode(el, getState().data.elements);
    if (viewMode === 'compiled') {
      // Compiled view — read-only assembly. No editor handle; save paths and
      // mention picker stay dormant. Auto-revert to this-level if a structure
      // change leaves the narrative with no children.
      compiledCountFor = el;
      mountCompiledView(proseHost, el);
      // Focusable so Ctrl+F reaches the workspace's keydown listener (a
      // click on a plain div moves focus nowhere; the editor was focusable
      // by nature, the rendering is not).
      proseHost.tabIndex = -1;
    } else {
      compiledCountFor = null;
      [heard, owed] = [false, false];
      const from = text.begin(el, nameOrUnnamed(el), opts.preferStory);
      editorHandle = mountWorkspaceEditor({
        target: proseHost,
        initialJson: from.json,
        initialMarkdown: from.markdown,
        storyOutranksStaleSidecar: !from.waits,
        editable: !noWrite(),
        clearBelow: CORNER_HEIGHT,
        autolinkSeed: { elements: currentLore() },
        onUpdate: (snap) => {
          text.typed(snap);
          wordCount.updateIndicator(snap.wordCount);
        },
        mentionItems: (query) => buildMentionItems(query),
        onChipHover: (chip, id, type) => chipPreview.scheduleHoverShow(chip, id, type),
        onChipUnhover: () => chipPreview.scheduleHoverHide(),
        onChipClick: (_chip, id, _type) => {
          // Route chip clicks to the context pane — select the clicked
          // element there (preview slides in, lists highlight, graph
          // highlights). The hover preview popover stays for quick peeks;
          // click is the "commit to looking at this in detail" gesture and
          // belongs in the unified selection surface (the context pane).
          chipPreview.hideNow();
          document.dispatchEvent(new CustomEvent('atlas:context-select-element', {
            detail: { id },
          }));
        },
        onMentionInserted: (id) => {
          const worldId = getState().active?.worldId;
          if (worldId) pushRecent(worldId, id);
        },
      });
      text.drawn(from);
      // `story` changed while Atlas was closed and outranked the stale
      // rich-text copy: say so, once per scene per session.
      if (editorHandle.openedFromStory) noteOpenedFromStory(el.id, 'scene');

      // Sync chip labels to current element names immediately on mount —
      // covers the case where atlas_richtext_json was stored when elements
      // had different names. The synchronous sync triggers onUpdate (tx =
      // docChange), which schedules a save that persists the fresh labels.
      const elements = getState().data.elements;
      const byId = new Map<string, { name: string; aliases: string[] }>();
      for (const e of elements) {
        byId.set(e.id, {
          name: e.name || '',
          aliases: Array.isArray(e.atlas_aliases) ? e.atlas_aliases : [],
        });
      }
      relabelChips(editorHandle, (id) => byId.get(id) ?? null);
      editorHandle.editor.on('blur', onTextLeft);
      // Apply per-world spellcheck preference to the contenteditable.
      applySpellcheck();

      // Link-all corner affordance: a gentle icon at the prose
      // surface's top-right, visible only while unlinked mention candidates
      // exist. Click converts every hint in one transaction (one Ctrl+Z
      // undoes the batch). Refreshed on every editor transaction — the
      // autolink plugin's decorations are the candidate truth.
      // Not on a view-only world: the corner's one action links (conv. 149).
      if (!noWrite()) {
        editorHandle.editor.on('transaction', refreshLinkAllWidget);
        refreshLinkAllWidget();
      }

      // Register the live bulk ops so the tree-level "link mentions in all
      // scenes" routes THIS narrative through the editor (a disk write here
      // would be reverted by the next autosave).
      setLiveEditorOps({
        narrativeId: el.id,
        linkAll: (only?: string) => {
          const v = editorHandle?.editor.view;
          return v ? convertAllAutolinks(v, undefined, only) : 0;
        },
        unlinkAll: () => {
          const v = editorHandle?.editor.view;
          return v ? unlinkAllChips(v) : 0;
        },
        linkTerm: (term, target, opts) => {
          const ed = editorHandle?.editor;
          return ed ? linkTermInEditor(ed, term, target, opts) : 0;
        },
        linkSpans: (spansOf, target) => {
          const ed = editorHandle?.editor;
          return ed ? linkSpansInEditor(ed, spansOf, target) : 0;
        },
      });
    }

    // 5/6 — disclosures removed (moved to context pane).

    // 7. Ambient word-count widget — anchored bottom-right corner of the
    // workspace root (NOT inside the scrollable body, so it stays visible
    // across long narratives without scroll). Click → goal popover.
    root.appendChild(wordCount.renderWidget(el));
    text.ready(el);

    // Opened by a press on its words: the caret after the last one, once everything above it stands.
    const s = getState();
    const toWrite = takeStoryCaret(s.active?.worldId ?? '', el.id);
    if (toWrite && editorHandle && !noWrite() && !anyModalOpen() && mayChange(s.registry.worlds.find(w => w.id === s.active?.worldId), el)) {
      caretAfterLastLetter(editorHandle.editor);
    }

    // Prime the refresh-cache so the next render() tick is a no-op until
    // either the active narrative or the elements array reference changes.
    lastRefreshEl = el;
    lastRefreshElementsRef = getState().data.elements;
    lastRefreshMark = strandMarkKey(getState().active?.meta);
  }

  /**
   * The line on stories in stories, at the body's top under the sticky bar: drawn, kept or taken as the world now reads.
   * It stands over the text, so it neither comes nor goes while somebody is writing: as the text is left (`onTextLeft`).
   */
  function paintEmptyBook(body: HTMLElement, el: Element): void {
    const text = emptyBookLine(el, getState().data.elements, getState().active?.worldId ?? '', viewOnly);
    const had = body.querySelector<HTMLElement>(':scope > [data-role="writing-empty-book"]');
    if (!!had !== !!text && editorHandle && body.contains(document.activeElement)) return;
    if (!text) { had?.remove(); return; }
    if (had) { if (had.textContent !== text) had.textContent = text; return; }
    const p = document.createElement('p');
    p.className = 'atlas-writing-empty-book';
    p.setAttribute('data-role', 'writing-empty-book');
    p.textContent = text;
    body.prepend(p);
  }

  function refreshNonEditorSurfaces(el: Element): void {
    // Update header, breadcrumb, disclosures, ambient word count — but DON'T
    // touch the editor. The editor's DOM stays because we never wipe
    // `.atlas-writing-workspace-prose`'s contents — the editor instance owns
    // that subtree.
    const body = root.querySelector<HTMLElement>('.atlas-writing-workspace-body');
    if (!body) return;

    // Skip the cascade entirely when nothing relevant changed since the last
    // refresh. UI-only state ticks (popover open/close, sidebar mode toggle,
    // chip hover, find-bar interactions) re-enter render() but mutate neither
    // the active narrative nor the elements array — those should be no-ops
    // here. Typing ticks DO swap state.data.elements (debounced save → store
    // patch), so they fall through and refresh.
    const elementsRef = getState().data.elements;
    const markKey = strandMarkKey(getState().active?.meta);
    if (el === lastRefreshEl && elementsRef === lastRefreshElementsRef && markKey === lastRefreshMark) return;
    lastRefreshEl = el;
    lastRefreshElementsRef = elementsRef;
    lastRefreshMark = markKey;

    // Replace header (cheap — the renderHeader function is the same one
    // element-detail uses; works fine to re-render on every state change).
    // Never under a focused rename: the replace would blur and
    // commit the half-typed name. The rename's commit swaps the elements
    // array, which brings this refresh back with the new name.
    const oldHeader = root.querySelector<HTMLElement>('.atlas-middle-header');
    if (oldHeader && !isEditingIn(oldHeader)) oldHeader.replaceWith(renderHeader(el));

    // Replace sticky bar (breadcrumb + date + action icons).
    const oldCrumb = root.querySelector<HTMLElement>(':scope > .atlas-writing-workspace-crumb');
    const newCrumb = stickyBar.render(el);
    if (oldCrumb) oldCrumb.replaceWith(newCrumb);

    // The empty Book's line comes and goes with its first part (derived each refresh).
    paintEmptyBook(body, el);

    // Cast / Details / References surfaces moved to the context pane (right
    // pane writing-context tab). No replacements needed here anymore.

    // Replace ambient word-count widget (anchored on workspace root, not body).
    const oldWc = root.querySelector<HTMLElement>(':scope > .atlas-writing-workspace-wc-corner');
    const newWc = wordCount.renderWidget(el);
    if (oldWc) oldWc.replaceWith(newWc);
    else root.appendChild(newWc);
  }

  /**
   * The link-all corner button. Lifted to `prose-linkall-corner.ts` so
   * the KNOWLEDGE room can mount the same affordance — it mounts the same
   * editor into a host carrying the same prose class and had been missing this
   * button from the start. Behavior here is unchanged.
   */
  const linkAllCorner = createLinkAllCorner({
    getHost: () => root.querySelector<HTMLElement>('.atlas-writing-workspace-prose'),
    getView: () => editorHandle?.editor.view,
    toasts: toastManager,
  });
  function refreshLinkAllWidget(): void {
    linkAllCorner.refresh();
  }

  function teardownEditor(): void {
    if (editorHandle) {
      text.end();
      editorHandle.destroy();
      editorHandle = null;
    }
    setLiveEditorOps(null);
    linkAllCorner.deactivate();
    compiledSearch.clear();
    compiledCountFor = null;
    mountedForId = null;
    lastRefreshEl = null;
    lastRefreshElementsRef = null;
    lastRefreshMark = undefined;
  }

  // ============================================================================
  // Sub-renderers
  // ============================================================================

  /**
   * Read the per-world writing font preferences (size + family) and set them
   * as CSS custom properties on the workspace root. Called once at mount and
   * again via state subscription so Settings → Writing changes take effect
   * live. The font-family map is centralized here so adding a new preset
   * is one tiny edit.
   */
  /**
   * Apply the per-world spellcheck preference to the editor's contenteditable.
   * Reads writing_spellcheck (default true) from the world's registry entry
   * and sets the attribute. Runs on every render() so toggling Settings →
   * Writing → Spellcheck takes effect live.
   */
  function applySpellcheck(): void {
    if (!editorHandle) return;
    const state = getState();
    const active = state.active;
    if (!active) return;
    const entry = state.registry.worlds.find(w => w.id === active.worldId);
    const enabled = entry?.writing_spellcheck !== false;
    editorHandle.editor.view.dom.setAttribute('spellcheck', enabled ? 'true' : 'false');
  }

  function applyProseFontSize(workspaceRoot: HTMLElement): void {
    const state = getState();
    const active = state.active;
    if (!active) return;
    const entry = state.registry.worlds.find(w => w.id === active.worldId);
    const raw = entry?.writing_font_size_px;
    const px = typeof raw === 'number' && raw >= 12 && raw <= 22 ? raw : 15;
    workspaceRoot.style.setProperty('--atlas-prose-font-size', `${px}px`);

    const fam = entry?.writing_font_family ?? 'sans';
    workspaceRoot.style.setProperty('--atlas-prose-font-family', PROSE_FONT_STACKS[fam] ?? PROSE_FONT_STACKS.sans);
  }

  // ============================================================================
  // Lifecycle wiring
  // ============================================================================

  const unsubState = subscribe(render);
  const unsubHash = onHashChange(render);
  render();

  return () => {
    // Cleanup is synchronous, the folder write is not. It is begun FIRST, then
    // the editor goes: the write carries its own target and record, so it
    // completes correctly after the route has moved to another room.
    text.captureUnsaved();
    void text.flush();
    window.removeEventListener('pagehide', onPageHide);
    unLeaveWorld();
    unsubState();
    unsubHash();
    root.removeEventListener('keydown', onWorkspaceHotkey);
    document.removeEventListener('atlas:context-add-to-cast', onAddToCast);
    proseMenu.destroy();
    document.removeEventListener(WRITING_FOCUS_TOGGLE_EVENT, onFocusToggle);
    document.removeEventListener('keydown', onFocusEsc, true);
    hideFocusExit();
    chipPreview.destroy();
    findBar?.destroy();
    findBar = null;
    closed = true;
    teardownEditor();
    root.querySelector('.atlas-writing-notices')?.remove();
  };
}
