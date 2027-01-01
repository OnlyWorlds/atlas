/**
 * Share room — compose + manage sharing pages (Narratives, subtype 'page')
 * for this world (DESIGN_SHARING.md, Track B).
 *
 * Views (URL is the source of truth):
 *   - list   (`/share`)          — the world's pages; "+ new page".
 *   - detail (`/share/<pageId>`) — one page: name, intent, the block builder.
 *
 * The builder is an ordered single-column block stack (S2): heading + prose
 * (+ element-card, S2b). One block edits at a time — clicking a block swaps
 * its static render for an inline editor; structural actions (add / move /
 * delete) commit any open editor first. Every blocks save is one change of the
 * page as it stands in the file, read in its own lock (`editBlocks`), and goes
 * through `pageBlocksPatch` so the refs mirror + the page's text stay in
 * lockstep with the blocks (core/sharing.ts). Somebody else may have written
 * on the page: `blocksOf` reads what they wrote, and an open text or heading
 * is written over no other text than the one it was made from: a heading by
 * `writeHeading`, a text paragraph by paragraph (`meet`, `share-open-text.ts`).
 *
 * Publishing (S4, live): the Publish section drives publish / republish /
 * revoke through `sync/sharing-client.ts` (contract v0.3, slug-addressed
 * mutations) and mirrors the served state into `atlas_page_pub`.
 *
 * Re-render discipline (same as knowledge-room): views build once; same-view
 * data ticks resync only what changed (title, block stack when NOT editing);
 * a missing page id renders an honest not-found interim that retries on data
 * ticks (deep-URL-before-load + id-swap transients self-resolve).
 */

import { getState, subscribe } from '../core/state';
import { worldIsViewOnly } from '../core/view-only';
import { navigate, shareHash, elementHash, settingsHash, parseHash, onHashChange } from '../core/router';
import { getActiveStore } from '../core/active-store';
import { previewStyles } from './preview-css';
import { getEditorSettings } from '../registry/registry';
import { isSeatWorld, pinWhoOf, SEAT_SECRET_MISSING_LINE, worldPin } from '../core/seat';
import { rateWaitOf } from '../sync/rate-wait';
import { refreshElementsAfterWrite, requestPushIfLinked } from '../sync/sync-attach';
import { escapeText } from '../core/dom-utils';
import {
  PAGE_SUBTYPE,
  isPageNarrative, listPages, pageIntentOf, blocksOf, blockSummary,
  findUniquePageName, newBlockId, pageBlocksPatch, pagePubOf, pageContentSig, editedSincePublish, compilePageStory,
  pageThemeOf, PAGE_THEME_ACCENTS, PAGE_THEME_FONTS, type PageTheme,
  type PageBlock, type HeadingBlock, type ProseBlock, type ElementCardBlock, type PagePubState,
} from '../core/sharing';
import { saysSame } from '../core/page-text';
import { sayQuietly } from '../ui/say-quietly';
import { asClosed, blocksRound, isNews, learnWritten, leftAs, meetPage, nowFrom, openText, withOpen, type MetText, type OpenText } from './share-open-text';
import { addPageContents } from './share-page-contents';
import { renderBlockView, renderPayloadPage, populatedCardFields, setBuilderCharts } from './share-page-render';
import { mountAgentMarkSlot } from './element-agent-mark';
import type { ChartConfig } from '../visualization/timeline/types';
import {
  buildPagePayload, leftOutPageLine, pageNotPublishedLine, pageSharesOf,
  type PageShares, type ShareRow, type SharePart, type ShareClauses, type PagePayload,
} from '../core/share-payload';
import { pageWeightLine } from '../core/page-weight';
import {
  SharingClient, SharingApiError, sharingErrorMessage,
  isValidSlug, suggestSlug, publicUrlFor, type SharedPageRow,
} from '../sync/sharing-client';
import { humanizeFieldName } from './element-detail-fields';
import { pickElement } from '../ui/element-picker-modal';
import type { Element } from '../core/types';
import { ToastManager } from '../ui/toast-manager';
import { showProblem } from '../ui/problem-fixes';
import type { JSONContent } from '@tiptap/core';
import type { ShareEditorHandle } from './share-editor';
import type { CaretPlace } from './prose-caret';
import { makeEditableTitle, type EditableTitleHandle } from './editable-title';
import { makeDrillInPrefix } from '../ui/drill-in';
import { onLeaveWorld } from '../core/leave-flush';
import { isPartialSlice } from '../core/provenance';
import { missingLabel, nameOrUnnamed, ownName, quotedName, typeNameStart } from '../core/type-words';
import { appWords } from '../core/app-words';

/** What a Full pin shares, in the words the rows of what a page shares use. A Full pin sends every filled-in field but
 * what `isCardSkipField` keeps back: the server's stamps and author fields, its marks, `known_of`, the profile keys
 * (`isProfileField`; a key of another tool's own, `x_mytool_note`, is sent). */
const FULL_PIN_LEAVES = 'leaving out when and by whom it was written, the marks OnlyWorlds tools keep on it (such as reviews and reports), and Atlas\'s own working fields (such as alternate names)';
export const FULL_PIN_HINT = `Included pins share their element's name, type, description and image on the published page. Turn on Full for a pin to share every filled-in field of that element, ${FULL_PIN_LEAVES}. Before you publish, the list of what this page shares names every field it sends.`;
export const FULL_PIN_ON = `Sharing every filled-in field of this element, ${FULL_PIN_LEAVES}. Click to share only name, type, description and image.`;
/** The hint drawn above a map block's pins: short, so it points at the switch and the list rather than repeat them. */
export const FULL_PIN_SHOWN_HINT = 'Checked pins share name, type, description and image. Click Full on a pin to share more of its element: the switch says what, and the list of what this page shares names each field.';
/** Said at the top of a Full page tab: its address is this browser's own, so it cannot be sent. */
export const FULL_PAGE_NOTE = import.meta.env.VITE_ATLAS_SHELL ? appWords('share.fullPageNote') : 'A preview in this tab only: its address opens nowhere else. To share the page, publish it.';
export const FULL_PIN_OFF = `Sharing name, type, description and image. Click to share every filled-in field of this element, ${FULL_PIN_LEAVES}.`;

/**
 * The first element under `root` matching `selector` whose `data-<key>` is
 * exactly `value`. Matched by its data, never by a value written into a
 * selector: a block id is any non-empty string, and one holding a line feed
 * breaks a quoted selector.
 */
function byData(root: ParentNode | null | undefined, selector: string, key: string, value: string): HTMLElement | null {
  if (!root) return null;
  for (const el of root.querySelectorAll<HTMLElement>(selector)) {
    if (el.dataset[key] === value) return el;
  }
  return null;
}

/** "A", "A and B", "A, B and C". */
function andList(items: readonly string[]): string {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

/** World text as an isolated run: a name read right to left never reorders the line around it. */
function bdi(text: string): HTMLElement {
  const el = document.createElement('bdi');
  el.textContent = text;
  return el;
}

/** A page as a confirm names it: its own name in quotes, or the unnamed page ("The unnamed page" at a line's start). */
function pageInLine(page: Element | undefined, start = false): string {
  const own = page ? ownName(page) : '';
  return own ? `"${own}"` : nameOrUnnamed({ type: 'narrative' }, { start, word: 'page' });
}

/** Said over the text one had open, where somebody else changed it meanwhile: theirs stands before it. */
export const BOTH_TEXTS = 'Somebody changed this text while you were writing. Both are here.';

/**
 * A heading while it is open. It may be written over a block that still says what this one was made from (`stands`: as
 * it was opened, or as it was last written here), and over nothing else.
 */
interface OpenHeading {
  pageId: string;
  blockId: string;
  stands: string[];
  /** The blocks before it, where it goes back to if its own is gone. */
  after: string[];
}

/**
 * A text that was left and could not be written, by its page: as it was typed, with the page it was typed on, so what
 * somebody else wrote meanwhile is told from it. It is open again when somebody comes back to the page, whatever else
 * was open in between. For as long as Atlas is.
 */
const unwritten = new Map<string, { at: OpenText; markdown: string; json: JSONContent }>();

/** After so long an open text asks again, where a word was being composed or a menu was open. */
const BUSY_MS = 400;

/** What a heading or a text block says. */
const wordsOf = (b: PageBlock | undefined): string =>
  (b?.kind === 'heading' ? `${b.level === 2 ? '##' : '#'} ${b.text}` : b?.kind === 'prose' ? b.markdown.trim() : '');

/** What a world without a sharing client lacks beside its key: a seat secret, the account PIN, or (no world) either. */
export function missingCredentialWords(worldId: string | null): string {
  const who = pinWhoOf(worldId ? getState().registry.worlds.find(w => w.id === worldId) : undefined);
  return who === 'seat' ? 'seat secret' : who === 'account' ? 'account PIN' : 'account PIN or seat secret';
}

export function mountShareRoom(target: HTMLElement, toasts: ToastManager): () => void {
  target.innerHTML = '';
  const root = document.createElement('div');
  root.className = 'atlas-share-room';
  target.appendChild(root);

  let disposed = false;                          // set on unmount
  let mountedView: string | null = null;        // 'list' | '<pageId>' | null
  // Whether the mounted view found its target — false = not-found interim;
  // same-view ticks retry a full build (resolves load/id-swap transients).
  let mountedResolved = true;
  // Visitor preview toggle (detail view) — ephemeral, resets on view switch.
  let previewMode = false;
  // T-S7 meta row (Theme + Publish) expanded state — ephemeral, collapsed by
  // default so Blocks lead; resets on view switch.
  let metaExpanded = false;
  // Elements ref at last build — same-view ticks skip work when the data
  // didn't change (hash-echo renders, ui-slice patches).
  let lastBuiltElementsRef: readonly Element[] | null = null;
  let pageTitleHandle: EditableTitleHandle | null = null;  // detail header title (sync on tick)
  let pageAgentMark: ReturnType<typeof mountAgentMarkSlot> | null = null;  // the quiet agent mark (sync on tick)
  let proposedNote: HTMLElement | null = null;  // what publishing leaves out, proposed or hidden (conv. 168, 170; sync on tick)
  function syncProposedNote(page: Element): void {
    if (!proposedNote) return;
    const line = leftOutPageLine(page, getState().data.elements, pageCharts);
    if (proposedNote.textContent !== (line ?? '')) proposedNote.textContent = line ?? '';
    proposedNote.hidden = line === null;
  }
  // What the next Publish or Republish sends (1.125.13), in the Publish section.
  // Built with the section; kept in step on every data tick and when the
  // charts load, by replacing only its own node (never the section: the
  // address input keeps its text and focus). Cleared at every buildDetail.
  let sharesList: HTMLElement | null = null;
  let sharesSig = '';
  // State 3 (live) says what a republish sends; State 2 what a publish sends.
  let sharesLive = false;
  function syncSharesList(page: Element): void {
    const node = sharesList;
    if (!node || !node.isConnected) return;
    // A page Publish refuses (hidden or proposed) lists nothing: its own line says why.
    node.hidden = pageNotPublishedLine(page) !== null;
    const shares = pageSharesOf(page, getState().data.elements, pageCharts);
    const sig = JSON.stringify(shares);
    if (sig === sharesSig) return;
    // A press that had the focus keeps it, when its part is still there.
    const focused = node.contains(document.activeElement) ? (document.activeElement as HTMLElement) : null;
    const fresh = renderSharesList(page.id, shares, sharesLive);
    fresh.hidden = node.hidden;
    node.replaceWith(fresh);
    sharesList = fresh;
    sharesSig = sig;
    if (focused?.dataset.pressKey) {
      byData(fresh, '[data-press-key]', 'pressKey', focused.dataset.pressKey)?.focus();
    }
  }
  /** A proposed or hidden page is not published (conv. 168, conv. 170): said, and nothing sent. */
  function refuseProposedPage(page: Element): boolean {
    const line = pageNotPublishedLine(page);
    if (!line) return false;
    toasts.info(line);
    return true;
  }
  // A view-only world reads its pages: each opens in the visitor preview, with
  // no new page, rename, block edit, theme, publish or delete (conv. 149).
  // Rooms remount per world, so one read at mount holds.
  const viewOnly = worldIsViewOnly();

  const wid = () => getState().active?.worldId ?? null;
  const elOf = (id: string): Element | undefined => getState().data.elements.find(e => e.id === id);
  const resolveName = (id: string): string | null => elOf(id)?.name || null;
  /** A page's blocks as this world reads them. */
  const blocksHere = (page: Element): PageBlock[] => blocksOf(page, getState().data.elements);

  // The world's saved charts (.atlas/charts.json) — kept warm for chart blocks:
  // the builder freezes them live (setBuilderCharts) and publish/preview pass
  // them into buildPagePayload. Reloaded on mount + on the id-swap signal.
  let pageCharts: ChartConfig[] = [];
  async function refreshCharts(): Promise<void> {
    const folder = getActiveStore();
    pageCharts = folder ? await folder.readCharts() : [];
    setBuilderCharts(pageCharts);
    // What a chart block sends changes here with no data tick.
    const shown = mountedView && mountedView !== 'list' ? elOf(mountedView) : undefined;
    if (shown) syncSharesList(shown);
    // Chart blocks freeze from pageCharts — force a block rebuild once warm so a
    // page opened directly (URL) with a chart block doesn't stay "chart not
    // found". renderBlocks bypasses render()'s same-elements skip-optimization.
    // Never under an open prose block: renderBlocks wipes the
    // host and remounts the editor from the in-memory block, which does not
    // hold the pending snapshot yet. Closing the editor re-renders the blocks.
    if (mountedView && mountedView !== 'list' && !editingBlockId) renderBlocks(mountedView);
  }

  // ---- writes ---------------------------------------------------------------

  // Page writes are SERIALIZED through a promise chain. Two rapid edits on
  // the same page (name blur + intent change, or successive block edits)
  // would otherwise race inside FolderStore.updateElement's read-merge-write:
  // the second call's read snapshot predates the first call's write, so the
  // second write silently reverts the first field (lost update). The chain
  // guarantees each patch reads the previous patch's result.
  let writeChain: Promise<void> = Promise.resolve();

  /** Resolves true when the write landed — publish uses this to avoid toasting
   *  success over a failed mirror write. The chain itself never rejects.
   *  `quiet`: the caller says what failed itself (one toast, not two).
   *  A patch may be made from the page as it stands in the file, inside its
   *  lock; one that comes back null writes nothing. */
  function patchPage(
    id: string,
    patch: Record<string, unknown> | ((now: Element) => Record<string, unknown> | null),
    store?: ReturnType<typeof getActiveStore>,
    opts: { quiet?: boolean } = {},
  ): Promise<boolean> {
    // Every page write funnels here; a view-only world's store refuses them all (conv. 149).
    if (viewOnly) return Promise.resolve(false);
    const step = writeChain.then(async () => {
      // A caller that captured its store before an await
      // writes through THAT store, and only while it is still the active one
      // (a write-then-refresh into another world would clobber its elements).
      const folder = store ?? getActiveStore();
      if (!folder) return false;
      if (store && getActiveStore() !== store) return false;
      try {
        if (typeof patch === 'function') {
          let [ran, idle] = [false, false];
          await folder.updateElementWith(id, now => {
            ran = true;
            const made = patch(now);
            idle = made === null;
            return made as Partial<Element> | null;
          });
          // Gone, or not to be written: the store's own refusal.
          if (!ran) await folder.updateElement(id, {});
          if (idle) return true;
        } else await folder.updateElement(id, patch as Partial<Element>);
        await refreshElementsAfterWrite(folder);
        requestPushIfLinked();
        return true;
      } catch (err) {
        console.error('[share-room] update failed', err);
        // No retry button: page writes are serialized patches, and a stale
        // one replayed later could undo a newer edit.
        if (!opts.quiet) showProblem(err, { doing: 'saving this page', toasts });
        return false;
      }
    });
    writeChain = step.then(() => undefined);
    return step;
  }

  /**
   * Every blocks mutation funnels here: a change of the blocks as the page in
   * the file reads, so what somebody else wrote there since the screen was
   * drawn is in what is saved. Null changes nothing.
   */
  function editBlocks(pageId: string, change: (blocks: PageBlock[], now: Element) => readonly PageBlock[] | null): Promise<boolean> {
    return patchPage(pageId, now => {
      const next = change(blocksHere(now), now);
      return next && pageBlocksPatch(next, resolveName);
    });
  }

  /** One block changed, found by its id; gone meanwhile, nothing is. */
  function editBlock<K extends PageBlock['kind']>(pageId: string, blockId: string, kind: K, change: Partial<Extract<PageBlock, { kind: K }>>): Promise<boolean> {
    return editBlocks(pageId, blocks => (blocks.some(b => b.id === blockId && b.kind === kind)
      ? blocks.map(b => (b.id === blockId ? { ...b, ...change } as PageBlock : b)) : null));
  }

  const addBlockToEnd = (pageId: string, block: PageBlock): Promise<boolean> => editBlocks(pageId, blocks => [...blocks, block]);

  /**
   * A page created this moment: its detail view opens with the title already
   * in edit mode, so the page gets a real name at once instead of sitting in
   * the element list as "new page". Consumed by the first build.
   */
  let renameOnOpen: string | null = null;

  /** "+ new page": create immediately with a unique name, land in the detail view. */
  async function createPage(): Promise<void> {
    const worldId = wid();
    const folder = getActiveStore();
    if (!worldId || !folder || viewOnly) return;
    try {
      const created = await folder.createElement('narrative', {
        name: findUniquePageName(getState().data.elements),
        subtype: PAGE_SUBTYPE,
        story: '',
        atlas_page_intent: 'show',
        atlas_page_blocks: [],
        atlas_page_refs: [],
      } as Partial<Element>);
      const fresh = await refreshElementsAfterWrite(folder);
      requestPushIfLinked();
      if (fresh) {
        renameOnOpen = created.id;
        navigate(shareHash(worldId, created.id));
      }
    } catch (err) {
      console.error('[share-room] create failed', err);
      showProblem(err, { doing: 'creating the page', toasts });
    }
  }

  /**
   * Delete a page. Confirm gated by the Editing setting (same as
   * element-detail / knowledge); navigate to the list BEFORE the data tick so
   * the detail view never renders not-found for its own deletion.
   */
  async function deletePage(id: string): Promise<void> {
    const folder = getActiveStore();
    const worldId = wid();
    if (!folder || !worldId || viewOnly) return;
    const el = elOf(id);

    // Published-page guard: deleting the element destroys the only mirror of
    // the slug — without a revoke-first, the server row would stay live and
    // count against the quota with NO recovery path in the UI. Always confirm
    // (regardless of the confirm_before_delete setting — this is a public,
    // destructive action) and take the published page down before the local delete.
    const pub = el ? pagePubOf(el) : null;
    let publishConfirmed = false;
    if (pub && !pub.revoked) {
      const client = sharingClientForActiveWorld();
      const url = publicUrlFor(pub.slug);
      // Asked as every delete is, by its type's word and quoted name, then what being published adds.
      const ask = `Delete ${quotedName(el ?? { type: 'narrative' }, { word: 'page', typed: true })}?`;
      const msg = client
        ? `${ask} It is published at ${url}. Deleting it also takes the published page down.`
        : `${ask} It is published at ${url}, but Atlas has no key or ${missingCredentialWords(worldId)} for this world, so the published page would stay up with no way to revoke it from here.`;
      if (!window.confirm(msg)) return;
      publishConfirmed = true;
      if (client) {
        try {
          await client.revoke(pub.slug);
        } catch (err) {
          if (!(err instanceof SharingApiError && err.code === 'not_found')) {
            surfaceSharingError(err, 'taking the published page down');
            return; // abort: retry the delete once the server is reachable
          }
          // not_found = already gone server-side; the delete may proceed.
        }
      }
    }

    if (!publishConfirmed && getEditorSettings(getState().registry).confirm_before_delete) {
      let dependentCount = 0;
      try {
        dependentCount = (await folder.findDependents(id)).length;
      } catch { /* fall through with 0 */ }
      const extra = dependentCount > 0
        ? ` This also deletes ${dependentCount} element${dependentCount === 1 ? '' : 's'} filed under it.`
        : '';
      // `el ?? …` is a fallback the page on screen never reaches: its row holds the element it deletes.
      if (!window.confirm(`Delete ${quotedName(el ?? { type: 'narrative' }, { word: 'page', typed: true })}?${extra} This cannot be undone.`)) return;
    }
    teardownEditSession();
    navigate(shareHash(worldId));
    // Route the delete through the same chain as page writes — a queued
    // name/intent/block patch lands (or fails) before the file disappears,
    // instead of throwing "element not found" into a misleading error toast.
    writeChain = writeChain.then(async () => {
      try {
        await folder.deleteElement(id);
        await refreshElementsAfterWrite(folder);
        requestPushIfLinked();
        // Said as the app's other delete notes say a name, with no quotes: "Deleted Arrival", "Deleted the unnamed page".
        toasts.success(`Deleted ${nameOrUnnamed(el ?? { type: 'narrative' }, { word: 'page' })}`);
      } catch (err) {
        console.error('[share-room] delete failed', err);
        showProblem(err, { doing: 'deleting the page', toasts });
      }
    });
    await writeChain;
  }

  // ---- block edit session -----------------------------------------------------

  let editingBlockId: string | null = null;
  let blocksHost: HTMLElement | null = null;

  // Prose editor session (one live editor at a time; lazy TipTap chunk).
  let proseMount: ShareEditorHandle | null = null;
  let proseMountToken = 0;
  let pendingProseTimer: number | null = null;
  let pendingProseSnap: { markdown: string; json: JSONContent } | null = null;
  /** The heading that is open. */
  let open: OpenHeading | null = null;
  /** The text block that is open. */
  let text: OpenText | null = null;
  /** The block that holds what two people wrote in one place: the line stands over it, for a heading between the two. */
  let bothAt: string | null = null;
  /**
   * The open text block's markdown as the EDITOR serialised it at mount, then
   * after each landed save: the leave-flush, now run
   * before every live-folder pass, writes only when the block really changed.
   */
  let proseBaseline: string | null = null;
  /** Draw the open text block's editor from a block, its undo begun anew; the caret goes to `caret`, or null leaves the focus. */
  let showProse: ((shown: ProseBlock, caret?: CaretPlace | null) => void) | null = null;

  /** Debounce window matches inline field edits (registry pref, default 1s). */
  function getSaveDebounceMs(): number {
    const ms = getState().registry.sync_debounce_ms;
    return typeof ms === 'number' && ms >= 200 ? ms : 1000;
  }

  function scheduleProseSave(snap: { markdown: string; json: JSONContent }, ms = getSaveDebounceMs()): void {
    pendingProseSnap = snap;
    if (pendingProseTimer !== null) window.clearTimeout(pendingProseTimer);
    pendingProseTimer = window.setTimeout(() => {
      pendingProseTimer = null;
      void flushProseSave();
    }, ms);
  }

  /** Both are there: said to who reads the page, and once more where it is no longer on the screen. */
  function sayBoth(pageId: string): void {
    if (mountedView === pageId && !disposed) sayQuietly(BOTH_TEXTS);
    else toasts.info(BOTH_TEXTS);
  }

  /**
   * Write the open heading over the block it was made from. Where somebody else changed that block meanwhile theirs
   * stays, and mine is a block of its own right after it, or where it stood when its own is gone, with the line.
   */
  async function writeHeading(at: OpenHeading, made: Pick<HeadingBlock, 'kind' | 'text' | 'level'>): Promise<boolean> {
    const words = wordsOf({ id: '', ...made });
    let both = false;
    const stood = at.stands;
    const saved = await editBlocks(at.pageId, blocks => {
      const i = blocks.findIndex(b => b.id === at.blockId);
      const now = wordsOf(blocks[i]);
      if (i >= 0 && [...at.stands, words].some(said => saysSame(said, now))) blocks[i] = { ...made, id: at.blockId };
      else {
        both = true;
        const was = at.blockId;
        if (i >= 0) at.blockId = newBlockId();
        const before = [...at.after].reverse().find(id => blocks.some(b => b.id === id));
        blocks.splice((i >= 0 ? i : blocks.findIndex(b => b.id === before)) + 1, 0, { ...made, id: at.blockId });
        bothAt = at.blockId;
        if (open === at && editingBlockId === was) editingBlockId = at.blockId;
      }
      // Until it has landed, either may be what the file says.
      at.stands = [...at.stands, words];
      return blocks;
    });
    // Not written: the next one writes it, and either may be what the file says.
    if (!saved && at.stands !== stood) at.stands = [words, ...stood];
    if (saved) at.stands = at.stands.slice(Math.max(0, at.stands.indexOf(words)));
    if (saved && both) sayBoth(at.pageId);
    return saved;
  }

  /** Texts that were left or given up: a save of one still on its way writes nothing, what was typed last is written by another. */
  const overtaken = new WeakSet<OpenText>();

  /** The editor of the open text, while it is on the screen. */
  const editorOf = (at: OpenText): ShareEditorHandle | null => (text === at ? proseMount : null);

  /** What somebody else changed, met in the page's own lock, is put in the open editor. */
  function takeIn(at: OpenText, met: MetText): void {
    nowFrom(at, met);
    const editor = editorOf(at);
    if (met.merged && met.merged.edits.length > 0 && editor) {
      if (!editor.take(met.merged.edits, met.text)) showProse?.({ id: at.blockId, kind: 'prose', markdown: met.text }, editor.caret());
    }
    if (met.merged?.both) bothAt = at.blockId;
  }

  /**
   * Save the open text, put together with what somebody else changed in the page since it was opened or last written.
   * While a word is composed or a menu is open what they changed waits, and so does the save; but as the page is left
   * (`leaving`) or the text closed (`closing`) it is written at once, and the editor alone goes without what they changed.
   * With no editor on the screen any more, what is typed stays what it was, and the page it was typed on with it.
   */
  async function saveText(typed: OpenText, snap: { markdown: string; json: JSONContent | null }, last: '' | 'leaving' | 'closing' = ''): Promise<boolean> {
    let written = snap.markdown;
    let [both, waits] = [false, false];
    let at = typed;
    const madeFrom = at.bases;
    let apart = false;
    const saved = await editBlocks(typed.pageId, (_, now) => {
      if (overtaken.has(typed)) return null;
      const editor = editorOf(typed);
      if (!editor) at = leftAs(typed);
      if (editor) written = editor.getMarkdown();
      const elements = getState().data.elements;
      const met = meetPage(at, now, written, elements);
      apart = !!met.merged && !!editor?.busy();
      if (apart && !last) { waits = true; return null; }
      both = !!met.merged?.both;
      if (apart) {
        // The editor is still made from mine: what was put together comes to it as theirs, once it can.
        const own = withOpen(at, met.base, met.mine, null);
        const blocks = withOpen(at, met.base, met.text, null);
        at.typedOn = madeFrom;
        at.bases = [{ story: compilePageStory(own, resolveName), blocks: own }];
        if (both) bothAt = at.blockId;
        return last === 'closing' ? asClosed(at, now, blocks, compilePageStory(blocks, resolveName), elements) : blocks;
      }
      if (met.merged) takeIn(at, met);
      if (editor) { written = editorOf(at)!.getMarkdown(); learnWritten(at, met.text, written, editorOf(at)!.writes); }
      const json = editorOf(at)?.getJson() ?? (met.merged?.edits.length ? null : snap.json);
      let blocks = withOpen(at, met.base, met.text, json);
      const story = compilePageStory(blocks, resolveName);
      // Until it has landed, either may be what the file says.
      at.bases = [met.base, { story, blocks }];
      if (last === 'closing') blocks = asClosed(at, now, blocks, story, elements);
      return blocks;
    });
    if (waits) { if (text === at) scheduleProseSave({ markdown: written, json: snap.json ?? { type: 'doc' } }, BUSY_MS); return false; }
    at.typedOn = null;
    if (saved) at.bases = at.bases.slice(-1);
    else if (apart) at.bases = madeFrom;
    if (saved && text === at) { proseBaseline = written; discardOf()?.remove(); }
    if (saved && both) sayBoth(at.pageId);
    return saved;
  }

  /**
   * The page says something else than the open text knows of: what they changed is put in the editor at once, and
   * nothing is written. The file is asked, since the list may be older than a save.
   */
  async function meet(at: OpenText): Promise<void> {
    let both = false;
    await patchPage(at.pageId, now => {
      const editor = editorOf(at);
      if (!editor) return null;
      if (editor.busy()) { window.setTimeout(() => { if (text === at) void meet(at); }, BUSY_MS); return null; }
      const written = editor.getMarkdown();
      const unsaved = pendingProseSnap !== null || written !== proseBaseline;
      const met = meetPage(at, now, written, getState().data.elements);
      if (!met.merged) return null;
      takeIn(at, met);
      learnWritten(at, met.text, editorOf(at)!.getMarkdown(), editorOf(at)!.writes);
      both = met.merged.both;
      if (unsaved) scheduleProseSave({ markdown: editorOf(at)!.getMarkdown(), json: editorOf(at)!.getJson() });
      else proseBaseline = editorOf(at)!.getMarkdown();
      return null;
    });
    if (text !== at) return;
    renderRound(at.pageId);
    if (both) sayBoth(at.pageId);
  }

  /** Save what is typed in the open text; false where it could not be written. */
  async function flushProseSave(last: '' | 'leaving' | 'closing' = ''): Promise<boolean> {
    if (pendingProseTimer !== null) {
      window.clearTimeout(pendingProseTimer);
      pendingProseTimer = null;
    }
    const snap = pendingProseSnap;
    pendingProseSnap = null;
    return snap && text ? saveText(text, snap, last) : true;
  }

  /** What the open text says and no save has put in the page yet, made the pending snapshot; false when there is nothing. */
  function captureProse(): boolean {
    if (!proseMount) return false;
    const markdown = proseMount.getMarkdown();
    if (!pendingProseSnap && markdown === proseBaseline) return false;
    pendingProseSnap = { markdown, json: proseMount.getJson() };
    return true;
  }

  /**
   * Read an open heading editor's input (it lives in the DOM) and fold it
   * into the block stack. Returns the save promise, or null when no heading
   * edit is open or it says what it said. No teardown — callers decide.
   */
  function captureHeadingEdit(): Promise<boolean> | null {
    const at = open;
    const headingInput = blocksHost?.querySelector<HTMLInputElement>('.atlas-share-heading-input');
    if (!at || !headingInput) return null;
    const made = { kind: 'heading' as const, text: headingInput.value.trim() || 'Heading', level: headingInput.dataset.level === '2' ? 2 as const : 1 as const };
    if (saysSame(wordsOf({ id: '', ...made }), at.stands[at.stands.length - 1])) return null;
    return writeHeading(at, made);
  }

  const discardOf = (): HTMLElement | null => blocksHost?.querySelector<HTMLElement>('.is-editing .atlas-share-block-discard') ?? null;

  /** Beside Done, once the open text could not be written: a way to give it up, asked once. */
  function offerDiscard(pageId: string): void {
    const row = blocksHost?.querySelector<HTMLElement>('.is-editing .atlas-share-block-edit-actions');
    if (!text || !row || discardOf()) return;
    const discard = document.createElement('button');
    discard.type = 'button';
    discard.className = 'atlas-btn-ghost atlas-share-block-discard';
    discard.textContent = 'Discard what you typed';
    discard.addEventListener('click', () => {
      if (!text || !window.confirm('Discard what you typed since this text was last saved? It cannot be brought back.')) return;
      overtaken.add(text);
      teardownEditSession();
      renderBlocks(pageId);
    });
    row.prepend(discard);
  }

  /** The commit that is on its way. */
  let committing: Promise<boolean> | null = null;

  /**
   * Commit whatever's open (prose flush / heading input), then close the editor. One that could not be written stays
   * open with what was typed in it, and false is given back: whoever asked goes no further.
   */
  function commitOpenEdit(): Promise<boolean> {
    if (!editingBlockId) return Promise.resolve(true);
    committing ??= commitOpen().finally(() => { committing = null; });
    return committing;
  }

  async function commitOpen(): Promise<boolean> {
    if (await captureHeadingEdit() === false) return false;
    const at = text;
    let closed = false;
    // The freshest content, even if no transaction fired since the last
    // debounce reset, and what is typed while it is written; a block nobody typed in is not written.
    while (text === at && captureProse()) {
      if (!await flushProseSave('closing')) {
        if (at && text === at) offerDiscard(at.pageId);
        return false;
      }
      closed = true;
    }
    // Another page was chosen meanwhile, and that closed it.
    if (text !== at) return true;
    // A card's line they put in it is a card again once it is closed.
    if (!closed && text?.lines.length && proseMount && !await saveText(text, { markdown: proseMount.getMarkdown(), json: proseMount.getJson() }, 'closing')) return false;
    teardownEditSession();
    return true;
  }

  function teardownEditSession(): void {
    if (pendingProseTimer !== null) {
      window.clearTimeout(pendingProseTimer);
      pendingProseTimer = null;
    }
    pendingProseSnap = null;
    proseMount?.destroy();
    proseMount = null;
    open = null;
    text = null;
    proseBaseline = null;
    showProse = null;
    editingBlockId = null;
    proseMountToken++;
  }

  /**
   * Flush an open edit (prose OR heading), then tear down. For paths that
   * leave the detail view without an explicit commit (direct URL change, room
   * unmount). `flushProseSave` / `captureHeadingEdit` read their inputs and
   * hold the open block (`OpenHeading`, `OpenText`) before the first await, so the in-flight write completes correctly even though
   * teardown follows synchronously.
   */
  function flushAndTeardown(pageId: string | null): void {
    if (pageId && pageId !== 'list') {
      if (text && proseMount && (captureProse() || text.lines.length)) {
        const left = { at: leftAs(text), markdown: proseMount.getMarkdown(), json: proseMount.getJson() };
        overtaken.add(text);
        void saveText(left.at, left, 'closing').then(saved => {
          if (saved) return;
          unwritten.set(pageId, left);
          // Somebody who came back before this was known finds it now.
          if (mountedView === pageId && !disposed && !editingBlockId) openUnwritten(pageId);
        });
      } else void captureHeadingEdit(); // null when no heading edit is open
    }
    teardownEditSession();
  }

  /** Open again what was left on this page and could not be written; where its block is gone meanwhile, it is written. */
  function openUnwritten(pageId: string): void {
    const left = unwritten.get(pageId);
    const page = elOf(pageId);
    if (left && page && viewOnly) {
      toasts.show('What you typed on this page was not saved, and this world is view-only now.', 'info', 0, {
        actions: [{ label: 'Copy the text', run: () => { navigator.clipboard.writeText(left.markdown).catch(() => toasts.error('The text could not be copied.')); } }],
        dedupeKey: `unwritten-${pageId}`,
      });
      return;
    }
    if (!left || !page || previewMode) return;
    if (blocksHere(page).some(b => b.id === left.at.blockId && b.kind === 'prose')) {
      editingBlockId = left.at.blockId;
      renderBlocks(pageId);
      return;
    }
    unwritten.delete(pageId);
    void saveText(left.at, left, 'closing').then(saved => { if (!saved) unwritten.set(pageId, left); });
  }

  const onPageHide = (): Promise<unknown> | undefined => {
    // Flush an in-flight edit (prose or heading) on tab close/reload — same
    // idiom as the knowledge room. The mountedView IS the pageId in detail view.
    if (!mountedView || mountedView === 'list') return;
    // Only what changed: an open, untouched block
    // used to rewrite the page on every flush.
    if (proseMount) return captureProse() ? flushProseSave('leaving') : undefined;
    return captureHeadingEdit() ?? undefined; // best-effort, same as prose
  };
  window.addEventListener('pagehide', onPageHide);
  // Same flush before a world switch empties the page this save needs.
  const unLeaveWorld = onLeaveWorld(onPageHide);

  // ---- structural block ops -----------------------------------------------------

  async function addBlock(pageId: string, kind: 'heading' | 'prose'): Promise<void> {
    bothAt = null;
    if (!await commitOpenEdit()) return;
    const page = elOf(pageId);
    if (!page) return;
    const block: PageBlock = kind === 'heading'
      ? { id: newBlockId(), kind: 'heading', text: 'Heading', level: 1 }
      : { id: newBlockId(), kind: 'prose', markdown: '', richtextJson: null };
    await addBlockToEnd(pageId, block);
    // Open the new block for editing right away — add-then-type flow.
    editingBlockId = block.id;
    renderBlocks(pageId);
  }

  /** "+ element card": pick the element first, then add + open for configuring. */
  async function addElementCard(pageId: string): Promise<void> {
    bothAt = null;
    if (!await commitOpenEdit()) return;
    // A page can't card itself — exclude it from the pick.
    const picked = await pickElement({ title: 'Add an element', excludeIds: [pageId] });
    if (!picked) return;
    const page = elOf(pageId);
    if (!page) return;
    // Default = full + description: a bare identity row surprised the first
    // real publisher ("only shows pic and name?", Titus's smoke test).
    // The editor's field picker narrows from here; compact stays available.
    const block: PageBlock = {
      id: newBlockId(), kind: 'element-card', elementId: picked.id, variant: 'full', fields: ['description'],
    };
    await addBlockToEnd(pageId, block);
    editingBlockId = block.id;
    renderBlocks(pageId);
  }

  /**
   * "+ circle": pick the knower first (Circles = Collectives; lone-character
   * knowers arrive via the Knowledge room's "create page from this view"
   * bridge), then add + open for review.
   */
  async function addCircleBlock(pageId: string): Promise<void> {
    bothAt = null;
    if (!await commitOpenEdit()) return;
    const picked = await pickElement({
      restrictToType: 'collective',
      title: 'Whose knowledge? (a circle)',
    });
    if (!picked) return;
    const page = elOf(pageId);
    if (!page) return;
    const block: PageBlock = { id: newBlockId(), kind: 'circle', knowerId: picked.id };
    await addBlockToEnd(pageId, block);
    editingBlockId = block.id;
    renderBlocks(pageId);
  }

  /**
   * "+ map": pick the map, then add with ALL its current pins included
   * (include-list — pins placed later never auto-join a published page).
   */
  async function addMapBlock(pageId: string): Promise<void> {
    bothAt = null;
    if (!await commitOpenEdit()) return;
    const picked = await pickElement({ restrictToType: 'map', title: 'Which map?' });
    if (!picked) return;
    const page = elOf(pageId);
    if (!page) return;
    const allPins = getState().data.elements
      .filter(e => e.type === 'pin' && (e as Record<string, unknown>).map_id === picked.id)
      .map(e => e.id);
    // Zones on the map = distinct zones referenced by a marker on this map
    // (markers are the only spatial truth). Initialized all-in like pins, so
    // new zones never auto-join a curated map.
    const allZones = [...new Set(getState().data.elements
      .filter(e => e.type === 'marker' && (e as Record<string, unknown>).map_id === picked.id)
      .map(e => (e as Record<string, unknown>).zone_id)
      .filter((z): z is string => typeof z === 'string' && z.length > 0))];
    const block: PageBlock = { id: newBlockId(), kind: 'map', mapId: picked.id, pinIds: allPins, zoneIds: allZones };
    await addBlockToEnd(pageId, block);
    editingBlockId = block.id;
    renderBlocks(pageId);
  }

  /** "+ collection": pick the first member, then add + open for growing. */
  async function addCollectionBlock(pageId: string): Promise<void> {
    bothAt = null;
    if (!await commitOpenEdit()) return;
    const picked = await pickElement({ title: 'Start a collection with…', excludeIds: [pageId] });
    if (!picked) return;
    const page = elOf(pageId);
    if (!page) return;
    const block: PageBlock = { id: newBlockId(), kind: 'collection', elementIds: [picked.id] };
    await addBlockToEnd(pageId, block);
    editingBlockId = block.id;
    renderBlocks(pageId);
  }

  /** "+ chart": add a saved chart as a block (pick which one in the editor). */
  async function addChartBlock(pageId: string): Promise<void> {
    bothAt = null;
    if (!await commitOpenEdit()) return;
    if (pageCharts.length === 0) {
      toasts.show('Save a chart in the Charts room first, then add it here.', 'info');
      return;
    }
    const page = elOf(pageId);
    if (!page) return;
    const block: PageBlock = { id: newBlockId(), kind: 'chart', chartId: pageCharts[0].id };
    await addBlockToEnd(pageId, block);
    editingBlockId = block.id;
    renderBlocks(pageId);
  }

  async function moveBlock(pageId: string, blockId: string, dir: -1 | 1): Promise<void> {
    bothAt = null;
    if (!await commitOpenEdit()) return;
    await editBlocks(pageId, blocks => {
      const i = blocks.findIndex(b => b.id === blockId);
      const j = i + dir;
      if (i < 0 || j < 0 || j >= blocks.length) return null;
      [blocks[i], blocks[j]] = [blocks[j], blocks[i]];
      return blocks;
    });
    renderBlocks(pageId);
  }

  async function deleteBlock(pageId: string, blockId: string): Promise<void> {
    bothAt = null;
    if (!await commitOpenEdit()) return;
    const page = elOf(pageId);
    if (!page) return;
    const block = blocksHere(page).find(b => b.id === blockId);
    if (!block) return;
    // Prose with real content gets a confirm — saves are immediate, so there
    // is no undo. Headings/empty prose delete silently (trivially re-added).
    if (block.kind === 'prose' && block.markdown.trim().length > 0) {
      if (!window.confirm('Delete this text block? Its content is not recoverable.')) return;
    }
    // One that says something else by now is another text than the one that was to go.
    await editBlocks(pageId, blocks => blocks.filter(b => b.id !== blockId || !saysSame(wordsOf(b), wordsOf(block))));
    renderBlocks(pageId);
  }

  // ---- block rendering ------------------------------------------------------------

  /** Static render of one block (display mode — delegates to the portable renderer). */
  function renderStaticBlock(block: PageBlock): HTMLElement {
    const content = document.createElement('div');
    content.className = 'atlas-share-block-content';
    if (block.kind === 'prose' && block.markdown.trim().length === 0) {
      // Builder-only affordance: an empty prose block invites a click.
      const empty = document.createElement('p');
      empty.className = 'atlas-share-block-placeholder';
      empty.textContent = 'Empty text block · click to write';
      content.appendChild(empty);
      return content;
    }
    const byId = new Map(getState().data.elements.map(e => [e.id, e]));
    content.appendChild(renderBlockView(block, byId));
    return content;
  }

  /** Inline editor for a heading block. */
  function renderHeadingEditor(pageId: string, block: HeadingBlock): HTMLElement {
    const wrap = document.createElement('div');
    wrap.className = 'atlas-share-block-editing atlas-share-heading-edit';

    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'atlas-input atlas-share-heading-input';
    input.value = block.text;
    input.dataset.level = String(block.level);
    input.placeholder = 'Heading…';
    wrap.appendChild(input);

    const levels = document.createElement('div');
    levels.className = 'atlas-share-heading-levels';
    for (const lvl of [1, 2] as const) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'atlas-share-heading-level' + (Number(input.dataset.level) === lvl ? ' is-active' : '');
      btn.dataset.level = String(lvl);
      btn.textContent = `H${lvl}`;
      btn.title = lvl === 1 ? 'Section heading' : 'Subsection heading';
      // mousedown + preventDefault so clicking the toggle doesn't blur-commit
      // the input mid-choice.
      btn.addEventListener('mousedown', (e) => e.preventDefault());
      btn.addEventListener('click', () => {
        input.dataset.level = String(lvl);
        levels.querySelectorAll('.atlas-share-heading-level').forEach((b, idx) => {
          b.classList.toggle('is-active', idx === lvl - 1);
        });
        input.focus();
      });
      levels.appendChild(btn);
    }
    wrap.appendChild(levels);

    const commit = () => { void commitThenRender(pageId); };
    input.addEventListener('keydown', (e) => {
      // Escape commits (same semantics as Enter/blur) rather than leaving the
      // edit hanging — no discard affordance exists elsewhere in the builder.
      if (e.key === 'Enter' || e.key === 'Escape') { e.preventDefault(); commit(); }
    });
    input.addEventListener('blur', (e) => {
      // Level-toggle clicks preventDefault on mousedown so blur only fires
      // for genuine focus departures.
      const to = e.relatedTarget as HTMLElement | null;
      if (to && wrap.contains(to)) return;
      commit();
    });
    queueMicrotask(() => { input.focus(); input.select(); });
    return wrap;
  }

  /** Inline editor for a prose block — lazy TipTap mount. */
  function renderProseEditor(pageId: string, block: ProseBlock): HTMLElement {
    const wrap = document.createElement('div');
    wrap.className = 'atlas-share-block-editing atlas-share-prose-edit';

    const host = document.createElement('div');
    // Inherits the writing prose typography/chips/hints; the share-specific
    // class scopes the context menu. The writing-room :has() chrome rules key
    // off .atlas-writing-workspace, which has no ancestor here — no leakage.
    host.className = 'atlas-writing-workspace-prose atlas-share-prose-rich';
    host.innerHTML = '<div class="atlas-share-prose-loading">Loading editor…</div>';
    wrap.appendChild(host);

    const doneRow = document.createElement('div');
    doneRow.className = 'atlas-share-block-edit-actions';
    const done = document.createElement('button');
    done.type = 'button';
    done.className = 'atlas-btn-ghost atlas-share-block-done';
    done.textContent = 'Done';
    done.title = 'Save and close this block';
    done.addEventListener('click', () => { void commitThenRender(pageId); });
    doneRow.appendChild(done);
    wrap.appendChild(doneRow);

    const token = ++proseMountToken;
    void import('./share-editor').then(mod => {
      if (token !== proseMountToken || !root.contains(host)) return; // view moved on
      host.innerHTML = '';
      showProse = (shown, caret) => {
        proseMount?.destroy();
        host.innerHTML = '';
        proseMount = mod.mountShareEditor({
          host,
          roomRoot: root,
          initialJson: (shown.richtextJson && typeof shown.richtextJson === 'object')
            ? shown.richtextJson as JSONContent : null,
          initialMarkdown: shown.markdown,
          toasts,
          onSnapshot: scheduleProseSave,
        });
        proseBaseline = proseMount.getMarkdown();
        if (caret !== null) proseMount.focus(caret);
      };
      // The block as it stands now: it may have changed while the editor was on its way.
      const page = elOf(pageId);
      const now = page && blocksHere(page).find((b): b is ProseBlock => b.id === block.id && b.kind === 'prose');
      if (page && now) text = openText(page, blocksHere(page), block.id);
      const left = unwritten.get(pageId);
      if (left && left.at.blockId === block.id) {
        // Left here and not written: as it was typed, made from the page it was made from.
        unwritten.delete(pageId);
        text = left.at;
        showProse({ ...block, markdown: left.markdown, richtextJson: left.json });
        proseBaseline = null;
        scheduleProseSave(left);
        offerDiscard(pageId);
        // The page as it is by now is met like any change that comes down.
        void meet(text);
        return;
      }
      showProse(now ?? block);
      if (text) learnWritten(text, (now ?? block).markdown, proseMount!.getMarkdown(), proseMount!.writes);
    }).catch(err => {
      console.error('[share-room] editor chunk failed to load', err);
      host.innerHTML = '';
      const fail = document.createElement('div');
      fail.className = 'atlas-share-prose-loading';
      fail.textContent = 'The editor could not load.';
      const retry = document.createElement('button');
      retry.type = 'button';
      retry.className = 'atlas-btn-ghost';
      retry.textContent = 'Try again';
      retry.addEventListener('click', () => renderBlocks(pageId));
      host.appendChild(fail);
      host.appendChild(retry);
    });

    return wrap;
  }

  async function commitThenRender(pageId: string): Promise<void> {
    if (await commitOpenEdit()) renderBlocks(pageId);
  }

  /** Patch one card block's config (discrete clicks — no debounce needed). */
  async function patchCardBlock(
    pageId: string,
    blockId: string,
    change: Partial<Pick<ElementCardBlock, 'elementId' | 'variant' | 'fields' | 'showImage'>>,
  ): Promise<void> {
    await editBlock(pageId, blockId, 'element-card', change);
    renderBlocks(pageId);
  }

  /** Inline editor for an element-card block: binding, variant, field choice. */
  function renderCardEditor(pageId: string, block: ElementCardBlock): HTMLElement {
    const wrap = document.createElement('div');
    wrap.className = 'atlas-share-block-editing atlas-share-card-edit';
    const el = elOf(block.elementId);

    // Live preview of the card as configured.
    const byId = new Map(getState().data.elements.map(e => [e.id, e]));
    const preview = renderBlockView(block, byId);
    preview.classList.add('atlas-share-card-edit-preview');
    wrap.appendChild(preview);

    // Binding row.
    const bindRow = document.createElement('div');
    bindRow.className = 'atlas-share-card-edit-row';
    const changeBtn = document.createElement('button');
    changeBtn.type = 'button';
    changeBtn.className = 'atlas-btn-ghost';
    changeBtn.textContent = el ? `Element: ${nameOrUnnamed(el)} · change…` : 'Pick element…';
    changeBtn.addEventListener('click', () => {
      void (async () => {
        const picked = await pickElement({ title: 'Change card to…', excludeIds: [pageId] });
        // Re-picking resets the field choice to the same default a new card
        // gets — the old element's fields don't apply to the new one.
        if (picked) await patchCardBlock(pageId, block.id, { elementId: picked.id, fields: ['description'] });
      })();
    });
    bindRow.appendChild(changeBtn);

    // Variant toggle.
    const variants = document.createElement('div');
    variants.className = 'atlas-share-card-edit-variants';
    for (const v of ['compact', 'full'] as const) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'atlas-share-heading-level' + (block.variant === v ? ' is-active' : '');
      btn.textContent = v === 'compact' ? 'Compact' : 'Full';
      btn.title = v === 'compact' ? 'Identity row only' : 'Identity + chosen fields';
      btn.addEventListener('click', () => { void patchCardBlock(pageId, block.id, { variant: v }); });
      variants.appendChild(btn);
    }
    bindRow.appendChild(variants);
    wrap.appendChild(bindRow);

    // Image toggle — only offered when the element actually has an image_url.
    // Off keeps the image out of the payload entirely (when no other card
    // wants it); compact renders it as a head avatar, full as a banner.
    const cardImageUrl = el ? (el as unknown as Record<string, unknown>).image_url : undefined;
    if (typeof cardImageUrl === 'string' && cardImageUrl.trim().length > 0) {
      const imgRow = document.createElement('label');
      imgRow.className = 'atlas-share-card-edit-fieldrow atlas-share-card-edit-imgrow';
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = block.showImage !== false;
      cb.addEventListener('change', () => {
        void patchCardBlock(pageId, block.id, { showImage: cb.checked });
      });
      imgRow.appendChild(cb);
      const label = document.createElement('span');
      label.textContent = block.variant === 'compact' ? 'Show image (avatar)' : 'Show image';
      imgRow.appendChild(label);
      wrap.appendChild(imgRow);
    }

    // Field checklist (full variant) — the disclosure primitive: only the
    // checked fields appear on the card / in the published snapshot.
    if (block.variant === 'full' && el) {
      const fieldsWrap = document.createElement('div');
      fieldsWrap.className = 'atlas-share-card-edit-fields';
      const label = document.createElement('div');
      label.className = 'atlas-share-field-label';
      label.textContent = 'Visible fields';
      fieldsWrap.appendChild(label);
      const available = populatedCardFields(el);
      if (available.length === 0) {
        const none = document.createElement('p');
        none.className = 'atlas-share-section-hint';
        none.textContent = 'This element has no filled-in fields beyond its name.';
        fieldsWrap.appendChild(none);
      }
      for (const field of available) {
        const row = document.createElement('label');
        row.className = 'atlas-share-card-edit-fieldrow';
        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.checked = block.fields.includes(field);
        cb.addEventListener('change', () => {
          const next = cb.checked
            ? [...block.fields, field]
            : block.fields.filter(f => f !== field);
          // Keep chosen-field order stable: disk order of the element.
          const ordered = available.filter(f => next.includes(f));
          void patchCardBlock(pageId, block.id, { fields: ordered });
        });
        row.appendChild(cb);
        const name = document.createElement('span');
        name.textContent = humanizeFieldName(field);
        row.appendChild(name);
        fieldsWrap.appendChild(row);
      }
      wrap.appendChild(fieldsWrap);
    }

    const doneRow = document.createElement('div');
    doneRow.className = 'atlas-share-block-edit-actions';
    const done = document.createElement('button');
    done.type = 'button';
    done.className = 'atlas-btn-ghost atlas-share-block-done';
    done.textContent = 'Done';
    done.title = 'Save and close this block';
    done.addEventListener('click', () => { void commitThenRender(pageId); });
    doneRow.appendChild(done);
    wrap.appendChild(doneRow);

    return wrap;
  }

  /** Inline editor for a circle block: live compiled preview + rebind. */
  function renderCircleEditor(pageId: string, block: Extract<PageBlock, { kind: 'circle' }>): HTMLElement {
    const wrap = document.createElement('div');
    wrap.className = 'atlas-share-block-editing atlas-share-circle-edit';
    const knower = elOf(block.knowerId);

    // Live preview of the compiled knowledge as configured.
    const byId = new Map(getState().data.elements.map(e => [e.id, e]));
    const preview = renderBlockView(block, byId);
    preview.classList.add('atlas-share-card-edit-preview');
    wrap.appendChild(preview);

    const bindRow = document.createElement('div');
    bindRow.className = 'atlas-share-card-edit-row';
    const changeBtn = document.createElement('button');
    changeBtn.type = 'button';
    changeBtn.className = 'atlas-btn-ghost';
    changeBtn.textContent = knower ? `Circle: ${nameOrUnnamed(knower, { word: knower.type === 'collective' ? 'circle' : undefined })} · change…` : 'Pick circle…';
    changeBtn.addEventListener('click', () => {
      void (async () => {
        const picked = await pickElement({ restrictToType: 'collective', title: 'Whose knowledge? (a circle)' });
        if (!picked) return;
        await editBlock(pageId, block.id, 'circle', { knowerId: picked.id });
        renderBlocks(pageId);
      })();
    });
    bindRow.appendChild(changeBtn);
    wrap.appendChild(bindRow);

    const hint = document.createElement('p');
    hint.className = 'atlas-share-section-hint';
    hint.textContent = 'Publishes a frozen copy of everything this circle holds; later knowledge edits never leak until you republish.';
    wrap.appendChild(hint);

    const doneRow = document.createElement('div');
    doneRow.className = 'atlas-share-block-edit-actions';
    const done = document.createElement('button');
    done.type = 'button';
    done.className = 'atlas-btn-ghost atlas-share-block-done';
    done.textContent = 'Done';
    done.title = 'Save and close this block';
    done.addEventListener('click', () => { void commitThenRender(pageId); });
    doneRow.appendChild(done);
    wrap.appendChild(doneRow);
    return wrap;
  }

  /** Drag-reorder: move blockId to sit right before or after another block. */
  async function moveBlockTo(pageId: string, blockId: string, targetId: string, below: boolean): Promise<void> {
    await editBlocks(pageId, blocks => {
      const from = blocks.findIndex(b => b.id === blockId);
      if (from < 0) return null;
      const [moved] = blocks.splice(from, 1);
      const target = blocks.findIndex(b => b.id === targetId);
      if (target < 0 || target + (below ? 1 : 0) === from) return null;
      blocks.splice(target + (below ? 1 : 0), 0, moved);
      return blocks;
    });
    renderBlocks(pageId);
  }

  /** Inline editor for a map block: live preview + pin include-checklist. */
  function renderMapEditor(pageId: string, block: Extract<PageBlock, { kind: 'map' }>): HTMLElement {
    const wrap = document.createElement('div');
    wrap.className = 'atlas-share-block-editing atlas-share-map-edit';
    const map = elOf(block.mapId);

    // Live preview (frozen from world data — shows the unpublishable hint
    // when the map lacks image_url / dimensions).
    const byId = new Map(getState().data.elements.map(e => [e.id, e]));
    const preview = renderBlockView(block, byId);
    preview.classList.add('atlas-share-card-edit-preview');
    wrap.appendChild(preview);

    const bindRow = document.createElement('div');
    bindRow.className = 'atlas-share-card-edit-row';
    const changeBtn = document.createElement('button');
    changeBtn.type = 'button';
    changeBtn.className = 'atlas-btn-ghost';
    changeBtn.textContent = map ? `Map: ${nameOrUnnamed(map)} · change…` : 'Pick map…';
    changeBtn.addEventListener('click', () => {
      void (async () => {
        const picked = await pickElement({ restrictToType: 'map', title: 'Which map?' });
        if (!picked) return;
        // Re-picking resets the include-list to the new map's full pin set.
        const allPins = getState().data.elements
          .filter(e => e.type === 'pin' && (e as Record<string, unknown>).map_id === picked.id)
          .map(e => e.id);
        await editBlock(pageId, block.id, 'map', { mapId: picked.id, pinIds: allPins });
        renderBlocks(pageId);
      })();
    });
    bindRow.appendChild(changeBtn);
    wrap.appendChild(bindRow);

    const patchMapBlock = async (change: Partial<Extract<PageBlock, { kind: 'map' }>>): Promise<void> => {
      await editBlock(pageId, block.id, 'map', change);
      renderBlocks(pageId);
    };

    // Labels toggle — always-visible pin labels (default on; off = hover-only).
    const labelsRow = document.createElement('label');
    labelsRow.className = 'atlas-share-card-edit-fieldrow atlas-share-card-edit-imgrow';
    const labelsCb = document.createElement('input');
    labelsCb.type = 'checkbox';
    labelsCb.checked = block.showLabels !== false;
    labelsCb.addEventListener('change', () => {
      void patchMapBlock({ showLabels: labelsCb.checked });
    });
    labelsRow.appendChild(labelsCb);
    const labelsText = document.createElement('span');
    labelsText.textContent = 'Show pin labels (off = on hover only)';
    labelsRow.appendChild(labelsText);
    wrap.appendChild(labelsRow);

    // Zone checklist — per-zone include-list, mirroring the pin
    // checklist. A zone "on this map" is one a marker on this map references.
    // block.zoneIds absent = all shown (legacy/friendly default); the first
    // toggle materializes the explicit list. Only rendered when the map
    // carries zones.
    const mapZones = (() => {
      const zoneIdsOnMap = new Set(getState().data.elements
        .filter(e => e.type === 'marker' && (e as Record<string, unknown>).map_id === block.mapId)
        .map(e => (e as Record<string, unknown>).zone_id)
        .filter((z): z is string => typeof z === 'string' && z.length > 0));
      return getState().data.elements.filter(e => e.type === 'zone' && zoneIdsOnMap.has(e.id));
    })();
    if (mapZones.length > 0) {
      const zoneAllIds = mapZones.map(z => z.id);
      const isZoneIncluded = (id: string): boolean =>
        block.zoneIds === undefined || block.zoneIds.includes(id);
      const zonesWrap = document.createElement('div');
      zonesWrap.className = 'atlas-share-card-edit-fields';
      const zLabelRow = document.createElement('div');
      zLabelRow.className = 'atlas-share-field-label';
      zLabelRow.textContent = 'Visible zones';
      const zAllBtn = document.createElement('button');
      zAllBtn.type = 'button';
      zAllBtn.className = 'atlas-share-map-pins-toggle';
      const zAllOn = zoneAllIds.every(isZoneIncluded);
      zAllBtn.textContent = zAllOn ? 'None' : 'All';
      zAllBtn.addEventListener('click', () => {
        void patchMapBlock({ zoneIds: zAllOn ? [] : [...zoneAllIds] });
      });
      zLabelRow.appendChild(zAllBtn);
      zonesWrap.appendChild(zLabelRow);
      for (const zone of mapZones) {
        const row = document.createElement('label');
        row.className = 'atlas-share-card-edit-fieldrow';
        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.checked = isZoneIncluded(zone.id);
        cb.addEventListener('change', () => {
          // Materialize the explicit list from the current effective set.
          const current = block.zoneIds ?? zoneAllIds;
          const next = cb.checked
            ? [...new Set([...current, zone.id])]
            : current.filter(id => id !== zone.id);
          void patchMapBlock({ zoneIds: next });
        });
        row.appendChild(cb);
        const name = document.createElement('span');
        name.textContent = nameOrUnnamed(zone, { start: true });
        row.appendChild(name);
        zonesWrap.appendChild(row);
      }
      wrap.appendChild(zonesWrap);
    }

    // Pin checklist — the disclosure primitive for maps: only checked pins
    // appear on the published snapshot.
    const mapPins = getState().data.elements
      .filter(e => e.type === 'pin' && (e as Record<string, unknown>).map_id === block.mapId);
    if (mapPins.length > 0) {
      const fieldsWrap = document.createElement('div');
      fieldsWrap.className = 'atlas-share-card-edit-fields';
      const labelRow = document.createElement('div');
      labelRow.className = 'atlas-share-field-label';
      labelRow.textContent = 'Visible pins';
      labelRow.title = FULL_PIN_HINT;
      // Visible, not tooltip-only: the full toggle went unfound in the
      // release smoke (Titus). One line states the disclosure rule.
      const disclosureHint = document.createElement('p');
      disclosureHint.className = 'atlas-share-hint atlas-share-map-disclosure-hint';
      disclosureHint.textContent = FULL_PIN_SHOWN_HINT;
      const allBtn = document.createElement('button');
      allBtn.type = 'button';
      allBtn.className = 'atlas-share-map-pins-toggle';
      const allOn = mapPins.every(p => block.pinIds.includes(p.id));
      allBtn.textContent = allOn ? 'None' : 'All';
      allBtn.addEventListener('click', () => {
        // "none" also clears the full-profile opt-ins (B6 resting state).
        void patchMapBlock(allOn
          ? { pinIds: [], fullPinIds: [] }
          : { pinIds: mapPins.map(p => p.id), fullPinIds: block.fullPinIds ?? [] });
      });
      labelRow.appendChild(allBtn);
      fieldsWrap.appendChild(labelRow);
      fieldsWrap.appendChild(disclosureHint);
      for (const pin of mapPins) {
        const target = elOf((pin as Record<string, unknown>).element_id as string);
        const row = document.createElement('label');
        row.className = 'atlas-share-card-edit-fieldrow';
        row.dataset.pinId = pin.id; // "Edit map" in what the page shares lands here
        const included = block.pinIds.includes(pin.id);
        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.checked = included;
        cb.addEventListener('change', () => {
          const next = cb.checked
            ? [...block.pinIds, pin.id]
            : block.pinIds.filter(id => id !== pin.id);
          // Un-including a pin also clears its full-profile opt-in — the
          // stricter default is the resting state (B6).
          const nextFull = cb.checked
            ? (block.fullPinIds ?? [])
            : (block.fullPinIds ?? []).filter(id => id !== pin.id);
          void patchMapBlock({ pinIds: next, fullPinIds: nextFull });
        });
        row.appendChild(cb);
        const name = document.createElement('span');
        // A row's name alone: the pinned element's own name or its unnamed form; one not in the world is
        // missing, in the type the pin names for it.
        const pinType = (pin as Record<string, unknown>).element_type;
        name.textContent = target ? nameOrUnnamed(target, { start: true }) : missingLabel(typeof pinType === 'string' && pinType ? pinType : 'element');
        row.appendChild(name);
        if (included) {
          const isFull = (block.fullPinIds ?? []).includes(pin.id);
          const fullBtn = document.createElement('button');
          fullBtn.type = 'button';
          fullBtn.className = 'atlas-share-pin-full-toggle' + (isFull ? ' is-on' : '');
          fullBtn.setAttribute('aria-pressed', isFull ? 'true' : 'false');
          fullBtn.textContent = 'Full';
          fullBtn.title = isFull ? FULL_PIN_ON : FULL_PIN_OFF;
          fullBtn.addEventListener('click', (e) => {
            e.preventDefault(); // inside a <label> — don't toggle the checkbox
            const curr = block.fullPinIds ?? [];
            const nextFull = isFull ? curr.filter(id => id !== pin.id) : [...curr, pin.id];
            void patchMapBlock({ fullPinIds: nextFull });
          });
          row.appendChild(fullBtn);
        }
        fieldsWrap.appendChild(row);
      }
      wrap.appendChild(fieldsWrap);
    } else {
      const none = document.createElement('p');
      none.className = 'atlas-share-section-hint';
      none.textContent = 'This map has no pins; it publishes as the image alone.';
      wrap.appendChild(none);
    }

    const doneRow = document.createElement('div');
    doneRow.className = 'atlas-share-block-edit-actions';
    const done = document.createElement('button');
    done.type = 'button';
    done.className = 'atlas-btn-ghost atlas-share-block-done';
    done.textContent = 'Done';
    done.title = 'Save and close this block';
    done.addEventListener('click', () => { void commitThenRender(pageId); });
    doneRow.appendChild(done);
    wrap.appendChild(doneRow);
    return wrap;
  }

  /** Inline editor for a collection block: member chips + add/remove. */
  function renderChartEditor(pageId: string, block: Extract<PageBlock, { kind: 'chart' }>): HTMLElement {
    const wrap = document.createElement('div');
    wrap.className = 'atlas-share-block-editing atlas-share-chart-edit';

    const setChart = async (chartId: string): Promise<void> => {
      await editBlock(pageId, block.id, 'chart', { chartId });
      renderBlocks(pageId);
    };

    if (pageCharts.length === 0) {
      const hint = document.createElement('p');
      hint.className = 'atlas-share-hint';
      hint.textContent = 'No saved charts yet. Save one in the Charts room, then pick it here.';
      wrap.appendChild(hint);
    } else {
      const label = document.createElement('div');
      label.className = 'atlas-share-editor-label';
      label.textContent = 'Which chart?';
      wrap.appendChild(label);

      const picker = document.createElement('div');
      picker.className = 'atlas-share-chart-picker';
      for (const c of pageCharts) {
        const opt = document.createElement('button');
        opt.type = 'button';
        opt.className = 'atlas-share-chart-option' + (c.id === block.chartId ? ' selected' : '');
        opt.textContent = c.name;
        opt.addEventListener('click', () => { void setChart(c.id); });
        picker.appendChild(opt);
      }
      wrap.appendChild(picker);

      const byId = new Map(getState().data.elements.map(e => [e.id, e]));
      const preview = renderBlockView(block, byId);
      preview.classList.add('atlas-share-card-edit-preview');
      wrap.appendChild(preview);
    }

    const doneRow = document.createElement('div');
    doneRow.className = 'atlas-share-block-edit-actions';
    const done = document.createElement('button');
    done.type = 'button';
    done.className = 'atlas-btn-ghost atlas-share-block-done';
    done.textContent = 'Done';
    done.title = 'Save and close this block';
    done.addEventListener('click', () => { void commitThenRender(pageId); });
    doneRow.appendChild(done);
    wrap.appendChild(doneRow);
    return wrap;
  }

  function renderCollectionEditor(pageId: string, block: Extract<PageBlock, { kind: 'collection' }>): HTMLElement {
    const wrap = document.createElement('div');
    wrap.className = 'atlas-share-block-editing atlas-share-collection-edit';

    // Live preview of the grid as configured.
    const byId = new Map(getState().data.elements.map(e => [e.id, e]));
    const preview = renderBlockView(block, byId);
    preview.classList.add('atlas-share-card-edit-preview');
    wrap.appendChild(preview);

    const saveMembers = async (next: string[]): Promise<void> => {
      await editBlock(pageId, block.id, 'collection', { elementIds: next });
      renderBlocks(pageId);
    };

    // Member chips with remove.
    const chips = document.createElement('div');
    chips.className = 'atlas-share-collection-members';
    for (const id of block.elementIds) {
      const el = elOf(id);
      const chip = document.createElement('span');
      chip.className = 'atlas-share-card-chip atlas-share-collection-member';
      // "Edit collection" in what the page shares focuses this chip, never its ×.
      chip.dataset.elementId = id;
      chip.tabIndex = -1;
      // A chip alone: its own name or the unnamed form; one not in the world says it is missing (a collection holds any type).
      chip.append(el ? nameOrUnnamed(el, { start: true }) : missingLabel('element'));
      const x = document.createElement('button');
      x.type = 'button';
      x.className = 'atlas-share-collection-member-x';
      x.title = 'Remove from collection';
      x.setAttribute('aria-label', `Remove ${el ? nameOrUnnamed(el) : missingLabel('element')} from the collection`);
      x.textContent = '×';
      x.addEventListener('click', () => {
        void saveMembers(block.elementIds.filter(m => m !== id));
      });
      chip.appendChild(x);
      chips.appendChild(chip);
    }
    wrap.appendChild(chips);

    const row = document.createElement('div');
    row.className = 'atlas-share-card-edit-row';
    const addBtn = document.createElement('button');
    addBtn.type = 'button';
    addBtn.className = 'atlas-btn-ghost';
    addBtn.textContent = '+ Add element';
    addBtn.addEventListener('click', () => {
      void (async () => {
        const picked = await pickElement({
          title: 'Add to collection',
          excludeIds: [pageId, ...block.elementIds],
        });
        if (picked) await saveMembers([...block.elementIds, picked.id]);
      })();
    });
    row.appendChild(addBtn);
    wrap.appendChild(row);

    const doneRow = document.createElement('div');
    doneRow.className = 'atlas-share-block-edit-actions';
    const done = document.createElement('button');
    done.type = 'button';
    done.className = 'atlas-btn-ghost atlas-share-block-done';
    done.textContent = 'Done';
    done.title = 'Save and close this block';
    done.addEventListener('click', () => { void commitThenRender(pageId); });
    doneRow.appendChild(done);
    wrap.appendChild(doneRow);
    return wrap;
  }

  /**
   * Open one block's editor: the one path for a click on the block, its "Edit
   * block" control and the presses in what the page shares. Commits whatever
   * is open first (a text block's pending words land), then opens the block.
   * `focus`: 'none' (a click: the pointer is where it is); 'editor' (Edit block:
   * a heading and a text block focus their own editor, the rest land on a text
   * box when they have one, else on Done, never on a control that removes, as a
   * held Enter would repeat onto it); or a function picking the control to
   * focus, for a press from the Publish section, which also brings the editor
   * into view (the section sits above the blocks).
   */
  async function openBlockEditor(
    pageId: string,
    blockId: string,
    focus: 'none' | 'editor' | ((editor: HTMLElement) => HTMLElement | null | undefined),
  ): Promise<void> {
    bothAt = null;
    if (!await commitOpenEdit()) return;
    const page = elOf(pageId);
    const block = page ? blocksHere(page).find(b => b.id === blockId) : undefined;
    if (!block) { renderBlocks(pageId); return; } // gone meanwhile: nothing to open
    editingBlockId = block.id;
    renderBlocks(pageId);
    if (focus === 'none') return;
    const editor = byData(blocksHost, '[data-block-id]', 'blockId', block.id);
    if (!editor) return;
    if (focus === 'editor') {
      if (block.kind === 'heading' || block.kind === 'prose') return;
      (editor.querySelector<HTMLElement>('input:not([type]), input[type="text"], input[type="search"], textarea')
        ?? editor.querySelector<HTMLElement>('.atlas-share-block-done'))?.focus();
      return;
    }
    editor.scrollIntoView?.({ block: 'start' });
    (focus(editor) ?? editor.querySelector<HTMLElement>('.atlas-share-block-done'))?.focus({ preventScroll: true });
  }

  /** What stood round the open editor when it was last drawn (`renderRound`). */
  let roundSig = '';
  const roundOf = (blocks: readonly PageBlock[]): string => JSON.stringify([editingBlockId, bothAt, blocks.map(b => (b.id === editingBlockId ? b.id : b))]);

  /**
   * The blocks round an open editor, brought up to date with what somebody else changed: the editor's own row is never
   * touched, so the caret and what is typed stay, and neither do the lines on the screen move.
   */
  function renderRound(pageId: string): void {
    const kept = blocksHost?.querySelector<HTMLElement>(':scope > .atlas-share-block.is-editing');
    const page = elOf(pageId);
    if (!kept || !page) return;
    if (roundOf(text ? blocksRound(text) : blocksHere(page)) === roundSig) return;
    const top = kept.getBoundingClientRect().top;
    renderBlocks(pageId, kept);
    root.scrollTop += kept.getBoundingClientRect().top - top;
  }

  /** Rebuild the block stack UI (display + at most one inline editor); `kept`: round the open editor's row. */
  function renderBlocks(pageId: string, kept?: HTMLElement): void {
    if (!blocksHost) return;
    const page = elOf(pageId);
    if (!page) return;
    // Round an open text the page is read with that text as it stands there, whatever it is part of.
    const blocks = kept && text ? blocksRound(text) : blocksHere(page);
    roundSig = roundOf(blocks);
    const before = (i: number): string[] => blocks.slice(0, i).map(b => b.id);
    const at = blocks.findIndex(b => b.id === editingBlockId);
    let below = false;
    const host = { appendChild: (node: HTMLElement): void => { if (kept && !below) kept.before(node); else blocksHost!.appendChild(node); } };
    if (kept) {
      for (const node of [...blocksHost.children]) if (node !== kept) node.remove();
      kept.dataset.blockId = editingBlockId ?? '';
      if (at >= 0) kept.dataset.blockIndex = String(at);
    } else blocksHost.innerHTML = '';
    if (at >= 0 && open) open.after = before(at);
    // Its block is gone from the page: the row stays where it stood until it is closed or written.
    const stood = kept && at < 0 ? Math.max(-1, ...(open?.after ?? []).map(id => blocks.findIndex(b => b.id === id))) + 1 : -1;

    if (blocks.length === 0 && !editingBlockId) {
      const empty = document.createElement('p');
      empty.className = 'atlas-share-section-hint';
      empty.textContent = 'No blocks yet. A page is an ordered stack: add a heading, text, card, collection, map, chart, or circle below.';
      blocksHost.appendChild(empty);
    }

    blocks.forEach((block, i) => {
      if (block.id === bothAt) {
        const line = document.createElement('p');
        line.className = 'atlas-share-both-texts';
        line.textContent = BOTH_TEXTS;
        host.appendChild(line);
      }
      if (i === stood) below = true;
      if (kept && i === at) { below = true; return; }
      const row = document.createElement('div');
      row.className = 'atlas-share-block' + (editingBlockId === block.id ? ' is-editing' : '');
      row.dataset.blockId = block.id;
      row.dataset.blockKind = block.kind;
      row.dataset.blockIndex = String(i);

      // Drag-reorder (display rows only — an open editor opts out so text
      // selection inside it never starts a drag). Arrow buttons remain the
      // keyboard/precision path.
      if (editingBlockId !== block.id) {
        row.draggable = true;
        row.addEventListener('dragstart', (e) => {
          // Any open editor commits first; the drag carries the block id.
          void commitOpenEdit();
          e.dataTransfer?.setData('text/atlas-block', block.id);
          if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
          row.classList.add('is-dragging');
        });
        row.addEventListener('dragend', () => {
          row.classList.remove('is-dragging');
          blocksHost?.querySelectorAll('.is-drop-above, .is-drop-below').forEach(n =>
            n.classList.remove('is-drop-above', 'is-drop-below'));
        });
        row.addEventListener('dragover', (e) => {
          if (!e.dataTransfer?.types.includes('text/atlas-block')) return;
          e.preventDefault();
          const rect = row.getBoundingClientRect();
          const below = e.clientY > rect.top + rect.height / 2;
          row.classList.toggle('is-drop-above', !below);
          row.classList.toggle('is-drop-below', below);
        });
        row.addEventListener('dragleave', () => {
          row.classList.remove('is-drop-above', 'is-drop-below');
        });
        row.addEventListener('drop', (e) => {
          const draggedId = e.dataTransfer?.getData('text/atlas-block');
          if (!draggedId) return;
          e.preventDefault();
          const rect = row.getBoundingClientRect();
          const below = e.clientY > rect.top + rect.height / 2;
          row.classList.remove('is-drop-above', 'is-drop-below');
          if (draggedId === block.id) return;
          void moveBlockTo(pageId, draggedId, block.id, below);
        });
      }

      if (editingBlockId === block.id) {
        if (block.kind === 'heading') open = { pageId, blockId: block.id, stands: [wordsOf(block)], after: before(i) };
        if (block.kind === 'prose') text = openText(page, blocks, block.id);
        if (block.kind === 'heading') row.appendChild(renderHeadingEditor(pageId, block));
        else if (block.kind === 'prose') row.appendChild(renderProseEditor(pageId, block));
        else if (block.kind === 'circle') row.appendChild(renderCircleEditor(pageId, block));
        else if (block.kind === 'collection') row.appendChild(renderCollectionEditor(pageId, block));
        else if (block.kind === 'map') row.appendChild(renderMapEditor(pageId, block));
        else if (block.kind === 'chart') row.appendChild(renderChartEditor(pageId, block));
        else row.appendChild(renderCardEditor(pageId, block));
      } else {
        const content = renderStaticBlock(block);
        content.classList.add('is-editable');
        content.title = 'Click to edit';
        const openEditor = (focusEditor: boolean): void => {
          void openBlockEditor(pageId, block.id, focusEditor ? 'editor' : 'none');
        };
        content.addEventListener('click', () => openEditor(false));
        row.appendChild(content);

        const controls = document.createElement('div');
        controls.className = 'atlas-share-block-controls';
        // The block body answers a mouse; this is the same door for a keyboard.
        controls.appendChild(controlBtn('edit', 'Edit block', () => openEditor(true)));
        // Element-bearing blocks: jump to the element itself (builder-only
        // affordance — clicking the block body opens the block EDITOR, so the
        // navigation lives on an explicit control).
        if (block.kind === 'element-card' || block.kind === 'circle' || block.kind === 'map') {
          const targetId = block.kind === 'element-card' ? block.elementId
            : block.kind === 'circle' ? block.knowerId : block.mapId;
          const open = controlBtn('open_in_new', 'Open element', () => {
            const worldId = wid();
            if (worldId && elOf(targetId)) navigate(elementHash(worldId, targetId));
          });
          if (!elOf(targetId)) open.disabled = true;
          controls.appendChild(open);
        }
        const up = controlBtn('keyboard_arrow_up', 'Move up', () => { void moveBlock(pageId, block.id, -1); });
        const down = controlBtn('keyboard_arrow_down', 'Move down', () => { void moveBlock(pageId, block.id, 1); });
        if (i === 0) up.disabled = true;
        if (i === blocks.length - 1) down.disabled = true;
        controls.appendChild(up);
        controls.appendChild(down);
        controls.appendChild(controlBtn('delete', 'Delete block', () => { void deleteBlock(pageId, block.id); }));
        row.appendChild(controls);
      }
      host.appendChild(row);
    });
    below = true;

    // Add-block menu.
    const addRow = document.createElement('div');
    addRow.className = 'atlas-share-block-add';
    addRow.appendChild(addBtn('title', '+ Heading', () => { void addBlock(pageId, 'heading'); }, 'A section or subsection heading'));
    addRow.appendChild(addBtn('notes', '+ Text', () => { void addBlock(pageId, 'prose'); }, 'A rich-text block with @-mentions'));
    addRow.appendChild(addBtn('badge', '+ Element', () => { void addElementCard(pageId); }, 'One element: identity plus the fields you choose'));
    addRow.appendChild(addBtn('grid_view', '+ Collection', () => { void addCollectionBlock(pageId); }, 'A grid of several elements (identity only)'));
    addRow.appendChild(addBtn('map', '+ Map', () => { void addMapBlock(pageId); }, 'A map image with the pins you include'));
    addRow.appendChild(addBtn('show_chart', '+ Chart', () => { void addChartBlock(pageId); }, 'A saved chart from the Charts room'));
    addRow.appendChild(addBtn('groups', '+ Circle', () => { void addCircleBlock(pageId); }, 'A frozen snapshot of what a circle knows'));
    blocksHost.appendChild(addRow);

    // Embeddable-suggestions (D5b): a quiet discoverability line — what the
    // world already offers as blocks. Only non-zero kinds; hidden when none.
    const els = getState().data.elements;
    const circleCount = els.filter(e => e.type === 'collective'
      && String((e as Record<string, unknown>).subtype ?? '').toLowerCase() === 'circle').length;
    const mapCount = els.filter(e => e.type === 'map'
      && typeof (e as Record<string, unknown>).image_url === 'string'
      && ((e as Record<string, unknown>).image_url as string).trim()).length;
    const chartCount = pageCharts.length;
    const parts: string[] = [];
    if (circleCount) parts.push(`${circleCount} circle${circleCount === 1 ? '' : 's'}`);
    if (chartCount) parts.push(`${chartCount} saved chart${chartCount === 1 ? '' : 's'}`);
    if (mapCount) parts.push(`${mapCount} map${mapCount === 1 ? '' : 's'}`);
    if (parts.length > 0) {
      const hint = document.createElement('p');
      hint.className = 'atlas-share-embeddable-hint';
      hint.textContent = `From your world: ${parts.join(' · ')}`;
      blocksHost.appendChild(hint);
    }
  }

  /**
   * S3 — open a payload-true full-page preview in a NEW TAB as a standalone
   * document. Styles are serialized from the live document (vite injects
   * <style> tags in dev; the built CSS <link> is same-origin in prod — both
   * are readable via cssRules), so the blob page renders exactly like the
   * in-app preview with zero routing or shell changes. Cross-origin sheets
   * (Google Fonts) can't be read — their <link> tags are copied instead.
   */
  function openFullPagePreview(page: Element): void {
    const payload = buildPagePayload(page, getState().data.elements, pageCharts);
    const pageEl = addPageContents(renderPayloadPage(payload));
    // Addresses made whole: a blob: tab resolves no root-relative font (preview-css.ts).
    // No stylesheet text may close the <style> it is written into.
    const css = previewStyles(document).replace(/<\/(style)/gi, '<\\/$1');
    const fontLinks = Array.from(document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"], link[rel="preconnect"]'))
      .filter(l => l.href.includes('fonts.googleapis') || l.href.includes('fonts.gstatic'))
      .map(l => l.outerHTML).join('');
    // The tab's address is a blob: of this browser, revoked a minute on: say so where it opens, since nothing
    // else on the tab tells a person it cannot be sent.
    const note = `<p class="atlas-share-fullpreview-note" role="note">${FULL_PAGE_NOTE}</p>`;
    const title = escapeText(`${page.name || 'Page'} · preview`);
    const html = `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title>${fontLinks}<style>${css}</style></head><body class="atlas-share-fullpreview">${note}${pageEl.outerHTML}</body></html>`;
    const blob = new Blob([html], { type: 'text/html' });
    const url = URL.createObjectURL(blob);
    window.open(url, '_blank', 'noopener');
    setTimeout(() => URL.revokeObjectURL(url), 60_000); // tab has loaded by then
  }

  /** Inline link to a Settings tab — used by the Publish prerequisite hints (A6). */
  function settingsLink(worldId: string | null, tab: 'world' | 'onlyworlds', label: string): HTMLAnchorElement {
    const a = document.createElement('a');
    a.href = settingsHash(worldId, tab);
    a.className = 'atlas-share-settings-link';
    a.textContent = label;
    a.addEventListener('click', (e) => { e.preventDefault(); navigate(settingsHash(worldId, tab)); });
    return a;
  }

  function controlBtn(icon: string, title: string, onClick: () => void): HTMLButtonElement {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'atlas-share-block-ctrl';
    b.title = title;
    // Named by its words, never the icon's (the glyph is a ligature word).
    b.setAttribute('aria-label', title);
    b.innerHTML = `<span class="material-symbols-outlined" aria-hidden="true">${icon}</span>`;
    b.addEventListener('click', (e) => { e.stopPropagation(); onClick(); });
    return b;
  }

  function addBtn(icon: string, label: string, onClick: () => void, title?: string): HTMLButtonElement {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'atlas-btn-ghost atlas-share-block-add-btn';
    if (title) b.title = title;
    b.innerHTML = `<span class="material-symbols-outlined">${icon}</span> ${escapeText(label)}`;
    b.addEventListener('click', onClick);
    return b;
  }

  // ---- publish (S4 — SHARING_CONTRACT v0.3, as-built) ---------------------------

  /** The sharing client for the active world, or null when not api-linked. */
  function sharingClientForActiveWorld(): SharingClient | null {
    const worldId = wid();
    const reg = getState().registry;
    const entry = reg.worlds.find(w => w.id === worldId);
    const pin = worldPin(entry, reg);
    if (!entry?.api?.api_key || !pin) return null;
    return new SharingClient({ apiKey: entry.api.api_key, pin });
  }

  /** A sharing-server refusal speaks its code's sentence; anything else is a problem worded for `doing`. */
  function surfaceSharingError(err: unknown, doing: string): void {
    console.error('[share-room] sharing api', err);
    if (err instanceof SharingApiError) toasts.error(sharingErrorMessage(err, pinWhoOf(getState().registry.worlds.find(w => w.id === wid()))));
    else showProblem(err, { doing, toasts });
  }

  /** Publish (or revive a tombstoned slug) → write the mirror → rebuild. */
  async function publishPage(pageId: string, slug: string): Promise<void> {
    const client = sharingClientForActiveWorld();
    if (!client || viewOnly) return; // it writes the mirror back (conv. 149)
    if (!await commitOpenEdit()) return;
    // A just-blurred name/intent patch is still queued in the write chain
    // (blur fires on the publish click's mousedown) — let it land before
    // reading the page, or the payload ships the stale title.
    await writeChain;
    const page = elOf(pageId);
    if (!page) return;
    if (refuseProposedPage(page)) return;
    const payload = buildPagePayload(page, getState().data.elements, pageCharts);
    try {
      const res = await client.publish({
        slug,
        title: nameOrUnnamed(page, { start: true, word: 'page' }),
        intent: pageIntentOf(page),
        payload,
      });
      const stamp = new Date().toISOString();
      const mirrored = await patchPage(pageId, {
        atlas_page_pub: {
          id: res.id, slug: res.slug, published_at: stamp, updated_at: stamp, revoked: false,
          content_sig: pageContentSig(page, getState().data.elements),
        },
      }, undefined, { quiet: true });
      if (mirrored) {
        toasts.success(`Published at ${publicUrlFor(res.slug)}`);
      } else {
        // The page IS live; only the local record failed. Don't claim success,
        // don't lose the URL. The one toast for it (patchPage stays quiet).
        toasts.error(`Published at ${publicUrlFor(res.slug)}, but Atlas could not record it in the world. Keep that address.`);
      }
      if (mountedView === pageId) rebuildPreservingScroll(() => buildDetail(pageId));
    } catch (err) {
      if (tooHeavy(err, payload)) return;
      surfaceSharingError(err, 'publishing this page');
    }
  }

  /** Republish the current composition to the existing slug. */
  async function republishPage(pageId: string): Promise<void> {
    const client = sharingClientForActiveWorld();
    if (!client || viewOnly) return; // it writes the mirror back (conv. 149)
    if (!await commitOpenEdit()) return;
    await writeChain; // same stale-title guard as publishPage
    const page = elOf(pageId);
    const pub = page ? pagePubOf(page) : null;
    if (!page || !pub) return;
    if (refuseProposedPage(page)) return;
    const payload = buildPagePayload(page, getState().data.elements, pageCharts);
    try {
      // Mutations are slug-addressed (as-built) — pub.id stays in the mirror
      // for display/debugging but the slug is the wire address.
      const row = await client.republish(pub.slug, {
        title: nameOrUnnamed(page, { start: true, word: 'page' }),
        intent: pageIntentOf(page),
        payload,
      });
      const mirrored = await patchPage(pageId, {
        atlas_page_pub: {
          ...pub,
          updated_at: row?.updated_at ?? new Date().toISOString(),
          content_sig: pageContentSig(page, getState().data.elements),
        },
      }, undefined, { quiet: true });
      if (mirrored) {
        toasts.success('Republished; the published page is up to date');
      } else {
        // Same rule as publishPage: the published page IS updated; only the
        // local record failed. Don't claim the mirror is current.
        toasts.error('Republished; the published page is up to date, but Atlas could not record it in the world.');
      }
      if (mountedView === pageId) rebuildPreservingScroll(() => buildDetail(pageId));
    } catch (err) {
      if (err instanceof SharingApiError && err.code === 'not_found') {
        // Stale mirror — the server no longer has the row (reset, takedown
        // cleanup). Clear the mirror so the page returns to a publishable
        // state instead of a permanent dead-end.
        await patchPage(pageId, { atlas_page_pub: null });
        toasts.info('The sharing server no longer has this page. Publish it again.');
        if (mountedView === pageId) rebuildPreservingScroll(() => buildDetail(pageId));
        return;
      }
      if (tooHeavy(err, payload)) return;
      surfaceSharingError(err, 'republishing this page');
    }
  }

  /** keel refused the page as too large: say which block weighs most and how to lighten it (2026-12-20). */
  function tooHeavy(err: unknown, payload: PagePayload): boolean {
    if (!(err instanceof SharingApiError) || err.code !== 'payload_too_large') return false;
    toasts.error(pageWeightLine(payload, err.detail));
    return true;
  }

  /** Revoke — tombstone on the server; the mirror keeps the slug for revival. */
  async function revokePage(pageId: string): Promise<void> {
    const client = sharingClientForActiveWorld();
    if (!client || viewOnly) return; // it writes the mirror back (conv. 149)
    const page = elOf(pageId);
    const pub = page ? pagePubOf(page) : null;
    if (!page || !pub) return;
    if (!window.confirm(`Revoke ${pageInLine(page)}? Its address will show "no longer shared". You keep the address and can republish later.`)) return;
    try {
      await client.revoke(pub.slug);
      await patchPage(pageId, {
        atlas_page_pub: { ...pub, revoked: true, updated_at: new Date().toISOString() },
      });
      toasts.success('Revoked; its address no longer serves this page');
      if (mountedView === pageId) rebuildPreservingScroll(() => buildDetail(pageId));
    } catch (err) {
      if (err instanceof SharingApiError && err.code === 'not_found') {
        // Already gone server-side — the goal state is reached; record it.
        await patchPage(pageId, {
          atlas_page_pub: { ...pub, revoked: true, updated_at: new Date().toISOString() },
        });
        toasts.info('Already gone on the server; marked revoked here.');
        if (mountedView === pageId) rebuildPreservingScroll(() => buildDetail(pageId));
        return;
      }
      surfaceSharingError(err, 'revoking this page');
    }
  }

  /**
   * The Theme section (S3) — curated token pickers, collapsed behind a
   * summary row by default (most pages keep the OnlyWorlds defaults).
   * Every change patches `atlas_page_theme` whole (validated on read).
   */
  function buildThemeSection(page: Element): HTMLElement {
    const theme = pageThemeOf(page);
    const section = document.createElement('section');
    section.className = 'atlas-share-section atlas-share-theme';
    section.innerHTML = `<h2 class="atlas-share-section-title">Theme</h2>`;

    const patchTheme = (change: Partial<PageTheme>): void => {
      const next: Record<string, unknown> = { ...pageThemeOf(elOf(page.id) ?? page), ...change };
      for (const k of Object.keys(next)) {
        if (next[k] === undefined) delete next[k];
      }
      void patchPage(page.id, { atlas_page_theme: next }).then(() => {
        // Rebuild only this section — an open block editor must survive.
        const fresh = elOf(page.id);
        if (fresh && root.contains(section)) section.replaceWith(buildThemeSection(fresh));
      });
    };

    const grid = document.createElement('div');
    grid.className = 'atlas-share-theme-grid';

    // Accent swatches.
    const accentRow = document.createElement('div');
    accentRow.className = 'atlas-share-theme-row';
    accentRow.innerHTML = `<span class="atlas-share-field-label">Accent</span>`;
    const swatches = document.createElement('div');
    swatches.className = 'atlas-share-theme-swatches';
    const activeAccent = theme.accent ?? PAGE_THEME_ACCENTS[0].hex;
    for (const a of PAGE_THEME_ACCENTS) {
      const sw = document.createElement('button');
      sw.type = 'button';
      sw.className = 'atlas-share-theme-swatch' + (a.hex === activeAccent ? ' is-active' : '');
      sw.style.setProperty('--swatch', a.hex);
      sw.title = a.name;
      sw.addEventListener('click', () => {
        patchTheme({ accent: a.hex === PAGE_THEME_ACCENTS[0].hex ? undefined : a.hex });
      });
      swatches.appendChild(sw);
    }
    accentRow.appendChild(swatches);
    grid.appendChild(accentRow);

    // Three-button / select token rows share one builder.
    const choiceRow = <T extends string>(
      label: string,
      options: ReadonlyArray<{ value: T; label: string }>,
      active: T,
      defaultValue: T,
      apply: (v: T | undefined) => void,
    ): HTMLElement => {
      const row = document.createElement('div');
      row.className = 'atlas-share-theme-row';
      row.innerHTML = `<span class="atlas-share-field-label">${escapeText(label)}</span>`;
      const opts = document.createElement('div');
      opts.className = 'atlas-share-theme-options';
      for (const o of options) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'atlas-share-heading-level' + (o.value === active ? ' is-active' : '');
        btn.textContent = o.label;
        btn.addEventListener('click', () => {
          apply(o.value === defaultValue ? undefined : o.value);
        });
        opts.appendChild(btn);
      }
      row.appendChild(opts);
      return row;
    };

    grid.appendChild(choiceRow('Font',
      PAGE_THEME_FONTS.map(f => ({ value: f.key, label: f.label })),
      theme.font ?? 'clean', 'clean', v => patchTheme({ font: v })));
    grid.appendChild(choiceRow('Mode',
      [{ value: 'dark', label: 'Dark' }, { value: 'light', label: 'Light' }] as const,
      theme.mode ?? 'dark', 'dark', v => patchTheme({ mode: v as PageTheme['mode'] })));
    grid.appendChild(choiceRow('Density',
      [{ value: 'compact', label: 'Compact' }, { value: 'cozy', label: 'Cozy' }, { value: 'airy', label: 'Airy' }] as const,
      theme.density ?? 'cozy', 'cozy', v => patchTheme({ density: v as PageTheme['density'] })));
    grid.appendChild(choiceRow('Width',
      [{ value: 'narrow', label: 'Narrow' }, { value: 'regular', label: 'Regular' }, { value: 'wide', label: 'Wide' }] as const,
      theme.width ?? 'regular', 'regular', v => patchTheme({ width: v as PageTheme['width'] })));

    // Cover image URL.
    const coverRow = document.createElement('div');
    coverRow.className = 'atlas-share-theme-row';
    coverRow.innerHTML = `<span class="atlas-share-field-label">Cover</span>`;
    const coverInput = document.createElement('input');
    coverInput.type = 'text';
    coverInput.className = 'atlas-input atlas-share-theme-cover';
    coverInput.placeholder = 'https://… image URL (optional banner)';
    coverInput.value = theme.cover ?? '';
    coverInput.addEventListener('blur', () => {
      const v = coverInput.value.trim();
      if (v === (theme.cover ?? '')) return;
      if (v && !/^https:\/\//i.test(v)) {
        toasts.error('Cover must be an https:// image URL');
        return;
      }
      patchTheme({ cover: v || undefined });
    });
    coverRow.appendChild(coverInput);
    grid.appendChild(coverRow);

    section.appendChild(grid);
    const hint = document.createElement('p');
    hint.className = 'atlas-share-section-hint';
    hint.textContent = 'Applies to the visitor preview and the published page. Defaults are the OnlyWorlds look.';
    section.appendChild(hint);
    return section;
  }

  // ---- what this page shares (1.125.13) ------------------------------------------

  /** The list as the section first draws it; `syncSharesList` keeps it in step. `live`: the page is published (State 3). */
  function buildSharesList(page: Element, live: boolean): HTMLElement {
    const shares = pageSharesOf(page, getState().data.elements, pageCharts);
    sharesSig = JSON.stringify(shares);
    sharesLive = live;
    sharesList = renderSharesList(page.id, shares, live);
    // A page Publish refuses (hidden or proposed) lists nothing: its own line says why.
    sharesList.hidden = pageNotPublishedLine(page) !== null;
    return sharesList;
  }

  /**
   * What the next Publish or Republish sends, never what is live: a row per
   * element that sends a field or its picture, one part per block that sends
   * it, each with a press to that block's editor; then the elements sent by
   * name and kind only, then what else goes out. Words are drafts for the words
   * pass; field labels are the picker's (`humanizeFieldName`).
   */
  function renderSharesList(pageId: string, shares: PageShares, live: boolean): HTMLElement {
    const wrap = document.createElement('div');
    wrap.className = 'atlas-share-shares';
    wrap.dataset.role = 'share-shares';
    const head = document.createElement('h3');
    head.className = 'atlas-share-field-label atlas-share-shares-head';
    head.textContent = live ? 'What a republish shares' : 'What this page shares';
    wrap.appendChild(head);

    if (shares.rows.length > 0) {
      const rows = document.createElement('ul');
      rows.className = 'atlas-share-shares-rows';
      for (const row of shares.rows) rows.appendChild(renderShareRow(pageId, row));
      wrap.appendChild(rows);
    }

    if (shares.nameOnly.length > 0) {
      const line = document.createElement('p');
      line.className = 'atlas-share-section-hint atlas-share-shares-names';
      line.dataset.role = 'share-shares-name-only';
      line.append('Shared by name and kind only: ');
      const shown = shares.nameOnly.slice(0, 3);
      shown.forEach((name, i) => {
        if (i > 0) line.append(i === shown.length - 1 && shares.nameOnly.length <= 3 ? ' and ' : ', ');
        line.appendChild(bdi(name));
      });
      if (shares.nameOnly.length > 3) line.append(` and ${shares.nameOnly.length - 3} more`);
      line.append('.');
      wrap.appendChild(line);
    }

    const elseLine = renderSharesElse(shares.clauses, live);
    if (elseLine) wrap.appendChild(elseLine);

    if (shares.rows.length === 0 && shares.nameOnly.length === 0 && !elseLine) {
      const none = document.createElement('p');
      none.className = 'atlas-share-section-hint';
      none.textContent = 'Nothing from the world, only what is written on the page itself.';
      wrap.appendChild(none);
    }
    return wrap;
  }

  function renderShareRow(pageId: string, row: ShareRow): HTMLElement {
    const li = document.createElement('li');
    li.className = 'atlas-share-shares-row';
    li.dataset.elementId = row.elementId;
    const who = document.createElement('div');
    who.className = 'atlas-share-shares-who';
    // "Ash · Character"; an element with no name of its own, the house's unnamed form ("The unnamed character · Character").
    who.appendChild(bdi(row.unnamed ? nameOrUnnamed({ name: '', type: row.type }, { start: true }) : row.name));
    const kind = document.createElement('span');
    kind.className = 'atlas-share-shares-kind';
    kind.textContent = typeNameStart(row.type);
    who.append(' · ', kind);
    li.appendChild(who);

    const parts = document.createElement('ul');
    parts.className = 'atlas-share-shares-parts';
    // Two parts of one kind are numbered by page order ("Card 1 of 2").
    const ofKind = (k: SharePart['kind']) => row.parts.filter(p => p.kind === k);
    for (const part of row.parts) {
      const same = ofKind(part.kind);
      const nth = same.length > 1 ? { at: same.indexOf(part) + 1, of: same.length } : null;
      parts.appendChild(renderSharePart(pageId, row, part, nth));
    }
    if (row.also.length > 0) {
      const also = document.createElement('li');
      also.className = 'atlas-share-shares-part';
      also.dataset.partKind = 'also';
      also.textContent = `Also sent: ${andList(row.also.map(humanizeFieldName))}.`;
      parts.appendChild(also);
    }
    li.appendChild(parts);
    return li;
  }

  function renderSharePart(
    pageId: string,
    row: ShareRow,
    part: SharePart,
    nth: { at: number; of: number } | null,
  ): HTMLElement {
    const li = document.createElement('li');
    li.className = 'atlas-share-shares-part';
    li.dataset.partKind = part.kind;
    // Not data-block-id: that names the block rows below, and this list sits above them.
    li.dataset.sharesBlock = part.blockId;
    const count = nth ? ` ${nth.at} of ${nth.of}` : '';
    const full = (part.fullPinIds ?? []).length > 0;
    // A Full pin sends more than its description: the press lands on its Full toggle.
    const fullSendsMore = full && part.fields.some(f => f !== 'description');
    const what = document.createElement('span');
    what.className = 'atlas-share-shares-what';
    if (part.kind === 'card') what.append(`Card${count}: `);
    else if (part.kind === 'map') what.append(`${full ? 'Full pin' : 'Pin'}${count} on `, bdi(part.mapTitle ?? ''), ': ');
    else what.append(`Collection${count}: `);
    const items = part.fields.map(humanizeFieldName);
    if (part.picture) items.push('its picture');
    // Every part line ends with a full stop, the collection's second sentence too.
    what.append(andList(items), '.');
    // A member always sends its picture: the remedy is leaving the collection.
    if (part.kind === 'collection') what.append(' Remove it from the collection to stop sending it.');
    li.appendChild(what);

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'atlas-btn-ghost atlas-share-shares-edit';
    btn.dataset.pressKey = `${row.elementId} ${part.kind} ${part.blockId}`;
    // With no name of its own, the label says its type's form for that, as every room does.
    const name = row.name;
    const which = nth ? ` (${nth.at} of ${nth.of})` : '';
    if (part.kind === 'card') {
      btn.textContent = 'Edit card';
      btn.setAttribute('aria-label', `Edit the card for ${name}${which}`);
    } else if (part.kind === 'map') {
      btn.textContent = 'Edit map';
      btn.setAttribute('aria-label', `Edit the map ${part.mapTitle ?? ''} where ${name} is pinned${which}`);
    } else {
      btn.textContent = 'Edit collection';
      btn.setAttribute('aria-label', `Edit the collection that holds ${name}${which}`);
    }
    btn.addEventListener('click', () => {
      void openBlockEditor(pageId, part.blockId, (editor) => {
        // A card: its first checkbox (the picture toggle when shown, else the
        // first field). A map: this element's own pin, never "change…" (it
        // rebinds the map): its Full toggle when Full sends more than the
        // description, else its include checkbox. A collection: this
        // element's chip, never a × (it removes a member at once).
        if (part.kind === 'card') return editor.querySelector<HTMLElement>('input[type="checkbox"]');
        if (part.kind === 'map') {
          const pinIds = fullSendsMore ? (part.fullPinIds ?? []) : (part.pinIds ?? []);
          for (const pinId of pinIds) {
            const pinRow = byData(editor, '[data-pin-id]', 'pinId', pinId);
            const control = fullSendsMore
              ? pinRow?.querySelector<HTMLElement>('.atlas-share-pin-full-toggle')
              : pinRow?.querySelector<HTMLElement>('input[type="checkbox"]');
            if (control) return control;
          }
          return null;
        }
        return byData(editor, '.atlas-share-collection-member', 'elementId', row.elementId);
      });
    });
    li.appendChild(btn);
    return li;
  }

  /** What else goes out, one sentence per carrier the payload holds; null when it holds none. */
  function renderSharesElse(c: ShareClauses, live: boolean): HTMLElement | null {
    const line = document.createElement('p');
    line.className = 'atlas-share-section-hint atlas-share-shares-else';
    line.dataset.role = 'share-shares-else';
    const said: Array<string | Node> = [];
    if (c.maps) said.push('Maps share their picture and the names of their pins and zones.');
    if (c.links) said.push(`Links share the names of what they point to${c.linksOffPage ? ', also elements not on the page' : ''}.`);
    if (c.charts) {
      said.push(`Charts share the names and dates of the elements they draw, also ones not on the page${live ? '; a republish can add more' : ''}.`);
    }
    for (const circle of c.circles) {
      const span = document.createElement('span');
      // The knower first: its title is already start-cased ("The unnamed character"), and a Character's block is no circle.
      span.append(bdi(circle.knower), `'s knowledge: ${circle.entries} ${circle.entries === 1 ? 'entry' : 'entries'} shared.`);
      said.push(span);
    }
    if (said.length === 0) return null;
    said.forEach((s, i) => { if (i > 0) line.append(' '); line.append(s); });
    return line;
  }

  /** The Publish section of the detail view (three states; see DESIGN_SHARING). */
  function buildPublishSection(page: Element): HTMLElement {
    const section = document.createElement('section');
    section.className = 'atlas-share-section atlas-share-publish';
    section.dataset.role = 'publish-section';
    section.innerHTML = `<h2 class="atlas-share-section-title">Publish</h2>`;

    const worldId = wid();
    const entry = getState().registry.worlds.find(w => w.id === worldId);
    const pub = pagePubOf(page);

    // State 1 — local-only world: publishing needs api credentials.
    if (!entry?.api?.api_key) {
      const hint = document.createElement('p');
      hint.className = 'atlas-share-section-hint atlas-share-publish-hint is-first-step';
      if (isPartialSlice(getState().active?.meta)) {
        // One Character's view never goes online (folder spec §4.2), so there is no Make online to point at.
        hint.append('Publishing a page needs an online world, and this copy is one view of a world, which can\'t go online.');
      } else {
        hint.append('Publishing a page needs an online world. Use ');
        // Not "Settings → World": that tab wears the WORLD'S OWN NAME in the
        // settings nav (Titus, 2026-07-24), so the label named a tab nobody
        // can see. Describe the destination instead of restating a label that
        // is computed elsewhere.
        hint.appendChild(settingsLink(worldId, 'world', '"Make online" in this world\'s settings'));
        hint.append(' first.');
      }
      section.appendChild(hint);
      return section;
    }
    if (!worldPin(entry, getState().registry)) {
      const hint = document.createElement('p');
      if (isSeatWorld(entry)) {
        hint.className = 'atlas-share-section-hint atlas-share-publish-hint';
        hint.textContent = SEAT_SECRET_MISSING_LINE;
        section.appendChild(hint);
        return section;
      }
      hint.className = 'atlas-share-section-hint atlas-share-publish-hint';
      hint.append('Set your account PIN in ');
      hint.appendChild(settingsLink(worldId, 'onlyworlds', 'Settings → OnlyWorlds'));
      hint.append(' to publish.');
      section.appendChild(hint);
      return section;
    }

    // State 3 — published and live.
    if (pub && !pub.revoked) {
      const row = document.createElement('div');
      row.className = 'atlas-share-publish-row';
      const url = publicUrlFor(pub.slug);
      const link = document.createElement('a');
      link.className = 'atlas-share-publish-url';
      link.href = url;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.textContent = url;
      row.appendChild(link);
      // The block buttons' shape: named by its words, the glyph hidden from a screen reader.
      row.appendChild(controlBtn('content_copy', 'Copy the page\'s address', () => {
        void navigator.clipboard.writeText(url)
          .then(() => toasts.success('Address copied'))
          .catch(() => toasts.info(url));
      }));
      section.appendChild(row);

      const meta = document.createElement('p');
      meta.className = 'atlas-share-section-hint';
      const fmt = (iso: string) => iso ? new Date(iso).toLocaleString() : '?';
      meta.textContent = `Frozen snapshot, published ${fmt(pub.published_at)} · updated ${fmt(pub.updated_at)}. World edits don't leak until you republish.`;
      section.appendChild(meta);

      // B1 (2026-07-03): content-signature drift = the public copy is behind.
      // A pre-B1 mirror has no sig and shows nothing — the next republish
      // stamps one.
      if (editedSincePublish(page, pub, getState().data.elements)) {
        const stale = document.createElement('p');
        stale.className = 'atlas-share-section-hint atlas-share-publish-stale';
        const dot = document.createElement('span');
        dot.className = 'atlas-share-stale-dot';
        stale.appendChild(dot);
        stale.appendChild(document.createTextNode(
          'Edited since publish; republish to update the public copy'));
        section.appendChild(stale);
      }

      section.appendChild(buildSharesList(page, true));
      const actions = document.createElement('div');
      actions.className = 'atlas-share-publish-actions';
      const repub = document.createElement('button');
      repub.type = 'button';
      repub.className = 'atlas-btn-ghost';
      repub.dataset.action = 'republish';
      repub.textContent = 'Republish';
      repub.title = 'Push the current composition to the page\'s address';
      repub.addEventListener('click', () => {
        repub.disabled = true; // in-flight guard (same as publish)
        void republishPage(page.id).finally(() => { repub.disabled = false; });
      });
      actions.appendChild(repub);
      const rev = document.createElement('button');
      rev.type = 'button';
      rev.className = 'atlas-btn-ghost';
      rev.dataset.action = 'revoke';
      rev.textContent = 'Revoke';
      rev.title = 'Take the page down. Its address shows "no longer shared", and you keep the address';
      rev.addEventListener('click', () => {
        rev.disabled = true;
        void revokePage(page.id).finally(() => { rev.disabled = false; });
      });
      actions.appendChild(rev);
      section.appendChild(actions);
      return section;
    }

    // State 2 — not published yet (or revoked → revival path, slug locked in).
    const hint = document.createElement('p');
    hint.className = 'atlas-share-section-hint';
    hint.textContent = pub?.revoked
      ? 'Revoked. Republishing restores this address with the current composition.'
      : 'Publish a frozen snapshot at an address of its own: the page\'s title and words, and what the list here names from the world.';
    section.appendChild(hint);
    section.appendChild(buildSharesList(page, false));

    const row = document.createElement('div');
    row.className = 'atlas-share-publish-row';
    const prefix = document.createElement('span');
    prefix.className = 'atlas-share-publish-prefix';
    prefix.textContent = publicUrlFor('').replace(/^https?:\/\//, '');
    row.appendChild(prefix);
    const slugInput = document.createElement('input');
    slugInput.type = 'text';
    slugInput.className = 'atlas-input atlas-share-slug';
    slugInput.placeholder = 'your-page';
    slugInput.value = pub?.revoked ? pub.slug : suggestSlug(page.name || '');
    slugInput.disabled = Boolean(pub?.revoked); // revival reuses the owned slug
    row.appendChild(slugInput);
    const publishBtn = document.createElement('button');
    publishBtn.type = 'button';
    publishBtn.className = 'atlas-btn-primary atlas-share-publish-btn';
    publishBtn.dataset.action = 'publish';
    publishBtn.textContent = pub?.revoked ? 'Republish' : 'Publish';
    publishBtn.addEventListener('click', () => {
      const slug = slugInput.value.trim();
      if (!isValidSlug(slug)) {
        toasts.error('The page\'s part of the address must be 4 to 40 characters: a–z, 0–9, single hyphens, not at the edges.');
        slugInput.focus();
        return;
      }
      publishBtn.disabled = true;
      void publishPage(page.id, slug).finally(() => { publishBtn.disabled = false; });
    });
    row.appendChild(publishBtn);
    section.appendChild(row);

    // A5: slug rules as a standing hint, not only an error toast on submit.
    if (!slugInput.disabled) {
      const slugHint = document.createElement('p');
      slugHint.className = 'atlas-share-section-hint atlas-share-slug-hint';
      slugHint.textContent = '4–40 characters: lowercase letters, numbers, single hyphens (not at the start or end).';
      section.appendChild(slugHint);
    }

    // Revival locks the input to the owned slug — but an admin-locked slug
    // (or a deliberate rename) needs an escape hatch to a fresh URL. The old
    // tombstone stays owned; the mirror adopts the new slug on success.
    if (pub?.revoked) {
      const change = document.createElement('button');
      change.type = 'button';
      change.className = 'atlas-btn-ghost atlas-share-slug-change';
      change.textContent = 'Use a different URL';
      change.title = 'Publish under a new slug instead of reviving this one';
      change.addEventListener('click', () => {
        slugInput.disabled = false;
        slugInput.focus();
        slugInput.select();
        publishBtn.textContent = 'Publish';
        change.remove();
      });
      section.appendChild(change);
    }
    return section;
  }

  // ---- list-reconcile (mirror healing from server truth) -----------------------

  // Once per world per room-mount: the `atlas_page_pub` mirrors are display
  // caches; the sharing API rows are the truth. Reconcile heals drift from
  // other devices, backend resets, and admin takedowns. Quiet by design —
  // failure (offline, server down) leaves the mirrors as-is.
  const reconciledWorlds = new Set<string>();

  async function reconcilePubMirrors(worldId: string): Promise<void> {
    // The list goes with the stored PIN: never one keel refused, and nothing inside a 429's wait on the
    // world's key. The heal waits for the next room entry.
    const reg = getState().registry;
    const entry = reg.worlds.find(w => w.id === worldId);
    const refused = !!entry && !isSeatWorld(entry) && reg.pin_state === 'refused' && worldPin(entry, reg) === reg.pin;
    if (refused || rateWaitOf(entry?.api?.api_key)) {
      reconciledWorlds.delete(worldId);
      return;
    }
    const client = sharingClientForActiveWorld();
    if (!client) return;
    // Capture the world's store before the await; bail if the
    // room unmounted or the world changed while the list call was out.
    const store = getActiveStore();
    // A view-only world's store refuses the heal, and its refusal toasted on room entry (conv. 149).
    if (!store || worldIsViewOnly(worldId)) return;
    const stale = () => disposed || wid() !== worldId || getActiveStore() !== store;
    let rows: SharedPageRow[];
    try {
      rows = await client.listForWorld(worldId);
    } catch {
      reconciledWorlds.delete(worldId); // retry on next room entry
      return;
    }
    if (stale()) {
      reconciledWorlds.delete(worldId);
      return;
    }
    const byId = new Map(rows.map(r => [r.id, r]));
    let healed = 0;
    for (const page of listPages(getState().data.elements)) {
      if (stale()) return;
      const pub = pagePubOf(page);
      if (!pub) continue;
      const row = byId.get(pub.id);
      if (!row) {
        // Server no longer has the row — the page is publishable again.
        if (await patchPage(page.id, { atlas_page_pub: null }, store)) healed++;
        continue;
      }
      // Heal only on a field that means something. The
      // publish mirror stamps LOCAL times (PublishResult has none), so a
      // timestamp-only difference is the normal state after every publish.
      // The mirror stores no title or intent, so revoked + slug are the set.
      if (row.revoked !== pub.revoked || row.slug !== pub.slug) {
        const next: PagePubState = {
          id: row.id, slug: row.slug, published_at: row.published_at,
          updated_at: row.updated_at, revoked: row.revoked,
        };
        // C5: carry the publish-time signature, or the "edited since
        // publish" reminder switches off for good.
        if (pub.content_sig) next.content_sig = pub.content_sig;
        const ok = await patchPage(page.id, { atlas_page_pub: next }, store);
        if (ok) healed++;
      }
    }
    if (stale()) return;
    if (healed > 0) {
      toasts.info(`Publish state refreshed from the server (${healed} page${healed === 1 ? '' : 's'})`);
    }
  }

  // ---- not-found interim ------------------------------------------------------

  function renderNotFound(): void {
    const worldId = wid()!;
    root.innerHTML = '';
    blocksHost = null;
    mountedResolved = false;
    const header = document.createElement('header');
    // Compact entity band, matching the resolved detail view (conv #80: a
    // single named entity gets .atlas-middle-header, not the room landing h1).
    header.className = 'atlas-middle-header atlas-share-detail-header';
    // D1 drill-in prefix — same affordance as the entity headers.
    header.appendChild(makeDrillInPrefix('Pages', () => navigate(shareHash(worldId))));
    root.appendChild(header);
    const empty = document.createElement('div');
    empty.className = 'atlas-share-empty';
    empty.innerHTML = `
      <p class="atlas-share-empty-title">Page not found.</p>
      <p class="atlas-share-hint">It may still be loading, or it no longer exists in this world.</p>
    `;
    root.appendChild(empty);
  }

  // ---- list view ----------------------------------------------------------------

  function buildList(): void {
    const worldId = wid()!;
    root.innerHTML = '';
    blocksHost = null;
    mountedResolved = true;
    lastBuiltElementsRef = getState().data.elements;

    // Background mirror-heal, once per world per mount (quiet on failure).
    if (!reconciledWorlds.has(worldId)) {
      reconciledWorlds.add(worldId);
      void reconcilePubMirrors(worldId);
    }

    const header = document.createElement('header');
    header.className = 'atlas-room-header';
    header.innerHTML = `
      <h1>Pages</h1>
      <p class="atlas-room-subtitle">${viewOnly ? 'Pages built from this world.' : 'Build pages from your world to share with anyone.'}</p>
    `;
    root.appendChild(header);

    const actions = document.createElement('div');
    actions.className = 'atlas-share-actions';
    const newBtn = document.createElement('button');
    newBtn.type = 'button';
    newBtn.className = 'atlas-btn-ghost atlas-share-new';
    newBtn.title = 'Create a new page';
    newBtn.textContent = '+ New page';
    newBtn.addEventListener('click', () => { void createPage(); });
    actions.appendChild(newBtn);
    // Not on a view-only world (conv. 149).
    if (!viewOnly) root.appendChild(actions);

    const pages = listPages(getState().data.elements)
      .sort((a, b) => (a.name || '').localeCompare(b.name || ''));

    if (pages.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'atlas-share-empty';
      empty.innerHTML = viewOnly ? '<p class="atlas-share-empty-title">No pages in this world.</p>' : `
        <p class="atlas-share-empty-title">No pages yet.</p>
        <p class="atlas-share-hint">
          A page is a stack of blocks: headings, prose, elements, built
          from your world's elements. Create one to start composing.
        </p>
        <p class="atlas-share-empty-examples">A character showcase · a player handout · a world landing page</p>
      `;
      root.appendChild(empty);
      return;
    }

    const list = document.createElement('div');
    list.className = 'atlas-share-list';
    for (const page of pages) {
      const blocks = blocksHere(page);
      const pub = pagePubOf(page);
      // Edited-since-publish, ON THE LIST: the signal was computed and
      // shown only after opening the page — the list is where you scan for it.
      // Same sig comparison as the editor banner; string-concatenated because
      // pubBadge is an HTML string (escapeText, never appendChild here).
      const stale = pub && editedSincePublish(page, pub, getState().data.elements)
        ? `<span class="atlas-share-row-stale" title="Edited since last publish">edited</span>`
        : '';
      const pubBadge = pub && !pub.revoked
        ? `<span class="atlas-share-row-pub" title="${escapeText(publicUrlFor(pub.slug))}"><span class="material-symbols-outlined">public</span>live</span>${stale}`
        : pub?.revoked
          ? `<span class="atlas-share-row-pub is-revoked" title="Revoked; slug ${escapeText(pub.slug)} held">revoked</span>`
          : '';
      const row = document.createElement('button');
      row.type = 'button';
      row.className = 'atlas-share-row';
      row.innerHTML = `
        <span class="material-symbols-outlined atlas-share-row-icon">article</span>
        <span class="atlas-share-row-main">
          <span class="atlas-share-row-name">${escapeText(nameOrUnnamed(page, { start: true, word: 'page' }))}</span>
          <span class="atlas-share-row-meta">${escapeText(blockSummary(blocks))}</span>
        </span>
        ${pubBadge}
      `;
      row.addEventListener('click', () => navigate(shareHash(worldId, page.id)));
      list.appendChild(row);
    }
    root.appendChild(list);
  }

  // ---- detail view ----------------------------------------------------------------

  function buildDetail(pageId: string): void {
    sharesList = null;
    sharesSig = '';
    const worldId = wid()!;
    const page = elOf(pageId);
    if (!page || !isPageNarrative(page)) {
      renderNotFound();
      return;
    }
    root.innerHTML = '';
    mountedResolved = true;
    lastBuiltElementsRef = getState().data.elements;

    // Unified entity header (canon): compact band + click-to-edit title.
    const header = document.createElement('div');
    header.className = 'atlas-middle-header atlas-share-detail-header';
    // D1 drill-in: the clickable room-name prefix IS the back affordance.
    header.appendChild(makeDrillInPrefix('Pages', () => {
      void commitOpenEdit().then(closed => { if (closed) navigate(shareHash(worldId)); });
    }));

    const picon = document.createElement('span');
    picon.className = 'material-symbols-outlined';
    picon.textContent = 'article';
    picon.title = 'Page';
    header.appendChild(picon);

    // A page made this moment opens on its name, once.
    const autoEdit = renameOnOpen === pageId;
    if (autoEdit) renameOnOpen = null;
    pageTitleHandle = makeEditableTitle({
      initial: page.name || '',
      // Headed by its unnamed form, never the prompt; the prompt is for the typing.
      placeholder: nameOrUnnamed({ type: 'narrative' }, { start: true, word: 'page' }),
      prompt: 'Page name…',
      ariaLabel: 'Page name',
      autoEdit: autoEdit && !viewOnly,
      readOnly: viewOnly,
      onCommit: (next) => {
        const current = elOf(pageId)?.name || '';
        if (next && next !== current) void patchPage(pageId, { name: next });
      },
    });
    header.appendChild(pageTitleHandle.el);
    // Last changed by an agent, said quietly, as on the element page (#350).
    pageAgentMark = mountAgentMarkSlot();
    pageAgentMark.sync(page);
    header.appendChild(pageAgentMark.el);

    const spacer = document.createElement('div');
    spacer.className = 'atlas-middle-spacer';
    header.appendChild(spacer);

    // Visitor preview toggle — render the page exactly as a reader would see
    // it (the portable renderer; same path the viewer tool will run).
    const previewBtn = document.createElement('button');
    previewBtn.type = 'button';
    previewBtn.className = 'atlas-share-preview-toggle' + (previewMode ? ' is-active' : '');
    previewBtn.title = previewMode ? 'Back to the builder' : 'Preview as a visitor';
    previewBtn.innerHTML = previewMode
      ? `<span class="material-symbols-outlined">edit</span> <span class="atlas-share-action-word">Edit</span>`
      : `<span class="material-symbols-outlined">visibility</span> <span class="atlas-share-action-word">Preview</span>`;
    previewBtn.addEventListener('click', () => {
      void (async () => {
        if (!await commitOpenEdit()) return;
        previewMode = !previewMode;
        buildDetail(pageId);
      })();
    });
    // A view-only page is only ever the preview: no builder to go back to (conv. 149).
    if (!viewOnly) header.appendChild(previewBtn);
    // S3: full-page preview in its OWN tab — payload-true, standalone document.
    const fullPreview = document.createElement('button');
    fullPreview.type = 'button';
    fullPreview.className = 'atlas-share-preview-toggle';
    fullPreview.dataset.action = 'full-preview';
    fullPreview.title = import.meta.env.VITE_ATLAS_SHELL ? appWords('share.fullPageTitle') : 'Open a full-page preview in a new tab';
    fullPreview.innerHTML = `<span class="material-symbols-outlined">open_in_new</span> <span class="atlas-share-action-word">Full page</span>`;
    fullPreview.addEventListener('click', () => {
      void (async () => {
        if (!await commitOpenEdit()) return;
        await writeChain; // pending edits land before the snapshot
        const current = elOf(pageId);
        if (current) {
          openFullPagePreview(current);
        }
      })();
    });
    header.appendChild(fullPreview);
    // Copy the §5 publish payload — inspection/debugging affordance (and the
    // concrete artifact for backend contract review).
    const copyPayload = document.createElement('button');
    copyPayload.type = 'button';
    copyPayload.className = 'atlas-share-preview-toggle';
    copyPayload.dataset.action = 'copy-payload';
    copyPayload.title = "Copy this page's data as JSON";
    copyPayload.innerHTML = `<span class="material-symbols-outlined">data_object</span> <span class="atlas-share-action-word">Copy JSON</span>`;
    copyPayload.addEventListener('click', () => {
      void (async () => {
        if (!await commitOpenEdit()) return;
        await writeChain; // pending name/intent patches land before the snapshot
        const current = elOf(pageId);
        if (!current) return;
        const json = JSON.stringify(buildPagePayload(current, getState().data.elements, pageCharts), null, 2);
        try {
          await navigator.clipboard.writeText(json);
          toasts.success('Page JSON copied');
        } catch {
          console.info('[share-room] page JSON (clipboard unavailable):\n' + json);
          toasts.info(import.meta.env.VITE_ATLAS_SHELL ? appWords('clip.blocked') : 'The browser did not let Atlas use the clipboard. Click in the page, then try again.');
        }
      })();
    });
    header.appendChild(copyPayload);
    // The publish action, headlined. The T-S7 collapse buried publishing so
    // well its own designer hunted for it (Titus's smoke) — the verb
    // belongs in the header; the button expands the meta and lands you there.
    const publishBtn = document.createElement('button');
    publishBtn.type = 'button';
    publishBtn.className = 'atlas-share-preview-toggle atlas-share-publish-cta';
    publishBtn.dataset.action = 'open-publish';
    const pubNow = pagePubOf(page);
    // A world in this browser or a folder only cannot publish yet: the button says so before the press, and the
    // press lands on the reason with the focus on its way on (Make online), not on the theme settings above it.
    const notOnline = !getState().registry.worlds.find(w => w.id === worldId)?.api?.api_key;
    publishBtn.title = notOnline
      ? 'Publishing a page needs an online world first'
      : pubNow && !pubNow.revoked
        ? 'Publish settings: republish or take the live page down'
        : 'Publish this page at an address of its own';
    publishBtn.innerHTML = `<span class="material-symbols-outlined">public</span> <span class="atlas-share-action-word">${pubNow && !pubNow.revoked ? 'Published' : 'Publish'}</span>`;
    publishBtn.addEventListener('click', () => {
      void (async () => {
        if (!await commitOpenEdit()) return;
        if (previewMode) previewMode = false;
        metaExpanded = true;
        buildDetail(pageId);
        const section = root.querySelector<HTMLElement>('[data-role="publish-section"]');
        section?.scrollIntoView({ block: 'start', behavior: 'smooth' });
        if (notOnline) section?.querySelector<HTMLElement>('.atlas-share-publish-hint a')?.focus({ preventScroll: true });
      })();
    });
    // Publish and delete write the world; not on a view-only one (conv. 149).
    if (!viewOnly) header.appendChild(publishBtn);
    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'atlas-share-delete';
    del.title = 'Delete this page';
    del.setAttribute('aria-label', 'Delete this page'); // its only drawing is the glyph
    del.innerHTML = `<span class="material-symbols-outlined">delete</span>`;
    del.addEventListener('click', () => { void deletePage(page.id); });
    if (!viewOnly) header.appendChild(del);
    root.appendChild(header);

    // A published page hands the world on (conv. 168): what is proposed and not
    // yet accepted stays off it, and the author is told what and why. Kept in
    // step on every data tick (a keeper's accept arrives by a pull).
    proposedNote = document.createElement('p');
    proposedNote.className = 'atlas-share-proposed-note';
    proposedNote.dataset.role = 'share-proposed-note';
    root.appendChild(proposedNote);
    syncProposedNote(page);

    // Preview mode: the reader's view, rendered FROM THE PUBLISH PAYLOAD —
    // disclosure-true (contract §5.1). What the author sees here is exactly
    // what `GET /pages/<slug>/` will serve: non-included elements render as
    // plain text, included ones chip/link.
    if (previewMode) {
      root.appendChild(addPageContents(renderPayloadPage(buildPagePayload(page, getState().data.elements, pageCharts))));
      if (viewOnly) openUnwritten(pageId);
      return;
    }

    const body = document.createElement('div');
    body.className = 'atlas-share-detail';
    root.appendChild(body);

    // (Name lives in the header as the editable title — no separate field.)

    // D5 (v1): the intent PICKER is removed — the three intents were
    // behaviorally identical and confused their own designer. The FIELD
    // stays: `atlas_page_intent` is still defaulted on create and still
    // ships on the wire (publish/republish send pageIntentOf — the fakes
    // and the server expect it). Hidden ≠ deleted; it returns WITH real
    // behavior post-launch.

    // T-S7: Theme + Publish collapse behind a slim summary row so Blocks —
    // the actual content — start on the first screenful.
    body.appendChild(buildMetaSummary(page, pageId));
    if (metaExpanded) {
      // Theme — S3 (curated tokens; applies to preview + published page).
      body.appendChild(buildThemeSection(page));
      // Publish — S4 (api-linked worlds; frozen-only per contract v0.3).
      body.appendChild(buildPublishSection(page));
    }

    // Blocks — the builder.
    const blocksSection = document.createElement('section');
    blocksSection.className = 'atlas-share-section';
    blocksSection.innerHTML = `<h2 class="atlas-share-section-title">Blocks</h2>`;
    blocksHost = document.createElement('div');
    blocksHost.className = 'atlas-share-blocks';
    blocksSection.appendChild(blocksHost);
    body.appendChild(blocksSection);
    renderBlocks(pageId);
    if (!editingBlockId) openUnwritten(pageId);
  }

  /**
   * T-S7 — the slim meta row: accent swatch + theme words + publish state,
   * click to expand/collapse the full Theme + Publish sections. Collapsed by
   * default so the page opens on its content.
   */
  function buildMetaSummary(page: Element, pageId: string): HTMLElement {
    const row = document.createElement('button');
    row.type = 'button';
    row.className = 'atlas-share-meta-summary' + (metaExpanded ? ' is-open' : '');
    row.title = metaExpanded ? 'Collapse theme and publish settings' : 'Theme and publish settings';

    const theme = pageThemeOf(page);
    const accent = theme.accent ?? PAGE_THEME_ACCENTS[0].hex;
    const swatch = document.createElement('span');
    swatch.className = 'atlas-share-meta-swatch';
    swatch.style.background = accent;
    row.appendChild(swatch);

    const themeWords = document.createElement('span');
    themeWords.className = 'atlas-share-meta-words';
    themeWords.textContent = `${theme.font ?? 'clean'} · ${theme.mode ?? 'dark'}`;
    row.appendChild(themeWords);

    const pub = pagePubOf(page);
    const pubState = document.createElement('span');
    pubState.className = 'atlas-share-meta-pub';
    if (pub && !pub.revoked) {
      pubState.textContent = `live · /${pub.slug}`;
      pubState.dataset.state = 'live';
    } else if (pub?.revoked) {
      pubState.textContent = 'revoked';
      pubState.dataset.state = 'revoked';
    } else {
      pubState.textContent = 'not published';
      pubState.dataset.state = 'none';
    }
    row.appendChild(pubState);

    const chev = document.createElement('span');
    chev.className = 'material-symbols-outlined atlas-share-meta-chevron';
    chev.textContent = metaExpanded ? 'expand_less' : 'expand_more';
    row.appendChild(chev);

    row.addEventListener('click', () => {
      metaExpanded = !metaExpanded;
      rebuildPreservingScroll(() => buildDetail(pageId));
    });
    return row;
  }

  /**
   * The open heading says something else in the page by now. With nothing typed since, it is shown; otherwise the next
   * save meets it (`writeHeading`).
   */
  function showHeadingThatCame(page: Element): void {
    const at = open;
    const now = at && blocksHere(page).find(b => b.id === at.blockId);
    if (!at || now?.kind !== 'heading' || at.stands.some(said => saysSame(said, wordsOf(now)))) return;
    const input = blocksHost?.querySelector<HTMLInputElement>('.atlas-share-heading-input');
    const was = at.stands[at.stands.length - 1];
    if (!input || !saysSame(wordsOf({ id: '', kind: 'heading', text: input.value.trim() || 'Heading', level: input.dataset.level === '2' ? 2 : 1 }), was)) return;
    input.value = now.text;
    if (input.dataset.level !== String(now.level)) byData(blocksHost, '.atlas-share-heading-level', 'level', String(now.level))?.click();
    at.stands = [wordsOf(now)];
  }

  /**
   * Same-view tick (detail): sync title; refresh chips inside a live prose
   * editor; re-render the block stack, round an open editor only where the
   * blocks changed (a pull, another device, somebody else's paragraph).
   * Never clobber an open editor: what somebody else changed in its text is
   * put beside what is typed (`meet`).
   */
  function refreshDetailData(pageId: string): void {
    const page = elOf(pageId);
    if (!page || !isPageNarrative(page)) {
      teardownEditSession();
      renderNotFound();
      return;
    }
    // Sync the header title (no-op while the user is editing it).
    pageTitleHandle?.sync(page.name || '');
    pageAgentMark?.sync(page);
    syncProposedNote(page);
    syncSharesList(page);

    if (previewMode) return; // static reader view — rebuilt on toggle, not per tick
    if (editingBlockId) {
      showHeadingThatCame(page);
      proseMount?.refresh(getState().data.elements);
      if (text && proseMount && isNews(text, page)) void meet(text);
      else renderRound(pageId);
      return;
    }
    // Blocks render FROM world elements (map pins, card fields, circle
    // members, collection names), not only from the page's own block stack —
    // so every element-data tick re-renders them. Before 2026-07-19 this
    // gated on the block-stack JSON alone, and a pin dragged on the map tab
    // never moved on an open page's map block (Titus's live find). This
    // branch only runs when data.elements got a new reference, so the
    // rebuild cost rides real writes, never idle ticks.
    renderBlocks(pageId);
  }

  // ---- render dispatch ------------------------------------------------------

  function render(): void {
    if (!wid()) {
      root.innerHTML = '<div class="atlas-pane-empty">No world open. Pick one from the sidebar.</div>';
      flushAndTeardown(mountedView); // best-effort flush, same as a view switch
      mountedView = null;
      return;
    }
    const route = parseHash(window.location.hash);
    const pid = route.mode === 'share' ? route.pageId : undefined;
    const tgt = pid ?? 'list';

    if (tgt === mountedView) {
      if (!mountedResolved) {
        // Not-found interim — retry a full build on every tick.
        if (tgt === 'list') buildList();
        else buildDetail(tgt);
        return;
      }
      if (getState().data.elements !== lastBuiltElementsRef) {
        if (tgt === 'list') rebuildPreservingScroll(buildList);
        else refreshDetailData(tgt);
        lastBuiltElementsRef = getState().data.elements;
      }
      return;
    }

    // View switch — flush + tear down any live editor session (back-button
    // commits explicitly; this is the defensive path for direct URL changes).
    flushAndTeardown(mountedView);
    // A view-only page opens as the visitor sees it, and stays so (conv. 149).
    previewMode = viewOnly;
    metaExpanded = false;
    mountedView = tgt;
    if (tgt === 'list') buildList();
    else buildDetail(tgt);
  }

  /** Full rebuild that keeps the scroll position (room root is the scroll container). */
  function rebuildPreservingScroll(build: () => void): void {
    const st = root.scrollTop;
    build();
    queueMicrotask(() => { root.scrollTop = st; });
  }

  void refreshCharts();
  const onChartsChanged = () => { void refreshCharts(); };
  window.addEventListener('atlas:charts-changed', onChartsChanged);
  const unsubState = subscribe(render);
  const unsubHash = onHashChange(render);
  return () => {
    disposed = true;
    flushAndTeardown(mountedView);
    window.removeEventListener('pagehide', onPageHide);
    unLeaveWorld();
    window.removeEventListener('atlas:charts-changed', onChartsChanged);
    unsubState();
    unsubHash();
  };
}
