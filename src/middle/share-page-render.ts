/**
 * Portable page renderer — turns a page's block stack into display DOM
 * (DESIGN_SHARING.md, S2b).
 *
 * DELIBERATELY STORE-FREE: every function takes resolved data, never reads
 * app state, and never wires edit affordances. The Track C viewer tool will
 * lift this module (plus `renderProseFragment` + `core/share-payload`) more
 * or less verbatim — keep it that way: no imports from state/store/sync.
 *
 * TWO render paths, one look:
 *   - WORLD-BACKED (`renderBlockView` / `renderElementCard` / `renderPageView`):
 *     takes a full elements Map — the BUILDER's static block rendering, where
 *     the author sees their world's data.
 *   - PAYLOAD-BACKED (`renderPayloadPage` / `renderPayloadCard`): takes a
 *     §5 publish payload (core/share-payload) — the VISITOR PREVIEW and the
 *     viewer tool's path. Disclosure-true: only included elements link/chip;
 *     everything else is plain text (contract §5.1). What authors preview is
 *     byte-identical to what the backend will serve.
 */

import type { Element } from '../core/types';
import type { PageBlock, ElementCardBlock, CollectionBlock, PageTheme } from '../core/sharing';
import { PAGE_THEME_FONTS } from '../core/sharing';
import {
  isCardFieldOf, isPopulatedValue as isPopulated, freezeCircleBlock, freezeMapBlock,
  projectElementEntry, populatedFieldNames,
  type PagePayload, type PayloadElementEntry, type RelationToken,
  type PayloadCircleBlock, type PayloadMapBlock,
} from '../core/share-payload';
import type { ProseRenderOptions } from './writing-compiled';
import { proseFragmentHtml, renderProseFragment } from './writing-compiled';
import { isMarkdownField } from '@onlyworlds/sdk';
import { storyForReaders } from './writing-workspace-markdown';
import { ELEMENT_ICONS, ELEMENT_LABELS } from '../core/constants';
import { humanizeFieldName } from './element-detail-fields';
import { escapeText } from '../core/dom-utils';
import { freezeChartBlock } from '../visualization/timeline/chart-freeze';
import { renderChartView } from '../visualization/timeline/chart-static';
import type { ChartConfig } from '../visualization/timeline/types';
import { nameOrUnnamed } from '../core/type-words';

// The active world's saved charts — set by the share room so the BUILDER can
// freeze chart blocks live for preview. The payload path carries pre-frozen
// charts, so the lifted viewer never needs this (builder-only module state).
let builderCharts: ChartConfig[] = [];
export function setBuilderCharts(charts: ChartConfig[]): void { builderCharts = charts; }

/**
 * The element's populated, card-eligible field names (disk order). The field
 * checklist in the builder offers exactly these; the card renders the chosen
 * subset that is still populated.
 */
export function populatedCardFields(el: Element): string[] {
  return populatedFieldNames(el);
}

/** Render one field value: ids resolve to element names; arrays join as chips. */
function renderFieldValue(value: unknown, elements: Map<string, Element>): HTMLElement {
  const wrap = document.createElement('div');
  wrap.className = 'atlas-share-card-field-value';
  if (typeof value === 'string') {
    const linked = elements.get(value);
    if (linked) {
      wrap.appendChild(nameChip(linked));
    } else {
      wrap.textContent = value;
    }
    return wrap;
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    wrap.textContent = String(value);
    return wrap;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      if (typeof item !== 'string') continue;
      const linked = elements.get(item);
      if (linked) wrap.appendChild(nameChip(linked));
      else {
        const span = document.createElement('span');
        span.textContent = item;
        wrap.appendChild(span);
      }
    }
    return wrap;
  }
  return wrap;
}

function nameChip(el: Element): HTMLElement {
  const chip = document.createElement('span');
  chip.className = 'atlas-share-card-chip';
  chip.innerHTML = `<span class="material-symbols-outlined">${ELEMENT_ICONS[el.type] ?? 'category'}</span>${escapeText(nameOrUnnamed(el, { start: true }))}`;
  return chip;
}

/**
 * Compact-card avatar: swap the head's type icon for a small image (the
 * "identity row" form of the element's image). Falls back to the icon if the
 * image fails to load.
 */
function swapIconForAvatar(head: HTMLElement, url: string): void {
  const icon = head.querySelector('.atlas-share-card-icon');
  if (!icon) return;
  const avatar = document.createElement('img');
  avatar.className = 'atlas-share-card-avatar';
  avatar.src = url;
  avatar.alt = '';
  avatar.loading = 'lazy';
  avatar.addEventListener('error', () => avatar.replaceWith(icon), { once: true });
  icon.replaceWith(avatar);
}

/**
 * Render an element-card block. `compact` = identity row only; `full` adds
 * the block's chosen fields (those still populated on the element).
 * A missing element renders NOTHING (B3, 2026-07-03) — preview must match
 * the served page; the author sees the dangling block in the edit rows.
 */
export function renderElementCard(block: ElementCardBlock, elements: Map<string, Element>): HTMLElement {
  const card = document.createElement('div');
  card.className = `atlas-share-card is-${block.variant}`;
  const el = elements.get(block.elementId);

  if (!el) {
    card.classList.add('is-missing');
    card.hidden = true;
    return card;
  }

  const head = document.createElement('div');
  head.className = 'atlas-share-card-head';
  head.innerHTML = `
    <span class="material-symbols-outlined atlas-share-card-icon">${ELEMENT_ICONS[el.type] ?? 'category'}</span>
    <span class="atlas-share-card-name">${escapeText(nameOrUnnamed(el, { start: true }))}</span>
    <span class="atlas-share-card-type">${escapeText(ELEMENT_LABELS[el.type]?.singular ?? el.type)}</span>
  `;
  card.appendChild(head);

  // Image per showImage (absent = on): banner on full, head avatar on compact.
  const rawImageUrl = (el as Record<string, unknown>).image_url;
  const imageUrl = typeof rawImageUrl === 'string' ? rawImageUrl.trim() : '';
  if (block.showImage !== false && imageUrl) {
    if (block.variant === 'full') {
      const img = document.createElement('img');
      img.className = 'atlas-share-card-image';
      img.src = imageUrl;
      img.alt = el.name || '';
      img.loading = 'lazy';
      card.appendChild(img);
    } else {
      swapIconForAvatar(head, imageUrl);
    }
  }

  if (block.variant === 'full' && block.fields.length > 0) {
    const rec = el as Record<string, unknown>;
    const usable = block.fields.filter(f => isCardFieldOf(el, f) && isPopulated(rec[f]));
    // The builder's card is the author's view of their own world: a drawn
    // field draws with its links to elements as chips (chip mode, as the
    // builder's prose blocks), where the preview and the page show a link's
    // label (the payload ships every card link as its label). A scene's story
    // reads as every story reader reads it (`storyForReaders`).
    const fieldsWrap = buildCardFields(
      el.type,
      usable,
      f => (f === 'story' && typeof rec[f] === 'string' ? storyForReaders(rec[f] as string, rec.atlas_richtext_json) : rec[f]),
      v => renderFieldValue(v, elements),
      text => proseFragmentHtml(text, elements),
      v => typeof v === 'string' && elements.has(v), // relation id → chip path
    );
    if (fieldsWrap) card.appendChild(fieldsWrap);
  }

  return card;
}

// ---------------------------------------------------------------------------
// Card field presentation (2026-07-12, Titus's call): published cards read
// as presentation, not database rows. Short scalar values collapse into ONE
// inline meta line ("Settled · Polis"; the field name lives in the tooltip),
// the description renders as unlabeled prose, and everything else (long text,
// relation chips) keeps a quiet label row for ownership. Show carries a COPY
// of this shape — re-lift on change. A drawn field's text (the SDK's
// `isMarkdownField`) draws its Markdown, placed by `cardFieldPlace`, which
// show holds word for word in its `src/prose.ts`; the parity fixture holds
// the two to one answer for every card and modal field.
// ---------------------------------------------------------------------------

const INLINE_SCALAR_MAX = 48;

/** Today's rule for a value shown as written: a number, a boolean, or one line of 48 characters or fewer joins the meta line. */
export function isInlineScalarValue(v: unknown): boolean {
  if (typeof v === 'number' || typeof v === 'boolean') return true;
  return typeof v === 'string' && v.trim().length > 0
    && v.trim().length <= INLINE_SCALAR_MAX && !v.includes('\n');
}

/** A value of white space only is no field: a card and a modal skip it (the scrub can leave one on the wire). */
export function isBlankValue(v: unknown): boolean {
  return v === undefined || v === null || (typeof v === 'string' && v.trim().length === 0);
}

/** Where a value sits on a card: the meta line, the unlabelled description row, or a labelled row. */
export type CardPlace = 'meta' | 'plain' | 'row';

/**
 * A drawn field's value, placed. `meta`: `html` is a paragraph's children, for the meta item. `plain` and `row`:
 * `html` is the drawing, for a block child of the value. `text`: the drawing holds no text (`-`, `---`,
 * `[](https://x)`), so the value shows as written, in `textPlace`, the place today's rule gives it; `html` is ''.
 */
export interface CardFieldPlacement {
  place: CardPlace | 'text';
  html: string;
  textPlace?: CardPlace;
}

/** Today's place for a value shown as written. */
function placeAsWritten(field: string, value: string): CardPlace {
  if (field === 'description') return 'plain';
  return isInlineScalarValue(value) ? 'meta' : 'row';
}

/** The character references the renderer writes, read as their characters. */
function decodeReferences(s: string): string {
  return s.replace(/&(amp|lt|gt|quot|#39|#x[0-9a-fA-F]+|#[0-9]+);/g, (m, r: string) => {
    if (r === 'amp') return '&';
    if (r === 'lt') return '<';
    if (r === 'gt') return '>';
    if (r === 'quot') return '"';
    const code = r[1] === 'x' || r[1] === 'X' ? parseInt(r.slice(2), 16) : parseInt(r.slice(1), 10);
    return Number.isFinite(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : m;
  });
}

/** A drawing's text: its tags removed, its references decoded, trimmed. */
function drawnText(html: string): string {
  return decodeReferences(html.replace(/<[^>]*>/g, '')).trim();
}

/** Is this drawing one paragraph and no more, with no line in it? One pass of `indexOf`s, no pattern that backtracks. */
function isOneLineParagraph(html: string): boolean {
  if (!html.startsWith('<p>') || !html.endsWith('</p>')) return false;
  const inner = html.slice(3, -4);
  return inner.indexOf('<p') === -1 && inner.indexOf('</p>') === -1 && inner.indexOf('<br') === -1 && inner.indexOf('\n') === -1;
}

/**
 * Where a card's or a modal's field value sits, and its drawing, drawn once. Answers only for a non-blank string
 * of a field the SDK's `isMarkdownField` names; anything else (a token list, a number, an undrawn field's text, an
 * element's id on the builder's card) is null, and today's code places and shows it as written. The meta line
 * takes a drawing that is one paragraph with no line in it and 48 characters of text or fewer (counted on the
 * drawn text, so marks cost nothing); a description is always the unlabelled row; any other drawing is a labelled
 * row. Show's `cardFieldPlace` (its `src/prose.ts`) is this, word for word.
 */
export function cardFieldPlace(
  type: string,
  field: string,
  value: unknown,
  drawHtml: (text: string) => string,
): CardFieldPlacement | null {
  if (typeof value !== 'string' || value.trim().length === 0) return null;
  if (!isMarkdownField(type, field)) return null;
  const html = drawHtml(value);
  const text = drawnText(html);
  if (text.length === 0) return { place: 'text', html: '', textPlace: placeAsWritten(field, value) };
  if (field === 'description') return { place: 'plain', html };
  if (isOneLineParagraph(html) && text.length <= INLINE_SCALAR_MAX) return { place: 'meta', html: html.slice(3, -4) };
  return { place: 'row', html };
}

/**
 * Shared card-fields builder for every card surface (world-backed card,
 * payload card, pin/identity modal). `fields` must already be filtered to
 * populated, non-skipped names. Returns null when nothing renders.
 */
function buildCardFields(
  type: string,
  fields: string[],
  get: (field: string) => unknown,
  renderValue: (value: unknown) => HTMLElement,
  /** The drawing of a drawn field's text, as a string (`proseFragmentHtml`). */
  drawHtml: (text: string) => string,
  /** True when a value must take the chip/labeled path even though it LOOKS
   * like a short string — the world-backed card's relation ids (a bare uuid
   * that resolves to an element renders as a chip, never inline text). */
  excludeFromInline?: (value: unknown) => boolean,
): HTMLElement | null {
  if (fields.length === 0) return null;
  const wrap = document.createElement('div');
  wrap.className = 'atlas-share-card-fields';

  const slots = fields.map(f => {
    const value = get(f);
    const excluded = excludeFromInline?.(value) ?? false;
    const drawn = excluded ? null : cardFieldPlace(type, f, value, drawHtml);
    const place: CardPlace = drawn
      ? (drawn.place === 'text' ? drawn.textPlace ?? 'row' : drawn.place)
      : (f === 'description' ? 'plain' : isInlineScalarValue(value) && !excluded ? 'meta' : 'row');
    return { f, value, place, html: drawn && drawn.place !== 'text' ? drawn.html : null };
  });
  // A drawn value mounts into a block child of its own, so its paragraphs
  // never sit side by side in the value's wrapping flex row (made for chips).
  const valueOf = (s: typeof slots[number]): HTMLElement => {
    if (s.html === null) return renderValue(s.value);
    const value = document.createElement('div');
    value.className = 'atlas-share-card-field-value';
    const drawing = document.createElement('div');
    drawing.className = 'atlas-writing-compiled-prose';
    drawing.innerHTML = s.html;
    value.appendChild(drawing);
    return value;
  };

  const inline = slots.filter(s => s.place === 'meta');
  if (inline.length > 0) {
    const meta = document.createElement('div');
    meta.className = 'atlas-share-card-meta';
    inline.forEach((s, i) => {
      if (i > 0) {
        const dot = document.createElement('span');
        dot.className = 'atlas-share-card-meta-sep';
        dot.textContent = '·';
        meta.appendChild(dot);
      }
      const item = document.createElement('span');
      item.className = 'atlas-share-card-meta-item';
      if (s.html === null) item.textContent = String(s.value);
      else item.innerHTML = s.html;
      item.title = humanizeFieldName(s.f);
      meta.appendChild(item);
    });
    wrap.appendChild(meta);
  }
  for (const s of slots.filter(x => x.place === 'plain')) {
    const row = document.createElement('div');
    row.className = 'atlas-share-card-field atlas-share-card-field-plain';
    row.appendChild(valueOf(s));
    wrap.appendChild(row);
  }
  for (const s of slots.filter(x => x.place === 'row')) {
    const row = document.createElement('div');
    row.className = 'atlas-share-card-field';
    const label = document.createElement('div');
    label.className = 'atlas-share-card-field-label';
    label.textContent = humanizeFieldName(s.f);
    row.appendChild(label);
    row.appendChild(valueOf(s));
    wrap.appendChild(row);
  }
  return wrap;
}

/**
 * The page's elements as the prose renderer's map (`proseFragmentHtml`'s
 * `elements`): membership is exactly the payload's included set. One map per
 * entries object, kept while the object lives, so a page's cards and every
 * modal it opens share it rather than build one each.
 */
const PROSE_MAPS = new WeakMap<Record<string, PayloadElementEntry>, Map<string, Element>>();
function proseMapOf(entries: Record<string, PayloadElementEntry>): Map<string, Element> {
  let map = PROSE_MAPS.get(entries);
  if (!map) {
    map = new Map<string, Element>();
    for (const [id, entry] of Object.entries(entries)) map.set(id, { id, type: entry.type, name: entry.name } as Element);
    PROSE_MAPS.set(entries, map);
  }
  return map;
}

/** A payload card's or modal's drawn text: links by the page's included set, an undisclosed one as its label. */
function payloadDrawHtml(entries: Record<string, PayloadElementEntry>): (text: string) => string {
  return text => proseFragmentHtml(text, proseMapOf(entries), { unresolved: 'text' });
}

/**
 * Collection grid — identity mini-cards (avatar/icon + name + type label).
 * One DOM shape for both sources: world elements (builder) and payload
 * entries (preview/viewer); the resolver closure hides the difference.
 */
export function renderCollectionView(
  block: CollectionBlock,
  resolve: (id: string) => { name: string; type: string; image_url?: string } | null,
  opts: { editorHint?: boolean; onOpen?: (id: string) => void } = {},
): HTMLElement {
  const wrap = document.createElement('div');
  wrap.className = 'atlas-share-collection';
  const members = block.elementIds
    .map(id => ({ id, entry: resolve(id) }))
    .filter((m): m is { id: string; entry: NonNullable<ReturnType<typeof resolve>> } => m.entry !== null);
  if (members.length === 0) {
    // Editor guidance only in the builder. The payload path (preview +
    // viewer) renders blank, matching show's renderCollection — an
    // all-dangling published collection must not show editor copy to a
    // public visitor (preview ≡ served).
    if (opts.editorHint) {
      const none = document.createElement('p');
      none.className = 'atlas-share-hint';
      none.textContent = 'Empty collection. Add elements in the editor.';
      wrap.appendChild(none);
    }
    return wrap;
  }
  for (const { id, entry } of members) {
    const cell = document.createElement('div');
    cell.className = 'atlas-share-collection-cell';
    // A cell click opens the identity modal (same surface as pins) — the old
    // show-side anchor jump did nothing unless the member was ALSO carded,
    // which read as broken (Titus's smoke).
    if (opts.onOpen) {
      cell.classList.add('is-openable');
      cell.setAttribute('role', 'button');
      cell.tabIndex = 0;
      const open = (): void => opts.onOpen!(id);
      cell.addEventListener('click', open);
      cell.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); }
      });
    }
    if (entry.image_url && /^https?:\/\//i.test(entry.image_url)) {
      const img = document.createElement('img');
      img.className = 'atlas-share-collection-avatar';
      img.src = entry.image_url;
      img.alt = '';
      img.loading = 'lazy';
      img.addEventListener('error', () => {
        img.replaceWith(collectionIcon(entry.type));
      }, { once: true });
      cell.appendChild(img);
    } else {
      cell.appendChild(collectionIcon(entry.type));
    }
    // Name over type, in one column: beside each other the type label took a
    // fixed slice and cut most names short even at 1440 (#123).
    const text = document.createElement('span');
    text.className = 'atlas-share-collection-text';
    const name = document.createElement('span');
    name.className = 'atlas-share-collection-name';
    name.textContent = nameOrUnnamed(entry, { start: true });
    const type = document.createElement('span');
    type.className = 'atlas-share-collection-type';
    type.textContent = ELEMENT_LABELS[entry.type as keyof typeof ELEMENT_LABELS]?.singular ?? entry.type;
    text.append(name, type);
    cell.appendChild(text);
    wrap.appendChild(cell);
  }
  return wrap;
}

/**
 * Pin-click modal — a small element card overlay: image, identity, description,
 * then the remaining populated field rows (payload-entry form; relations
 * follow the disclosure rule). Self-contained lifecycle: overlay click / × /
 * Esc remove it. Mirrored in tools/show/render.ts.
 */
export function openPinModal(
  entry: PayloadElementEntry,
  entries: Record<string, PayloadElementEntry>,
): void {
  const overlay = document.createElement('div');
  overlay.className = 'atlas-share-pin-modal-overlay';
  const close = (): void => {
    document.removeEventListener('keydown', onKey);
    overlay.remove();
  };
  const onKey = (e: KeyboardEvent): void => {
    if (e.key === 'Escape') { e.stopPropagation(); close(); }
  };
  document.addEventListener('keydown', onKey);
  overlay.addEventListener('click', (e) => { if (e.target === overlay) close(); });

  const modal = document.createElement('div');
  modal.className = 'atlas-share-pin-modal';

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'atlas-share-pin-modal-close';
  closeBtn.title = 'Close';
  closeBtn.textContent = '×';
  closeBtn.addEventListener('click', close);
  modal.appendChild(closeBtn);

  if (entry.image_url) {
    const img = document.createElement('img');
    img.className = 'atlas-share-pin-modal-image';
    img.src = entry.image_url;
    img.alt = entry.name;
    img.addEventListener('error', () => img.remove(), { once: true });
    modal.appendChild(img);
  }

  const head = document.createElement('div');
  head.className = 'atlas-share-card-head';
  head.innerHTML = `
    <span class="material-symbols-outlined atlas-share-card-icon">${ELEMENT_ICONS[entry.type as keyof typeof ELEMENT_ICONS] ?? 'category'}</span>
    <span class="atlas-share-card-name">${escapeText(entry.name)}</span>
    <span class="atlas-share-card-type">${escapeText(ELEMENT_LABELS[entry.type as keyof typeof ELEMENT_LABELS]?.singular ?? entry.type)}</span>
  `;
  modal.appendChild(head);

  // The description draws as a card's does, its drawing the element's
  // content; one that draws no text (`-`, `---`) shows as written. The
  // modal sits on `body`, outside the page: its prose tokens are restated by
  // the dark-island re-pin (atlas.css).
  const drawHtml = payloadDrawHtml(entries);
  const description = entry.fields.description;
  if (typeof description === 'string' && description.trim().length > 0) {
    const desc = document.createElement('div');
    desc.className = 'atlas-share-pin-modal-desc atlas-writing-compiled-prose';
    const drawn = cardFieldPlace(entry.type, 'description', description, drawHtml);
    if (drawn && drawn.place !== 'text') desc.innerHTML = drawn.html;
    else desc.textContent = description;
    modal.appendChild(desc);
  }

  // A value of white space only is no field (the scrub can leave one).
  const rest = Object.keys(entry.fields).filter(f => f !== 'description' && !isBlankValue(entry.fields[f]));
  const fieldsWrap = buildCardFields(
    entry.type,
    rest,
    f => entry.fields[f],
    v => renderPayloadFieldValue(v, entries),
    drawHtml,
  );
  if (fieldsWrap) modal.appendChild(fieldsWrap);

  overlay.appendChild(modal);
  document.body.appendChild(overlay);
}

/**
 * Frozen-map view — image + %-positioned pin dots. Labels show by default
 * (`showLabels: false` → hover-only). Clicking a pin opens the element modal
 * when its entry resolves. One DOM shape for builder (live-frozen, entries
 * synthesized on the fly) and preview/viewer (payload entries). Returns an
 * honest hint when the block can't freeze (builder-only path — frozen nulls
 * never reach the payload).
 */
/**
 * Centroid of a zone's %-space points — where its always-on label sits.
 *
 * Deliberately the ARITHMETIC MEAN of the vertices, not the polygon area
 * centroid. For the shapes atlas produces (hand-traced regions, generally
 * convex-ish and evenly sampled) the two agree closely, and the mean cannot
 * fail: the area formula divides by signed area, which is ZERO for a
 * degenerate or self-intersecting trace and would place the label at NaN%.
 * A label slightly off-centre beats a label that vanishes.
 *
 * Kept local rather than imported from core: this module is store-free BY
 * CONTRACT because `tools/show` lifts it near-verbatim, and an import from
 * core/ would not travel with it.
 */
function centroidOf(points: Array<{ xPct: number; yPct: number }>): { xPct: number; yPct: number } {
  if (points.length === 0) return { xPct: 50, yPct: 50 };
  let sx = 0, sy = 0;
  for (const p of points) { sx += p.xPct; sy += p.yPct; }
  return { xPct: sx / points.length, yPct: sy / points.length };
}

/**
 * Where a zone's label may sit, in order: just inside its topmost vertex,
 * just inside its bottommost (each at the mean of that vertex's x and the
 * vertices' mean x), then the centroid. The centroid is where a zone's own
 * pin and its busiest places tend to be (the Treaty Neutral Zone's
 * label sat on Feltropolis), and a label along the top edge reads like a
 * region name on a printed map. The label pass takes the first clear one.
 * LIFTED BACK FROM SHOW (a327199), so the preview is the page. Kept
 * local for the same store-free lift contract as `centroidOf` above.
 */
function labelCandidatesOf(points: Array<{ xPct: number; yPct: number }>): Array<{ xPct: number; yPct: number }> {
  if (points.length === 0) return [{ xPct: 50, yPct: 50 }];
  const c = centroidOf(points);
  let top = points[0], bottom = points[0];
  for (const p of points) {
    if (p.yPct < top.yPct) top = p;
    if (p.yPct > bottom.yPct) bottom = p;
  }
  const clampY = (y: number): number => Math.min(Math.max(y, 3), 97);
  return [
    { xPct: (top.xPct + c.xPct) / 2, yPct: clampY(top.yPct + 2.5) },
    { xPct: (bottom.xPct + c.xPct) / 2, yPct: clampY(bottom.yPct - 2.5) },
    c,
  ];
}

/** Pin label sides, in order of preference: above (the CSS default), below, right, left. */
const PIN_LABEL_SIDES = ['', 'is-below', 'is-right', 'is-left'] as const;

/**
 * Keep a map's labels off the pins and off each other (Titus on
 * Moppetopia's space map: "labels not clash with pins and other labels").
 * Runs on the laid-out frame, so it measures real ink, not percentages.
 * Pins are labelled first (the first clear side, else the label shows only on
 * hover or focus); a zone label takes the first clear candidate, else it is
 * hidden and the zone keeps its name on hover (its SVG <title>).
 * LIFTED BACK FROM SHOW (render.ts `declutterMapLabels`, a327199).
 */
function declutterMapLabels(frame: HTMLElement): void {
  const pad = 2;
  const frameBox = frame.getBoundingClientRect();
  if (frameBox.width === 0) return;
  const dots = Array.from(frame.querySelectorAll<HTMLElement>('.atlas-share-map-pin'));
  const dotBoxes = dots.map(d => d.getBoundingClientRect());
  const placed: DOMRect[] = [];
  const hits = (r: DOMRect, ignore?: DOMRect): boolean =>
    r.left < frameBox.left || r.right > frameBox.right || r.top < frameBox.top || r.bottom > frameBox.bottom
    || placed.some(p => r.left < p.right + pad && r.right > p.left - pad && r.top < p.bottom + pad && r.bottom > p.top - pad)
    || dotBoxes.some(d => d !== ignore && r.left < d.right && r.right > d.left && r.top < d.bottom && r.bottom > d.top);
  dots.forEach((dot, i) => {
    const label = dot.querySelector<HTMLElement>('.atlas-share-map-pin-label.is-static');
    if (!label) return;
    let chosen: DOMRect | null = null;
    // Un-cull before measuring: a culled label is display:none and measures as
    // an empty box at 0,0, which would cull it again on every later pass.
    label.classList.remove('is-culled');
    for (const side of PIN_LABEL_SIDES) {
      label.classList.remove(...PIN_LABEL_SIDES.filter(Boolean));
      if (side) label.classList.add(side);
      const r = label.getBoundingClientRect();
      if (!hits(r, dotBoxes[i])) { chosen = r; break; }
    }
    if (!chosen) {
      // No clear side (a small screen): the label waits for hover or focus
      // rather than printing over another one.
      label.classList.remove(...PIN_LABEL_SIDES.filter(Boolean));
      label.classList.add('is-culled');
      return;
    }
    placed.push(chosen);
  });
  for (const el of Array.from(frame.querySelectorAll<HTMLElement>('.atlas-share-map-zone-label'))) {
    const cands = JSON.parse(el.dataset.candidates || '[]') as Array<{ xPct: number; yPct: number }>;
    el.hidden = false;
    let ok = false;
    for (const c of cands) {
      el.style.left = `${c.xPct}%`;
      el.style.top = `${c.yPct}%`;
      const r = el.getBoundingClientRect();
      if (!hits(r)) { placed.push(r); ok = true; break; }
    }
    if (!ok) el.hidden = true;
  }
}

export function renderMapView(
  frozen: PayloadMapBlock | null,
  getEntry: (id: string) => PayloadElementEntry | null,
  entriesForModal: Record<string, PayloadElementEntry>,
): HTMLElement {
  if (!frozen) {
    const hint = document.createElement('p');
    hint.className = 'atlas-share-hint atlas-share-map-unpublishable';
    hint.textContent = 'This map can\'t publish yet: it needs an Image URL, since a local image never '
      + 'leaves the world. Put the image online and set its URL in Configure map.';
    return hint;
  }
  const showLabels = frozen.showLabels !== false;
  const wrap = document.createElement('figure');
  wrap.className = 'atlas-share-map';
  const frame = document.createElement('div');
  frame.className = 'atlas-share-map-frame';
  const img = document.createElement('img');
  img.className = 'atlas-share-map-image';
  img.src = frozen.image_url;
  img.alt = frozen.title;
  img.loading = 'lazy';
  frame.appendChild(img);
  // Zone overlays under the pins: %-space SVG stretched over the
  // image; hover names via <title>, click-through when the zone element is
  // included (same rule as pins).
  if (frozen.zones && frozen.zones.length > 0) {
    const svgNS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(svgNS, 'svg');
    svg.setAttribute('class', 'atlas-share-map-zones');
    svg.setAttribute('viewBox', '0 0 100 100');
    svg.setAttribute('preserveAspectRatio', 'none');
    const zoneLabels: Array<{ name: string; cands: Array<{ xPct: number; yPct: number }> }> = [];
    const pinNames = new Set(frozen.pins.map(p => (p.name || '').trim().toLowerCase()).filter(Boolean));
    for (const zone of frozen.zones) {
      const isLine = zone.shape === 'line';
      const shapeEl = document.createElementNS(svgNS, isLine ? 'polyline' : 'polygon');
      shapeEl.setAttribute('points', zone.points.map(p => `${p.xPct},${p.yPct}`).join(' '));
      shapeEl.setAttribute('class', 'atlas-share-map-zone' + (isLine ? ' is-line' : ''));
      shapeEl.setAttribute('vector-effect', 'non-scaling-stroke');
      const title = document.createElementNS(svgNS, 'title');
      title.textContent = zone.name;
      shapeEl.appendChild(title);
      const entry = zone.ref ? getEntry(zone.ref) : null;
      if (entry) {
        shapeEl.classList.add('is-openable');
        shapeEl.setAttribute('role', 'button');
        shapeEl.setAttribute('tabindex', '0');
        const open = (): void => openPinModal(entry, entriesForModal);
        shapeEl.addEventListener('click', open);
        shapeEl.addEventListener('keydown', (e) => {
          if ((e as KeyboardEvent).key === 'Enter' || (e as KeyboardEvent).key === ' ') {
            e.preventDefault(); open();
          }
        });
      }
      svg.appendChild(shapeEl);

      // Always-on zone label (Titus). A published page is a read-only
      // artifact: in the app you can hover a zone or click it to learn what it
      // is, but a visitor to a page has no such affordance, so an unnamed
      // region is just a coloured smear. The name was already in the payload
      // and only reachable through the <title> hover.
      //
      // preserveAspectRatio="none" stretches this SVG's 0-100 box over the
      // image, so glyphs drawn inside it would be scaled non-uniformly. The
      // label is therefore positioned in %-space but rendered in SCREEN space
      // via a counter-scaled transform... which SVG cannot express here, so it
      // rides in a sibling HTML layer instead (below), where the font is
      // simply a font.
      // A pin of the same name already labels this place (Moppetopia's
      // space map: 'Snack Nebula' printed twice), so the zone stays unlabelled.
      // Placed at the first clear candidate by the label pass below.
      if (!pinNames.has((zone.name || '').trim().toLowerCase())) {
        zoneLabels.push({ name: zone.name, cands: labelCandidatesOf(zone.points) });
      }
    }
    frame.appendChild(svg);
    for (const zl of zoneLabels) {
      const el = document.createElement('span');
      el.className = 'atlas-share-map-zone-label';
      el.textContent = zl.name;
      el.style.left = `${zl.cands[0].xPct}%`;
      el.style.top = `${zl.cands[0].yPct}%`;
      el.dataset.candidates = JSON.stringify(zl.cands);
      frame.appendChild(el);
    }
  }
  for (const pin of frozen.pins) {
    const entry = pin.ref ? getEntry(pin.ref) : null;
    const dot = document.createElement('span');
    dot.className = 'atlas-share-map-pin' + (entry ? ' is-openable' : '');
    dot.style.left = `${pin.xPct}%`;
    dot.style.top = `${pin.yPct}%`;
    const label = document.createElement('span');
    label.className = 'atlas-share-map-pin-label' + (showLabels ? ' is-static' : '');
    label.textContent = pin.name;
    dot.appendChild(label);
    if (entry) {
      dot.setAttribute('role', 'button');
      dot.tabIndex = 0;
      const open = (): void => openPinModal(entry, entriesForModal);
      dot.addEventListener('click', open);
      dot.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); }
      });
    }
    frame.appendChild(dot);
  }
  wrap.appendChild(frame);
  // Labels are placed against real layout: once the image has its size, and
  // again whenever the frame is resized (one pass per animation frame).
  if (showLabels) {
    let queued = false;
    const run = (): void => {
      if (queued) return;
      queued = true;
      requestAnimationFrame(() => { queued = false; if (frame.isConnected) declutterMapLabels(frame); });
    };
    if (img.complete && img.naturalWidth > 0) run();
    else img.addEventListener('load', run, { once: true });
    if (typeof ResizeObserver !== 'undefined') new ResizeObserver(run).observe(frame);
  }
  const caption = document.createElement('figcaption');
  caption.className = 'atlas-share-map-caption';
  caption.textContent = frozen.title;
  wrap.appendChild(caption);
  return wrap;
}

function collectionIcon(type: string): HTMLElement {
  const icon = document.createElement('span');
  icon.className = 'material-symbols-outlined atlas-share-collection-icon';
  icon.textContent = ELEMENT_ICONS[type as keyof typeof ELEMENT_ICONS] ?? 'category';
  return icon;
}

/** World-backed resolver for the builder's collection rendering. */
function worldResolver(elements: Map<string, Element>) {
  return (id: string) => {
    const el = elements.get(id);
    if (!el) return null;
    const raw = (el as Record<string, unknown>).image_url;
    return {
      name: nameOrUnnamed(el, { start: true }),
      type: el.type,
      image_url: typeof raw === 'string' && raw.trim() ? raw.trim() : undefined,
    };
  };
}

/** Render one block in display form (no edit affordances). */
export function renderBlockView(block: PageBlock, elements: Map<string, Element>): HTMLElement {
  switch (block.kind) {
    case 'heading': {
      const h = document.createElement(block.level === 2 ? 'h3' : 'h2');
      h.className = 'atlas-share-block-heading';
      h.textContent = block.text;
      return h;
    }
    case 'prose':
      // A block saved before 1.125.34 reads as its sidecar written now (`storyForReaders`).
      return renderProseFragment(storyForReaders(block.markdown, block.richtextJson), elements);
    case 'element-card':
      return renderElementCard(block, elements);
    case 'collection':
      return renderCollectionView(block, worldResolver(elements), { editorHint: true });
    case 'map': {
      // Builder context: freeze live (every world element counts as
      // "included" so pins open in the builder; the PAYLOAD freeze applies
      // the real disclosure rule). Modal entries: identity map for chip
      // resolution + a PAYLOAD-TRUE projection for the clicked pin's element
      // — identity + description by default, full profile only for pins
      // opted in via fullPinIds (B6), its text scrubbed as the payload's is
      // (every link to an element as its label), so the modal matches the
      // served page. The builder's own cards are the author's view instead:
      // their drawn text chips every link of the world (`renderElementCard`).
      const allIds = new Set(elements.keys());
      const identityEntries: Record<string, PayloadElementEntry> = {};
      for (const el of elements.values()) {
        identityEntries[el.id] = { name: nameOrUnnamed(el, { start: true }), type: el.type, fields: {} };
      }
      const fullElementIds = new Set(
        (block.fullPinIds ?? [])
          .map(pid => (elements.get(pid) as Record<string, unknown> | undefined)?.element_id)
          .filter((v): v is string => typeof v === 'string'),
      );
      return renderMapView(
        freezeMapBlock(block, elements, allIds),
        (id) => {
          const el = elements.get(id);
          if (!el) return null;
          const fields = fullElementIds.has(id) ? populatedFieldNames(el) : ['description'];
          return projectElementEntry(el, elements, allIds, fields, true);
        },
        identityEntries,
      );
    }
    case 'circle':
      // Builder context: compile LIVE from world data, render through the
      // same view the payload path uses (chips resolve against the world).
      return renderCircleView(
        freezeCircleBlock(block, [...elements.values()], elements),
        elements,
        { unresolved: 'chip' },
      );
    case 'chart': {
      // Builder context: freeze LIVE from the saved charts + world elements,
      // render through the same static view the payload path uses.
      const frozen = freezeChartBlock(
        block.chartId, block.id, builderCharts, [...elements.values()], new Set(elements.keys()),
      );
      if (!frozen) {
        const miss = document.createElement('div');
        miss.className = 'atlas-share-hint';
        miss.textContent = 'Chart not found; it may have been deleted';
        return miss;
      }
      return renderChartView(frozen);
    }
  }
}

/**
 * Shared circle-knowledge view — head (knower + count) + held entries with
 * full texts. One DOM shape for both sources: live compilation (builder) and
 * the frozen payload (preview/viewer).
 */
function renderCircleView(
  frozen: PayloadCircleBlock,
  proseElements: Map<string, Element>,
  proseOpts: ProseRenderOptions,
): HTMLElement {
  const wrap = document.createElement('div');
  wrap.className = 'atlas-share-circle';

  const head = document.createElement('div');
  head.className = 'atlas-share-circle-head';
  head.innerHTML = `
    <span class="material-symbols-outlined">${frozen.knowerType === 'collective' ? 'groups' : 'person'}</span>
    <span class="atlas-share-circle-name">${escapeText(frozen.title)}</span>
    <span class="atlas-share-circle-tag">${frozen.entries.length === 1 ? '1 entry' : `${frozen.entries.length} entries`} of knowledge</span>
  `;
  wrap.appendChild(head);

  if (frozen.entries.length === 0) {
    const none = document.createElement('p');
    none.className = 'atlas-share-hint';
    none.textContent = 'Holds no knowledge yet.';
    wrap.appendChild(none);
    return wrap;
  }

  for (const entry of frozen.entries) {
    const card = document.createElement('div');
    card.className = 'atlas-share-circle-entry';
    const title = document.createElement('div');
    title.className = 'atlas-share-circle-entry-title';
    title.textContent = entry.title;
    card.appendChild(title);
    if (entry.markdown.trim().length > 0) {
      card.appendChild(renderProseFragment(entry.markdown, proseElements, proseOpts));
    }
    wrap.appendChild(card);
  }
  return wrap;
}

export interface PageViewOptions {
  title: string;
  blocks: readonly PageBlock[];
  elements: Map<string, Element>;
}

/**
 * Render the whole page from WORLD data — the builder's static rendering.
 * For the visitor view, use `renderPayloadPage` (disclosure-true).
 */
export function renderPageView(opts: PageViewOptions): HTMLElement {
  const view = document.createElement('article');
  view.className = 'atlas-share-page-view';
  const title = document.createElement('h1');
  title.className = 'atlas-share-page-view-title';
  title.textContent = opts.title;
  view.appendChild(title);
  for (const block of opts.blocks) {
    const node = renderBlockView(block, opts.elements);
    node.classList.add('atlas-share-page-view-block');
    view.appendChild(node);
  }
  if (opts.blocks.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'atlas-share-hint';
    empty.textContent = 'This page has no content yet.';
    view.appendChild(empty);
  }
  return view;
}

// ===========================================================================
// PAYLOAD-BACKED rendering — the visitor preview + the viewer tool's path.
// Input is a §5 publish payload; nothing here touches world data.
// ===========================================================================

/** Is this field value a relation-token array (projected at publish time)? */
function isTokenArray(value: unknown): value is RelationToken[] {
  return Array.isArray(value) && value.length > 0
    && value.every(v => v && typeof v === 'object' && typeof (v as RelationToken).text === 'string');
}

/**
 * Render one projected field value. Token arrays follow the disclosure rule:
 * a token WITH `ref` renders as a chip (target is included — linkable in the
 * viewer); a token WITHOUT `ref` renders as plain text (not disclosed).
 * Raw values render as text.
 */
function renderPayloadFieldValue(
  value: unknown,
  entries: Record<string, PayloadElementEntry>,
): HTMLElement {
  const wrap = document.createElement('div');
  wrap.className = 'atlas-share-card-field-value';
  if (isTokenArray(value)) {
    for (const token of value) {
      if (token.ref && entries[token.ref]) {
        const target = entries[token.ref];
        const chip = document.createElement('span');
        chip.className = 'atlas-share-card-chip';
        chip.dataset.ref = token.ref;
        chip.innerHTML = `<span class="material-symbols-outlined">${ELEMENT_ICONS[target.type as keyof typeof ELEMENT_ICONS] ?? 'category'}</span>${escapeText(token.text)}`;
        wrap.appendChild(chip);
      } else {
        const span = document.createElement('span');
        span.textContent = token.text;
        wrap.appendChild(span);
      }
    }
    return wrap;
  }
  if (typeof value === 'string') {
    // A field's text as written: an undrawn field (a custom one, `supertype`) is not Markdown, so a typed `\\` or
    // `\[` stays (1.125.34's code gate S1). A drawn field's text draws in `buildCardFields`, by `cardFieldPlace`.
    wrap.textContent = value;
    return wrap;
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    wrap.textContent = String(value);
    return wrap;
  }
  if (Array.isArray(value)) {
    wrap.textContent = value.filter(v => typeof v === 'string').join(', ');
    return wrap;
  }
  return wrap;
}

/** Render an element-card block from a payload entry. */
export function renderPayloadCard(
  block: ElementCardBlock,
  entries: Record<string, PayloadElementEntry>,
): HTMLElement {
  const card = document.createElement('div');
  card.className = `atlas-share-card is-${block.variant}`;
  const entry = entries[block.elementId];

  if (!entry) {
    // B3 (2026-07-03): a dangling card is author information, not visitor
    // content — the published page (and the preview, which must match it)
    // renders NOTHING. The author still sees the block in the builder's
    // edit rows.
    card.classList.add('is-missing');
    card.hidden = true;
    return card;
  }

  const head = document.createElement('div');
  head.className = 'atlas-share-card-head';
  head.innerHTML = `
    <span class="material-symbols-outlined atlas-share-card-icon">${ELEMENT_ICONS[entry.type as keyof typeof ELEMENT_ICONS] ?? 'category'}</span>
    <span class="atlas-share-card-name">${escapeText(entry.name)}</span>
    <span class="atlas-share-card-type">${escapeText(ELEMENT_LABELS[entry.type as keyof typeof ELEMENT_LABELS]?.singular ?? entry.type)}</span>
  `;
  card.appendChild(head);

  // Image per showImage (default on; absent on old payloads = on): banner on
  // full, head avatar on compact. The builder only ships image_url when some
  // card wants it, so this stays payload-true.
  if (block.showImage !== false && entry.image_url) {
    if (block.variant === 'full') {
      const img = document.createElement('img');
      img.className = 'atlas-share-card-image';
      img.src = entry.image_url;
      img.alt = entry.name;
      img.loading = 'lazy';
      card.appendChild(img);
    } else {
      swapIconForAvatar(head, entry.image_url);
    }
  }

  if (block.variant === 'full') {
    const fieldNames = block.fields.filter(f => isPopulated(entry.fields[f]) || isTokenArray(entry.fields[f]));
    const fieldsWrap = buildCardFields(
      entry.type,
      fieldNames,
      f => entry.fields[f],
      v => renderPayloadFieldValue(v, entries),
      payloadDrawHtml(entries),
    );
    if (fieldsWrap) card.appendChild(fieldsWrap);
  }

  return card;
}

/**
 * Apply validated theme tokens to a rendered page article: CSS vars + data
 * attributes (atlas.css / show styles key off them) + the cover banner.
 * Theme values are already allowlist-validated (parsePageTheme) — nothing
 * here interpolates free text into styles. Mirrored in tools/show/render.ts.
 */
export function applyPageTheme(view: HTMLElement, theme: PageTheme): void {
  if (theme.accent) view.style.setProperty('--page-accent', theme.accent);
  const pair = PAGE_THEME_FONTS.find(f => f.key === theme.font);
  if (pair) {
    view.style.setProperty('--page-font-heading', pair.heading);
    view.style.setProperty('--page-font-body', pair.body);
  }
  view.dataset.mode = theme.mode ?? 'dark';
  view.dataset.density = theme.density ?? 'cozy';
  view.dataset.width = theme.width ?? 'regular';
  if (theme.cover) {
    const cover = document.createElement('div');
    cover.className = 'atlas-share-page-cover';
    const img = document.createElement('img');
    img.src = theme.cover;
    img.alt = '';
    img.loading = 'lazy';
    img.addEventListener('error', () => cover.remove(), { once: true });
    cover.appendChild(img);
    view.prepend(cover);
  }
}

/**
 * Render a full page from a §5 publish payload — title + block stack,
 * disclosure-true. This IS the visitor preview, and (re-hosted) the viewer
 * tool's render path: what this shows is exactly what a link-holder gets.
 */
export function renderPayloadPage(payload: PagePayload): HTMLElement {
  // Minimal pseudo-elements for prose ow:// name resolution — membership in
  // this map is exactly the payload's included set, so the prose renderer's
  // 'text' mode implements the §5.1 rule (included → chip, else plain text).
  // The page's cards and modals read the same map (`proseMapOf`).
  const proseMap = proseMapOf(payload.elements);

  const view = document.createElement('article');
  view.className = 'atlas-share-page-view';
  const title = document.createElement('h1');
  title.className = 'atlas-share-page-view-title';
  title.textContent = payload.title;
  view.appendChild(title);
  applyPageTheme(view, payload.theme ?? {});

  for (const block of payload.blocks) {
    let node: HTMLElement;
    switch (block.kind) {
      case 'heading': {
        node = document.createElement(block.level === 2 ? 'h3' : 'h2');
        node.className = 'atlas-share-block-heading';
        node.textContent = block.text;
        break;
      }
      case 'prose':
        node = renderProseFragment(block.markdown, proseMap, { unresolved: 'text' });
        break;
      case 'element-card':
        node = renderPayloadCard(block, payload.elements);
        break;
      case 'collection':
        node = renderCollectionView(block, (id) => payload.elements[id] ?? null, {
          onOpen: (id) => {
            const entry = payload.elements[id];
            if (entry) openPinModal(entry, payload.elements);
          },
        });
        break;
      case 'map':
        node = renderMapView(block, (id) => payload.elements[id] ?? null, payload.elements);
        break;
      case 'circle':
        // Frozen at publish; entry prose follows the same disclosure rule.
        node = renderCircleView(block, proseMap, { unresolved: 'text' });
        break;
      case 'chart':
        // Pre-frozen in the payload — render the snapshot directly.
        node = renderChartView(block);
        break;
    }
    node.classList.add('atlas-share-page-view-block');
    view.appendChild(node);
  }

  if (payload.blocks.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'atlas-share-hint';
    empty.textContent = 'This page has no content yet.';
    view.appendChild(empty);
  }
  return view;
}
