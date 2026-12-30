/**
 * Cast + Suggested lists for the writing-context pane.
 *
 * Side-by-side vertical lists below the graph.
 *   - Cast (60% default): linked elements in the narrative, with mention-count
 *     badges from the prose (story field).
 *   - Suggested (40% default): adjacent elements via 1-hop relations + elements
 *     mentioned in sibling/parent narratives, with a "why" tag per row.
 *
 * Bidirectional selection: hovering/clicking a row emits onSelect; calling
 * highlight() emphasizes the matching row.
 *
 * Per-narrative dismissal (Suggested only): × on a row stores the dismissal
 * in `atlas_dismissed_suggestions` on the narrative, and the row stays hidden.
 * A dismissal is never a link (conv. 185). A name no element has (`core/text-names.ts`) is kept there as
 * `name:<name>`.
 *
 * Empty state: when both lists are empty, a single inline hint suggests
 * starting with `@` in prose. Hidden when the narrative is brand-new.
 */

import { getState } from '../../core/state';
import { worldIsViewOnly } from '../../core/view-only';
import type { Element } from '../../core/types';
import { ELEMENT_ICONS } from '../../core/constants';
import { getActiveStore } from '../../core/active-store';
import { refreshElementsAfterWrite, requestPushIfLinked } from '../../sync/sync-attach';
import { showProblem } from '../../ui/problem-fixes';
import { autolinkMarkdown, buildAutolinkIndex } from '../../core/prose-autolink';
import { currentLore, pageLore } from '../../core/parlor-room';
import { readerLinksOf } from './context-pane-graph';
import { findOwLinks, namedId, type HeldId } from '../../core/ow-links';
import { nameOrUnnamed } from '../../core/type-words';
import { dismissedNameKey, isUntaken, namesUsedIn, takenNames, type TakenNames, type TextName } from '../../core/text-names';
import { ElementCreateModal } from '../../ui/element-create-modal';
import { toastManager } from '../../ui/toast-manager';

export interface ContextListsHandle {
  /** Visually emphasize a row whose element id matches (or clear). */
  highlight(elementId: string | null): void;
  destroy(): void;
}

export interface ContextListsOpts {
  host: HTMLElement;
  narrative: Element;
  onSelect: (elementId: string | null) => void;
}

/**
 * An element's links as the Web draws them (`readerLinksOf`: the SDK's graph reader, less the writing tree),
 * read in `world`: every typed link field (protagonist, narrator, zones and the rest), never an id kept in
 * another key, never an element of the wrong type, never the parent chapter. Empty when `el` is not in
 * `world` (conv. 185).
 */
function linksIn(el: Element, world: readonly Element[]): string[] {
  return readerLinksOf(world).get(el.id) ?? [];
}

function collectCastIds(narrative: Element): string[] {
  // The page's world, as the Web above reads it: a hidden room stays out of the Cast too (the 1.118.0 gate's S3).
  return linksIn(narrative, pageLore(narrative));
}

/**
 * Count the element addresses naming each element in the narrative's story,
 * keyed by the element each names (`namedId`: as written, failing that the
 * lowercase reading). Without the world (`has`), an address counts under both
 * spellings, which a lookup by one held id reads the same way.
 */
export function buildMentionCounts(story: string | undefined | null, has?: HeldId): Map<string, number> {
  const counts = new Map<string, number>();
  if (typeof story !== 'string' || story.length === 0) return counts;
  const add = (id: string): void => { counts.set(id, (counts.get(id) ?? 0) + 1); };
  for (const l of findOwLinks(story)) {
    if (has) {
      const id = namedId(l, has);
      if (id !== null) add(id);
      continue;
    }
    add(l.idAsWritten);
    if (l.idAsWritten !== l.id) add(l.id);
  }
  return counts;
}

interface SuggestedRow {
  el: Element;
  reason: string; // "friend of Drizzle" / "in ch2" / "shared with The Inn"
}

/**
 * Build suggested rows: 1-hop adjacent via cast members' relations + elements
 * mentioned in sibling/parent narratives in this narrative's book.
 *
 * Heuristic only — refine after Titus's real-world usage. For v1 we surface:
 *   - For each cast member, every element they reference that ISN'T already
 *     in the cast. Reason = "linked to {castMember.name}".
 *   - Elements mentioned in narratives sharing the same `parent_narrative` or
 *     ancestor (book root). Reason = "in {sibling.name}".
 */
function buildSuggested(narrative: Element, dismissed: Set<string>): SuggestedRow[] {
  // Suggestions come from the lore: the parlor's room is never offered as cast (core/parlor-room.ts).
  const elements = currentLore();
  const byId = new Map<string, Element>();
  for (const e of elements) byId.set(e.id, e);

  const castIds = new Set(collectCastIds(narrative));
  const out: SuggestedRow[] = [];
  const seen = new Set<string>(castIds); // skip cast members from suggested
  seen.add(narrative.id);

  // Source 1: cast members' relations.
  for (const cid of castIds) {
    const c = byId.get(cid);
    if (!c) continue;
    for (const adjId of linksIn(c, elements)) {
      if (seen.has(adjId) || dismissed.has(adjId)) continue;
      const adj = byId.get(adjId);
      if (!adj) continue;
      seen.add(adjId);
      out.push({
        el: adj,
        reason: `via ${nameOrUnnamed(c)}`,
      });
    }
  }

  // Source 2: sibling-narrative cast members. Find narratives that share the
  // ancestor chain with this one, collect their casts, surface elements not
  // already in cast or suggested.
  const ancestorChain = new Set<string>();
  let cursor: Element | null = narrative;
  while (cursor) {
    const parentId: string | undefined = (cursor as Element & { parent_narrative?: string }).parent_narrative;
    // A parent cycle in world data would loop forever; stop at the first
    // repeat.
    if (!parentId || parentId === narrative.id || ancestorChain.has(parentId)) break;
    ancestorChain.add(parentId);
    cursor = byId.get(parentId) ?? null;
  }
  const siblingNarratives = elements.filter(e => {
    if (e.type !== 'narrative') return false;
    if (e.id === narrative.id) return false;
    const ep = (e as Element & { parent_narrative?: string }).parent_narrative;
    if (!ep) return false;
    return ancestorChain.has(ep) || ep === (narrative as Element & { parent_narrative?: string }).parent_narrative;
  });
  for (const s of siblingNarratives) {
    for (const sid of linksIn(s, elements)) {
      if (seen.has(sid) || dismissed.has(sid)) continue;
      const sEl = byId.get(sid);
      if (!sEl) continue;
      seen.add(sid);
      out.push({
        el: sEl,
        reason: `in ${nameOrUnnamed(s)}`,
      });
    }
  }

  // Cap to keep the list readable.
  return out.slice(0, 40);
}

export function mountContextLists(opts: ContextListsOpts): ContextListsHandle {
  const { host, narrative, onSelect } = opts;
  host.innerHTML = '';

  const rowEls = new Map<string, HTMLElement>();
  // A view-only world shows both lists but offers no link or dismiss (conv. 149).
  const viewOnly = worldIsViewOnly();

  const dismissedRaw = (narrative as Element & { atlas_dismissed_suggestions?: string[] }).atlas_dismissed_suggestions;
  const dismissed = new Set<string>(Array.isArray(dismissedRaw) ? dismissedRaw : []);

  const root = document.createElement('div');
  root.className = 'atlas-context-pane-lists';
  host.appendChild(root);

  // ---- Cast column ----
  const castCol = document.createElement('div');
  castCol.className = 'atlas-context-pane-list atlas-context-pane-list-cast';
  const castHeader = document.createElement('div');
  castHeader.className = 'atlas-context-pane-list-header';
  castHeader.textContent = 'Cast';
  castCol.appendChild(castHeader);

  const castBody = document.createElement('div');
  castBody.className = 'atlas-context-pane-list-body';
  castCol.appendChild(castBody);

  const elements = getState().data.elements;
  const byId = new Map<string, Element>();
  for (const e of elements) byId.set(e.id, e);

  const castIds = collectCastIds(narrative);
  const mentionCounts = buildMentionCounts(narrative.story, id => byId.has(id));
  const castEntries = castIds
    .map(id => byId.get(id))
    .filter((e): e is Element => Boolean(e))
    .sort((a, b) => (a.name ?? '').localeCompare(b.name ?? ''));

  if (castEntries.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'atlas-context-pane-empty';
    empty.textContent = 'No linked elements yet.';
    castBody.appendChild(empty);
  } else {
    // Sort Featured rows above Planned for at-a-glance prioritization,
    // then alphabetical within each group.
    const sorted = castEntries.slice().sort((a, b) => {
      const aFeatured = (mentionCounts.get(a.id) ?? 0) > 0;
      const bFeatured = (mentionCounts.get(b.id) ?? 0) > 0;
      if (aFeatured !== bFeatured) return aFeatured ? -1 : 1;
      return (a.name ?? '').localeCompare(b.name ?? '');
    });
    for (const el of sorted) {
      const count = mentionCounts.get(el.id) ?? 0;
      const status: CastStatus = count > 0 ? 'featured' : 'planned';
      const row = buildRow(el, {
        countBadge: count,
        status,
        onClick: () => onSelect(el.id),
      });
      castBody.appendChild(row);
      rowEls.set(el.id, row);
    }
  }
  root.appendChild(castCol);

  // ---- Suggested column ----
  const sugCol = document.createElement('div');
  sugCol.className = 'atlas-context-pane-list atlas-context-pane-list-suggested';
  const sugHeader = document.createElement('div');
  sugHeader.className = 'atlas-context-pane-list-header';
  // "Potentials" reads more openly than "Suggested" — these aren't system
  // recommendations, they're elements the writer might pull into the scene.
  sugHeader.textContent = 'Potentials';
  // Three kinds (#24): elements the text NAMES but does not link yet
  // (the dotted mentions in the prose, first), names the text keeps using that
  // no element has, then elements linked to the cast or to nearby narratives'
  // casts. Before #24 only the second kind showed,
  // and "No potentials" beside dotted names read as a contradiction.
  sugHeader.title = 'Elements the text names but does not link yet, names it keeps using that no element has, then elements linked to your cast or to nearby parts of the story';
  sugCol.appendChild(sugHeader);

  const sugBody = document.createElement('div');
  sugBody.className = 'atlas-context-pane-list-body';
  sugCol.appendChild(sugBody);

  const named = namedInText(narrative, currentLore());
  for (const el of named) {
    const row = buildRow(el, {
      reason: 'in the text',
      onClick: () => onSelect(el.id),
      onLink: viewOnly ? undefined : () => linkNamed(narrative.id, el.id, row),
    });
    row.dataset.named = '';
    sugBody.appendChild(row);
    rowEls.set(el.id, row);
  }

  // A name wants a page made, so a world nothing can be added to says none.
  const names = viewOnly ? [] : namesWithoutPage(narrative, elements, dismissed);
  for (const n of names) sugBody.appendChild(buildNameRow(n, narrative.id));

  const namedIds = new Set(named.map(e => e.id));
  const suggested = buildSuggested(narrative, dismissed).filter(s => !namedIds.has(s.el.id));
  if (suggested.length === 0 && named.length === 0 && names.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'atlas-context-pane-empty';
    empty.textContent = 'Nothing here yet. A name you keep writing shows up here.';
    sugBody.appendChild(empty);
  } else {
    for (const s of suggested) {
      const row = buildRow(s.el, {
        reason: s.reason,
        onClick: () => onSelect(s.el.id),
        onDismiss: viewOnly ? undefined : async () => { await dismissSuggestion(narrative.id, s.el.id); },
      });
      sugBody.appendChild(row);
      rowEls.set(s.el.id, row);
    }
  }
  root.appendChild(sugCol);

  return {
    highlight(elementId: string | null): void {
      rowEls.forEach((el, id) => {
        rowButtonOf(el).classList.toggle('is-highlighted', id === elementId);
      });
    },
    destroy(): void {
      host.innerHTML = '';
    },
  };
}

/**
 * Cast row status:
 *   featured = element appears in the current prose (ow:// chip)
 *   planned  = element is in the narrative's link field but NOT in prose
 * Suggested rows don't carry a status (they're not in the field at all).
 */
export type CastStatus = 'featured' | 'planned';

interface RowOpts {
  countBadge?: number;
  reason?: string;
  status?: CastStatus;
  onClick: () => void;
  onDismiss?: () => void | Promise<void>;
  /** "Named in the text" rows (#24): link the element where the text names it. */
  onLink?: () => void | Promise<void>;
}

function buildRow(el: Element, opts: RowOpts): HTMLElement {
  const row = document.createElement('button');
  row.type = 'button';
  row.className = 'atlas-context-pane-row';
  if (opts.status) row.classList.add(`is-${opts.status}`);
  row.dataset.elementId = el.id;
  row.dataset.elementType = el.type;

  // Status badge — Featured = filled cyan dot, Planned = outlined cyan ring.
  // Sits before the icon so it reads as a row-level marker, not a glyph
  // modifier. Suggested rows omit it (status is undefined).
  if (opts.status) {
    const dot = document.createElement('span');
    dot.className = `atlas-context-pane-row-status atlas-context-pane-row-status-${opts.status}`;
    dot.title = opts.status === 'featured'
      ? 'Featured · appears in the prose'
      : 'Planned · in the cast but not yet written into the prose';
    row.appendChild(dot);
  }

  const icon = document.createElement('span');
  icon.className = 'material-symbols-outlined atlas-context-pane-row-icon';
  icon.textContent = ELEMENT_ICONS[el.type] ?? 'category';
  row.appendChild(icon);

  const nameEl = document.createElement('span');
  nameEl.className = 'atlas-context-pane-row-name';
  nameEl.textContent = nameOrUnnamed(el, { start: true });
  row.appendChild(nameEl);

  if (opts.countBadge !== undefined && opts.countBadge > 0) {
    const badge = document.createElement('span');
    badge.className = 'atlas-context-pane-row-count';
    badge.textContent = String(opts.countBadge);
    badge.title = `${opts.countBadge} mention${opts.countBadge === 1 ? '' : 's'} in prose`;
    row.appendChild(badge);
  }

  if (opts.reason) {
    const reasonEl = document.createElement('span');
    reasonEl.className = 'atlas-context-pane-row-reason';
    reasonEl.textContent = opts.reason;
    row.appendChild(reasonEl);
  }

  row.addEventListener('click', opts.onClick);
  if (!opts.onLink && !opts.onDismiss) return row;

  // A row with actions: the row's button and its actions sit side by side in
  // a wrapper, real buttons a keyboard reaches (a button inside a button is
  // neither valid nor reachable). The wrapper carries the row's identity.
  const wrap = document.createElement('div');
  wrap.className = 'atlas-context-pane-row-wrap';
  wrap.dataset.elementId = el.id;
  wrap.dataset.elementType = el.type;
  wrap.appendChild(row);
  // Mid-line in both titles: "Link the unnamed character where the text names it".
  const name = nameOrUnnamed(el);

  if (opts.onLink) {
    const linkBtn = document.createElement('button');
    linkBtn.type = 'button';
    linkBtn.className = 'atlas-context-pane-row-link';
    linkBtn.dataset.action = 'link-named';
    linkBtn.title = `Link ${name} where the text names it`;
    linkBtn.setAttribute('aria-label', linkBtn.title);
    linkBtn.textContent = 'Link';
    linkBtn.addEventListener('click', () => { const back = keepFocusNear(wrap); void Promise.resolve(opts.onLink?.()).finally(back); });
    wrap.appendChild(linkBtn);
  }

  if (opts.onDismiss) {
    const dismissBtn = document.createElement('button');
    dismissBtn.type = 'button';
    dismissBtn.className = 'atlas-context-pane-row-dismiss';
    // One name, as the Link button beside it has: its title is its label.
    dismissBtn.title = `Dismiss ${name} as a suggestion for this story`;
    dismissBtn.setAttribute('aria-label', dismissBtn.title);
    dismissBtn.textContent = '×';
    dismissBtn.addEventListener('click', () => { const back = keepFocusNear(wrap); void Promise.resolve(opts.onDismiss?.()).finally(back); });
    wrap.appendChild(dismissBtn);
  }

  return wrap;
}

/** At most this many names at once: a list to glance at, the most used first. */
const MOST_NAMES = 8;
const takenCache = new WeakMap<readonly Element[], TakenNames>();
/** The names of the last text read: the pane redraws often, and only a change to the text changes them. */
let lastRead: { story: string; names: TextName[] } = { story: '', names: [] };
/** Called after somebody or something as often as not: "Margot comes home" gives Margot no element. */
const TITLED: ReadonlySet<string> = new Set(['narrative', 'event', 'relation', 'map', 'pin', 'marker']);

/**
 * The names a narrative's text keeps using that no element has, by name or alias, and that were not
 * sent away here (`core/text-names.ts` says what counts as one). `elements` is everything the world holds, the
 * room and what is hidden too: a name somebody has is never said to have no element.
 */
export function namesWithoutPage(narrative: Element, elements: readonly Element[], dismissed: ReadonlySet<string>): TextName[] {
  const story = typeof narrative.story === 'string' ? narrative.story : '';
  if (!story) return [];
  if (lastRead.story !== story) lastRead = { story, names: namesUsedIn(story) };
  if (lastRead.names.length === 0) return [];
  let taken = takenCache.get(elements);
  if (!taken) {
    const called = (titled: boolean): string[] => elements.filter(e => TITLED.has(e.type) === titled)
      .flatMap(e => [e.name, ...(Array.isArray(e.atlas_aliases) ? e.atlas_aliases : [])]).filter((n): n is string => typeof n === 'string');
    taken = takenNames(called(false), called(true));
    takenCache.set(elements, taken);
  }
  return lastRead.names.filter(n => isUntaken(n.name, taken) && !dismissed.has(dismissedNameKey(n.name))).slice(0, MOST_NAMES);
}

/** A name no element has: what it is and how often it stands there, Create, and × to send it away. No row to press: there is nothing to open yet. */
function buildNameRow(n: TextName, narrativeId: string): HTMLElement {
  const wrap = document.createElement('div');
  wrap.className = 'atlas-context-pane-row-wrap';
  wrap.dataset.textName = n.name;
  const row = document.createElement('div');
  row.className = 'atlas-context-pane-row is-name';
  // Where focus lands when a row beside it goes (`keepFocusNear`); no stop of its own.
  row.tabIndex = -1;
  row.title = `${n.count} times in this text, no element yet`;
  row.innerHTML = '<span class="material-symbols-outlined atlas-context-pane-row-icon" aria-hidden="true">format_quote</span><span class="atlas-context-pane-row-name"></span><span class="atlas-context-pane-row-reason"></span>';
  row.querySelector('.atlas-context-pane-row-name')!.textContent = n.name;
  row.querySelector('.atlas-context-pane-row-reason')!.textContent = `${n.count} times`;
  wrap.appendChild(row);
  const act = (cls: string, action: string, title: string, text: string, run: () => void): void => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = cls;
    b.dataset.action = action;
    b.title = title;
    b.setAttribute('aria-label', title);
    b.textContent = text;
    b.addEventListener('click', run);
    wrap.appendChild(b);
  };
  // The dialog asks what it is, and the writer stays in the room; a Character or a Location is then a row above, with
  // Link. An answer about this one name, so it doesn't go through the create door (its head says why).
  act('atlas-context-pane-row-link is-quiet', 'create-named', `Create an element named ${n.name}`, 'Create',
    () => new ElementCreateModal(toastManager, { initialName: n.name, suppressNavigate: true }).open());
  act('atlas-context-pane-row-dismiss', 'dismiss-name', `Dismiss ${n.name} as a suggestion for this story`, '×',
    () => {
      const back = keepFocusNear(wrap);
      const key = dismissedNameKey(n.name);
      // Nothing else brings a name back: no element to find it by. Said by the retry of a failed × too.
      void dismissSuggestion(narrativeId, key, true, () => {
        toastManager.show(`${n.name} is no longer suggested for this story`, 'info', 8000, { actions: [{ label: 'Undo', run: () => { void bringBack(n.name, narrativeId); } }] });
      }).finally(back);
    });
  return wrap;
}

/** Undo of a name sent away. The message outlives a switch to another world, where there is nothing to bring back: say so. */
async function bringBack(name: string, narrativeId: string): Promise<void> {
  if (!getState().data.elements.some(e => e.id === narrativeId)) {
    toastManager.show(`${name} stays dismissed: its story is not in the world that is open now`, 'info');
    return;
  }
  await dismissSuggestion(narrativeId, dismissedNameKey(name), false);
}

/**
 * An action that takes its row away (Link, dismiss) leaves focus in the list:
 * on the row now in its place, or the one before, after the list redraws.
 * Returns the step to run after the action.
 */
function keepFocusNear(wrap: HTMLElement): () => void {
  const list = wrap.closest<HTMLElement>('.atlas-context-pane-list-suggested');
  const index = wrap.parentElement ? [...wrap.parentElement.children].indexOf(wrap) : -1;
  return () => {
    if (!list || index < 0) return;
    requestAnimationFrame(() => {
      if (document.activeElement && document.activeElement !== document.body) return;
      // The pane may have redrawn: find the column again by its class.
      const body = (list.isConnected ? list : document.querySelector<HTMLElement>('.atlas-context-pane-list-suggested'))
        ?.querySelector<HTMLElement>('.atlas-context-pane-list-body');
      const rows = body ? [...body.querySelectorAll<HTMLElement>(':scope > .atlas-context-pane-row, :scope > .atlas-context-pane-row-wrap > .atlas-context-pane-row')] : [];
      // The list emptied: the pane's first row (the cast) keeps focus in the pane.
      const target = rows[Math.min(index, rows.length - 1)]
        ?? document.querySelector<HTMLElement>('.atlas-context-pane-list-cast .atlas-context-pane-row');
      target?.focus({ preventScroll: true });
    });
  };
}

/** The element a row highlights: the row's own button, inside a wrapper when it has actions. */
function rowButtonOf(outer: HTMLElement): HTMLElement {
  return outer.matches('.atlas-context-pane-row') ? outer : outer.querySelector<HTMLElement>('.atlas-context-pane-row') ?? outer;
}

interface NamedCache {
  byId: Map<string, Element>;
  stories: Map<string, Element[]>;
}
const namedCache = new WeakMap<readonly Element[], NamedCache>();

/**
 * The elements a narrative's text names but does not link (#24): the
 * autolink kernel's own first-mention pass over the stored story, so the list
 * agrees with what "Link all" would chip. Unambiguous names only; an element
 * already linked anywhere in the text is not named here. Cached per elements
 * array: the pane redraws often. The index itself is the kernel's one for
 * this array, shared with the editor's hints (`buildAutolinkIndex`).
 */
export function namedInText(narrative: Element, elements: readonly Element[]): Element[] {
  const story = typeof narrative.story === 'string' ? narrative.story : '';
  if (!story) return [];
  let perArray = namedCache.get(elements);
  if (!perArray) {
    perArray = { byId: new Map(elements.map(e => [e.id, e])), stories: new Map() };
    namedCache.set(elements, perArray);
  }
  const key = `${narrative.id}\u0000${story}`;
  const hit = perArray.stories.get(key);
  if (hit) return hit;
  const { byId } = perArray;
  const { linked } = autolinkMarkdown(story, buildAutolinkIndex(elements));
  const out = linked
    .map(c => byId.get(c.id))
    .filter((e): e is Element => !!e && e.id !== narrative.id);
  perArray.stories.set(key, out);
  return out;
}

async function linkNamed(narrativeId: string, elementId: string, row: HTMLElement): Promise<void> {
  try {
    const { bulkLinkNarratives } = await import('../../middle/writing-bulk-link');
    const { count, left } = await bulkLinkNarratives([narrativeId], 'link', elementId);
    if (left > 0) toastManager.info('Somebody changed this narrative meanwhile, so nothing was linked. Try again.');
    if (count > 0) row.remove();
  } catch (err) {
    console.error('[context-lists] link named failed', err);
    showProblem(err, { doing: 'linking the name', retry: () => linkNamed(narrativeId, elementId, row) });
  }
}

/** Keep `suggestedId` among the narrative's dismissed, or with `away` false take it out again. True once it is written. */
async function dismissSuggestion(narrativeId: string, suggestedId: string, away = true, onWritten?: () => void): Promise<boolean> {
  const store = getActiveStore();
  if (!store) return false;
  let written = false;
  try {
    // Read inside the write chain: a second × pressed before the first is written would take the first one's name back.
    await store.updateElementWith(narrativeId, onDisk => {
      const kept = (onDisk as Element & { atlas_dismissed_suggestions?: unknown }).atlas_dismissed_suggestions;
      const list = new Set<string>(Array.isArray(kept) ? kept : []);
      if (list.has(suggestedId) === away) return null;
      if (away) list.add(suggestedId);
      else list.delete(suggestedId);
      written = true;
      return { atlas_dismissed_suggestions: Array.from(list) } as Partial<Element>;
    });
    if (written) onWritten?.();
    await refreshElementsAfterWrite(store);
    if (written) requestPushIfLinked();
    return written;
  } catch (err) {
    console.error('[context-lists] dismiss failed', err);
    // Safe to run again: it re-reads the list and changes the one id.
    showProblem(err, { doing: away ? 'dismissing the suggestion' : 'bringing the suggestion back', retry: async () => { await dismissSuggestion(narrativeId, suggestedId, away, onWritten); } });
    return false;
  }
}
