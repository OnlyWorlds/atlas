/**
 * Tree-level bulk link/unlink — "Link mentions in all scenes" from the
 * writing sidebar. Runs the prose-autolink kernel over a set of narratives:
 *
 *   - The narrative OPEN in the live editor goes through the registered
 *     live-editor ops (a real TipTap transaction — undoable, autosaved).
 *     A plain disk write there would be reverted by the editor's next save.
 *   - Every other narrative gets BOTH halves rewritten on disk: `story`
 *     (markdown) AND `atlas_richtext_json` (the sidecar the editor actually
 *     renders) — one without the other is the story-shadowing trap.
 *   - Linking also runs the convention-#50 relation derive on the new story.
 *     Unlinking deliberately leaves relation fields alone (union semantics:
 *     the derive never removes; field removal stays an explicit gesture).
 */

import { getState } from '../core/state';
import { getActiveStore } from '../core/active-store';
import { refreshElementsAfterWrite, requestPushIfLinked } from '../sync/sync-attach';
import {
  buildAutolinkIndex, autolinkMarkdown, autolinkRichtext, unlinkMarkdown, unlinkRichtext,
  linkTermMarkdown, linkTermRichtext, linkSpansMarkdown, linkSpansRichtext, MENTIONS_MARKDOWN,
  type SpanFinder, type TermLinkTarget, type TermMatchOptions,
} from '../core/prose-autolink';
import { computeRelationPatch, linkTargetsIn } from './writing-workspace-derive';
import { getLiveEditorOps, type LiveEditorOps } from './writing-live-editor-ops';
import type { Element } from '../core/types';
import type { FolderStore } from '../store/folder-store';
import { sameText } from '../core/same-text';
import { noteOwnStory } from '../core/scene-record';
import type { JSONContent } from '@tiptap/core';
import { serializeDocToMarkdown } from './writing-workspace-markdown';
import { currentLore } from '../core/parlor-room';
// view-only-ok: reached only from the writing tree's menu, which a view-only world does not open (writing-sidebar.ts) (conv. 149).

/**
 * ONE HALF IS THE TRUTH. Every Atlas save keeps
 * `story === serializeDocToMarkdown(sidecar)`, and the sidecar rule at open
 * (story-sidecar.ts) reads any other disagreement as an outside edit. These
 * writers used to transform the two halves separately, and they part ways
 * (a first mention in italics: an unmarked chip in the sidecar, a link inside
 * the emphasis in markdown), so the next open reported "changed outside
 * Atlas" about a scene nobody touched and dropped its detail. Now: when the
 * sidecar still holds the scene, transform IT and derive `story` from it;
 * when `story` outranks it (an outside edit), transform `story` and drop the
 * stale sidecar; with no sidecar, `story` alone, as before.
 */
export async function authoritativeHalf(story: string, sidecar: unknown): Promise<'sidecar' | 'story'> {
  if (!sidecar) return 'story';
  if (serializeDocToMarkdown(sidecar as JSONContent) === story) return 'sidecar';
  const { storyOutranksSidecar } = await import('./story-sidecar');
  return storyOutranksSidecar(sidecar as JSONContent, story) ? 'story' : 'sidecar';
}

function fromSidecar<R extends { doc: unknown }>(r: R, countOf: (r: R) => number): { n: number; patch: Partial<Element> } {
  const doc = r.doc as JSONContent;
  return { n: countOf(r), patch: { story: serializeDocToMarkdown(doc), atlas_richtext_json: doc } as Partial<Element> };
}

function fromStory<R extends { story: string }>(r: R, countOf: (r: R) => number, sidecar: unknown): { n: number; patch: Partial<Element> } {
  return { n: countOf(r), patch: { story: r.story, ...(sidecar ? { atlas_richtext_json: null } : {}) } as Partial<Element> };
}

export interface BulkLinkSummary {
  /** Narratives that actually changed. */
  changed: number;
  /** Total mentions linked / chips unlinked. */
  count: number;
  /** Narratives somebody else wrote between the reading and the write: nothing was written there. */
  left: number;
}

/** Said after what was done, where anything was left. */
export const leftWords = (left: number): string =>
  (left === 0 ? '' : left === 1 ? '. One narrative changed meanwhile and was left as it is' : `. ${left} narratives changed meanwhile and were left as they are`);

/** The narrative as its file has it, never as Atlas last read it. */
const readNow = (folder: FolderStore, id: string): Promise<Element | null> => folder.updateElementWith(id, () => null);

/** Its story written in both halves, while its file still says what was read. */
async function writeOver(folder: FolderStore, id: string, read: string, patch: Partial<Element>): Promise<boolean> {
  let wrote = false;
  await folder.updateElementWith(id, now => { wrote = sameText(now.story, read); return wrote ? patch : null; });
  if (wrote) noteOwnStory(getState().active?.worldId, id, patch.story);
  return wrote;
}

/**
 * `only` (#24, "Named in the text" under Potentials): link that one element's
 * mentions alone, by the same routing.
 */
export async function bulkLinkNarratives(
  ids: readonly string[],
  mode: 'link' | 'unlink',
  only?: string,
): Promise<BulkLinkSummary> {
  const folder = getActiveStore();
  if (!folder) return { changed: 0, count: 0, left: 0 };
  // Link all links to the lore (conv. 161); a link already there to a room element is still known.
  const index = mode === 'link' ? buildAutolinkIndex(currentLore()) : null;
  const exists = linkTargetsIn(getState().data.elements); // once per run, not per narrative
  const live = getLiveEditorOps();

  let changed = 0;
  let count = 0;
  let left = 0;
  let wroteDisk = false;

  for (const id of ids) {
    if (live && live.narrativeId === id) {
      const n = mode === 'link' ? live.linkAll(only) : live.unlinkAll();
      if (n > 0) { changed++; count += n; }
      continue;
    }
    const el = await readNow(folder, id);
    if (!el || el.type !== 'narrative') continue;
    const story = typeof el.story === 'string' ? el.story : '';
    const sidecar = (el as Record<string, unknown>).atlas_richtext_json;
    const half = await authoritativeHalf(story, sidecar);

    if (mode === 'link') {
      const out = half === 'sidecar'
        ? fromSidecar(autolinkRichtext(sidecar, index!, only), r => r.linked.length)
        : fromStory(autolinkMarkdown(story, index!, only), r => r.linked.length, sidecar);
      if (out.n === 0) continue;
      if (!(await writeOver(folder, id, story, { ...out.patch, ...computeRelationPatch(el, out.patch.story as string, exists) }))) { left++; continue; }
      changed++; count += out.n; wroteDisk = true;
    } else {
      const out = half === 'sidecar'
        ? fromSidecar(unlinkRichtext(sidecar), r => r.unlinked)
        : fromStory(unlinkMarkdown(story), r => r.unlinked, sidecar);
      if (out.n === 0) continue;
      if (!(await writeOver(folder, id, story, out.patch))) { left++; continue; }
      changed++; count += out.n; wroteDisk = true;
    }
  }

  if (wroteDisk || left > 0) {
    await refreshElementsAfterWrite(folder);
    requestPushIfLinked();
  }
  return { changed, count, left };
}

/**
 * Link EVERY match of one term to one element across a set of
 * narratives (the compiled view's "Link to element"). Same routing as
 * {@link bulkLinkNarratives}: the live narrative (if any) goes through the
 * editor transaction, every other one gets both halves rewritten on disk,
 * and the convention-#50 relation derive runs on each new story.
 */
export async function bulkLinkTerm(
  ids: readonly string[],
  term: string | readonly string[],
  target: TermLinkTarget,
  opts: TermMatchOptions,
): Promise<BulkLinkSummary> {
  return bulkLinkWith(ids, {
    live: ops => ops.linkTerm(term, target, opts),
    sidecar: doc => linkTermRichtext(doc, term, target, opts),
    story: story => linkTermMarkdown(story, term, target, opts),
  });
}

/**
 * Link every span `spansOf` finds to one element across a set of narratives
 * (the context pane's Link all, over the element's own name finder). Same
 * routing as {@link bulkLinkTerm}; a markdown story is read by
 * `MENTIONS_MARKDOWN`, the rule its "Mentioned, unlinked" count reads.
 */
export async function bulkLinkSpans(
  ids: readonly string[],
  spansOf: SpanFinder,
  target: TermLinkTarget,
): Promise<BulkLinkSummary> {
  return bulkLinkWith(ids, {
    live: ops => ops.linkSpans(spansOf, target),
    sidecar: doc => linkSpansRichtext(doc, spansOf, target),
    story: story => linkSpansMarkdown(story, spansOf, target, MENTIONS_MARKDOWN),
  });
}

interface OneTargetLink {
  live: (ops: LiveEditorOps) => number;
  sidecar: (doc: unknown) => { doc: unknown; linked: number };
  story: (story: string) => { story: string; linked: number };
}

async function bulkLinkWith(ids: readonly string[], link: OneTargetLink): Promise<BulkLinkSummary> {
  const folder = getActiveStore();
  if (!folder) return { changed: 0, count: 0, left: 0 };
  const live = getLiveEditorOps();
  const exists = linkTargetsIn(getState().data.elements); // once per run, not per narrative

  let changed = 0;
  let count = 0;
  let left = 0;
  let wroteDisk = false;

  for (const id of ids) {
    if (live && live.narrativeId === id) {
      const n = link.live(live);
      if (n > 0) { changed++; count += n; }
      continue;
    }
    const el = await readNow(folder, id);
    if (!el || el.type !== 'narrative') continue;
    const story = typeof el.story === 'string' ? el.story : '';
    const sidecar = (el as Record<string, unknown>).atlas_richtext_json;

    const half = await authoritativeHalf(story, sidecar);
    const out = half === 'sidecar'
      ? fromSidecar(link.sidecar(sidecar), r => r.linked)
      : fromStory(link.story(story), r => r.linked, sidecar);
    const n = out.n;
    if (n === 0) continue;
    const patch: Partial<Element> = { ...out.patch, ...computeRelationPatch(el, out.patch.story as string, exists) };
    if (!(await writeOver(folder, id, story, patch))) { left++; continue; }
    changed++; count += n; wroteDisk = true;
  }

  if (wroteDisk || left > 0) {
    await refreshElementsAfterWrite(folder);
    requestPushIfLinked();
  }
  return { changed, count, left };
}
