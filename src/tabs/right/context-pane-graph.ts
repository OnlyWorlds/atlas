/**
 * Force-directed graph for the context pane.
 *
 * Adapted from `tools/cos-browser/src/modes/browse/graph-view.ts`. Same shape:
 *   - Synchronous run-to-stable physics sim (no live animation churn)
 *   - DOM nodes for click + hover; canvas for edges
 *   - Center node = subject; cast (direct neighbors) = filled cyan;
 *     adjacent (1-hop) = outlined
 *
 * Subject can be any element: narrative (writing mode), character / location /
 * etc. (element mode). Tier-aware density rules apply only when the subject
 * is a narrative with a configured tier; non-narratives always get full
 * adjacency (cap 12).
 *
 * Capabilities:
 *   - **Click to recenter** — clicking any non-center node re-runs the sim
 *     with that element as the new center. A "← back to {subject}" pill
 *     appears; clicking it restores the original subject-centered view.
 *   - **Ctrl/Cmd+click** — navigates the middle pane to that element (URL
 *     changes; whole context pane re-renders with new subject).
 *   - **Hover fade** — hovering a node fades non-edge-sharing nodes.
 *   - **Resize handling** — ResizeObserver re-projects layout to the new host
 *     dimensions without re-running the sim.
 *
 * Tier-aware density (narrative subjects only):
 *   - Scene (l3) / Draft (l4): show cast + 1-hop adjacency, cap 12
 *   - Chapter (l2): show only direct cast, cap 6
 *   - Book (l1): show only direct cast, cap 4
 */

import { excerpt } from '../../core/excerpt';
import { getState } from '../../core/state';
import type { Element, ElementType, Marker, Pin } from '../../core/types';
import { ELEMENT_ICONS, ELEMENT_TYPE_COLORS } from '../../core/constants';
import { navigate, elementHash } from '../../core/router';
import { getTierForNarrative } from '../../middle/writing-helpers';
import { escapeText } from '../../core/dom-utils';
import { markEscapeOwned } from '../../core/escape-mark';
import { labelCoversDisc, headBox, placeGraphLabels, placeLineHead, placeLineWords, GRAPH_LABEL_SIDES, type GraphLabelItem, type LineWordItem } from './graph-labels';
import { drawTieHead, drawTieWords } from './graph-tie-words';
import { pageLore } from '../../core/parlor-room';
import { proposedMarkOf, proposedTitle, proposedWord } from '../../core/review-mark';
import { hiddenMarkLine } from '../../core/hidden-mark';
import type { LensPicture } from '../../core/web-lens';
import { readerEdgesOf, spatialMapOf, spatialOtherOf, textLinksOf, tiesByText } from '../../core/world-links';
import { missingLabel, missingWords, nameOrUnnamed } from '../../core/type-words';
import { headOf, nameWithin, pairKey, plainTiesOf, tiesByPair, type PlainTie } from '../../core/plain-tie';

export interface GraphHandle {
  /** Visually emphasize a node (or clear highlight when id is null). */
  highlight(elementId: string | null): void;
  /**
   * Pop one entry off the recent-centers stack. Returns true if a pop
   * happened (graph navigated back to a previous center). Returns false
   * when already at the subject (no-op). Consumed by the orchestrator's
   * mouse-back-button handler.
   */
  goBack(): boolean;
  /**
   * The world changed under this page: draw what is on the screen anew only where it shows something else now, round
   * whomever the person has pressed on to, their zoom and the crumbs kept. False where the picture has to be mounted
   * again (a lens, a plain tie's web, another subject).
   */
  refresh(subject: Element): boolean;
  /**
   * Update the set of element types to hide from the graph. Re-renders in
   * place; breadcrumb stack is preserved.
   */
  setHiddenTypes(hidden: ReadonlySet<ElementType>): void;
  /**
   * Set hop depth (1 = direct cast only; 2, 3, 4 = include successive
   * outward rings). `undefined` means "tier-derived" — for narrative
   * subjects scene/draft yields 2, chapter/book yields 1; for non-narrative
   * subjects yields 2.
   */
  setHopDepth(depth: HopDepth | undefined): void;
  /**
   * Update the lock-layout flag. Does NOT trigger a re-render — only affects
   * subsequent setHiddenTypes calls. When true, filter changes hide nodes
   * via CSS without re-running the sim. When false, filter changes re-run
   * the full sim (legacy default).
   */
  setLockLayout(locked: boolean): void;
  /**
   * Toggle per-type edge coloring. Re-renders edges only — no sim re-run,
   * no DOM swap, just a canvas redraw.
   */
  setEdgeColor(on: boolean): void;
  /**
   * Types present in the current candidate set (cast + adjacent, BEFORE
   * applying hiddenTypes filter). Toolbar reads this to decide which type
   * chips to render — chips persist even when their type is filtered out so
   * the user can re-enable them.
   */
  getPresentTypes(): ReadonlySet<ElementType>;
  /** Tear down listeners, canvas, DOM. */
  destroy(): void;
}

export interface GraphOpts {
  host: HTMLElement;
  /** The subject element — defines the "home" view of the graph. */
  subject: Element;
  /** Selection event consumed by lists + preview slide-in. */
  onSelect: (elementId: string | null) => void;
  /** Initial set of types to hide. Defaults to none. */
  hiddenTypes?: ReadonlySet<ElementType>;
  /** Initial hop depth. undefined = tier-derived. */
  hopDepth?: HopDepth;
  /**
   * If true, filter changes preserve the existing layout (hide via CSS, no
   * sim re-run). If false/absent (default), filter changes trigger a full
   * re-render with sim — surviving nodes redistribute over the canvas.
   */
  lockLayout?: boolean;
  /** Initial edge-coloring flag. Defaults to false (neutral cyan edges). */
  edgeColor?: boolean;
  /**
   * Fires after each render with the present-types set (pre-filter). Toolbar
   * uses this to update its chip list dynamically as the user recenters.
   */
  onRender?: (presentTypes: ReadonlySet<ElementType>) => void;
  /**
   * A press on the centre node. Given, it replaces the centre's select (Home's
   * picture opens the Web on the centre, #840's C3); absent, the Web's own.
   */
  onCenterPress?: (elementId: string) => void;
  /** Told whose web is drawn, at every draw: the subject, or whoever was pressed. */
  onCenter?: (elementId: string) => void;
  /** On a phone, pixels above and below the circles that stay free for the trail and the legend (Home's picture). */
  strips?: { top: number; bottom: number };
  /** False: the wheel scrolls the page instead of zooming (Home's picture). Default true. */
  wheelZoom?: boolean;
  /** Ring one's cap, in place of RING_CAPS[1] (Home's picture draws a dozen). */
  ringCap?: number;
  /** False: no node menu, the browser's own menu shows. Default true. */
  contextMenu?: boolean;
  /**
   * The Web through a lens (#841): the lens's own picture instead of the hop
   * rings. Its nodes are exactly what the lens kept (the first LENS_DRAW_MAX),
   * its anchors seeded at the middle; a press selects and never recentres, and
   * the hop depth, the type filters and back are inert. `line` is said under it.
   */
  lens?: { picture: LensPicture; line: string; title?: string };
}

const PARAMS = {
  k_r: 14000,
  k_a: 0.10,
  k_g: 0.012,
  rest: 150,
  damping: 0.85,
  iters: 500,
  collisionPasses: 16,
  collisionMinDist: 64,
  maxStep: 20,
  /**
   * Hemisphere bias for ring 1: a constant downward push on backlink
   * nodes and an equal upward push on the subject's own links, so the two
   * halves of the ring settle above and below the center. Against the k_g
   * spring the equilibrium offset is k_h / k_g, about 75px, which reads as
   * "linked from below" without pinning anything to a fixed slot.
   */
  k_h: 0.9,
};

const NODE_DIAMETER = 36;

/**
 * The center node renders larger (CSS .is-center). The diameter used here
 * MUST match the CSS width/height or the node will sit off-center relative
 * to where the edges meet. Whenever you change one, change the other.
 */
const CENTER_NODE_DIAMETER = 44;

/** Hop depth — number of rings outward from the subject. */
export type HopDepth = 1 | 2 | 3 | 4;

/**
 * Per-ring cap. Tighter caps for outer rings keep dense worlds visually
 * digestible. Tier-density may shrink ring 2 further (see RING2_CAP_CHAPTER /
 * _BOOK). Ring 1 was once uncapped: a Map's backlinks are
 * every pin and marker on it, and the sim is O(iters x n^2), so a Sikelia map
 * stalled the tab. Ring 1 now keeps its RING_CAPS[1] most linked in the whole
 * world; the legend says how many were left out, and a press on it names them.
 */
const RING_CAPS: Record<1 | 2 | 3 | 4, number> = { 1: 60, 2: 12, 3: 8, 4: 6 };
/** How many left-out names the legend's list draws before a press asks for the rest. */
const LEFT_OUT_FIRST = 200;
/**
 * A web of at most this many has room for every word on its lines: one that finds no clear place gets a line this
 * much longer, in sim units, up to so many times. In a larger one words may wait for one of their two to be asked.
 */
const SMALL_WEB = 8;
const LONGER = 45;
const LONGER_MOST = 6;
const RING2_CAP_CHAPTER = 6;
const RING2_CAP_BOOK = 4;

/**
 * Layout memo. The context tab remounts the graph on every
 * elements swap (each edit, each autosave), and the sim is deterministic in
 * its inputs, so a node + edge set already laid out reuses its positions.
 * Module-level so it survives the remount; a few entries cover recenters.
 */
const LAYOUT_MEMO_MAX = 8;
const layoutMemo = new Map<string, Array<[number, number]>>();
let simRuns = 0;
/** Test seam: how many times the physics sim has actually run. */
export function contextGraphSimRuns(): number { return simRuns; }
let lastLayout: Array<{ id: string; x: number; y: number; isCenter: boolean }> = [];
/** Test seam: the last laid-out nodes, in sim units (the center at 0,0). */
export function contextGraphLastLayout(): ReadonlyArray<{ id: string; x: number; y: number; isCenter: boolean }> { return lastLayout; }
/** Test seam: the sim's collision distance and the center label slot it keeps clear. */
export function contextGraphLayoutRules(centerName: string): { minDist: number; slot: { halfW: number; top: number; bottom: number } } {
  return { minDist: PARAMS.collisionMinDist, slot: centerLabelSlotFor(centerName) };
}
/** Test seam: forget memoised layouts. */
export function clearContextGraphLayoutMemo(): void { layoutMemo.clear(); }
let liveGraphs = 0;
/** Test seam: graphs mounted and not yet destroyed (a rebuild must destroy the one it replaces). */
export function contextGraphLiveCount(): number { return liveGraphs; }

function diameterFor(n: { isCenter: boolean }): number {
  return n.isCenter ? CENTER_NODE_DIAMETER : NODE_DIAMETER;
}

interface SimNode {
  id: string;
  el: Element | null;
  x: number;
  y: number;
  vx: number;
  vy: number;
  isCenter: boolean;
  isCast: boolean;
  /**
   * Ring-1 node that links TO the center without the center linking back.
   * Rendered muted with an arrow into the center; seeded and biased
   * into the lower hemisphere. A mutual link is cast, never backlink.
   */
  isBacklink: boolean;
}

interface SimEdge {
  /** The element whose field carries the link. */
  fromId: string;
  /** The element it points at. */
  toId: string;
  /** True when the reverse link also exists (drawn as a plain line). */
  mutual: boolean;
  /** Drawn for a plain tie alone: no link of either end's own joins the two. */
  tieOnly?: boolean;
  /** Drawn for a link written into a text alone: a dotted line. */
  written?: boolean;
  /** How much longer than any other line this one settles, for the words on it. */
  longer?: number;
}

/**
 * The Web reads its links through the SDK's one graph reader (`worldGraph`, the lens profile's graph
 * section): each schema link field typed to its target, and the extension links a profile declares
 * (`x_lens_leads_to`, `x_spine_depends_on`). A value in any other key is no link, however much it looks
 * like an id: Atlas's own page and suggestion fields, an import's `x_` reference. A link to an element of
 * another type than its field's target draws nothing.
 *
 * What stays Atlas's drawing, over the reader's links (named 2026-11-01, when the Web moved onto the reader):
 *   1. Proposed and hidden elements are drawn and marked: Atlas is the keeper's copy (`paint`'s marks).
 *   2. One line per pair, `mutual` when both ends hold the link; a link to itself draws nothing.
 *   3. Map space is read as what it joins (conv. 138, `buildWebLinks`): a pin joins its map to its element,
 *      a marker its map to its zone, read through the shared spelling helpers of core/world-links.ts.
 *   4. The reading aids are drawn where the page shows them (`pageLore`: an aid's own page, or the aids
 *      shown in this world). The reader brings the aids back with its `readingAids` flag (serial 104), so an
 *      aid's links are read by the reader's rule like any other.
 *   5. The writing tree is not drawn: `parent_narrative` is the sidebar's, and a chapter's web with every
 *      scene in its first ring would crowd out the cast it exists to show (`WEB_UNDRAWN_FIELDS`).
 *   6. A plain tie (`core/plain-tie.ts`: a Relation that says one word about two Characters) is a line between
 *      the two with its word on it, never a dot; on its own page the web is that of the one it is said of, with
 *      its word marked.
 *   7. A link written into a text, where nothing else joins the two, is a dotted line, as on Home's picture
 *      (`textLinksOf`). It brings somebody into the first ring and never into one further out: in a world of wiki
 *      pages everything names everything. Under the cap a link of a field comes first.
 */
/** Link fields the reader reads and the Web leaves undrawn (choice 5). */
const WEB_UNDRAWN_FIELDS: ReadonlySet<string> = new Set(['parent_narrative']);

type ReaderLinks = Map<string, string[]>;
/** Per elements array, beside the one reading it derives from (`readerEdgesOf`, core/world-links.ts). */
const readerLinksMemo = new WeakMap<readonly Element[], ReaderLinks>();

/**
 * Every element's outgoing links as the Web draws them: the reader's (`readerEdgesOf`, one reading per
 * elements array shared with the references, Home and the writing pane), less the undrawn fields, each
 * target once, in the reader's order. The caller's array (`pageLore`) alone decides who is in the world.
 */
export function readerLinksOf(elements: readonly Element[]): ReaderLinks {
  const memo = readerLinksMemo.get(elements);
  if (memo) return memo;
  const out: ReaderLinks = new Map();
  for (const [source, links] of readerEdgesOf(elements)) {
    for (const l of links) {
      if (WEB_UNDRAWN_FIELDS.has(l.field)) continue;
      let list = out.get(source);
      if (!list) { list = []; out.set(source, list); }
      if (!list.includes(l.target)) list.push(l.target);
    }
  }
  readerLinksMemo.set(elements, out);
  return out;
}

/**
 * Reverse adjacency for a world: for every element id, the ids of elements
 * whose link fields point at it, from the same reader the Web draws with.
 */
export function buildReverseIndex(elements: readonly Element[]): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  for (const [source, targets] of readerLinksOf(elements)) {
    for (const target of targets) {
      let set = out.get(target);
      if (!set) { set = new Set(); out.set(target, set); }
      set.add(source);
    }
  }
  return out;
}

/**
 * The web's links, with pins and markers read as what they join (#185,
 * conv. 138). A pin joins a map to the place it marks and a marker joins a map
 * to its zone, so neither is drawn as a node of its own: each becomes a
 * two-way link between its two ends, and a zone's markers become ONE link. The
 * Space Map's web at depth 2 was 73 nodes, 67 of them pins and markers. A pin
 * or marker missing either end links nothing (the lists under the web still
 * name it), and a link INTO a pin or marker is dropped. The center keeps its
 * own links when it is a pin or marker itself. Pure; built once per render.
 */
export interface WebLinks {
  /** id → ids it links to. */
  out: Map<string, Set<string>>;
  /** id → ids that link to it. */
  inc: Map<string, Set<string>>;
  /** `${mapId}|${zoneId}` → how many markers draw that zone on that map. */
  markerCounts: Map<string, number>;
  /** The plain ties drawn as lines, by the two they join (`pairKey`), in the order they were made. */
  ties: Map<string, PlainTie[]>;
  /** The pairs nothing but their ties joins. */
  tieOnly: Set<string>;
  /** The pairs of the centre that nothing but a text joins, whose text it is first. They stand in `out` and `inc` too. */
  written: Map<string, readonly [from: string, to: string]>;
}

const NO_LINKS: ReadonlySet<string> = new Set();

function isSpatial(el: Element | undefined): boolean {
  return el?.type === 'pin' || el?.type === 'marker';
}

/**
 * The Web's first ring around a centre: what it links to (cast, first) and what links to it
 * (back, less the cast), each in the links' own order. The Web builds its ring one from this, and
 * so do the guide's reward and Home's picture (`webRingOne`), so the three never
 * count apart but in this: Home's picture chooses its centre by links of a field alone.
 */
export function ringOneOf(links: WebLinks, centerId: string): { cast: string[]; back: string[] } {
  const cast = Array.from(links.out.get(centerId) ?? NO_LINKS);
  const castSet = new Set(cast);
  const back = Array.from(links.inc.get(centerId) ?? []).filter(id => !castSet.has(id));
  return { cast, back };
}

/**
 * What the Web draws around an element at depth 1, before its cap: ring one as the Web reads the
 * element's world (`pageLore`: the room by its switch, the reading aids out), less the types the
 * world's Web has switched off. `links` may be handed in when one build serves several centres.
 */
export function webRingOne(anchor: Element, hidden: ReadonlySet<string> = new Set(), links?: WebLinks): string[] {
  const built = links ?? buildWebLinks(pageLore(anchor), anchor.id, !hidden.has('relation'));
  const { cast, back } = ringOneOf(built, anchor.id);
  const byId = new Map(pageLore(anchor).map(e => [e.id, e] as const));
  return [...cast, ...back].filter(id => { const t = byId.get(id)?.type; return !!t && !hidden.has(t); });
}

/** `open`: the tie whose page this web is on, a line whatever is switched off. `tiesAsLines`: false where the Web has Relations switched off: a plain tie is then a Relation like any other, and hidden with them. */
export function buildWebLinks(elements: readonly Element[], centerId: string, tiesAsLines = true, open: string | null = null): WebLinks {
  const byId = new Map<string, Element>();
  for (const e of elements) byId.set(e.id, e);
  const out = new Map<string, Set<string>>();
  const inc = new Map<string, Set<string>>();
  const markerCounts = new Map<string, number>();
  const add = (from: string, to: string): void => {
    if (from === to) return;
    let o = out.get(from);
    if (!o) { o = new Set(); out.set(from, o); }
    o.add(to);
    let i = inc.get(to);
    if (!i) { i = new Set(); inc.set(to, i); }
    i.add(from);
  };
  const reader = readerLinksOf(elements);
  const lines = tiesAsLines || open ? plainTiesOf(elements).filter(t => t.id !== centerId && (tiesAsLines || t.id === open)) : [];
  const asLine = new Set(lines.map(t => t.id));
  for (const el of elements) {
    if (asLine.has(el.id)) continue;
    if (isSpatial(el)) {
      // Map space as what it joins (drawing choice 3). Both spellings of the map and zone links are read
      // (`map_id` in memory, `map` as the standard writes it).
      const mapId = spatialMapOf(el);
      const otherId = spatialOtherOf(el);
      const map = mapId ? byId.get(mapId) : undefined;
      const other = otherId ? byId.get(otherId) : undefined;
      const usable = (x: Element | undefined): x is Element => !!x && !isSpatial(x) && x.id !== el.id;
      if (el.id === centerId) {
        // The center keeps what it joins as its own links.
        if (usable(map)) add(el.id, map.id);
        if (usable(other)) add(el.id, other.id);
        continue;
      }
      if (!usable(map) || !usable(other) || map.id === other.id) continue;
      add(map.id, other.id);
      add(other.id, map.id);
      if (el.type === 'marker') {
        const key = `${map.id}|${other.id}`;
        markerCounts.set(key, (markerCounts.get(key) ?? 0) + 1);
      }
      continue;
    }
    for (const t of reader.get(el.id) ?? []) {
      const target = byId.get(t);
      if (!target || (isSpatial(target) && t !== centerId)) continue;
      add(el.id, t);
    }
  }
  // After every link of the ends' own: a pair one of them joins already keeps that link's direction.
  const ties = tiesByPair(lines);
  const tieOnly = new Set<string>();
  for (const [key, [{ a, b }]] of ties) {
    if (out.get(a)?.has(b) || out.get(b)?.has(a)) continue;
    tieOnly.add(key);
    add(a, b);
    add(b, a);
  }
  // Of the centre alone: in a world of wiki pages everybody's would be hundreds of thousands, read at every draw.
  const written = new Map<string, readonly [string, string]>();
  const centre = byId.get(centerId);
  if (centre && tiesByText(centre)) {
    const join = (from: string, to: string, other: string): void => {
      const key = pairKey(from, to), el = byId.get(other);
      if (el && tiesByText(el) && !written.has(key) && !out.get(from)?.has(to) && !out.get(to)?.has(from)) written.set(key, [from, to]);
    };
    const texts = textLinksOf(elements);
    for (const to of texts.get(centerId) ?? NO_LINKS) join(centerId, to, to);
    for (const [from, targets] of texts) if (targets.has(centerId)) join(from, centerId, from);
    for (const [from, to] of written.values()) add(from, to);
  }
  return { out, inc, markerCounts, ties, tieOnly, written };
}

export function mountContextGraph(opts: GraphOpts): GraphHandle {
  const { host, onSelect, onRender } = opts;
  // A plain tie's own web is that of the one its word is said of, with the line to the other and that word marked:
  // two people and what joins them, never a dot for what they'd draw as a line.
  const world = pageLore(opts.subject);
  const openTie = opts.lens || opts.subject.type !== 'relation' ? null : plainTiesOf(world).find(t => t.id === opts.subject.id) ?? null;
  let subject = (openTie && world.find(e => e.id === openTie.a)) ?? opts.subject;
  const lensMode = opts.lens ?? null;
  const ring1Cap = opts.ringCap ?? RING_CAPS[1];
  host.innerHTML = '';
  host.style.position = 'relative';
  liveGraphs++;
  let destroyed = false;

  // The "home" view is always the subject. `currentCenterId` may diverge from
  // `homeId` when the user click-recenters on another node.
  const homeId = subject.id;
  let currentCenterId = homeId;

  // User-controlled view options. hopDepth undefined = tier-derived default.
  let currentHopDepth: HopDepth | undefined = opts.hopDepth;
  let currentHiddenTypes: ReadonlySet<ElementType> = opts.hiddenTypes ?? new Set();
  let currentLockLayout = opts.lockLayout ?? false;
  let currentEdgeColor = opts.edgeColor ?? false;

  // User-applied transform on TOP of the fit-to-canvas base projection.
  // Wheel = scale (anchored at cursor); drag = translate; double-click /
  // fit-to-view button = reset. Resets whenever the user navigates to a new
  // center (renderForCenter); preserved across ResizeObserver re-projections.
  let userScale = 1;
  let userTx = 0;
  let userTy = 0;

  const NO_STRIPS = { top: 0, bottom: 0 };
  /** The strips kept free now: a phone's alone, by the same rule as its styles. */
  function stripsNow(): { top: number; bottom: number } {
    return opts.strips && typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse), (max-width: 760px)').matches ? opts.strips : NO_STRIPS;
  }

  const holdsOpen = (key: string): boolean => !!openTie && !!lastTies.get(key)?.some(t => t.id === openTie.id);
  /** Relations switched off take the ties with them, but for the one whose page this is. */
  const tieStands = (key: string): boolean => !currentHiddenTypes.has('relation') || holdsOpen(key);

  function resetUserTransform(): void {
    userScale = 1;
    userTx = 0;
    userTy = 0;
  }

  function userTransformIsIdentity(): boolean {
    return userScale === 1 && userTx === 0 && userTy === 0;
  }

  // Updated on each render — used by the toolbar to render type-filter chips
  // (pre-filter, so user can re-enable hidden types).
  let presentTypes: Set<ElementType> = new Set();

  // Recent-centers stack — does NOT include home (home is the implicit
  // leftmost anchor in the breadcrumb). Push on click-recenter; pop on
  // breadcrumb-click or goBack(). Stack length === breadcrumb depth.
  let centerStack: string[] = [];

  function pushCenter(id: string): void {
    // A lens has no centre to move: a press selects only.
    if (lensMode) return;
    if (id === homeId) {
      centerStack = [];
    } else if (centerStack[centerStack.length - 1] !== id) {
      centerStack.push(id);
    }
    // User navigated — fresh view; clear any zoom/pan they had on the old
    // center so the new center is fit-to-canvas.
    resetUserTransform();
    renderForCenter(id);
  }

  function jumpToBreadcrumbIndex(index: number): void {
    if (lensMode) return;
    resetUserTransform();
    // index === -1 → home; 0..n → stack position.
    if (index < 0) {
      centerStack = [];
      renderForCenter(homeId);
    } else {
      centerStack = centerStack.slice(0, index + 1);
      renderForCenter(centerStack[index]);
    }
  }

  // Captured per render so resize can re-project without rebuilding.
  let lastNodes: SimNode[] = [];
  let lastEdges: SimEdge[] = [];
  let lastNeighborSets = new Map<string, Set<string>>();
  let lastMarkerCounts = new Map<string, number>();
  let lastTies: ReadonlyMap<string, PlainTie[]> = new Map();
  /** The words on the lines, by the two they join. */
  let lastWordEls = new Map<string, HTMLElement>();
  /** The arrow heads of the lines that go one way, and whom each points at. */
  let lastHeads = new Map<string, { el: HTMLElement; to: string }>();
  /** Whose words are asked for: the node under the pointer or with the focus, else the one pressed last. */
  let askedEnd: string | null = null;
  let pressedEnd: string | null = null;
  /** The lines made longer for their words in this web, by the two they join; and whether every word is shown whatever it covers. */
  let longer = new Map<string, number>();
  let insist = false;
  /** All that the web on the screen says, but for where it lies (`refresh`). */
  let lastSaid = '';
  let wordsTimer: ReturnType<typeof setTimeout> | undefined;
  let lastNodeEls = new Map<string, HTMLElement>();
  let lastCanvas: HTMLCanvasElement | null = null;
  let lastHighlightedId: string | null = null;
  let resizeObserver: ResizeObserver | null = null;

  function findElement(id: string): Element | null {
    return getState().data.elements.find(e => e.id === id) ?? null;
  }

  /**
   * The lens's picture (#841's lens mode): no ring walk, no `pageLore`, no
   * type filter. The nodes are the lens's drawn ids, their bodies from every
   * element Atlas holds (a room element the lens kept is drawn: the lens named
   * it); the anchors are seeded on a small circle at the middle, the rest
   * around them, and nothing is pinned.
   */
  function renderLens(): void {
    const { picture, line, title } = lensMode!;
    host.innerHTML = '';
    lastMarkerCounts = new Map();
    lastTies = new Map();
    presentTypes = new Set();
    const lineEl = document.createElement('div');
    lineEl.dataset.role = 'lens-line';
    lineEl.textContent = line;
    if (title) lineEl.title = title;
    if (picture.drawn.length === 0) {
      lineEl.className = 'atlas-context-pane-empty';
      host.appendChild(lineEl);
      lastNodes = [];
      lastEdges = [];
      lastNodeEls = new Map();
      lastLayout = [];
      onRender?.(presentTypes);
      return;
    }
    const byId = new Map<string, Element>();
    for (const e of getState().data.elements) byId.set(e.id, e);
    const anchorSet = new Set(picture.anchors);
    const nodes: SimNode[] = [];
    const seed = (ids: string[], radius: number, offset: number, isAnchor: boolean): void => {
      ids.forEach((id, i) => {
        const angle = offset + (i / Math.max(1, ids.length)) * Math.PI * 2;
        const r = ids.length === 1 && isAnchor ? 0 : radius;
        nodes.push({
          id, el: byId.get(id) ?? null,
          x: Math.cos(angle) * r, y: Math.sin(angle) * r, vx: 0, vy: 0,
          isCenter: false, isCast: isAnchor, isBacklink: false,
        });
      });
    };
    seed(picture.drawn.filter(id => anchorSet.has(id)), 50, -Math.PI / 2, true);
    seed(picture.drawn.filter(id => !anchorSet.has(id)), 170, Math.PI / 7, false);
    const idToNode = new Map<string, SimNode>();
    for (const n of nodes) idToNode.set(n.id, n);

    const edges: SimEdge[] = [];
    const edgeByPair = new Map<string, SimEdge>();
    for (const { from, to } of picture.edges) {
      const key = from < to ? `${from}|${to}` : `${to}|${from}`;
      const existing = edgeByPair.get(key);
      if (existing) {
        if (existing.fromId !== from) existing.mutual = true;
        continue;
      }
      const edge: SimEdge = { fromId: from, toId: to, mutual: false };
      edgeByPair.set(key, edge);
      edges.push(edge);
    }

    // Its own memo key: the lens and exactly what it drew, never a ring view's.
    const memoKey = `lens#${picture.lensId}#${nodes.map(n => (n.isCast ? '*' : '') + n.id).join(',')}`
      + '#' + edges.map(e => `${e.fromId}>${e.toId}${e.mutual ? '=' : ''}`).join(',');
    const memo = layoutMemo.get(memoKey);
    if (memo && memo.length === nodes.length) {
      memo.forEach(([x, y], i) => { nodes[i].x = x; nodes[i].y = y; });
    } else {
      runSim(nodes, edges, idToNode, false, null);
      simRuns++;
      layoutMemo.delete(memoKey);
      layoutMemo.set(memoKey, nodes.map(n => [n.x, n.y]));
      if (layoutMemo.size > LAYOUT_MEMO_MAX) layoutMemo.delete(layoutMemo.keys().next().value!);
    }
    lastLayout = nodes.map(n => ({ id: n.id, x: n.x, y: n.y, isCenter: false }));

    const neighborSets = new Map<string, Set<string>>();
    for (const n of nodes) neighborSets.set(n.id, new Set([n.id]));
    for (const e of edges) {
      neighborSets.get(e.fromId)?.add(e.toId);
      neighborSets.get(e.toId)?.add(e.fromId);
    }
    paint(host, nodes, edges, neighborSets);
    lineEl.className = 'atlas-context-graph-legend atlas-context-graph-lens-line';
    host.appendChild(lineEl);
    lastNodes = nodes;
    lastEdges = edges;
    lastNeighborSets = neighborSets;
    if (lastHighlightedId) applyHighlightTo(lastNodeEls, lastHighlightedId);
    onRender?.(presentTypes);
  }

  /** `ifNew`: only where it would show something else than what is on the screen. */
  function renderForCenter(centerId: string, ifNew = false): void {
    const [had, insisted] = [longer, insist];
    // Under somebody's own zoom nothing makes room for the words again, so a redraw there keeps what they had.
    const keep = ifNew && !userTransformIsIdentity();
    longer = keep ? new Map(had) : new Map();
    insist = keep && insisted;
    if (!drawAround(centerId, ifNew)) { longer = had; insist = insisted; return; }
    if (userTransformIsIdentity()) giveWordsRoom();
  }

  /** False where `ifNew` left the picture as it is. */
  function drawAround(centerId: string, ifNew = false): boolean {
    if (lensMode) { renderLens(); return true; }
    currentCenterId = centerId;
    const centerEl = findElement(centerId);
    if (!centerEl) {
      host.innerHTML = '<div class="atlas-context-pane-empty">Element not found.</div>';
      lastSaid = '';
      return true;
    }

    // Build sim inputs.
    const state = getState();
    // A lore element's web leaves the parlor's room out while it is hidden
    // (core/parlor-room.ts), and the reading aids; a room element's or an aid's web reads the whole world.
    const elements = pageLore(centerEl);
    const byId = new Map<string, Element>();
    for (const e of elements) byId.set(e.id, e);

    // Tier-aware ring-2 cap. Ring 2 narrows on chapter/book narratives for
    // visual clarity. Rings 1, 3 and 4 use fixed global caps (RING_CAPS)
    // regardless of tier.
    let ring2Cap = RING_CAPS[2];
    let tierDefaultHop: HopDepth = 2;
    const worldId = state.active?.worldId ?? '';
    const tier = (centerEl.type === 'narrative' && worldId)
      ? getTierForNarrative(centerEl, worldId)
      : null;
    if (tier === 'l2') {
      tierDefaultHop = 1;
      ring2Cap = RING2_CAP_CHAPTER;
    } else if (tier === 'l1') {
      tierDefaultHop = 1;
      ring2Cap = RING2_CAP_BOOK;
    }
    const effectiveHop: HopDepth = currentHopDepth ?? tierDefaultHop;

    // Build rings outward from the subject. rings[0] = subject only; each
    // subsequent ring scores candidates by how many edges connect them back
    // to the previous ring, then takes the top-N per the cap.
    //
    // Ring 1 is the UNION of both directions (Titus's ask): what the
    // subject links to (cast) plus everything that links to the subject
    // (backlinks). An element that is only ever pointed at, a regime named
    // by ten titles and three houses, used to draw an empty web.
    // Pins and markers are read as the links they make (#185, conv. 138).
    const links = buildWebLinks(elements, centerEl.id, !currentHiddenTypes.has('relation'), openTie?.id);
    lastMarkerCounts = links.markerCounts;
    const outOf = (id: string): ReadonlySet<string> => links.out.get(id) ?? NO_LINKS;
    // Ring one through the one function the guide's reward and Home's picture count with (#840's C0).
    const { cast: allCastIds, back: backlinkIds } = ringOneOf(links, centerEl.id);
    const castSet = new Set(allCastIds);
    const backlinkSet = new Set(backlinkIds);
    const ring1All = [...allCastIds, ...backlinkIds];
    const inAnyRing = new Set<string>([centerEl.id, ...ring1All]);
    // Outer rings walk the web undirected: a backlink's own links and
    // linkers are as much "one hop out" as a cast member's.
    const undirected = (id: string): string[] => {
      const inc = links.inc.get(id);
      return inc ? [...outOf(id), ...inc] : Array.from(outOf(id));
    };
    const isHidden = (id: string): boolean => {
      const t = byId.get(id)?.type;
      return t ? currentHiddenTypes.has(t) : false;
    };
    // Ring 1 cap, applied AFTER the type filter so hiding
    // a flood type lets the rest through. The ones with the most links in the
    // whole world come first, each linked element counted once: whom a story is
    // about is linked all through it, and a room somebody only stands in is not.
    // Equal ones: by the links back into the center and the ring itself, and the
    // stable sort keeps cast ahead of backlinks. The left-out ids feed the
    // legend's list; they stay in inAnyRing so they never pose as ring 2.
    const ring1Eligible = ring1All.filter(id => !isHidden(id));
    const byText = (id: string): boolean => links.written.has(pairKey(centerEl.id, id));
    let ring1 = ring1Eligible;
    let ring1Left: string[] = [];
    if (ring1Eligible.length > ring1Cap) {
      const pool = new Set<string>([centerEl.id, ...ring1Eligible]);
      const linked = new Map<string, number>();
      const near = new Map<string, number>();
      for (const id of ring1Eligible) {
        const ends = undirected(id);
        linked.set(id, new Set(ends).size);
        near.set(id, ends.filter(adj => pool.has(adj) && adj !== id).length);
      }
      const ranked = [...ring1Eligible]
        .sort((a, b) => Number(b === openTie?.b) - Number(a === openTie?.b) || Number(byText(a)) - Number(byText(b)) || linked.get(b)! - linked.get(a)! || near.get(b)! - near.get(a)!);
      ring1 = ranked.slice(0, ring1Cap);
      ring1Left = ranked.slice(ring1Cap);
    }
    const ring1Omitted = ring1Left.length;
    const rings: string[][] = [[centerEl.id], ring1];

    for (let depth = 2; depth <= effectiveHop; depth++) {
      const previousRing = rings[depth - 1];
      const cap = depth === 2 ? ring2Cap : RING_CAPS[depth as 3 | 4];
      const scores = new Map<string, number>();
      for (const prevId of previousRing) {
        for (const adj of undirected(prevId)) {
          if (inAnyRing.has(adj)) continue;
          if (!byId.has(adj)) continue;
          scores.set(adj, (scores.get(adj) ?? 0) + 1);
        }
      }
      const ring = Array.from(scores.entries())
        .sort((a, b) => b[1] - a[1])
        .slice(0, cap)
        .map(([id]) => id);
      rings.push(ring);
      for (const id of ring) inAnyRing.add(id);
    }

    // Compute present types BEFORE applying the hidden-types filter. The
    // toolbar reads this to render type chips; chips persist for hidden
    // types so the user can re-enable them.
    presentTypes = new Set<ElementType>();
    for (const ids of [ring1All, ...rings.slice(2)]) {
      for (const id of ids) {
        const t = byId.get(id)?.type;
        if (t) presentTypes.add(t);
      }
    }
    // A Relation drawn as a line is one to switch off too.
    for (const [{ a, b }] of links.ties.values()) if (inAnyRing.has(a) && inAnyRing.has(b)) { presentTypes.add('relation'); break; }

    // Apply hidden-types filter to derive the visible-per-ring sets.
    const visibleRings: string[][] = rings.map((r, idx) =>
      idx === 0 ? r : r.filter(id => !isHidden(id))
    );
    const visibleSet = new Set<string>();
    for (const r of visibleRings) for (const id of r) visibleSet.add(id);

    // Build sim nodes — radial seed positions per ring (sim relaxes them).
    const nodes: SimNode[] = [];
    const center: SimNode = {
      id: centerEl.id, el: centerEl,
      x: 0, y: 0, vx: 0, vy: 0,
      isCenter: true, isCast: false, isBacklink: false,
    };
    nodes.push(center);
    const ringRadius = (depth: number): number => 120 * depth;
    for (let d = 1; d < visibleRings.length; d++) {
      const ring = visibleRings[d];
      const radius = ringRadius(d);
      const baseAngle = d * Math.PI / 6; // offset rings so they don't align
      if (d === 1) {
        // Ring 1 seeds by hemisphere: cast across the upper arc, backlinks
        // across the lower arc (screen y grows downward). The sim's k_h bias
        // keeps the halves apart once the springs settle.
        const cast = ring.filter(id => !backlinkSet.has(id));
        const back = ring.filter(id => backlinkSet.has(id));
        const seedArc = (ids: string[], from: number, to: number, isBack: boolean): void => {
          ids.forEach((id, i) => {
            const t = ids.length === 1 ? 0.5 : (i + 0.5) / ids.length;
            const angle = from + t * (to - from);
            nodes.push({
              id, el: byId.get(id) ?? null,
              x: Math.cos(angle) * radius,
              y: Math.sin(angle) * radius,
              vx: 0, vy: 0,
              isCenter: false, isCast: !isBack, isBacklink: isBack,
            });
          });
        };
        // Upper arc runs from just past 9 o'clock over the top to 3 o'clock;
        // lower arc the mirror. Each arc widens to the full half when the
        // other side is empty, so a subject with only backlinks still fans
        // out rather than crowding one quadrant.
        seedArc(cast, back.length ? -Math.PI * 0.95 : -Math.PI, back.length ? -Math.PI * 0.05 : Math.PI, false);
        seedArc(back, cast.length ? Math.PI * 0.05 : 0, cast.length ? Math.PI * 0.95 : Math.PI * 2, true);
        continue;
      }
      ring.forEach((id, i) => {
        const angle = baseAngle + (i / Math.max(1, ring.length)) * Math.PI * 2;
        nodes.push({
          id, el: byId.get(id) ?? null,
          x: Math.cos(angle) * radius,
          y: Math.sin(angle) * radius,
          vx: 0, vy: 0,
          isCenter: false,
          isCast: false,
          isBacklink: false,
        });
      });
    }
    const idToNode = new Map<string, SimNode>();
    for (const n of nodes) idToNode.set(n.id, n);

    // Edges: every relation between two visible nodes draws once, keeping
    // its direction: `from` is the element whose field holds the
    // link, `to` is the one it names. A pair linked both ways is one
    // `mutual` edge. The renderer only draws arrowheads on edges INTO the
    // center, so direction is visible exactly where the question "who links
    // here?" is asked, and the rest of the web stays a plain line.
    const edges: SimEdge[] = [];
    const edgeByPair = new Map<string, SimEdge>();
    for (const id of visibleSet) {
      for (const adj of outOf(id)) {
        if (!visibleSet.has(adj)) continue;
        const key = id < adj ? `${id}|${adj}` : `${adj}|${id}`;
        const existing = edgeByPair.get(key);
        if (existing) {
          if (existing.fromId !== id) existing.mutual = true;
          continue;
        }
        const edge: SimEdge = { fromId: id, toId: adj, mutual: false, tieOnly: links.tieOnly.has(key), written: links.written.has(key), longer: longer.get(key) };
        edgeByPair.set(key, edge);
        edges.push(edge);
      }
    }
    // And between two who stand there, where only a text joins them.
    const texts = textLinksOf(elements);
    const ties = (id: string): boolean => { const el = byId.get(id); return !!el && tiesByText(el); };
    for (const from of visibleSet) {
      const targets = texts.get(from);
      if (!targets || !ties(from)) continue;
      for (const to of visibleSet) {
        const key = pairKey(from, to);
        if (!targets.has(to) || edgeByPair.has(key) || !ties(to)) continue;
        const edge: SimEdge = { fromId: from, toId: to, mutual: false, written: true };
        edgeByPair.set(key, edge);
        edges.push(edge);
      }
    }
    lastTies = new Map([...links.ties].filter(([, [{ a, b }]]) => visibleSet.has(a) && visibleSet.has(b)));

    // All a person can read of it: each node as it is painted, the lines and their words, the crumbs, who is left out.
    const said = JSON.stringify([
      nodes.map(n => [n.id, n.isCast, n.isBacklink, nodeSays(n, nodes)]),
      edges.map(e => [e.fromId, e.toId, e.mutual, e.tieOnly, e.written]), [...lastTies],
      centerStack.map(id => crumbName(id)), nameOrUnnamed(subject), ring1Left.map(id => crumbName(id, byId.get(id))), [...presentTypes],
    ]);
    if (ifNew && said === lastSaid) {
      // The same picture, with the elements as they are now behind it.
      for (const n of lastNodes) n.el = byId.get(n.id) ?? null;
      return false;
    }
    lastSaid = said;

    // Run physics sim. The hemisphere bias only earns its keep when BOTH
    // halves of ring 1 exist; with backlinks alone it would crowd the whole
    // ring into the bottom of the canvas for no contrast.
    const biased = nodes.some(n => n.isCast) && nodes.some(n => n.isBacklink);
    // Seeds follow from ring order and the cast/backlink split, and the sim
    // has no randomness, so this key fixes the result.
    const memoKey = `${biased ? 1 : 0}#`
      + visibleRings.map((r, d) => r.map(id => (d === 1 && backlinkSet.has(id) ? '<' : '') + id).join(',')).join(';')
      + '#' + edges.map(e => `${e.fromId}>${e.toId}${e.mutual ? '=' : ''}${e.longer ? `+${e.longer}` : ''}`).join(',');
    const memo = layoutMemo.get(memoKey);
    if (memo && memo.length === nodes.length) {
      memo.forEach(([x, y], i) => { nodes[i].x = x; nodes[i].y = y; });
    } else {
      const centerName = centerEl.name || '';
      runSim(nodes, edges, idToNode, biased, centerLabelSlotFor(centerName));
      // The slot was sized for the usual scale; a wide web fits the pane
      // smaller, and the box kept clear shrinks under the label (once
      // Fluffington's label over Commander Vera at depth 2, 1440). Size it
      // again from the fit this pane gives, and relax again. Never below
      // the scale where the collision distance still keeps nodes apart: a
      // bigger slot spreads the web, the fit drops, and nodes touch (41
      // pairs at 1200 without the floor).
      const rect = host.getBoundingClientRect();
      const free = stripsNow();
      const floor = NODE_DIAMETER / PARAMS.collisionMinDist;
      let slotScale = SLOT_SCALE;
      for (let i = 0; i < 3; i++) {
        const fit = Math.max(floor, fitScale(nodes, rect.width || 320, (rect.height || 240) - free.top - free.bottom));
        if (fit >= slotScale - 0.01) break;
        slotScale = fit;
        relaxLayout(nodes, centerLabelSlotFor(centerName, slotScale));
      }
      simRuns++;
      layoutMemo.delete(memoKey);
      layoutMemo.set(memoKey, nodes.map(n => [n.x, n.y]));
      if (layoutMemo.size > LAYOUT_MEMO_MAX) layoutMemo.delete(layoutMemo.keys().next().value!);
    }
    lastLayout = nodes.map(n => ({ id: n.id, x: n.x, y: n.y, isCenter: n.isCenter }));

    // Compute per-node neighbor sets for hover-fade.
    const neighborSets = new Map<string, Set<string>>();
    for (const n of nodes) neighborSets.set(n.id, new Set([n.id]));
    for (const e of edges) {
      neighborSets.get(e.fromId)?.add(e.toId);
      neighborSets.get(e.toId)?.add(e.fromId);
    }

    // Paint.
    lastEdges = edges;
    host.innerHTML = '';
    paint(host, nodes, edges, neighborSets);
    ensureFitButton();

    // Legend for the muted half of the ring: one quiet line, only
    // when backlinks are on the canvas, so a first-time reader has the key
    // without a settings trip. Pointer-events off, but for the ring-1 cap's
    // left-out count at its end: that is a press, and names them.
    const backlinkCount = nodes.filter(n => n.isBacklink).length;
    if (backlinkCount > 0 || ring1Omitted > 0) {
      const legend = document.createElement('div');
      legend.className = 'atlas-context-graph-legend';
      if (ring1Omitted === 0) legend.setAttribute('aria-hidden', 'true');
      legend.innerHTML = (backlinkCount > 0
        ? `<span class="atlas-context-graph-legend-swatch"></span>` +
          `<span>${backlinkCount} link${backlinkCount === 1 ? '' : 's'} here</span>`
        : '')
        + (ring1Omitted > 0
          ? `<button type="button" class="atlas-context-graph-legend-more" aria-expanded="false">+${ring1Omitted} more not shown</button>`
          : '');
      host.appendChild(legend);
      legend.querySelector('button')?.addEventListener('click', e => {
        e.stopPropagation();
        toggleLeftOut(e.currentTarget as HTMLButtonElement, ring1Left.map(id => byId.get(id)).filter((el): el is Element => !!el));
      });
    }

    // Recent-centers breadcrumb — only renders when we've recentered away from
    // home. Home is the implicit leftmost chip; each stack entry is a clickable
    // chip; the current center is non-clickable text.
    if (centerStack.length > 0) {
      host.appendChild(buildBreadcrumb());
    }

    // Stash for resize re-projection + highlight reapply.
    lastNodes = nodes;
    lastEdges = edges;
    lastNeighborSets = neighborSets;
    if (lastHighlightedId) applyHighlightTo(lastNodeEls, lastHighlightedId);

    opts.onCenter?.(centerId);
    // Notify the orchestrator about the new present-types set so its toolbar
    // can render the matching chips.
    onRender?.(presentTypes);
    return true;
  }

  /** A crumb alone takes the capital. Not in the world: missing. */
  function crumbName(id: string, el = findElement(id)): string {
    return el ? nameOrUnnamed(el, { start: true }) : missingLabel('element');
  }

  /** What a node says as it is painted: its icon, its label, its marks and its tooltip. */
  function nodeSays(n: SimNode, nodes: readonly SimNode[]): { icon: string; name: string; proposed: boolean; hidden: boolean; marks: string[]; title: string } {
    const s = getState();
    // A node's label stands alone: its own name, or the unnamed form with the capital. A node whose
    // element is not in the world at all is said as missing (no type is known for it here).
    const said = n.el ?? (n.isCenter && n.id === homeId ? subject : null);
    const name = said ? nameOrUnnamed(said, { start: true }) : missingLabel('element');
    // A proposed or hidden element is drawn with its mark, never plain, as on
    // every other surface: a dotted ring, the word in the label and its line in
    // the tooltip. Atlas is the keeper's copy, so they are shown, marked.
    const proposed = n.el ? proposedMarkOf(n.el) : null;
    const hiddenLine = n.el ? hiddenMarkLine(n.el, s.registry.worlds.find(w => w.id === s.active?.worldId)?.state) : null;
    // Native browser tooltip — name + first ~200 chars of description so
    // the writer can peek at "what is this" without clicking.
    const descSnippet = excerpt(n.el?.description, 200);
    // A backlink's tooltip says so in words, for the reader who has not
    // yet learned the muted ring + arrow. A zone beside its map
    // says how many markers draw it there (#185: they are one line now).
    // Mid-line ("links to the unnamed character"); the centre is the subject when its node holds no element.
    const centre = nodes.find(c => c.isCenter);
    const centreId = centre?.id ?? homeId;
    const centreEl = centre?.el ?? (centre?.id === homeId ? subject : null);
    const centerName = centreEl ? nameOrUnnamed(centreEl) : missingWords('element');
    const markers = n.isCenter ? 0
      : lastMarkerCounts.get(`${centreId}|${n.id}`) ?? lastMarkerCounts.get(`${n.id}|${centreId}`) ?? 0;
    const markerLine = markers ? `\n${markers} marker${markers === 1 ? '' : 's'} on the map` : '';
    const markLines = [proposed ? proposedTitle(proposed) : '', hiddenLine ?? ''].filter(Boolean).map(l => `\n${l}`).join('');
    const heading = (n.isBacklink ? `${name}\nlinks to ${centerName}` : name) + markLines + markerLine;
    return {
      icon: n.el ? (ELEMENT_ICONS[n.el.type] ?? 'category') : 'edit_note', name,
      proposed: !!proposed, hidden: !!hiddenLine, marks: [proposed ? proposedWord(proposed) : '', hiddenLine ? 'Hidden' : ''].filter(Boolean),
      title: descSnippet ? `${heading}\n\n${descSnippet}` : heading,
    };
  }

  /** The names the ring's cap left out, over the legend; each opens its element's page. */
  function toggleLeftOut(press: HTMLButtonElement, left: readonly Element[]): void {
    if (closeLeftOut()) return;
    const list = document.createElement('div');
    list.className = 'atlas-context-graph-more-list';
    list.setAttribute('role', 'group');
    list.setAttribute('aria-label', 'More not shown');
    const row = (el: Element): string => `<button type="button" role="link" data-more-id="${escapeText(el.id)}">`
      + `<span class="material-symbols-outlined" aria-hidden="true">${escapeText(ELEMENT_ICONS[el.type] ?? 'category')}</span>`
      + `<bdi>${escapeText(nameOrUnnamed(el, { start: true }))}</bdi></button>`;
    const rest = left.length - LEFT_OUT_FIRST;
    list.innerHTML = left.slice(0, LEFT_OUT_FIRST).map(row).join('')
      + (rest > 0 ? `<button type="button" data-more-rest>Show the other ${rest}</button>` : '');
    list.addEventListener('click', e => {
      e.stopPropagation();
      const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('button');
      if (!btn) return;
      if (btn.dataset.moreId) {
        const worldId = getState().active?.worldId;
        if (worldId) navigate(elementHash(worldId, btn.dataset.moreId));
        return;
      }
      btn.insertAdjacentHTML('beforebegin', left.slice(LEFT_OUT_FIRST).map(row).join(''));
      const next = list.children[LEFT_OUT_FIRST] as HTMLElement | undefined;
      btn.remove();
      next?.focus();
    });
    // Its own scroll, not the Web's zoom.
    list.addEventListener('wheel', e => e.stopPropagation());
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      closeLeftOut();
      press.focus();
    };
    list.addEventListener('keydown', onKey);
    press.onkeydown = onKey;
    host.appendChild(list);
    press.setAttribute('aria-expanded', 'true');
  }

  /** True when there was a list to close. */
  function closeLeftOut(): boolean {
    const list = host.querySelector('.atlas-context-graph-more-list');
    if (!list) return false;
    list.remove();
    const press = host.querySelector<HTMLButtonElement>('.atlas-context-graph-legend-more');
    press?.setAttribute('aria-expanded', 'false');
    if (press) press.onkeydown = null;
    return true;
  }

  function paint(
    target: HTMLElement,
    nodes: SimNode[],
    edges: SimEdge[],
    neighborSets: Map<string, Set<string>>,
  ): void {
    // Compute projection.
    const { offsetX, offsetY, scale, hostW, hostH } = effectiveProjection(nodes, target);

    // Canvas layer for edges.
    const canvas = document.createElement('canvas');
    canvas.width = hostW;
    canvas.height = hostH;
    canvas.className = 'atlas-context-graph-canvas';
    target.appendChild(canvas);
    lastCanvas = canvas;
    drawEdges(canvas, nodes, edges, offsetX, offsetY, scale);

    // DOM nodes.
    const nodeEls = new Map<string, HTMLElement>();
    for (const n of nodes) {
      const nodeEl = document.createElement('button');
      nodeEl.type = 'button';
      nodeEl.className = 'atlas-context-graph-node';
      if (n.isCenter) nodeEl.classList.add('is-center');
      else if (n.isCast) nodeEl.classList.add('is-cast');
      else if (n.isBacklink) nodeEl.classList.add('is-backlink');
      else nodeEl.classList.add('is-adjacent');
      nodeEl.dataset.elementId = n.id;
      const cx = n.x * scale + offsetX;
      const cy = n.y * scale + offsetY;
      const dia = diameterFor(n);
      nodeEl.style.left = `${cx - dia / 2}px`;
      nodeEl.style.top = `${cy - dia / 2}px`;
      const { icon: iconName, name: rawName, proposed, hidden, marks: markWords, title } = nodeSays(n, nodes);
      if (proposed) nodeEl.classList.add('is-proposed');
      if (hidden) nodeEl.classList.add('is-hidden');
      if (markWords.length) nodeEl.dataset.mark = markWords.join(' ').toLowerCase();
      nodeEl.innerHTML =
        `<span class="material-symbols-outlined">${iconName}</span>` +
        `<span class="atlas-context-graph-node-label">${escapeText(rawName)}` +
        (markWords.length ? ` <span class="atlas-context-graph-node-mark">${escapeText(markWords.join(', '))}</span>` : '') +
        `</span>`;
      nodeEl.title = title;

      nodeEl.addEventListener('click', (e) => {
        e.stopPropagation();
        // Ctrl/Cmd+click navigates to the element (leaves writing room).
        if (e.ctrlKey || e.metaKey) {
          const worldId = getState().active?.worldId;
          if (worldId) navigate(elementHash(worldId, n.id));
          return;
        }
        if (lensMode) {
          onSelect(n.id);
          return;
        }
        if (n.isCenter && opts.onCenterPress) {
          opts.onCenterPress(n.id);
          return;
        }
        if (n.isCenter) {
          pressedEnd = n.id;
          applyLabelPlacement();
          // Center node click: if we're on home, deselect; if we've recentered
          // elsewhere, clicking center is the same as picking that element
          // (already centered) → just emit select for the preview.
          if (n.id === homeId && !openTie) {
            onSelect(null);
          } else {
            onSelect(n.id);
          }
          return;
        }
        // Whom somebody pressed says all its words, though they lie over a name: a finger has no hover.
        pressedEnd = n.id;
        // Non-center click: recenter the graph on this element AND select it
        // in the lists/preview. The lists themselves don't change (they stay
        // tied to home). Pushes a new entry onto the breadcrumb trail.
        pushCenter(n.id);
        onSelect(n.id);
      });

      // Hover fade — fade all nodes that don't share an edge with the hovered.
      nodeEl.addEventListener('mouseenter', () => { applyHoverFade(target, neighborSets.get(n.id)); askWords(n.id); });
      nodeEl.addEventListener('mouseleave', () => { clearHoverFade(target); letWordsGo(); });
      nodeEl.addEventListener('focus', () => askWords(n.id));
      nodeEl.addEventListener('blur', () => letWordsGo());

      // Right-click menu — quick actions for the node. Suppress the native
      // browser context menu so our menu wins.
      if (opts.contextMenu !== false) {
        nodeEl.addEventListener('contextmenu', (e) => {
          e.preventDefault();
          e.stopPropagation();
          openNodeMenu(n, e.clientX, e.clientY);
        });
      }

      target.appendChild(nodeEl);
      nodeEls.set(n.id, nodeEl);
    }

    // The words of the plain ties, each a press that opens its Relation's page. After the nodes, so a keyboard meets the people first.
    lastWordEls = new Map();
    lastHeads = new Map();
    askedEnd = null;
    target.classList.toggle('has-tie-words', lastTies.size > 0);
    if (lastTies.size > 0) {
      const nameOf = nameWithin(new Map(nodes.flatMap(n => (n.el ? [[n.id, n.el] as const] : []))));
      for (const [key, ties] of lastTies) {
        const el = drawTieWords(ties, {
          nameOf,
          here: openTie?.id ?? null,
          open: id => { const worldId = getState().active?.worldId; if (worldId) navigate(elementHash(worldId, id)); },
          resized: () => applyLabelPlacement(),
        });
        el.addEventListener('mouseenter', () => { clearTimeout(wordsTimer); applyHoverFade(target, new Set([ties[0].a, ties[0].b])); });
        el.addEventListener('mouseleave', () => { clearHoverFade(target); letWordsGo(); });
        el.classList.toggle('is-highlighted', ties.some(t => t.id === lastHighlightedId));
        target.appendChild(el);
        lastWordEls.set(key, el);
        const to = headOf(ties);
        if (to) {
          const head = drawTieHead();
          target.appendChild(head);
          lastHeads.set(key, { el: head, to });
        }
      }
    }

    lastNodeEls = nodeEls;
    lastNodes = nodes;
    lastNeighborSets = neighborSets;
    applyLabelPlacement();
  }

  function askWords(id: string | null): void {
    clearTimeout(wordsTimer);
    if (askedEnd === id) return;
    askedEnd = id;
    if (lastWordEls.size > 0) applyLabelPlacement();
  }

  /** Not at once: the words asked for stay while the pointer goes from the person to them. */
  function letWordsGo(): void {
    clearTimeout(wordsTimer);
    if (askedEnd !== null && lastWordEls.size > 0) wordsTimer = setTimeout(() => { if (!destroyed) askWords(null); }, 350);
  }

  /**
   * The label pass (#141; it replaced T-CX2's count budget, which hid by
   * degree alone and still let fourteen labels print over each other in a
   * busy ring). Every label takes the first clear side of its node or waits
   * for hover (`graph-labels.ts`). Priority: the center, then the selection,
   * then the most connected. Runs on every paint, because a zoom, a pan or a
   * resize moves the nodes under the labels.
   */
  function applyLabelPlacement(): void {
    const items: GraphLabelItem[] = [];
    // Measured from under the strip above, so no name is set in it.
    const free = stripsNow();
    for (const n of lastNodes) {
      const el = lastNodeEls.get(n.id);
      if (!el || el.style.display === 'none') continue;
      // A node with no label is still an obstacle: it goes in with no size,
      // so others keep off its circle.
      const label = el.querySelector<HTMLElement>('.atlas-context-graph-node-label');
      const dia = diameterFor(n);
      const degree = (lastNeighborSets.get(n.id)?.size ?? 1) - 1;
      items.push({
        id: n.id,
        cx: parseFloat(el.style.left) + dia / 2,
        cy: parseFloat(el.style.top) + dia / 2 - free.top,
        r: dia / 2,
        w: label?.offsetWidth ?? 0,
        h: label?.offsetHeight ?? 0,
        priority: n.isCenter ? 1e6 : n.id === lastHighlightedId ? 1e5 : degree,
        always: n.isCenter || n.id === lastHighlightedId,
      });
    }
    const rect = host.getBoundingClientRect();
    const frame = { w: rect.width, h: rect.height - free.top - free.bottom };
    const sides = placeGraphLabels(items, frame);
    for (const [id, el] of lastNodeEls) {
      const side = sides.get(id);
      el.classList.toggle('is-label-hidden', side === null);
      // The centre and the selection speak with no clear side too: over another's disc, the press is the disc's.
      el.classList.toggle('is-label-over', !!side && labelCoversDisc(items, id, side));
      for (const s of GRAPH_LABEL_SIDES) el.classList.toggle(`is-label-${s}`, side === s && s !== 'below');
    }
    if (lastWordEls.size > 0) placeWords(items, sides, frame, free.top);
  }

  /** The words on the lines, after the names: in the middle where it is clear, further along, or waiting for an end to be asked. */
  function placeWords(names: GraphLabelItem[], sides: ReturnType<typeof placeGraphLabels>, frame: { w: number; h: number }, top: number): void {
    const at = new Map(names.map(n => [n.id, n] as const));
    const items: LineWordItem[] = [];
    const heads: ReturnType<typeof headBox>[] = [];
    for (const [key, el] of lastWordEls) {
      const [{ a: aId, b: bId }] = lastTies.get(key)!;
      const a = at.get(aId);
      const b = at.get(bId);
      // Relations switched off with the layout locked, or an end hidden: the words go with the line.
      const gone = !a || !b || !tieStands(key);
      el.hidden = gone;
      const head = lastHeads.get(key);
      if (head) head.el.hidden = gone;
      if (gone) continue;
      if (head) {
        const ends = [a, b].map(n => ({ x: n.cx, y: n.cy, r: n.r }));
        const p = head.to === bId ? placeLineHead(ends[0], ends[1], names, sides) : placeLineHead(ends[1], ends[0], names, sides);
        heads.push(headBox(p));
        head.el.style.left = `${p.x}px`;
        head.el.style.top = `${p.y + top}px`;
        head.el.style.rotate = `${p.angle}rad`;
      }
      const end = askedEnd ?? pressedEnd;
      items.push({
        id: key, a: { x: a.cx, y: a.cy, r: a.r }, b: { x: b.cx, y: b.cy, r: b.r }, w: el.offsetWidth, h: el.offsetHeight,
        always: insist || holdsOpen(key) || end === aId || end === bId || el.classList.contains('is-highlighted'),
      });
    }
    const lines = lastEdges.flatMap(e => {
      const [a, b] = [at.get(e.fromId), at.get(e.toId)];
      return a && b ? [{ a: { x: a.cx, y: a.cy }, b: { x: b.cx, y: b.cy } }] : [];
    });
    const spots = placeLineWords(items, names, sides, frame, heads, lines);
    for (const it of items) {
      const el = lastWordEls.get(it.id)!;
      const spot = spots.get(it.id) ?? null;
      el.classList.toggle('is-word-hidden', spot === null);
      el.classList.toggle('is-asked', !!it.always && !insist);
      el.style.left = `${spot?.x ?? (it.a.x + it.b.x) / 2}px`;
      el.style.top = `${(spot?.y ?? (it.a.y + it.b.y) / 2) + top}px`;
    }
  }

  /**
   * Base fit-to-canvas projection — derived purely from node positions and
   * the host's dimensions. User zoom/pan is applied ON TOP (see
   * `effectiveProjection`).
   */
  function computeProjection(nodes: SimNode[], target: HTMLElement): {
    offsetX: number; offsetY: number; scale: number; hostW: number; hostH: number;
  } {
    const { minX, maxX, minY, maxY } = layoutBounds(nodes);
    const rect = target.getBoundingClientRect();
    const hostW = rect.width || 320;
    const hostH = rect.height || 240;
    const free = stripsNow();
    const roomH = hostH - free.top - free.bottom;
    const scale = fitScale(nodes, hostW, roomH);
    const offsetX = hostW / 2 - ((minX + maxX) / 2) * scale;
    const offsetY = free.top + roomH / 2 - ((minY + maxY) / 2) * scale;
    return { offsetX, offsetY, scale, hostW, hostH };
  }

  /**
   * Compose base fit projection with the user's zoom/pan. The user transform
   * is applied AFTER base: `finalX = baseHostX * userScale + userTx`. World
   * point W lands at: `finalX = (W.x * baseScale + baseOffsetX) * userScale + userTx`,
   * which simplifies to `W.x * (baseScale * userScale) + (baseOffsetX * userScale + userTx)`.
   * Cursor-anchored zoom uses this two-stage model to keep the world point
   * under the cursor invariant across scale changes.
   */
  function effectiveProjection(nodes: SimNode[], target: HTMLElement): {
    offsetX: number; offsetY: number; scale: number; hostW: number; hostH: number;
  } {
    const base = computeProjection(nodes, target);
    return {
      scale: base.scale * userScale,
      offsetX: base.offsetX * userScale + userTx,
      offsetY: base.offsetY * userScale + userTy,
      hostW: base.hostW,
      hostH: base.hostH,
    };
  }

  function drawEdges(
    canvas: HTMLCanvasElement,
    nodes: SimNode[],
    edges: SimEdge[],
    offsetX: number,
    offsetY: number,
    scale: number,
  ): void {
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.lineWidth = 1;
    const defaultStroke = 'rgba(34, 211, 238, 0.25)';
    // Backlink edges read from the app ink rather than the accent:
    // they belong to the muted half of the ring. The canvas cannot read a
    // CSS variable directly, so resolve the ink triplet once per draw and
    // fall back to the dark-theme white.
    const inkRgb = getComputedStyle(canvas).getPropertyValue('--atlas-ink-rgb').trim() || '255, 255, 255';
    const backlinkStroke = `rgba(${inkRgb}, 0.22)`;
    const idToNode = new Map<string, SimNode>();
    for (const n of nodes) idToNode.set(n.id, n);
    for (const e of edges) {
      const a = idToNode.get(e.fromId);
      const b = idToNode.get(e.toId);
      if (!a || !b) continue;
      ctx.setLineDash(e.written ? [0.5, 5] : []);
      ctx.lineCap = e.written ? 'round' : 'butt';
      ctx.lineWidth = e.written ? 2 : 1;
      // An edge INTO the center from a backlink node is the one that carries
      // direction: grey line, small arrowhead at the center's rim.
      const intoCenter = b.isCenter && a.isBacklink && !e.mutual;
      ctx.strokeStyle = intoCenter
        ? (currentEdgeColor ? edgeStrokeFor(a, b) : backlinkStroke)
        : currentEdgeColor ? edgeStrokeFor(a, b) : defaultStroke;
      const ax = a.x * scale + offsetX;
      const ay = a.y * scale + offsetY;
      const bx = b.x * scale + offsetX;
      const by = b.y * scale + offsetY;
      ctx.beginPath();
      ctx.moveTo(ax, ay);
      ctx.lineTo(bx, by);
      ctx.stroke();
      // A line whose word goes one way has the head of its word alone: two heads would say it of each.
      const pair = pairKey(e.fromId, e.toId);
      const told = headOf(lastTies.get(pair) ?? []) !== null && tieStands(pair);
      if (intoCenter && !told && !e.written) drawArrowhead(ctx, ax, ay, bx, by, (diameterFor(b) / 2) * scale + 2);
    }
  }

  /**
   * Small open chevron on the line from (ax,ay) to (bx,by), its tip pulled
   * back `inset` px from the far end so it sits on the target node's rim
   * instead of under it. Stroke colour is whatever the caller left set.
   */
  function drawArrowhead(
    ctx: CanvasRenderingContext2D,
    ax: number, ay: number, bx: number, by: number, inset: number,
  ): void {
    const dx = bx - ax;
    const dy = by - ay;
    const len = Math.hypot(dx, dy);
    if (len < inset + 6) return;
    const ux = dx / len;
    const uy = dy / len;
    const tipX = bx - ux * inset;
    const tipY = by - uy * inset;
    const size = 5;
    const wing = 0.5; // half-angle in radians, roughly 29 degrees
    ctx.beginPath();
    ctx.moveTo(tipX - size * (ux * Math.cos(wing) - uy * Math.sin(wing)), tipY - size * (uy * Math.cos(wing) + ux * Math.sin(wing)));
    ctx.lineTo(tipX, tipY);
    ctx.lineTo(tipX - size * (ux * Math.cos(wing) + uy * Math.sin(wing)), tipY - size * (uy * Math.cos(wing) - ux * Math.sin(wing)));
    ctx.stroke();
  }

  /**
   * Pick a per-edge stroke color when edge-coloring is on. Strategy: take
   * the non-center node's type (radial edges). For non-radial edges (between
   * two non-center nodes), use the `to` node deterministically. Apply at
   * 0.45 alpha so the color is visible without dominating.
   */
  function edgeStrokeFor(a: SimNode, b: SimNode): string {
    const peripheral = a.isCenter ? b : (b.isCenter ? a : b);
    const t = peripheral.el?.type as ElementType | undefined;
    const hex = t ? ELEMENT_TYPE_COLORS[t] : null;
    return hex ? hexToRgba(hex, 0.45) : 'rgba(34, 211, 238, 0.25)';
  }

  function applyHoverFade(target: HTMLElement, neighbors: ReadonlySet<string> = NO_LINKS): void {
    target.querySelectorAll<HTMLElement>('.atlas-context-graph-node').forEach((el) => {
      const id = el.dataset.elementId;
      if (!id) return;
      el.classList.toggle('is-faded', !neighbors.has(id));
    });
  }

  function clearHoverFade(target: HTMLElement): void {
    target.querySelectorAll<HTMLElement>('.atlas-context-graph-node.is-faded').forEach((el) => {
      el.classList.remove('is-faded');
    });
  }

  function applyHighlightTo(nodeEls: Map<string, HTMLElement>, elementId: string | null): void {
    nodeEls.forEach((el, id) => {
      el.classList.toggle('is-highlighted', id === elementId);
    });
    // A Relation chosen in the lists beside the Web is the word on its line.
    for (const [key, el] of lastWordEls) el.classList.toggle('is-highlighted', !!lastTies.get(key)?.some(t => t.id === elementId));
  }

  /** A pane of another size lays a stretched web out anew: what its words needed at the last size says nothing of this one. */
  function reprojectOnResize(): void {
    insist = false;
    if (longer.size > 0 && userTransformIsIdentity()) {
      longer = new Map();
      drawAround(currentCenterId);
    } else paintFromState();
    if (userTransformIsIdentity()) giveWordsRoom();
  }

  /**
   * In a small web every word stands at rest: a line whose words found no clear place, on it or beside it, is made
   * longer and the web laid out again; should that not do, they are shown where they cover least.
   */
  function giveWordsRoom(): void {
    if (lensMode || lastTies.size === 0 || lastNodes.length > SMALL_WEB) return;
    for (let i = 0; i <= LONGER_MOST; i++) {
      const waiting = [...lastWordEls].filter(([, el]) => !el.hidden && el.classList.contains('is-word-hidden')).map(([key]) => key);
      if (waiting.length === 0) return;
      insist = i === LONGER_MOST;
      if (insist) { applyLabelPlacement(); return; }
      for (const key of waiting) longer.set(key, (longer.get(key) ?? 0) + LONGER);
      drawAround(currentCenterId);
    }
  }

  /**
   * Repaint canvas + reposition DOM nodes from cached `lastNodes`/`lastEdges`,
   * without re-running the sim. Used by ResizeObserver (host dimensions
   * changed) AND by user-transform changes (wheel zoom, drag pan). Respects
   * the current hidden-types filter so locked-layout filter toggles only
   * have to clear `display: none` and call here for the edge redraw to
   * apply.
   */
  function paintFromState(): void {
    if (lastNodes.length === 0) return;
    const { offsetX, offsetY, scale, hostW, hostH } = effectiveProjection(lastNodes, host);
    if (lastCanvas) {
      lastCanvas.width = hostW;
      lastCanvas.height = hostH;
      // Edges between visible-to-visible only when lock-layout is active and
      // some types are hidden. Otherwise lastEdges already matches the visible
      // node set (full re-render path).
      const visibleEdges = !lensMode && currentLockLayout && currentHiddenTypes.size > 0
        ? filterEdgesToVisibleNodes(lastEdges)
        : lastEdges;
      drawEdges(lastCanvas, lastNodes, visibleEdges, offsetX, offsetY, scale);
    }
    for (const n of lastNodes) {
      const el = lastNodeEls.get(n.id);
      if (!el) continue;
      const cx = n.x * scale + offsetX;
      const cy = n.y * scale + offsetY;
      const dia = diameterFor(n);
      el.style.left = `${cx - dia / 2}px`;
      el.style.top = `${cy - dia / 2}px`;
    }
    applyLabelPlacement();
    ensureFitButton();
  }

  /**
   * Fit-to-view button — shown in the bottom-right corner of the graph host
   * only when the user has applied a non-identity zoom/pan. Clicking resets.
   * Idempotent: removes the existing button before deciding whether to add.
   */
  function ensureFitButton(): void {
    const existing = host.querySelector('.atlas-context-graph-fit');
    if (existing) existing.remove();
    if (userTransformIsIdentity()) return;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'atlas-context-graph-fit';
    btn.title = 'Reset zoom + pan (or double-click empty space)';
    btn.innerHTML = '<span class="material-symbols-outlined">center_focus_strong</span>';
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      resetUserTransform();
      paintFromState();
    });
    host.appendChild(btn);
  }

  function filterEdgesToVisibleNodes(edges: SimEdge[]): SimEdge[] {
    const elements = getState().data.elements;
    const typeOf = (id: string): ElementType | null => {
      const e = elements.find(x => x.id === id);
      return e ? (e.type as ElementType) : null;
    };
    const visible = new Set<string>();
    for (const n of lastNodes) {
      const t = typeOf(n.id);
      if (!t || !currentHiddenTypes.has(t)) visible.add(n.id);
    }
    return edges.filter(e => visible.has(e.fromId) && visible.has(e.toId) && (!e.tieOnly || tieStands(pairKey(e.fromId, e.toId))));
  }

  // ----------------------------------------------------------------
  // Host-level interaction handlers (zoom / pan / fit / deselect).
  // Attached once at mount; survive paint cycles which only wipe inner DOM.
  // ----------------------------------------------------------------

  let dragActive = false;
  let dragOriginX = 0;
  let dragOriginY = 0;
  let dragLastX = 0;
  let dragLastY = 0;
  let dragMoved = false;
  let suppressNextClick = false;

  function isBackgroundTarget(t: EventTarget | null): boolean {
    return t === host || t === lastCanvas;
  }

  // Empty-background click deselects (only meaningful for the writing-mode
  // preview slide-in). Suppressed when the click follows a drag pan.
  host.addEventListener('click', (e) => {
    if (suppressNextClick) {
      suppressNextClick = false;
      return;
    }
    if (!isBackgroundTarget(e.target)) return;
    if (closeLeftOut()) return;
    onSelect(null);
  });

  // Mouse wheel → zoom anchored at cursor. preventDefault so the scroll
  // doesn't bubble to the pane container. Always intercepts within the
  // graph host (nodes + background both zoom).
  const onWheel = (e: WheelEvent): void => {
    e.preventDefault();
    const rect = host.getBoundingClientRect();
    const cx = e.clientX - rect.left;
    const cy = e.clientY - rect.top;
    const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
    const nextScale = Math.max(0.3, Math.min(5, userScale * factor));
    const actual = nextScale / userScale;
    // Cursor-anchored: keep the host-space point at the cursor invariant.
    userTx = cx - (cx - userTx) * actual;
    userTy = cy - (cy - userTy) * actual;
    userScale = nextScale;
    paintFromState();
  };
  if (opts.wheelZoom !== false) host.addEventListener('wheel', onWheel, { passive: false });

  // Drag-pan on empty background (left button only).
  host.addEventListener('mousedown', (e) => {
    if (e.button !== 0) return;
    // A name opens its element on a press, and still lets a drag that starts on it move the picture.
    const onName = e.target instanceof HTMLElement && !!e.target.closest('.atlas-context-graph-node-label');
    if (!isBackgroundTarget(e.target) && !onName) return;
    dragActive = true;
    dragMoved = false;
    dragOriginX = e.clientX;
    dragOriginY = e.clientY;
    dragLastX = e.clientX;
    dragLastY = e.clientY;
    host.style.cursor = 'grabbing';
  });
  const onDocMouseMove = (e: MouseEvent): void => {
    if (!dragActive) return;
    const dx = e.clientX - dragOriginX;
    const dy = e.clientY - dragOriginY;
    if (!dragMoved && (Math.abs(dx) > 3 || Math.abs(dy) > 3)) dragMoved = true;
    // By the pointer's own place, never `movementX`: an engine may report 0 or screen pixels there.
    if (dragMoved) {
      userTx += e.clientX - dragLastX;
      userTy += e.clientY - dragLastY;
      paintFromState();
    }
    dragLastX = e.clientX;
    dragLastY = e.clientY;
  };
  const onDocMouseUp = (): void => {
    if (!dragActive) return;
    dragActive = false;
    host.style.cursor = '';
    if (dragMoved) suppressNextClick = true;
    dragMoved = false;
  };
  document.addEventListener('mousemove', onDocMouseMove);
  document.addEventListener('mouseup', onDocMouseUp);

  // Double-click on empty background → reset to fit-to-canvas.
  host.addEventListener('dblclick', (e) => {
    if (!isBackgroundTarget(e.target)) return;
    e.preventDefault();
    resetUserTransform();
    paintFromState();
  });

  // Initial render.
  if (lensMode) renderLens();
  else renderForCenter(homeId);

  // ResizeObserver — re-project layout when the host resizes (right-pane drag).
  // Coalesce via requestAnimationFrame so multiple rapid resize events trigger
  // at most one reproject per frame.
  let resizeRaf: number | null = null;
  resizeObserver = new ResizeObserver(() => {
    if (resizeRaf !== null) return;
    resizeRaf = requestAnimationFrame(() => {
      resizeRaf = null;
      reprojectOnResize();
    });
  });
  resizeObserver.observe(host);

  // Module-scoped reference to the currently-open node menu so we can
  // dismiss it on outside-click / scroll / new menu open.
  let openMenu: HTMLElement | null = null;
  /** Whose menu it is. */
  let menuOf: string | null = null;

  function closeNodeMenu(): void {
    if (!openMenu) return;
    openMenu.remove();
    openMenu = null;
    menuOf = null;
    document.removeEventListener('mousedown', onDocMouseDown, true);
    document.removeEventListener('keydown', onMenuKey, true);
  }

  function onDocMouseDown(e: MouseEvent): void {
    if (!openMenu) return;
    if (openMenu.contains(e.target as Node)) return;
    closeNodeMenu();
  }
  function onMenuKey(e: KeyboardEvent): void {
    if (e.key === 'Escape') {
      closeNodeMenu();
      e.preventDefault();
      // This Escape was the menu's: the page behind it stays, and so does an open drawer.
      markEscapeOwned(e);
    }
  }

  function openNodeMenu(n: SimNode, clientX: number, clientY: number): void {
    closeNodeMenu();

    const menu = document.createElement('div');
    menu.className = 'atlas-context-graph-node-menu';
    // Initial position — adjusted below to keep inside viewport.
    menu.style.left = `${clientX}px`;
    menu.style.top = `${clientY}px`;

    const worldId = getState().active?.worldId ?? null;
    const isSubjectNarrative = subject.type === 'narrative';
    const isSubjectNode = n.id === homeId;

    // Its page — always available (navigates to element-detail).
    addMenuItem(menu, 'visibility', 'Open', () => {
      if (worldId) navigate(elementHash(worldId, n.id));
    });

    // Copy ID — clipboard write. Permission-denied silently swallowed.
    addMenuItem(menu, 'content_copy', 'Copy ID', () => {
      try {
        void navigator.clipboard?.writeText(n.id);
      } catch {
        /* ignore — clipboard may be unavailable in some contexts */
      }
    });

    // Add to story — writing mode AND not the subject itself.
    if (isSubjectNarrative && !isSubjectNode && n.el) {
      addMenuItem(menu, 'add', 'Add to story', () => {
        document.dispatchEvent(new CustomEvent('atlas:context-add-to-cast', {
          detail: { id: n.id, type: n.el!.type, name: n.el!.name ?? '' },
        }));
      });
    }

    document.body.appendChild(menu);
    openMenu = menu;
    menuOf = n.id;

    // Clamp position inside viewport. Measure after attach so dimensions are
    // known.
    const rect = menu.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    if (rect.right > vw - 8) menu.style.left = `${Math.max(8, vw - rect.width - 8)}px`;
    if (rect.bottom > vh - 8) menu.style.top = `${Math.max(8, vh - rect.height - 8)}px`;

    // Defer attach of dismiss listeners so the right-click that opened us
    // doesn't immediately fire onDocMouseDown and close.
    queueMicrotask(() => {
      document.addEventListener('mousedown', onDocMouseDown, true);
      document.addEventListener('keydown', onMenuKey, true);
    });
  }

  function addMenuItem(menu: HTMLElement, icon: string, label: string, onClick: () => void): void {
    const item = document.createElement('button');
    item.type = 'button';
    item.className = 'atlas-context-graph-node-menu-item';
    item.innerHTML =
      `<span class="material-symbols-outlined">${icon}</span>` +
      `<span>${escapeText(label)}</span>`;
    item.addEventListener('click', () => {
      onClick();
      closeNodeMenu();
    });
    menu.appendChild(item);
  }

  /**
   * Apply the current hidden-types filter to the EXISTING nodes/edges
   * without re-running the physics sim. Used when lockLayout is on so that
   * toggling chips doesn't make surviving nodes jump.
   *
   * Hides nodes via `display: none` and redraws the canvas with only the
   * edges between visible nodes. The presentTypes set is unchanged (still
   * derived from candidate set, regardless of filter state).
   */
  function applyFiltersWithoutResim(): void {
    if (!lastCanvas || lastNodes.length === 0) return;
    const elements = getState().data.elements;
    const isHidden = (id: string): boolean => {
      const t = elements.find(x => x.id === id)?.type as ElementType | undefined;
      return t ? currentHiddenTypes.has(t) : false;
    };
    // Toggle DOM visibility on each existing node.
    for (const n of lastNodes) {
      const el = lastNodeEls.get(n.id);
      if (!el) continue;
      el.style.display = isHidden(n.id) ? 'none' : '';
    }
    // Redraw edges + reapply node positions via the shared paint path so the
    // user's zoom/pan transform is respected.
    paintFromState();

    // Notify orchestrator — presentTypes set is unchanged, but we surface
    // it so toolbar state stays consistent if anything was relying on the
    // tick.
    onRender?.(presentTypes);
  }

  function buildBreadcrumb(): HTMLElement {
    const trail = document.createElement('div');
    trail.className = 'atlas-context-graph-trail';

    // Home chip — always shown when the trail is rendered.
    const homeChip = document.createElement('button');
    homeChip.type = 'button';
    homeChip.className = 'atlas-context-graph-trail-chip';
    homeChip.title = `Back to ${nameOrUnnamed(subject)}`;
    homeChip.dataset.trailIndex = '-1';
    homeChip.innerHTML =
      `<span class="material-symbols-outlined">home</span>` +
      `<span>${escapeText(nameOrUnnamed(subject, { start: true }))}</span>`;
    homeChip.addEventListener('click', (e) => {
      e.stopPropagation();
      jumpToBreadcrumbIndex(-1);
      onSelect(null);
    });
    trail.appendChild(homeChip);

    // Stack entries. Last one = current = non-clickable.
    centerStack.forEach((id, idx) => {
      const sep = document.createElement('span');
      sep.className = 'atlas-context-graph-trail-sep';
      sep.textContent = '›';
      trail.appendChild(sep);

      const el = findElement(id);
      // "Back to …" says it mid-line. Not in the world: missing, as a label and in a sentence.
      const label = crumbName(id);
      const back = el ? nameOrUnnamed(el) : missingWords('element');
      const isCurrent = idx === centerStack.length - 1;
      if (isCurrent) {
        const cur = document.createElement('span');
        cur.className = 'atlas-context-graph-trail-current';
        cur.textContent = label;
        cur.title = label;
        trail.appendChild(cur);
      } else {
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'atlas-context-graph-trail-chip';
        chip.title = `Back to ${back}`;
        chip.dataset.trailIndex = String(idx);
        chip.textContent = label;
        chip.addEventListener('click', (e) => {
          e.stopPropagation();
          jumpToBreadcrumbIndex(idx);
          onSelect(id);
        });
        trail.appendChild(chip);
      }
    });
    return trail;
  }

  return {
    highlight(elementId: string | null): void {
      lastHighlightedId = elementId;
      applyHighlightTo(lastNodeEls, elementId);
      applyLabelPlacement();
    },
    goBack(): boolean {
      if (lensMode || centerStack.length === 0) return false;
      // Pop one entry and re-render at the new tail (or home if empty).
      centerStack.pop();
      const nextCenter = centerStack.length > 0
        ? centerStack[centerStack.length - 1]
        : homeId;
      resetUserTransform();
      renderForCenter(nextCenter);
      // Synthesize a selection event so preview/lists re-sync to the new
      // center. Null on home (writing mode hides preview, element mode
      // reverts to subject).
      if (nextCenter === homeId) onSelect(null);
      else onSelect(nextCenter);
      return true;
    },
    refresh(next: Element): boolean {
      if (lensMode || openTie || destroyed || next.id !== homeId) return false;
      if (next.type === 'relation' && plainTiesOf(pageLore(next)).some(t => t.id === next.id)) return false;
      subject = next;
      // Somebody on the way who is gone, or hidden with the room, takes what came after them along.
      const here = new Set(pageLore(next).map(e => e.id));
      if (menuOf !== null && !here.has(menuOf)) closeNodeMenu();
      const gone = centerStack.findIndex(id => !here.has(id));
      if (gone >= 0) centerStack = centerStack.slice(0, gone);
      const center = centerStack[centerStack.length - 1] ?? homeId;
      if (center !== currentCenterId) resetUserTransform();
      renderForCenter(center, true);
      return true;
    },
    setHiddenTypes(hidden: ReadonlySet<ElementType>): void {
      currentHiddenTypes = hidden;
      // The lens's own `types` decide while a lens is chosen.
      if (lensMode) return;
      if (currentLockLayout && lastNodes.length > 0) {
        applyFiltersWithoutResim();
      } else {
        renderForCenter(currentCenterId);
      }
    },
    setHopDepth(depth: HopDepth | undefined): void {
      currentHopDepth = depth;
      // The lens's own `depth` decides while a lens is chosen.
      if (lensMode) return;
      // Hop depth always re-renders — changing hop adds/removes whole node
      // rings, which is fundamentally different from filter visibility.
      renderForCenter(currentCenterId);
    },
    setLockLayout(locked: boolean): void {
      currentLockLayout = locked;
      // No re-render — only affects subsequent setHiddenTypes calls.
    },
    setEdgeColor(on: boolean): void {
      currentEdgeColor = on;
      // Edge-color is a visual-only flag — repaint canvas + reposition nodes
      // via paintFromState (no sim, no DOM rebuild).
      paintFromState();
    },
    getPresentTypes(): ReadonlySet<ElementType> {
      return presentTypes;
    },
    destroy(): void {
      if (!destroyed) { destroyed = true; liveGraphs--; }
      clearTimeout(wordsTimer);
      closeNodeMenu();
      resizeObserver?.disconnect();
      resizeObserver = null;
      if (resizeRaf !== null) {
        cancelAnimationFrame(resizeRaf);
        resizeRaf = null;
      }
      document.removeEventListener('mousemove', onDocMouseMove);
      document.removeEventListener('mouseup', onDocMouseUp);
      host.innerHTML = '';
    },
  };
}

function runSim(
  nodes: SimNode[], edges: SimEdge[], idToNode: Map<string, SimNode>, hemisphereBias = false,
  centerLabelSlot: { halfW: number; top: number; bottom: number } | null = null,
): void {
  for (let iter = 0; iter < PARAMS.iters; iter++) {
    for (let a = 0; a < nodes.length; a++) {
      for (let b = a + 1; b < nodes.length; b++) {
        const dx = nodes[b].x - nodes[a].x;
        const dy = nodes[b].y - nodes[a].y;
        const d2 = dx * dx + dy * dy + 0.01;
        const f = PARAMS.k_r / d2;
        const d = Math.sqrt(d2);
        const fx = (dx / d) * f;
        const fy = (dy / d) * f;
        if (!nodes[a].isCenter) { nodes[a].vx -= fx; nodes[a].vy -= fy; }
        if (!nodes[b].isCenter) { nodes[b].vx += fx; nodes[b].vy += fy; }
      }
    }
    for (const e of edges) {
      const a = idToNode.get(e.fromId);
      const b = idToNode.get(e.toId);
      if (!a || !b) continue;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const d = Math.sqrt(dx * dx + dy * dy) + 0.01;
      const f = PARAMS.k_a * (d - PARAMS.rest - (e.longer ?? 0));
      const fx = (dx / d) * f;
      const fy = (dy / d) * f;
      if (!a.isCenter) { a.vx += fx; a.vy += fy; }
      if (!b.isCenter) { b.vx -= fx; b.vy -= fy; }
    }
    for (const n of nodes) {
      if (n.isCenter) continue;
      n.vx -= n.x * PARAMS.k_g;
      n.vy -= n.y * PARAMS.k_g;
      // Hemisphere bias, ring 1 only: backlinks settle below the center,
      // the subject's own links above.
      if (!hemisphereBias) continue;
      if (n.isBacklink) n.vy += PARAMS.k_h;
      else if (n.isCast) n.vy -= PARAMS.k_h;
    }
    for (const n of nodes) {
      if (n.isCenter) continue;
      n.vx *= PARAMS.damping;
      n.vy *= PARAMS.damping;
      const speed = Math.hypot(n.vx, n.vy);
      if (speed > PARAMS.maxStep) { n.vx *= PARAMS.maxStep / speed; n.vy *= PARAMS.maxStep / speed; }
      n.x += n.vx;
      n.y += n.vy;
    }
  }
  relaxLayout(nodes, centerLabelSlot);
}

/** Collision relaxation post-sim, and the subject's label slot kept clear. */
function relaxLayout(
  nodes: SimNode[], centerLabelSlot: { halfW: number; top: number; bottom: number } | null,
): void {
  for (let pass = 0; pass < PARAMS.collisionPasses; pass++) {
    let moved = false;
    for (let a = 0; a < nodes.length; a++) {
      for (let b = a + 1; b < nodes.length; b++) {
        const dx = nodes[b].x - nodes[a].x;
        const dy = nodes[b].y - nodes[a].y;
        const d2 = dx * dx + dy * dy;
        const min = PARAMS.collisionMinDist;
        if (d2 >= min * min) continue;
        const d = Math.sqrt(d2) || 0.01;
        const overlap = (min - d) / 2;
        const nx = dx / d;
        const ny = dy / d;
        if (!nodes[a].isCenter) { nodes[a].x -= nx * overlap; nodes[a].y -= ny * overlap; }
        if (!nodes[b].isCenter) { nodes[b].x += nx * overlap; nodes[b].y += ny * overlap; }
        moved = true;
      }
    }
    // The subject's label slot (#141): a box under the center, sized from
    // its name, that no node may sit in, so the one label that always
    // prints has a clear place to print.
    if (centerLabelSlot) {
      const r = PARAMS.collisionMinDist / 2;
      const { halfW, top, bottom } = centerLabelSlot;
      for (const n of nodes) {
        if (n.isCenter) continue;
        if (n.x + r <= -halfW || n.x - r >= halfW || n.y + r <= top || n.y - r >= bottom) continue;
        const toLeft = -halfW - r - n.x;
        const toRight = halfW + r - n.x;
        const toBelow = bottom + r - n.y;
        const dx = Math.abs(toLeft) < Math.abs(toRight) ? toLeft : toRight;
        if (Math.abs(dx) < toBelow) n.x += dx; else n.y += toBelow;
        moved = true;
      }
    }
    if (!moved) break;
  }
}

/** The scale a pane usually draws at; the slot is sized for it first. */
const SLOT_SCALE = 0.75;

/**
 * The center label's slot in sim units: the label's pixel size over the
 * scale the pane draws at, from its name's length. An estimate on purpose:
 * the label pass measures the real ink afterwards.
 */
function centerLabelSlotFor(name: string, scale = SLOT_SCALE): { halfW: number; top: number; bottom: number } {
  const halfPx = (name.length * 6) / 2 + 4;
  const topPx = CENTER_NODE_DIAMETER / 2 + 2;
  return { halfW: halfPx / scale, top: topPx / scale, bottom: (topPx + 14) / scale };
}

/** A layout's bounds in sim units, never smaller than the center's 200 x 200. */
function layoutBounds(nodes: readonly SimNode[]): { minX: number; maxX: number; minY: number; maxY: number } {
  let minX = -100, maxX = 100, minY = -100, maxY = 100;
  for (const n of nodes) {
    if (n.x < minX) minX = n.x;
    if (n.x > maxX) maxX = n.x;
    if (n.y < minY) minY = n.y;
    if (n.y > maxY) maxY = n.y;
  }
  return { minX, maxX, minY, maxY };
}

/** The fit-to-pane scale for a layout: the base projection's, before any zoom. */
function fitScale(nodes: readonly SimNode[], hostW: number, hostH: number): number {
  const { minX, maxX, minY, maxY } = layoutBounds(nodes);
  const padding = 50;
  return Math.min(hostW / ((maxX - minX) + padding * 2), hostH / ((maxY - minY) + padding * 2), 1.4);
}

/**
 * Convert a `#rrggbb` hex string to an `rgba(r, g, b, alpha)` string.
 * Falls back to a neutral cyan if the hex is malformed. Used by the
 * edge-coloring path to apply alpha to the element-type palette.
 */
function hexToRgba(hex: string, alpha: number): string {
  const m = /^#([0-9a-fA-F]{6})$/.exec(hex);
  if (!m) return `rgba(34, 211, 238, ${alpha})`;
  const n = parseInt(m[1], 16);
  const r = (n >> 16) & 0xff;
  const g = (n >> 8) & 0xff;
  const b = n & 0xff;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}
