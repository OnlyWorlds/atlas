/**
 * The density layer for the map canvas.
 *
 * Born on the Sikelia world: 196 pins, 319 zones and their labels on one
 * 8000x5200 canvas, every label "always" on, every pin a 32px icon over a
 * 24px median gap to its nearest neighbour. Unreadable. The charts room
 * already knew the answer (timeline-view's drawLabels): build candidates in
 * PRIORITY order, try each label's placements in a fixed preference order,
 * place greedily, and let a label that fits nowhere simply drop. This module
 * is that rule for Leaflet DOM labels plus one more rule for the pins
 * themselves: an icon is never wider than ~70% of the typical gap between
 * icons at the current zoom.
 *
 * Pure kernels (unit-tested) and one DOM pass:
 *
 *   - `chooseVisibleLabels`: greedy collision pruning over measured boxes,
 *     each candidate offering its placements in preference order.
 *   - `pinLabelPlacements`: the four boxes a pin label may occupy (below,
 *     right, left, above), derived from its measured ink and its icon.
 *   - `nameInAreaPlaces`: the two a name takes that stands for its Pin.
 *   - `medianNearestNeighbour` + `pinScaleForSpacing`: the icon-scale rule.
 *   - `refreshLabelDensity(entry)`: the pass map-tab runs on moveend/zoomend
 *     and after every pin/zone sync when a labels pref is 'auto'.
 *
 * Culling is a CSS class (`atlas-label-culled`), never `style.display`, so it
 * cannot fight `applyLabelVisibility` (which owns display for the mode) or
 * ZoneOverlay.applyStyle (which owns opacity for hover/hidden). Placement is
 * the label element's margins, which is how Leaflet expresses a divIcon's
 * anchor in the first place; the pass resets them to the below-anchor before
 * measuring so a previous pass's choice never leaks into the next.
 */

import { getState } from '../../core/state';
import { getEffectiveMapPrefs } from '../../core/map-view-prefs';
import type { Element } from '../../core/types';
import { buildReverseIndex } from './context-pane-graph';
import { resolveStyle } from '../../core/world-styles';
import type { MapTabCacheEntry } from './map-tab-cache';
import { placeSigns } from './pin-steps';
import { DOT_PX, type NamePin } from '../../visualization/leaflet-2d/name-pin';
import { pointInPolygon, polygonArea, type Point } from '../../visualization/leaflet-2d/ZoneGeometry';

export const LABEL_CULLED_CLASS = 'atlas-label-culled';

export interface Box { x0: number; y0: number; x1: number; y1: number }

export interface LabelCandidate {
  id: string;
  /** Lower wins a contested spot. 0 = selected, 1 = pins, 2 = polygon zones, 3 = line zones. */
  pri: number;
  /** Within a priority tier, higher wins (screen extent for zones, world degree for pins). */
  weight: number;
  /** Placements in preference order; the first that fits is taken. */
  boxes: readonly Box[];
  /** A placement that is not one box (a name along a river): what it
   *  covers, piece by piece, per placement. `boxes[i]` is then its bounds,
   *  for the screen test; collisions are tested on the pieces. */
  parts?: readonly (readonly Box[])[];
  /** Further placements, for a name no place of its own had room for: tried once every other name has had its first
   *  turn, so none that shows without them loses its place. Worked out only when asked. */
  further?: () => readonly Box[];
  /** Places after those, for a name that has to leave a line it lies on (`moveOffLines`), and for that alone. */
  aside?: () => readonly Box[];
  /** The obstacle this label belongs to (its own pin icon), which it may overlap. */
  owner?: string;
  /** It lies in its own area, and doesn't go elsewhere for another name. */
  stays?: boolean;
  /** The Zone this label names: its own line may run through it. */
  zone?: string;
  /** The text the label prints, normalised. A map prints a name once: a zone
   *  and the pin of the same name (Moppetopia's Snack Nebula) share one
   *  label, and the higher-ranked candidate (the pin) carries it. */
  name?: string;
}

/**
 * Something a label must never cover: a pin icon. Labels are exempt from
 * their own pin (the label hangs off it by design). A label with no clear
 * placement is culled and its pin names itself on hover (the pin tooltip),
 * the rule the published page follows (show a327199). An earlier rule let a heavy pin's
 * label cover a lighter icon as a last resort; at fit zoom on Moppetopia that
 * put Feltropolis and USS Fuzzball over their neighbours, and
 * Titus's rule for the page is that labels never clash with pins.
 */
export interface Obstacle { id: string; box: Box }

/** Breathing room between two placed labels — a label ending flush against
 *  the next reads as one word (the charts finding, same number). */
const LABEL_PAD_PX = 4;

const HAIR_PX = 0.1;

function overlaps(a: Box, b: Box): boolean {
  return a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0;
}

function padded(b: Box): Box {
  return { x0: b.x0 - LABEL_PAD_PX, x1: b.x1 + LABEL_PAD_PX, y0: b.y0, y1: b.y1 };
}

function inside(b: Box, screen: Box): boolean {
  return b.x0 >= screen.x0 && b.x1 <= screen.x1 && b.y0 >= screen.y0 && b.y1 <= screen.y1;
}

/** So many names without a place are given a second look in one pass, the weightiest first: a full map has hundreds, and no room. */
const MOST_STEPS_ASIDE = 40;
/** A Pin's own name: one box, in one of its few places. */
const isPinName = (c: LabelCandidate): boolean => c.owner !== undefined && !c.parts;

/**
 * Greedy placement: sort by (pri asc, weight desc, id asc for determinism);
 * for each candidate take the first of its boxes that lies inside the
 * viewport and whose padded extent clears every placed box and every
 * obstacle that is not its own; a name already placed is not placed again.
 * Candidates whose first box lies entirely outside the viewport are kept at
 * placement 0 without competing: they cannot collide with anything the user
 * can see, and hiding them would only make the next pan flash. Returns id →
 * index of the chosen box; absent = culled. A Pin's name left without a place
 * is given one where a single other Pin's name can step aside for it to
 * another place of its own (`stepAside`): the one placed first took the spot
 * it likes best, and the next had nowhere to go though both had room. Whoever
 * is still left then tries its `further` ones, in the same order: the box
 * taken there is handed back in `moved`.
 */
export function chooseVisibleLabels(
  cands: readonly LabelCandidate[],
  viewport: { w: number; h: number },
  obstacles: readonly Obstacle[] = [],
  moved?: Map<string, Box>,
): Map<string, number> {
  const sorted = [...cands].sort((a, b) =>
    a.pri - b.pri || b.weight - a.weight || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const placed: Box[] = [];
  const names = new Set<string>();
  const chosen = new Map<string, number>();
  const screen: Box = { x0: 0, y0: 0, x1: viewport.w, y1: viewport.h };
  const onScreen = obstacles.filter(o => overlaps(o.box, screen));
  // Kept, but where nobody sees it: an island that fills the screen has its shore, and its name, below it.
  const away = new Set<string>();
  /** The places of Pins' names, each the one object `placed` holds: these can step aside. */
  const pinAt = new Map<Box, LabelCandidate>();
  const clearOf = (piece: Box, owner: string | undefined, but?: Box): boolean => {
    const pb = padded(piece);
    // Pins stand so that a name's edge can fall exactly on the next one's: touching is covering, however a browser rounds it.
    const touch: Box = { ...pb, y0: pb.y0 - HAIR_PX, y1: pb.y1 + HAIR_PX };
    return !placed.some(b => b !== but && overlaps(pb, b)) && !onScreen.some(o => o.id !== owner && overlaps(touch, o.box));
  };
  for (const c of sorted) {
    if (c.boxes.length === 0) continue;
    if (c.name && names.has(c.name)) continue;
    if (!overlaps(c.boxes[0], screen)) {
      chosen.set(c.id, 0);
      if (c.further && !(c.name && names.has(c.name))) away.add(c.id);
      if (c.name) names.add(c.name);
      continue;
    }
    for (let i = 0; i < c.boxes.length; i++) {
      // A box across the viewport's edge prints a clipped name ("aky Bucket"
      // on a phone): another side, or hover.
      if (!inside(c.boxes[i], screen)) continue;
      const pieces = c.parts?.[i] ?? [c.boxes[i]];
      if (!pieces.every(piece => clearOf(piece, c.owner))) continue;
      placed.push(...pieces);
      chosen.set(c.id, i);
      if (c.name) names.add(c.name);
      if (isPinName(c)) pinAt.set(pieces[0], c);
      break;
    }
  }
  /** Room for `c`, by one Pin's name that goes to another place of its own. */
  const stepAside = (c: LabelCandidate): void => {
    for (let i = 0; i < c.boxes.length; i++) {
      const box = c.boxes[i];
      if (!inside(box, screen)) continue;
      const inTheWay = placed.filter(b => overlaps(padded(box), b));
      const by = inTheWay.length === 1 ? pinAt.get(inTheWay[0]) : undefined;
      if (!by || by.stays || !clearOf(box, c.owner, inTheWay[0])) continue;
      const to = by.boxes.findIndex(b => inside(b, screen) && !overlaps(padded(b), box) && clearOf(b, by.owner, inTheWay[0]));
      if (to < 0) continue;
      placed.splice(placed.indexOf(inTheWay[0]), 1, by.boxes[to], box);
      pinAt.delete(inTheWay[0]);
      pinAt.set(by.boxes[to], by);
      pinAt.set(box, c);
      chosen.set(by.id, to);
      chosen.set(c.id, i);
      if (c.name) names.add(c.name);
      return;
    }
  };
  let left = MOST_STEPS_ASIDE;
  for (const c of sorted) {
    if (!isPinName(c) || chosen.has(c.id) || (c.name && names.has(c.name))) continue;
    if (left-- === 0) break;
    stepAside(c);
  }
  if (!moved) return chosen;
  for (const c of sorted) {
    if (!c.further || !(away.has(c.id) || (!chosen.has(c.id) && !(c.name && names.has(c.name))))) continue;
    const box = c.further().find(b => inside(b, screen) && clearOf(b, c.owner));
    if (!box) continue;
    placed.push(box);
    moved.set(c.id, box);
    chosen.delete(c.id);
    if (c.name) names.add(c.name);
  }
  return chosen;
}

/** Half a drawn line's width, and a hair: a name this near to it lies on it. */
const STROKE_PX = 2;

/** What a line or a ring takes up, its stroke with it. */
function roundOf(points: readonly { x: number; y: number }[]): Box {
  const out: Box = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  for (const p of points) {
    out.x0 = Math.min(out.x0, p.x - STROKE_PX); out.x1 = Math.max(out.x1, p.x + STROKE_PX);
    out.y0 = Math.min(out.y0, p.y - STROKE_PX); out.y1 = Math.max(out.y1, p.y + STROKE_PX);
  }
  return out;
}
/** Two places this near to equally far are equally far. */
const SAME_PX = 1;
/** How far a name stands from an area's outline: nothing where it touches it or lies within. */
function gapToRing(b: Box, ring: readonly Point[]): number {
  const mid = { x: (b.x0 + b.x1) / 2, y: (b.y0 + b.y1) / 2 };
  if (pointInPolygon(mid, ring as Point[])) return 0;
  let least = Infinity;
  for (let i = 1; i < ring.length; i++) {
    const p = ring[i - 1], dx = ring[i].x - p.x, dy = ring[i].y - p.y;
    const t = Math.min(1, Math.max(0, ((mid.x - p.x) * dx + (mid.y - p.y) * dy) / (dx * dx + dy * dy || 1)));
    const x = p.x + dx * t, y = p.y + dy * t;
    least = Math.min(least, Math.hypot(Math.max(b.x0 - x, 0, x - b.x1), Math.max(b.y0 - y, 0, y - b.y1)));
  }
  return least;
}
const near = (round: Box, b: Box): boolean => round.x0 <= b.x1 && round.x1 >= b.x0 && round.y0 <= b.y1 && round.y1 >= b.y0;

/** Whether a line passes through a box. */
export function runsThrough(line: readonly { x: number; y: number }[], b: Box): boolean {
  const x0 = b.x0 - STROKE_PX, x1 = b.x1 + STROKE_PX, y0 = b.y0 - STROKE_PX, y1 = b.y1 + STROKE_PX;
  for (let i = 1; i < line.length; i++) {
    const p = line[i - 1], q = line[i];
    if (Math.max(p.x, q.x) < x0 || Math.min(p.x, q.x) > x1 || Math.max(p.y, q.y) < y0 || Math.min(p.y, q.y) > y1) continue;
    // The stretch of the segment inside the box, as shares of its length.
    let from = 0, to = 1;
    for (const [at, by, lo, hi] of [[p.x, q.x - p.x, x0, x1], [p.y, q.y - p.y, y0, y1]]) {
      if (by === 0) continue; // within lo and hi, by the test above
      const a = (lo - at) / by, c = (hi - at) / by;
      from = Math.max(from, Math.min(a, c));
      to = Math.min(to, Math.max(a, c));
    }
    if (from <= to) return true;
  }
  return false;
}

/**
 * Names that lie on a line not their own, moved off it: where a path crosses a road is the one spot a map is looked at
 * for. Run once every name has its place, over the names `chosen` and `moved` hold: a name goes to the nearest of its
 * `further` and `aside` places that no such line runs through and that is free of every other name and Pin, a line's
 * own name before an area's. An area's never goes onto a smaller one of `areas`, nor into a larger one it does not lie
 * in, whose name it would seem. One with no such place stays, so no name that shows is lost by this. What it moved is in `moved`.
 */
export function moveOffLines(
  cands: readonly LabelCandidate[],
  chosen: Map<string, number>,
  moved: Map<string, Box>,
  lines: ReadonlyMap<string, readonly { x: number; y: number }[]>,
  viewport: { w: number; h: number },
  obstacles: readonly Obstacle[] = [],
  areas: () => ReadonlyMap<string, readonly { x: number; y: number }[]> = () => new Map(),
): void {
  if (lines.size === 0) return;
  const screen: Box = { x0: 0, y0: 0, x1: viewport.w, y1: viewport.h };
  const stands = new Map<string, readonly Box[]>();
  for (const c of cands) {
    const i = chosen.get(c.id);
    const to = moved.get(c.id) ?? (i === undefined ? undefined : c.boxes[i]);
    if (to && overlaps(to, screen)) stands.set(c.id, (!moved.has(c.id) && c.parts?.[i!]) || [to]);
  }
  const drawn = [...lines].map(([id, line]) => ({ id, line, round: roundOf(line) }));
  const onALine = (b: Box, own: string | undefined): boolean => drawn.some(l => l.id !== own && near(l.round, b) && runsThrough(l.line, b));
  let rings: Array<{ id: string; ring: Point[]; round: Box; size: number; mid: Point }> | undefined;
  const ringOf = (id: string | undefined): NonNullable<typeof rings>[number] | undefined => {
    if (id === undefined || lines.has(id)) return undefined;
    rings ??= [...areas()].map(([at, r]) => ({
      id: at, ring: [...r, r[0]], round: roundOf(r), size: polygonArea(r as Point[]),
      mid: { x: r.reduce((n, p) => n + p.x, 0) / r.length, y: r.reduce((n, p) => n + p.y, 0) / r.length },
    }));
    return rings.find(r => r.id === id);
  };
  /** Whether a name there would seem another area's than this one's. */
  const anothers = (me: ReturnType<typeof ringOf>): ((b: Box) => boolean) => {
    if (!me) return () => false;
    const smaller = rings!.filter(r => r.id !== me.id && r.size < me.size);
    const beside = rings!.filter(r => r.id !== me.id && r.size >= me.size && !pointInPolygon(me.mid, r.ring));
    return b => {
      const mid = { x: (b.x0 + b.x1) / 2, y: (b.y0 + b.y1) / 2 };
      return smaller.some(r => near(r.round, b) && (runsThrough(r.ring, b) || pointInPolygon(mid, r.ring)))
        || beside.some(r => near(r.round, b) && pointInPolygon(mid, r.ring));
    };
  };
  const own = (c: LabelCandidate): number => (c.zone !== undefined && lines.has(c.zone) ? 0 : 1);
  const sorted = cands.filter(c => c.further && stands.has(c.id))
    .sort((a, b) => own(a) - own(b) || a.pri - b.pri || b.weight - a.weight || (a.id < b.id ? -1 : 1));
  for (const c of sorted) {
    if (!onALine(stands.get(c.id)![0], c.zone)) continue;
    const free = (b: Box): boolean => {
      const pb: Box = { ...padded(b), y0: b.y0 - HAIR_PX, y1: b.y1 + HAIR_PX };
      for (const [id, boxes] of stands) if (id !== c.id && boxes.some(o => overlaps(pb, o))) return false;
      return !obstacles.some(o => o.id !== c.owner && overlaps(pb, o.box));
    };
    const me = ringOf(c.zone);
    const seemsAnothers = anothers(me);
    const now = stands.get(c.id)![0];
    // How far from what it names: an area's name from its outline, a line's from where it stood on it.
    const far = (b: Box): number => (me ? gapToRing(b, me.ring) : Math.hypot((b.x0 + b.x1 - now.x0 - now.x1) / 2, (b.y0 + b.y1 - now.y0 - now.y1) / 2));
    const clear = [...c.further!(), ...(c.aside?.() ?? [])].filter(b => inside(b, screen) && !onALine(b, c.zone) && free(b) && !seemsAnothers(b))
      .map(box => ({ box, far: far(box) }));
    if (clear.length === 0) continue;
    // Two as good as equally far go by the list: by a hair's difference a name would change sides as the map is dragged.
    const least = Math.min(...clear.map(p => p.far));
    const to = clear.find(p => p.far <= least + SAME_PX)!.box;
    stands.set(c.id, [to]);
    moved.set(c.id, to);
    chosen.delete(c.id);
  }
}

/** The key a label's text is compared by: trimmed, case-folded. */
export function labelNameKey(text: string | null | undefined): string | undefined {
  const k = (text ?? '').trim().toLowerCase();
  return k || undefined;
}

/**
 * The four places a pin label may sit, from its measured below-placement
 * ink box and its icon box: below (the anchor Leaflet gave it), right, left,
 * above. BELOW first so a sparse map reads exactly as before; the side and
 * top slots exist for the label that would otherwise drop because a
 * neighbour's icon sits under its pin (Syrakousai, ringed by its satellites,
 * lost its name to Adryx on the first pass).
 */
export function pinLabelPlacements(ink: Box, icon: Box, gap: number): Box[] {
  const w = ink.x1 - ink.x0;
  const h = ink.y1 - ink.y0;
  const cx = (icon.x0 + icon.x1) / 2;
  const cy = (icon.y0 + icon.y1) / 2;
  const right: Box = { x0: icon.x1 + gap, x1: icon.x1 + gap + w, y0: cy - h / 2, y1: cy + h / 2 };
  const left: Box = { x0: icon.x0 - gap - w, x1: icon.x0 - gap, y0: cy - h / 2, y1: cy + h / 2 };
  const above: Box = { x0: cx - w / 2, x1: cx + w / 2, y0: icon.y0 - gap - h, y1: icon.y0 - gap };
  return [ink, right, left, above];
}

/** How far under an area its name hangs: the style sheet's own number for a Zone's (`atlas-zone-label-below`). */
const UNDER_AREA_PX = 6;

/**
 * The two places of a name that stands for its Pin (§3.15): its middle on the Pin's spot, where the area it lies in is
 * as wide and as high as the name; and right under the area, which is the only one where it is not. `ring`: the area's
 * outline; all in container px.
 */
export function nameInAreaPlaces(spot: { x: number; y: number }, size: { w: number; h: number }, ring: readonly { x: number; y: number }[]): Box[] {
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const p of ring) { x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y); }
  const { w, h } = size;
  const mid = (x0 + x1) / 2, top = y1 + UNDER_AREA_PX;
  const under: Box = { x0: mid - w / 2, x1: mid + w / 2, y0: top, y1: top + h };
  if (x1 - x0 < w || y1 - y0 < h) return [under];
  return [{ x0: spot.x - w / 2, x1: spot.x + w / 2, y0: spot.y - h / 2, y1: spot.y + h / 2 }, under];
}

/** Where along its line a name may sit, as a share of the line's length, in preference order. */
export const ALONG_SHARES = [0.5, 0.35, 0.65, 0.2, 0.8] as const;

/**
 * The places a name written along a line may take: for each share
 * of the line's length (the name centred there, as `startOffset` with a
 * middle anchor draws it), the pieces of screen it covers, one square per
 * `half`-sized step of its span, lifted `lift` px to the side the glyphs
 * stand on (left of travel: the line runs left to right, so up). A share
 * whose span would run off either end is left out, so a name longer than
 * its line has no place at all. `points` are container px, in reading order.
 * With `within` (a river's stretches on land, shares of its length), a name
 * keeps inside one of them, and the middle of the longest is tried first.
 */
export function alongLabelPlacements(
  points: readonly { x: number; y: number }[],
  textW: number,
  half: number,
  lift: number,
  shares: readonly number[] = ALONG_SHARES,
  within?: ReadonlyArray<readonly [number, number]>,
): Array<{ share: number; box: Box; parts: Box[] }> {
  if (within) {
    const mids = [...within].sort((p, q) => (q[1] - q[0]) - (p[1] - p[0])).map(([a, b]) => (a + b) / 2);
    shares = [...mids, ...shares.filter(s => !mids.includes(s))];
  }
  const cum = [0];
  for (let i = 1; i < points.length; i++) {
    cum.push(cum[i - 1] + Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y));
  }
  const total = cum[cum.length - 1];
  if (points.length < 2 || !(total > 0) || textW > total) return [];
  // The point at arc length s, and the unit "up" there (left of travel).
  const at = (s: number): { x: number; y: number; ux: number; uy: number } => {
    let i = 1;
    while (i < cum.length - 1 && cum[i] < s) i++;
    const a = points[i - 1], b = points[i];
    const seg = cum[i] - cum[i - 1] || 1;
    const t = Math.min(1, Math.max(0, (s - cum[i - 1]) / seg));
    const tx = (b.x - a.x) / seg, ty = (b.y - a.y) / seg;
    return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, ux: ty, uy: -tx };
  };
  const out: Array<{ share: number; box: Box; parts: Box[] }> = [];
  for (const share of shares) {
    const s0 = share * total - textW / 2;
    const s1 = share * total + textW / 2;
    if (s0 < 0 || s1 > total) continue;
    if (within && !within.some(([a, b]) => s0 >= a * total - 1e-6 && s1 <= b * total + 1e-6)) continue;
    const parts: Box[] = [];
    const steps = Math.max(1, Math.ceil((s1 - s0) / half));
    for (let k = 0; k <= steps; k++) {
      const p = at(s0 + ((s1 - s0) * k) / steps);
      const cx = p.x + p.ux * lift, cy = p.y + p.uy * lift;
      parts.push({ x0: cx - half, y0: cy - half, x1: cx + half, y1: cy + half });
    }
    const box: Box = {
      x0: Math.min(...parts.map(b => b.x0)), y0: Math.min(...parts.map(b => b.y0)),
      x1: Math.max(...parts.map(b => b.x1)), y1: Math.max(...parts.map(b => b.y1)),
    };
    out.push({ share, box, parts });
  }
  return out;
}

/** Between a Pin and a line's name over it. */
const PIN_AIR_PX = 2;
/** A name moved in from the screen's side stands this far from it. */
const EDGE_PX = 2;
/** `box` moved sideways until it lies on the screen, by at most half its width: what it names still stands under it. */
function slidIn(box: Box, w: number): Box {
  const half = (box.x1 - box.x0) / 2;
  const by = box.x0 < EDGE_PX ? Math.min(EDGE_PX - box.x0, half) : box.x1 > w - EDGE_PX ? -Math.min(box.x1 - w + EDGE_PX, half) : 0;
  return by ? { ...box, x0: box.x0 + by, x1: box.x1 + by } : box;
}

/**
 * Where else the name of a line may stand. `first` is its own place, by its anchor `at`: there again, moved in from the
 * screen's side, and over the line; then under and over it further along (`ALONG_SHARES`); last over its own place, clear
 * of a Pin that stands on the line there (`icon`: how far a Pin reaches up from its point). `points` in container px.
 */
export function lineNamePlaces(first: Box, at: { x: number; y: number }, points: readonly { x: number; y: number }[], w: number, icon: number): Box[] {
  const spots = [at];
  const cum = [0];
  for (let i = 1; i < points.length; i++) cum.push(cum[i - 1] + Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y));
  const total = cum[cum.length - 1];
  if (total > 0) {
    for (const share of ALONG_SHARES) {
      const s = share * total;
      let i = 1;
      while (i < cum.length - 1 && cum[i] < s) i++;
      const t = (s - cum[i - 1]) / (cum[i] - cum[i - 1] || 1);
      spots.push({ x: points[i - 1].x + (points[i].x - points[i - 1].x) * t, y: points[i - 1].y + (points[i].y - points[i - 1].y) * t });
    }
  }
  const places = spots.flatMap(p => {
    const under: Box = { x0: first.x0 + p.x - at.x, x1: first.x1 + p.x - at.x, y0: first.y0 + p.y - at.y, y1: first.y1 + p.y - at.y };
    return [under, { ...under, y0: 2 * p.y - under.y1, y1: 2 * p.y - under.y0 }].map(b => slidIn(b, w));
  });
  const foot = at.y - icon - PIN_AIR_PX;
  return [...places, { ...places[0], y0: foot - (first.y1 - first.y0), y1: foot }];
}

/** Whether a box lies within a ring: its corners inside, and none of the ring's points in it. */
function boxInRing(b: Box, ring: readonly { x: number; y: number }[]): boolean {
  return [[b.x0, b.y0], [b.x1, b.y0], [b.x1, b.y1], [b.x0, b.y1]].every(([x, y]) => pointInPolygon({ x, y }, ring as Point[]))
    && !ring.some(p => p.x > b.x0 && p.x < b.x1 && p.y > b.y0 && p.y < b.y1);
}

/**
 * Where else the name of an area may stand: its own place moved in from the screen's side, then inside the area where
 * the whole name fits (round `pole`, its point farthest from the shore; null where something smaller lies there, whose
 * name it would seem), then over it. `ring` and `pole` in container px; the pole is asked for only when the area is
 * larger than the name.
 */
export function areaNamePlaces(first: Box, at: { x: number; y: number }, ring: readonly { x: number; y: number }[], pole: () => { x: number; y: number } | null, w: number): Box[] {
  const out = [slidIn(first, w)];
  if (ring.length < 3) return out;
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const p of ring) { x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y); }
  const nw = first.x1 - first.x0, nh = first.y1 - first.y0;
  if (x1 - x0 > nw && y1 - y0 > nh) {
    const p = pole();
    const within: Box | null = p && { x0: p.x - nw / 2, x1: p.x + nw / 2, y0: p.y - nh / 2, y1: p.y + nh / 2 };
    if (within && boxInRing(within, ring)) out.push(within);
  }
  const foot = y0 - Math.max(2, first.y0 - at.y);
  const mid = (x0 + x1) / 2;
  out.push(slidIn({ x0: mid - nw / 2, x1: mid + nw / 2, y0: foot - nh, y1: foot }, w));
  return out;
}

/**
 * Beside an area, for its name to leave a line by: under it and over it a quarter to either side, then from its middle
 * outward, then to its right and its left.
 */
export function areaNameAside(first: Box, at: { x: number; y: number }, ring: readonly { x: number; y: number }[]): Box[] {
  if (ring.length < 3) return [];
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const p of ring) { x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y); }
  const w = first.x1 - first.x0, h = first.y1 - first.y0, gap = Math.max(2, first.y0 - at.y);
  const mid = (x0 + x1) / 2, quarter = (x1 - x0) / 4;
  const put = (x: number, y: number): Box => ({ x0: x, x1: x + w, y0: y, y1: y + h });
  const rows = [first.y0, y0 - gap - h];
  const starts = [mid + quarter - w / 2, mid - quarter - w / 2, mid, mid - w];
  const level = (y0 + y1 - h) / 2;
  return starts.flatMap(x => rows.map(y => put(x, y))).concat(put(x1 + gap, level), put(x0 - gap - w, level));
}

/**
 * Median distance from each point to its nearest other point, in the units
 * the points come in. O(n^2) — 200 pins is 40k distance checks, 2000 is 4M,
 * both fine at sync cadence; computed in STORAGE units once per pin set and
 * scaled per zoom by the caller, so zoomend never re-runs it. Returns
 * Infinity for fewer than two points (no neighbour to be too close to).
 */
export function medianNearestNeighbour(points: readonly { x: number; y: number }[]): number {
  const n = points.length;
  if (n < 2) return Infinity;
  const nn: number[] = new Array(n);
  for (let i = 0; i < n; i++) {
    let best = Infinity;
    const pi = points[i];
    for (let j = 0; j < n; j++) {
      if (i === j) continue;
      const dx = pi.x - points[j].x;
      const dy = pi.y - points[j].y;
      const d = dx * dx + dy * dy;
      if (d < best) best = d;
    }
    nn[i] = Math.sqrt(best);
  }
  nn.sort((a, b) => a - b);
  return nn[Math.floor((n - 1) / 2)];
}

/** Floor of the icon-scale rule: below this a 32px icon is a 13px dot and
 *  the type glyph stops reading; the pin is still a target. */
export const PIN_SCALE_MIN = 0.4;
/** The icon may fill this much of the typical gap between icons. */
const PIN_GAP_FILL = 0.7;

/**
 * Icon scale for a pin set whose median nearest-neighbour gap is `spacingPx`
 * on screen at the current zoom, for an icon of `iconPx` at scale 1. Never
 * grows past 1 (a sparse map keeps the size the user tuned); shrinks so the
 * icon covers at most ~70% of the gap; floors at PIN_SCALE_MIN. Rounded to
 * two decimals so a nudge of the map never re-skins every marker.
 */
export function pinScaleForSpacing(spacingPx: number, iconPx: number): number {
  if (!Number.isFinite(spacingPx) || iconPx <= 0) return 1;
  const raw = (spacingPx * PIN_GAP_FILL) / iconPx;
  const clamped = Math.min(1, Math.max(PIN_SCALE_MIN, raw));
  return Math.round(clamped * 100) / 100;
}

/**
 * A pin label's weight is how much the world points at its element: incoming
 * links (the charts room's `degree`) plus a log of how much is written about
 * it. Syrakousai outranks a hamlet because the world says so, not because
 * its name is short. The reverse index is cached per elements-array
 * reference (the store swaps the array on every write), same pattern as
 * unlinked-mentions.
 */
const reverseIndexCache = new WeakMap<readonly Element[], Map<string, Set<string>>>();
function pinWeight(target: Element | undefined, elements: readonly Element[]): number {
  if (!target) return 0;
  let idx = reverseIndexCache.get(elements);
  if (!idx) { idx = buildReverseIndex(elements); reverseIndexCache.set(elements, idx); }
  const incoming = idx.get(target.id)?.size ?? 0;
  const mass = typeof target.description === 'string' ? target.description.length : 0;
  return incoming + Math.log10(1 + mass);
}

/**
 * Label boxes are COMPUTED, not read. A pass that resets two hundred margins
 * and then reads seven hundred rects forces one full layout of a thousand
 * absolutely-positioned markers and six hundred SVG paths, which measured
 * 20-90ms a zoom on Sikelia while the kernel took one. So the pass projects
 * each anchor through Leaflet (no layout), measures text on a canvas (no
 * layout), and calibrates the two constants it cannot know — the chrome a
 * span adds around its text, and where the span sits relative to its
 * anchor — from ONE pin label and ONE zone label per pass, read before any
 * write. Zero forced layouts after that.
 */
interface LabelMetrics {
  /** Extra width the span adds around its measured text (padding + border). */
  chromeW: number;
  /** Rendered span height. */
  h: number;
  /** Span's top-left relative to the label marker's anchor point, as calibrated. */
  dx: number;
  dy: number;
  /** Width of the span the offsets were calibrated on (spans centre on x). */
  calibratedW: number;
  font: string;
  /** The face's case and spacing, which a canvas does not apply (a
   *  styled map letters a landmass in spaced capitals). */
  upper: boolean;
  spacing: number;
}

function measured(m: Pick<LabelMetrics, 'font' | 'upper' | 'spacing'>, text: string): number {
  return textWidth(m.upper ? text.toUpperCase() : text, m.font) + m.spacing * text.length;
}

let measureCtx: CanvasRenderingContext2D | null | undefined;
function measureContext(): CanvasRenderingContext2D | null {
  if (measureCtx === undefined) {
    // Lazy and guarded: jsdom has no 2D context, and the kernels above are
    // unit-tested there without ever needing one.
    try { measureCtx = document.createElement('canvas').getContext('2d'); } catch { measureCtx = null; }
  }
  return measureCtx;
}
const textWidthCache = new Map<string, number>();
function textWidth(text: string, font: string): number {
  const key = font + '|' + text;
  const hit = textWidthCache.get(key);
  if (hit !== undefined) return hit;
  const ctx = measureContext();
  if (!ctx) return text.length * 6;
  ctx.font = font;
  const w = ctx.measureText(text).width;
  if (textWidthCache.size > 5000) textWidthCache.clear();
  textWidthCache.set(key, w);
  return w;
}

/** A zone label's face: the classes that decide its font and anchor, never the pass's own. */
function labelFace(el: HTMLElement): string {
  return Array.from(el.classList).filter(c => c.startsWith('atlas-zone-label') || c.startsWith('atlas-ink-')).sort().join(' ');
}
const zoneMetricsByEntry = new WeakMap<MapTabCacheEntry, Map<string, LabelMetrics>>();
/** A name along a line's face: its classes, never the pass's own cull. */
function alongFaceKey(el: globalThis.Element): string {
  return Array.from(el.classList).filter(c => c !== LABEL_CULLED_CLASS).sort().join(' ');
}

/**
 * One read of a rendered span, before any write this pass makes. Against the label's own element, which Leaflet stands
 * at the anchor and its margins move from there, never against the map: a pass after a zoom can run while the markers
 * still glide to their new places, and measured on the way every name was placed where it does not stand.
 * `margins`: a Pin's name has its place by them. A Zone's has none of its own: there they are what the last pass moved
 * it by, and measured with them every name on the map was taken to stand that far from where it does.
 */
function calibrate(el: HTMLElement, margins: boolean): LabelMetrics | null {
  const span = el.querySelector('span') as HTMLElement | null;
  if (!span) return null;
  const r = span.getBoundingClientRect(), own = el.getBoundingClientRect();
  if (r.width === 0) return null;
  const cs = getComputedStyle(span);
  const font = cs.font || `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
  const upper = cs.textTransform === 'uppercase';
  const spacing = parseFloat(cs.letterSpacing) || 0;
  const text = span.textContent ?? '';
  const tw = measured({ font, upper, spacing }, text);
  return {
    chromeW: r.width - tw,
    h: r.height,
    dx: r.left - own.left + (margins ? parseFloat(el.style.marginLeft) || 0 : 0),
    dy: r.top - own.top + (margins ? parseFloat(el.style.marginTop) || 0 : 0),
    calibratedW: r.width,
    font,
    upper,
    spacing,
  };
}

function inkBox(m: LabelMetrics, anchor: { x: number; y: number }, text: string): Box {
  const w = measured(m, text) + m.chromeW;
  // Both label kinds centre on their anchor's x; dx was calibrated on a span
  // of another width, so re-centre from it.
  const x0 = anchor.x + m.dx + (m.calibratedW - w) / 2;
  return { x0, y0: anchor.y + m.dy, x1: x0 + w, y1: anchor.y + m.dy + m.h };
}

/** Half the divIcon's fixed width: Leaflet2DManager.addPin anchors the label
 *  at [75, ...] on a 150px box. */
const PIN_LABEL_HALF_WIDTH = 75;

/**
 * Run the pass after the NEXT paint, once per burst. A pass run inside
 * Leaflet's moveend reads rects on a tree Leaflet has just dirtied (a
 * thousand transforms), which forces a full layout right there (48ms on
 * Sikelia, the profile's biggest JS-attributed cost) and then dirties it
 * again with its own writes for the frame to lay out a second time. Run
 * after the frame's own layout and the reads are free.
 */
const scheduled = new WeakSet<MapTabCacheEntry>();
/**
 * After a zoom Leaflet lets its markers glide to where they belong, and counts the zoom as over by a clock of its own:
 * on a slow machine this pass comes while they are on the way. Whatever is left of the way is taken at once, so that
 * every box read here, and by who stands at the Pins after it, is where the thing will be.
 */
function endGlide(container: HTMLElement): void {
  for (const a of container.getAnimations?.({ subtree: true }) ?? []) {
    if ((a as CSSTransition).transitionProperty === 'transform') a.finish();
  }
}
export function scheduleLabelDensity(entry: MapTabCacheEntry): void {
  if (scheduled.has(entry)) return;
  scheduled.add(entry);
  requestAnimationFrame(() => setTimeout(() => {
    scheduled.delete(entry);
    endGlide(entry.container);
    refreshLabelDensity(entry);
    entry.afterLabels?.();
  }, 0));
}

/**
 * The DOM pass. Idempotent; safe to call before the map has a size (it
 * returns). When neither labels pref is 'auto' it un-culls everything and
 * returns, so switching the pref back to 'always' in the popover restores
 * every label without a remount.
 */
export function refreshLabelDensity(entry: MapTabCacheEntry): void {
  const t0 = performance.now();
  try {
    runLabelDensity(entry);
  } finally {
    // Visible in the Performance panel as a named measure; the pass is
    // budgeted at a few ms on a 200-pin, 300-zone map.
    performance.measure('atlas:label-density', { start: t0 });
  }
}

function runLabelDensity(entry: MapTabCacheEntry): void {
  const prefs = getEffectiveMapPrefs(entry.mapId);
  const pinsAuto = prefs.pin_labels === 'auto';
  const zonesAuto = prefs.zone_labels === 'auto';
  const lMap = entry.manager.getMap();
  if (!lMap) return;
  const gap = entry.manager.getDefaultLabelOffset();
  const iconHalf = (entry.manager.getDefaultIconSize() * (entry.pinScale ?? 1)) / 2;

  type Anchored = { id: string; el: HTMLElement; anchor: { x: number; y: number } };
  const pinLabelEls: Anchored[] = [];
  // Pins that are their name alone: measured here, before any write, as they stand.
  const byName: Array<{ id: string; pin: NamePin; spot: { x: number; y: number }; places: Box[] }> = [];
  for (const p of entry.manager.getAllPins()) {
    if (p.byName) {
      const r = p.marker.getElement() ? p.byName.words.getBoundingClientRect() : null;
      if (!r?.width || !entry.zoneOverlay) continue;
      const { x, y } = lMap.latLngToContainerPoint(p.marker.getLatLng());
      const places = nameInAreaPlaces({ x, y }, { w: r.width, h: r.height }, entry.zoneOverlay.getOutline(p.byName.zone));
      byName.push({ id: p.id, pin: p.byName, spot: { x, y }, places });
    }
  }
  const showsName = ({ pin }: typeof byName[number]): boolean => pin.named && !!pin.words.textContent?.trim();
  placeSigns(entry, new Map(byName.map(b => {
    const at = showsName(b) ? b.places[0] : { x0: b.spot.x - DOT_PX / 2, x1: b.spot.x + DOT_PX / 2, y0: b.spot.y - DOT_PX / 2, y1: b.spot.y + DOT_PX / 2 };
    return [b.id, { dx: (at.x0 + at.x1) / 2 - b.spot.x, dy: (at.y0 + at.y1) / 2 - b.spot.y, w: at.x1 - at.x0, h: at.y1 - at.y0 }] as const;
  })));
  for (const p of entry.manager.getAllPins()) {
    if (p.byName || entry.manager.holds(p.id)) continue;
    const el = p.label?.getElement() as HTMLElement | undefined;
    if (!el || !p.marker.getElement()) continue;
    const pt = lMap.latLngToContainerPoint(p.marker.getLatLng());
    // The name goes along with a sign that stands beside its spot.
    pinLabelEls.push({ id: p.id, el, anchor: { x: pt.x + (p.step?.x ?? 0), y: pt.y + (p.step?.y ?? 0) } });
  }
  const zoneLabelEls: Anchored[] = [];
  if (entry.zoneOverlay) {
    for (const id of entry.zoneOverlay.getZoneIds()) {
      const el = entry.zoneOverlay.getLabelElement(id);
      const anchor = entry.zoneOverlay.getLabelPoint(id);
      // A name of only spaces prints nothing and can never be measured: left
      // in, its face had no metrics and stopped every pass.
      if (el && anchor && el.textContent?.trim()) zoneLabelEls.push({ id, el, anchor });
    }
  }
  // Names written along lines on a styled map: SVG text, no anchor.
  const alongEls: Array<{ id: string; el: SVGTextElement; points: Array<{ x: number; y: number }>; land?: Array<[number, number]> }> = [];
  if (entry.zoneOverlay) {
    for (const id of entry.zoneOverlay.getZoneIds()) {
      const along = entry.zoneOverlay.getAlongLabel(id);
      if (along) alongEls.push({ id, ...along });
    }
  }
  // Style reads before any write: one per face a name along a line takes
  // (a river's italic, a road's capitals), by the text's class.
  type AlongFace = { font: string; upper: boolean; spacing: number; size: number };
  const alongFaces = new Map<string, AlongFace>();
  if (zonesAuto) {
    for (const { el } of alongEls) {
      const key = alongFaceKey(el);
      if (alongFaces.has(key)) continue;
      const cs = getComputedStyle(el);
      alongFaces.set(key, {
        font: `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`,
        upper: cs.textTransform === 'uppercase',
        spacing: parseFloat(cs.letterSpacing) || 0,
        size: parseFloat(cs.fontSize) || 12,
      });
    }
  }

  const origin = entry.container.getBoundingClientRect();
  const viewport = { w: origin.width, h: origin.height };

  // Calibrate BEFORE any write: one un-culled, un-moved label of each kind.
  const defaultMarginLeft = `${-PIN_LABEL_HALF_WIDTH}px`;
  const defaultMarginTop = `${iconHalf + gap}px`;
  let pinMetrics: LabelMetrics | null = null;
  // Zone labels by their face: on a styled map each kind letters in
  // its own, so one calibration per label class, kept per map across passes
  // (a kind whose every label was culled last pass still has its numbers).
  let zoneMetrics = zoneMetricsByEntry.get(entry);
  if (!zoneMetrics) { zoneMetrics = new Map(); zoneMetricsByEntry.set(entry, zoneMetrics); }
  const calibratedNow = new Set<string>();
  // Also where the Pins' names are not this pass's to place: no name may be moved onto one that shows.
  if ((pinsAuto || zonesAuto) && viewport.w > 0) {
    for (const { el } of pinLabelEls) {
      if (el.classList.contains(LABEL_CULLED_CLASS) || el.style.display === 'none') continue;
      // As numbers: a browser hands 16.119999999999997px back as 16.12px, and no name would be found at its anchor.
      if (Math.abs(parseFloat(el.style.marginLeft) + PIN_LABEL_HALF_WIDTH) > 0.01 || Math.abs(parseFloat(el.style.marginTop) - iconHalf - gap) > 0.01) continue;
      pinMetrics = calibrate(el, true);
      if (pinMetrics) break;
    }
    // The last pass moved or culled every one of them, as it does on a map with a few Pins close together: one goes
    // back to its anchor to be measured there, or this pass would set them all back and the next move them again.
    const back = pinMetrics ? undefined : pinLabelEls.find(p => p.el.style.display !== 'none');
    if (back) {
      back.el.classList.remove(LABEL_CULLED_CLASS);
      back.el.style.marginLeft = defaultMarginLeft;
      back.el.style.marginTop = defaultMarginTop;
      pinMetrics = calibrate(back.el, true);
    }
  }
  if (zonesAuto && viewport.w > 0) {
    for (const { el } of zoneLabelEls) {
      if (el.classList.contains(LABEL_CULLED_CLASS)) continue;
      const face = labelFace(el);
      if (calibratedNow.has(face)) continue;
      const m = calibrate(el, false);
      if (m) { zoneMetrics.set(face, m); calibratedNow.add(face); }
    }
  }

  // Reset: a mode that is no longer 'auto' must get everything back where
  // Leaflet anchored it, and a moved label starts from its anchor again.
  for (const { el } of pinLabelEls) {
    el.classList.remove(LABEL_CULLED_CLASS);
    el.style.marginLeft = defaultMarginLeft;
    el.style.marginTop = defaultMarginTop;
  }
  for (const { el } of zoneLabelEls) {
    el.classList.remove(LABEL_CULLED_CLASS);
    if (parseFloat(el.style.marginLeft) || parseFloat(el.style.marginTop)) { el.style.marginLeft = '0px'; el.style.marginTop = '0px'; }
  }
  /** A name that stands for its Pin, in this place; in none, its dot. */
  const standByName = ({ pin, spot }: typeof byName[number], at: Box | null): void => {
    if (pin.held) return; // it is where somebody's hand has it
    pin.stand(at && { x: (at.x0 + at.x1) / 2 - spot.x, y: (at.y0 + at.y1) / 2 - spot.y });
  };
  for (const b of byName) standByName(b, showsName(b) ? b.places[0] : null);
  for (const { id, el } of alongEls) {
    el.classList.remove(LABEL_CULLED_CLASS);
    entry.zoneOverlay?.setAlongLabelShare(id, ALONG_SHARES[0]);
  }
  if (!pinsAuto && !zonesAuto) return;
  if (viewport.w === 0 || viewport.h === 0) return;
  // Nothing to calibrate on (every label of a kind culled or moved by the
  // previous pass, or a pass before the first paint): everything is reset
  // now, so the next moveend calibrates cleanly. Leaving them all visible
  // for one settle is the honest fallback.
  if ((pinsAuto && !pinMetrics && pinLabelEls.length > 0) || (zonesAuto && zoneLabelEls.some(z => !zoneMetrics.has(labelFace(z.el))))) return;

  const state = getState();
  const selectedId = state.ui.selectedElementId ?? null;
  const elements = state.data.elements;
  const byId = new Map(elements.map(e => [e.id, e]));

  const cands: LabelCandidate[] = [];
  const pinById = new Map<string, { el: HTMLElement; ink: Box }>();
  const zoneById = new Map<string, { el: HTMLElement; ink: Box }>();
  const obstacles: Obstacle[] = [];
  const iconBoxes = new Map<string, Box>();

  const targetOf = (pinId: string): Element | undefined => {
    const pinEl = byId.get(pinId) as { element_id?: string } | undefined;
    return pinEl?.element_id ? byId.get(pinEl.element_id) : undefined;
  };
  // A pin-shape icon stands on its point (Leaflet2DManager's 'bottom-tip'
  // anchor: its bottom edge 2px below the latlng), so its box is centred
  // above the anchor, not on it.
  const iconLift = prefs.pin_style === 'pin-shape' ? iconHalf - 2 : 0;
  for (const { id, anchor } of pinLabelEls) {
    const cy = anchor.y - iconLift;
    const box = { x0: anchor.x - iconHalf, y0: cy - iconHalf, x1: anchor.x + iconHalf, y1: cy + iconHalf };
    iconBoxes.set(id, box);
    obstacles.push({ id, box });
  }

  // The dot, whether it shows or not: no other name lies on the spot of a Pin.
  for (const { id, spot } of byName) obstacles.push({ id, box: { x0: spot.x - DOT_PX / 2, y0: spot.y - DOT_PX / 2, x1: spot.x + DOT_PX / 2, y1: spot.y + DOT_PX / 2 } });

  const isSelected = (pinId: string, target: Element | undefined): boolean => selectedId !== null && (selectedId === pinId || selectedId === target?.id);
  const byNameById = new Map<string, typeof byName[number]>();
  if (pinsAuto) {
    const screen: Box = { x0: 0, y0: 0, x1: viewport.w, y1: viewport.h };
    for (const b of byName) {
      if (!showsName(b)) continue;
      const { id, spot, places } = b;
      // With the spot in sight and its place below the screen, the name would be where nobody sees it: the dot.
      const inSight = spot.x > 0 && spot.x < viewport.w && spot.y > 0 && spot.y < viewport.h;
      const boxes = inSight ? places.filter(p => overlaps(p, screen)) : places;
      if (boxes.length === 0) { standByName(b, null); continue; }
      const target = targetOf(id);
      const key = `pin:${id}`;
      cands.push({ id: key, pri: isSelected(id, target) ? 0 : 1, weight: pinWeight(target, elements), boxes, owner: id, stays: true, name: labelNameKey(b.pin.words.textContent) });
      byNameById.set(key, b);
    }
  }
  if (pinsAuto && pinMetrics) {
    for (const { id, el, anchor } of pinLabelEls) {
      if (el.style.display === 'none') continue;
      const icon = iconBoxes.get(id);
      if (!icon) continue;
      const ink = inkBox(pinMetrics, anchor, el.textContent ?? '');
      const target = targetOf(id);
      const selected = isSelected(id, target);
      const weight = pinWeight(target, elements);
      const key = `pin:${id}`;
      cands.push({
        id: key,
        pri: selected ? 0 : 1,
        weight,
        boxes: pinLabelPlacements(ink, icon, gap),
        owner: id,
        name: labelNameKey(el.textContent),
      });
      pinById.set(key, { el, ink });
    }
  }
  const rules = state.styles.rules;
  // Pin labels the pass does not place (their mode is 'always') still print
  // their names, so a zone of the same name stays quiet.
  const fixedPinNames = new Set<string>();
  if (zonesAuto && !pinsAuto) {
    for (const { el } of pinLabelEls) {
      const k = el.style.display === 'none' ? undefined : labelNameKey(el.textContent);
      if (k) fixedPinNames.add(k);
    }
    for (const b of byName) if (showsName(b)) fixedPinNames.add(labelNameKey(b.pin.words.textContent)!);
  }
  const alongById = new Map<string, { zoneId: string; el: SVGTextElement; shares: number[] }>();
  if (zonesAuto && entry.zoneOverlay) {
    for (const { id, el, points, land } of alongEls) {
      if (!entry.zoneOverlay.isZoneVisible(id)) continue;
      const face = alongFaces.get(alongFaceKey(el));
      if (!face) continue;
      const text = el.textContent ?? '';
      if (fixedPinNames.has(labelNameKey(text) ?? '')) { el.classList.add(LABEL_CULLED_CLASS); continue; }
      const textW = measured(face, text);
      // The glyphs stand above the line (dy -4 in ZoneOverlay): centre the pieces there.
      const placements = alongLabelPlacements(points, textW, face.size * 0.7, 4 + face.size * 0.35, ALONG_SHARES, land);
      if (placements.length === 0) { el.classList.add(LABEL_CULLED_CLASS); continue; }
      const zone = byId.get(id);
      const prioritised = zone ? Boolean(resolveStyle(rules, zone).label_priority) : false;
      const key = `along:${id}`;
      cands.push({
        id: key,
        pri: selectedId === id ? 0 : prioritised ? 1 : 3,
        weight: entry.zoneOverlay.getZoneScreenExtent(id),
        boxes: placements.map(p => p.box),
        parts: placements.map(p => p.parts),
        name: labelNameKey(text),
      });
      alongById.set(key, { zoneId: id, el, shares: placements.map(p => p.share) });
    }
  }
  if (zonesAuto && entry.zoneOverlay) {
    for (const { id, el, anchor } of zoneLabelEls) {
      // A hidden zone's label is already at opacity 0; it must not claim space.
      if (!entry.zoneOverlay.isZoneVisible(id)) continue;
      if (fixedPinNames.has(labelNameKey(el.textContent) ?? '')) { el.classList.add(LABEL_CULLED_CLASS); continue; }
      const extent = entry.zoneOverlay.getZoneScreenExtent(id);
      const line = entry.zoneOverlay.getZoneMode(id) === 'line';
      const selected = selectedId === id;
      // A kind with label_priority (world styles) competes in the pin tier:
      // the big rivers keep their names at fit zoom.
      const zone = byId.get(id);
      const prioritised = zone ? Boolean(resolveStyle(rules, zone).label_priority) : false;
      const key = `zone:${id}`;
      const ink = inkBox(zoneMetrics.get(labelFace(el))!, anchor, el.textContent ?? '');
      const overlay = entry.zoneOverlay;
      cands.push({
        id: key,
        pri: selected ? 0 : prioritised ? 1 : line ? 3 : 2,
        weight: extent,
        boxes: [ink],
        // Lettering on a styled map stands where its style puts it; a name twice as long as what it names, moved away
        // from its own place, would name something else.
        further: el.classList.contains('atlas-zone-label-ink') || extent * 2 < ink.x1 - ink.x0 || !overlay.isOnScreen(id, viewport) ? undefined : () => line
          ? lineNamePlaces(ink, anchor, overlay.getOutline(id), viewport.w, iconHalf + iconLift)
          : areaNamePlaces(ink, anchor, overlay.getOutline(id), () => overlay.getInnermostPoint(id), viewport.w),
        aside: line ? undefined : () => areaNameAside(ink, anchor, overlay.getOutline(id)),
        zone: id,
        name: labelNameKey(el.textContent),
      });
      zoneById.set(key, { el, ink });
    }
  }

  const tk = performance.now();
  const moved = new Map<string, Box>();
  const chosen = chooseVisibleLabels(cands, viewport, obstacles, moved);
  const overlay = entry.zoneOverlay;
  if (overlay && cands.some(c => c.further)) {
    const lines = new Map<string, Point[]>();
    for (const id of overlay.getZoneIds()) {
      if (overlay.getZoneMode(id) === 'line' && overlay.isZoneVisible(id) && overlay.isOnScreen(id, viewport)) lines.set(id, overlay.getOutline(id));
    }
    const fixed = pinsAuto || !pinMetrics ? [] : pinLabelEls.filter(p => p.el.style.display !== 'none')
      .map((p): Obstacle => ({ id: `name:${p.id}`, box: inkBox(pinMetrics, p.anchor, p.el.textContent ?? '') }));
    if (!pinsAuto) for (const b of byName) if (showsName(b)) fixed.push({ id: `name:${b.id}`, box: b.places[0] });
    moveOffLines(cands, chosen, moved, lines, viewport, [...obstacles, ...fixed], () => new Map(overlay.getZoneIds()
      .filter(id => overlay.getZoneMode(id) === 'polygon' && overlay.isZoneVisible(id) && overlay.isOnScreen(id, viewport))
      .map((id): [string, Point[]] => [id, overlay.getOutline(id)]).filter(([, ring]) => ring.length > 2)));
  }
  performance.measure('atlas:label-density:kernel', { start: tk });
  for (const c of cands) {
    const idx = chosen.get(c.id);
    const named = byNameById.get(c.id);
    if (named) { standByName(named, idx === undefined ? null : c.boxes[idx]); continue; }
    const pin = pinById.get(c.id);
    if (pin) {
      if (idx === undefined) { pin.el.classList.add(LABEL_CULLED_CLASS); continue; }
      if (idx === 0) continue;
      // Move by the delta between the anchored ink box and the chosen box;
      // the margins hold the below-anchor, so a delta is exact.
      const to = c.boxes[idx];
      pin.el.style.marginLeft = `${-PIN_LABEL_HALF_WIDTH + (to.x0 - pin.ink.x0)}px`;
      pin.el.style.marginTop = `${iconHalf + gap + (to.y0 - pin.ink.y0)}px`;
      continue;
    }
    const along = alongById.get(c.id);
    if (along) {
      if (idx === undefined) along.el.classList.add(LABEL_CULLED_CLASS);
      else entry.zoneOverlay?.setAlongLabelShare(along.zoneId, along.shares[idx]);
      continue;
    }
    const zone = zoneById.get(c.id);
    if (!zone || idx !== undefined) continue;
    const to = moved.get(c.id);
    if (!to) { zone.el.classList.add(LABEL_CULLED_CLASS); continue; }
    zone.el.style.marginLeft = `${to.x0 - zone.ink.x0}px`;
    zone.el.style.marginTop = `${to.y0 - zone.ink.y0}px`;
  }
}
