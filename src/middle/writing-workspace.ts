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
import { bulkLinkTerm } from './writing-bulk-link';
import { recordAliasIfForeign } from './prose-link-existing';
import { pickElement } from '../ui/element-picker-modal';
import { WRITING_FOCUS_TOGGLE_EVENT } from '../core/hotkeys';
import type { JSONContent } from '@tiptap/core';
import { onLeaveWorld } from '../core/leave-flush';
import { currentLore } from '../core/parlor-room';
import { emptyBookLine } from './writing-helpers';
import { nameOrUnnamed } from '../core/type-words';
import { savedWords } from '../core/saved-words';
import { sameText } from '../core/same-text';
import { withoutAddresses } from '../core/ow-links';
import { dropWaiting, dropWaitingWithout, keepWaiting, waitingFor, type WaitingText } from '../core/waiting-text';
import { pressOncePerKey } from '../core/dom-utils';
import { sayQuietly } from '../ui/say-quietly';
import { pressHeld } from '../ui/press';
import { serializeDocToMarkdown } from './writing-workspace-markdown';

/**
 * Public reset (was used to clear per-narrative disclosure state). Disclosures
 * are gone now; this stays as a tiny no-op so existing call-sites don't need
 * to be hunted down. Drop entirely once we're certain there are no callers.
 */
export function resetWritingWorkspaceMemory(): void {
  viewModeByNarrative.clear();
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

function resolveViewMode(el: Element, allElements: readonly Element[]): WritingViewMode {
  const stored = viewModeByNarrative.get(el.id);
  if (stored) return stored;
  // A text that waits for its writer to choose is seen where it is written.
  if (waitingFor(getState().active?.worldId ?? '', el.id)) return 'this-level';
  return narrativeHasChildren(el, allElements, getState().active?.worldId ?? '') ? 'compiled' : 'this-level';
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

/**
 * A prose write in flight. `id` is the narrative the text was typed into and
 * `baseline` is what was last known saved for THAT narrative — both captured
 * when the save was scheduled, never re-derived later. The route, the mounted
 * editor and the workspace itself may all have moved on by the time this
 * lands; none of them are consulted.
 */
type PendingWrite = {
  id: string;
  baseline: string | null;
  markdown: string;
  json: JSONContent;
  /** The opening it was typed in: what that knows of the text in the folder decides whether it may be written. */
  at: Opening;
};

/** The corner with the word count and the word that a text was saved, and a little over it: the line being written stays above. */
const CORNER_HEIGHT = 48;

/** What a person reads once the editor was drawn from somebody else's text. */
const SHOWN_ANEW = 'This scene was changed elsewhere. You see the new text.';
/** Over the prose while the person chooses: what they write goes on, and is not saved. */
const MEANWHILE = 'Somebody changed this scene meanwhile. Yours is not saved yet.';
/** How long after a scene was left its waiting text is spoken of. */
const LEFT_MS = 200;
/** How soon a new text that waits for a hand to be free is tried again. */
const BUSY_MS = 300;

/** Is this text of the folder's one this opening knows of? */
const knownTo = (at: Opening, text: unknown): boolean => sameText(text, at.stands) || at.handed.some(t => sameText(text, t));

/** One opening of a narrative in the editor: what its corner may say of the text being saved. */
interface Opening {
  worldId: string;
  /** Somebody wrote in it: a save of a chip's new label alone is nobody's text. */
  wrote: boolean;
  /** The text in the folder as far as this opening knows: as it was opened, then what its last save put there. */
  stands: unknown;
  /** Texts handed to the store and not answered yet. Any text there but these is somebody else's. */
  handed: string[];
  /** A save of this opening has landed. */
  kept: boolean;
  /** Somebody wrote what no save has put in the folder yet. */
  unsaved: boolean;
  /** The file is being asked what stands in it. */
  asking: boolean;
  /** Somebody else's text, as it is shown, while the person chooses between it and their own. */
  theirs: Element | null;
  /** The choice stood in this opening, so a text of it may be kept in this browser's storage. */
  asked: boolean;
  /** What stood in the editor last is kept there; false where it had no room. */
  waits: boolean;
  /** The folder holds what stands in the editor, and that is said. */
  saved: boolean;
  /** Said aloud in this opening; `owed`: a later one landed and was not, so it is said when the text is left. */
  heard: boolean;
  owed: boolean;
}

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
  let lastSavedMarkdown: string | null = null;
  let pendingSaveTimer: number | null = null;
  /**
   * The pending write carries the id of the narrative the text CAME FROM, and
   * the baseline it was typed against. Both are captured at schedule time, so
   * a flush that runs after the route has already moved still writes to the
   * right element (the room-exit data-loss class; see persistSnapshot).
   */
  let pendingSnapshot: PendingWrite | null = null;
  // The latest save started per narrative: "Retry now" on a failed
  // save runs only while no later save of that narrative has started, so an
  // older text never overwrites a newer one.
  const latestSave = new Map<string, number>();
  let saveSeq = 0;
  // Saves of a narrative the store has not answered yet, and the text its last one put in the folder since it was
  // mounted: a snapshot's own baseline is from when it was typed, and a save may have landed after that.
  const underWay = new Map<string, number>();
  const landedText = new Map<string, string>();
  // The desktop shell's build: the saves that did not reach the folder, counted
  // for its close gate, and the last one's error (already said by its toast).
  let persistFailure: { n: number; err: unknown } = { n: 0, err: null };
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

  let opening: Opening | null = null;
  /** The chip labels are being brought up to date, which the editor hears as writing. */
  let relabelling = false;
  const wordCount = createWordCount({
    root,
    getSaved: () => (opening?.saved ? savedWords(opening.worldId) : ''),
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
      viewModeByNarrative.set(el.id, mode);
      void flushPendingSave().then(() => mountForNarrative(el));
    },
    onFind: () => openFind('find'),
  });

  // Prose right-click menu + inline-create / split / unlink-chip actions.
  // Attaches its own contextmenu + hotkey-event listeners; torn down in cleanup.
  const proseMenu = createProseContextMenu({
    root,
    getEditorHandle: () => editorHandle,
    getActiveNarrative,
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
    const { changed, count } = await bulkLinkTerm(ids, info.query, target, opts);
    if (count === 0) {
      toastManager.info('Nothing to link');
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

  /** Match the existing sync debounce window — same UX as inline field edits. */
  function getSaveDebounceMs(): number {
    const ms = getState().registry.sync_debounce_ms;
    return typeof ms === 'number' && ms >= 200 ? ms : 1000;
  }

  function scheduleSave(snapshot: { markdown: string; json: JSONContent }): void {
    // Address the write NOW, while we still know who it belongs to.
    // A view-only world never saves: the chip-label sync's transaction lands here too (conv. 149).
    if (mountedForId === null || !opening || noWrite()) return;
    pendingSnapshot = { id: mountedForId, baseline: lastSavedMarkdown, at: opening, ...snapshot };
    if (pendingSaveTimer !== null) {
      window.clearTimeout(pendingSaveTimer);
    }
    pendingSaveTimer = window.setTimeout(() => {
      pendingSaveTimer = null;
      const snap = pendingSnapshot;
      pendingSnapshot = null;
      if (snap) void persistSnapshot(snap);
    }, getSaveDebounceMs());
  }

  /** A letter: the folder no longer holds what stands here. */
  function noteWriting(): void {
    if (!opening || relabelling) return;
    opening.wrote = true;
    opening.unsaved = true;
    // The quiet line has been read; a choice, and a text to be copied, stay.
    if (root.querySelector(':scope > p.atlas-writing-notice')) showNotice(null);
    if (!opening.saved) return;
    opening.saved = false;
    wordCount.updateSaved();
  }

  const inText = (): boolean => !!editorHandle && editorHandle.editor.view.dom.contains(document.activeElement);

  /**
   * A save of `at` landed. It is said only on the opening the text came from, and only while
   * nothing was typed since. Aloud at the first of an opening and once the text is left, never at every pause.
   */
  function noteSaved(at: Opening): void {
    if (at !== opening || !at.wrote || at.saved || pendingSnapshot !== null || listSaysOther(at)) return;
    at.saved = true;
    wordCount.updateSaved();
    if (at.heard && inText()) { at.owed = true; return; }
    sayAloud(at);
  }

  /** The world's list holds another text of the open narrative than this opening put in the folder: a sync round brought one. */
  function listSaysOther(at: Opening): boolean {
    const el = getState().data.elements.find(e => e.id === mountedForId);
    return el !== undefined && !knownTo(at, el.story);
  }

  function sayAloud(at: Opening): void {
    at.heard = true;
    at.owed = false;
    sayQuietly(savedWords(at.worldId));
  }

  const onTextLeft = (): void => { if (opening?.saved && opening.owed) sayAloud(opening); };

  /** Typed and taken back after a save of this opening: said again once the file itself says it holds that text. */
  async function noteTakenBack(at: Opening, id: string, markdown: string, seq: number): Promise<void> {
    if (at !== opening || !at.kept || !sameText(at.stands, markdown)) return;
    const folder = getActiveStore();
    if (!folder) return;
    let now: Element | null;
    try { now = await folder.updateElementWith(id, () => null); } catch { return; }
    if (!now || latestSave.get(id) !== seq) return;
    if (sameText(now.story, markdown)) noteSaved(at); else receive(at, now);
  }

  /** Bring the chips' labels up to the elements' names: a write of Atlas's own, never somebody's text. */
  function relabelChips(handle: WorkspaceEditorHandle, lookup: Parameters<WorkspaceEditorHandle['syncChipLabels']>[0]): void {
    relabelling = true;
    try { handle.syncChipLabels(lookup); } finally { relabelling = false; }
  }

  /** Flush any pending save immediately. Called on narrative switch / unmount. */
  async function flushPendingSave(): Promise<void> {
    if (pendingSaveTimer !== null) {
      window.clearTimeout(pendingSaveTimer);
      pendingSaveTimer = null;
    }
    if (pendingSnapshot) {
      const snap = pendingSnapshot;
      pendingSnapshot = null;
      await persistSnapshot(snap);
    }
  }

  /**
   * Page-unload safety net. Browsers fire `pagehide` on tab close, navigation
   * away, and reload — including (unlike `unload`) the back/forward cache
   * lifecycle. We fire the pending save synchronously-ish; if the browser
   * gives the FS Access API enough time to flush, the user's last keystroke
   * lands. Best effort — there is no fully-synchronous file-system write API
   * in the browser, so any guarantee weaker than "we tried" is a lie.
   */
  function onPageHide(): Promise<void> {
    // Capture latest editor state if onUpdate hasn't fired yet for the most
    // recent transaction (defensive — onUpdate is synchronous from TipTap's
    // dispatchTransaction, so this is rarely a no-op, but cheap insurance).
    if (editorHandle && opening && mountedForId !== null && !pendingSnapshot) {
      const markdown = editorHandle.getMarkdown();
      if (lastSavedMarkdown !== null && markdown !== lastSavedMarkdown) {
        pendingSnapshot = {
          id: mountedForId,
          baseline: lastSavedMarkdown,
          markdown,
          json: editorHandle.getJson(),
          at: opening,
        };
      }
    }
    // The desktop shell's build: the leave flush rejects when its text did
    // not reach the folder, so the shell's close waits (contract §8). It
    // rejects with the save's own error, which its toast already said
    // (`showProblem` marks it shown), so the flush does not say it again: a
    // stand-in error here was said a second time, as a problem Atlas "did not
    // expect". Not left to the adapter's write watch alone: a save refused
    // before any write (a damaged file, a refusal by the store) writes nothing
    // the watch could see.
    if (import.meta.env.VITE_ATLAS_SHELL) {
      const failedBefore = persistFailure.n;
      return flushPendingSave().then(() => {
        if (persistFailure.n !== failedBefore) throw persistFailure.err;
      });
    }
    return flushPendingSave();
  }
  window.addEventListener('pagehide', onPageHide);
  // Same flush before a world switch empties the elements this save needs.
  const unLeaveWorld = onLeaveWorld(onPageHide);

  /**
   * SOMEBODY ELSE'S TEXT: a sync round, or another program on disk, changed the open scene. One road for both: the
   * world's list says another text than this opening knows, and the file itself is asked, since a list may be older
   * than the save it is read beside. With nothing unsaved the editor is drawn from the new text; with something
   * unsaved neither text goes without a press (`meet`).
   */
  async function weigh(at: Opening): Promise<void> {
    if (at.asking || at.theirs || at !== opening || mountedForId === null) return;
    const folder = getActiveStore();
    if (!folder) return;
    const id = mountedForId;
    at.asking = true;
    let now: Element | null;
    try {
      // A view-only world's store takes no write, an empty one included; it is written by Atlas alone.
      now = noWrite() ? await folder.getElement(id) : await folder.updateElementWith(id, () => null);
    } catch { return; } finally { at.asking = false; }
    if (now) receive(at, now);
  }

  /** `now`: the scene as the file has it. */
  function receive(at: Opening, now: Element): void {
    if (at !== opening || !editorHandle || at.theirs || knownTo(at, now.story)) return;
    // The very same text, written by both.
    if (sameText(now.story, editorHandle.getMarkdown())) { at.stands = now.story; return; }
    if (at.unsaved) { meet(at, now); return; }
    if (handBusy()) { window.setTimeout(() => { void weigh(at); }, BUSY_MS); return; }
    showAnew(now);
  }

  /** Something is held that a new text would take: a word being composed, a menu, a picker, a name or a search being typed, a finger down. */
  function handBusy(): boolean {
    const a = document.activeElement;
    return !!editorHandle?.editor.view.composing || pressHeld()
      || document.querySelector('.atlas-mention-popover, .atlas-prose-context-menu, .atlas-modal-overlay') !== null
      || (a instanceof HTMLElement && root.contains(a) && a.matches('input, textarea, select'));
  }

  /**
   * Somebody else's text stands in the folder and the person has written something no save has put there: they
   * choose, whenever they like. Typing goes on meanwhile and is kept in this browser; nothing is written to the
   * folder, and no pause and no timer decides it.
   */
  function meet(at: Opening, theirs: Element): void {
    at.theirs = theirs;
    at.asked = true;
    at.saved = false;
    wordCount.updateSaved();
    keepMine(at, theirs.id, { markdown: editorHandle!.getMarkdown(), json: editorHandle!.getJson() });
    showNotice(choiceBlock(at, theirs));
    sayQuietly(MEANWHILE);
    void readListBack();
  }

  function keepMine(at: Opening, id: string, text: { markdown: string; json: JSONContent }): void {
    at.waits = keepWaiting(at.worldId, id, text);
  }

  /**
   * As the scene is left with the choice open: where the text is, or the text itself where it can't be kept. A
   * moment later, since the room may only be drawn again: with the choice standing over the same scene there is
   * nothing to say.
   */
  function sayWaits(at: Opening, id: string, theirs: Element, mine: string): void {
    window.setTimeout(() => { if (document.querySelector<HTMLElement>('[data-role="writing-theirs"]')?.dataset.for !== id) sayLeft(at, id, theirs, mine); }, LEFT_MS);
  }

  function sayLeft(at: Opening, id: string, theirs: Element, mine: string): void {
    const name = nameOrUnnamed(theirs);
    const s = getState();
    const copy = { actions: [{ label: 'Copy the text', run: () => { navigator.clipboard.writeText(mine).catch(() => toastManager.error('The text could not be copied.')); } }] };
    if (s.active?.worldId === at.worldId && !s.data.loading && !s.data.elements.some(e => e.id === id)) {
      dropWaiting(at.worldId, id);
      toastManager.show(`What you typed for ${name} can't be saved: it is not in this world any more.`, 'info', 0, copy);
    } else if (at.waits) toastManager.info(`Your text of ${name} waits there.`);
    else toastManager.show(`Your text of ${name} is not saved, and this browser has no room to keep it.`, 'info', 0, copy);
  }

  function choiceBlock(at: Opening, theirs: Element): HTMLElement {
    const block = document.createElement('div');
    block.className = 'atlas-writing-notice is-choice';
    block.dataset.role = 'writing-theirs';
    block.dataset.for = theirs.id;
    block.setAttribute('role', 'group');
    block.setAttribute('aria-label', MEANWHILE);
    const line = document.createElement('p');
    line.className = 'atlas-writing-notice-line';
    line.textContent = MEANWHILE;
    const quote = quoteOf(theirs.story, 'Their text is empty.');
    const see = unfolds(quote, 'theirs');
    const acts = document.createElement('div');
    acts.className = 'atlas-writing-notice-acts';
    acts.append(see, press('Keep theirs', 'theirs-keep', e => { void keepTheirs(at, theirs, e); }), press('Save mine', 'theirs-mine', e => { saveMine(at, theirs, e); }));
    block.append(line, acts, quote);
    return block;
  }

  /** The press that unfolds a text under it, folded to begin with: a long one would take half a phone. */
  function unfolds(quote: HTMLElement, whose: 'theirs' | 'yours'): HTMLButtonElement {
    quote.id = `atlas-writing-${whose}`;
    quote.hidden = true;
    const see = press(`See ${whose}`, `${whose}-see`, () => {
      keepLines(() => { quote.hidden = !quote.hidden; });
      see.setAttribute('aria-expanded', String(!quote.hidden));
      see.textContent = `${quote.hidden ? 'See' : 'Hide'} ${whose}`;
    });
    see.setAttribute('aria-expanded', 'false');
    see.setAttribute('aria-controls', quote.id);
    return see;
  }

  /** A text to read and to copy, scrolling in itself; a link in it reads as its words. */
  function quoteOf(story: unknown, empty: string): HTMLElement {
    const box = document.createElement('div');
    box.className = 'atlas-writing-notice-text';
    const text = typeof story === 'string' ? withoutAddresses(story, id => nameOrUnnamed(getState().data.elements.find(e => e.id === id) ?? { type: 'element' })) : '';
    box.textContent = text.trim() === '' ? empty : text;
    box.tabIndex = 0;
    return box;
  }

  function press(label: string, act: string, run: (e: MouseEvent) => void): HTMLButtonElement {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'atlas-btn-ghost';
    b.dataset.action = act;
    b.textContent = label;
    pressOncePerKey(b);
    b.addEventListener('click', run);
    return b;
  }

  /** The press took itself away: a keyboard goes back to the prose. */
  const backToText = (e: MouseEvent): void => { if (e.detail === 0) editorHandle?.editor.view.focus(); };

  /** Mine, against the text that was shown: one newer still is met in its turn. */
  function saveMine(at: Opening, theirs: Element, e: MouseEvent): void {
    if (at !== opening || at.theirs !== theirs || !editorHandle || mountedForId === null) return;
    at.stands = theirs.story;
    at.theirs = null;
    showNotice(null);
    backToText(e);
    if (pendingSaveTimer !== null) window.clearTimeout(pendingSaveTimer);
    pendingSaveTimer = null;
    pendingSnapshot = null;
    void persistSnapshot({ id: mountedForId, baseline: lastSavedMarkdown, markdown: editorHandle.getMarkdown(), json: editorHandle.getJson(), at }, true);
  }

  /** Theirs, as the file has it now; mine stands over it to be copied until the scene is left. */
  async function keepTheirs(at: Opening, theirs: Element, e: MouseEvent): Promise<void> {
    if (at !== opening || at.theirs !== theirs || !editorHandle) return;
    const folder = getActiveStore();
    const now = await folder?.updateElementWith(theirs.id, () => null).catch(() => null) ?? theirs;
    if (at !== opening || at.theirs !== theirs || !editorHandle) return;
    const mine = editorHandle.getMarkdown();
    at.theirs = null;
    dropWaiting(at.worldId, theirs.id);
    showAnew(now, mineBlock(mine));
    backToText(e);
  }

  function mineBlock(mine: string): HTMLElement {
    const block = document.createElement('div');
    block.className = 'atlas-writing-notice is-choice';
    block.dataset.role = 'writing-mine';
    const line = document.createElement('p');
    line.className = 'atlas-writing-notice-line';
    line.textContent = 'You see their text. Yours stands here to be copied, and goes when you leave the scene.';
    const quote = quoteOf(mine, 'Your text is empty.');
    const copy = press('Copy the text', 'mine-copy', () => {
      navigator.clipboard.writeText(mine).then(() => { copy.textContent = 'Copied'; }, () => {
        // No clipboard here: the text stands selected, to be copied by hand.
        if (quote.hidden) see.click();
        window.getSelection()?.selectAllChildren(quote);
        copy.textContent = 'Selected, copy it by hand';
      });
    });
    const see = unfolds(quote, 'yours');
    const acts = document.createElement('div');
    acts.className = 'atlas-writing-notice-acts';
    acts.append(see, copy);
    block.append(line, acts, quote);
    return block;
  }

  /** The editor drawn from the new text: the scroll and the caret stay where they were, as near as can be, and one line says it. */
  function showAnew(now: Element, say: HTMLElement = noticeLine(SHOWN_ANEW)): void {
    // What waits to be written here is a chip's new label at the most: it is brought up to date in the new text anyway.
    if (pendingSaveTimer !== null) window.clearTimeout(pendingSaveTimer);
    pendingSaveTimer = null;
    pendingSnapshot = null;
    const hadFocus = inText();
    const caret = editorHandle!.editor.state.selection.from;
    const scroll = root.querySelector<HTMLElement>('.atlas-writing-workspace-body')?.scrollTop ?? 0;
    const side = parseRichtextJson(now.atlas_richtext_json);
    // Atlas's own copy beside a text it wasn't saved with is the old text.
    mountForNarrative(now, { preferStory: !side || !sameText(serializeDocToMarkdown(side), now.story) });
    const handle = editorHandle;
    if (!handle) return;
    const at = Math.min(caret, handle.editor.state.doc.content.size - 1);
    handle.editor.commands.setTextSelection(at);
    // At once, not a frame later as the editor's own command does: a key pressed between would be the page's.
    if (hadFocus) handle.editor.view.focus();
    const body = root.querySelector<HTMLElement>('.atlas-writing-workspace-body');
    if (body) body.scrollTop = scroll;
    showNotice(say);
    sayQuietly(SHOWN_ANEW);
    void readListBack();
  }

  /** Read by itself after a text was met in the file before the world's list had it. */
  async function readListBack(): Promise<void> {
    const folder = getActiveStore();
    if (!folder) return;
    try { patchElementsFrom(folder, await folder.listElements()); } catch { /* the next read says it */ }
  }

  /**
   * What the room says of the text itself, between its bar and the prose: it covers no line, and the lines under
   * it stay where they are on the screen as far as the scroll allows. Null takes it away.
   */
  function showNotice(node: HTMLElement | null): void {
    keepLines(() => {
      root.querySelector(':scope > .atlas-writing-notice')?.remove();
      if (node) root.querySelector('.atlas-writing-workspace-body')?.before(node);
    });
  }

  /** `change` moves the prose's top: the lines stay where they are on the screen. */
  function keepLines(change: () => void): void {
    const body = root.querySelector<HTMLElement>('.atlas-writing-workspace-body');
    const was = body?.getBoundingClientRect().top ?? 0;
    change();
    if (body) body.scrollTop += body.getBoundingClientRect().top - was;
  }

  function noticeLine(text: string): HTMLElement {
    const p = document.createElement('p');
    p.className = 'atlas-writing-notice';
    p.dataset.role = 'writing-notice';
    p.textContent = text;
    return p;
  }

  /**
   * Silent relation-only save. Used by the mount-time self-heal pass to bring
   * stale narrative.<relation> fields current with prose mentions, without
   * touching `story` or `atlas_richtext_json` (those are still the user's
   * canonical writing surface). No save-indicator flash; no toast on failure
   * beyond the console — self-heal is best-effort housekeeping, not a user op.
   */
  async function selfHealRelations(elementId: string, patch: Partial<Element>): Promise<void> {
    const folder = getActiveStore();
    if (!folder) return;
    if (mountedForId !== elementId) return; // workspace tore down or switched
    try {
      await folder.updateElement(elementId, patch);
      await refreshElementsAfterWrite(folder);
      requestPushIfLinked();
    } catch (err) {
      console.error('[writing-workspace] self-heal failed', err);
    }
  }

  /**
   * Write a pending snapshot to the element it came from.
   *
   * This used to resolve its target from the LIVE url (`getActiveNarrative()`)
   * and bail when that disagreed with the mounted editor. Both readings move
   * before the flush does: leaving the writing room empties the route of any
   * narrative id, so the lookup returned null and the guard dropped the write
   * — and `flushPendingSave` had already cleared `pendingSnapshot`, so the
   * text was gone from the editor, from state and from disk, silently. Atlas
   * has no undo. (reproduced live: type, then click another room inside
   * the debounce window.)
   *
   * The write is now addressed by the id captured at schedule time, so the
   * route and the mounted editor are simply not consulted.
   *
   * It asks first: the text in the folder is read in the same lock, and one
   * this opening doesn't know is somebody else's (a sync round's, another
   * program's). Then nothing is written.
   */
  async function persistSnapshot(snap: PendingWrite, chosen = false): Promise<void> {
    if (noWrite()) return; // the unmount and pagehide captures reach here too (conv. 149)
    // Neither text goes without a press: until then this one waits beside the folder.
    if (snap.at.theirs) { keepMine(snap.at, snap.id, snap); return; }
    const seq = ++saveSeq;
    latestSave.set(snap.id, seq);
    const el = getState().data.elements.find(e => e.id === snap.id) ?? null;
    if (!el) return; // deleted out from under us — nothing to write to
    const folder = getActiveStore();
    if (!folder) return;

    const { at } = snap;
    // Skip no-op writes — markdown unchanged from what THIS narrative last
    // saved (the baseline travels with the snapshot; `lastSavedMarkdown` may
    // already belong to a different narrative by now). Never while a save of
    // it is under way, nor against a baseline an earlier save has overtaken:
    // letters taken back meanwhile stayed in the file.
    const last = landedText.get(snap.id) ?? snap.baseline;
    if (!chosen && !underWay.get(snap.id) && last !== null && snap.markdown === last) { at.unsaved = false; await noteTakenBack(at, snap.id, snap.markdown, seq); return; }

    const relationPatch = computeRelationPatch(el, snap.markdown, linkTargetsIn(getState().data.elements));
    const patch: Partial<Element> = {
      story: snap.markdown,
      atlas_richtext_json: snap.json,
      ...relationPatch,
    };

    try {
      let ran = false;
      let theirs: Element | null = null;
      underWay.set(snap.id, (underWay.get(snap.id) ?? 0) + 1);
      try {
        await folder.updateElementWith(snap.id, now => {
          ran = true;
          if (!knownTo(at, now.story) && !sameText(now.story, snap.markdown)) { theirs = now; return null; }
          at.handed.push(snap.markdown);
          return patch;
        });
        // Gone, or never to be changed here: refused in the store's own words.
        if (!ran) await folder.updateElement(snap.id, patch);
        if (!theirs) { landedText.set(snap.id, snap.markdown); at.stands = snap.markdown; at.kept = true; }
      } finally {
        underWay.set(snap.id, underWay.get(snap.id)! - 1);
        const i = at.handed.indexOf(snap.markdown);
        if (i >= 0) at.handed.splice(i, 1);
      }
      if (theirs) {
        // The scene was left while this ran: the choice waits for it to be opened again.
        if (at !== opening) { at.theirs = theirs; keepMine(at, snap.id, snap); sayWaits(at, snap.id, theirs, snap.markdown); } else receive(at, theirs);
        return;
      }
      // An older one too, kept before the storage was full: it never comes back over what was saved since.
      if (at.asked && !at.theirs) { dropWaiting(at.worldId, snap.id); at.waits = false; }
      if (latestSave.get(snap.id) === seq && pendingSnapshot === null) at.unsaved = false;
      // Only advance the mount's baseline if this write BELONGS to the
      // currently mounted narrative — a late flush for the previous one must
      // not tell the new editor its text is already saved.
      if (mountedForId === snap.id) lastSavedMarkdown = snap.markdown;
      await refreshElementsAfterWrite(folder);
      requestPushIfLinked();
      // A later save of the same text says it for itself.
      if (latestSave.get(snap.id) === seq) noteSaved(at);
    } catch (err) {
      // After Save mine, what waits is brought up to what could not be written.
      if (at.asked) keepMine(at, snap.id, snap);
      if (at === opening && at.saved) { at.saved = false; wordCount.updateSaved(); }
      if (import.meta.env.VITE_ATLAS_SHELL) persistFailure = { n: persistFailure.n + 1, err };
      console.error('[writing-workspace] save failed', err);
      showProblem(err, {
        doing: 'saving this scene',
        dedupeKey: `scene-save:${snap.id}`,
        retry: () => { if (latestSave.get(snap.id) === seq) void persistSnapshot(snap, chosen); },
      });
    }
  }

  // ============================================================================
  // Layout — header + breadcrumb + date + prose + collapsibles + footer
  // ============================================================================

  function render(): void {
    const state = getState();
    if (!state.active) {
      root.innerHTML = '<div class="atlas-pane-empty">No world open. Pick one from the sidebar.</div>';
      teardownEditor();
      return;
    }
    const el = getActiveNarrative();
    if (!el) {
      // Should not happen — writing.ts dispatches to empty state instead.
      root.innerHTML = '<div class="atlas-pane-empty">No narrative selected.</div>';
      teardownEditor();
      return;
    }

    if (mountedForId !== el.id) {
      void flushPendingSave().then(() => mountForNarrative(el));
      return;
    }
    // Same narrative — refresh non-editor surfaces (header, breadcrumb,
    // disclosures) without remounting the editor (would clobber cursor).
    refreshNonEditorSurfaces(el);
    if (opening && listSaysOther(opening)) {
      if (opening.saved) { opening.saved = false; wordCount.updateSaved(); }
      void weigh(opening);
    }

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

  function mountForNarrative(el: Element, opts: { preferStory?: boolean } = {}): void {
    teardownEditor();
    root.innerHTML = '';
    mountedForId = el.id;
    stubMounted = isKnownOf(el);
    lastSavedMarkdown = el.story ?? null;
    landedText.delete(el.id);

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
          void selfHealRelations(el.id, initialPatch);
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
      opening = { worldId: getState().active!.worldId, wrote: false, stands: el.story, handed: [], kept: false, unsaved: false, asking: false, theirs: null, asked: false, waits: false, saved: false, heard: false, owed: false };
      // A reload after an outside `story` edit skips the stale rich-text copy.
      const initialJson = opts.preferStory ? null : parseRichtextJson(el.atlas_richtext_json);
      const initialMarkdown = typeof el.story === 'string' ? el.story : '';
      // A text that waited for its writer to choose stands in the editor again, with the choice over it.
      const waits = noWrite() ? null : stillWaiting(opening.worldId, el);

      editorHandle = mountWorkspaceEditor({
        target: proseHost,
        initialJson: waits ? waits.json : initialJson,
        initialMarkdown: waits ? waits.markdown : initialMarkdown,
        storyOutranksStaleSidecar: !waits,
        editable: !noWrite(),
        clearBelow: CORNER_HEIGHT,
        autolinkSeed: { elements: currentLore() },
        onUpdate: (snap) => {
          scheduleSave({ markdown: snap.markdown, json: snap.json });
          wordCount.updateIndicator(snap.wordCount);
          noteWriting();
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
      // The "unsaved?" baseline is the EDITOR's serialisation of what it
      // loaded, not the raw `story`: TipTap
      // re-serialises (a trailing newline, `*` bullets), so an untouched scene
      // read as dirty and every flush, now run before each live-folder pass,
      // wrote Atlas's stale text over the outside edit it was about to show.
      lastSavedMarkdown = editorHandle.getMarkdown();
      if (waits) {
        // The kept copy may be another hand's, or an older Atlas's: the words decide.
        if (!sameText(lastSavedMarkdown, waits.markdown)) editorHandle.setContent(null, waits.markdown);
        opening.wrote = true;
        opening.unsaved = true;
      }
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
    if (opening?.unsaved) meet(opening, el);

    // Prime the refresh-cache so the next render() tick is a no-op until
    // either the active narrative or the elements array reference changes.
    lastRefreshEl = el;
    lastRefreshElementsRef = getState().data.elements;
    lastRefreshMark = strandMarkKey(getState().active?.meta);
  }

  /** The text of this scene that waits; one that is the scene's own by now waits no more. */
  function stillWaiting(worldId: string, el: Element): WaitingText | null {
    const waits = waitingFor(worldId, el.id);
    if (!waits || !sameText(waits.markdown, el.story)) return waits;
    dropWaiting(worldId, el.id);
    return null;
  }

  /** The empty Book's line at the body's top, under the sticky bar: drawn, kept or taken as the world now reads. */
  function paintEmptyBook(body: HTMLElement, el: Element): void {
    const text = emptyBookLine(el, getState().data.elements, getState().active?.worldId ?? '', viewOnly);
    const had = body.querySelector<HTMLElement>(':scope > [data-role="writing-empty-book"]');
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
      // Left with the choice open: what stands in the editor is kept, and said once.
      if (opening?.theirs && mountedForId !== null) {
        const text = { markdown: editorHandle.getMarkdown(), json: editorHandle.getJson() };
        keepMine(opening, mountedForId, text);
        sayWaits(opening, mountedForId, opening.theirs, text.markdown);
      }
      editorHandle.destroy();
      editorHandle = null;
    }
    setLiveEditorOps(null);
    linkAllCorner.deactivate();
    compiledSearch.clear();
    compiledCountFor = null;
    opening = null;
    mountedForId = null;
    lastSavedMarkdown = null;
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

  function parseRichtextJson(raw: unknown): JSONContent | null {
    if (!raw) return null;
    if (typeof raw === 'string') {
      try {
        return JSON.parse(raw) as JSONContent;
      } catch {
        return null;
      }
    }
    if (typeof raw === 'object') return raw as JSONContent;
    return null;
  }

  // ============================================================================
  // Lifecycle wiring
  // ============================================================================

  // The texts of scenes that are gone go with them.
  const start = getState();
  if (start.active && !start.data.loading && start.data.elements.length > 0) dropWaitingWithout(start.active.worldId, new Set(start.data.elements.map(e => e.id)));

  const unsubState = subscribe(render);
  const unsubHash = onHashChange(render);
  render();

  return () => {
    // Cleanup is synchronous, the folder write inside persistSnapshot is not.
    // We initiate the write FIRST (with a defensive snapshot capture in case
    // onUpdate has not run for the latest transaction), then tear down. The
    // write carries its own target id and baseline, so it completes correctly
    // after teardown has nulled `mountedForId` and after the route has already
    // moved to another room — which is exactly the case that used to lose it.
    // This comment previously claimed the pre-await guard made the
    // in-flight write safe; it did not, because the other half of that guard
    // read the live url. Addressing the write fixed it; the claim is now true.
    if (editorHandle && opening && mountedForId !== null && !pendingSnapshot) {
      const markdown = editorHandle.getMarkdown();
      if (lastSavedMarkdown !== null && markdown !== lastSavedMarkdown) {
        pendingSnapshot = {
          id: mountedForId,
          baseline: lastSavedMarkdown,
          markdown,
          json: editorHandle.getJson(),
          at: opening,
        };
      }
    }
    void flushPendingSave();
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
    teardownEditor();
    showNotice(null);
  };
}
