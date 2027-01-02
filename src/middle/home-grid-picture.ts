/**
 * Home's picture while the world is small (the home that grows): the grid,
 * drawn from the SDK's `worldGraph` (the one reader the Web's picture uses),
 * placed by `core/home-grid.ts`, measured at the card's own width.
 *
 *   The hand-over is read, never stored: while the grid's height at this
 *   width is at most `HAND_OVER_PX`, the grid; past it, today's centred
 *   picture (or none, when that has no centre). A world that shrinks comes
 *   back to the grid.
 *
 *   The grid reads no per-browser setting (the Web's switched-off types are
 *   not read), so two browsers draw the same grid.
 *
 *   The strand's block (1.121.0): Home's Picture hands in this opening's
 *   strand as read, and its slots are pinned to line 0 (`core/home-grid.ts`).
 *   While the block draws, the hand-over threshold is `HAND_OVER_PX` plus
 *   the block's height, and the cheap exit counts the block's rows.
 *
 *   A Zone no link leads to is only on the map, and one that is a drawn Location's own is that Location's
 *   (`zonesOffPicture`): neither is a square. What else links to such a Zone is a line to its Location.
 *
 *   A plain tie (`core/plain-tie.ts`) between two squares is a line with its word on it, and no square. The words
 *   are placed as the grid is drawn, so in a hidden pane once it is shown, and again when the fonts have come.
 *
 *   A link written into somebody's text joins the two as well (1.175.0): a dotted line, where no link draws one.
 *   Where no arrival says who stands first, the ties do (`core/grid-order.ts`), once in a visit:
 *   what is linked afterwards moves nobody.
 *
 *   Somebody hidden stands there with a crossed-out eye (1.175.0): the picture is for whoever holds the world, who is
 *   counted them beside it. Who may not see them is never handed them.
 */

import { proposedMarkOf, worldGraph } from '@onlyworlds/sdk';
import type { Element } from '../core/types';
import { arrivalInstantOf, gridOf, slotCell, strandPinsOf, STRAND_COLS, type Grid, type GridPins } from '../core/home-grid';
import { compareCodePoints } from '../core/code-point';
import { looseOrder } from '../core/grid-order';
import { onlyOnMapLine, zonesOffPicture } from '../core/on-map';
import { drawnWord, headOf, lineText, lineWords, nameWithin, pairKey, plainTiesOf, tieSaid, tiesByPair } from '../core/plain-tie';
import { looseIds, MAP_SPACE_TYPES as MAP_SPACE, textLinksOf } from '../core/world-links';
import { isHiddenMark } from '../core/hidden-mark';
import { isRoomElement } from '../core/parlor-room';
import { aidKind } from '../core/charter';
import { drawGrid, geometryFor, gridHeight, withoutPlusLine, type GridGeometry, type GridTie, type PlusSquare } from './home-grid-view';
import { missingWords, nameOrUnnamed } from '../core/type-words';
import { strandWord } from '../core/strand-journey';
import { GRID_CLOSED, GRID_OPEN_ATTR } from './home-grid-kinds';
import { GRID_WORDS } from './home-grid-ties';

/** The grid gives way past this height (a lean from the design's drawings, 2026-10-30: about the first screen under the card's head). */
export const HAND_OVER_PX = 640;
const TOO_MANY = 48;

// The grid's loose squares and the loose threads band's "unlinked" read one rule (core/world-links.ts).
export { looseIds };

export interface GridInput {
  grid: (perLine: number) => Grid;
  names: { nameOf(id: string): string; typeOf(id: string): string; isLoose(id: string): boolean; isHidden(id: string): boolean };
  /** The lines that stand for plain ties, each with its words. */
  ties: GridTie[];
  count: number;
  /** The same without whoever is hidden, for a width where all of them find no room. */
  bare?: () => GridInput | null;
  /** How many hidden ones it leaves out. */
  notDrawn: number;
  /** Pairs only a text joins, each as `pairKey`. */
  written: ReadonlySet<string>;
  /** Whom a link joins to this one, either way, a place that holds it and one a text names included. */
  linkedTo(id: string): string[];
  /** The picture's element ids. */
  ids: string[];
  /** Rows the strand's block takes (0: no block), and how many squares are pinned in it. */
  blockRows: number;
  pinned: number;
  /** What the picture leaves out because it is only on a map, in words; null: nothing. */
  onlyOnMap: string | null;
}

/** The hand-over's height at a geometry: past it the grid gives way. While the block draws, the block's height is added. */
export function handOverAt(blockRows: number, g: Pick<GridGeometry, 'rowH'>): number {
  return HAND_OVER_PX + blockRows * g.rowH;
}

/**
 * The cheap exit's height (gate 2's H19), never more than the grid's own: every square on top rows, the
 * block's two columns first and line 0 as tall as the block.
 */
export function cheapHeight(input: Pick<GridInput, 'count' | 'blockRows' | 'pinned'>, plus: boolean, g: Pick<GridGeometry, 'rowH' | 'lineGap'> & { perLine: number }): number {
  const block = input.blockRows > 0;
  const tops = (block ? STRAND_COLS : 0) + (input.count - input.pinned) + (plus ? 1 : 0);
  const lines = Math.max(1, Math.ceil(tops / Math.max(block ? 3 : 1, g.perLine)));
  return lines * g.rowH + (lines - 1) * g.lineGap + Math.max(0, input.blockRows - 1) * g.rowH;
}

/** The order found in this visit, by world and width, with everybody it was found for. */
const orders = new Map<string, Map<string, number>>();
export function forgetOrdersForTests(): void { orders.clear(); }

/**
 * The grid's input from the lore (no room, no proposed, no map space, no reading aids: `worldGraph`'s nodes at the
 * owner's rung, whoever is hidden among them). `pins`: the strand as this opening read it, for Home's Picture only (never the
 * guide card's grid); a slot whose element is not a node of this read leaves its cell empty.
 */
export function gridInput(lore: readonly Element[], all: readonly Element[], pins: GridPins | null = null, worldId: string | null = null): GridInput | null {
  const hidden = lore.filter(e => isHiddenMark(e) && !MAP_SPACE.has(e.type) && !isRoomElement(e) && proposedMarkOf(e) === null && aidKind(e) === null).length;
  const full = readGrid(lore, all, pins, worldId);
  if (hidden === 0) return full;
  // A tool may keep one hidden note for every Character: where they leave the squares no room, they are said and not drawn.
  const bare = (): GridInput | null => { const r = readGrid(lore.filter(e => !isHiddenMark(e)), all, pins, worldId); return r && { ...r, notDrawn: hidden }; };
  return full ? { ...full, bare } : bare();
}

function readGrid(lore: readonly Element[], all: readonly Element[], pins: GridPins | null, worldId: string | null): GridInput | null {
  // No grid of this many fits the height at any width (eight columns, five lines): the graph is not read. Which Zones
  // are left out is known only after it, so they count then.
  const content = lore.filter(e => !MAP_SPACE.has(e.type));
  if (content.filter(e => e.type !== 'relation' && e.type !== 'zone').length > TOO_MANY) return null;
  let graph: ReturnType<typeof worldGraph>;
  try {
    graph = worldGraph({ elements: lore as unknown as object[] } as Parameters<typeof worldGraph>[0], { rung: 'owner' }, { hidden: true });
  } catch {
    return null;
  }
  const byId = new Map(lore.map(e => [e.id, e] as const));
  // A tie is a line only between two squares; with an end the grid leaves out it is a square, as any Relation is.
  const isNode = new Set(graph.nodes.map(n => n.id));
  const plain = plainTiesOf(lore).filter(t => isNode.has(t.id) && isNode.has(t.a) && isNode.has(t.b));
  const asLine = new Set(plain.map(t => t.id));
  const byPair = tiesByPair(plain);
  const { alone, standsFor } = zonesOffPicture(all, isNode);
  const lone = alone.filter(z => isNode.has(z.id));
  const leftOut = new Set([...lone.map(z => z.id), ...standsFor.keys()]);
  if (content.length - plain.length - content.filter(e => leftOut.has(e.id)).length > TOO_MANY) return null;
  const own = graph.edges.filter(e => !asLine.has(e.source) && !standsFor.has(e.source) && !standsFor.has(e.target));
  const joined = new Set(own.map(e => pairKey(e.source, e.target)));
  // What links to a Location's own Zone, or is linked from it, is joined to the Location that stands for it.
  for (const e of graph.edges) {
    const [source, target] = [standsFor.get(e.source) ?? e.source, standsFor.get(e.target) ?? e.target];
    if ((source === e.source && target === e.target) || source === target || joined.has(pairKey(source, target))) continue;
    joined.add(pairKey(source, target));
    own.push({ ...e, source, field: '', target });
  }
  // One line for the pair, unless a link of the two's own draws it already.
  const edges = [...own, ...[...byPair].filter(([key]) => !joined.has(key)).map(([, [{ a, b }]]) => ({ source: a, field: '', target: b, index: 0 }))];
  // And a dotted one, where nothing but somebody's text joins the two.
  const drawnPairs = new Set(edges.map(e => pairKey(e.source, e.target)));
  const written = new Set<string>();
  const stands = (id: string): string | null => { const at = standsFor.get(id) ?? id; return isNode.has(at) && !asLine.has(at) && !leftOut.has(at) ? at : null; };
  for (const [from, targets] of textLinksOf(lore)) for (const to of targets) {
    const [source, target] = [stands(from), stands(to)];
    if (source === null || target === null || source === target || drawnPairs.has(pairKey(source, target)) || written.has(pairKey(source, target))) continue;
    written.add(pairKey(source, target));
    edges.push({ source, field: '', target, index: 0 });
  }
  const tied = new Set(edges.flatMap(e => [e.source, e.target]));
  const nodes = graph.nodes.filter(n => !asLine.has(n.id) && !leftOut.has(n.id)).map(n => ({ id: n.id, type: n.type, created_at: (byId.get(n.id) as { created_at?: unknown } | undefined)?.created_at }));
  const loose = looseIds(all);
  const memo = new Map<number, Grid>();
  const orderFor = (perLine: number): ReadonlyMap<string, number> => {
    const key = `${worldId ?? ''}|${perLine}|${lore === all ? '' : 'bare'}`;
    const had = worldId === null ? undefined : orders.get(key);
    const silent = nodes.filter(n => arrivalInstantOf(n) === null);
    const later = had ? silent.filter(n => !had.has(n.id)) : [];
    if (had && later.length === 0) return had;
    // One that comes in from outside meanwhile stands behind the others, who stay. More of them than were there is a
    // world still being read: it is found again.
    if (had && later.length <= had.size) { for (const n of later) had.set(n.id, had.size); return had; }
    const found = new Map(looseOrder(nodes, edges, perLine, pins).map((id, i) => [id, i] as const));
    // Each has a place of its own, in the order of ids where no tie asked: whoever comes later stands behind them all.
    for (const id of silent.map(n => n.id).sort(compareCodePoints)) if (!found.has(id)) found.set(id, found.size);
    if (worldId !== null) orders.set(key, found);
    return found;
  };
  const pinnedNow = strandPinsOf(nodes, pins);
  const blockRows = Math.max(0, ...[...pinnedNow.values()].map(slot => slotCell(slot, pins).row + 1));
  return {
    grid: perLine => {
      let g = memo.get(perLine);
      if (!g) { g = gridOf(nodes, edges, perLine, pins, orderFor(perLine)); memo.set(perLine, g); }
      return g;
    },
    names: {
      // A square's name stands alone: its own, or the unnamed form with the capital.
      nameOf: id => {
        const n = graph.nodes.find(x => x.id === id);
        return n ? nameOrUnnamed(n, { start: true, word: strandWord(n.type) }) : missingWords('element', { start: true });
      },
      typeOf: id => graph.nodes.find(x => x.id === id)?.type ?? '',
      isLoose: id => loose.has(id) && !tied.has(id),
      isHidden: id => isHiddenMark(byId.get(id)),
    },
    ties: [...byPair.values()].map(list => {
      const { shown, more } = lineWords(list);
      const to = headOf(list);
      return { a: list[0].a, b: list[0].b, to, whole: list.map(t => tieSaid(t, nameWithin(byId))).join('\n'), words: [...shown.map(t => lineText(t, to, drawnWord)), ...(more > 0 ? [`+${more}`] : [])].join(' · ') };
    }),
    count: nodes.length,
    notDrawn: 0,
    written,
    linkedTo: id => [...new Set(edges.flatMap(e => (e.source === id ? [e.target] : e.target === id ? [e.source] : [])))].filter(x => x !== id),
    ids: nodes.map(n => n.id),
    blockRows,
    pinned: pinnedNow.size,
    onlyOnMap: onlyOnMapLine(lone),
  };
}

export interface GridPicture {
  section: HTMLElement;
  /** Draw at the section's width; answers false when the grid is past the hand-over at that width. */
  mount(): boolean;
  destroy(): void;
}

export function buildGridPicture(
  input: GridInput,
  plus: PlusSquare | null,
  onHandOver: () => void,
  afterDraw?: (host: HTMLElement, drawn: GridInput) => (() => void) | void,
): GridPicture {
  const section = document.createElement('section');
  section.className = 'atlas-home-grid-picture';
  section.setAttribute('data-role', 'home-grid');
  const host = document.createElement('div');
  section.appendChild(host);
  let observer: ResizeObserver | null = null;
  let lastKey = '';
  let handedOver = false;
  let unwire: (() => void) | void = undefined;

  // A name box or the kind list open: a redraw would take it, so it waits, and the next draw after
  // it closes takes the new width (the code gate's C8).
  let owed = false;
  host.addEventListener(GRID_CLOSED, () => { if (owed) { owed = false; draw(); } });

  const draw = (): boolean => {
    // The line that asks for a word stands beside the squares, not among them (`home-grid-ask.ts`).
    if (host.querySelector(`[${GRID_OPEN_ATTR}]`) || host.closest('.atlas-world-home')?.querySelector(`[data-role="grid-ask"][${GRID_OPEN_ATTR}]`)) { owed = true; return !handedOver; }
    const width = host.clientWidth || section.clientWidth;
    // The root font size, read once per draw: the name's room under each square follows it (C2).
    const rootPx = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
    const key = `${width}:${rootPx}`;
    if (width <= 0 || key === lastKey) return !handedOver;
    lastKey = key;
    const geo = geometryFor(width, rootPx);
    // The cheap exit (gate 2's H19): the top rows alone past the height, the grid is never laid out.
    const laid = (x: GridInput): Grid => (plus ? x.grid(geo.perLine) : withoutPlusLine(x.grid(geo.perLine)));
    const fits = (x: GridInput): boolean => { const limit = handOverAt(x.blockRows, geo); return cheapHeight(x, !!plus, geo) <= limit && gridHeight(laid(x), geo) <= limit; };
    let now: GridInput | null = fits(input) ? input : input.bare?.() ?? null;
    if (now && now !== input && !fits(now)) now = null;
    if (!now) {
      unwire?.();
      unwire = undefined;
      host.innerHTML = '';
      section.hidden = true;
      if (!handedOver) { handedOver = true; onHandOver(); }
      return false;
    }
    // A redraw at a new width (a scrollbar came, the window moved) keeps the focus where it was.
    const had = document.activeElement instanceof HTMLElement && host.contains(document.activeElement)
      ? document.activeElement.getAttribute('data-grid-id') ?? (document.activeElement.closest('[data-grid-plus]') ? 'plus' : null)
      : null;
    unwire?.();
    drawGrid(host, laid(now), geo, now.names, plus, now.ties, now.written);
    unwire = afterDraw?.(host, now);
    if (had) {
      const back = had === 'plus' ? host.querySelector<HTMLElement>('[data-grid-plus]') : host.querySelector<HTMLElement>(`[data-grid-id="${CSS.escape(had)}"]`);
      back?.focus({ preventScroll: true });
    }
    return true;
  };

  const onFonts = (): void => { host.dispatchEvent(new Event(GRID_WORDS)); };
  // A test's document has no fonts.
  const fonts = document.fonts as FontFaceSet | undefined;

  return {
    section,
    mount(): boolean {
      if (!section.isConnected) return true;
      const ok = draw();
      fonts?.addEventListener?.('loadingdone', onFonts);
      if (ok && !observer && typeof ResizeObserver !== 'undefined') {
        observer = new ResizeObserver(() => { draw(); });
        observer.observe(section);
      }
      return ok;
    },
    destroy(): void {
      observer?.disconnect();
      observer = null;
      fonts?.removeEventListener?.('loadingdone', onFonts);
      unwire?.();
      unwire = undefined;
    },
  };
}
