/**
 * Writing workspace editor — TipTap wrapper isolated from layout concerns.
 *
 * Mounts a TipTap editor with StarterKit + Mention (Phase E adds
 * the @ picker). Owns the markdown round-trip:
 *   - Load: read the story (`story-reader.ts`), or existing TipTap JSON when available
 *   - Save: serialize to markdown + emit JSON snapshot
 *
 * The workspace module orchestrates persistence (write to Narrative element);
 * this module only deals with editor lifecycle + content conversion.
 */

import { Editor, Extension } from '@tiptap/core';
import { renderMentionSuggestion, type MentionSuggestionItem } from './writing-workspace-mention';
import { EditorKit } from './writing-workspace-as-typed';
import { UndoEnds } from './prose-undo';
import { ElementChip } from './writing-workspace-element-chip';
import { serializeDocToMarkdown } from './writing-workspace-markdown';
import { countWords, markdownToPlainText } from './writing-word-count';
import { readStory } from './story-reader';
import { inOrder } from './writing-workspace-load';
import { storyOutranksSidecar } from './story-sidecar';
import {
  createSearchPlugin,
  setSearchQuery,
  stepSearch,
  clearSearch,
  getSearchState,
  findAllMatches,
  type SearchSetOptions,
} from './writing-workspace-search';
import {
  createAutolinkPlugin,
  buildAutolinkIndex,
  refreshAutolinkIndex,
  linkHintAt,
  type AutolinkIndex,
} from './writing-workspace-autolink';
import { sentenceOf } from './writing-workspace-name-press';
import type { Element } from '../core/types';
import { isValidChipLabel, trimMatchSpan, type SpanFinder } from '../core/prose-autolink';
import { lookupHeldId } from '../core/ow-links';
import { isKeptBlock, isPicture } from '../core/kept-as-typed';
import type { JSONContent } from '@tiptap/core';

export interface WorkspaceEditorOptions {
  /** Mount target — the editor takes over this element's contents. */
  target: HTMLElement;
  /** Initial JSON document (preferred when available). */
  initialJson?: JSONContent | null;
  /** Initial markdown (fallback when no JSON exists yet — e.g. legacy narratives). */
  initialMarkdown?: string;
  /**
   * THE SIDECAR RULE AT OPEN (`story-sidecar.ts`): when `initialMarkdown`
   * is the element's `story` and holds text `initialJson` (the sidecar) does
   * not, open the story. Scenes and knowledge entries pass true; a page block's
   * markdown is Atlas's own, so the share editor does not.
   */
  storyOutranksStaleSidecar?: boolean;
  /**
   * False mounts the prose read-only: a view-only world (conv. 149). Default
   * true. Programmatic commands still run, so a caller that writes on
   * `onUpdate` must skip the write itself.
   */
  editable?: boolean;
  /** Kept free under the line being written, for what stands over the foot of the room; none by default. */
  clearBelow?: number;
  /**
   * Fired after every content change, debounced upstream by the workspace.
   * Provides both markdown + JSON snapshots so the workspace can persist both
   * the canonical `story` field (markdown) and `atlas_richtext_json` (JSON).
   */
  onUpdate: (snapshot: { markdown: string; json: JSONContent; wordCount: number }) => void;
  /**
   * Hook for the @ picker — returns matching items for the current query.
   * Workspace provides this with access to the world's element list +
   * `atlas_aliases` field. Phase E feature; Phase C ships with an empty
   * provider so the editor mounts cleanly without mentions.
   */
  mentionItems?: (query: string) => MentionSuggestionItem[];
  /** Called when a chip is hovered (mouseenter). Workspace shows preview card. */
  onChipHover?: (chip: HTMLElement, id: string, type: string, sentence: () => string | null) => void;
  /** Called when the chip is left (mouseleave). Workspace hides preview card. */
  onChipUnhover?: () => void;
  /** Called when a chip is pressed (`writing-workspace-name-press.ts`). */
  onChipClick?: (chip: HTMLElement, id: string, type: string, press: NamePress) => void;
  /** Called when a dotted name is pressed, before it is linked: true where it was answered, and nothing is linked. */
  onHintPress?: (name: HTMLElement, hint: { id: string; type: string }, press: NamePress) => boolean;
  /** Called when the @ picker commits a new chip. Workspace pushes to recents. */
  onMentionInserted?: (id: string, type: string) => void;
  /**
   * Initial seed for the autolink plugin's name+alias index. When provided,
   * autolink hints render immediately on mount; otherwise the editor starts
   * with an empty index and the workspace can {@link WorkspaceEditorHandle.refreshAutolink}
   * to populate it.
   */
  autolinkSeed?: AutolinkSeed;
}

/** A press on a name in the text. */
export interface NamePress {
  /** It came from a finger or a pen, whatever the device. */
  finger: boolean;
  /** The sentence they first stand in, unless it is the pressed one. */
  sentence: () => string | null;
  /** On a dotted name that may be linked: link it. */
  link?: () => void;
}

export interface SearchMatchInfo {
  total: number;
  currentIndex: number; // 1-based for display; 0 when nothing matched.
  query: string;
  caseSensitive: boolean;
  wholeWord: boolean;
}

export interface SearchController {
  /** Set/update the search query + flags. Empty query clears the highlight. */
  setQuery(opts: SearchSetOptions): void;
  /** Move to the next match (wraps). No-op when zero matches. */
  next(): void;
  /** Move to the previous match (wraps). No-op when zero matches. */
  prev(): void;
  /** Replace the currently-highlighted match with `text`. Returns true if a match was replaced. */
  replaceCurrent(text: string): boolean;
  /** Replace every match with `text`. Returns the number of replacements. */
  replaceAll(text: string): number;
  /**
   * Turn EVERY current match into a chip to `target` in one undoable
   * transaction (the find bar's "Link to element"). Labels are the
   * matched text verbatim (convention #49b). Returns the count.
   */
  linkAllMatches(target: { id: string; type: string }): number;
  /** Drop the highlight + clear plugin state. */
  clear(): void;
  /** Current snapshot of match counts for UI display. */
  getInfo(): SearchMatchInfo;
}

export interface WorkspaceEditorHandle {
  /** Underlying TipTap instance — call `.destroy()` on unmount. */
  editor: Editor;
  /** Current markdown serialization. */
  getMarkdown: () => string;
  /** Current JSON document. */
  getJson: () => JSONContent;
  /** Replace contents — used when the active narrative changes. */
  setContent: (json: JSONContent | null, markdown: string) => void;
  /** Approximate live word count (whitespace-split, ignores chip labels). */
  getWordCount: () => number;
  /**
   * Walk the editor doc, update any elementChip's `label` attr whose stored
   * label is no longer a valid surface form for the element (rename
   * propagation, convention #48). A valid surface form is either the
   * element's canonical name OR one of its `atlas_aliases`. Aliases like
   * "annoying guy" for John are preserved — only stale names get rewritten.
   * Returns the count of nodes updated so callers can skip the save when
   * nothing changed.
   */
  syncChipLabels: (lookupSurface: (id: string) => { name: string; aliases: string[] } | null) => number;
  /** Find/replace controller — see {@link SearchController}. */
  search: SearchController;
  /** Rebuild the autolink name+alias index from a fresh elements list. */
  refreshAutolink: (elements: Element[]) => void;
  /** Tear down the editor and detach DOM listeners. */
  destroy: () => void;
  /** True when this mount opened `story` over a stale sidecar (the caller says so once). */
  openedFromStory: boolean;
}

/** A code block, and a block kept as typed, holds no chip: replacing inside it would split it. */
const inCodeBlock = (editor: Editor, pos: number): boolean => !!editor.state.doc.resolve(pos).parent.type.spec.code;

/**
 * Optional initial autolink seed. Workspace caller passes the world's elements
 * so the editor can decorate already-present matches on mount.
 */
/**
 * Chip every match of `term` to `target` in a live editor, independent of
 * the find bar's state (the tree-level term link routes the OPEN
 * narrative here so the write is a real transaction, undoable and
 * autosaved, rather than a disk write the next autosave would revert).
 */
export function linkTermInEditor(
  editor: Editor,
  term: string | readonly string[],
  target: { id: string; type: string },
  opts: { caseSensitive?: boolean; wholeWord?: boolean },
): number {
  const chipType = editor.state.schema.nodes.elementChip;
  if (!chipType) return 0;
  const matches = findAllMatches(editor.state.doc, term, Boolean(opts.caseSensitive), Boolean(opts.wholeWord));
  if (matches.length === 0) return 0;
  const ordered = [...matches].sort((a, b) => b.from - a.from);
  const tr = editor.state.tr;
  let n = 0;
  for (const m of ordered) {
    if (inCodeBlock(editor, m.from)) continue;
    const raw = editor.state.doc.textBetween(m.from, m.to, ' ', ' ');
    const span = trimMatchSpan(raw, 0, raw.length);
    if (!span) continue;
    const from = m.from + span[0];
    const to = m.from + span[1];
    const label = raw.slice(span[0], span[1]);
    tr.replaceWith(from, to, chipType.create({ id: target.id, type: target.type, label }));
    n++;
  }
  if (n > 0) editor.view.dispatch(tr);
  return n;
}

/**
 * Chip every span `spansOf` finds in each text node of a live editor to
 * `target`, in one transaction (undoable, autosaved): the context pane's Link
 * all on the open narrative. A node inside a link mark is passed over, as the
 * closed writes pass a web link over, and so is a code block; the label is
 * the node's own text.
 */
export function linkSpansInEditor(
  editor: Editor,
  spansOf: SpanFinder,
  target: { id: string; type: string },
): number {
  const chipType = editor.state.schema.nodes.elementChip;
  if (!chipType) return 0;
  const found: Array<{ from: number; to: number; label: string }> = [];
  editor.state.doc.descendants((node, pos) => {
    if (node.type.spec.code) return false; // a code block holds no chip: replacing inside it would split it
    if (!node.isText || !node.text) return;
    if (node.marks.some(m => m.type.name === 'link')) return;
    for (const [a, b] of spansOf(node.text)) found.push({ from: pos + a, to: pos + b, label: node.text.slice(a, b) });
  });
  if (found.length === 0) return 0;
  const tr = editor.state.tr;
  for (const f of found.sort((x, y) => y.from - x.from)) {
    tr.replaceWith(f.from, f.to, chipType.create({ id: target.id, type: target.type, label: f.label }));
  }
  editor.view.dispatch(tr);
  return found.length;
}

export interface AutolinkSeed {
  elements: Element[];
}

/**
 * Build a configured TipTap instance for the writing workspace.
 *
 * Initial content rule: prefer `initialJson` (high-fidelity richtext from
 * atlas_richtext_json); fall back to `initialMarkdown` read by `readStory`;
 * empty doc if neither is present.
 */
export function mountWorkspaceEditor(opts: WorkspaceEditorOptions): WorkspaceEditorHandle {
  const { target, initialJson, initialMarkdown, onUpdate, mentionItems, onChipHover, onChipUnhover, onChipClick, onHintPress, onMentionInserted } = opts;
  /** The last press in the text was a finger's or a pen's: a click says so itself in some browsers only. */
  let finger = false;

  // Pick initial content: JSON wins if non-empty, else the story as `readStory` reads it, else empty.
  let initial: JSONContent | string;
  const openedFromStory = !!opts.storyOutranksStaleSidecar && !!initialJson && !isEmptyJsonDoc(initialJson)
    && storyOutranksSidecar(initialJson, initialMarkdown);
  if (initialJson && !isEmptyJsonDoc(initialJson) && !openedFromStory) {
    initial = inOrder(initialJson);
  } else if (initialMarkdown && initialMarkdown.trim().length > 0) {
    initial = readStory(initialMarkdown);
  } else {
    initial = '';
  }

  const editor = new Editor({
    element: target,
    extensions: [
      EditorKit.configure({
        // Keep the standard Link extension for non-OW URLs (https://, etc.).
        // ow:// links get converted to chips post-parse so the link mark
        // only carries genuine outbound URLs.
      }) as any,
      UndoEnds as any,
      // Search/find-replace plugin — exposed through editorHandle.search.
      Extension.create({
        name: 'atlasSearch',
        addProseMirrorPlugins: () => [createSearchPlugin()],
      }) as any,
      // Autolink plugin — Tab-to-link hints over name/alias matches.
      Extension.create({
        name: 'atlasAutolink',
        addProseMirrorPlugins: () => {
          const initialIndex: AutolinkIndex = buildAutolinkIndex(opts.autolinkSeed?.elements ?? []);
          return [createAutolinkPlugin(initialIndex, (view, name, { candidate, from }) => !!onHintPress?.(name, candidate, {
            finger,
            sentence: () => sentenceOf(view, candidate.id, from),
            ...(view.editable ? { link: () => linkHintAt(view, from, candidate.id) } : {}),
          }))];
        },
      }) as any,
      ElementChip.configure({
        HTMLAttributes: {
          class: 'atlas-element-chip',
        },
        suggestion: {
          char: '@',
          items: ({ query }) => (mentionItems ? mentionItems(query).slice(0, 8) : []),
          render: renderMentionSuggestion,
          command: ({ editor, range, props }) => {
            // Replace the trigger + query with an elementChip node carrying
            // id, type, label. TipTap's default Mention command works for
            // {id, label}; we extend it to also carry `type`.
            const id = (props as any).id;
            const type = (props as any).type ?? 'character';
            const label = (props as any).label;
            editor
              .chain()
              .focus()
              .insertContentAt(range, [
                {
                  type: 'elementChip',
                  attrs: { id, type, label },
                },
              ])
              .run();
            // Notify upstream so the workspace can update its picker-recents
            // tracker. Runs after the transaction so the chip is real DOM.
            if (id) {
              onMentionInserted?.(id, type);
            }
          },
        },
      }) as any,
    ],
    content: initial,
    autofocus: false,
    editable: opts.editable !== false,
    editorProps: opts.clearBelow ? { scrollThreshold: { top: 0, right: 0, left: 0, bottom: opts.clearBelow }, scrollMargin: { top: 5, right: 5, left: 5, bottom: opts.clearBelow } } : {},
    onUpdate: ({ editor }) => {
      const json = editor.getJSON();
      // Use our custom serializer so element chips become ow:// markdown links.
      const markdown = serializeDocToMarkdown(json);
      const wordCount = computeWordCount(editor);
      onUpdate({ markdown, json, wordCount });
    },
    onCreate: ({ editor }) => {
      // Wire chip hover + click via event delegation. The Mention extension
      // renders chips as `span.atlas-element-chip` with `data-id` / `data-type`
      // attrs; we listen on the editor's contenteditable container.
      const dom = editor.view.dom;
      const sentenceAt = (chip: HTMLElement, id: string) => (): string | null =>
        (chip.isConnected ? sentenceOf(editor.view, id, editor.view.posAtDOM(chip, 0)) : null);
      dom.addEventListener('pointerdown', e => { finger = e.pointerType === 'touch' || e.pointerType === 'pen'; }, true);
      dom.addEventListener('mouseenter', (e) => {
        const target = e.target as HTMLElement | null;
        if (!target?.closest) return;
        const chip = target.closest<HTMLElement>('.atlas-element-chip');
        if (!chip) return;
        const id = chip.dataset.id;
        if (!id || !onChipHover) return;
        onChipHover(chip, id, chip.dataset.type ?? 'character', sentenceAt(chip, id));
      }, true);
      dom.addEventListener('mouseleave', (e) => {
        const target = e.target as HTMLElement | null;
        if (!target?.closest) return;
        const chip = target.closest<HTMLElement>('.atlas-element-chip');
        if (!chip) return;
        onChipUnhover?.();
      }, true);
      dom.addEventListener('click', (e) => {
        const target = e.target as HTMLElement;
        const chip = target.closest<HTMLElement>('.atlas-element-chip');
        if (!chip) return;
        const id = chip.dataset.id;
        const type = chip.dataset.type ?? 'character';
        if (!id) return;
        e.preventDefault();
        onChipClick?.(chip, id, type, { finger, sentence: sentenceAt(chip, id) });
      });
    },
  });

  const search: SearchController = {
    setQuery(opts) {
      setSearchQuery(editor.view, opts);
    },
    next() {
      stepSearch(editor.view, 1);
    },
    prev() {
      stepSearch(editor.view, -1);
    },
    replaceCurrent(text) {
      const s = getSearchState(editor.state);
      if (!s || s.currentIndex < 0 || s.matches.length === 0) return false;
      const match = s.matches[s.currentIndex];
      editor.chain().focus().insertContentAt({ from: match.from, to: match.to }, text).run();
      // After the replacement, the plugin's `apply` runs against the post-doc
      // transaction and rebuilds matches. The current index maps forward.
      return true;
    },
    replaceAll(text) {
      const s = getSearchState(editor.state);
      if (!s || s.matches.length === 0) return 0;
      // Replace from end → start to keep earlier offsets stable.
      const ordered = [...s.matches].sort((a, b) => b.from - a.from);
      const tr = editor.state.tr;
      for (const m of ordered) {
        tr.insertText(text, m.from, m.to);
      }
      editor.view.dispatch(tr);
      return ordered.length;
    },
    linkAllMatches(target) {
      const s = getSearchState(editor.state);
      if (!s || s.matches.length === 0) return 0;
      const chipType = editor.state.schema.nodes.elementChip;
      if (!chipType) return 0;
      // End -> start so earlier offsets stay valid; labels read from the
      // pre-transaction doc, which is what the writer saw highlighted.
      const ordered = [...s.matches].sort((a, b) => b.from - a.from);
      const tr = editor.state.tr;
      let n = 0;
      for (const m of ordered) {
        if (inCodeBlock(editor, m.from)) continue;
        const raw = editor.state.doc.textBetween(m.from, m.to, ' ', ' ');
        const span = trimMatchSpan(raw, 0, raw.length);
        if (!span) continue;
        const from = m.from + span[0];
        const to = m.from + span[1];
        const label = raw.slice(span[0], span[1]);
        tr.replaceWith(from, to, chipType.create({ id: target.id, type: target.type, label }));
        n++;
      }
      if (n > 0) editor.view.dispatch(tr);
      return n;
    },
    clear() {
      clearSearch(editor.view);
    },
    getInfo() {
      const s = getSearchState(editor.state);
      if (!s) {
        return { total: 0, currentIndex: 0, query: '', caseSensitive: false, wholeWord: false };
      }
      return {
        total: s.matches.length,
        currentIndex: s.matches.length > 0 ? s.currentIndex + 1 : 0,
        query: s.query,
        caseSensitive: s.caseSensitive,
        wholeWord: s.wholeWord,
      };
    },
  };

  return {
    editor,
    openedFromStory,
    getMarkdown: () => serializeDocToMarkdown(editor.getJSON()),
    getJson: () => editor.getJSON(),
    setContent: (json, markdown) => {
      if (json && !isEmptyJsonDoc(json)) {
        editor.commands.setContent(inOrder(json), { emitUpdate: false });
      } else if (markdown && markdown.trim().length > 0) {
        editor.commands.setContent(readStory(markdown), { emitUpdate: false });
      } else {
        editor.commands.setContent('', { emitUpdate: false });
      }
    },
    getWordCount: () => computeWordCount(editor),
    syncChipLabels: (lookupSurface) => syncChipLabelsImpl(editor, lookupSurface),
    search,
    refreshAutolink: (elements) => refreshAutolinkIndex(editor.view, elements),
    destroy: () => editor.destroy(),
  };
}

/**
 * Walks the editor doc, finds elementChip nodes whose stored label is stale
 * relative to the live element name, and rewrites them via a single
 * transaction. Returns the count of updated nodes.
 *
 * No-op when nothing changed — important because this function is called on
 * every state subscription tick and any transaction triggers `onUpdate` which
 * triggers a debounced save. A truly empty round = no chained save loop.
 */
function syncChipLabelsImpl(
  editor: Editor,
  lookupSurface: (id: string) => { name: string; aliases: string[] } | null,
): number {
  const updates: Array<{ pos: number; newLabel: string }> = [];
  editor.state.doc.descendants((node, pos) => {
    if (node.type.name !== 'elementChip') return;
    const id = node.attrs.id as string | null;
    if (!id) return;
    // As held, then lowercase: a chip saved with an id in capitals still resolves.
    const surface = lookupHeldId(id, lookupSurface);
    if (!surface) return; // Element deleted — leave the stale label; chip still serializes correctly.
    const currentLabel = node.attrs.label;
    // A chip label is "valid" if it is any casing of the canonical name OR
    // any alias (isValidChipLabel, shared with the autolink kernel). Aliases
    // like "annoying guy" for John are how writers preserve in-prose surface
    // forms, and the autolink matches case-insensitively and
    // labels keep the writer's exact casing — so the comparison here MUST
    // fold case too, or this sync would quietly undo the writer's-text rule
    // one tick after every promotion. Only a label that matches neither name
    // nor alias in any casing is a stale pre-rename name, and gets updated.
    if (isValidChipLabel(currentLabel, surface)) return;
    updates.push({ pos, newLabel: surface.name });
  });

  if (updates.length === 0) return 0;

  const tr = editor.state.tr;
  for (const { pos, newLabel } of updates) {
    const node = tr.doc.nodeAt(pos);
    if (!node || node.type.name !== 'elementChip') continue;
    tr.setNodeAttribute(pos, 'label', newLabel);
  }
  // Mark the transaction so the workspace can distinguish "internal sync"
  // from "user edit" if needed (currently both trigger the same save path,
  // and that's fine — saving with the fresh label is the durable correction).
  tr.setMeta('atlas-chip-sync', true);
  // Nobody typed it: undo right after opening leaves it.
  tr.setMeta('addToHistory', false);
  editor.view.dispatch(tr);
  return updates.length;
}

function isEmptyJsonDoc(json: JSONContent | null | undefined): boolean {
  if (!json) return true;
  const content = json.content;
  if (!Array.isArray(content) || content.length === 0) return true;
  // Single empty paragraph is considered empty.
  if (content.length === 1) {
    const only = content[0];
    if (only.type === 'paragraph' && (!only.content || only.content.length === 0)) return true;
  }
  return false;
}

/**
 * The editor's word count is the SHARED `countWords` — the compiled view
 * reports the same number over the same prose, and it can only do that if
 * neither side owns its own rule. What stands as typed is Markdown still, and
 * is read as that view reads it.
 */
function computeWordCount(editor: Editor): number {
  return countWords(editor.getText({
    textSerializers: {
      codeBlock: ({ node }) => (isKeptBlock(node.type.name, node.attrs) ? markdownToPlainText(node.textContent) : node.textContent),
      elementChip: ({ node }) => (isPicture(node.attrs) ? markdownToPlainText(node.attrs.label) : node.attrs.label ?? node.attrs.id ?? ''),
    },
  }));
}
