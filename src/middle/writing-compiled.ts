/**
 * Compiled view — assembles a parent narrative + its descendants in the
 * writing tree (the sidebar's, nothing beside it) into a single read-only
 * rendering.
 *
 * Recursive structure: parent's own `story` first (if non-empty), then each
 * child's compiled rendering in order. Between children, a clickable section
 * marker shows the child's name + tier and navigates to that child's writing
 * room when clicked (the actual edit happens in This-Level view at that
 * narrative).
 *
 * The compiled view is read-only in v1. v2 will explore editable-compiled
 * where edits route back to the right source narrative based on character
 * range tracking — significant lift, deferred.
 *
 * Markdown is drawn by the standard's set (`renderProseFragment`, the SDK's
 * renderer): headings, emphasis, strike, lists, quotes, code, rules, tables
 * and links, `ow://` ones as chips; raw HTML stays text and no image loads.
 */

import type { Element } from '../core/types';
import { ELEMENT_ICONS } from '../core/constants';
import { getState } from '../core/state';
import { navigate, writingHash } from '../core/router';
import { escapeText } from '../core/dom-utils';
import { markdownToHtml, readOwHref } from '@onlyworlds/sdk';
import { buildNarrativeIndex, getTierForNarrative, getWritingLabels, iconForTier, tierWord, type NarrativeNode } from './writing-helpers';
import { countMarkdownWords } from './writing-word-count';
import { storyForReaders } from './writing-workspace-markdown';
import { nameOrUnnamed } from '../core/type-words';

export interface CompiledSection {
  el: Element;
  prose: string;
  children: CompiledSection[];
}

/**
 * Per-narrative collapsed state for compiled-view sections. Keyed by the
 * section narrative id (not the root). Ephemeral — resets on world switch
 * via resetCompiledCollapseState (called from writing-workspace's reset).
 */
const collapsedSections = new Set<string>();

export function resetCompiledCollapseState(): void {
  collapsedSections.clear();
}

/**
 * Assemble a CompiledSection from `root` down THE WRITING TREE
 * (`buildNarrativeIndex`, the sidebar's own): the compiled view prints the
 * tree, nothing beside it (1.123.1). A Narrative the tree leaves out (no
 * writing tier, such as Blood Meridian's Telling under its Scene) is not
 * printed, nor counted; a writer who gives it a tier gets it in both. Child
 * order is the tree's (`order`, then name). A root outside the tree has no
 * children in it: its tiered children are roots of their own there, so its
 * view is its own prose (the writing room never mounts one). Exported for
 * unit tests; mountCompiledView is the production entry point.
 */
export function buildCompiledTree(root: Element, allElements: readonly Element[], worldId: string): CompiledSection {
  const idx = buildNarrativeIndex(allElements as Element[], worldId);
  const fromNode = (el: Element, kids: readonly NarrativeNode[]): CompiledSection => ({
    el,
    // A scene saved before 1.125.34 reads as its sidecar written now (`storyForReaders`).
    prose: typeof el.story === 'string' ? storyForReaders(el.story, (el as Record<string, unknown>).atlas_richtext_json) : '',
    children: kids.map(k => fromNode(k.el, k.children)),
  });
  return fromNode(root, idx.byId.get(root.id)?.children ?? []);
}

/** The ids a compiled view prints, the root first: what its find bar may write. */
export function compiledIds(root: Element, allElements: readonly Element[], worldId: string): string[] {
  const out: string[] = [];
  const walk = (s: CompiledSection): void => { out.push(s.el.id); s.children.forEach(walk); };
  walk(buildCompiledTree(root, allElements, worldId));
  return out;
}

/**
 * Total words in a compiled view: the narrative's own prose plus every
 * descendant's, counted as a reader sees them (chip and link labels count,
 * markdown syntax does not).
 *
 * The compiled view has no editor, so before this existed the ambient
 * word-count widget read its count off a null editor handle and displayed
 * "0 words" under a fully assembled manuscript. Pure and store-free so it can
 * be unit-tested on a plain element list.
 */
export function compiledWordCount(root: Element, allElements: readonly Element[], worldId: string): number {
  const walk = (section: CompiledSection): number =>
    countMarkdownWords(section.prose)
    + section.children.reduce((sum, child) => sum + walk(child), 0);
  return walk(buildCompiledTree(root, allElements, worldId));
}

/**
 * Does this narrative have children in the writing tree? The same one tree
 * the compiled view prints: a Scene whose only child is outside the tree is
 * a leaf (it opens to write, with no compiled view of only itself).
 */
export function narrativeHasChildren(narrative: Element, allElements: readonly Element[], worldId: string): boolean {
  return (buildNarrativeIndex(allElements as Element[], worldId).byId.get(narrative.id)?.children.length ?? 0) > 0;
}

/**
 * Render a compiled view for `narrative` into `host`. Returns a teardown.
 *
 * The host is replaced wholesale (innerHTML cleared on every render). Caller
 * is responsible for re-invoking when the underlying elements change.
 */
export function mountCompiledView(host: HTMLElement, narrative: Element): () => void {
  const state = getState();
  const elements = state.data.elements;
  const worldId = state.active!.worldId;

  host.innerHTML = '';
  host.className = 'atlas-writing-compiled';

  const tree = buildCompiledTree(narrative, elements, worldId);
  // Resolve the element map ONCE so chip rendering can look up display names.
  const elementMap = new Map<string, Element>();
  for (const e of elements) elementMap.set(e.id, e);
  const renderProseFn = (markdown: string): HTMLElement => renderProseFragment(markdown, elementMap);

  // Don't show a self-marker for the root — it's already named by the
  // element header above the workspace.
  renderSection(host, tree, /* depth */ 0, worldId, renderProseFn, /* showSelfMarker */ false);

  return () => {
    host.innerHTML = '';
  };
}

function renderSection(
  host: HTMLElement,
  section: CompiledSection,
  depth: number,
  worldId: string,
  renderProseFn: (markdown: string) => HTMLElement,
  showSelfMarker: boolean,
): void {
  const wrap = document.createElement('section');
  wrap.className = 'atlas-writing-compiled-section';
  wrap.dataset.depth = String(depth);
  wrap.dataset.elementId = section.el.id;

  const isCollapsed = showSelfMarker && collapsedSections.has(section.el.id);

  if (showSelfMarker) {
    wrap.appendChild(buildSectionMarker(section.el, worldId, isCollapsed, () => {
      // Toggle and re-render this section's content. Cheapest approach:
      // toggle the set + class, hide/show children.
      if (collapsedSections.has(section.el.id)) {
        collapsedSections.delete(section.el.id);
        wrap.classList.remove('is-collapsed');
      } else {
        collapsedSections.add(section.el.id);
        wrap.classList.add('is-collapsed');
      }
    }));
  }

  if (isCollapsed) wrap.classList.add('is-collapsed');

  // Body wrapper — gets hidden when section is collapsed.
  const body = document.createElement('div');
  body.className = 'atlas-writing-compiled-section-body';
  wrap.appendChild(body);

  if (section.prose.trim().length > 0) {
    body.appendChild(renderProseFn(section.prose));
  } else if (section.children.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'atlas-writing-compiled-empty';
    empty.textContent = '(empty · click the section heading to edit)';
    body.appendChild(empty);
  }

  for (const child of section.children) {
    renderSection(body, child, depth + 1, worldId, renderProseFn, /* showSelfMarker */ true);
  }

  host.appendChild(wrap);
}

function buildSectionMarker(
  el: Element,
  worldId: string,
  initiallyCollapsed: boolean,
  onToggleFold: () => void,
): HTMLElement {
  const marker = document.createElement('div');
  marker.className = 'atlas-writing-compiled-marker';

  // Chevron — clickable; toggles fold/unfold. CSS rotates it based on the
  // parent .atlas-writing-compiled-section.is-collapsed class so visual
  // state mirrors the data state without manual class management here.
  const chevron = document.createElement('button');
  chevron.type = 'button';
  chevron.className = 'atlas-writing-compiled-marker-chevron';
  chevron.title = 'Fold/unfold this section';
  chevron.setAttribute('aria-expanded', initiallyCollapsed ? 'false' : 'true');
  chevron.innerHTML = '<span class="atlas-writing-compiled-marker-arrow">▾</span>';
  chevron.addEventListener('click', (e) => {
    e.stopPropagation();
    onToggleFold();
    const nextCollapsed = chevron.getAttribute('aria-expanded') === 'true';
    chevron.setAttribute('aria-expanded', nextCollapsed ? 'false' : 'true');
  });
  marker.appendChild(chevron);

  // Title region — separate button; clicking navigates to this section's
  // writing room. The chevron above is its own button (stop-propagation),
  // so chevron clicks don't trigger navigation.
  const title = document.createElement('button');
  title.type = 'button';
  title.className = 'atlas-writing-compiled-marker-title';
  title.title = 'Open this section to edit it';

  const icon = document.createElement('span');
  icon.className = 'material-symbols-outlined atlas-writing-compiled-marker-icon';
  // Tier-specific icon when available (book/article/short_text/edit_note);
  // fall back to the generic element-type icon for non-tiered narratives.
  const tier = getTierForNarrative(el, worldId);
  icon.textContent = tier ? iconForTier(tier) : (ELEMENT_ICONS[el.type] ?? 'edit_note');
  title.appendChild(icon);

  const name = document.createElement('span');
  name.className = 'atlas-writing-compiled-marker-name';
  // A nameless section says its tier, as the tree does: "The unnamed chapter".
  name.textContent = nameOrUnnamed(el, { start: true, word: tierWord(tier, worldId) });
  title.appendChild(name);

  // Tier label badge — "scene" / "chapter" / etc.
  if (tier) {
    const labels = getWritingLabels(worldId);
    const tierLabel =
      tier === 'l1' ? labels.l1
      : tier === 'l2' ? labels.l2
      : tier === 'l3' ? labels.l3
      : labels.l4;
    const tierEl = document.createElement('span');
    tierEl.className = 'atlas-writing-compiled-marker-tier';
    tierEl.textContent = tierLabel.toLowerCase();
    title.appendChild(tierEl);
  }

  title.addEventListener('click', () => {
    navigate(writingHash(worldId, el.id));
  });
  marker.appendChild(title);

  return marker;
}

/**
 * A story's Markdown, drawn by the standard's set: the SDK's `markdownToHtml`
 * (headings two levels down, emphasis and strong, strike, lists, quotes,
 * code, rules, tables, and links on http, https and ow://; never raw HTML,
 * never an image fetched, its alt text a link to it), with a line break
 * inside a paragraph kept (`breaks`, drawn by the sheet's `white-space`).
 * The compiled view, the knowledge room's story text and the share preview's
 * prose, circle entries and block prose all draw here; the page viewer draws
 * the same text by the same renderer and the same address rule.
 *
 * An `ow://` link is read by the SDK's `readOwHref`, an element address of
 * this world read whole, its element the one `elements` holds by the id as
 * written, then lowercase (`heldId`). Such an element is a chip
 * (`atlas-element-chip`, its id and its own type) with THE WRITER'S LABEL
 * (the label law: a link is never shown as the element's name). Any other
 * address is the label as text.
 *
 * Returns a single wrapping <div class="atlas-writing-compiled-prose">.
 */
export interface ProseRenderOptions {
  /**
   * How to render an ow:// link whose target ISN'T in the elements map.
   *   - 'chip' (default): label-fallback chip — the writing compiled view,
   *     where a missing target means deleted-but-still-referenced.
   *   - 'text': plain escaped text, no chip styling, no data-id — sharing
   *     surfaces, where a missing target means NOT DISCLOSED (contract §5.1:
   *     non-disclosure must leak nothing, not even styling).
   */
  unresolved?: 'chip' | 'text';
}

export function renderProseFragment(
  markdown: string,
  elements: Map<string, Element>,
  opts: ProseRenderOptions = {},
): HTMLElement {
  const wrap = document.createElement('div');
  wrap.className = 'atlas-writing-compiled-prose';
  if (markdown.trim().length === 0) return wrap;
  wrap.innerHTML = proseFragmentHtml(markdown, elements, opts);
  return wrap;
}

/**
 * The string half of `renderProseFragment`: the drawing as HTML, '' for a
 * blank text. A published card's and modal's field values are placed on this
 * string (`cardFieldPlace`, share-page-render.ts), drawn once, never read
 * back from a mounted node.
 */
export function proseFragmentHtml(
  markdown: string,
  elements: Map<string, Element>,
  opts: ProseRenderOptions = {},
): string {
  const unresolved = opts.unresolved ?? 'chip';
  if (markdown.trim().length === 0) return '';
  const owLink = (address: string, labelHtml: string): string | null => {
    const link = readOwHref(address, id => elements.has(id));
    if (!link) return null;
    const el = link.heldId === null ? undefined : elements.get(link.heldId);
    if (el) return `<span class="atlas-element-chip" data-id="${escapeText(el.id)}" data-type="${escapeText(el.type)}">${labelHtml}</span>`;
    // Not in the map: on a shared page, not disclosed (nothing of the address
    // is drawn); in the compiled view, deleted but still referenced.
    if (unresolved === 'text') return null;
    return `<span class="atlas-element-chip" data-id="${escapeText(link.id)}" data-type="${escapeText(link.type)}">${labelHtml}</span>`;
  };
  return markdownToHtml(markdown, { breaks: true, owLink });
}
